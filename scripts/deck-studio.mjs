#!/usr/bin/env node
// Deck Studio — omp を裏で使ってモデル比較・作業可視化・成果物プレビュー・指摘反映ができる軽量ローカル Web UI
//
// 使い方:
//   node scripts/deck-studio.mjs [--port 4173] [--host 127.0.0.1]
//
// 外部 npm 依存ゼロ（Node 標準モジュールのみ）。
import http from "node:http";
import { readFileSync, writeFileSync, existsSync, readdirSync, statSync, mkdirSync, createReadStream } from "node:fs";
import { resolve, dirname, join, extname, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn, execFileSync } from "node:child_process";
import { homedir } from "node:os";
import { compileDeckSpec, injectDeckIntoGuideHtml } from "./compile-deck.mjs";
import { auditPronunciation } from "./ja-pronunciation.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DECKS_DIR = join(ROOT, "decks");
const VIDEO_DIR = join(ROOT, "assets", "video");
const RUNS_FILE = join(DECKS_DIR, "_studio-runs.json");
mkdirSync(DECKS_DIR, { recursive: true });

const args = process.argv.slice(2);
const opt = (name, def) => { const i = args.indexOf(name); return i >= 0 && args[i + 1] ? args[i + 1] : def; };
const PORT = Number(opt("--port", process.env.PORT || "4173"));
const HOST = opt("--host", "127.0.0.1");
const AIVIS_URL = opt("--aivis-url", process.env.AIVIS_URL || "http://127.0.0.1:10101");

// ---------- Run History ----------
function loadRuns() {
  if (!existsSync(RUNS_FILE)) return [];
  try { return JSON.parse(readFileSync(RUNS_FILE, "utf8")); } catch { return []; }
}
function saveRun(entry) {
  const runs = loadRuns();
  const idx = runs.findIndex(r => r.id === entry.id);
  if (idx >= 0) runs[idx] = entry;
  else runs.unshift(entry);
  writeFileSync(RUNS_FILE, JSON.stringify(runs.slice(0, 120), null, 2) + "\n");
}

// ---------- OMP Models & Roles Discovery ----------
let modelsCache = null;
function parseOmpRoles() {
  const cfgPath = join(homedir(), ".omp", "agent", "config.yml");
  const roles = {};
  if (!existsSync(cfgPath)) return roles;
  try {
    const lines = readFileSync(cfgPath, "utf8").split("\n");
    let inRoles = false;
    for (const line of lines) {
      if (/^modelRoles:\s*$/.test(line)) { inRoles = true; continue; }
      if (inRoles) {
        if (/^\S/.test(line)) { inRoles = false; continue; }
        const m = /^\s+([a-zA-Z0-9_-]+):\s*(.+?)\s*$/.exec(line);
        if (m) roles[m[1]] = m[2].replace(/^['"]|['"]$/g, "");
      }
    }
  } catch {}
  return roles;
}

function getOmpModels(forceRefresh = false) {
  if (modelsCache && !forceRefresh) return modelsCache;
  const roles = parseOmpRoles();
  let rawModels = [];
  try {
    const out = execFileSync("omp", ["models", "--json"], { encoding: "utf8", maxBuffer: 32 * 1024 * 1024, timeout: 15000 });
    const parsed = JSON.parse(out);
    rawModels = Array.isArray(parsed) ? parsed : (parsed.models || []);
  } catch (e) {
    return { roles, providers: [], models: [], error: e.message };
  }
  const models = rawModels
    .filter(m => !m.kind || m.kind === "chat")
    .map(m => ({
      provider: m.provider,
      id: m.id,
      selector: m.selector || `${m.provider}/${m.id}`,
      name: m.name || m.id,
      contextWindow: m.contextWindow || 0,
      thinking: Array.isArray(m.thinking) ? m.thinking : (m.reasoning ? ["low", "medium", "high"] : []),
      costIn: m.cost?.input ?? null,
      costOut: m.cost?.output ?? null
    }));
  const provCount = {};
  for (const m of models) provCount[m.provider] = (provCount[m.provider] || 0) + 1;
  const providers = Object.entries(provCount)
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([name, count]) => ({ name, count }));
  modelsCache = { roles, providers, models, fetchedAt: new Date().toISOString() };
  return modelsCache;
}

// ---------- SSE Broadcast & Active Job State ----------
const sseClients = new Set();
let activeJob = null;
let activeChild = null;

function broadcast(event, payload) {
  const chunk = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const res of sseClients) {
    try { res.write(chunk); } catch { sseClients.delete(res); }
  }
}

function pushLog(job, line, stream = "info") {
  const clean = String(line ?? "").replace(/\r/g, "").trimEnd();
  if (!clean) return;
  const item = { ts: new Date().toISOString().slice(11, 19), stream, text: clean };
  job.logs.push(item);
  if (job.logs.length > 500) job.logs.shift();
  broadcast("log", { jobId: job.id, ...item });
}

function emitJobState(job) {
  const snap = {
    id: job.id, kind: job.kind, slug: job.slug, topic: job.topic,
    requestedModel: job.requestedModel, resolvedModel: job.resolvedModel, thinking: job.thinking,
    engine: job.engine, status: job.status, stage: job.stage, stages: job.stages,
    tokens: job.tokens, costUSD: job.costUSD, startedAt: job.startedAt, finishedAt: job.finishedAt,
    elapsedSec: Number((((job.finishedAt ? new Date(job.finishedAt).getTime() : Date.now()) - new Date(job.startedAt).getTime()) / 1000).toFixed(1)),
    error: job.error || null, auditIssues: job.auditIssues ?? null, videoSec: job.videoSec ?? null
  };
  broadcast("job", snap);
  return snap;
}

function extractJsonObject(raw) {
  const first = raw.indexOf("{");
  const last = raw.lastIndexOf("}");
  if (first < 0 || last <= first) throw new Error("出力に JSON オブジェクトが見つかりません");
  return JSON.parse(raw.slice(first, last + 1));
}

function runOmpJson(job, { model, thinking, prompt, maxTimeSec = 180, stageLabel }) {
  const t0 = performance.now();
  return new Promise((res, rej) => {
    const cliArgs = [
      "-p", "--mode", "json", "--no-session", "--no-tools", "--no-extensions",
      "--no-skills", "--no-rules", "--no-context-files",
      "--model", model, "--max-time", String(maxTimeSec)
    ];
    if (thinking && thinking !== "auto") cliArgs.push("--thinking", thinking);
    cliArgs.push(prompt);

    pushLog(job, `$ omp --model ${model}${thinking && thinking !== "auto" ? ` --thinking ${thinking}` : ""} (${stageLabel})`, "cmd");
    const p = spawn("omp", cliArgs, { cwd: ROOT, stdio: ["ignore", "pipe", "pipe"] });
    activeChild = p;
    let buf = "";
    let err = "";
    let text = "";
    let resolvedModel = model;
    const usage = { input: 0, output: 0, reasoningTokens: 0, totalTokens: 0, costTotal: 0 };
    let deltaChars = 0;

    const handleLine = (line) => {
      const s = line.trim();
      if (!s.startsWith("{")) {
        if (s) pushLog(job, s, "stdout");
        return;
      }
      try {
        const ev = JSON.parse(s);
        if (ev.type === "message_update" && ev.assistantMessageEvent?.type === "text_delta") {
          const dt = ev.assistantMessageEvent.delta || "";
          deltaChars += dt.length;
          if (deltaChars % 240 < dt.length) {
            pushLog(job, `[${stageLabel}] 生成中... (${deltaChars} chars)`, "progress");
          }
        }
        if (ev.type === "message_end" && ev.message?.role === "assistant") {
          const chunks = (ev.message.content || []).filter(c => c.type === "text").map(c => c.text);
          if (chunks.length) text = chunks.join("\n").trim();
          if (ev.message.upstreamModel || ev.message.model) {
            resolvedModel = ev.message.upstreamModel || ev.message.model;
            job.resolvedModel = resolvedModel;
          }
          const u = ev.message.usage;
          if (u) {
            usage.input += u.input || 0;
            usage.output += u.output || 0;
            usage.reasoningTokens += u.reasoningTokens || 0;
            usage.totalTokens += u.totalTokens || 0;
            usage.costTotal += u.cost?.total ?? ((u.cost?.input || 0) + (u.cost?.output || 0) + (u.cost?.cacheRead || 0) + (u.cost?.cacheWrite || 0));
            job.tokens.input += u.input || 0;
            job.tokens.output += u.output || 0;
            job.tokens.total += u.totalTokens || 0;
            job.costUSD = Number((job.costUSD + usage.costTotal).toFixed(6));
            emitJobState(job);
          }
        }
      } catch {}
    };

    p.stdout.on("data", chunk => {
      buf += chunk.toString("utf8");
      const lines = buf.split("\n");
      buf = lines.pop() || "";
      lines.forEach(handleLine);
    });
    p.stderr.on("data", chunk => {
      const s = chunk.toString("utf8");
      err += s;
      s.split("\n").filter(Boolean).forEach(l => pushLog(job, l, "stderr"));
    });
    p.on("close", (code, signal) => {
      if (activeChild === p) activeChild = null;
      if (buf.trim()) handleLine(buf);
      const elapsedSec = (performance.now() - t0) / 1000;
      if (job.cancelled || signal === "SIGTERM") return rej(new Error("ユーザーによりキャンセルされました"));
      if (code !== 0) return rej(new Error(`omp failed (code=${code}): ${err.slice(-500) || text.slice(-300)}`));
      pushLog(job, `[${stageLabel}] 完了 (${elapsedSec.toFixed(1)}s | model=${resolvedModel} | in=${usage.input} out=${usage.output} | $${usage.costTotal.toFixed(5)})`, "ok");
      res({ text, usage, resolvedModel, elapsedSec });
    });
  });
}

function runRenderProcess(job, deckPath, engine) {
  return new Promise((res, rej) => {
    const cliArgs = [join(ROOT, "scripts", "render-slide-video.mjs"), deckPath, "--engine", engine || "aivis"];
    if ((engine || "aivis") === "aivis") cliArgs.push("--speaker", "888753763", "--rate", "+4%");
    pushLog(job, `$ node scripts/render-slide-video.mjs ${deckPath} --engine ${engine || "aivis"}`, "cmd");
    const p = spawn("node", cliArgs, { cwd: ROOT, stdio: ["ignore", "pipe", "pipe"] });
    activeChild = p;
    let outBuf = "";
    let errBuf = "";
    let videoSec = null;

    const handleText = (txt, isErr) => {
      for (const raw of txt.split(/[\r\n]+/)) {
        const line = raw.trim();
        if (!line) continue;
        const m = /video=([\d.]+)s/.exec(line);
        if (m) videoSec = Number(m[1]);
        pushLog(job, line, isErr ? "stderr" : "render");
      }
    };
    p.stdout.on("data", d => { const s = d.toString("utf8"); outBuf += s; handleText(s, false); });
    p.stderr.on("data", d => { const s = d.toString("utf8"); errBuf += s; handleText(s, true); });
    p.on("close", (code, signal) => {
      if (activeChild === p) activeChild = null;
      if (job.cancelled || signal === "SIGTERM") return rej(new Error("ユーザーによりキャンセルされました"));
      if (code !== 0) return rej(new Error(`render failed (code=${code}): ${errBuf.slice(-400) || outBuf.slice(-400)}`));
      res({ videoSec });
    });
  });
}

function auditCompiledBlock(block) {
  const issues = [];
  for (const [si, sl] of (block.slides || []).entries()) {
    for (const [bi, bt] of (sl.beats || []).entries()) {
      for (const f of auditPronunciation(bt.speak)) {
        issues.push({ beat: `S${si + 1}.${bi + 1}`, match: f.match, reason: f.reason, text: bt.speak });
      }
    }
  }
  return issues;
}

// ---------- Job Orchestrators ----------
async function startGenerateJob(params) {
  const slug = String(params.slug || "").trim().replace(/[^a-zA-Z0-9_-]/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "") || `deck-${Date.now()}`;
  const topic = String(params.topic || "").trim();
  const model = String(params.model || "").trim() || "anthropic/claude-haiku-4-5-20251001";
  const thinking = params.thinking || "auto";
  const slides = Number(params.slides || 8);
  const engine = params.engine || "aivis";
  const renderVideo = params.renderVideo !== false;
  const injectGuide = params.injectGuide !== false;

  const job = {
    id: `job_${Date.now()}`,
    kind: "generate",
    slug, topic,
    requestedModel: model, resolvedModel: model, thinking, engine,
    status: "running", stage: "brief",
    stages: { brief: "running", deck: "pending", audit: "pending", render: renderVideo ? "pending" : "skipped" },
    tokens: { input: 0, output: 0, total: 0 }, costUSD: 0,
    startedAt: new Date().toISOString(), finishedAt: null,
    logs: [], cancelled: false, error: null, auditIssues: null, videoSec: null
  };
  activeJob = job;
  emitJobState(job);

  (async () => {
    try {
      const rulesText = readFileSync(join(DECKS_DIR, "_prompts", "SLIDE_DESIGN_RULES.md"), "utf8");
      const p1 = readFileSync(join(DECKS_DIR, "_prompts", "step1-brief.md"), "utf8");
      const p2 = readFileSync(join(DECKS_DIR, "_prompts", "step2-deck-json.md"), "utf8");

      // Stage 1: Brief
      const s1 = await runOmpJson(job, {
        model, thinking, stageLabel: "1/4 Brief",
        maxTimeSec: 180,
        prompt: `${p1}\n\n---\n# 恒久設計ルール\n${rulesText}\n\n---\n# 今回のテーマ\n${topic}（slug: ${slug}、スライドは ${slides} 枚前後）`
      });
      writeFileSync(join(DECKS_DIR, `${slug}.brief.md`), s1.text + "\n");
      job.stages.brief = "done";
      job.stage = "deck";
      job.stages.deck = "running";
      emitJobState(job);

      // Stage 2: Deck JSON (auto-retry once on compile error)
      let spec = null;
      let lastErr = null;
      let prompt2 = `${p2}\n\n---\n# 入力ベース資料\n${s1.text}`;
      for (let attempt = 1; attempt <= 2; attempt++) {
        const s2 = await runOmpJson(job, {
          model, thinking, stageLabel: `2/4 Deck JSON (試行${attempt})`,
          maxTimeSec: 210, prompt: prompt2
        });
        try {
          spec = extractJsonObject(s2.text);
          spec.slug = slug;
          const { block, warnings } = compileDeckSpec(spec);
          pushLog(job, `コンパイル成功: ${block.slides.length} slides / ${block.slides.reduce((a, s) => a + s.beats.length, 0)} beats`, "ok");
          warnings.forEach(w => pushLog(job, `⚠ ${w}`, "warn"));
          lastErr = null;
          break;
        } catch (e) {
          lastErr = e;
          pushLog(job, `⚠ 検証失敗 (試行${attempt}): ${e.message}`, "warn");
          prompt2 = `${p2}\n\n---\n# 前回の検証エラー（必ず修正して有効な JSON のみ出力）\n${e.message}\n\n---\n# 入力ベース資料\n${s1.text}`;
        }
      }
      if (lastErr) throw lastErr;
      const deckPath = join(DECKS_DIR, `${slug}.deck.json`);
      writeFileSync(deckPath, JSON.stringify(spec, null, 2) + "\n");
      job.stages.deck = "done";

      // Stage 3: Audit + Inject
      job.stage = "audit";
      job.stages.audit = "running";
      emitJobState(job);
      const { block } = compileDeckSpec(spec);
      const issues = auditCompiledBlock(block);
      job.auditIssues = issues.length;
      if (issues.length === 0) pushLog(job, "✓ 読み上げ誤読監査: 0 件", "ok");
      else {
        pushLog(job, `⚠ 読み上げ監査 要確認: ${issues.length} 件`, "warn");
        issues.slice(0, 8).forEach(it => pushLog(job, `  [${it.beat}] "${it.match}" — ${it.reason}`, "warn"));
      }
      const guideFull = join(ROOT, "guides", `${slug}.html`);
      if (injectGuide && existsSync(guideFull)) {
        const mode = injectDeckIntoGuideHtml(guideFull, block);
        pushLog(job, `guides/${slug}.html へ自動注入 (${mode})`, "ok");
      }
      job.stages.audit = "done";

      // Stage 4: Render Video
      if (renderVideo) {
        job.stage = "render";
        job.stages.render = "running";
        emitJobState(job);
        const rRes = await runRenderProcess(job, deckPath, engine);
        job.videoSec = rRes.videoSec;
        job.stages.render = "done";
      }

      job.status = "done";
      job.stage = "done";
      job.finishedAt = new Date().toISOString();
      const snap = emitJobState(job);
      saveRun(snap);
      broadcast("refresh", { slug });
    } catch (e) {
      job.status = job.cancelled ? "cancelled" : "error";
      job.error = e.message;
      if (job.stages[job.stage] === "running") job.stages[job.stage] = "failed";
      job.finishedAt = new Date().toISOString();
      pushLog(job, `✕ エラー: ${e.message}`, "error");
      const snap = emitJobState(job);
      saveRun(snap);
    }
  })();

  return emitJobState(job);
}

async function startReviseJob(params) {
  const slug = String(params.slug || "").trim();
  const feedback = String(params.feedback || "").trim();
  const slideHint = String(params.slideHint || "").trim();
  const model = String(params.model || "").trim() || "anthropic/claude-sonnet-4-6";
  const thinking = params.thinking || "auto";
  const engine = params.engine || "aivis";
  const renderVideo = params.renderVideo !== false;
  const injectGuide = params.injectGuide !== false;

  const deckPath = join(DECKS_DIR, `${slug}.deck.json`);
  if (!existsSync(deckPath)) throw new Error(`decks/${slug}.deck.json が見つかりません`);
  const currentSpecText = readFileSync(deckPath, "utf8");

  const job = {
    id: `job_${Date.now()}`,
    kind: "revise",
    slug,
    topic: slideHint ? `[${slideHint}] ${feedback.slice(0, 60)}` : feedback.slice(0, 70),
    requestedModel: model, resolvedModel: model, thinking, engine,
    status: "running", stage: "deck",
    stages: { brief: "skipped", deck: "running", audit: "pending", render: renderVideo ? "pending" : "skipped" },
    tokens: { input: 0, output: 0, total: 0 }, costUSD: 0,
    startedAt: new Date().toISOString(), finishedAt: null,
    logs: [], cancelled: false, error: null, auditIssues: null, videoSec: null
  };
  activeJob = job;
  emitJobState(job);

  (async () => {
    try {
      const rulesText = readFileSync(join(DECKS_DIR, "_prompts", "SLIDE_DESIGN_RULES.md"), "utf8");
      const p2 = readFileSync(join(DECKS_DIR, "_prompts", "step2-deck-json.md"), "utf8");
      const basePrompt = [
        "あなたは技術解説スライド JSON（Deck Spec）の改善エディタです。",
        "ユーザーからの指摘箇所だけを的確に改善しつつ、指摘されていない他のスライドの品質や構造は維持してください。",
        "出力は有効な完全 JSON オブジェクトのみ（説明文・コードフェンス不要）にしてください。",
        "",
        "# 恒久設計ルール",
        rulesText,
        "",
        "# スキーマ仕様",
        p2,
        "",
        "# ユーザーからの指摘",
        slideHint ? `対象目安: ${slideHint}` : "",
        feedback,
        "",
        "# 現在の Deck Spec JSON",
        currentSpecText
      ].join("\n");

      let spec = null;
      let lastErr = null;
      let prompt = basePrompt;
      for (let attempt = 1; attempt <= 2; attempt++) {
        const r = await runOmpJson(job, {
          model, thinking, stageLabel: `指摘反映 (試行${attempt})`,
          maxTimeSec: 210, prompt
        });
        try {
          spec = extractJsonObject(r.text);
          spec.slug = slug;
          const { block, warnings } = compileDeckSpec(spec);
          pushLog(job, `検証 OK: ${block.slides.length} slides / ${block.slides.reduce((a, s) => a + s.beats.length, 0)} beats`, "ok");
          warnings.forEach(w => pushLog(job, `⚠ ${w}`, "warn"));
          lastErr = null;
          break;
        } catch (e) {
          lastErr = e;
          pushLog(job, `⚠ 検証失敗 (試行${attempt}): ${e.message}`, "warn");
          prompt = `${basePrompt}\n\n# 前回の検証エラー（必ず修正して有効な JSON のみ出力）\n${e.message}`;
        }
      }
      if (lastErr) throw lastErr;
      writeFileSync(deckPath, JSON.stringify(spec, null, 2) + "\n");
      job.stages.deck = "done";

      // Audit + Inject
      job.stage = "audit";
      job.stages.audit = "running";
      emitJobState(job);
      const { block } = compileDeckSpec(spec);
      const issues = auditCompiledBlock(block);
      job.auditIssues = issues.length;
      if (issues.length === 0) pushLog(job, "✓ 読み上げ誤読監査: 0 件", "ok");
      else {
        pushLog(job, `⚠ 読み上げ監査 要確認: ${issues.length} 件`, "warn");
        issues.slice(0, 8).forEach(it => pushLog(job, `  [${it.beat}] "${it.match}" — ${it.reason}`, "warn"));
      }
      const guideFull = join(ROOT, "guides", `${slug}.html`);
      if (injectGuide && existsSync(guideFull)) {
        const mode = injectDeckIntoGuideHtml(guideFull, block);
        pushLog(job, `guides/${slug}.html へ自動注入 (${mode})`, "ok");
      }
      job.stages.audit = "done";

      if (renderVideo) {
        job.stage = "render";
        job.stages.render = "running";
        emitJobState(job);
        const rRes = await runRenderProcess(job, deckPath, engine);
        job.videoSec = rRes.videoSec;
        job.stages.render = "done";
      }

      job.status = "done";
      job.stage = "done";
      job.finishedAt = new Date().toISOString();
      const snap = emitJobState(job);
      saveRun(snap);
      broadcast("refresh", { slug });
    } catch (e) {
      job.status = job.cancelled ? "cancelled" : "error";
      job.error = e.message;
      if (job.stages[job.stage] === "running") job.stages[job.stage] = "failed";
      job.finishedAt = new Date().toISOString();
      pushLog(job, `✕ エラー: ${e.message}`, "error");
      const snap = emitJobState(job);
      saveRun(snap);
    }
  })();

  return emitJobState(job);
}

async function startRenderOnlyJob({ slug, engine }) {
  const deckPath = join(DECKS_DIR, `${slug}.deck.json`);
  if (!existsSync(deckPath)) throw new Error(`decks/${slug}.deck.json が見つかりません`);
  const spec = JSON.parse(readFileSync(deckPath, "utf8"));
  const { block } = compileDeckSpec(spec);
  const guideFull = join(ROOT, "guides", `${slug}.html`);
  if (existsSync(guideFull)) injectDeckIntoGuideHtml(guideFull, block);

  const job = {
    id: `job_${Date.now()}`,
    kind: "render",
    slug, topic: "動画のみ再レンダリング",
    requestedModel: "-", resolvedModel: "-", thinking: "-", engine: engine || "aivis",
    status: "running", stage: "render",
    stages: { brief: "skipped", deck: "skipped", audit: "done", render: "running" },
    tokens: { input: 0, output: 0, total: 0 }, costUSD: 0,
    startedAt: new Date().toISOString(), finishedAt: null,
    logs: [], cancelled: false, error: null, auditIssues: auditCompiledBlock(block).length, videoSec: null
  };
  activeJob = job;
  emitJobState(job);

  (async () => {
    try {
      const rRes = await runRenderProcess(job, deckPath, engine || "aivis");
      job.videoSec = rRes.videoSec;
      job.stages.render = "done";
      job.status = "done";
      job.stage = "done";
      job.finishedAt = new Date().toISOString();
      const snap = emitJobState(job);
      saveRun(snap);
      broadcast("refresh", { slug });
    } catch (e) {
      job.status = job.cancelled ? "cancelled" : "error";
      job.error = e.message;
      job.stages.render = "failed";
      job.finishedAt = new Date().toISOString();
      pushLog(job, `✕ エラー: ${e.message}`, "error");
      const snap = emitJobState(job);
      saveRun(snap);
    }
  })();

  return emitJobState(job);
}

// ---------- Standalone Slide Preview HTML ----------
function renderStandalonePreviewHtml(slug) {
  const deckPath = join(DECKS_DIR, `${slug}.deck.json`);
  if (!existsSync(deckPath)) return null;
  const spec = JSON.parse(readFileSync(deckPath, "utf8"));
  const { block, meta } = compileDeckSpec(spec, { videoSrc: "" });
  return `<!DOCTYPE html>
<html lang="ja" data-theme="dark">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${meta.title} — Preview</title>
  <link rel="stylesheet" href="/assets/guide.css" />
  <style>
    body { margin: 0; background: #0b101d; }
    .topbar, .sidebar, .chapter-header, .chapter-footer, .block-kind, .guide-steps, .scroll-top-btn, .read-progress { display: none !important; }
    .layout { display: block !important; max-width: 1120px !important; margin: 0 auto; padding: 12px 16px 24px; }
    .main { padding: 0 !important; max-width: none !important; }
    .slide-deck { margin: 0 !important; }
  </style>
</head>
<body>
  <canvas id="confettiCanvas"></canvas>
  <header class="topbar"><div class="brand"><div id="brandLogo"></div><span id="brandTitle"></span><span id="brandBadge"></span></div><div class="topbar-right"><span id="progressText"></span><div id="progressBar"></div><button id="themeToggle"></button><button id="resetBtn"></button></div></header>
  <div class="layout"><aside class="sidebar"><div id="sidebarNav"></div><div id="sidebarFooter"></div></aside><main class="main" id="mainRoot"></main></div>
  <div class="toast" id="toast"></div>
  <script>
    const GUIDE_CONFIG = {
      meta: { id: ${JSON.stringify("preview-" + slug)}, title: ${JSON.stringify(meta.title)}, badge: "Preview", accent: "#f45ca3", accentWarm: "#fb923c" },
      chapters: [{ navTitle: "Preview", titleHtml: "", leadHtml: "", blocks: [${JSON.stringify({ ...block, videoSrc: "" })}] }]
    };
  </script>
  <script src="/assets/guide-engine.js"></script>
</body>
</html>`;
}

// ---------- Studio SPA HTML ----------
const STUDIO_HTML = `<!DOCTYPE html>
<html lang="ja">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>Deck Studio — omp スライド＆動画スタジオ</title>
<style>
  :root {
    --bg: #0b0f19; --panel: #121826; --card: #182033; --border: #25304a;
    --text: #e2e8f0; --muted: #94a3b8; --pink: #f45ca3; --lime: #e8ff47;
    --green: #34d399; --amber: #fbbf24; --red: #f87171; --blue: #38bdf8;
    --mono: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Hiragino Sans", "Noto Sans JP", sans-serif; background: var(--bg); color: var(--text); height: 100vh; display: flex; flex-direction: column; overflow: hidden; }
  header {
    height: 52px; flex-shrink: 0; background: var(--panel); border-bottom: 1px solid var(--border);
    padding: 0 18px; display: flex; align-items: center; justify-content: space-between; gap: 12px;
  }
  .brand { display: flex; align-items: center; gap: 10px; font-weight: 900; font-size: 1rem; letter-spacing: -0.01em; }
  .brand-dot { width: 10px; height: 10px; border-radius: 50%; background: var(--pink); box-shadow: 0 0 10px var(--pink); }
  .brand-tag { font-size: 0.72rem; font-family: var(--mono); background: #1e293b; color: var(--lime); padding: 2px 8px; border-radius: 999px; border: 1px solid #334155; }
  .top-right { display: flex; align-items: center; gap: 10px; }
  .pill { font-size: 0.76rem; font-weight: 700; padding: 4px 10px; border-radius: 999px; border: 1px solid var(--border); background: var(--card); display: inline-flex; align-items: center; gap: 6px; }
  .pill .dot { width: 7px; height: 7px; border-radius: 50%; background: var(--muted); }
  .pill.ok .dot { background: var(--green); }
  .pill.warn .dot { background: var(--amber); }
  .pill.run .dot { background: var(--pink); animation: pulse 1s infinite; }
  @keyframes pulse { 0%,100% { opacity: 1; } 50% { opacity: 0.35; } }
  button { font: inherit; cursor: pointer; border-radius: 9px; border: 1px solid var(--border); background: var(--card); color: var(--text); padding: 7px 13px; font-weight: 700; font-size: 0.82rem; transition: all .14s; }
  button:hover:not(:disabled) { border-color: var(--pink); color: #fff; }
  button:disabled { opacity: 0.45; cursor: not-allowed; }
  button.primary { background: var(--pink); border-color: var(--pink); color: #fff; }
  button.primary:hover:not(:disabled) { filter: brightness(1.08); }
  button.danger { background: rgba(248,113,113,0.14); border-color: var(--red); color: var(--red); }
  button.sm { padding: 4px 9px; font-size: 0.75rem; }
  button.active { background: rgba(244,92,163,0.18); border-color: var(--pink); color: #fbcfe8; }

  .shell { flex: 1; min-height: 0; display: grid; grid-template-columns: 270px 1fr 340px; }
  aside, .right-pane { background: var(--panel); border-right: 1px solid var(--border); display: flex; flex-direction: column; min-height: 0; }
  .right-pane { border-right: none; border-left: 1px solid var(--border); }
  .pane-head { padding: 12px 14px; border-bottom: 1px solid var(--border); display: flex; align-items: center; justify-content: space-between; font-size: 0.82rem; font-weight: 800; color: var(--muted); }
  .deck-list { flex: 1; overflow-y: auto; padding: 8px; display: flex; flex-direction: column; gap: 6px; }
  .deck-item {
    text-align: left; padding: 10px 11px; border-radius: 10px; border: 1px solid transparent; background: transparent;
    display: flex; flex-direction: column; gap: 4px; width: 100%;
  }
  .deck-item:hover { background: var(--card); border-color: var(--border); }
  .deck-item.active { background: rgba(244,92,163,0.14); border-color: var(--pink); }
  .deck-slug { font-family: var(--mono); font-size: 0.74rem; color: var(--blue); font-weight: 800; display: flex; justify-content: space-between; align-items: center; gap: 6px; }
  .deck-title { font-size: 0.84rem; font-weight: 800; color: var(--text); line-height: 1.35; }
  .deck-meta { font-size: 0.71rem; color: var(--muted); display: flex; gap: 8px; flex-wrap: wrap; }
  .badge-mp4 { background: rgba(52,211,153,0.16); color: var(--green); border: 1px solid rgba(52,211,153,0.35); border-radius: 5px; padding: 0 5px; font-size: 0.66rem; }

  .center { display: flex; flex-direction: column; min-height: 0; min-width: 0; background: var(--bg); }
  .job-bar { background: #141b2d; border-bottom: 1px solid var(--border); padding: 10px 16px; display: none; flex-direction: column; gap: 8px; }
  .job-bar.show { display: flex; }
  .job-top { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
  .stepper { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
  .step-chip { font-size: 0.74rem; font-weight: 800; padding: 3px 10px; border-radius: 999px; border: 1px solid var(--border); color: var(--muted); background: var(--card); }
  .step-chip.running { border-color: var(--pink); color: #fff; background: rgba(244,92,163,0.22); }
  .step-chip.done { border-color: var(--green); color: var(--green); background: rgba(52,211,153,0.12); }
  .step-chip.failed { border-color: var(--red); color: var(--red); }
  .job-stats { font-family: var(--mono); font-size: 0.74rem; color: var(--lime); display: flex; gap: 12px; align-items: center; flex-wrap: wrap; }
  .log-box {
    max-height: 140px; overflow-y: auto; background: #070a12; border: 1px solid var(--border); border-radius: 8px;
    padding: 8px 10px; font-family: var(--mono); font-size: 0.73rem; line-height: 1.5; color: #cbd5e1;
  }
  .log-line.cmd { color: var(--blue); }
  .log-line.ok { color: var(--green); }
  .log-line.warn { color: var(--amber); }
  .log-line.error, .log-line.stderr { color: var(--red); }
  .log-line.render { color: #c4b5fd; }

  .tabs { display: flex; align-items: center; justify-content: space-between; padding: 8px 16px; border-bottom: 1px solid var(--border); background: var(--panel); gap: 10px; }
  .tab-group { display: flex; gap: 6px; flex-wrap: wrap; }
  .stage-body { flex: 1; min-height: 0; overflow-y: auto; padding: 14px 16px; display: flex; flex-direction: column; gap: 12px; }
  .video-wrap { background: #05070d; border: 1px solid var(--border); border-radius: 14px; overflow: hidden; display: flex; flex-direction: column; }
  video { width: 100%; max-height: 62vh; background: #000; display: block; }
  .video-ctrls { padding: 8px 12px; display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; border-top: 1px solid var(--border); background: var(--panel); }
  iframe.preview-frame { width: 100%; flex: 1; min-height: 540px; border: 1px solid var(--border); border-radius: 12px; background: #0b101d; }
  pre.code-view { margin: 0; padding: 12px; border-radius: 10px; background: #070a12; border: 1px solid var(--border); font-family: var(--mono); font-size: 0.76rem; line-height: 1.5; overflow: auto; max-height: 64vh; white-space: pre-wrap; color: #dbeafe; }

  table.runs-tbl { width: 100%; border-collapse: collapse; font-size: 0.77rem; }
  table.runs-tbl th, table.runs-tbl td { border-bottom: 1px solid var(--border); padding: 8px 9px; text-align: left; }
  table.runs-tbl th { color: var(--muted); font-weight: 800; position: sticky; top: 0; background: var(--panel); }
  table.runs-tbl td.mono { font-family: var(--mono); }

  .pane-body { flex: 1; overflow-y: auto; padding: 14px; display: flex; flex-direction: column; gap: 12px; }
  .field { display: flex; flex-direction: column; gap: 5px; }
  .field label { font-size: 0.75rem; font-weight: 800; color: var(--muted); display: flex; justify-content: space-between; }
  input, select, textarea {
    font: inherit; font-size: 0.83rem; color: var(--text); background: #0b101d;
    border: 1px solid var(--border); border-radius: 8px; padding: 8px 10px; width: 100%;
  }
  input:focus, select:focus, textarea:focus { outline: none; border-color: var(--pink); }
  textarea { resize: vertical; min-height: 112px; line-height: 1.5; }
  .row2 { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
  .check-row { display: flex; align-items: center; gap: 8px; font-size: 0.8rem; color: var(--text); }
  .check-row input { width: auto; }
  .model-info { font-family: var(--mono); font-size: 0.71rem; color: var(--muted); background: #0b101d; border: 1px solid var(--border); border-radius: 8px; padding: 6px 9px; line-height: 1.45; }
  .audit-ok { padding: 10px 12px; border-radius: 10px; background: rgba(52,211,153,0.12); border: 1px solid rgba(52,211,153,0.35); color: var(--green); font-size: 0.82rem; font-weight: 700; }
  .audit-warn { padding: 10px 12px; border-radius: 10px; background: rgba(251,191,36,0.12); border: 1px solid rgba(251,191,36,0.35); color: var(--amber); font-size: 0.8rem; }

  .modal-bg { position: fixed; inset: 0; background: rgba(2,6,23,0.72); display: none; align-items: center; justify-content: center; z-index: 50; padding: 20px; }
  .modal-bg.open { display: flex; }
  .modal { width: 100%; max-width: 600px; background: var(--panel); border: 1px solid var(--border); border-radius: 16px; overflow: hidden; box-shadow: 0 24px 60px rgba(0,0,0,0.5); }
  .modal-head { padding: 14px 18px; border-bottom: 1px solid var(--border); display: flex; justify-content: space-between; align-items: center; font-weight: 900; }
  .modal-body { padding: 16px 18px; display: flex; flex-direction: column; gap: 12px; max-height: 78vh; overflow-y: auto; }
  .modal-foot { padding: 12px 18px; border-top: 1px solid var(--border); display: flex; justify-content: flex-end; gap: 8px; }
</style>
</head>
<body>
<header>
  <div class="brand">
    <span class="brand-dot"></span>
    <span>Deck Studio</span>
    <span class="brand-tag">omp + AivisSpeech</span>
  </div>
  <div class="top-right">
    <span class="pill" id="aivisPill"><span class="dot"></span><span id="aivisTxt">AivisSpeech 確認中...</span></span>
    <span class="pill" id="jobPill"><span class="dot"></span><span id="jobTxt">待機中</span></span>
    <button class="primary" id="openNewBtn">＋ 新規テーマを omp で生成</button>
  </div>
</header>

<div class="shell">
  <aside>
    <div class="pane-head">
      <span>作成済みデッキ (<span id="deckCount">0</span>)</span>
      <button class="sm" id="reloadDecksBtn">更新</button>
    </div>
    <div class="deck-list" id="deckList"></div>
  </aside>

  <main class="center">
    <div class="job-bar" id="jobBar">
      <div class="job-top">
        <div class="stepper" id="stepper">
          <span class="step-chip" data-st="brief">① Brief</span>
          <span class="step-chip" data-st="deck">② Deck JSON</span>
          <span class="step-chip" data-st="audit">③ 読み監査</span>
          <span class="step-chip" data-st="render">④ 動画化</span>
        </div>
        <div class="job-stats">
          <span id="jobModelStat">-</span>
          <span id="jobTokStat">0 tok</span>
          <span id="jobCostStat">$0.0000</span>
          <span id="jobTimeStat">0.0s</span>
          <button class="sm danger" id="cancelJobBtn" style="display:none">中止</button>
          <button class="sm" id="toggleLogBtn">ログ開閉</button>
        </div>
      </div>
      <div class="log-box" id="logBox"></div>
    </div>

    <div class="tabs">
      <div class="tab-group">
        <button class="sm active" data-tab="video">🎬 解説動画 (MP4)</button>
        <button class="sm" data-tab="slides">🖼 対話スライド</button>
        <button class="sm" data-tab="json">📝 JSON / Brief / 監査</button>
        <button class="sm" data-tab="runs">📊 モデル比較履歴</button>
      </div>
      <div class="tab-group">
        <a id="openGuideLink" href="#" target="_blank" style="display:none; color:var(--blue); font-size:0.78rem; font-weight:700; text-decoration:none;">ガイド HTML を開く ↗</a>
      </div>
    </div>

    <div class="stage-body" id="stageBody">
      <div style="color:var(--muted); padding:24px;">左のリストからデッキを選ぶか、右上の「＋ 新規テーマを omp で生成」を押してください。</div>
    </div>
  </main>

  <section class="right-pane">
    <div class="pane-head">
      <span>指摘して omp で再生成</span>
      <span id="activeSlugBadge" style="font-family:var(--mono); color:var(--blue);">-</span>
    </div>
    <div class="pane-body">
      <div class="field">
        <label><span>対象スライド / タイミング</span><button class="sm" id="grabTimeBtn" title="再生中の動画時刻を挿入">動画時刻を挿入</button></label>
        <select id="revSlideHint"><option value="">全スライド（自動判断）</option></select>
      </div>
      <div class="field">
        <label><span>指摘・改善メモ</span></label>
        <textarea id="revFeedback" placeholder="例：&#10;・スライド 3 の時間比較のスケールを正直にして&#10;・専門用語は身近なイメージを先に説明して&#10;・最後のまとめを pillars（3本柱）にして"></textarea>
      </div>
      <div class="field">
        <label><span>使用モデル（プロバイダ絞込）</span><button class="sm" id="refreshModelsBtn">モデル再取得</button></label>
        <div class="row2">
          <select id="revProvider"></select>
          <input id="revModelSearch" placeholder="モデル名フィルタ..." />
        </div>
        <select id="revModel"></select>
        <div class="model-info" id="revModelInfo">モデル情報を読み込み中...</div>
      </div>
      <div class="row2">
        <div class="field">
          <label>Thinking</label>
          <select id="revThinking">
            <option value="auto">auto（モデル既定）</option>
            <option value="off">off</option>
            <option value="low">low</option>
            <option value="medium">medium</option>
            <option value="high">high</option>
          </select>
        </div>
        <div class="field">
          <label>音声エンジン</label>
          <select id="revEngine">
            <option value="aivis">AivisSpeech (まお)</option>
            <option value="edge">Edge TTS (Nanami)</option>
          </select>
        </div>
      </div>
      <label class="check-row"><input type="checkbox" id="revDoRender" checked /> 反映後に MP4 動画も再生成する</label>
      <button class="primary" id="runReviseBtn">指摘を omp で反映して再生成</button>
      <button id="runRenderOnlyBtn">LLM なしで動画だけ再レンダリング</button>
      <div id="auditSummaryBox"></div>
    </div>
  </section>
</div>

<!-- 新規生成モーダル -->
<div class="modal-bg" id="newModal">
  <div class="modal">
    <div class="modal-head">
      <span>新規テーマを omp で生成（モデル比較対応）</span>
      <button class="sm" id="closeNewBtn">✕</button>
    </div>
    <div class="modal-body">
      <div class="field">
        <label>解説テーマ（1 行で OK）</label>
        <input id="newTopic" placeholder="例：OAuth 2.0 と OIDC の違いと安全な設計" />
      </div>
      <div class="row2">
        <div class="field">
          <label>Slug（モデル比較時は -sonnet / -haiku 等も便利）</label>
          <input id="newSlug" placeholder="例：oauth-oidc-sonnet" />
        </div>
        <div class="field">
          <label>スライド枚数目安</label>
          <input id="newSlides" type="number" min="5" max="12" value="9" />
        </div>
      </div>
      <div class="field">
        <label>omp モデル選択（プロバイダ / 検索 / 正確な selector）</label>
        <div class="row2">
          <select id="newProvider"></select>
          <input id="newModelSearch" placeholder="例: sonnet / haiku / gpt / gemini" />
        </div>
        <select id="newModel"></select>
        <div class="model-info" id="newModelInfo">-</div>
      </div>
      <div class="row2">
        <div class="field">
          <label>Thinking レベル</label>
          <select id="newThinking">
            <option value="auto">auto</option>
            <option value="off">off</option>
            <option value="low">low</option>
            <option value="medium">medium</option>
            <option value="high">high</option>
          </select>
        </div>
        <div class="field">
          <label>音声エンジン</label>
          <select id="newEngine">
            <option value="aivis">AivisSpeech (まお)</option>
            <option value="edge">Edge TTS (Nanami)</option>
          </select>
        </div>
      </div>
      <label class="check-row"><input type="checkbox" id="newDoRender" checked /> スライド生成後に MP4 動画まで自動レンダリングする</label>
      <label class="check-row"><input type="checkbox" id="newDoInject" checked /> 対応する guides/&lt;slug&gt;.html があれば自動埋め込みする</label>
    </div>
    <div class="modal-foot">
      <button id="cancelNewBtn">キャンセル</button>
      <button class="primary" id="startNewBtn">omp で生成開始</button>
    </div>
  </div>
</div>

<script>
const state = {
  modelsData: { roles: {}, providers: [], models: [] },
  decks: [],
  runs: [],
  selectedSlug: null,
  selectedDeck: null,
  activeTab: "video",
  job: null,
  logOpen: true
};

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

async function api(url, opts) {
  const r = await fetch(url, opts);
  const d = await r.json();
  if (!r.ok) throw new Error(d.error || r.statusText);
  return d;
}

// ---------- Model Selector Wiring ----------
function bindModelPicker(provEl, searchEl, modelEl, infoEl) {
  const fillProviders = () => {
    const provs = state.modelsData.providers || [];
    provEl.innerHTML = '<option value="__roles__">★ omp 設定ロール (default/slow/smol)</option><option value="__all__">全プロバイダ</option>' +
      provs.map(p => \`<option value="\${esc(p.name)}">\${esc(p.name)} (\${p.count})</option>\`).join("");
    provEl.value = "__roles__";
  };
  const fillModels = () => {
    const pv = provEl.value;
    const q = searchEl.value.trim().toLowerCase();
    const all = state.modelsData.models || [];
    let list = [];
    if (pv === "__roles__") {
      const roles = state.modelsData.roles || {};
      const roleOpts = Object.entries(roles).map(([rk, rv]) => {
        const cleanSel = rv.replace(/:(off|minimal|low|medium|high|xhigh|max|persistent|auto)$/, "");
        const matched = all.find(m => m.selector === cleanSel);
        return {
          selector: cleanSel,
          label: \`[role:\${rk}] \${cleanSel}\`,
          meta: matched || { selector: cleanSel, name: rv, contextWindow: 0 }
        };
      });
      const popular = all.filter(m =>
        /^(anthropic|openai-codex|antigravity-cli|ollama)$/.test(m.provider) &&
        (!q || (m.selector + " " + m.name).toLowerCase().includes(q))
      ).slice(0, 60).map(m => ({ selector: m.selector, label: \`\${m.selector} — \${m.name}\`, meta: m }));
      list = [...roleOpts.filter(x => !q || x.label.toLowerCase().includes(q)), ...popular];
    } else {
      list = all
        .filter(m => (pv === "__all__" || m.provider === pv) && (!q || (m.selector + " " + m.name).toLowerCase().includes(q)))
        .slice(0, 200)
        .map(m => ({ selector: m.selector, label: \`\${m.selector} — \${m.name}\`, meta: m }));
    }
    const prev = modelEl.value;
    modelEl.innerHTML = list.map(it => \`<option value="\${esc(it.selector)}">\${esc(it.label)}</option>\`).join("") || '<option value="">該当モデルなし</option>';
    if (prev && list.some(it => it.selector === prev)) modelEl.value = prev;
    updateInfo();
  };
  const updateInfo = () => {
    const sel = modelEl.value;
    const m = (state.modelsData.models || []).find(x => x.selector === sel);
    if (!m) { infoEl.textContent = sel ? \`selector: \${sel}\` : "モデル未選択"; return; }
    const cost = m.costIn != null ? \`in $\${m.costIn}/M · out $\${m.costOut}/M\` : "pricing: n/a";
    const ctx = m.contextWindow ? \`\${Math.round(m.contextWindow / 1000)}K ctx\` : "";
    const th = m.thinking?.length ? \`thinking: \${m.thinking.join(",")}\` : "thinking: -";
    infoEl.textContent = \`\${m.selector} | \${ctx} | \${cost} | \${th}\`;
  };
  provEl.addEventListener("change", fillModels);
  searchEl.addEventListener("input", fillModels);
  modelEl.addEventListener("change", updateInfo);
  return { refresh: () => { fillProviders(); fillModels(); } };
}

const revPicker = bindModelPicker($("revProvider"), $("revModelSearch"), $("revModel"), $("revModelInfo"));
const newPicker = bindModelPicker($("newProvider"), $("newModelSearch"), $("newModel"), $("newModelInfo"));

async function loadModels(force = false) {
  try {
    state.modelsData = await api("/api/models" + (force ? "?refresh=1" : ""));
    revPicker.refresh();
    newPicker.refresh();
  } catch (e) {
    $("revModelInfo").textContent = "モデル取得失敗: " + e.message;
  }
}

async function checkHealth() {
  try {
    const h = await api("/api/health");
    const pill = $("aivisPill");
    pill.className = "pill " + (h.aivisOnline ? "ok" : "warn");
    $("aivisTxt").textContent = h.aivisOnline ? "AivisSpeech: Online" : "AivisSpeech: Offline (edge可)";
  } catch {}
}

async function loadDecks(keepSelection = true) {
  const d = await api("/api/decks");
  state.decks = d.decks || [];
  state.runs = d.runs || [];
  $("deckCount").textContent = String(state.decks.length);
  $("deckList").innerHTML = state.decks.map(dk => \`
    <button class="deck-item \${dk.slug === state.selectedSlug ? "active" : ""}" data-slug="\${esc(dk.slug)}">
      <div class="deck-slug">
        <span>\${esc(dk.slug)}</span>
        \${dk.hasVideo ? \`<span class="badge-mp4">MP4 \${dk.videoMB}MB</span>\` : ""}
      </div>
      <div class="deck-title">\${esc(dk.title || dk.slug)}</div>
      <div class="deck-meta">
        <span>\${dk.slideCount} 枚</span>
        \${dk.lastModel ? \`<span>\${esc(dk.lastModel.split("/").pop())}</span>\` : ""}
      </div>
    </button>
  \`).join("");
  if (!keepSelection || !state.selectedSlug || !state.decks.some(x => x.slug === state.selectedSlug)) {
    if (state.decks[0]) await selectDeck(state.decks[0].slug);
  } else {
    await selectDeck(state.selectedSlug);
  }
}

async function selectDeck(slug) {
  state.selectedSlug = slug;
  document.querySelectorAll(".deck-item").forEach(el => el.classList.toggle("active", el.dataset.slug === slug));
  const detail = await api("/api/deck/" + encodeURIComponent(slug));
  state.selectedDeck = detail;
  $("activeSlugBadge").textContent = slug;

  const link = $("openGuideLink");
  if (detail.hasGuide) { link.style.display = "inline"; link.href = detail.guideUrl; }
  else { link.style.display = "none"; }

  const sel = $("revSlideHint");
  const slides = detail.spec?.slides || [];
  sel.innerHTML = '<option value="">全スライド（自動判断）</option>' +
    slides.map((s, i) => \`<option value="スライド \${i + 1} (\${esc(s.tab || s.type)})">スライド \${i + 1}: \${esc(s.tab || s.title || s.type)}</option>\`).join("");

  const box = $("auditSummaryBox");
  const issues = detail.auditIssues || [];
  if (issues.length === 0) {
    box.innerHTML = '<div class="audit-ok">✓ 読み上げ誤読監査: 0 件（そのまま動画化 OK）</div>';
  } else {
    box.innerHTML = \`<div class="audit-warn">⚠ 読み上げ要確認: \${issues.length} 件<br>\${issues.slice(0, 4).map(it => \`[\${esc(it.beat)}] \${esc(it.match)}\`).join("<br>")}</div>\`;
  }
  renderStage();
}

function renderStage() {
  const body = $("stageBody");
  const d = state.selectedDeck;
  if (!d) return;

  if (state.activeTab === "video") {
    if (!d.hasVideo) {
      body.innerHTML = '<div class="audit-warn">このデッキの MP4 動画はまだ生成されていません。右の「動画だけ再レンダリング」から生成できます。</div>';
      return;
    }
    const bust = Date.now();
    body.innerHTML = \`
      <div class="video-wrap">
        <video id="studioVideo" controls playsinline src="\${esc(d.videoUrl)}?t=\${bust}"></video>
        <div class="video-ctrls">
          <div style="display:flex; gap:6px; align-items:center;">
            <span style="font-size:0.75rem; color:var(--muted);">再生速度:</span>
            <button class="sm active" data-rate="1">1x</button>
            <button class="sm" data-rate="1.25">1.25x</button>
            <button class="sm" data-rate="1.5">1.5x</button>
            <button class="sm" data-rate="2">2x</button>
          </div>
          <div style="font-family:var(--mono); font-size:0.75rem; color:var(--muted);">
            \${esc(d.slug)}.mp4 (\${d.videoMB} MB) · \${d.spec?.slides?.length || 0} スライド
          </div>
        </div>
      </div>\`;
    body.querySelectorAll("[data-rate]").forEach(btn => {
      btn.addEventListener("click", () => {
        const v = $("studioVideo");
        if (v) v.playbackRate = Number(btn.dataset.rate);
        body.querySelectorAll("[data-rate]").forEach(b => b.classList.toggle("active", b === btn));
      });
    });
  } else if (state.activeTab === "slides") {
    body.innerHTML = \`<iframe class="preview-frame" src="/preview/\${encodeURIComponent(d.slug)}?t=\${Date.now()}"></iframe>\`;
  } else if (state.activeTab === "json") {
    const issuesHtml = (d.auditIssues || []).length
      ? \`<div class="audit-warn">\${d.auditIssues.map(it => \`[\${esc(it.beat)}] "\${esc(it.match)}" — \${esc(it.reason)}\`).join("<br>")}</div>\`
      : '<div class="audit-ok">✓ 読み上げ監査 0 件</div>';
    body.innerHTML = \`
      \${issuesHtml}
      <div style="font-size:0.78rem; font-weight:800; color:var(--muted);">decks/\${esc(d.slug)}.deck.json</div>
      <pre class="code-view">\${esc(JSON.stringify(d.spec, null, 2))}</pre>
      \${d.brief ? \`<div style="font-size:0.78rem; font-weight:800; color:var(--muted);">decks/\${esc(d.slug)}.brief.md</div><pre class="code-view">\${esc(d.brief)}</pre>\` : ""}
    \`;
  } else if (state.activeTab === "runs") {
    const rows = state.runs || [];
    if (!rows.length) {
      body.innerHTML = '<div style="color:var(--muted); padding:16px;">まだ Studio からの実行履歴がありません。モデルを変えて生成・指摘するとここに比較表が溜まります。</div>';
      return;
    }
    body.innerHTML = \`
      <table class="runs-tbl">
        <thead>
          <tr><th>時刻</th><th>Slug</th><th>種類</th><th>解決モデル</th><th>Thinking</th><th>Tokens (in/out)</th><th>Cost</th><th>所要時間</th><th>状態</th></tr>
        </thead>
        <tbody>
          \${rows.map(r => \`
            <tr>
              <td class="mono">\${esc((r.startedAt || "").slice(5, 16).replace("T", " "))}</td>
              <td class="mono"><a href="#" data-jump-slug="\${esc(r.slug)}" style="color:var(--blue); text-decoration:none;">\${esc(r.slug)}</a></td>
              <td>\${esc(r.kind)}</td>
              <td class="mono">\${esc(r.resolvedModel || r.requestedModel)}</td>
              <td class="mono">\${esc(r.thinking || "-")}</td>
              <td class="mono">\${(r.tokens?.total || 0).toLocaleString()} (\${(r.tokens?.input || 0).toLocaleString()}/\${(r.tokens?.output || 0).toLocaleString()})</td>
              <td class="mono">$\${Number(r.costUSD || 0).toFixed(4)}</td>
              <td class="mono">\${r.elapsedSec ?? "-"}s</td>
              <td style="color:\${r.status === "done" ? "var(--green)" : r.status === "error" ? "var(--red)" : "var(--amber)"}">\${esc(r.status)}</td>
            </tr>
          \`).join("")}
        </tbody>
      </table>\`;
    body.querySelectorAll("[data-jump-slug]").forEach(a => a.addEventListener("click", (e) => {
      e.preventDefault();
      state.activeTab = "video";
      document.querySelectorAll("[data-tab]").forEach(b => b.classList.toggle("active", b.dataset.tab === "video"));
      selectDeck(a.dataset.jumpSlug);
    }));
  }
}

// ---------- Live Job UI & SSE ----------
function renderJobBar(job) {
  state.job = job;
  const bar = $("jobBar");
  const pill = $("jobPill");
  if (!job) {
    bar.classList.remove("show");
    pill.className = "pill";
    $("jobTxt").textContent = "待機中";
    return;
  }
  bar.classList.add("show");
  const running = job.status === "running";
  pill.className = "pill " + (running ? "run" : job.status === "done" ? "ok" : "warn");
  $("jobTxt").textContent = running ? \`実行中: \${job.slug} (\${job.stage})\` : \`\${job.status}: \${job.slug}\`;
  $("cancelJobBtn").style.display = running ? "inline-block" : "none";
  $("runReviseBtn").disabled = running;
  $("runRenderOnlyBtn").disabled = running;
  $("startNewBtn").disabled = running;

  document.querySelectorAll("#stepper .step-chip").forEach(el => {
    const st = job.stages?.[el.dataset.st] || "pending";
    el.className = "step-chip " + st;
  });
  $("jobModelStat").textContent = job.resolvedModel || job.requestedModel || "-";
  $("jobTokStat").textContent = \`\${(job.tokens?.total || 0).toLocaleString()} tok\`;
  $("jobCostStat").textContent = \`$\${Number(job.costUSD || 0).toFixed(4)}\`;
  $("jobTimeStat").textContent = \`\${job.elapsedSec || 0}s\`;
}

function appendLog(item) {
  const box = $("logBox");
  const div = document.createElement("div");
  div.className = "log-line " + (item.stream || "info");
  div.textContent = \`[\${item.ts}] \${item.text}\`;
  box.appendChild(div);
  box.scrollTop = box.scrollHeight;
}

function connectSSE() {
  const es = new EventSource("/api/events");
  es.addEventListener("job", (e) => renderJobBar(JSON.parse(e.data)));
  es.addEventListener("log", (e) => appendLog(JSON.parse(e.data)));
  es.addEventListener("refresh", async (e) => {
    const d = JSON.parse(e.data);
    await loadDecks(true);
    if (d.slug) await selectDeck(d.slug);
  });
}

// ---------- UI Actions ----------
$("deckList").addEventListener("click", (e) => {
  const btn = e.target.closest("[data-slug]");
  if (btn) selectDeck(btn.dataset.slug);
});
document.querySelectorAll("[data-tab]").forEach(btn => {
  btn.addEventListener("click", () => {
    state.activeTab = btn.dataset.tab;
    document.querySelectorAll("[data-tab]").forEach(b => b.classList.toggle("active", b === btn));
    renderStage();
  });
});
$("reloadDecksBtn").addEventListener("click", () => loadDecks(true));
$("refreshModelsBtn").addEventListener("click", () => loadModels(true));
$("toggleLogBtn").addEventListener("click", () => {
  state.logOpen = !state.logOpen;
  $("logBox").style.display = state.logOpen ? "block" : "none";
});
$("grabTimeBtn").addEventListener("click", () => {
  const v = $("studioVideo");
  if (!v) return alert("動画タブを開いて再生位置に合わせてから押してください");
  const sec = Math.floor(v.currentTime || 0);
  const mm = String(Math.floor(sec / 60)).padStart(2, "0");
  const ss = String(sec % 60).padStart(2, "0");
  const ta = $("revFeedback");
  ta.value = \`[\${mm}:\${ss} 付近] \` + ta.value;
  ta.focus();
});

$("openNewBtn").addEventListener("click", () => $("newModal").classList.add("open"));
$("closeNewBtn").addEventListener("click", () => $("newModal").classList.remove("open"));
$("cancelNewBtn").addEventListener("click", () => $("newModal").classList.remove("open"));

$("newTopic").addEventListener("input", () => {
  if ($("newSlug").dataset.touched) return;
  const ascii = $("newTopic").value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  $("newSlug").value = ascii || "";
});
$("newSlug").addEventListener("input", () => { $("newSlug").dataset.touched = "1"; });

$("startNewBtn").addEventListener("click", async () => {
  const topic = $("newTopic").value.trim();
  const slug = $("newSlug").value.trim() || ("topic-" + Date.now());
  const model = $("newModel").value;
  if (!topic) return alert("テーマを入力してください");
  if (!model) return alert("omp モデルを選択してください");
  $("logBox").innerHTML = "";
  $("newModal").classList.remove("open");
  try {
    await api("/api/jobs/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        topic, slug, model,
        thinking: $("newThinking").value,
        slides: Number($("newSlides").value || 9),
        engine: $("newEngine").value,
        renderVideo: $("newDoRender").checked,
        injectGuide: $("newDoInject").checked
      })
    });
  } catch (e) { alert(e.message); }
});

$("runReviseBtn").addEventListener("click", async () => {
  if (!state.selectedSlug) return alert("左からデッキを選んでください");
  const feedback = $("revFeedback").value.trim();
  const model = $("revModel").value;
  if (!feedback) return alert("指摘内容を入力してください");
  if (!model) return alert("omp モデルを選択してください");
  $("logBox").innerHTML = "";
  try {
    await api("/api/jobs/revise", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        slug: state.selectedSlug,
        feedback,
        slideHint: $("revSlideHint").value,
        model,
        thinking: $("revThinking").value,
        engine: $("revEngine").value,
        renderVideo: $("revDoRender").checked,
        injectGuide: true
      })
    });
    $("revFeedback").value = "";
  } catch (e) { alert(e.message); }
});

$("runRenderOnlyBtn").addEventListener("click", async () => {
  if (!state.selectedSlug) return alert("左からデッキを選んでください");
  $("logBox").innerHTML = "";
  try {
    await api("/api/jobs/render", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ slug: state.selectedSlug, engine: $("revEngine").value })
    });
  } catch (e) { alert(e.message); }
});

$("cancelJobBtn").addEventListener("click", async () => {
  if (!state.job?.id) return;
  await api("/api/jobs/" + encodeURIComponent(state.job.id) + "/cancel", { method: "POST" });
});

setInterval(() => {
  if (state.job && state.job.status === "running") {
    const sec = ((Date.now() - new Date(state.job.startedAt).getTime()) / 1000).toFixed(1);
    $("jobTimeStat").textContent = sec + "s";
  }
}, 500);

connectSSE();
checkHealth();
loadModels();
loadDecks(false);
</script>
</body>
</html>`;

// ---------- HTTP Server ----------
const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".md": "text/plain; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".mp4": "video/mp4"
};

function sendJson(res, status, data) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(JSON.stringify(data));
}

function readBody(req) {
  return new Promise((res, rej) => {
    let body = "";
    req.on("data", c => { body += c; if (body.length > 2 * 1024 * 1024) rej(new Error("Body too large")); });
    req.on("end", () => { try { res(body ? JSON.parse(body) : {}); } catch { rej(new Error("Invalid JSON")); } });
    req.on("error", rej);
  });
}

function serveStaticWithRange(req, res, filePath) {
  if (!existsSync(filePath)) { res.writeHead(404); res.end("Not found"); return; }
  const st = statSync(filePath);
  if (!st.isFile()) { res.writeHead(404); res.end("Not found"); return; }
  const type = MIME[extname(filePath).toLowerCase()] || "application/octet-stream";
  const range = req.headers.range;
  if (range) {
    const m = /bytes=(\d*)-(\d*)/.exec(range);
    const start = m && m[1] ? Number(m[1]) : 0;
    const end = m && m[2] ? Math.min(Number(m[2]), st.size - 1) : st.size - 1;
    res.writeHead(206, {
      "Content-Range": `bytes ${start}-${end}/${st.size}`,
      "Accept-Ranges": "bytes",
      "Content-Length": end - start + 1,
      "Content-Type": type,
      "Cache-Control": "no-store"
    });
    createReadStream(filePath, { start, end }).pipe(res);
  } else {
    res.writeHead(200, { "Content-Type": type, "Content-Length": st.size, "Accept-Ranges": "bytes", "Cache-Control": "no-store" });
    createReadStream(filePath).pipe(res);
  }
}

const server = http.createServer(async (req, res) => {
  try {
    const u = new URL(req.url || "/", `http://${HOST}:${PORT}`);
    const p = u.pathname;

    if (p === "/" || p === "/studio") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(STUDIO_HTML);
      return;
    }

    if (p === "/api/health") {
      let aivisOnline = false;
      try {
        const r = await fetch(`${AIVIS_URL}/version`, { signal: AbortSignal.timeout(1200) });
        aivisOnline = r.ok;
      } catch {}
      return sendJson(res, 200, { ok: true, aivisOnline, aivisUrl: AIVIS_URL });
    }

    if (p === "/api/models") {
      const refresh = u.searchParams.get("refresh") === "1";
      return sendJson(res, 200, getOmpModels(refresh));
    }

    if (p === "/api/decks") {
      const runs = loadRuns();
      const files = readdirSync(DECKS_DIR).filter(f => f.endsWith(".deck.json")).sort();
      const decks = files.map(f => {
        const slug = f.replace(/\.deck\.json$/, "");
        let spec = {};
        try { spec = JSON.parse(readFileSync(join(DECKS_DIR, f), "utf8")); } catch {}
        const vidPath = join(VIDEO_DIR, `${slug}.mp4`);
        const hasVideo = existsSync(vidPath);
        const videoMB = hasVideo ? (statSync(vidPath).size / (1024 * 1024)).toFixed(1) : null;
        const lastRun = runs.find(r => r.slug === slug && r.resolvedModel && r.resolvedModel !== "-");
        return {
          slug,
          title: spec.title || slug,
          slideCount: (spec.slides || []).length,
          hasVideo,
          videoMB,
          hasGuide: existsSync(join(ROOT, "guides", `${slug}.html`)),
          lastModel: lastRun?.resolvedModel || null
        };
      });
      return sendJson(res, 200, { decks, runs });
    }

    if (p.startsWith("/api/deck/")) {
      const slug = decodeURIComponent(p.slice("/api/deck/".length));
      const deckPath = join(DECKS_DIR, `${slug}.deck.json`);
      if (!existsSync(deckPath)) return sendJson(res, 404, { error: "Deck not found" });
      const spec = JSON.parse(readFileSync(deckPath, "utf8"));
      const briefPath = join(DECKS_DIR, `${slug}.brief.md`);
      const brief = existsSync(briefPath) ? readFileSync(briefPath, "utf8") : "";
      const vidPath = join(VIDEO_DIR, `${slug}.mp4`);
      const hasVideo = existsSync(vidPath);
      const videoMB = hasVideo ? (statSync(vidPath).size / (1024 * 1024)).toFixed(1) : null;
      const hasGuide = existsSync(join(ROOT, "guides", `${slug}.html`));
      let auditIssues = [];
      let compileWarnings = [];
      try {
        const { block, warnings } = compileDeckSpec(spec);
        compileWarnings = warnings;
        auditIssues = auditCompiledBlock(block);
      } catch (e) {
        compileWarnings = [e.message];
      }
      return sendJson(res, 200, {
        slug, spec, brief, hasVideo, videoMB,
        videoUrl: hasVideo ? `/assets/video/${encodeURIComponent(slug)}.mp4` : null,
        hasGuide,
        guideUrl: hasGuide ? `/guides/${encodeURIComponent(slug)}.html` : null,
        auditIssues, compileWarnings
      });
    }

    if (p.startsWith("/preview/")) {
      const slug = decodeURIComponent(p.slice("/preview/".length));
      const html = renderStandalonePreviewHtml(slug);
      if (!html) { res.writeHead(404); res.end("Deck not found"); return; }
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
      res.end(html);
      return;
    }

    if (p === "/api/events") {
      res.writeHead(200, {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        "Connection": "keep-alive"
      });
      sseClients.add(res);
      if (activeJob) {
        res.write(`event: job\ndata: ${JSON.stringify(emitJobState(activeJob))}\n\n`);
        for (const l of activeJob.logs.slice(-60)) {
          res.write(`event: log\ndata: ${JSON.stringify({ jobId: activeJob.id, ...l })}\n\n`);
        }
      }
      req.on("close", () => sseClients.delete(res));
      return;
    }

    if (p === "/api/jobs/generate" && req.method === "POST") {
      if (activeJob?.status === "running") return sendJson(res, 409, { error: "別のジョブが実行中です。完了または中止後に実行してください。" });
      const body = await readBody(req);
      const snap = await startGenerateJob(body);
      return sendJson(res, 200, snap);
    }

    if (p === "/api/jobs/revise" && req.method === "POST") {
      if (activeJob?.status === "running") return sendJson(res, 409, { error: "別のジョブが実行中です。" });
      const body = await readBody(req);
      const snap = await startReviseJob(body);
      return sendJson(res, 200, snap);
    }

    if (p === "/api/jobs/render" && req.method === "POST") {
      if (activeJob?.status === "running") return sendJson(res, 409, { error: "別のジョブが実行中です。" });
      const body = await readBody(req);
      const snap = await startRenderOnlyJob(body);
      return sendJson(res, 200, snap);
    }

    if (p.startsWith("/api/jobs/") && p.endsWith("/cancel") && req.method === "POST") {
      if (activeJob && activeJob.status === "running") {
        activeJob.cancelled = true;
        if (activeChild) try { activeChild.kill("SIGTERM"); } catch {}
        pushLog(activeJob, "キャンセルを要求しました...", "warn");
      }
      return sendJson(res, 200, { ok: true });
    }

    // Static repo assets (/assets/*, /guides/*, /decks/*)
    const rel = normalize(decodeURIComponent(p)).replace(/^\/+/, "");
    if (/^(assets|guides|decks)\//.test(rel) && !rel.includes("..")) {
      return serveStaticWithRange(req, res, join(ROOT, rel));
    }

    res.writeHead(404);
    res.end("Not found");
  } catch (e) {
    sendJson(res, 500, { error: e.message });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`Deck Studio listening on http://${HOST}:${PORT}`);
  console.log(`  Root: ${ROOT}`);
  console.log(`  AivisSpeech: ${AIVIS_URL}`);
});

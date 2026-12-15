#!/usr/bin/env node
// 弱い / 軽量モデル（omp --model haiku / terra 等）から
// テーマ1行 -> ベース資料 -> Deck Spec JSON -> 検証＆自動リトライ -> ガイド注入 -> HD動画化
// を一気通貫で実行し、各工程のトークン使用量・コスト・所要時間を正確に計測するスクリプト。
//
// 使い方:
//   node scripts/omp-make-deck.mjs "Dockerの仕組みとコンテナ開発の基本" --slug linux-docker --model haiku --slides 8 --render --engine aivis
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { resolve, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import { compileDeckSpec, injectDeckIntoGuideHtml } from "./compile-deck.mjs";
import { auditPronunciation } from "./ja-pronunciation.mjs";
import { renderSlideVideo } from "./render-slide-video.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const topic = args.find(a => !a.startsWith("--"));
const opt = (name, def) => { const i = args.indexOf(name); return i >= 0 && args[i + 1] ? args[i + 1] : def; };

if (!topic) {
  console.error('使い方: node scripts/omp-make-deck.mjs "<テーマ>" --slug <slug> [--model haiku] [--slides 8] [--render] [--engine aivis|edge] [--no-inject]');
  process.exit(1);
}

const SLUG = opt("--slug", "topic-" + Date.now());
const MODEL = opt("--model", "haiku");
const SLIDES = opt("--slides", "8");
const DO_RENDER = args.includes("--render");
const DO_INJECT = !args.includes("--no-inject");
const ENGINE = opt("--engine", "aivis");

function runOmpJson(prompt, maxTimeSec = 150) {
  const t0 = performance.now();
  return new Promise((res, rej) => {
    const p = spawn("omp", [
      "-p", "--mode", "json", "--no-session", "--no-tools", "--no-extensions", "--no-skills", "--no-rules", "--no-context-files",
      "--model", MODEL, "--max-time", String(maxTimeSec), prompt
    ], { stdio: ["ignore", "pipe", "pipe"] });
    let out = "", err = "";
    p.stdout.on("data", d => out += d);
    p.stderr.on("data", d => err += d);
    p.on("close", code => {
      const elapsedSec = (performance.now() - t0) / 1000;
      if (code !== 0) return rej(new Error(`omp failed (${code}): ${err || out.slice(-400)}`));
      let text = "";
      let usage = { input: 0, output: 0, reasoningTokens: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, costTotal: 0 };
      let resolvedModel = MODEL;
      for (const line of out.split("\n")) {
        const s = line.trim();
        if (!s.startsWith("{")) continue;
        try {
          const ev = JSON.parse(s);
          if (ev.type === "message_end" && ev.message?.role === "assistant") {
            const chunks = (ev.message.content || []).filter(c => c.type === "text").map(c => c.text);
            if (chunks.length) text = chunks.join("\n").trim();
            if (ev.message.upstreamModel || ev.message.model) resolvedModel = ev.message.upstreamModel || ev.message.model;
            const u = ev.message.usage;
            if (u) {
              usage.input += u.input || 0;
              usage.output += u.output || 0;
              usage.reasoningTokens += u.reasoningTokens || 0;
              usage.cacheRead += u.cacheRead || 0;
              usage.cacheWrite += u.cacheWrite || 0;
              usage.totalTokens += u.totalTokens || 0;
              usage.costTotal += u.cost?.total ?? ((u.cost?.input || 0) + (u.cost?.output || 0) + (u.cost?.cacheRead || 0) + (u.cost?.cacheWrite || 0));
            }
          }
        } catch {}
      }
      res({ text, usage, resolvedModel, elapsedSec });
    });
  });
}

function extractJsonObject(raw) {
  const first = raw.indexOf("{");
  const last = raw.lastIndexOf("}");
  if (first < 0 || last <= first) throw new Error("出力に JSON オブジェクトが見つかりません");
  return JSON.parse(raw.slice(first, last + 1));
}

const totalStart = performance.now();
const metrics = { slug: SLUG, requestedModel: MODEL, resolvedModel: MODEL, stages: {} };
const decksDir = join(ROOT, "decks");
mkdirSync(decksDir, { recursive: true });
const p1Template = readFileSync(join(decksDir, "_prompts", "step1-brief.md"), "utf8");
const p2Template = readFileSync(join(decksDir, "_prompts", "step2-deck-json.md"), "utf8");

// Step 1: ベース資料作成
console.log(`[1/4] Generating brief with omp (${MODEL}) ...`);
const s1 = await runOmpJson(`${p1Template}\n\n---\n# 今回のテーマ\n${topic}（slug: ${SLUG}、スライドは ${SLIDES} 枚構成）`, 120);
metrics.resolvedModel = s1.resolvedModel;
metrics.stages.brief = { elapsedSec: Number(s1.elapsedSec.toFixed(2)), ...s1.usage };
const briefPath = join(decksDir, `${SLUG}.brief.md`);
writeFileSync(briefPath, s1.text + "\n");
console.log(`  Saved -> ${briefPath} (${s1.elapsedSec.toFixed(1)}s | in=${s1.usage.input} out=${s1.usage.output} total=${s1.usage.totalTokens} | $${s1.usage.costTotal.toFixed(5)})`);

// Step 2: Deck Spec JSON 変換（最大 2 回試行）
console.log(`[2/4] Converting brief -> Deck Spec JSON with omp (${MODEL}) ...`);
let spec = null;
let lastErr = null;
let prompt2 = `${p2Template}\n\n---\n# 入力ベース資料\n${s1.text}`;
const s2Agg = { attempts: 0, elapsedSec: 0, input: 0, output: 0, reasoningTokens: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, costTotal: 0 };

for (let attempt = 1; attempt <= 2; attempt++) {
  s2Agg.attempts = attempt;
  const r = await runOmpJson(prompt2, 180);
  s2Agg.elapsedSec += r.elapsedSec;
  s2Agg.input += r.usage.input;
  s2Agg.output += r.usage.output;
  s2Agg.reasoningTokens += r.usage.reasoningTokens;
  s2Agg.cacheRead += r.usage.cacheRead;
  s2Agg.cacheWrite += r.usage.cacheWrite;
  s2Agg.totalTokens += r.usage.totalTokens;
  s2Agg.costTotal += r.usage.costTotal;
  try {
    spec = extractJsonObject(r.text);
    const { block, warnings } = compileDeckSpec(spec);
    console.log(`  Attempt ${attempt} OK: ${block.slides.length} slides, ${block.slides.reduce((a, s) => a + s.beats.length, 0)} beats (${r.elapsedSec.toFixed(1)}s | in=${r.usage.input} out=${r.usage.output} | $${r.usage.costTotal.toFixed(5)})`);
    for (const w of warnings) console.warn(`  ⚠ ${w}`);
    lastErr = null;
    break;
  } catch (e) {
    lastErr = e;
    console.warn(`  Attempt ${attempt} validation failed: ${e.message}`);
    prompt2 = `${p2Template}\n\n---\n# 前回の検証エラー（必ず修正して有効な JSON のみ出力）\n${e.message}\n\n---\n# 入力ベース資料\n${s1.text}`;
  }
}
if (lastErr) throw lastErr;
s2Agg.elapsedSec = Number(s2Agg.elapsedSec.toFixed(2));
metrics.stages.deckJson = s2Agg;

const deckPath = join(decksDir, `${SLUG}.deck.json`);
writeFileSync(deckPath, JSON.stringify(spec, null, 2) + "\n");
console.log(`  Saved -> ${deckPath}`);

// Step 3: コンパイル・ガイド自動注入・日本語音声監査
console.log(`[3/4] Compiling, injecting & auditing Japanese TTS readings ...`);
const t3 = performance.now();
const { block, warnings } = compileDeckSpec(spec);
const guideRel = `guides/${SLUG}.html`;
const guideFull = join(ROOT, guideRel);
let injectedMode = "skipped";
if (DO_INJECT && existsSync(guideFull)) {
  injectedMode = injectDeckIntoGuideHtml(guideFull, block);
  console.log(`  Injected (${injectedMode}) -> ${guideRel}`);
}
let issues = [];
for (const [si, sl] of block.slides.entries()) {
  for (const [bi, bt] of sl.beats.entries()) {
    const found = auditPronunciation(bt.speak);
    for (const f of found) issues.push({ beat: `S${si + 1}.${bi + 1}`, match: f.match, reason: f.reason });
  }
}
const s3Sec = (performance.now() - t3) / 1000;
metrics.stages.compileAndAudit = {
  elapsedSec: Number(s3Sec.toFixed(3)),
  slides: block.slides.length,
  beats: block.slides.reduce((a, s) => a + s.beats.length, 0),
  warnings: warnings.length,
  auditIssues: issues.length,
  injected: injectedMode
};
if (issues.length === 0) console.log("  ✓ 0 reading issues");
else {
  console.log(`  ⚠ ${issues.length} reading audit items:`);
  for (const it of issues) console.log(`    - [${it.beat}] "${it.match}": ${it.reason}`);
}

// Step 4: 動画レンダリング（任意 --render）
if (DO_RENDER) {
  console.log(`[4/4] Rendering HD video with engine=${ENGINE} ...`);
  const t4 = performance.now();
  const vRes = await renderSlideVideo(deckPath, { engine: ENGINE });
  metrics.stages.renderVideo = {
    elapsedSec: Number(((performance.now() - t4) / 1000).toFixed(2)),
    engine: ENGINE,
    sizeKB: vRes.sizeKB,
    videoSec: Number(vRes.durationSec.toFixed(2)),
    audioSec: Number(vRes.audioDurationSec.toFixed(2)),
    syncDeltaSec: Number(vRes.syncDeltaSec.toFixed(3))
  };
}

const llmTotalIn = s1.usage.input + s2Agg.input;
const llmTotalOut = s1.usage.output + s2Agg.output;
const llmTotalTokens = s1.usage.totalTokens + s2Agg.totalTokens;
const llmTotalCost = s1.usage.costTotal + s2Agg.costTotal;
metrics.totals = {
  totalElapsedSec: Number(((performance.now() - totalStart) / 1000).toFixed(2)),
  llmElapsedSec: Number((s1.elapsedSec + s2Agg.elapsedSec).toFixed(2)),
  llmInputTokens: llmTotalIn,
  llmOutputTokens: llmTotalOut,
  llmTotalTokens,
  llmCostUSD: Number(llmTotalCost.toFixed(5))
};

console.log("\n=== PIPELINE METRICS SUMMARY ===");
console.log(JSON.stringify(metrics, null, 2));

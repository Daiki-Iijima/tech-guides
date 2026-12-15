#!/usr/bin/env node
// 定型・高品質スライド動画生成エンジン（1280x720 HD / 24fps H.264 + AAC）
// 入力: decks/<slug>.deck.json または guides/<slug>.html
// 出力: assets/video/<slug>.mp4
//
// 使い方:
//   node scripts/render-slide-video.mjs decks/lang-csharp.deck.json
//   node scripts/render-slide-video.mjs guides/lang-csharp.html [--voice ja-JP-NanamiNeural] [--rate +4%] [--no-sfx] [--no-intro]
import { readFileSync, writeFileSync, mkdirSync, rmSync, existsSync, statSync, copyFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { resolve, dirname, basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn, execFileSync } from "node:child_process";
import http from "node:http";
import vm from "node:vm";
import { compileDeckSpec } from "./compile-deck.mjs";
import { normalizeForJapaneseTTS, ACCENT_DICT } from "./ja-pronunciation.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

function escapeHtml(s) {
  return String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function loadDeckFromInput(inputPath) {
  const full = resolve(ROOT, inputPath);
  if (!existsSync(full)) throw new Error(`入力ファイルが見つかりません: ${full}`);

  if (full.endsWith(".json")) {
    const spec = JSON.parse(readFileSync(full, "utf8"));
    const { block, warnings, meta } = compileDeckSpec(spec);
    for (const w of warnings) console.warn(`⚠ ${w}`);
    return {
      slug: meta.slug,
      title: meta.title,
      subtitle: meta.subtitle,
      defaultVoice: meta.voice,
      defaultRate: meta.rate,
      extraDict: spec.pronunciation || {},
      deckBlock: block,
      guideMeta: { title: meta.title, badge: "スライド解説", storageKey: `tg_vid_${meta.slug}`, defaultTheme: "dark" }
    };
  }

  // guides/<slug>.html からの直接読み込みにも対応
  const slug = basename(full, ".html");
  const html = readFileSync(full, "utf8");
  const m = /<script>([\s\S]*?)<\/script>\s*<script\s+src="\.\.\/assets\/guide-engine\.js"/i.exec(html);
  if (!m) throw new Error("GUIDE_CONFIG が見つかりません");
  const cfg = vm.runInNewContext(m[1] + ";\nGUIDE_CONFIG;", Object.create(null), { timeout: 2000 });
  let deckBlock = null;
  for (const ch of cfg.chapters || []) {
    for (const b of ch.blocks || []) if (b.type === "slide-deck") { deckBlock = b; break; }
    if (deckBlock) break;
  }
  if (!deckBlock || !deckBlock.slides?.length) throw new Error(`${slug} に slide-deck ブロックがありません`);
  return {
    slug,
    title: deckBlock.title || cfg.meta?.title || slug,
    subtitle: `${deckBlock.slides.length} 枚のスライドで一気に理解`,
    defaultVoice: "ja-JP-NanamiNeural",
    defaultRate: "+4%",
    extraDict: {},
    deckBlock,
    guideMeta: { ...cfg.meta, storageKey: `tg_vid_${slug}` }
  };
}

export async function renderSlideVideo(inputPath, options = {}) {
  const loaded = loadDeckFromInput(inputPath);
  const ENGINE = (options.engine || "edge").toLowerCase(); // "edge" | "aivis" | "voicevox"
  const VOICE = options.voice || loaded.defaultVoice || "ja-JP-NanamiNeural";
  const RATE = options.rate || loaded.defaultRate || "+4%";
  const PITCH = options.pitch || "+0Hz";
  const VV_URL = options.apiUrl || (ENGINE === "aivis" ? "http://127.0.0.1:10101" : "http://127.0.0.1:50021");
  let VV_SPEAKER = options.speaker !== undefined ? Number(options.speaker) : null;
  const USE_SFX = options.sfx !== false;
  const USE_INTRO = options.intro !== false;
  const { slug, title, subtitle, extraDict, deckBlock, guideMeta } = loaded;

  const workDir = join("/tmp", `tg-video-${slug}-${Date.now()}`);
  const audioDir = join(workDir, "audio");
  const frameDir = join(workDir, "frames");
  mkdirSync(audioDir, { recursive: true });
  mkdirSync(frameDir, { recursive: true });

  // 読み上げ字幕を文単位（。！？）へ分割し、短すぎる断片は前後と結合して自然な字幕チャンクを作る
  function splitSubtitleChunks(htmlText) {
    const raw = String(htmlText || "").replace(/<br\s*\/?>/gi, " ").trim();
    if (!raw) return [""];
    const parts = [];
    let buf = "";
    let inTag = false;
    for (let i = 0; i < raw.length; i++) {
      const ch = raw[i];
      if (ch === "<") inTag = true;
      buf += ch;
      if (ch === ">") { inTag = false; continue; }
      if (!inTag && (ch === "。" || ch === "！" || ch === "？")) {
        parts.push(buf.trim());
        buf = "";
      }
    }
    if (buf.trim()) parts.push(buf.trim());
    // 10文字以下の短い挨拶・相槌（例:「こんにちは！」）は次の文と1行にまとめる
    const merged = [];
    for (const p of parts) {
      const plain = p.replace(/<[^>]+>/g, "");
      if (merged.length && plain.length <= 10) {
        merged[merged.length - 1] += " " + p;
      } else if (merged.length && merged[merged.length - 1].replace(/<[^>]+>/g, "").length <= 10) {
        merged[merged.length - 1] += " " + p;
      } else {
        merged.push(p);
      }
    }
    return merged.length ? merged : [raw];
  }

  // タイムライン構築（読み上げテキストは自動的に日本語発音正規化を通す）
  const timeline = [];
  deckBlock.slides.forEach((sl, sIdx) => {
    (sl.beats || []).forEach((bt, bIdx) => {
      const rawSpeak = (bt.speak || String(bt.text || "").replace(/<[^>]+>/g, "")).trim();
      const speak = normalizeForJapaneseTTS(rawSpeak, extraDict);
      const subtitleHtml = bt.subtitle || bt.text || speak;
      const isSlideStart = bIdx === 0;
      const isSlideEnd = bIdx === sl.beats.length - 1;
      const isVeryLast = sIdx === deckBlock.slides.length - 1 && isSlideEnd;
      timeline.push({
        idx: timeline.length,
        sIdx,
        bIdx,
        layout: sl.layout || "",
        tabLabel: sl.tabLabel || `スライド${sIdx + 1}`,
        speak,
        subtitleChunks: splitSubtitleChunks(subtitleHtml),
        isSlideStart,
        isSlideEnd,
        pauseAfter: isVeryLast ? 1.15 : isSlideEnd ? 0.78 : 0.36
      });
    });
  });

  console.log(`Rendering ${slug}: ${deckBlock.slides.length} slides, ${timeline.length} beats | engine=${ENGINE} voice=${ENGINE === "edge" ? VOICE : (VV_SPEAKER ?? "auto")} rate=${RATE}`);

  // AivisSpeech / VOICEVOX エンジン使用時: 接続確認 + アクセント核辞書（ACCENT_DICT）を自動同期
  if (ENGINE === "aivis" || ENGINE === "voicevox") {
    let speakers;
    try {
      const r = await fetch(`${VV_URL}/speakers`);
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      speakers = await r.json();
    } catch (e) {
      throw new Error(`${ENGINE} エンジン (${VV_URL}) に接続できません。アプリを起動してから再実行してください (${e.message})`);
    }
    if (VV_SPEAKER === null) {
      // AivisSpeech は落ち着いた女性解説声（まお・おちつき 888753763）を優先選択
      const allStyles = (speakers || []).flatMap(sp => (sp.styles || []).map(st => ({ sp: sp.name, ...st })));
      const preferred = allStyles.find(s => /おちつき|ノーマル/.test(s.name) && /まお/.test(s.sp)) || allStyles[0];
      VV_SPEAKER = preferred?.id ?? 0;
    }
    // ユーザー辞書へアクセント核付きで一括登録
    try {
      const existing = await fetch(`${VV_URL}/user_dict`).then(r => r.ok ? r.json() : {});
      const existingSurfaces = new Set(Object.values(existing || {}).map(w => w.surface));
      for (const entry of ACCENT_DICT) {
        if (existingSurfaces.has(entry.surface)) continue;
        const qs = new URLSearchParams({
          surface: entry.surface,
          pronunciation: entry.pronunciation,
          accent_type: String(entry.accent_type),
          word_type: "PROPER_NOUN",
          priority: "9"
        });
        await fetch(`${VV_URL}/user_dict_word?${qs}`, { method: "POST" }).catch(() => {});
      }
    } catch {}
    console.log(`Synced ${ACCENT_DICT.length} accent dictionary entries to ${ENGINE} (speaker=${VV_SPEAKER})`);
  }

  // OpenJTalk / AivisSpeech のモーラ表記（長音→母音展開など）に合わせてアクセント核を直接補正
  const toOpenJTalkKana = (s) => String(s || "")
    .replace(/([アカサタナハマヤラワガザダバパァャ])ー/g, "$1ア")
    .replace(/([イキシチニヒミリギジヂビピィ])ー/g, "$1イ")
    .replace(/([ウクスツヌフムユルグズヅブプゥュ])ー/g, "$1ウ")
    .replace(/([エケセテネヘメレゲゼデベペェ])ー/g, "$1エ")
    .replace(/([オコソトノホモヨロゴゾドボポォョ])ー/g, "$1オ");
  const ACCENT_RULES = ACCENT_DICT.map(e => ({
    kana: toOpenJTalkKana(e.pronunciation),
    accent: e.accent_type
  })).sort((a, b) => b.kana.length - a.kana.length);

  function applyAccentOverrides(query) {
    if (!Array.isArray(query?.accent_phrases)) return query;
    for (const ph of query.accent_phrases) {
      const joined = (ph.moras || []).map(m => m.text).join("");
      for (const rule of ACCENT_RULES) {
        if (joined.startsWith(rule.kana)) {
          ph.accent = rule.accent;
          break;
        }
      }
    }
    return query;
  }

  const rateToSpeedScale = (r) => {
    const m = /^([+-]?\d+(?:\.\d+)?)%$/.exec(String(r || ""));
    return m ? Math.max(0.6, Math.min(1.6, 1 + Number(m[1]) / 100)) : 1.04;
  };

  // Step 1: 音声生成（内容ハッシュ付きキャッシュ対応：見た目だけ直した再レンダリングが 10 倍速い）
  const cacheDir = join("/tmp", "tg-tts-cache");
  mkdirSync(cacheDir, { recursive: true });
  const accentSig = createHash("sha1").update(JSON.stringify(ACCENT_DICT)).digest("hex").slice(0, 8);
  let cacheHits = 0;

  async function genAudio(item) {
    const isLocalEngine = ENGINE === "aivis" || ENGINE === "voicevox";
    const keyPayload = JSON.stringify({
      engine: ENGINE,
      voice: isLocalEngine ? VV_SPEAKER : VOICE,
      rate: RATE,
      pitch: PITCH,
      accentSig: isLocalEngine ? accentSig : "",
      text: item.speak
    });
    const hash = createHash("sha1").update(keyPayload).digest("hex").slice(0, 16);
    const ext = isLocalEngine ? "wav" : "mp3";
    const cacheFile = join(cacheDir, `${ENGINE}_${hash}.${ext}`);
    const outFile = join(audioDir, `raw_${String(item.idx).padStart(3, "0")}.${ext}`);

    if (existsSync(cacheFile) && statSync(cacheFile).size > 512) {
      copyFileSync(cacheFile, outFile);
      cacheHits++;
    } else if (isLocalEngine) {
      const qRes = await fetch(`${VV_URL}/audio_query?${new URLSearchParams({ text: item.speak, speaker: String(VV_SPEAKER) })}`, { method: "POST" });
      if (!qRes.ok) throw new Error(`audio_query failed: ${qRes.status}`);
      const query = applyAccentOverrides(await qRes.json());
      query.speedScale = rateToSpeedScale(RATE);
      query.prePhonemeLength = 0.04;
      query.postPhonemeLength = 0.06;
      const sRes = await fetch(`${VV_URL}/synthesis?${new URLSearchParams({ speaker: String(VV_SPEAKER) })}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(query)
      });
      if (!sRes.ok) throw new Error(`synthesis failed: ${sRes.status}`);
      const buf = Buffer.from(await sRes.arrayBuffer());
      writeFileSync(outFile, buf);
      writeFileSync(cacheFile, buf);
    } else {
      await new Promise((res, rej) => {
        const p = spawn("uvx", [
          "--from", "edge-tts", "edge-tts",
          "--voice", VOICE,
          `--rate=${RATE}`,
          `--pitch=${PITCH}`,
          "--text", item.speak,
          "--write-media", outFile
        ], { stdio: ["ignore", "pipe", "pipe"] });
        let err = "";
        p.stderr.on("data", d => err += d);
        p.on("close", code => code === 0 ? res() : rej(new Error(`edge-tts failed (${code}): ${err}`)));
      });
      copyFileSync(outFile, cacheFile);
    }

    const durStr = execFileSync("ffprobe", [
      "-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", outFile
    ], { encoding: "utf8" }).trim();
    item.mp3 = outFile;
    item.audioDur = Number(durStr);
    item.totalDur = item.audioDur + item.pauseAfter;
  }

  const concurrency = ENGINE === "edge" ? 4 : 2;
  for (let i = 0; i < timeline.length; i += concurrency) {
    await Promise.all(timeline.slice(i, i + concurrency).map(genAudio));
    process.stdout.write(`\rTTS generated: ${Math.min(i + concurrency, timeline.length)} / ${timeline.length} (cache hits: ${cacheHits})`);
  }
  console.log();

  // Step 1.5: 先に 24kHz WAV タイムラインとマスタリング音声を構築し、各ビートの正確な累積時刻（秒）を確定する
  //           これにより 24fps 動画フレームと音声のズレ（A/V ドリフト）を 0 に抑える
  const getWavDur = (p) => Number(execFileSync("ffprobe", [
    "-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", p
  ], { encoding: "utf8" }).trim());

  const audioListPath = join(workDir, "audio_list.txt");
  const audioConcat = [];
  let audioCursorSec = 0;

  const introChimePath = join(audioDir, "intro_chime.wav");
  const slideChimePath = join(audioDir, "slide_chime.wav");
  if (USE_SFX) {
    execFileSync("ffmpeg", [
      "-y", "-f", "lavfi",
      "-i", "aevalsrc=0.055*sin(2*PI*523.25*t)*exp(-7*t)+0.045*sin(2*PI*659.25*max(0\\,t-0.11))*exp(-7*max(0\\,t-0.11))*gte(t\\,0.11):s=24000:d=0.45",
      "-ar", "24000", "-ac", "1", introChimePath
    ], { stdio: "ignore" });
    execFileSync("ffmpeg", [
      "-y", "-f", "lavfi",
      "-i", "aevalsrc=0.040*sin(2*PI*587.33*t)*exp(-14*t):s=24000:d=0.18",
      "-ar", "24000", "-ac", "1", slideChimePath
    ], { stdio: "ignore" });
  }

  const introDurTarget = USE_INTRO ? 1.50 : 0; // 36 exact frames at 24fps
  if (USE_INTRO) {
    if (USE_SFX) {
      const silAfterIntro = join(audioDir, "sil_intro.wav");
      execFileSync("ffmpeg", ["-y", "-f", "lavfi", "-i", "anullsrc=r=24000:cl=mono", "-t", (introDurTarget - 0.45).toFixed(3), silAfterIntro], { stdio: "ignore" });
      audioConcat.push(`file '${introChimePath}'`, `file '${silAfterIntro}'`);
      audioCursorSec += getWavDur(introChimePath) + getWavDur(silAfterIntro);
    } else {
      const silIntro = join(audioDir, "sil_intro.wav");
      execFileSync("ffmpeg", ["-y", "-f", "lavfi", "-i", "anullsrc=r=24000:cl=mono", "-t", introDurTarget.toFixed(3), silIntro], { stdio: "ignore" });
      audioConcat.push(`file '${silIntro}'`);
      audioCursorSec += getWavDur(silIntro);
    }
  }
  const introEndSec = audioCursorSec;

  for (let i = 0; i < timeline.length; i++) {
    const item = timeline[i];
    item.startSec = audioCursorSec;
    const beatWav = join(audioDir, `beat_${item.idx}.wav`);
    execFileSync("ffmpeg", ["-y", "-i", item.mp3, "-ar", "24000", "-ac", "1", beatWav], { stdio: "ignore" });
    audioConcat.push(`file '${beatWav}'`);
    const wavDur = getWavDur(beatWav);
    item.speechEndSec = audioCursorSec + wavDur;
    audioCursorSec += wavDur;

    const next = timeline[i + 1];
    if (USE_SFX && next && next.isSlideStart && item.pauseAfter > 0.30) {
      const preSil = join(audioDir, `sil_${item.idx}_a.wav`);
      const postSil = join(audioDir, `sil_${item.idx}_b.wav`);
      const preDur = Math.max(0.12, item.pauseAfter - 0.28);
      const postDur = Math.max(0.08, item.pauseAfter - preDur - 0.18);
      execFileSync("ffmpeg", ["-y", "-f", "lavfi", "-i", "anullsrc=r=24000:cl=mono", "-t", preDur.toFixed(3), preSil], { stdio: "ignore" });
      execFileSync("ffmpeg", ["-y", "-f", "lavfi", "-i", "anullsrc=r=24000:cl=mono", "-t", postDur.toFixed(3), postSil], { stdio: "ignore" });
      audioConcat.push(`file '${preSil}'`, `file '${slideChimePath}'`, `file '${postSil}'`);
      audioCursorSec += getWavDur(preSil) + getWavDur(slideChimePath) + getWavDur(postSil);
    } else {
      const silPath = join(audioDir, `sil_${item.idx}.wav`);
      execFileSync("ffmpeg", ["-y", "-f", "lavfi", "-i", "anullsrc=r=24000:cl=mono", "-t", item.pauseAfter.toFixed(3), silPath], { stdio: "ignore" });
      audioConcat.push(`file '${silPath}'`);
      audioCursorSec += getWavDur(silPath);
    }
    item.endSec = audioCursorSec;
  }

  writeFileSync(audioListPath, audioConcat.join("\n"));
  const rawAudio = join(workDir, "voiceover_raw.wav");
  const masteredAudio = join(workDir, "voiceover_master.wav");
  execFileSync("ffmpeg", ["-y", "-f", "concat", "-safe", "0", "-i", audioListPath, "-c", "copy", rawAudio], { stdio: "ignore" });
  execFileSync("ffmpeg", [
    "-y", "-i", rawAudio,
    "-af", "highpass=f=75,loudnorm=I=-16:TP=-1.5:LRA=11",
    "-ar", "24000", "-ac", "1",
    masteredAudio
  ], { stdio: "ignore" });
  const masteredAudioDur = getWavDur(masteredAudio);
  console.log(`Mastered audio ready: ${masteredAudioDur.toFixed(2)}s (timeline cursor=${audioCursorSec.toFixed(2)}s)`);

  // Step 2: 1280x720 16:9 ビデオステージ HTML を生成（ミニマルなタイトルカード＋進捗バー＋チャプターピル付き）
  const stageHtml = `<!DOCTYPE html>
<html lang="ja" data-theme="dark">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=1280, initial-scale=1.0" />
  <link rel="stylesheet" href="/assets/guide.css" />
  <style>
    html, body { width: 1280px; height: 720px; overflow: hidden; margin: 0; padding: 0; background: #0f172a; }
    .topbar, .sidebar, .guide-banner, .chapter-header, .chapter-footer, .block-kind, .guide-steps, .scroll-top-btn, .read-progress, .sd-topbar, .sd-footer, .sd-beat-bar, .sd-video-wrap, .sd-video-bar, [data-sd-video-pane] { display: none !important; }
    .layout { display: block !important; max-width: none !important; width: 1280px; height: 720px; }
    .main { padding: 0 !important; max-width: none !important; width: 1280px; height: 720px; }
    .chapter { display: none !important; }
    .chapter.active { display: block !important; animation: none !important; width: 1280px; height: 720px; position: relative; }
    .slide-deck { margin: 0 !important; border: none !important; border-radius: 0 !important; width: 1280px; height: 720px; display: flex; flex-direction: column; box-shadow: none !important; position: relative; }
    [data-sd-slides-pane] { display: flex !important; flex-direction: column; width: 1280px; height: 720px; position: relative; }
    .sd-stage-frame { flex: 1; padding: 18px 22px 14px !important; display: flex; position: relative; }
    .sd-board { flex: 1; min-height: 0 !important; padding: 20px 32px 24px !important; }
    .sd-card { padding: 20px 28px 22px !important; transition: opacity 0.28s ease, transform 0.28s cubic-bezier(.22,1,.36,1); }
    .sd-heading { font-size: 1.7rem !important; margin-bottom: 18px !important; }
    .sd-cmp-q { font-size: 1.05rem !important; }
    .sd-pill { font-size: 0.96rem !important; padding: 11px 14px !important; }
    .sd-funnel-label { font-size: 0.96rem !important; }
    .sd-funnel-headers, .sd-funnel-lines, .sd-funnel-row { grid-template-columns: 240px 1fr 104px !important; }
    .sd-funnel-row { min-height: 44px !important; }
    .sd-funnel-stop { font-size: 0.78rem !important; padding: 3px 10px !important; }
    .sd-mem-boxes { font-size: 0.78rem !important; }
    .sd-mem-slot { padding: 5px 9px !important; }
    .sd-mem-note { font-size: 0.85rem !important; }
    .sd-pipe-lbl { font-size: 1rem !important; }
    .sd-pipe-sub { font-size: 0.84rem !important; }
    .sd-lane-bar { height: 40px !important; }
    .sd-seg { font-size: 0.82rem !important; }
    .sd-bottleneck-tag { font-size: 0.72rem !important; top: -13px !important; }
    .sd-time-ruler { font-size: 0.78rem !important; }
    .sd-footnote { font-size: 0.92rem !important; padding: 11px 20px !important; }
    .sd-card-dark { min-height: 490px !important; }
    .sd-dark-q { font-size: 2.85rem !important; max-width: 960px !important; }
    .sd-dark-sub { font-size: 1.18rem !important; }
    .sd-vs-box { padding: 28px 24px !important; }
    .sd-vs-label { font-size: 1.12rem !important; }
    .sd-vs-value { font-size: 2.25rem !important; }
    .sd-vs-punch { font-size: 2.65rem !important; margin-top: 26px !important; }
    .sd-anat-cell-val { font-size: 1.2rem !important; }
    .sd-found-title { font-size: 1.75rem !important; }
    .sd-found-badge { font-size: 1.08rem !important; }
    .sd-found-child-title { font-size: 1.45rem !important; }
    .sd-found-child-sub { font-size: 0.96rem !important; }
    .sd-sum-grid { gap: 15px !important; }
    .sd-sum-item { padding: 16px 18px !important; gap: 9px !important; }
    .sd-sum-pill { font-size: 0.86rem !important; padding: 4px 13px !important; }
    .sd-sum-ans { font-size: 1.16rem !important; }
    .sd-sum-lines { font-size: 0.9rem !important; }
    .sd-sum-pillar { padding: 24px 22px !important; gap: 14px !important; }
    .sd-sum-pillar-ans { font-size: 1.38rem !important; }
    .sd-sum-pillar-desc { font-size: 1rem !important; }
    .sd-sum-chk-row { padding: 15px 22px !important; }
    .sd-sum-chk-ans { font-size: 1.24rem !important; }
    .sd-sum-chk-desc { font-size: 0.96rem !important; }
    .sd-sum-one-main { font-size: 2.65rem !important; }
    .sd-sum-one-tag { font-size: 1.02rem !important; padding: 8px 20px !important; }
    .sd-stack-lbl { font-size: 1.16rem !important; }
    .sd-stack-det { font-size: 0.9rem !important; }
    .sd-arch-title { font-size: 1.16rem !important; }
    .sd-arch-blk { font-size: 0.86rem !important; padding: 8px 6px !important; }
    .sd-arch-blk.heavy { padding: 16px 6px !important; }
    .sd-arch-base { font-size: 0.9rem !important; padding: 8px 10px !important; }
    .sd-arch-punch { font-size: 2.3rem !important; }
    .sd-net-lbl { font-size: 1.05rem !important; }
    .sd-net-sub { font-size: 0.84rem !important; }
    .sd-net-cargo { width: 38px !important; height: 38px !important; }
    .sd-net-edge-lbl { font-size: 0.84rem !important; padding: 3px 13px !important; }
    .sd-seq-actor { min-width: 175px !important; padding: 8px 16px !important; }
    .sd-seq-actor-lbl { font-size: 1.02rem !important; }
    .sd-seq-msg-lbl { font-size: 0.9rem !important; padding: 3px 14px !important; }
    .sd-seq-wait-lbl { font-size: 0.9rem !important; }
    .sd-seq-wait-tag { font-size: 0.78rem !important; }
    .sd-seq-ev { min-height: 50px !important; }
    .sd-seq-ev.is-span { min-height: 62px !important; }
    .sd-branch-item { font-size: 1.04rem !important; padding: 15px 18px !important; }
    .sd-branch-orig-lbl { font-size: 1.12rem !important; }

    /* 進捗バー付き・純粋な音声字幕バー（番号・右上装飾はすべて非表示で視線ノイズをゼロに） */
    .sd-narrator { height: 112px; flex-shrink: 0; padding: 14px 44px !important; background: #101420 !important; border-top: none !important; justify-content: center; position: relative; }
    .vid-progress-track { position: absolute; top: 0; left: 0; right: 0; height: 4px; background: #1e293b; overflow: hidden; }
    .vid-progress-fill { height: 100%; width: 0%; background: linear-gradient(90deg, #f45ca3, #a855f7, #38bdf8); transition: width 0.35s cubic-bezier(.22,1,.36,1); }
    .sd-nar-row { align-items: center !important; justify-content: center !important; gap: 0 !important; }
    .sd-nar-badge { display: none !important; }
    .sd-nar-text { font-size: 1.24rem !important; line-height: 1.52 !important; color: #f8fafc !important; font-weight: 700; text-align: center; max-width: 1140px; text-wrap: balance; }
    .sd-nar-text code { font-size: 0.92em !important; background: rgba(244,114,182,0.18) !important; border-color: rgba(244,114,182,0.4) !important; color: #fbcfe8 !important; }
    .sd-nar-text strong { color: #fde047 !important; }

    /* オープニング・タイトルカード（明るいドット紙＋ネオンライムウェーブ） */
    .vid-intro-overlay {
      position: fixed; inset: 0; z-index: 100;
      display: flex; align-items: center; justify-content: center;
      background: linear-gradient(135deg, #c7e6ff 0%, #e4d4ff 52%, #ffd6eb 100%);
      padding: 26px;
      transition: opacity 0.42s ease, transform 0.42s cubic-bezier(.22,1,.36,1);
    }
    .vid-intro-overlay.is-hidden { opacity: 0; transform: scale(1.03); pointer-events: none; }
    .vid-intro-paper {
      width: 100%; height: 100%; border-radius: 24px; background: #ffffff;
      background-image: radial-gradient(rgba(148,163,184,0.34) 1.4px, transparent 1.4px);
      background-size: 22px 22px;
      border: 3px solid #18181b;
      box-shadow: 0 18px 40px rgba(15,23,42,0.14);
      display: flex; flex-direction: column; align-items: center; justify-content: center;
      padding: 40px 64px 56px; text-align: center; position: relative; overflow: hidden;
    }
    .vid-intro-wave {
      position: absolute; left: 0; right: 0; bottom: 0; width: 100%; height: 42%;
      z-index: 0; pointer-events: none;
    }
    .vid-intro-inner { position: relative; z-index: 1; display: flex; flex-direction: column; align-items: center; }
    .vid-intro-title {
      font-size: 3rem; font-weight: 900; color: #18181b; line-height: 1.26;
      max-width: 1020px; margin: 0 0 20px; letter-spacing: -0.025em; text-wrap: balance;
    }
    .vid-intro-bar {
      width: 92px; height: 6px; border-radius: 999px; margin-bottom: 20px;
      background: linear-gradient(90deg, #f45ca3, #18181b);
    }
    .vid-intro-sub {
      font-size: 1.24rem; font-weight: 800; color: #334155; margin: 0; max-width: 860px;
    }
  </style>
</head>
<body>
  <canvas id="confettiCanvas"></canvas>
  <header class="topbar"><div class="brand"><div id="brandLogo"></div><span id="brandTitle"></span><span id="brandBadge"></span></div><div class="topbar-right"><span id="progressText"></span><div id="progressBar"></div><button id="themeToggle"></button><button id="resetBtn"></button></div></header>
  <div class="layout"><aside class="sidebar"><div id="sidebarNav"></div><div id="sidebarFooter"></div></aside><main class="main" id="mainRoot"></main></div>
  <div class="toast" id="toast"></div>
  ${USE_INTRO ? `<div class="vid-intro-overlay" id="vidIntro">
    <div class="vid-intro-paper">
      <svg class="vid-intro-wave" viewBox="0 0 1200 320" preserveAspectRatio="none" aria-hidden="true">
        <path d="M0,78 C320,16 680,148 1200,56 L1200,320 L0,320 Z" fill="#e8ff47"/>
      </svg>
      <div class="vid-intro-inner">
        <h1 class="vid-intro-title">${escapeHtml(title)}</h1>
        <div class="vid-intro-bar"></div>
        ${subtitle ? `<p class="vid-intro-sub">${escapeHtml(subtitle)}</p>` : ""}
      </div>
    </div>
  </div>` : ""}
  <script>
    const GUIDE_CONFIG = {
      meta: ${JSON.stringify(guideMeta)},
      chapters: [{
        navTitle: "Slides", titleHtml: "", leadHtml: "",
        blocks: [${JSON.stringify({ ...deckBlock, videoSrc: "" })}]
      }]
    };
  </script>
  <script src="/assets/guide-engine.js"></script>
  <script>
    // 動画用の進捗バーを挿入（右上チャプターピルや装飾バーは視線ノイズ削減のため非表示）
    const nar = document.querySelector(".sd-narrator");
    if (nar) {
      const trk = document.createElement("div");
      trk.className = "vid-progress-track";
      trk.innerHTML = '<div class="vid-progress-fill" id="vidProgFill"></div>';
      nar.prepend(trk);
    }
    window.__hideIntro = () => {
      document.getElementById("vidIntro")?.classList.add("is-hidden");
      return true;
    };
    window.__setHud = (pct) => {
      const fill = document.getElementById("vidProgFill");
      if (fill) fill.style.width = pct.toFixed(2) + "%";
      return true;
    };
    window.__setSubtitle = (html) => {
      const el = document.querySelector(".sd-nar-text");
      if (el) el.innerHTML = html;
      return true;
    };
    window.__goBeat = (sIdx, bIdx) => {
      const tab = document.querySelector('.sd-slide-tab[data-sd-goto="' + sIdx + '"]');
      if (tab) tab.click();
      const nxt = document.querySelector('[data-sd-next]');
      for (let i = 0; i < bIdx; i++) nxt?.click();
      return true;
    };
    window.__nextBeat = () => { document.querySelector('[data-sd-next]')?.click(); return true; };
    window.__hasLiveLoop = () => Boolean(document.querySelector(".sd-net-cargo"));
    window.__seekLoop = (ms) => new Promise(resolve => {
      for (const a of document.getAnimations()) {
        const t = a.effect?.getTiming?.();
        if (t && t.iterations === Infinity) {
          a.pause();
          a.currentTime = 1000 + ms;
        }
      }
      requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)));
    });
  </script>
</body>
</html>`;
  writeFileSync(join(workDir, "stage.html"), stageHtml);

  const MIME = { ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "application/javascript", ".svg": "image/svg+xml", ".jpg": "image/jpeg", ".png": "image/png" };
  const server = http.createServer((req, res) => {
    const urlPath = (req.url || "/").split("?")[0];
    const filePath = urlPath === "/stage.html" ? join(workDir, "stage.html") : join(ROOT, urlPath);
    if (!existsSync(filePath)) { res.writeHead(404); res.end("not found"); return; }
    const ext = filePath.slice(filePath.lastIndexOf("."));
    res.writeHead(200, { "Content-Type": MIME[ext] || "application/octet-stream" });
    res.end(readFileSync(filePath));
  });
  await new Promise(r => server.listen(0, "127.0.0.1", r));
  const port = server.address().port;

  // Step 3: Headless Chrome CDP でイントロ＋各ビートのアニメーションフレームをキャプチャ
  const cdpPort = 19220 + Math.floor(Math.random() * 500);
  const userData = join(workDir, "chrome-profile");
  const chrome = spawn(CHROME, [
    "--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check",
    `--remote-debugging-port=${cdpPort}`, `--user-data-dir=${userData}`,
    "--window-size=1280,720", "--force-device-scale-factor=1", "--hide-scrollbars",
    `http://127.0.0.1:${port}/stage.html`
  ], { stdio: "ignore" });

  async function getWsUrl() {
    for (let i = 0; i < 40; i++) {
      try {
        const list = await fetch(`http://127.0.0.1:${cdpPort}/json/list`).then(r => r.json());
        const page = list.find(t => t.type === "page" && t.webSocketDebuggerUrl);
        if (page) return page.webSocketDebuggerUrl;
      } catch {}
      await new Promise(r => setTimeout(r, 150));
    }
    throw new Error("Chrome CDP did not start");
  }

  const wsUrl = await getWsUrl();
  const ws = new WebSocket(wsUrl);
  await new Promise((res, rej) => { ws.addEventListener("open", res); ws.addEventListener("error", rej); });
  let msgId = 0;
  const pending = new Map();
  ws.addEventListener("message", ev => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) { const p = pending.get(msg.id); pending.delete(msg.id); msg.error ? p.rej(new Error(msg.error.message)) : p.res(msg.result); }
  });
  const cdp = (method, params = {}) => new Promise((res, rej) => {
    const id = ++msgId;
    pending.set(id, { res, rej });
    ws.send(JSON.stringify({ id, method, params }));
  });

  await cdp("Emulation.setDeviceMetricsOverride", { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
  await new Promise(r => setTimeout(r, 450));

  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const FPS = 24;
  const framePlan = []; // { file, count } — image2pipe へ厳密に count フレーム流してドリフト 0 を保証
  let frameCounter = 0;
  let emittedFrames = 0;
  const emitFrame = (fp, nFrames) => {
    const n = Math.max(1, Math.round(nFrames));
    framePlan.push({ file: fp, count: n });
    emittedFrames += n;
  };
  const snapFrame = async (quality = 92) => {
    const shot = await cdp("Page.captureScreenshot", { format: "jpeg", quality });
    const fp = join(frameDir, `f_${String(++frameCounter).padStart(5, "0")}.jpg`);
    writeFileSync(fp, Buffer.from(shot.data, "base64"));
    return fp;
  };

  // オープニング・タイトルカード（24fps の厳密な整数フレームでイントロ終了時刻へ一致させる）
  if (USE_INTRO) {
    const first = timeline[0];
    const firstSub = first.subtitleChunks?.[0] || first.speak;
    await cdp("Runtime.evaluate", { expression: `window.__goBeat(0, 0); window.__setHud(${(100 / timeline.length).toFixed(2)}, ${JSON.stringify(`01 / ${String(deckBlock.slides.length).padStart(2, "0")} · ${first.tabLabel}`)}); window.__setSubtitle(${JSON.stringify(firstSub)});` });
    await sleep(160);
    const introTargetFrames = Math.max(12, Math.round(introEndSec * FPS));
    const fadeFrames = 10; // 10 frames = 0.417s smooth fade
    const introHoldFrames = Math.max(2, introTargetFrames - fadeFrames);
    const introHold = await snapFrame(95);
    emitFrame(introHold, introHoldFrames);

    await cdp("Runtime.evaluate", { expression: "window.__hideIntro()" });
    const t0 = performance.now();
    for (let f = 0; f < fadeFrames; f++) {
      const fp = await snapFrame(91);
      emitFrame(fp, 1);
      const wait = (f + 1) * (1000 / FPS) - (performance.now() - t0);
      if (wait > 4) await sleep(wait);
    }
  }

  for (let i = 0; i < timeline.length; i++) {
    const item = timeline[i];
    const pct = ((i + 1) / timeline.length) * 100;
    const cornerLabel = `${String(item.sIdx + 1).padStart(2, "0")} / ${String(deckBlock.slides.length).padStart(2, "0")} · ${item.tabLabel}`;
    const chunks = item.subtitleChunks?.length ? item.subtitleChunks : [item.speak];

    if (i === 0) {
      if (!USE_INTRO) await cdp("Runtime.evaluate", { expression: "window.__goBeat(0, 0)" });
    } else {
      await cdp("Runtime.evaluate", { expression: "window.__nextBeat()" });
    }
    await cdp("Runtime.evaluate", { expression: `window.__setHud(${pct.toFixed(2)}, ${JSON.stringify(cornerLabel)}); window.__setSubtitle(${JSON.stringify(chunks[0])});` });

    // 各ビートの文単位字幕の終了フレームを音声長（文字数＋読点重み）で厳密配分
    const targetEndFrame = Math.round(item.endSec * FPS);
    const speechStartSec = item.startSec;
    const speechDur = Math.max(0.4, (item.speechEndSec || item.endSec) - speechStartSec);
    const weights = chunks.map(c => {
      const plain = c.replace(/<[^>]+>/g, "");
      const commas = (plain.match(/[、,]/g) || []).length;
      return Math.max(4, plain.length + commas * 3);
    });
    const totalW = weights.reduce((a, b) => a + b, 0);
    let accW = 0;
    const chunkEndFrames = chunks.map((_, ci) => {
      accW += weights[ci];
      if (ci === chunks.length - 1) return targetEndFrame;
      return Math.min(targetEndFrame - 2, Math.round((speechStartSec + speechDur * (accW / totalW)) * FPS));
    });

    // 連続ループ型（network-flow の 3D 箱搬送）は Web Animations API で厳密に 1.00s = 24 フレーム周期を収録し、
    // ビート全区間＆字幕切替をまたいで滑らかに動き続けさせる（途中で不自然に止まらない）
    const isContinuousLoop = item.layout === "network-flow" &&
      (await cdp("Runtime.evaluate", { expression: "window.__hasLiveLoop()", returnByValue: true })).result?.value === true;

    if (isContinuousLoop) {
      await sleep(260); // ノードのハイライト切替を確定させる
      let loopPhase = 0;
      const LOOP_LEN = FPS; // 1.00s = exact 24 frames
      const captureLoopCycle = async () => {
        const files = [];
        for (let f = 0; f < LOOP_LEN; f++) {
          const ms = (f / LOOP_LEN) * 1000;
          await cdp("Runtime.evaluate", { expression: `window.__seekLoop(${ms.toFixed(3)})`, awaitPromise: true });
          files.push(await snapFrame(92));
        }
        return files;
      };
      for (let ci = 0; ci < chunks.length; ci++) {
        if (ci > 0) {
          await cdp("Runtime.evaluate", { expression: `window.__setSubtitle(${JSON.stringify(chunks[ci])});` });
          await sleep(25);
        }
        const cycle = await captureLoopCycle();
        const budget = Math.max(1, chunkEndFrames[ci] - emittedFrames);
        for (let k = 0; k < budget; k++) {
          emitFrame(cycle[(loopPhase + k) % LOOP_LEN], 1);
        }
        loopPhase = (loopPhase + budget) % LOOP_LEN;
      }
    } else {
      // ワンショット・アニメーション区間（滑らかに動ききってから綺麗に静止する）
      const firstChunkBudget = Math.max(6, chunkEndFrames[0] - emittedFrames);
      const desiredAnim =
        i === 0 && USE_INTRO ? 4 :
        item.layout === "timeline-lanes" ? 36 :
        item.layout === "sequence-diagram" ? 18 :
        item.layout === "memory-split" ? 20 : 14;
      const animFrames = Math.min(desiredAnim, Math.max(2, firstChunkBudget - 2));

      const tStart = performance.now();
      for (let f = 0; f < animFrames; f++) {
        const fp = await snapFrame(92);
        emitFrame(fp, 1);
        const wait = (f + 1) * (1000 / FPS) - (performance.now() - tStart);
        if (wait > 4) await sleep(wait);
      }
      await sleep(180);
      const settledPath = await snapFrame(94);
      const firstHold = Math.max(1, chunkEndFrames[0] - emittedFrames);
      emitFrame(settledPath, firstHold);

      // 2 文目以降の字幕を音声タイミングに合わせてリアルタイム切替
      for (let ci = 1; ci < chunks.length; ci++) {
        await cdp("Runtime.evaluate", { expression: `window.__setSubtitle(${JSON.stringify(chunks[ci])});` });
        await sleep(30);
        const subShot = await snapFrame(94);
        const holdF = Math.max(1, chunkEndFrames[ci] - emittedFrames);
        emitFrame(subShot, holdF);
      }
    }
    process.stdout.write(`\rFrames captured: beat ${i + 1} / ${timeline.length} (sync ${(emittedFrames / FPS).toFixed(2)}s vs ${item.endSec.toFixed(2)}s)`);
  }
  console.log();

  ws.close();
  chrome.kill("SIGTERM");
  server.close();

  // Step 5: image2pipe（厳密な 24fps 整数フレーム供給）で H.264 + AAC MP4 へ mux（ドリフト 0）
  const outDir = join(ROOT, "assets", "video");
  mkdirSync(outDir, { recursive: true });
  const outMp4 = options.out ? resolve(ROOT, options.out) : join(outDir, `${slug}.mp4`);

  const muxProc = spawn("ffmpeg", [
    "-y",
    "-f", "image2pipe", "-framerate", String(FPS), "-vcodec", "mjpeg", "-i", "-",
    "-i", masteredAudio,
    "-vf", "format=yuv420p",
    "-c:v", "libx264", "-preset", "medium", "-crf", "24", "-tune", "stillimage",
    "-c:a", "aac", "-b:a", "72k", "-ar", "24000",
    "-movflags", "+faststart",
    "-shortest",
    outMp4
  ], { stdio: ["pipe", "ignore", "pipe"] });
  let muxErr = "";
  muxProc.stderr.on("data", d => muxErr += d);

  const bufCache = new Map();
  for (const seg of framePlan) {
    let buf = bufCache.get(seg.file);
    if (!buf) {
      buf = readFileSync(seg.file);
      if (bufCache.size < 400) bufCache.set(seg.file, buf);
    }
    for (let k = 0; k < seg.count; k++) {
      if (!muxProc.stdin.write(buf)) await new Promise(r => muxProc.stdin.once("drain", r));
    }
  }
  muxProc.stdin.end();
  await new Promise((res, rej) => muxProc.on("close", code => code === 0 ? res() : rej(new Error(`ffmpeg mux failed (${code}): ${muxErr.slice(-400)}`))));

  const sizeKB = Math.round(statSync(outMp4).size / 1024);
  const probe = execFileSync("ffprobe", [
    "-v", "error", "-show_entries", "stream=codec_type,duration", "-of", "json", outMp4
  ], { encoding: "utf8" });
  const streams = JSON.parse(probe).streams || [];
  const vidDur = Number(streams.find(s => s.codec_type === "video")?.duration || 0);
  const audDur = Number(streams.find(s => s.codec_type === "audio")?.duration || 0);
  const syncDelta = Math.abs(vidDur - audDur);
  rmSync(workDir, { recursive: true, force: true });

  console.log(`Done! ${outMp4} (${sizeKB} KB, video=${vidDur.toFixed(2)}s, audio=${audDur.toFixed(2)}s, A/V delta=${syncDelta.toFixed(3)}s)`);
  if (syncDelta > 0.12) console.warn(`⚠ A/V sync delta is larger than expected: ${syncDelta.toFixed(3)}s`);
  return { outMp4, sizeKB, durationSec: vidDur, audioDurationSec: audDur, syncDeltaSec: syncDelta, voice: VOICE, rate: RATE, slideCount: deckBlock.slides.length, beatCount: timeline.length };
}

// CLI エントリポイント
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const inputArg = args.find(a => !a.startsWith("--"));
  if (!inputArg) {
    console.error("使い方: node scripts/render-slide-video.mjs <decks/slug.deck.json | guides/slug.html> [--voice ja-JP-NanamiNeural] [--rate +4%] [--no-sfx] [--no-intro]");
    process.exit(1);
  }
  const opt = name => { const i = args.indexOf(name); return i >= 0 && args[i + 1] ? args[i + 1] : undefined; };
  await renderSlideVideo(inputArg, {
    engine: opt("--engine"),
    apiUrl: opt("--api-url"),
    speaker: opt("--speaker"),
    voice: opt("--voice"),
    rate: opt("--rate"),
    pitch: opt("--pitch"),
    out: opt("--out"),
    sfx: !args.includes("--no-sfx"),
    intro: !args.includes("--no-intro")
  });
}

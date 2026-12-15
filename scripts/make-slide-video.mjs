#!/usr/bin/env node
// ワンコマンド・スライド＆動画パイプライン
// decks/<slug>.deck.json を検証 -> スライドへコンパイル -> (対応ガイドがあれば自動注入) -> 女性声HD動画MP4を生成
//
// 使い方:
//   node scripts/make-slide-video.mjs decks/lang-csharp.deck.json
//   node scripts/make-slide-video.mjs decks/my-topic.deck.json --no-inject
//   node scripts/make-slide-video.mjs decks/my-topic.deck.json --voice ja-JP-NanamiNeural --rate +4%
import { readFileSync, existsSync } from "node:fs";
import { resolve, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { compileDeckSpec, injectDeckIntoGuideHtml } from "./compile-deck.mjs";
import { renderSlideVideo } from "./render-slide-video.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const deckArg = args.find(a => !a.startsWith("--"));
if (!deckArg) {
  console.error("使い方: node scripts/make-slide-video.mjs decks/<slug>.deck.json [--no-inject] [--guide guides/<slug>.html] [--voice ...] [--rate ...] [--no-sfx] [--no-intro]");
  process.exit(1);
}
const opt = name => { const i = args.indexOf(name); return i >= 0 && args[i + 1] ? args[i + 1] : undefined; };

const deckPath = resolve(ROOT, deckArg);
const spec = JSON.parse(readFileSync(deckPath, "utf8"));

// 1. 検証 + スライドコンパイル
console.log(`[1/3] Compiling & validating ${deckArg} ...`);
const { block, warnings, meta } = compileDeckSpec(spec);
for (const w of warnings) console.warn(`  ⚠ ${w}`);
console.log(`  OK: ${meta.slug} (${block.slides.length} slides, ${block.slides.reduce((a, s) => a + s.beats.length, 0)} beats)`);

// 2. 対応するガイド HTML へ自動注入
const guideRel = opt("--guide") || `guides/${meta.slug}.html`;
const guideFull = resolve(ROOT, guideRel);
if (!args.includes("--no-inject") && existsSync(guideFull)) {
  const mode = injectDeckIntoGuideHtml(guideFull, block);
  console.log(`[2/3] Injected (${mode}) compiled slide-deck into ${guideRel}`);
} else {
  console.log(`[2/3] Skipped guide injection (${args.includes("--no-inject") ? "--no-inject" : `${guideRel} not found`})`);
}

// 3. 女性声・マスタリング済み HD 動画レンダリング
console.log(`[3/3] Rendering HD narrated video -> assets/video/${meta.slug}.mp4 ...`);
await renderSlideVideo(deckPath, {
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

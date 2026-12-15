#!/usr/bin/env node
// デッキ内の全ビート読み上げ文を事前監査し、誤読しやすい漢字・未変換英単語・不自然な中黒を一覧出力するスクリプト
// 使い方: node scripts/audit-tts.mjs decks/lang-csharp.deck.json
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { compileDeckSpec } from "./compile-deck.mjs";
import { auditPronunciation } from "./ja-pronunciation.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const arg = process.argv[2];
if (!arg) {
  console.error("使い方: node scripts/audit-tts.mjs decks/<slug>.deck.json");
  process.exit(1);
}

const spec = JSON.parse(readFileSync(resolve(ROOT, arg), "utf8"));
const { block } = compileDeckSpec(spec);

let totalIssues = 0;
let beatNo = 0;
for (const [si, sl] of block.slides.entries()) {
  for (const [bi, bt] of (sl.beats || []).entries()) {
    beatNo++;
    const issues = auditPronunciation(bt.speak);
    if (issues.length) {
      totalIssues += issues.length;
      console.log(`⚠ [S${si + 1}.${bi + 1}] ${bt.speak}`);
      for (const iss of issues) {
        console.log(`   - "${iss.match}" : ${iss.reason}`);
      }
    }
  }
}

if (totalIssues === 0) {
  console.log(`✓ OK: 全 ${beatNo} ビートで誤読リスク・中黒途切れ・未変換英単語は 0 件です。`);
} else {
  console.log(`\n合計 ${totalIssues} 件の要確認箇所が見つかりました。scripts/ja-pronunciation.json か deck.pronunciation へ登録してください。`);
  process.exitCode = 1;
}

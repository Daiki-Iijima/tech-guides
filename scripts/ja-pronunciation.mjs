// 日本語ニューラル TTS 向けに技術用語・誤読しやすい IT 漢字・間合いを自動補正＆監査するモジュール
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dir = dirname(fileURLToPath(import.meta.url));
const DICT_DATA = JSON.parse(readFileSync(resolve(__dir, "ja-pronunciation.json"), "utf8"));
const BASE_EXACT = DICT_DATA.exact || {};
const BASE_KANJI = DICT_DATA.kanjiReadings || {};
export const ACCENT_DICT = DICT_DATA.accentDict || [];

function escapeRe(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function isWordChar(ch) {
  return /[A-Za-z0-9_]/.test(ch || "");
}

function applyDict(text, dict) {
  let s = text;
  const keys = Object.keys(dict).sort((a, b) => b.length - a.length);
  for (const key of keys) {
    if (!key || !s.includes(key)) continue;
    const val = dict[key];
    const startsWord = isWordChar(key[0]);
    const endsWord = isWordChar(key[key.length - 1]);
    const pattern = (startsWord ? "(?<![A-Za-z0-9_])" : "") + escapeRe(key) + (endsWord ? "(?![A-Za-z0-9_])" : "");
    s = s.replace(new RegExp(pattern, "g"), val);
  }
  return s;
}

/**
 * 技術解説テキストを自然な日本語読み上げテキストへ正規化する。
 * - 英語・技術用語を中黒なしの自然なカタカナへ変換（中黒「・」は edge-tts で 0.3 秒の変な途切れを起こすため除去）
 * - 誤読されやすい IT 漢字熟語（「戻り値」→「もどりち」「値型」→「あたいがた」等）をひらがな補正
 * @param {string} rawText
 * @param {Record<string, string>} [extraDict]
 * @returns {string}
 */
export function normalizeForJapaneseTTS(rawText, extraDict = {}) {
  let s = String(rawText || "");

  // 1. HTML / Markdown 装飾を除去
  s = s
    .replace(/<[^>]+>/g, "")
    .replace(/==([^=]+)==/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/`([^`]+)`/g, "$1");

  // 2. 先頭の丸数字・記号を除去
  s = s
    .replace(/^\s*[①②③④⑤⑥⑦⑧⑨⑩]\s*/g, "")
    .replace(/[✓✔✕✖⚠⚡]/g, "");

  // 3. リスト区切り・頻出コード片の事前整形
  s = s
    .replace(/\s*・\s*/g, "、")
    .replace(/s\?\.Length\s*\?\?\s*0/g, "ヌル条件演算子")
    .replace(/a\[(\d+)\]/g, "配列の$1番目")
    .replace(/==/g, "イコール比較")
    .replace(/!=/g, "ノットイコール");

  // 4. 英語・技術用語辞書 + デッキ固有辞書を長いキー順に適用
  s = applyDict(s, { ...BASE_EXACT, ...extraDict });

  // 4.5 辞書に無かった汎用拡張子の読み替え（中黒を入れず滑らかに繋ぐ）
  s = s
    .replace(/\.dll\b/gi, "ディーエルエルファイル")
    .replace(/\.cs\b/gi, "ドットシーエス")
    .replace(/\.ts\b/gi, "ドットティーエス")
    .replace(/\.js\b/gi, "ドットジェイエス")
    .replace(/\.py\b/gi, "ドットパイ");

  // 4.6 IT 誤読漢字をひらがなへ補正（例: 戻り値 -> もどりち、値型 -> あたいがた）
  s = applyDict(s, BASE_KANJI);

  // 5. 記号・括弧・中黒・不要スペースを自然な息継ぎへ整える
  //    重要: edge-tts (NanamiNeural) はカタカナ中黒「・」や日本語中の半角スペースで
  //    0.25〜0.35 秒の不自然な途切れ（どっと、、ネット現象）を起こすため完全除去する
  s = s
    .replace(/・/g, "")
    .replace(/[（(]\s*([^）)]+?)\s*[）)]/g, "、$1、")
    .replace(/\s*[→⇒]\s*/g, "、")
    .replace(/\s*[／/]\s*/g, "や")
    .replace(/\s*&\s*/g, "と")
    .replace(/\s*\+\s*/g, "と")
    .replace(/[「『]/g, "、")
    .replace(/[」』]/g, "、")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/([\u3000-\u9FFF\uF900-\uFAFF0-9ー、。！？])\s+([\u3000-\u9FFF\uF900-\uFAFF0-9ー])/g, "$1$2")
    .replace(/([\u3000-\u9FFF\uF900-\uFAFF0-9ー、。！？])\s+([\u3000-\u9FFF\uF900-\uFAFF0-9ー])/g, "$1$2")
    .replace(/\s+([、。！？])/g, "$1")
    .replace(/、{2,}/g, "、")
    .replace(/([。！？])、+/g, "$1")
    .replace(/、+([。！？])/g, "$1")
    .replace(/^[\s、]+/, "")
    .replace(/[\s、]+$/, "")
    .trim();

  if (s && !/[。！？!?]$/.test(s)) s += "。";
  return s;
}

// 誤読されやすいパターン（変換後の読み上げ文にまだ残っていたら警告する）
const RISKY_PATTERNS = [
  { re: /[A-Za-z]{2,}/g, reason: "未変換の英単語（カタカナ辞書への登録推奨）" },
  { re: /・/g, reason: "中黒「・」が残存（edge-tts で不自然な途切れの原因）" },
  { re: /[一-龥]+値(?![段])/g, reason: "「〜値」の漢字複合語（「あたい/ち」誤読リスク→ひらがな推奨）" },
  { re: /値[一-龥]+/g, reason: "「値〜」の漢字複合語（「あたい/ね/ち」誤読リスク→ひらがな推奨）" },
  { re: /[一-龥]+型/g, reason: "「〜型」の漢字複合語（イントネーション/読み揺れ注意）" },
  { re: /\d+[一-龥]/g, reason: "数字＋漢字（例: 1言語・3段→読み揺れ注意）" },
  { re: /[一-龥]+口/g, reason: "「〜口」の漢字複合語（「ぐち/くち/こう」誤読リスク→ひらがな推奨）" },
  { re: /重複|汎用|引数|一行|実行時|代替|貼付|依存/g, reason: "IT 文脈で誤読されやすい漢字熟語" }
];

/**
 * 正規化済み読み上げテキストに誤読リスクが残っていないか監査する。
 * @param {string} speakText
 * @returns {Array<{ match: string, reason: string }>}
 */
export function auditPronunciation(speakText) {
  const issues = [];
  const s = String(speakText || "");
  for (const rule of RISKY_PATTERNS) {
    const matches = s.match(rule.re);
    if (matches) {
      for (const m of new Set(matches)) {
        issues.push({ match: m, reason: rule.reason });
      }
    }
  }
  return issues;
}

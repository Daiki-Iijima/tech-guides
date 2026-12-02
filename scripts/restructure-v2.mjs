#!/usr/bin/env node
// 書き方の決まり（v2）への機械の一括直し。手で書き直した印（guide-rewrite 2）も機械の印（1）も無いガイドだけを触る。
// 使い方: node scripts/restructure-v2.mjs [guides/foo.html ...] [--dry]
//   省略時は guides/*.html（_ で始まる物を除く）。結果の一覧を JSON で標準出力に書く。
// 直す物:
//   - タグを除いて 120 字を超える leadHtml: 先頭の 2 文（140 字まで、無理なら 1 文）を残し、残りを章の先頭の callout（tip・補足）へ。
//   - 第 1 章で comparison-table が pillars より前なら pillars の直後へ。
//   - lang が JS/TS 以外の code-playground に readOnly: true。
//   - head に <meta name="guide-rewrite" content="1" />。
// config は関数を含むので JSON にせず、字句を読んで位置を求め、テキストの差し替えだけで直す。
import { readFileSync, writeFileSync, readdirSync } from "node:fs";
import { join, resolve, dirname, basename } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const LEAD_MAX = 120;
const LEAD_KEEP_MAX = 140; // 「120 字前後」: 2 文目を残すのはここまで
const JS_LANGS = new Set(["js", "ts", "javascript", "typescript", "jsx", "tsx"]);

// ---------- 字句 ----------
const REGEX_AFTER_WORD = new Set(["return", "typeof", "case", "do", "else", "in", "of", "new", "delete", "void", "throw", "instanceof", "yield", "await"]);

function tokenize(src, from, sub = false) {
  const toks = [];
  let i = from, depth = 0;
  const prevAllowsRegex = () => {
    const t = toks[toks.length - 1];
    if (!t) return true;
    if (t.type === "punc") return !")]}".includes(t.value);
    if (t.type === "ident") return REGEX_AFTER_WORD.has(t.value);
    return false;
  };
  const skipString = (j, q) => {
    for (j++; j < src.length; j++) {
      if (src[j] === "\\") j++;
      else if (src[j] === q) return j + 1;
      else if (src[j] === "\n") throw new Error(`改行を含む文字列 @${j}`);
    }
    throw new Error("閉じていない文字列");
  };
  // returns [end, hasSubst]
  const skipTemplate = (j) => {
    let subst = false;
    for (j++; j < src.length; j++) {
      if (src[j] === "\\") j++;
      else if (src[j] === "`") return [j + 1, subst];
      else if (src[j] === "$" && src[j + 1] === "{") {
        subst = true;
        const inner = tokenize(src, j + 2, true);
        j = inner.end - 1; // at the closing }
      }
    }
    throw new Error("閉じていないテンプレート");
  };
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) { i++; continue; }
    if (c === "/" && src[i + 1] === "/") { const n = src.indexOf("\n", i); i = n < 0 ? src.length : n; continue; }
    if (c === "/" && src[i + 1] === "*") { const n = src.indexOf("*/", i + 2); if (n < 0) throw new Error("閉じていないコメント"); i = n + 2; continue; }
    const start = i;
    if (c === '"' || c === "'") { i = skipString(i, c); toks.push({ type: "str", start, end: i }); continue; }
    if (c === "`") { const [e, subst] = skipTemplate(i); i = e; toks.push({ type: subst ? "tmplx" : "str", start, end: i }); continue; }
    if (c === "/" && prevAllowsRegex()) {
      let cls = false;
      for (i++; i < src.length; i++) {
        if (src[i] === "\\") i++;
        else if (src[i] === "[") cls = true;
        else if (src[i] === "]") cls = false;
        else if (src[i] === "/" && !cls) break;
        else if (src[i] === "\n") throw new Error(`正規表現の途中で改行 @${i}`);
      }
      i++;
      while (/[a-z]/i.test(src[i] || "")) i++;
      toks.push({ type: "regex", start, end: i });
      continue;
    }
    if (/[A-Za-z_$\u0080-\uffff]/.test(c)) {
      while (i < src.length && /[\w$\u0080-\uffff]/.test(src[i])) i++;
      toks.push({ type: "ident", value: src.slice(start, i), start, end: i });
      continue;
    }
    if (/[0-9]/.test(c) || (c === "." && /[0-9]/.test(src[i + 1]))) {
      while (i < src.length && /[\w.]/.test(src[i])) i++;
      toks.push({ type: "num", start, end: i });
      continue;
    }
    i++;
    toks.push({ type: "punc", value: c, start, end: i });
    if ("{[(".includes(c)) depth++;
    else if ("}])".includes(c)) {
      depth--;
      if (sub ? depth < 0 : depth === 0) return { toks, end: i }; // sub: closing } of a ${ } substitution
    }
  }
  throw new Error("config の終わりが見つからない");
}

// ---------- 構文（オブジェクト・配列・文字列だけを見分け、他は塊として飛ばす） ----------
function parse(toks, p = 0) {
  const isPunc = (t, v) => t && t.type === "punc" && v.includes(t.value);
  const skipOpaque = () => {
    let d = 0;
    for (; p < toks.length; p++) {
      const t = toks[p];
      if (t.type !== "punc") continue;
      if ("{[(".includes(t.value)) d++;
      else if ("}])".includes(t.value)) { if (d === 0) return; d--; }
      else if (t.value === "," && d === 0) return;
    }
  };
  const value = () => {
    const t = toks[p];
    let node;
    if (isPunc(t, "{")) node = object();
    else if (isPunc(t, "[")) node = array();
    else if (t.type === "str" && (isPunc(toks[p + 1], ",}]") || !toks[p + 1])) { p++; node = { kind: "string", start: t.start, end: t.end }; }
    else { const s = t.start; skipOpaque(); return { kind: "opaque", start: s, end: toks[p - 1].end }; }
    if (toks[p] && !isPunc(toks[p], ",}]);")) { skipOpaque(); return { kind: "opaque", start: node.start, end: toks[p - 1].end }; }
    return node;
  };
  const object = () => {
    const open = toks[p++];
    const entries = [];
    while (!isPunc(toks[p], "}")) {
      const k = toks[p];
      const start = k.start;
      let key = null, val = null;
      if (k.type === "ident" || k.type === "str" || k.type === "num") {
        key = k.type === "str" ? toks.src.slice(k.start + 1, k.end - 1) : k.value;
        if (isPunc(toks[p + 1], ":")) { p += 2; val = value(); }
        else skipOpaque(); // shorthand / method / get-set
      } else skipOpaque(); // spread / computed key
      const entry = { key, value: val, start, end: toks[p - 1].end, commaEnd: null };
      if (isPunc(toks[p], ",")) { entry.commaEnd = toks[p].end; p++; }
      else if (!isPunc(toks[p], "}")) throw new Error(`オブジェクトの途中で想定外の字句 @${toks[p]?.start}`);
      entries.push(entry);
    }
    return { kind: "object", start: open.start, end: toks[p++].end, entries, get: (n) => entries.find((e) => e.key === n)?.value };
  };
  const array = () => {
    const open = toks[p++];
    const items = [];
    while (!isPunc(toks[p], "]")) {
      if (isPunc(toks[p], ",")) throw new Error("配列の穴");
      items.push(value());
      if (isPunc(toks[p], ",")) p++;
      else if (!isPunc(toks[p], "]")) throw new Error(`配列の途中で想定外の字句 @${toks[p]?.start}`);
    }
    return { kind: "array", start: open.start, end: toks[p++].end, openEnd: open.end, items };
  };
  return value();
}

// (() => { ...; return { … }; })() の形なら、最後の return のリテラルを読む
function returnedLiteral(toks, node) {
  if (node?.kind !== "opaque") return node;
  let i = toks.findIndex((t) => t.start === node.start);
  if (toks[i]?.value !== "(") return node;
  while (i < toks.length && !(toks[i].value === "{" && (toks[i - 1]?.value === ">" || toks[i - 1]?.value === ")"))) i++;
  let d = 0, ret = -1;
  for (let k = i; k < toks.length && toks[k].start < node.end; k++) {
    const v = toks[k].type === "punc" ? toks[k].value : null;
    if (v && "{[(".includes(v)) d++;
    else if (v && "}])".includes(v)) { if (--d === 0) break; }
    else if (d === 1 && toks[k].value === "return" && "{[".includes(toks[k + 1]?.value)) ret = k + 1;
  }
  return ret < 0 ? node : parse(toks, ret);
}

// ---------- ガイド 1 本の config を読む ----------
function load(html) {
  const decl = /\b(?:const|let|var)\s+GUIDE_CONFIG\s*=\s*[{(]/.exec(html);
  if (!decl) throw new Error("GUIDE_CONFIG が無い");
  const objStart = decl.index + decl[0].length - 1;
  const scriptStart = html.lastIndexOf("<script>", decl.index);
  if (scriptStart < 0) throw new Error("script が無い");
  const { toks, end } = tokenize(html, objStart);
  toks.src = html;
  const tree = returnedLiteral(toks, parse(toks));
  const evalEnd = end + (/^\s*\(\s*\)/.exec(html.slice(end))?.[0].length ?? 0);
  if (tree.kind !== "object") throw new Error("config がオブジェクトとして読めない");
  // 前に置いた定数を参照していても読めるよう、script の先頭から config の終わりまでを評価する
  const code = html.slice(scriptStart + "<script>".length, evalEnd) + ";\nGUIDE_CONFIG";
  const cfg = vm.runInNewContext(code, Object.create(null), { timeout: 1000 });
  const chNode = tree.get("chapters");
  if (!chNode || chNode.kind !== "array" || !Array.isArray(cfg.chapters) || chNode.items.length !== cfg.chapters.length) throw new Error("chapters が読めない");
  const chapters = chNode.items.map((n, i) => {
    if (n.kind !== "object") throw new Error(`${i + 1} 章がオブジェクトとして読めない`);
    const blocks = returnedLiteral(toks, n.get("blocks"));
    const cb = cfg.chapters[i].blocks || [];
    if (blocks && (blocks.kind !== "array" || blocks.items.length !== cb.length)) throw new Error(`${i + 1} 章の blocks が読めない`);
    return { node: n, blocks, cfg: cfg.chapters[i] };
  });
  return { tree, cfg, chapters };
}

// ---------- lead の文の切り分け ----------
const decode = (s) => s.replace(/&#x([\da-f]+);/gi, "x").replace(/&#\d+;/g, "x").replace(/&[a-z]+;/gi, "x");
const plainLen = (h) => [...decode(h.replace(/<[^>]*>/g, "")).trim()].length;
const VOID = new Set(["br", "img", "hr", "wbr", "input", "meta", "link", "source"]);

// 文の終わりの位置（その文字の直後）。タグの中・括弧の中・開いた要素の中では切らない。
function sentenceEnds(h) {
  const ends = [];
  let tagDepth = 0, paren = 0;
  for (let i = 0; i < h.length; i++) {
    const c = h[i];
    if (c === "<") {
      const close = h.indexOf(">", i);
      if (close < 0) break;
      const m = /^<(\/?)([a-z0-9-]+)/i.exec(h.slice(i, close + 1));
      if (m && !VOID.has(m[2].toLowerCase()) && !h.slice(i, close + 1).endsWith("/>")) tagDepth += m[1] ? -1 : 1;
      i = close;
      continue;
    }
    if ("（(「『【".includes(c)) paren++;
    else if ("）)」』】".includes(c)) paren = Math.max(0, paren - 1);
    else if ("。！？".includes(c) && tagDepth === 0 && paren === 0) {
      let j = i + 1;
      while (j < h.length && "。！？".includes(h[j])) j++;
      ends.push(j);
      i = j - 1;
    }
  }
  return ends;
}

function splitLead(h) {
  if (plainLen(h) <= LEAD_MAX) return null;
  const ends = sentenceEnds(h).filter((e) => h.slice(e).trim() !== "");
  if (!ends.length) return null; // 1 文だけ: 文の途中では切らない
  let cut = ends[0];
  if (ends[1] && plainLen(h.slice(0, ends[1])) <= LEAD_KEEP_MAX) cut = ends[1];
  const rest = h.slice(cut).trim();
  return rest ? { lead: h.slice(0, cut).trim(), rest } : null;
}

// ---------- テキストの差し替え ----------
const apply = (src, edits) => {
  edits.sort((a, b) => b.start - a.start);
  for (let k = 1; k < edits.length; k++) if (edits[k].end > edits[k - 1].start) throw new Error("差し替えが重なった");
  for (const e of edits) src = src.slice(0, e.start) + e.text + src.slice(e.end);
  return src;
};
const indentAt = (src, pos) => /[ \t]*$/.exec(src.slice(src.lastIndexOf("\n", pos - 1) + 1, pos))[0];

function passLeadAndReadOnly(html, stats) {
  const { chapters } = load(html);
  const edits = [];
  chapters.forEach(({ node, blocks, cfg }, ci) => {
    (cfg.blocks || []).forEach((b, bi) => {
      if (b?.type !== "code-playground" || b.readOnly === true) return;
      const lang = String(b.lang || (/\.(tsx?|jsx?)$/.test(b.filename || "index.ts") ? "ts" : "other")).toLowerCase();
      if (JS_LANGS.has(lang)) return;
      const typeEntry = blocks.items[bi].entries?.find((e) => e.key === "type");
      if (!typeEntry) { stats.readOnlyLeft.push(ci + 1); return; }
      edits.push(typeEntry.commaEnd
        ? { start: typeEntry.commaEnd, end: typeEntry.commaEnd, text: " readOnly: true," }
        : { start: typeEntry.end, end: typeEntry.end, text: ", readOnly: true" });
      stats.readOnly++;
    });
    const leadNode = node.get("leadHtml");
    if (typeof cfg.leadHtml !== "string" || leadNode?.kind !== "string") return;
    const s = splitLead(cfg.leadHtml);
    if (!s) { if (plainLen(cfg.leadHtml) > LEAD_MAX) stats.longLeft.push(ci + 1); return; }
    if (!blocks) { stats.longLeft.push(ci + 1); return; }
    edits.push({ start: leadNode.start, end: leadNode.end, text: JSON.stringify(s.lead) });
    const callout = `{ type: "callout", variant: "tip", title: "補足", html: ${JSON.stringify(s.rest)} }`;
    if (blocks.items.length) {
      const ind = indentAt(html, blocks.items[0].start);
      edits.push({ start: blocks.openEnd, end: blocks.openEnd, text: `\n${ind}${callout},` });
    } else edits.push({ start: blocks.openEnd, end: blocks.openEnd, text: callout });
    stats.leads.push(ci + 1);
  });
  return apply(html, edits);
}

function passReorder(html, stats) {
  const { chapters } = load(html);
  const ch = chapters[0];
  if (!ch?.blocks) return html;
  const types = (ch.cfg.blocks || []).map((b) => b?.type);
  const ci = types.indexOf("comparison-table"), pi = types.lastIndexOf("pillars");
  if (ci < 0 || pi < 0 || ci > pi) return html;
  const items = ch.blocks.items;
  const order = items.map((_, k) => k);
  order.splice(ci, 1);
  order.splice(order.indexOf(pi) + 1, 0, ci);
  let text = "";
  order.forEach((k, pos) => {
    text += html.slice(items[k].start, items[k].end);
    if (pos < items.length - 1) text += html.slice(items[pos].end, items[pos + 1].start); // 区切りは元の位置のまま
  });
  stats.reordered = true;
  return apply(html, [{ start: items[0].start, end: items[items.length - 1].end, text }]);
}

function addMark(html) {
  const h = html.search(/<\/head>/i);
  const lineStart = html.lastIndexOf("\n", h - 1) + 1;
  if (/^\s*$/.test(html.slice(lineStart, h))) return html.slice(0, lineStart) + `  <meta name="guide-rewrite" content="1" />\n` + html.slice(lineStart);
  return html.slice(0, h) + `<meta name="guide-rewrite" content="1" />` + html.slice(h);
}

export function restructure(html) {
  const stats = { leads: [], readOnly: 0, reordered: false, longLeft: [], readOnlyLeft: [] };
  const before = load(html);
  let out = passLeadAndReadOnly(html, stats);
  out = passReorder(out, stats);
  out = addMark(out);
  // 直した後も読め、章の数と各章のブロック数（＋補足）が合うことを確かめる
  const after = load(out);
  if (after.cfg.chapters.length !== before.cfg.chapters.length) throw new Error("直した後に章の数が変わった");
  after.cfg.chapters.forEach((c, i) => {
    const b = before.cfg.chapters[i];
    const added = stats.leads.includes(i + 1) ? 1 : 0;
    if ((c.blocks?.length ?? 0) !== (b.blocks?.length ?? 0) + added) throw new Error(`直した後に ${i + 1} 章のブロック数が合わない`);
    if (c.titleHtml !== b.titleHtml) throw new Error(`直した後に ${i + 1} 章の題が変わった`);
  });
  return { html: out, stats };
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const args = process.argv.slice(2);
  const dry = args.includes("--dry");
  let files = args.filter((a) => !a.startsWith("--")).map((f) => resolve(f));
  if (!files.length) files = readdirSync(join(ROOT, "guides")).filter((f) => f.endsWith(".html") && !f.startsWith("_")).map((f) => join(ROOT, "guides", f));
  const report = { hand: [], machineBefore: [], changed: [], skipped: [] };
  for (const f of files) {
    const name = basename(f);
    const html = readFileSync(f, "utf8");
    const head = html.slice(0, Math.max(0, html.search(/<\/head>/i)));
    const mark = /<meta\s+name="guide-rewrite"\s+content="(\d)"/.exec(head)?.[1];
    if (mark === "2") { report.hand.push(name); continue; }
    if (mark) { report.machineBefore.push(name); continue; }
    try {
      const { html: out, stats } = restructure(html);
      if (!dry) writeFileSync(f, out);
      report.changed.push({ name, ...stats });
    } catch (e) {
      report.skipped.push({ name, reason: e.message });
    }
  }
  console.log(JSON.stringify(report, null, 1));
  console.error(`手で直し済み ${report.hand.length} / 機械で直し済み ${report.machineBefore.length} / 今回直した ${report.changed.length} / 飛ばした ${report.skipped.length}`);
}

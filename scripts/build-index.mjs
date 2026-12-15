#!/usr/bin/env node
// guides/*.html の <title>・description・guide-category と scripts/guide-meta.mjs の分類表から一覧ページ index.html を作る。
// 使い方: node scripts/build-index.mjs [出力先ディレクトリ]
//   省略時はリポジトリ直下に index.html だけを書く。指定時は assets/ と guides/ も一緒にコピーし（Pages 用）、
//   各ガイドの head に manifest と service worker の登録と分類の JSON（#guide-meta）を足し、
//   全ファイルの一覧とビルド番号を埋めた sw.js を書く。
// 必須 meta が欠けたガイドは一覧から外して警告する。分類表に無いガイドは警告して仮の種類で出す（終了コードは 0 のまま）。
import { readFileSync, writeFileSync, readdirSync, mkdirSync, cpSync, existsSync, statSync } from "node:fs";
import { createHash } from "node:crypto";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { KINDS, CATEGORY_KIND, ROLES, roleOf, COURSES, LANGS, GUIDES } from "./guide-meta.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = resolve(process.argv[2] || ROOT);
const CATEGORY_LABEL = { "web-framework": "Web フレームワーク", language: "プログラミング言語", computer: "コンピュータの仕組み", linux: "Linux", tool: "ツール" };
// _template.html をそのまま複製しただけのページを弾くための既定値
const PLACEHOLDERS = new Set(["技術解説インタラクティブ・テンプレート", "（一覧ページに出る 1 行の説明）"]);

const decode = (s) => s
  .replace(/&#x([\da-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
  .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const warn = (file, msg) => console.log(`::warning file=guides/${file}::${msg}`);
const hasIcon = (name) => existsSync(join(ROOT, "assets", "icons", `${name}.svg`));
const words = (s) => (s || "").split(/\s+/).filter(Boolean);
const langs = { ...LANGS };
let unclassified = 0;

function classify(g) {
  let entry = GUIDES[g.slug];
  if (!entry) {
    unclassified++;
    entry = [CATEGORY_KIND[g.category], "", "", ""];
    warn(g.file, `scripts/guide-meta.mjs に分類が無いので、仮の種類「${KINDS[entry[0]][0]}」と汎用アイコンで出しました`);
  }
  const [kind, icon, langKeys, topics] = entry;
  g.kind = KINDS[kind] ? kind : CATEGORY_KIND[g.category];
  if (icon && !hasIcon(icon)) warn(g.file, `assets/icons/${icon}.svg が無いので汎用アイコンにしました`);
  g.icon = icon && hasIcon(icon) ? icon : KINDS[g.kind][1];
  g.langs = words(langKeys).filter((k) => langs[k] || warn(g.file, `言語タグ "${k}" は LANGS に無いので外しました`));
  g.topics = words(topics);
  // 言語ガイドで言語タグが無ければ、そのガイド自身を言語として登録する（例: lang-haskell → Haskell）
  if (g.kind === "lang" && !g.langs.length && g.slug.startsWith("lang-")) {
    const key = g.slug.slice(5);
    langs[key] ||= [g.title.split(/\s*入門|\s+—\s|（/)[0].trim(), g.slug, g.icon];
    g.langs = [key];
  }
  g.role = roleOf(g.slug, g.kind, g.topics);
}

function readGuide(file) {
  const html = readFileSync(join(ROOT, "guides", file), "utf8");
  const head = html.slice(0, html.search(/<\/head>/i) + 1 || undefined);
  const metas = {};
  for (const [tag] of head.matchAll(/<meta\b(?:"[^"]*"|'[^']*'|[^'">])*>/gi)) {
    const attrs = Object.fromEntries([...tag.matchAll(/([\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)].map((m) => [m[1].toLowerCase(), m[2] ?? m[3]]));
    if (attrs.name) metas[attrs.name.toLowerCase()] = decode(attrs.content ?? "").trim();
  }
  const title = decode(head.match(/<title>([\s\S]*?)<\/title>/i)?.[1] ?? "").trim();
  const guide = { file, slug: file.replace(/\.html$/, ""), title, description: metas.description || "", category: metas["guide-category"] || "" };
  const missing = ["title", "description", "category"].filter((k) => !guide[k] || PLACEHOLDERS.has(guide[k]));
  if (missing.length) return warn(file, `必須 meta が欠けているので一覧から外しました: ${missing.join(", ")}`);
  if (!CATEGORY_LABEL[guide.category]) return warn(file, `guide-category "${guide.category}" は未知の値なので一覧から外しました（${Object.keys(CATEGORY_LABEL).join(" / ")}）`);
  guide.accent = (html.match(/\baccent"?\s*:\s*["'](#[\da-fA-F]{3,8})["']/) || html.match(/--accent:\s*(#[\da-fA-F]{3,8})/))?.[1] || "#f472b6";
  guide.storageKey = html.match(/\bstorageKey"?\s*:\s*["']([^"']+)["']/)?.[1] || "";
  guide.chapterCount = (html.match(/\bnavTitle\s*:/g) || []).length;
  classify(guide);
  return guide;
}

const guides = readdirSync(join(ROOT, "guides"))
  .filter((f) => f.endsWith(".html") && !f.startsWith("_"))
  .map(readGuide)
  .filter(Boolean)
  .sort((a, b) => a.title.localeCompare(b.title, "ja"));
const bySlug = new Map(guides.map((g) => [g.slug, g]));
const shortTitle = (g) => g.title.split(/\s+—\s|（/)[0].replace(/\s*(実践ガイド|入門ガイド|開発入門ガイド)$/, "").trim();
// カードの題: 「〇〇 実践ガイド」の繰り返しと「 — 」以降の副題（説明と重なる）を省く
const cardTitle = (g) => g.title.split(/\s+—\s/)[0].replace(/\s*(開発入門ガイド|入門ガイド|実践ガイド)/, "").trim();
const count = (list) => list.reduce((m, k) => m.set(k, (m.get(k) || 0) + 1), new Map());
const langCount = count(guides.flatMap((g) => g.langs));
const topicCount = count(guides.flatMap((g) => g.topics));

// ---- 一覧ページ -------------------------------------------------------------
const tile = (icon, color, cls = "thumb") => `<span class="${cls}" style="--k:${color}" aria-hidden="true"><img src="assets/icons/${icon}.svg" alt="" width="24" height="24" loading="lazy" /></span>`;
const langTag = (k) => `<button type="button" class="tag tag-lang" data-f="lang:${esc(k)}" title="${esc(langs[k][0])} で絞り込み"><img src="assets/icons/${langs[k][2]}.svg" alt="" aria-hidden="true" width="12" height="12" loading="lazy" />${esc(langs[k][0])}</button>`;
const topicTag = (t) => `<button type="button" class="tag" data-f="topic:${esc(t)}" title="${esc(t)} で絞り込み">${esc(t)}</button>`;
// 進み具合は各ガイドが localStorage（meta.storageKey）に保存したものを一覧の JS が読んで埋める
const progress = (g) => g.storageKey ? `<span class="progress" data-key="${esc(g.storageKey)}"></span>` : "";

const card = (g) => `
        <article class="card" style="--c:${g.accent}" data-slug="${esc(g.slug)}" data-tags="${esc([`role:${g.role}`, `kind:${g.kind}`, ...g.langs.map((k) => `lang:${k}`), ...g.topics.map((t) => `topic:${t}`)].join(" "))}" data-search="${esc(`${g.title} ${g.description} ${g.slug} ${g.langs.map((k) => langs[k][0]).join(" ")} ${g.topics.join(" ")}`.toLowerCase())}">
          ${tile(g.icon, KINDS[g.kind][2])}
          <div class="card-body">
            <div class="card-top"><span class="kind">${KINDS[g.kind][0]}${g.chapterCount ? ` · 全${g.chapterCount}章` : ""}</span>${progress(g)}</div>
            <a class="card-link" href="guides/${esc(g.file)}" title="${esc(g.title)}">${esc(cardTitle(g))}</a>
            <p class="card-desc">${esc(g.description)}</p>
            <div class="tags">${g.langs.map(langTag).join("")}${g.topics.map(topicTag).join("")}</div>
          </div>
        </article>`;

// 区分は 2 通り: ふだんは役割別。言語を選ぶと、その言語の解説を先頭に種類別（言語 → フレームワーク → ライブラリ → ツール …）へ並べ替える。
// カードは役割別の区分に 1 回だけ書き、並べ替えは一覧の JS がカードを動かして行う
const section = (group, [label, icon, color], list) => `
    <section class="cat" data-group="${group}"${list ? "" : " hidden"}>
      <h2>${tile(icon, color, "thumb sm")}${label} <span class="cat-count"></span></h2>
      <div class="grid">${(list || []).map(card).join("")}
      </div>
    </section>`;
const sections = Object.entries(ROLES).map(([key, role]) => section(`role:${key}`, role, guides.filter((g) => g.role === key))).join("")
  + Object.entries(KINDS).map(([key, kind]) => section(`kind:${key}`, kind, null)).join("");

const chip = (f, label, n, icon = "") => `<button type="button" class="chip" data-f="${esc(f)}" aria-pressed="false">${icon}${esc(label)} <span class="chip-n">${n}</span></button>`;
const roleChips = Object.entries(ROLES).map(([key, [label, icon, color]]) => chip(`role:${key}`, label, guides.filter((g) => g.role === key).length, tile(icon, color, "thumb xs"))).join("");
const kindChips = Object.entries(KINDS).map(([key, [label, icon, color]]) => chip(`kind:${key}`, label, guides.filter((g) => g.kind === key).length, tile(icon, color, "thumb xs"))).join("");
// 言語は 2 本以上あるもの、題材は 3 本以上あるものだけを絞り込みの列に出す（カードのタグからはどれでも絞れる）
const langChips = [...langCount].filter(([, n]) => n >= 2).sort((a, b) => b[1] - a[1])
  .map(([k, n]) => chip(`lang:${k}`, langs[k][0], n, `<img src="assets/icons/${langs[k][2]}.svg" alt="" aria-hidden="true" width="14" height="14" />`)).join("");
const topicChips = [...topicCount].filter(([, n]) => n >= 3).sort((a, b) => b[1] - a[1]).map(([t, n]) => chip(`topic:${t}`, t, n)).join("");
const langGuides = Object.fromEntries(Object.entries(langs).filter(([, l]) => l[1] && bySlug.has(l[1])).map(([k, l]) => [k, l[1]]));

const courses = COURSES.map(([title, lead, slugs, img, icon, color]) => {
  const steps = slugs.map((s) => bySlug.get(s) || warn(`${s}.html`, "COURSES の slug が一覧に無いので外しました")).filter(Boolean);
  return `
      <li class="course" style="--course-c:${color || "#f472b6"}">
        <div class="course-cover">
          <img src="assets/img/${esc(img || "course-web.jpg")}" alt="" width="340" height="191" loading="lazy" />
          ${icon ? tile(icon, color || "#f472b6", "thumb sm course-badge") : ""}
        </div>
        <div class="course-body">
          <h3>${esc(title)}</h3>
          <p>${esc(lead)}</p>
          <ol>${steps.map((g) => `<li><a href="guides/${esc(g.file)}">${tile(g.icon, KINDS[g.kind][2], "thumb xs")}<span>${esc(shortTitle(g))}</span></a>${progress(g)}</li>`).join("")}</ol>
        </div>
      </li>`;
}).join("");

// Inline Lucide icons for index UI chrome
const idxSvg = (d) => `<svg class="ui-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const ICO = {
  term: idxSvg('<path d="m7 11 2-2-2-2"/><path d="M11 13h4"/><rect width="18" height="18" x="3" y="3" rx="2"/>'),
  book: idxSvg('<path d="M12 5v16"/><path d="M20 19a2 2 0 0 0 2-2V5a2 2 0 0 0-2-2l-4 0a5 5 0 0 0-4 2 5 5 0 0 0-4-2H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h4a5 5 0 0 1 4 2 5 5 0 0 1 4-2z"/>'),
  play: idxSvg('<polygon points="6 3 20 12 6 21 6 3"/>'),
  download: idxSvg('<path d="M12 15V3"/><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/>'),
  phone: idxSvg('<rect width="14" height="20" x="5" y="2" rx="2"/><path d="M12 18h.01"/>'),
  compass: idxSvg('<circle cx="12" cy="12" r="10"/><polygon points="16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88 16.24 7.76"/>'),
  clock: idxSvg('<circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>'),
  sliders: idxSvg('<path d="M10 5H3"/><path d="M12 19H3"/><path d="M14 3v4"/><path d="M16 17v4"/><path d="M21 12h-9"/><path d="M21 19h-5"/><path d="M21 5h-7"/><path d="M8 10v4"/><path d="M8 12H3"/>'),
  arrowUp: idxSvg('<path d="m5 12 7-7 7 7"/><path d="M12 19V5"/>'),
  sparkles: idxSvg('<path d="M11.017 2.814a1 1 0 0 1 1.966 0l1.051 5.558a2 2 0 0 0 1.594 1.594l5.558 1.051a1 1 0 0 1 0 1.966l-5.558 1.051a2 2 0 0 0-1.594 1.594l-1.051 5.558a1 1 0 0 1-1.966 0l-1.051-5.558a2 2 0 0 0-1.594-1.594l-5.558-1.051a1 1 0 0 1 0-1.966l5.558-1.051a2 2 0 0 0 1.594-1.594z"/>'),
};

const page = `<!DOCTYPE html>
<html lang="ja">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>tech-guides — 触って分かる技術解説</title>
  <meta name="description" content="プログラミング言語・フレームワーク・ライブラリ・ツール・コンピュータの仕組み・Linux を、ブラウザ上で触りながら学べる日本語のインタラクティブ解説集" />
  <link rel="manifest" href="manifest.webmanifest" />
  <meta name="theme-color" content="#0b0d12" />
  <link rel="icon" href="assets/icon-192.png" />
  <link rel="apple-touch-icon" href="assets/icon-192.png" />
  <style>
    :root {
      --bg: #0b0d12; --bg-elevated: #12151e; --bg-card: #161a24; --bg-hover: #1e2433;
      --border: #23293a; --border-strong: #323b52; --text: #eef1f8; --text-muted: #94a0b8; --text-subtle: #64708a;
      --accent: #f472b6; --accent-warm: #fb923c;
      --mono: "SFMono-Regular", ui-monospace, Menlo, Monaco, Consolas, monospace;
      --sans: -apple-system, BlinkMacSystemFont, "Hiragino Sans", "Hiragino Kaku Gothic ProN", "Yu Gothic UI", "Segoe UI", sans-serif;
    }
    * { box-sizing: border-box; }
    html, body { overflow-x: clip; max-width: 100%; }
    body { margin: 0; background: var(--bg); color: var(--text); font-family: var(--sans); line-height: 1.6; }
    body::before { content: ""; position: fixed; inset: 0; pointer-events: none; z-index: -1;
      background: radial-gradient(ellipse 70% 40% at 15% 0%, color-mix(in srgb, var(--accent) 12%, transparent), transparent),
                  radial-gradient(ellipse 60% 40% at 90% 10%, color-mix(in srgb, var(--accent-warm) 10%, transparent), transparent); }
    .wrap { max-width: 1120px; margin: 0 auto; padding: 0 24px; }
    .ui-ico { width: 1em; height: 1em; flex-shrink: 0; vertical-align: -0.15em; }
    header.hero { padding: 44px 0 28px; }
    .hero-grid { display: grid; grid-template-columns: minmax(0, 1.15fr) minmax(0, 0.95fr); gap: 28px; align-items: center; }
    .hero-grid > * { min-width: 0; }
    .logo { display: inline-flex; align-items: center; gap: 6px; font-family: var(--mono); font-size: 0.8rem; color: var(--accent); font-weight: 700; letter-spacing: 0.04em;
      background: color-mix(in srgb, var(--accent) 12%, var(--bg-card)); border: 1px solid color-mix(in srgb, var(--accent) 30%, var(--border));
      padding: 3px 10px; border-radius: 999px; }
    h1 { margin: 12px 0 10px; font-size: clamp(1.85rem, 3.8vw, 2.7rem); letter-spacing: -0.03em; line-height: 1.18;
      background: linear-gradient(95deg, var(--text) 15%, color-mix(in srgb, var(--accent) 72%, var(--text)) 100%); -webkit-background-clip: text; background-clip: text; color: transparent; }
    .lead { color: var(--text-muted); margin: 0; max-width: 600px; font-size: 0.95rem; line-height: 1.75; }
    .hero-stats { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 16px; }
    .hero-stat { display: inline-flex; align-items: center; gap: 6px; font-size: 0.78rem; font-weight: 600; color: var(--text);
      background: var(--bg-card); border: 1px solid var(--border); padding: 5px 11px; border-radius: 999px; }
    .hero-stat .ui-ico { color: var(--accent); width: 14px; height: 14px; }
    .hero-visual { position: relative; border-radius: 16px; overflow: hidden; border: 1px solid color-mix(in srgb, var(--accent) 28%, var(--border));
      background: #0d1018; box-shadow: 0 18px 48px rgba(0, 0, 0, 0.48), 0 0 0 1px rgba(255,255,255,0.04) inset;
      animation: heroFloat 7s ease-in-out infinite; }
    .hero-visual img { display: block; width: 100%; height: auto; aspect-ratio: 16 / 9; object-fit: cover; transition: transform 0.6s cubic-bezier(.16,1,.3,1); }
    .hero-visual:hover img { transform: scale(1.03); }
    .hero-motion-svg { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; }
    .hero-pulse-path { fill: none; stroke-width: 2; stroke-linecap: round; stroke-dasharray: 6 12; animation: heroDash 2.2s linear infinite; opacity: 0.75; }
    .hero-pulse-ring { fill: none; stroke-width: 1.5; transform-box: fill-box; transform-origin: center; animation: heroRing 3s ease-out infinite; }
    @keyframes heroDash { to { stroke-dashoffset: -36; } }
    @keyframes heroRing { 0% { transform: scale(0.7); opacity: 0.85; } 100% { transform: scale(2.1); opacity: 0; } }
    .hero-visual-badge { position: absolute; left: 12px; bottom: 12px; display: inline-flex; align-items: center; gap: 6px;
      font-size: 0.73rem; font-weight: 700; color: #eef1f8; padding: 4px 10px; border-radius: 999px;
      background: rgba(11, 13, 18, 0.78); backdrop-filter: blur(8px); border: 1px solid rgba(255, 255, 255, 0.14); }
    .hero-visual-badge .ui-ico { color: var(--accent); width: 13px; height: 13px; }
    @keyframes heroFloat { 0%, 100% { transform: translateY(0); } 50% { transform: translateY(-5px); } }
    .toolbar { padding: 12px 0; backdrop-filter: blur(12px);
      background: color-mix(in srgb, var(--bg) 88%, transparent); border-bottom: 1px solid var(--border); }
    .toolbar .wrap { display: flex; flex-direction: column; gap: 8px; }
    .row { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; }
    .search { flex: 1 1 280px; display: flex; align-items: center; gap: 8px; background: var(--bg-card);
      border: 1px solid var(--border-strong); border-radius: 10px; padding: 0 12px; }
    .search:focus-within { border-color: var(--accent); box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 20%, transparent); }
    .search svg { width: 16px; height: 16px; color: var(--text-subtle); flex-shrink: 0; }
    .search input { flex: 1; min-width: 0; background: none; border: 0; outline: 0; color: var(--text); font: inherit; padding: 9px 0; }
    .search kbd { font-family: var(--mono); font-size: 0.72rem; color: var(--text-subtle); border: 1px solid var(--border-strong); border-radius: 4px; padding: 0 5px; }
    .chips { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
    .chips-label { font-size: 0.72rem; font-weight: 700; color: var(--text-subtle); margin-right: 2px; white-space: nowrap; }
    .chip { display: inline-flex; align-items: center; gap: 6px; font: inherit; font-size: 0.8rem; font-weight: 600; cursor: pointer; color: var(--text-muted); background: var(--bg-card);
      border: 1px solid var(--border); border-radius: 999px; padding: 4px 11px; white-space: nowrap; transition: color 0.14s ease, border-color 0.14s ease, background 0.14s ease, transform 0.14s ease; }
    .chip img { width: 14px; height: 14px; }
    .chip:hover { color: var(--text); border-color: var(--border-strong); transform: translateY(-1px); }
    .chip[aria-pressed="true"] { color: var(--accent); border-color: color-mix(in srgb, var(--accent) 55%, transparent);
      background: color-mix(in srgb, var(--accent) 14%, transparent); }
    .chip:focus-visible, .tag:focus-visible, .card-link:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
    details.more summary { cursor: pointer; font-size: 0.78rem; font-weight: 700; color: var(--text-muted); width: fit-content; display: inline-flex; align-items: center; gap: 6px; }
    details.more summary .ui-ico { color: var(--accent); }
    details.more .chips { margin-top: 6px; }
    .count { color: var(--text-subtle); font-size: 0.8rem; font-family: var(--mono); }
    .clear { font: inherit; font-size: 0.78rem; color: var(--accent); background: none; border: 0; cursor: pointer; text-decoration: underline; padding: 0; }
    main { padding: 8px 0 64px; }
    .cat { margin-top: 32px; }
    .cat h2 { font-size: 1.1rem; margin: 0 0 12px; display: flex; align-items: center; gap: 10px; }
    .cat-count { font-family: var(--mono); font-size: 0.75rem; color: var(--text-subtle); font-weight: 600; }
    .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: 12px; }
    .thumb { --k: #64748b; display: grid; place-items: center; flex-shrink: 0; width: 52px; height: 52px; border-radius: 12px;
      background: linear-gradient(140deg, var(--k), color-mix(in srgb, var(--k) 55%, #05060a)); box-shadow: inset 0 0 0 1px rgba(255,255,255,0.1);
      transition: transform 0.2s cubic-bezier(.34,1.56,.64,1); }
    .card:hover .thumb { transform: scale(1.06) rotate(-2deg); }
    .thumb img { width: 28px; height: 28px; display: block; }
    .thumb.sm { width: 30px; height: 30px; border-radius: 8px; } .thumb.sm img { width: 17px; height: 17px; }
    .thumb.xs { width: 18px; height: 18px; border-radius: 5px; margin-left: -5px; } .thumb.xs img { width: 11px; height: 11px; }
    .card { position: relative; display: flex; gap: 14px; align-items: flex-start; padding: 14px; color: inherit;
      background: var(--bg-card); border: 1px solid var(--border); border-radius: 12px; overflow: hidden;
      transition: transform 0.18s cubic-bezier(.16,1,.3,1), border-color 0.18s ease, background 0.18s ease, box-shadow 0.18s ease; }
    .card::before { content: ""; position: absolute; inset: 0 0 auto 0; height: 3px; background: var(--c); opacity: 0.8; transition: opacity 0.18s ease; }
    .card:hover, .card:focus-within { transform: translateY(-3px); border-color: color-mix(in srgb, var(--c) 60%, transparent); background: var(--bg-hover); box-shadow: 0 10px 26px rgba(0,0,0,0.28); }
    .card:hover::before { opacity: 1; }
    .card-body { display: flex; flex-direction: column; gap: 4px; min-width: 0; flex: 1; }
    .card-top { display: flex; align-items: center; justify-content: space-between; gap: 8px; min-height: 18px; }
    .kind { font-size: 0.68rem; font-weight: 700; color: var(--text-subtle); letter-spacing: 0.04em; }
    .progress { font-family: var(--mono); font-size: 0.7rem; font-weight: 700; color: var(--accent-warm); white-space: nowrap; }
    .progress.done { color: #34d399; }
    .card-link { font-weight: 750; letter-spacing: -0.01em; color: inherit; text-decoration: none; line-height: 1.4; }
    .card-link::after { content: ""; position: absolute; inset: 0; }
    .card-desc { color: var(--text-muted); font-size: 0.84rem; margin: 0; line-height: 1.55;
      display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; overflow: hidden; }
    .courses { list-style: none; margin: 16px 0 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(248px, 1fr)); gap: 14px; }
    .course { background: var(--bg-card); border: 1px solid var(--border); border-radius: 14px; overflow: hidden; display: flex; flex-direction: column;
      transition: transform 0.18s cubic-bezier(.16,1,.3,1), border-color 0.18s ease, box-shadow 0.18s ease; }
    .course:hover { transform: translateY(-3px); border-color: color-mix(in srgb, var(--course-c, var(--accent)) 55%, var(--border)); box-shadow: 0 12px 28px rgba(0,0,0,0.3); }
    .course-cover { position: relative; aspect-ratio: 16 / 9; overflow: hidden; background: #0d1018; border-bottom: 1px solid var(--border); }
    .course-cover img { display: block; width: 100%; height: 100%; object-fit: cover; transition: transform 0.5s cubic-bezier(.16,1,.3,1); }
    .course:hover .course-cover img { transform: scale(1.05); }
    .course-cover::after { content: ""; position: absolute; inset: auto 0 0 0; height: 42%; background: linear-gradient(transparent, rgba(11,13,18,0.8)); pointer-events: none; }
    .course-badge { position: absolute; left: 12px; bottom: 10px; z-index: 1; box-shadow: 0 4px 12px rgba(0,0,0,0.45), inset 0 0 0 1px rgba(255,255,255,0.18); }
    .course-body { padding: 13px 15px 15px; display: flex; flex-direction: column; flex: 1; }
    .course h3 { margin: 0; font-size: 0.96rem; line-height: 1.35; }
    .course-body > p { margin: 4px 0 11px; font-size: 0.79rem; color: var(--text-muted); line-height: 1.5; }
    .course ol { margin: 0; padding: 0; list-style: none; counter-reset: step; display: grid; gap: 7px; }
    .course ol li { counter-increment: step; display: flex; align-items: center; gap: 8px; font-size: 0.84rem; }
    .course ol li::before { content: counter(step); font-family: var(--mono); font-size: 0.7rem; color: var(--text-subtle); width: 1ch; }
    .course a { display: inline-flex; align-items: center; gap: 8px; color: var(--text); text-decoration: none; min-width: 0; flex: 1; }
    .course a span:last-child { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .course a:hover span:last-child { color: var(--accent); text-decoration: underline; }
    .course .thumb.xs { margin-left: 0; }
    .section-title { font-size: 1.1rem; margin: 30px 0 0; display: flex; align-items: center; gap: 9px; }
    .section-title .ui-ico { width: 19px; height: 19px; color: var(--accent); }
    .resume-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(250px, 1fr)); gap: 10px; margin-top: 12px; }
    .resume-card { display: flex; align-items: center; gap: 11px; padding: 11px 13px; border-radius: 12px;
      background: linear-gradient(135deg, color-mix(in srgb, var(--accent) 8%, var(--bg-card)), var(--bg-card));
      border: 1px solid color-mix(in srgb, var(--accent) 32%, var(--border)); text-decoration: none; color: inherit;
      transition: transform 0.15s ease, border-color 0.15s ease; }
    .resume-card:hover { transform: translateY(-2px); border-color: var(--accent); }
    .resume-info { min-width: 0; flex: 1; }
    .resume-title { font-weight: 700; font-size: 0.88rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .resume-bar { height: 4px; background: var(--border); border-radius: 999px; overflow: hidden; margin-top: 6px; }
    .resume-bar > span { display: block; height: 100%; background: linear-gradient(90deg, var(--accent), var(--accent-warm)); }
    .scroll-top { position: fixed; right: 20px; bottom: 20px; z-index: 40; width: 40px; height: 40px; border-radius: 999px;
      display: grid; place-items: center; cursor: pointer; background: var(--bg-card); border: 1px solid var(--border-strong); color: var(--text-muted);
      box-shadow: 0 8px 22px rgba(0,0,0,0.35); opacity: 0; transform: translateY(10px); pointer-events: none; transition: opacity 0.2s ease, transform 0.2s ease, border-color 0.15s ease, color 0.15s ease; }
    .scroll-top.show { opacity: 1; transform: translateY(0); pointer-events: auto; }
    .scroll-top:hover { border-color: var(--accent); color: var(--accent); transform: translateY(-2px); }
    @media (max-width: 860px) {
      .hero-grid { grid-template-columns: minmax(0, 1fr); gap: 18px; }
      .hero-visual { max-width: 540px; }
    }
    @media (prefers-reduced-motion: reduce) {
      *, *::before, *::after { animation-duration: 0.01ms !important; transition-duration: 0.01ms !important; }
    }
    .tags { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 2px; }
    .tag { position: relative; z-index: 1; display: inline-flex; align-items: center; gap: 4px; font: inherit; font-size: 0.7rem; font-weight: 600; line-height: 1.5; cursor: pointer;
      color: var(--text-muted); background: var(--bg-elevated); border: 1px solid var(--border); border-radius: 6px; padding: 0 6px; }
    .tag img { width: 12px; height: 12px; }
    .tag-lang { color: var(--text); border-color: var(--border-strong); }
    .tag:hover { color: var(--accent); border-color: var(--accent); }
    .tag[aria-pressed="true"] { color: var(--accent); border-color: var(--accent); background: color-mix(in srgb, var(--accent) 14%, transparent); }
    .empty { display: none; color: var(--text-muted); text-align: center; padding: 48px 0; }
    footer { border-top: 1px solid var(--border); color: var(--text-subtle); font-size: 0.8rem; padding: 20px 0 32px; }
    footer a { color: var(--text-muted); }
    .chip-n { font-family: var(--mono); font-size: 0.72rem; opacity: 0.7; }
    @media (max-width: 640px) {
      .wrap { padding: 0 14px; }
      .chip { flex-shrink: 0; }
      .search kbd { display: none; }
      header.hero { padding-top: 36px; }
      .grid { grid-template-columns: minmax(0, 1fr); }
      .thumb { width: 44px; height: 44px; } .thumb img { width: 24px; height: 24px; }
    }
    .offline { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; margin-top: 16px; }
    .offline .chip { color: var(--text); }
    .install-hint { flex-basis: 100%; margin: 0; color: var(--text-subtle); font-size: 0.8rem; }
    [hidden] { display: none !important; }
  </style>
</head>
<body>
  <header class="hero">
    <div class="wrap hero-grid">
      <div class="hero-copy">
        <div class="logo">${ICO.term}<span>~/tech-guides</span></div>
        <h1>触って分かる技術解説</h1>
        <p class="lead">名前は聞いたことがあるけれど触ったことがない技術を、ブラウザの中で動かしながら学ぶ日本語のインタラクティブ解説集です。言語を選ぶと、その言語の解説からフレームワーク・ライブラリ・ツールまで種類別に整理されます。</p>
        <div class="hero-stats">
          <span class="hero-stat">${ICO.book}<span>全 ${guides.length} 本の解説</span></span>
          <span class="hero-stat">${ICO.play}<span>ブラウザ内で体験デモ</span></span>
          <span class="hero-stat">${ICO.sparkles}<span>モーション解説・図解・クイズ付き</span></span>
        </div>
        <div class="offline" id="offline" hidden>
          <button type="button" class="chip" id="saveAll">${ICO.download}<span>すべてオフライン保存</span></button>
          <span class="count" id="saveStatus" aria-live="polite"></span>
          <button type="button" class="chip" id="installBtn" hidden>${ICO.phone}<span>アプリとしてインストール</span></button>
          <p class="install-hint">スマホの Chrome では、右上のメニュー（⋮）→「ホーム画面に追加」または「アプリをインストール」でアプリのように開けます。保存後はネットが無くても読めます。</p>
        </div>
      </div>
      <div class="hero-visual">
        <img src="assets/img/hero-visual.jpg" alt="ブラウザ・ターミナル・サーバー・CPU をつなぐインタラクティブ技術解説のイメージ" width="960" height="540" />
        <svg class="hero-motion-svg" viewBox="0 0 960 540" aria-hidden="true">
          <path class="hero-pulse-path" d="M225 190 Q355 245 450 280 T710 195" stroke="#f472b6"/>
          <path class="hero-pulse-path" d="M260 390 Q420 355 540 315 T740 380" stroke="#38bdf8" style="animation-delay:-0.9s"/>
          <circle cx="225" cy="190" r="6" fill="#f472b6"/><circle class="hero-pulse-ring" cx="225" cy="190" r="10" stroke="#f472b6"/>
          <circle cx="710" cy="195" r="6" fill="#38bdf8"/><circle class="hero-pulse-ring" cx="710" cy="195" r="10" stroke="#38bdf8" style="animation-delay:-1.2s"/>
          <circle cx="260" cy="390" r="6" fill="#34d399"/><circle class="hero-pulse-ring" cx="260" cy="390" r="10" stroke="#34d399" style="animation-delay:-2.1s"/>
        </svg>
        <span class="hero-visual-badge">${ICO.sparkles}<span>アニメーションとデモで、読んで腹落ちする</span></span>
      </div>
    </div>
  </header>
  <div class="toolbar">
    <div class="wrap">
      <div class="row">
        <label class="search"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/></svg><input id="q" type="search" placeholder="検索（例: rust, メモリ, ssh）" aria-label="ガイドを検索" autocomplete="off" /><kbd>/</kbd></label>
        <span class="count" id="count" aria-live="polite"></span>
        <button type="button" class="clear" id="clear" hidden>条件をクリア</button>
      </div>
      <div class="chips" role="group" aria-label="役割で絞り込み"><span class="chips-label">役割</span><button type="button" class="chip" data-clear="role" aria-pressed="true">すべて</button>${roleChips}</div>
      <div class="chips" role="group" aria-label="言語で絞り込み"><span class="chips-label">言語</span>${langChips}</div>
      <details class="more"><summary>${ICO.sliders}<span>種類・題材で絞り込む</span></summary><div class="chips" role="group" aria-label="種類で絞り込み">${kindChips}</div><div class="chips" role="group" aria-label="題材で絞り込み">${topicChips}</div></details>
    </div>
  </div>
  <main class="wrap">
    <section id="resume" aria-labelledby="resume-h" hidden>
      <h2 class="section-title" id="resume-h">${ICO.clock}<span>続きから読む</span></h2>
      <div class="resume-grid" id="resumeGrid"></div>
    </section>
    <section id="start" aria-labelledby="start-h">
      <h2 class="section-title" id="start-h">${ICO.compass}<span>まずはここから</span></h2>
      <ol class="courses">${courses}
      </ol>
    </section>${sections}
    <p class="empty" id="empty">一致するガイドがありません。</p>
  </main>
  <button type="button" class="scroll-top" id="scrollTop" aria-label="ページ上部へ戻る">${ICO.arrowUp}</button>
  <footer><div class="wrap">ソース: <a href="https://github.com/Daiki-Iijima/tech-guides">github.com/Daiki-Iijima/tech-guides</a> ・ ロゴ: <a href="https://simpleicons.org/">Simple Icons</a>（CC0）・ アイコン: <a href="https://lucide.dev/">Lucide</a>（ISC）</div></footer>
  <script>
    // 絞り込み: 役割・種類（それぞれ 1 つ）× 言語・題材のタグ（複数なら全部を含むもの）× 検索語。
    // 状態は URL のハッシュ（#role=front&lang=ts&topic=DB&q=…）に持つので、そのまま共有できる
    const LANG_GUIDE = ${JSON.stringify(langGuides)};
    const SINGLE = ["role", "kind"];
    const q = document.getElementById("q"), countEl = document.getElementById("count"), emptyEl = document.getElementById("empty"), clearBtn = document.getElementById("clear");
    const cards = [...document.querySelectorAll(".card")];
    const grids = Object.fromEntries([...document.querySelectorAll(".cat")].map((s) => [s.dataset.group, s.querySelector(".grid")]));
    let tags = new Set(), grouping = "role";
    function readHash() {
      const p = new URLSearchParams(location.hash.slice(1));
      tags = new Set(["role", "kind", "lang", "topic"].flatMap((k) => p.getAll(k).map((v) => k + ":" + v)));
      q.value = p.get("q") || "";
    }
    function writeHash() {
      const p = new URLSearchParams();
      for (const t of tags) { const i = t.indexOf(":"); p.append(t.slice(0, i), t.slice(i + 1)); }
      if (q.value.trim()) p.set("q", q.value.trim());
      const h = p.toString();
      history.replaceState(null, "", h ? "#" + h : location.pathname + location.search);
    }
    function apply() {
      const words = q.value.toLowerCase().split(/\\s+/).filter(Boolean);
      const langs = [...tags].filter((t) => t.startsWith("lang:"));
      // 言語を選んだら種類別に並べ替え、その言語のガイド（lang-xxx）を先頭に出す
      const next = langs.length ? "kind" : "role";
      if (next !== grouping) {
        grouping = next;
        for (const c of cards) grids[c.dataset.tags.split(" ").find((t) => t.startsWith(grouping + ":"))].appendChild(c);
      }
      const first = langs.map((t) => LANG_GUIDE[t.slice(5)]);
      let shown = 0;
      for (const sec of document.querySelectorAll(".cat")) {
        let n = 0;
        for (const c of sec.querySelectorAll(".card")) {
          const own = c.dataset.tags.split(" ");
          const ok = [...tags].every((t) => own.includes(t)) && words.every((w) => c.dataset.search.includes(w));
          c.hidden = !ok; if (ok) n++;
          c.style.order = first.includes(c.dataset.slug) ? -1 : "";
        }
        sec.hidden = n === 0 || !sec.dataset.group.startsWith(grouping + ":"); shown += n;
        sec.querySelector(".cat-count").textContent = n;
      }
      for (const b of document.querySelectorAll(".chips [data-f]")) b.setAttribute("aria-pressed", String(tags.has(b.dataset.f)));
      for (const b of document.querySelectorAll(".tags [data-f]")) b.setAttribute("aria-pressed", String(tags.has(b.dataset.f)));
      document.querySelector("[data-clear=role]").setAttribute("aria-pressed", String(![...tags].some((t) => t.startsWith("role:"))));
      document.getElementById("start").hidden = tags.size > 0 || words.length > 0;
      const resSec = document.getElementById("resume");
      if (resSec && resSec.dataset.hasItems === "1") resSec.hidden = tags.size > 0 || words.length > 0;
      countEl.textContent = shown + " 件";
      emptyEl.style.display = shown ? "none" : "block";
      clearBtn.hidden = !tags.size && !q.value;
    }
    const update = () => { writeHash(); apply(); };
    function toggle(f) {
      const group = f.slice(0, f.indexOf(":"));
      if (tags.has(f)) tags.delete(f);
      else {
        if (SINGLE.includes(group)) for (const t of tags) if (t.startsWith(group + ":")) tags.delete(t);
        tags.add(f);
      }
    }
    q.addEventListener("input", update);
    // .chips と .tags の中のボタンだけを拾う（オフライン欄のボタンは対象外）
    document.addEventListener("click", (e) => {
      const f = e.target.closest(".chips [data-f], .tags [data-f]"), c = e.target.closest(".chips [data-clear]");
      if (c) { for (const t of tags) if (t.startsWith(c.dataset.clear + ":")) tags.delete(t); update(); }
      else if (f) { toggle(f.dataset.f); update(); if (f.closest(".tags")) document.querySelector(".toolbar").scrollIntoView({ behavior: "smooth" }); }
    });
    clearBtn.addEventListener("click", () => { tags.clear(); q.value = ""; update(); });
    addEventListener("hashchange", () => { readHash(); apply(); });
    addEventListener("keydown", (e) => {
      if (e.key === "/" && document.activeElement !== q) { e.preventDefault(); q.focus(); }
      else if (e.key === "Escape" && document.activeElement === q) { q.value = ""; update(); q.blur(); }
    });
    readHash(); apply();

    // 進み具合: 各ガイドが localStorage に保存した完了チャプター数を出し、「続きから読む」欄も作る
    const resumeItems = [];
    for (const el of document.querySelectorAll(".progress[data-key]")) {
      try {
        const st = JSON.parse(localStorage.getItem(el.dataset.key));
        const done = st?.done;
        if (!Array.isArray(done) || !done.length) continue;
        const n = done.filter(Boolean).length;
        if (!n) continue;
        el.textContent = n === done.length ? "✓ 完了" : n + "/" + done.length;
        el.title = "完了した章 " + n + " / " + done.length;
        el.classList.toggle("done", n === done.length);
        const cardEl = el.closest(".card");
        if (cardEl && n < done.length && !resumeItems.some((x) => x.slug === cardEl.dataset.slug)) {
          const link = cardEl.querySelector(".card-link");
          const thumb = cardEl.querySelector(".thumb")?.cloneNode(true);
          if (thumb) thumb.className = "thumb sm";
          resumeItems.push({ slug: cardEl.dataset.slug, title: link.textContent, href: link.getAttribute("href") + "#ch-" + ((st.chapter || 0) + 1), thumbHtml: thumb ? thumb.outerHTML : "", n, total: done.length });
        }
      } catch {}
    }
    if (resumeItems.length) {
      const resSec = document.getElementById("resume");
      const resGrid = document.getElementById("resumeGrid");
      resGrid.innerHTML = resumeItems.slice(0, 4).map((r) => '<a class="resume-card" href="' + r.href + '">' + r.thumbHtml + '<div class="resume-info"><div class="resume-title">' + r.title + '</div><div class="progress">' + r.n + ' / ' + r.total + ' 章完了</div><div class="resume-bar"><span style="width:' + Math.round((r.n / r.total) * 100) + '%"></span></div></div></a>').join("");
      resSec.dataset.hasItems = "1";
      resSec.hidden = tags.size > 0 || q.value.trim().length > 0;
    }
    const scrollTopBtn = document.getElementById("scrollTop");
    scrollTopBtn.addEventListener("click", () => window.scrollTo({ top: 0, behavior: "smooth" }));
    addEventListener("scroll", () => scrollTopBtn.classList.toggle("show", window.scrollY > 480), { passive: true });

    // オフライン保存: service worker が全ガイドをキャッシュする。ここでは保存済みの本数を数えて表示するだけ
    if ("serviceWorker" in navigator && location.protocol !== "file:") {
      const offline = document.getElementById("offline"), statusEl = document.getElementById("saveStatus");
      const urls = [...document.querySelectorAll(".card-link")].map((a) => a.getAttribute("href"));
      let timer;
      async function refresh() {
        const saved = (await Promise.all(urls.map((u) => caches.match(u)))).filter(Boolean).length;
        statusEl.textContent = saved === urls.length ? "✓ 全 " + urls.length + " 本をオフラインで読めます" : "オフライン保存済み " + saved + " / " + urls.length + " 本";
        if (saved === urls.length) clearInterval(timer);
      }
      const watch = () => { clearInterval(timer); timer = setInterval(refresh, 1000); refresh(); };
      navigator.serviceWorker.register("sw.js").then(() => { offline.hidden = false; watch(); });
      document.getElementById("saveAll").addEventListener("click", async () => {
        (await navigator.serviceWorker.ready).active.postMessage("cache-all");
        watch();
      });
      let installPrompt;
      const installBtn = document.getElementById("installBtn");
      addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); installPrompt = e; installBtn.hidden = false; });
      installBtn.addEventListener("click", async () => { installBtn.hidden = true; await installPrompt.prompt(); });
    }
  </script>
</body>
</html>
`;

mkdirSync(OUT, { recursive: true });
writeFileSync(join(OUT, "index.html"), page);
console.log(`index.html: ${guides.length} guides -> ${join(OUT, "index.html")}`);
const byKind = Object.keys(KINDS).map((k) => `${KINDS[k][0]} ${guides.filter((g) => g.kind === k).length}`).join(" / ");
const byLang = [...langCount].filter(([, n]) => n >= 2).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${langs[k][0]} ${n}`).join(" / ");
const byRole = Object.keys(ROLES).map((k) => `${ROLES[k][0]} ${guides.filter((g) => g.role === k).length}`).join(" / ");
console.log(`役割別: ${byRole}\n種類別: ${byKind}\n言語別（2 本以上）: ${byLang}\n未分類: ${unclassified} 本`);

// ---- 各ガイド用の分類 JSON（engine がヘッダーのタグと関連リンクに使う） -------------
function guideMeta(g) {
  const lang = (k) => {
    const guide = langs[k][1] && bySlug.has(langs[k][1]) && langs[k][1] !== g.slug ? langs[k][1] : null;
    return { key: k, label: langs[k][0], icon: langs[k][2], href: guide ? `${guide}.html` : `../index.html#lang=${encodeURIComponent(k)}` };
  };
  // 関連: 同じ言語を共有するものを優先し、次に題材と種類が近いもの。言語の解説そのものはタグからリンクするので外す
  const langSlugs = new Set(g.langs.map((k) => langs[k][1]));
  const related = guides.filter((o) => o !== g && !langSlugs.has(o.slug)).map((o) => {
    const sharedLang = o.langs.filter((k) => g.langs.includes(k)).length;
    const sharedTopic = o.topics.filter((t) => g.topics.includes(t)).length;
    return [o, sharedLang * 3 + sharedTopic * 2 + (o.role === g.role ? 2 : 0) + (o.kind === g.kind ? 1 : 0), sharedLang + sharedTopic];
  }).filter(([, , shared]) => shared).sort((a, b) => b[1] - a[1]).slice(0, 4)
    .map(([o]) => ({ title: shortTitle(o), href: `${o.slug}.html`, icon: o.icon, color: KINDS[o.kind][2] }));
  return { icon: g.icon, kind: { key: g.kind, label: KINDS[g.kind][0], icon: KINDS[g.kind][1], color: KINDS[g.kind][2] }, langs: g.langs.map(lang), topics: g.topics, related };
}

if (OUT !== ROOT) {
  for (const dir of ["assets", "guides"]) cpSync(join(ROOT, dir), join(OUT, dir), { recursive: true });
  cpSync(join(ROOT, "manifest.webmanifest"), join(OUT, "manifest.webmanifest"));
  const pwaHead = `<link rel="manifest" href="../manifest.webmanifest" /><meta name="theme-color" content="#0b0d12" /><link rel="icon" href="../assets/icon-192.png" />`
    + `<script>if ("serviceWorker" in navigator) navigator.serviceWorker.register("../sw.js");</script>`;
  const guideFiles = readdirSync(join(OUT, "guides")).filter((f) => f.endsWith(".html") && !f.startsWith("_"));
  for (const f of guideFiles) {
    const p = join(OUT, "guides", f), g = bySlug.get(f.replace(/\.html$/, ""));
    const metaJson = g ? `<script type="application/json" id="guide-meta">${JSON.stringify(guideMeta(g)).replace(/</g, "\\u003c")}</script>` : "";
    writeFileSync(p, readFileSync(p, "utf8").replace(/<\/head>/i, `${pwaHead}${metaJson}\n</head>`));
  }
  // 中身が変わればビルド番号も変わり、service worker が更新されて古いキャッシュが消える
  const assetDir = join(OUT, "assets");
  const assets = readdirSync(assetDir, { recursive: true }).filter((f) => statSync(join(assetDir, f)).isFile() && !/\.(?:mp4|webm)$/i.test(f)).sort().map((f) => `assets/${f.split("\\").join("/")}`);
  const files = ["./", "index.html", "manifest.webmanifest", ...assets, ...guideFiles.map((f) => `guides/${f}`)];
  const hash = createHash("sha256");
  for (const f of files.slice(1)) hash.update(f).update(readFileSync(join(OUT, f)));
  const build = hash.digest("hex").slice(0, 12);
  writeFileSync(join(OUT, "sw.js"), readFileSync(join(ROOT, "sw.js"), "utf8")
    .replace('const BUILD = "dev";', `const BUILD = ${JSON.stringify(build)};`)
    .replace("const FILES = [];", `const FILES = ${JSON.stringify(files)};`));
  console.log(`sw.js: build ${build}, ${files.length} files`);
}

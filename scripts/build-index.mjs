#!/usr/bin/env node
// guides/*.html の <title>・description・guide-category から一覧ページ index.html を作る。
// 使い方: node scripts/build-index.mjs [出力先ディレクトリ]
//   省略時はリポジトリ直下に index.html だけを書く。指定時は assets/ と guides/ も一緒にコピーし（Pages 用）、
//   各ガイドの head に manifest と service worker の登録を足し、全ファイルの一覧とビルド番号を埋めた sw.js を書く。
// 必須 meta が欠けたガイドは一覧から外して警告する（終了コードは 0 のまま）。
import { readFileSync, writeFileSync, readdirSync, mkdirSync, cpSync } from "node:fs";
import { createHash } from "node:crypto";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = resolve(process.argv[2] || ROOT);
const CATEGORIES = [
  ["web-framework", "Web フレームワーク"],
  ["language", "プログラミング言語"],
  ["computer", "コンピュータの仕組み"],
  ["linux", "Linux"],
  ["tool", "ツール"],
];
const CATEGORY_LABEL = Object.fromEntries(CATEGORIES);
// _template.html をそのまま複製しただけのページを弾くための既定値
const PLACEHOLDERS = new Set(["技術解説インタラクティブ・テンプレート", "（一覧ページに出る 1 行の説明）"]);

const decode = (s) => s
  .replace(/&#x([\da-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
  .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const warn = (file, msg) => console.log(`::warning file=guides/${file}::${msg}`);

function readGuide(file) {
  const html = readFileSync(join(ROOT, "guides", file), "utf8");
  const head = html.slice(0, html.search(/<\/head>/i) + 1 || undefined);
  const metas = {};
  for (const [tag] of head.matchAll(/<meta\b[^>]*>/gi)) {
    const attrs = Object.fromEntries([...tag.matchAll(/([\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)].map((m) => [m[1].toLowerCase(), m[2] ?? m[3]]));
    if (attrs.name) metas[attrs.name.toLowerCase()] = decode(attrs.content ?? "").trim();
  }
  const title = decode(head.match(/<title>([\s\S]*?)<\/title>/i)?.[1] ?? "").trim();
  const guide = { file, slug: file.replace(/\.html$/, ""), title, description: metas.description || "", category: metas["guide-category"] || "" };
  const missing = ["title", "description", "category"].filter((k) => !guide[k] || PLACEHOLDERS.has(guide[k]));
  if (missing.length) return warn(file, `必須 meta が欠けているので一覧から外しました: ${missing.join(", ")}`);
  if (!CATEGORY_LABEL[guide.category]) return warn(file, `guide-category "${guide.category}" は未知の値なので一覧から外しました（${Object.keys(CATEGORY_LABEL).join(" / ")}）`);
  guide.accent = (html.match(/\baccent"?\s*:\s*["'](#[\da-fA-F]{3,8})["']/) || html.match(/--accent:\s*(#[\da-fA-F]{3,8})/))?.[1] || "#f472b6";
  return guide;
}

const guides = readdirSync(join(ROOT, "guides"))
  .filter((f) => f.endsWith(".html") && !f.startsWith("_"))
  .map(readGuide)
  .filter(Boolean)
  .sort((a, b) => a.title.localeCompare(b.title, "ja"));

const card = (g) => `
        <a class="card" href="guides/${esc(g.file)}" style="--c:${g.accent}" data-search="${esc(`${g.title} ${g.description} ${g.slug}`.toLowerCase())}">
          <span class="card-title">${esc(g.title)}</span>
          <span class="card-desc">${esc(g.description)}</span>
          <span class="card-slug">${esc(g.slug)}</span>
        </a>`;

const sections = CATEGORIES.map(([key, label]) => {
  const list = guides.filter((g) => g.category === key);
  if (!list.length) return "";
  return `
    <section class="cat" data-cat="${key}">
      <h2>${label} <span class="cat-count">${list.length}</span></h2>
      <div class="grid">${list.map(card).join("")}
      </div>
    </section>`;
}).join("");

const chips = CATEGORIES.map(([key, label]) => [key, label, guides.filter((g) => g.category === key).length]).filter(([, , n]) => n)
  .map(([key, label, n]) => `<button type="button" class="chip" data-cat="${key}">${label} <span class="chip-n">${n}</span></button>`).join("");

const page = `<!DOCTYPE html>
<html lang="ja">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>tech-guides — 触って分かる技術解説</title>
  <meta name="description" content="Web フレームワーク・プログラミング言語・コンピュータの仕組み・Linux を、ブラウザ上で触りながら学べる日本語のインタラクティブ解説集" />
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
    body { margin: 0; background: var(--bg); color: var(--text); font-family: var(--sans); line-height: 1.6; }
    body::before { content: ""; position: fixed; inset: 0; pointer-events: none; z-index: -1;
      background: radial-gradient(ellipse 70% 40% at 15% 0%, color-mix(in srgb, var(--accent) 12%, transparent), transparent),
                  radial-gradient(ellipse 60% 40% at 90% 10%, color-mix(in srgb, var(--accent-warm) 10%, transparent), transparent); }
    .wrap { max-width: 1120px; margin: 0 auto; padding: 0 24px; }
    header.hero { padding: 56px 0 24px; }
    .logo { font-family: var(--mono); font-size: 0.85rem; color: var(--accent); font-weight: 700; letter-spacing: 0.04em; }
    h1 { margin: 6px 0 8px; font-size: clamp(1.8rem, 4vw, 2.6rem); letter-spacing: -0.03em; line-height: 1.2;
      background: linear-gradient(90deg, var(--text), color-mix(in srgb, var(--accent) 70%, var(--text))); -webkit-background-clip: text; background-clip: text; color: transparent; }
    .lead { color: var(--text-muted); margin: 0; max-width: 720px; }
    .toolbar { position: sticky; top: 0; z-index: 10; padding: 14px 0; backdrop-filter: blur(12px);
      background: color-mix(in srgb, var(--bg) 85%, transparent); border-bottom: 1px solid var(--border); }
    .toolbar .wrap { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; }
    .search { flex: 1 1 280px; display: flex; align-items: center; gap: 8px; background: var(--bg-card);
      border: 1px solid var(--border-strong); border-radius: 10px; padding: 0 12px; }
    .search:focus-within { border-color: var(--accent); box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 20%, transparent); }
    .search input { flex: 1; background: none; border: 0; outline: 0; color: var(--text); font: inherit; padding: 10px 0; }
    .search kbd { font-family: var(--mono); font-size: 0.72rem; color: var(--text-subtle); border: 1px solid var(--border-strong); border-radius: 4px; padding: 0 5px; }
    .chips { display: flex; flex-wrap: wrap; gap: 6px; }
    .chip { font: inherit; font-size: 0.8rem; font-weight: 600; cursor: pointer; color: var(--text-muted); background: var(--bg-card);
      border: 1px solid var(--border); border-radius: 999px; padding: 5px 12px; }
    .chip:hover { color: var(--text); }
    .chip[aria-pressed="true"] { color: var(--accent); border-color: color-mix(in srgb, var(--accent) 55%, transparent);
      background: color-mix(in srgb, var(--accent) 14%, transparent); }
    .count { color: var(--text-subtle); font-size: 0.8rem; font-family: var(--mono); }
    main { padding: 8px 0 64px; }
    .cat { margin-top: 32px; }
    .cat h2 { font-size: 1.1rem; margin: 0 0 12px; display: flex; align-items: center; gap: 8px; }
    .cat-count { font-family: var(--mono); font-size: 0.75rem; color: var(--text-subtle); font-weight: 600; }
    .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 12px; }
    .card { position: relative; display: flex; flex-direction: column; gap: 6px; padding: 16px 16px 14px; text-decoration: none; color: inherit;
      background: var(--bg-card); border: 1px solid var(--border); border-radius: 12px; overflow: hidden;
      transition: transform 0.15s ease, border-color 0.15s ease, background 0.15s ease; }
    .card::before { content: ""; position: absolute; inset: 0 0 auto 0; height: 3px; background: var(--c); opacity: 0.85; }
    .card:hover, .card:focus-visible { transform: translateY(-2px); border-color: color-mix(in srgb, var(--c) 60%, transparent); background: var(--bg-hover); outline: none; }
    .card-title { font-weight: 750; letter-spacing: -0.01em; }
    .card-desc { color: var(--text-muted); font-size: 0.86rem; flex: 1; }
    .card-slug { font-family: var(--mono); font-size: 0.72rem; color: color-mix(in srgb, var(--c) 80%, var(--text)); }
    .empty { display: none; color: var(--text-muted); text-align: center; padding: 48px 0; }
    footer { border-top: 1px solid var(--border); color: var(--text-subtle); font-size: 0.8rem; padding: 20px 0 32px; }
    footer a { color: var(--text-muted); }
    .chip-n { font-family: var(--mono); font-size: 0.72rem; opacity: 0.7; }
    @media (max-width: 640px) {
      .chips { flex-wrap: nowrap; overflow-x: auto; scrollbar-width: none; width: 100%; }
      .chip { flex-shrink: 0; }
      .search kbd { display: none; }
      header.hero { padding-top: 36px; }
    }
    .offline { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; margin-top: 16px; }
    .offline .chip { color: var(--text); }
    .install-hint { flex-basis: 100%; margin: 0; color: var(--text-subtle); font-size: 0.8rem; }
    [hidden] { display: none !important; }
  </style>
</head>
<body>
  <header class="hero">
    <div class="wrap">
      <div class="logo">~/tech-guides</div>
      <h1>触って分かる技術解説</h1>
      <p class="lead">名前は聞いたことがあるけれど触ったことがない技術を、ブラウザの中で動かしながら学ぶ日本語のインタラクティブ解説集です。全 ${guides.length} 本。</p>
      <div class="offline" id="offline" hidden>
        <button type="button" class="chip" id="saveAll">すべてオフライン保存</button>
        <span class="count" id="saveStatus" aria-live="polite"></span>
        <button type="button" class="chip" id="installBtn" hidden>アプリとしてインストール</button>
        <p class="install-hint">スマホの Chrome では、右上のメニュー（⋮）→「ホーム画面に追加」または「アプリをインストール」で、アプリのように開けます。保存後はネットが無くても読めます。</p>
      </div>
    </div>
  </header>
  <div class="toolbar">
    <div class="wrap">
      <label class="search"><span aria-hidden="true">🔍</span><input id="q" type="search" placeholder="検索（例: rust, メモリ, ssh）" aria-label="ガイドを検索" autocomplete="off" /><kbd>/</kbd></label>
      <div class="chips" role="group" aria-label="カテゴリで絞り込み"><button type="button" class="chip" data-cat="" aria-pressed="true">すべて</button>${chips}</div>
      <span class="count" id="count" aria-live="polite"></span>
    </div>
  </div>
  <main class="wrap">${sections}
    <p class="empty" id="empty">一致するガイドがありません。</p>
  </main>
  <footer><div class="wrap">ソース: <a href="https://github.com/Daiki-Iijima/tech-guides">github.com/Daiki-Iijima/tech-guides</a></div></footer>
  <script>
    const q = document.getElementById("q"), countEl = document.getElementById("count"), emptyEl = document.getElementById("empty");
    // オフライン欄のボタンも .chip なので、絞り込みの列（.chips）の中だけを拾う
    const chips = [...document.querySelectorAll(".chips .chip")];
    let cat = "";
    function apply() {
      const words = q.value.toLowerCase().split(/\\s+/).filter(Boolean);
      let shown = 0;
      for (const sec of document.querySelectorAll(".cat")) {
        let n = 0;
        for (const c of sec.querySelectorAll(".card")) {
          const ok = (!cat || sec.dataset.cat === cat) && words.every((w) => c.dataset.search.includes(w));
          c.hidden = !ok; if (ok) n++;
        }
        sec.hidden = n === 0; shown += n;
      }
      countEl.textContent = shown + " 件";
      emptyEl.style.display = shown ? "none" : "block";
    }
    q.addEventListener("input", apply);
    for (const chip of chips) chip.addEventListener("click", () => {
      cat = chip.dataset.cat;
      for (const c of chips) c.setAttribute("aria-pressed", String(c === chip));
      apply();
    });
    addEventListener("keydown", (e) => {
      if (e.key === "/" && document.activeElement !== q) { e.preventDefault(); q.focus(); }
      else if (e.key === "Escape" && document.activeElement === q) { q.value = ""; apply(); q.blur(); }
    });
    apply();

    // オフライン保存: service worker が全ガイドをキャッシュする。ここでは保存済みの本数を数えて表示するだけ
    if ("serviceWorker" in navigator && location.protocol !== "file:") {
      const offline = document.getElementById("offline"), statusEl = document.getElementById("saveStatus");
      const urls = [...document.querySelectorAll(".card")].map((a) => a.getAttribute("href"));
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

if (OUT !== ROOT) {
  for (const dir of ["assets", "guides"]) cpSync(join(ROOT, dir), join(OUT, dir), { recursive: true });
  cpSync(join(ROOT, "manifest.webmanifest"), join(OUT, "manifest.webmanifest"));
  const pwaHead = `<link rel="manifest" href="../manifest.webmanifest" /><meta name="theme-color" content="#0b0d12" /><link rel="icon" href="../assets/icon-192.png" />`
    + `<script>if ("serviceWorker" in navigator) navigator.serviceWorker.register("../sw.js");</script>`;
  const guideFiles = readdirSync(join(OUT, "guides")).filter((f) => f.endsWith(".html") && !f.startsWith("_"));
  for (const f of guideFiles) {
    const p = join(OUT, "guides", f);
    writeFileSync(p, readFileSync(p, "utf8").replace(/<\/head>/i, `${pwaHead}\n</head>`));
  }
  // 中身が変わればビルド番号も変わり、service worker が更新されて古いキャッシュが消える
  const files = ["./", "index.html", "manifest.webmanifest", ...readdirSync(join(OUT, "assets")).map((f) => `assets/${f}`), ...guideFiles.map((f) => `guides/${f}`)];
  const hash = createHash("sha256");
  for (const f of files.slice(1)) hash.update(f).update(readFileSync(join(OUT, f)));
  const build = hash.digest("hex").slice(0, 12);
  writeFileSync(join(OUT, "sw.js"), readFileSync(join(ROOT, "sw.js"), "utf8")
    .replace('const BUILD = "dev";', `const BUILD = ${JSON.stringify(build)};`)
    .replace("const FILES = [];", `const FILES = ${JSON.stringify(files)};`));
  console.log(`sw.js: build ${build}, ${files.length} files`);
}

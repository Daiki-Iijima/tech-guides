# tech-guides

インタラクティブな技術解説（日本語）の集まり。ビルド不要の静的サイトで、GitHub Pages で公開する。

## 形

- `assets/guide.css` / `assets/guide-engine.js` … 全ページ共通のエンジン（元は `interactive-guide-template.html` の CSS と GUIDE_ENGINE）。
- `guides/<slug>.html` … 1 解説 = 1 ファイル。中身は `guides/_template.html` を複製して `GUIDE_CONFIG` と head の meta だけ書き換えたもの。
- 使えるブロックの説明: `docs-TEMPLATE_README.md`。新しい書き方の見本は `guides/_template.html`・`guides/hw-git.html`・`guides/hw-cpu.html`。

## 1 ページの決まり

- ファイル名は小文字ケバブ: `guides/<slug>.html`（例 `nextjs.html`, `lang-rust.html`, `hw-gpu.html`, `linux-permissions.html`）。
- head に必ず:
  - `<title>` … 一覧に出る名前
  - `<meta name="description" content="…">` … 一覧に出る 1 行
  - `<meta name="guide-category" content="web-framework|language|computer|linux|tool">`（一覧のカテゴリ: Web フレームワーク / プログラミング言語 / コンピュータの仕組み / Linux / ツール）
- 上の 3 つが欠けたガイドは、CI が警告を出して一覧から外す（デプロイは止まらない）。
- `meta.storageKey` はページごとに一意（例 `tg_nextjs_v1`）。
- 外部 CDN・外部ライブラリは使わない。1 ファイルで完結。
- `../assets/` 以外の共有ファイルは触らない（一覧ページは CI が `guides/*.html` から自動で作る）。

## 書き方の決まり

- `leadHtml` は 2 文・120 字まで。補足・前提・落とし穴は `callout`（`tldr` 要点 / `tip` ヒント / `warn` 注意）へ。1 章の新しい用語は 3 つまで。
- 第 1 章の順: 一言で何か → 図（`diagram`）か最小の例 → 柱（`pillars`）→ 他との比較表 → 導入。
- 各章: 図 → 触る（デモに `guideSteps` を付ける）→ まとめ・落とし穴。
- ブラウザで動かせない言語のデモは `code-playground` を `readOnly: true` にする。シミュレータ本体は `hiddenPrefix` に隠し、出力の色分けは `outputMode: "html"`。
- 各ブロックのキーと例は `docs-TEMPLATE_README.md`。

## 一覧ページと公開

- `main` に push すると GitHub Actions（`.github/workflows/pages.yml`）が `node scripts/build-index.mjs _site` で一覧ページ `index.html` を作り、GitHub Pages（https://daiki-iijima.github.io/tech-guides/ ）へ出す。
- 手元で一覧を見るなら `node scripts/build-index.mjs`（リポジトリ直下に `index.html` を書く。git には入れない）。
- 公開版はオフラインで読める（PWA）。ビルド時に各ガイドの head へ `manifest.webmanifest` と service worker（`sw.js`）の登録を足し、全ガイドと assets の一覧とビルド番号を `sw.js` に埋める。初回表示で全ガイドを保存し、デプロイが変わると古いキャッシュを消す。スマホの Chrome では一覧ページを開いて「すべてオフライン保存」が全件になったら、メニューの「ホーム画面に追加」でアプリとして使える。
- 各ガイドの上部の「← 一覧へ」は `assets/guide-engine.js` が差し込む。
- `lang`（コードハイライト）: ts / js / json / bash / sql / py / rust / toml / yaml / php / rb / c / cpp / go / java / kt / cs / swift / ex / dart / html / css / zig / lua / hs / scala / dockerfile / ini

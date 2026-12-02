# インタラクティブ技術解説テンプレート 使い方

[interactive-guide-template.html](file:///Users/daiki/Desktop/gemini/interactive-guide-template.html) は、外部ライブラリ・ビルド環境なしで単一 HTML として動く技術解説テンプレートです。

## 新しい解説を作る手順

1. `interactive-guide-template.html` を複製してリネーム（例：`uv-tutorial.html` / `docker-tutorial.html`）。
2. ファイル内の `const GUIDE_CONFIG = { ... };` のみ編集する（下の `GUIDE_ENGINE` は基本触る必要ありません）。
3. `meta.storageKey` を解説ごとにユニークな文字列へ変更し、お好みで `meta.accent` / `meta.accentWarm` のテーマ色を変更する。

### テーマ配色例

| テーマ例 | `accent` | `accentWarm` |
|---|---|---|
| Bun / ピンク系 | `#f472b6` | `#fb923c` |
| TypeScript / Docker / ブルー系 | `#38bdf8` | `#818cf8` |
| Rust / オレンジ系 | `#fb923c` | `#f59e0b` |
| Python (`uv`) / パープル系 | `#a78bfa` | `#ec4899` |
| Node / Supabase / グリーン系 | `#34d399` | `#2dd4bf` |

## 利用できるブロックタイプ（`chapters[].blocks`）

| `type` | 用途 | 主な設定キー |
|---|---|---|
| `comparison-table` | 他ツールとの比較表 | `headers`, `rows`, `highlightCol` |
| `benchmark` | タブ切替アニメーション付き速度比較 | `tabs[].items[]` (`kind`: `fast`/`mid`/`slow`) |
| `pillars` | 4 カード構成の概要＋コマンド例 | `items[]` (`title`, `sub`, `code`, `lang`) |
| `install` | OS 別インストールコマンド（コピー付） | `tabs[]` (`label`, `cmd`) |
| `vsc-workbench` | VS Code 風 Explorer + LCS 差分 + 統合ターミナル（コマンド候補ドロップダウン付） | `workspaceName`, `initialFiles`, `commands[]` (`cmd`, `desc`, `step`, `output`, `mutate`, `openFile`) |
| `code-playground` | 行番号＆ハイライト付き編集可能エディタ＋コンソール | `filename`, `lang`, `presets[]`, `run(code)`（省略時は JS/TS をサンドボックス実行） |
| `code-compare` | 従来ツール vs 新ツールの左右コード差分比較 | `leftTitle`, `rightTitle`, `lang`, `tabs[]` |
| `api-tester` | ルートハイライト連動ライブ API テスター | `filename`, `codeBlocks[]`, `presets[]`, `handleRequest({ method, path })` |
| `flag-builder` | CLI フラグ組み合わせビルダー＋出力プレビュー | `selects[]`, `flags[]`, `build(state)` |
| `quiz` | 理解度クイズ（解説＋完了時紙吹雪） | `title`, `questions[]` (`q`, `options`, `ans`, `exp`) |
| `checklist` | 2 カラムの導入ステップ・注意点カード | `cards[]` (`title`, `items[]`) |
| `cheatsheet` | 検索・クリックコピー対応コマンド置換表 | `leftHeader`, `rightHeader`, `rows[]` |
| `callout` | 要点・ヒント・注意の枠（lead に詰めない補足・前提・落とし穴の置き場） | `variant`（`tldr` 要点 / `tip` ヒント（既定） / `warn` 注意）, `title`（省略時は種類の名前）, `html` |
| `diagram` | 横の流れの図（スマホ幅では縦）または入れ子の箱 | `steps[]`（`label`, `sub`）＋ `arrows[]`（矢印の上の言葉）, または `nested`（`label`, `sub`, `children[]` を再帰）, `caption` |

### 全ブロック共通のキー

- `heading` / `tag` … 見出し（h2）。サイドバーの今の章の下に目次として並ぶ。
- `guideSteps: string[]` … 見出しの下・デモの上に「触ってみよう 1. 2. 3.」を出す（HTML 可）。デモ系ブロックには付ける。

### `code-playground` の追加キー（どれも省略時は従来どおり）

- `readOnly: true` … 「プリセット比較モード（編集不可）」と表示し、エディタを読み取り専用にする。プリセット切替と実行はできる。ブラウザで動かない言語（Rust・Go など）のデモに使う。
- `hiddenPrefix` / `hiddenSuffix` … エディタに見せない前後のコード。`hiddenPrefix + 本文 + hiddenSuffix` を `run(code)`（`run` が無いときは既定の JS 実行）に渡す。シミュレータ本体を隠し、命令列と設定だけ見せるときに使う。
- `outputMode: "html"` … `run` の戻り値を HTML として出力欄に描く（`script` 要素と `on…` 属性は除く）。表のセルに `class="out-bad"`（赤）/ `out-warn`（黄）/ `out-good`（緑）で色を付けられる。既定は `"text"`。

```js
{ type: "callout", variant: "warn", title: "落とし穴", html: "<code>git add</code> し忘れた変更はコミットに入らない。" },
{ type: "diagram", heading: "3 つの場所", steps: [{ label: "作業ツリー", sub: "編集中のファイル" }, { label: "インデックス" }, { label: "リポジトリ" }], arrows: ["add", "commit"] },
{ type: "diagram", heading: ".layer() の順", nested: { label: "後に書いた層（外側）", children: [{ label: "先に書いた層", children: [{ label: "ハンドラ" }] }] } },
{ type: "code-playground", heading: "触る", guideSteps: ["プリセットを切り替える", "▶ 実行を押す"], filename: "sim.js",
  hiddenPrefix: "function simulate(prog) { /* 本体 */ }\n", hiddenSuffix: "\nreturn simulate(program);", outputMode: "html",
  run: (code) => new Function(code)(), presets: [{ id: "a", label: "例", code: "const program = [...];" }] }
```

## 書き方の決まり

- `leadHtml` は 2 文・120 字まで。補足・前提・落とし穴は `callout` へ。1 章の新しい用語は 3 つまで。
- 第 1 章の順: 一言で何か（lead）→ 図（`diagram`）か最小の例 → 柱（`pillars`）→ 他との比較表 → 導入（`install`）。
- 各章: 図 → 触る（`guideSteps` 付きのデモ）→ まとめ・落とし穴（`callout`）。
- ブラウザで動かせない言語のデモは `readOnly: true` にする。
- 章は URL の `#ch-1`, `#ch-2` … と同期する（戻る・進む・共有で同じ章が開く）。

## 対応シンタックスハイライト言語（`lang`）

- `ts` / `js` / `json` / `bash` / `sql` / `py` / `rust` / `toml` / `yaml`
- `php` / `rb` / `c` / `cpp` / `go` / `java` / `kt` / `cs` / `swift` / `ex` / `dart` / `html` / `css` / `zig` / `lua` / `hs` / `scala` / `dockerfile` / `ini`（キーワード・文字列・コメント・数値程度の簡易ハイライト）

## Nerd Font 風自動アイコン（`vsc-workbench` / タブ）

拡張子に応じて自動的にベクターアイコンが割り当てられます：
`.ts` / `.tsx` / `.js` / `.jsx` / `.py` / `.rs` / `.json` / `.lock` / `.toml` / `.yaml` / `.yml` / `.gitignore` / `.php` / `.rb` / `.c` / `.h` / `.cpp` / `.go` / `.java` / `.kt` / `.cs` / `.swift` / `.ex` / `.exs` / `.dart` / `.html` / `.css` / `.zig` / `.lua` / `.hs` / `.scala` / `Dockerfile` / フォルダ開閉（ファイル名からハイライト言語も自動で決まる）

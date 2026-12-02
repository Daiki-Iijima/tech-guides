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

## 対応シンタックスハイライト言語（`lang`）

- `ts` / `js` / `json` / `bash` / `sql` / `py` / `rust` / `toml` / `yaml`
- `php` / `rb` / `c` / `cpp` / `go` / `java` / `kt` / `cs` / `swift` / `ex` / `dart` / `html` / `css` / `zig` / `lua` / `hs` / `scala` / `dockerfile` / `ini`（キーワード・文字列・コメント・数値程度の簡易ハイライト）

## Nerd Font 風自動アイコン（`vsc-workbench` / タブ）

拡張子に応じて自動的にベクターアイコンが割り当てられます：
`.ts` / `.tsx` / `.js` / `.jsx` / `.py` / `.rs` / `.json` / `.lock` / `.toml` / `.yaml` / `.yml` / `.gitignore` / `.php` / `.rb` / `.c` / `.h` / `.cpp` / `.go` / `.java` / `.kt` / `.cs` / `.swift` / `.ex` / `.exs` / `.dart` / `.html` / `.css` / `.zig` / `.lua` / `.hs` / `.scala` / `Dockerfile` / フォルダ開閉（ファイル名からハイライト言語も自動で決まる）

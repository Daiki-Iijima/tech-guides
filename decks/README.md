# スライド解説＆自動動画パイプライン（定型ワークフロー）

「こういう技術や概念を分かりやすくスライド動画にしたい」というテーマから、**弱い / 軽量な LLM でも安定して高品質なスライド＋女性声 HD 動画（MP4）を作れる** 3 段階パイプラインです。

> 作成時の必須設計ルールは [SLIDE_DESIGN_RULES.md](_prompts/SLIDE_DESIGN_RULES.md) を参照してください（全 14 型の使い分け・初出用語のイメージ先出し・代替手段の明示・時間軸スケール厳守・ミニマル表紙・まとめ 4 バリエーション・誤読監査 0 件）。

## 全体フロー（LLM の仕事と定型エンジンの分離）

| ステップ | 担当 | 成果物 | やること |
| --- | --- | --- | --- |
| **1. ベース資料作成** | LLM（高品質モデル推奨） | `decks/<slug>.brief.md` | テーマの要点・対象読者・7〜10 枚のストーリー構成を整理（[プロンプト](_prompts/step1-brief.md)） |
| **2. Deck Spec JSON 化** | LLM | `decks/<slug>.deck.json` | 14 種類の定型レイアウト（`question` / `network` / `arch` / `stack` / `sequence` / `timeline` / `branch` / `funnel` / `flow` / `compare` / `memory` / `vs` / `anatomy` / `summary(pillars/checklist/oneline/grid)`）に短い文言と話し言葉 `talk` を埋めるだけ（[プロンプト](_prompts/step2-deck-json.md)） |
| **3. 監査・コンパイル・動画化** | **定型エンジン（Node.js）** | `guides/<slug>.html`（自動注入）＋ `assets/video/<slug>.mp4` | `audit-tts.mjs` 誤読監査 0 件 → スライド生成 → **AivisSpeech（`まお・おちつき` speaker `888753763`）**＋アクセント核補正＋`image2pipe` ゼロドリフト 24fps HD 動画レンダリング |

## 本番クオリティの標準手順（新規会話でそのまま依頼する時用）

1. `decks/_prompts/SLIDE_DESIGN_RULES.md` と `decks/_prompts/step2-deck-json.md` に従って `decks/<slug>.brief.md` と `decks/<slug>.deck.json` を作成
2. `node scripts/audit-tts.mjs decks/<slug>.deck.json` が **0 件** になるまで `scripts/ja-pronunciation.json` を補完
3. AivisSpeech（Docker `aivisspeech` コンテナ `http://127.0.0.1:10101`）を起動確認（停止中なら `docker start aivisspeech`）
4. `node scripts/make-slide-video.mjs decks/<slug>.deck.json --engine aivis --speaker 888753763 --rate +4%` を実行
5. `ffmpeg` で主要スライドのフレームを抽出して文字折れ・はみ出し・スケール整合を目視確認

## ローカル Web スタジオ（モデル比較・作業可視化・指摘反映）

```bash
node scripts/deck-studio.mjs
# -> http://127.0.0.1:4173 をブラウザで開く
```

- `omp models --json` と `~/.omp/agent/config.yml` のロール設定から**実際に呼べるモデル一覧**を自動取得し、プロバイダ絞込・検索・`--thinking` 指定でモデルごとの品質・トークン・コストを比較できます。
- 作業工程（Brief → Deck JSON → 読み監査 → 動画化）を SSE でリアルタイム可視化し、MP4 動画や対話スライドを見ながら時刻・スライド指定で指摘を送り、裏の `omp` でそのまま修正・再生成できます。

## ワンコマンド実行

### A. テーマ 1 行から弱いモデル（`omp` の `haiku` / `terra` 等）で自動生成する

```bash
# Step 1 (brief) -> Step 2 (deck.json + 検証＆自動リトライ) -> 音声監査 -> HD動画化
node scripts/omp-make-deck.mjs "JWTの仕組みと安全な使い方" --slug jwt-auth --model haiku --render --engine aivis
```

### B. 既存の `decks/<slug>.deck.json` を動画化する

```bash
# 検証 → スライドコンパイル → 対応ガイドへ自動注入 → HD 動画（MP4）生成
node scripts/make-slide-video.mjs decks/lang-csharp.deck.json --engine aivis
```

### よく使うオプション

```bash
# スライドの検証＆コンパイルだけ先に試す（LLM の出力チェック用・1 秒未満）
node scripts/compile-deck.mjs decks/<slug>.deck.json

# ガイド HTML がまだ無い新規テーマを動画だけ生成する
node scripts/make-slide-video.mjs decks/<slug>.deck.json --no-inject

# 声や話速を変える（デフォルト: 女性声 ja-JP-NanamiNeural / +4%）
node scripts/make-slide-video.mjs decks/<slug>.deck.json --voice ja-JP-NanamiNeural --rate +4%
node scripts/make-slide-video.mjs decks/<slug>.deck.json --voice ja-JP-KeitaNeural --rate +5%

# 誤読リスク（難読 IT 漢字・中黒・未変換英単語）を事前監査する（0.1 秒）
node scripts/audit-tts.mjs decks/lang-csharp.deck.json

# イントネーション（アクセント核）まで厳密制御したい場合：AivisSpeech / VOICEVOX 互換エンジンで生成
node scripts/make-slide-video.mjs decks/lang-csharp.deck.json --engine aivis
node scripts/make-slide-video.mjs decks/lang-csharp.deck.json --engine voicevox

# 効果音（スライド切替チャイム）やオープニングカードを省く
node scripts/make-slide-video.mjs decks/<slug>.deck.json --no-sfx --no-intro
```

## なぜ弱い LLM でも高品質が出せるのか

1. **責務を 2 ステップに分割**: 「内容整理（Brief）」と「構造化（JSON）」を分けることで、小型モデルでも脱線や抜け漏れが激減します。
2. **HTML / CSS / アニメーション計算を全廃**: バッククォート `` `code` `` と `**太字**` だけで書け、アイコン・色・ハイライト順（`beats`）はコンパイラが自動生成します。
3. **日本語発音エンジンを自動化**: `scripts/ja-pronunciation.mjs` が `C#`・`.NET`・`async/await`・`API` などの技術用語と読点・息継ぎを自動整形するため、LLM は普通の日本語で `talk` を書くだけで流暢な音声になります。
4. **決定的なバリデーション**: `compile-deck.mjs` が型エラーや文字数オーバーを 1 行メッセージで返すため、もし LLM が間違えても即座に自動リトライできます。

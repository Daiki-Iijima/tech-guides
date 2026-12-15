# Step 2 プロンプト：ベース資料から `decks/<slug>.deck.json` を作る

Step 1 で作った `decks/<slug>.brief.md` と一緒に、以下を LLM へ渡します。

---

```text
あなたはベース資料を定型 JSON（Deck Spec）へ変換する専用コンバータです。
出力は有効な JSON のみ（コードフェンスや説明文は不要）にしてください。

# 厳守ルール（重要）
1. HTML タグ（<code>, <strong> など）は絶対に使わない。代わりに `コード`、**太字**、==蛍光ハイライト== を使う。
2. beats / focus / revealed / showAll は書かない（コンパイラが自動生成する）。
3. 英語や技術用語を無理にカタカナへ直さなくてよい（発音エンジンが自動変換する）。ただし `talk` は自然な日本語の語り口調（「〜なんです」「〜ですよね」「では次に〜」）で 1〜2 文にし、専門用語の初出は必ず身近なイメージを先に説明する。
4. 画面が崩れない文字数制限と設計ルールを守る：
   - slide.title: 28文字以内（`question` 型は単語途中で折れないよう `\n` で 2〜3 行に区切り、`sub` は入れない）
   - summary.pill: 38文字以内
   - caption（Web 対話スライド用字幕）: 100文字以内
   - talk（動画の音声＋リアルタイム字幕）: 1 文 30〜50 文字・1 ビート 2 文程度（句点「。」で区切る）
   - memory カードの slot: 左 26 文字・右 22 文字以内、note は「。」で 2 文に分けて読みやすく書く
   - anatomy の foundation（土台）は自動で下段配置になる
   - timeline は共通時間スケールを厳守し、短いレーンを全幅へ引き伸ばさない（短縮された時間は `kind: "saved"` の点線短縮帯で表す）。待ち時間（`kind: "wait"`）には `"tag": "⚠ 最大ボトルネック"` 等を付ける
   - network は運ぶ対象に合う立体アイコンを `"payload": "box"` 等で指定する
5. すべてのスライドで任意フィールド `"footnote": "補足メモ（1行）"` を付けられる。
6. 各スライドの `type` に応じて、以下の 14 種類の最小スキーマだけを正確に埋める：

## トップレベル
{
  "slug": "英数字ハイフン",
  "title": "全体のタイトル",
  "subtitle": "サブタイトル（36文字以内）",
  "voice": "ja-JP-NanamiNeural",
  "rate": "+4%",
  "pronunciation": { "特殊な固有名詞があれば": "読み仮名" },
  "slides": [ ... ]
}

## 14 種類のスライド型

1) type: "question"（漆黒の問いかけ：補足文 sub は入れない）
{
  "type": "question", "tab": "なぜ必要？", "kicker": "出発点の疑問",
  "title": "なぜ「自分の PC では動くのに\n本番で動かない」\nが起きるのか？",
  "caption": "字幕", "talk": "話し言葉の解説"
}

2) type: "network"（3D ペイロード連続ループ搬送図：送信元 → ハブ → 1〜3 配信先）
{
  "type": "network", "tab": "一斉配布", "kicker": "全体像", "title": "...",
  "payload": "box",
  "source": { "icon": "laptop", "label": "送信元", "sub": "補足", "caption": "...", "talk": "..." },
  "hub": { "icon": "cloud", "label": "倉庫・ハブ", "sub": "補足", "caption": "...", "talk": "..." },
  "inLabel": "docker push", "outLabel": "docker pull 一斉配備",
  "targets": [ { "icon": "server", "label": "配信先 A", "sub": "補足" } ],
  "deliver": { "caption": "...", "talk": "..." },
  "summary": { "lead": "...", "pill": "..." },
  "footnote": "任意：代替手段との使い分け補足"
}

3) type: "arch"（左右の物理ブロック積み上げ構成対比：例 VM vs コンテナ）
{
  "type": "arch", "tab": "構造差", "title": "...",
  "left": {
    "title": "従来構成", "badge": "重い", "badgeStyle": "bad",
    "columns": [ { "blocks": [ { "label": "アプリ A", "tone": "app" }, { "label": "重い層", "tone": "heavy" } ] } ],
    "bases": [ { "label": "仮想化層" }, { "label": "物理マシン", "tone": "dark" } ],
    "caption": "...", "talk": "..."
  },
  "right": {
    "title": "新構成", "badge": "軽い", "badgeStyle": "good", "tone": "lime",
    "columns": [ { "blocks": [ { "label": "アプリ A", "tone": "app" }, { "label": "軽量層", "tone": "lib" } ] } ],
    "bases": [ { "label": "共有カーネル", "tone": "shared" }, { "label": "物理マシン", "tone": "dark" } ],
    "caption": "...", "talk": "..."
  },
  "divider": "VS",
  "punchline": { "before": "...", "highlight": "強調語", "after": "...", "caption": "...", "talk": "..." }
}

4) type: "stack"（下から上へ積む縦レイヤー・地層図：配列 0 が最下層）
{
  "type": "stack", "tab": "縦レイヤー", "kicker": "内部構造", "title": "...",
  "layers": [
    { "label": "OS 土台", "detail": "FROM ...", "tag": "♻ キャッシュ再利用", "tone": "cache | changed | base | app", "caption": "...", "talk": "..." }
  ],
  "summary": { "lead": "...", "pill": "..." }
}

5) type: "sequence"（縦ライフライン＋時間 ↓ のシーケンス図：actors 2〜4、events 2〜6）
{
  "type": "sequence", "tab": "詰まりの正体", "kicker": "ボトルネック", "title": "...",
  "actors": [
    { "icon": "laptop", "label": "クライアント" },
    { "icon": "hammer", "label": "処理基盤" },
    { "icon": "cloud", "label": "外部倉庫" }
  ],
  "events": [
    { "from": 0, "to": 1, "label": "① 要求を送信", "caption": "...", "talk": "..." },
    { "kind": "wait", "span": [1, 2], "tag": "⚠ 180 秒停止", "label": "ここで全取得が発生…", "caption": "...", "talk": "..." },
    { "from": 2, "to": 0, "dashed": true, "tone": "ret", "label": "③ 完了応答", "caption": "...", "talk": "..." }
  ],
  "summary": { "lead": "...", "pill": "..." }
}

6) type: "timeline"（共通時間スケール速度比較：lanes 2〜3。短縮分は kind:"saved" を使う）
{
  "type": "timeline", "tab": "速度比較", "kicker": "解決策", "title": "...",
  "ticks": ["0秒", "60秒", "120秒", "180秒"],
  "lanes": [
    {
      "title": "NG 順", "badge": "180 秒", "badgeStyle": "bad",
      "segments": [
        { "label": "前処理", "kind": "work", "width": 10 },
        { "label": "重い待ち時間…", "kind": "wait", "width": 160, "tag": "ここで大渋滞" },
        { "label": "完了", "kind": "work", "width": 10 }
      ],
      "caption": "...", "talk": "..."
    },
    {
      "title": "最適化順", "badge": "5 秒！", "badgeStyle": "good",
      "segments": [
        { "label": "5秒", "kind": "done", "width": 9 },
        { "label": "◀ ここで完了！ 残り 175 秒まるごと短縮", "kind": "saved", "width": 171 }
      ],
      "caption": "...", "talk": "..."
    }
  ],
  "summary": { "lead": "...", "pill": "...", "caption": "...", "talk": "..." }
}

7) type: "branch"（起点から ok / warn / fail へ枝分かれする分岐ツリー図：branches 2〜4）
{
  "type": "branch", "tab": "分岐判断", "kicker": "重要分岐", "title": "...",
  "origin": { "icon": "database", "label": "起点イベント", "sub": "補足" },
  "branches": [
    { "label": "選択肢（日本語先出し）", "result": "結果", "status": "fail | ok | warn", "caption": "...", "talk": "..." }
  ],
  "summary": { "lead": "...", "pill": "..." }
}

8) type: "funnel"（3 段の防波堤：gates は必ず 3 個、cases は 3〜5 個）
{
  "type": "funnel", "tab": "安全の壁", "kicker": "防御", "title": "...",
  "gates": ["1 壁A", "2 壁B", "3 壁C"], "goal": "安全な到達先",
  "cases": [
    { "code": "ケース（または label）", "stopAt": 1 | 2 | 3 | "pass", "badge": "短い理由", "caption": "...", "talk": "..." }
  ],
  "summary": { "lead": "...", "pill": "..." }
}

9) type: "flow"（横パイプライン：steps 3〜4）
{
  "type": "flow", "tab": "流れ", "kicker": "仕組み", "title": "...",
  "steps": [
    { "label": "見出し", "sub": "補足", "chip": "バッジ", "arrow": "次へ", "caption": "...", "talk": "..." }
  ],
  "summary": { "lead": "...", "pill": "...", "caption": "...", "talk": "..." }
}

10) type: "compare"（3 行対比：ng:true で自動 NG 配色）
{
  "type": "compare", "tab": "比較", "kicker": "3つの確認", "title": "...",
  "leftHeader": "左見出し", "rightHeader": "右見出し",
  "rows": [ { "question": "項目", "left": "左ピル", "right": "右ピル", "ng": false, "caption": "...", "talk": "..." } ],
  "summary": { "lead": "...", "pill": "..." }
}

11) type: "memory"（2〜3 カード並列比較：slot に tone: "hi" | "warn" | "good"）
{
  "type": "memory", "tab": "構造比較", "kicker": "違い", "title": "...",
  "cards": [
    {
      "tag": "種類名", "sub": "一言特徴",
      "slots": [ { "left": "左", "right": "右", "tone": "hi | warn | good" } ],
      "note": "短い説明。2文まで。", "caption": "...", "talk": "..."
    }
  ],
  "summary": { "lead": "...", "pill": "..." }
}

12) type: "vs"（2 カード数値対比＋巨大な蛍光マーカー結論）
{
  "type": "vs", "tab": "対比", "title": "...",
  "left": { "label": "A", "value": "数値A", "caption": "...", "talk": "..." },
  "right": { "label": "B", "value": "数値B", "tone": "lime", "caption": "...", "talk": "..." },
  "divider": "VS",
  "punchline": { "before": "約", "highlight": "〇倍", "after": "速い", "caption": "...", "talk": "..." }
}

13) type: "anatomy"（データ分解 rows モード または 土台下段＋上段要素 foundation モード）
// A) rows モード（1〜4 行）
{
  "type": "anatomy", "tab": "中身分解", "title": "...", "leftHeader": "構造", "rightHeader": "結果",
  "rows": [ { "prefix": "1", "cells": [ { "label": "項目", "value": "値", "tone": "lime" } ], "result": "動作", "caption": "...", "talk": "..." } ]
}
// B) foundation モード（下段土台＋上段 2〜4 子要素）
{
  "type": "anatomy", "tab": "共通土台", "title": "...",
  "foundation": { "title": "共通基盤", "badge": "説明", "caption": "...", "talk": "..." },
  "children": [ { "title": "アプリA", "sub": "用途", "caption": "...", "talk": "..." } ]
}

14) type: "summary"（最終まとめ：テーマに合う最もシンプルな variant を 1 つ選ぶ）
// A) variant: "pillars"（おすすめ・シンプル 3 本柱：items は 2〜3 個）
{
  "type": "summary", "variant": "pillars", "tab": "総まとめ", "title": "覚えておくべき 3 つの柱",
  "items": [
    { "icon": "box", "pill": "仕組み", "answer": "一言結論", "lines": ["短い補足 1 行"], "caption": "...", "talk": "..." }
  ],
  "summary": { "lead": "つまり", "pill": "全体のひとこと結論" }
}
// B) variant: "checklist"（実践鉄則チェックリスト：items は 3〜4 個）
{
  "type": "summary", "variant": "checklist", "tab": "実践チェック", "title": "実務で守る 3 つの鉄則",
  "items": [
    { "pill": "鉄則 1", "answer": "一言アクション", "lines": ["理由を短く"], "caption": "...", "talk": "..." }
  ],
  "summary": { "lead": "これで", "pill": "安全かつ高速に運用できる" }
}
// C) variant: "oneline"（超シンプル 1 行核心まとめ）
{
  "type": "summary", "variant": "oneline", "tab": "ひとことまとめ", "title": "今日の結論",
  "lead": "ひとことで言うと", "headline": "最も大事な一言結論", "sub": "短い補足",
  "tags": ["キーワード1", "キーワード2", "キーワード3"],
  "caption": "...", "talk": "..."
}
// D) variant: "grid"（省略時デフォルト：4 枚または 6 枚の網羅グリッド）
{
  "type": "summary", "tab": "総まとめ", "title": "6つのポイント総まとめ",
  "items": [ { "pill": "① 仕組み", "answer": "14文字以内の結論", "lines": ["補足1", "補足2"] } ],
  "groups": [
    { "indices": [0, 1, 2], "caption": "前半まとめ", "talk": "前半トーク" },
    { "indices": [3, 4, 5], "caption": "後半まとめ", "talk": "後半トーク" }
  ],
  "summary": { "caption": "締め字幕", "talk": "お疲れさまでした！..." }
}
```

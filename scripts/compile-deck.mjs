#!/usr/bin/env node
// 定型スライド生成エンジン（Deck Spec JSON -> 検証・読み上げ自動生成・slide-deck コンパイル・ガイド自動注入）
//
// 使い方:
//   node scripts/compile-deck.mjs decks/lang-csharp.deck.json
//   node scripts/compile-deck.mjs decks/lang-csharp.deck.json --inject guides/lang-csharp.html
//   node scripts/compile-deck.mjs decks/my-topic.deck.json --out /tmp/my-topic.compiled.json
//
// 弱い LLM でも安定して高品質なスライド動画を作れるよう、
// HTML タグ・CSS スタイル・アイコン選択・アニメーション状態遷移・日本語読み仮名変換をすべて定型処理化する。

import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { resolve, dirname, basename } from "node:path";
import { fileURLToPath } from "node:url";
import { normalizeForJapaneseTTS } from "./ja-pronunciation.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

// Markdown 風の最小記法 (`code` / **bold** / ==highlight==) を安全な HTML に変換
export function inlineMdToHtml(text) {
  const s = String(text ?? "");
  if (/<(?:code|strong|em|mark|br)\b/i.test(s)) return s;
  let out = escapeHtml(s);
  out = out.replace(/==([^=]+)==/g, '<mark class="sd-hl">$1</mark>');
  out = out.replace(/`([^`]+)`/g, "<code>$1</code>");
  out = out.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  out = out.replace(/\n/g, "<br>");
  return out;
}

// キーワードからアイコン名を自動推論（LLM がアイコン名一覧を暗記しなくてよい）
function inferIcon(text, fallback = "layers") {
  const t = String(text || "").toLowerCase();
  if (/コード|program|\.cs|\.ts|\.py|\.js|書く|記述|select|変換|ソース/.test(t)) return "fileCode";
  if (/コンパイル|コンパイラ|ビルド|build|roslyn|変換器/.test(t)) return "hammer";
  if (/cpu|clr|jit|vm|マシン|実行環境|カーネル|プロセス/.test(t)) return "cpu";
  if (/高速|実行|gc|async|await|完了|zap|速|並列|非同期/.test(t)) return "zap";
  if (/db|データ|users|配列|sql|テーブル|保存|キャッシュ|メモリ/.test(t)) return "database";
  if (/安全|検証|認証|トークン|型|チェック|守|防|oauth|oidc|tls|jwt/.test(t)) return "shield";
  if (/サーバ|api|web|クラウド|本番|ネット|http|リクエスト/.test(t)) return "server";
  if (/警告|注意|同期|待機|ブロック|停止|エラー|ミス/.test(t)) return "warn";
  if (/ok|通過|成功|完了|チェック/.test(t)) return "check";
  return fallback;
}

function buildSpeak(item, extraDict) {
  if (item.rawSpeak) return String(item.rawSpeak).trim();
  const base = item.speak || item.talk || item.caption || item.text || "";
  return normalizeForJapaneseTTS(base, extraDict);
}

const LAYOUT_ALIAS = {
  flow: "pipeline-flow",
  "pipeline-flow": "pipeline-flow",
  compare: "compare-rows",
  "compare-rows": "compare-rows",
  memory: "memory-split",
  "memory-split": "memory-split",
  funnel: "gate-funnel",
  "gate-funnel": "gate-funnel",
  timeline: "timeline-lanes",
  "timeline-lanes": "timeline-lanes",
  question: "chapter-question",
  "chapter-question": "chapter-question",
  vs: "vs-impact",
  "vs-impact": "vs-impact",
  anatomy: "packet-anatomy",
  "packet-anatomy": "packet-anatomy",
  summary: "summary-grid",
  "summary-grid": "summary-grid",
  stack: "layer-stack",
  "layer-stack": "layer-stack",
  arch: "arch-compare",
  "arch-compare": "arch-compare",
  network: "network-flow",
  "network-flow": "network-flow",
  branch: "decision-tree",
  "decision-tree": "decision-tree",
  sequence: "sequence-diagram",
  "sequence-diagram": "sequence-diagram"
};

/**
 * 簡潔な Deck Spec JSON を検証し、guide-engine.js の slide-deck ブロック形式へコンパイルする。
 */
export function compileDeckSpec(spec, { videoSrc } = {}) {
  const errors = [];
  const warnings = [];

  if (!spec || typeof spec !== "object") throw new Error("Deck Spec は JSON オブジェクトである必要があります");
  if (!spec.slug) errors.push("slug が必須です（例: \"lang-csharp\"）");
  if (!spec.title) errors.push("title が必須です");
  if (!Array.isArray(spec.slides) || spec.slides.length < 1) errors.push("slides は 1 枚以上必要です");

  const extraDict = spec.pronunciation || {};
  const compiledSlides = [];

  (spec.slides || []).forEach((sl, sIdx) => {
    const p = `slides[${sIdx}]`;
    const layout = LAYOUT_ALIAS[sl.type || sl.layout];
    if (!layout) {
      errors.push(`${p}: type は flow / compare / memory / funnel / timeline / sequence / question / vs / anatomy / stack / arch / network / branch / summary のいずれかを指定してください（現在: ${sl.type || sl.layout}）`);
      return;
    }
    if (!sl.title && layout !== "vs-impact") errors.push(`${p}: title が必須です`);
    if (sl.title && sl.title.length > 34) warnings.push(`${p}: title が長めです (${sl.title.length}文字 / 目安28文字以内)`);

    const baseSlide = {
      tabLabel: sl.tab || sl.tabLabel || `スライド${sIdx + 1}`,
      kicker: sl.kicker || (layout === "chapter-question" ? `疑問 ${sIdx + 1}` : `ポイント ${sIdx + 1}`),
      title: sl.title ? inlineMdToHtml(sl.title) : "",
      layout,
      ...(sl.footnote ? { footnote: inlineMdToHtml(sl.footnote) } : {})
    };

    const summary = sl.summary || sl.conclusion || null;
    if (summary && (summary.lead || summary.pill)) {
      baseSlide.conclusion = {
        lead: summary.lead || "まとめ",
        pill: summary.pill || ""
      };
      if (baseSlide.conclusion.pill.length > 44) {
        warnings.push(`${p}.summary.pill が長めです (${baseSlide.conclusion.pill.length}文字 / 目安38文字以内)`);
      }
    }

    const buildSubtitle = (item, fallbackHtml) => {
      const raw = item?.subtitle ?? item?.talk;
      return raw ? inlineMdToHtml(raw) : fallbackHtml;
    };

    const beats = [];
    const pushItemBeat = (idx, item) => {
      const cap = item.caption ?? item.text;
      if (!cap && !item.talk && !item.speak) return false;
      const html = inlineMdToHtml(cap || item.talk || item.speak);
      if (html.replace(/<[^>]+>/g, "").length > 130) {
        warnings.push(`${p} item[${idx}]: caption が長めです（字幕は110文字以内が読みやすいです）`);
      }
      beats.push({
        focus: idx,
        revealed: idx,
        text: html,
        subtitle: buildSubtitle(item, html),
        speak: buildSpeak(item, extraDict)
      });
      return true;
    };

    if (layout === "pipeline-flow") {
      const steps = sl.steps || [];
      if (steps.length < 2 || steps.length > 5) errors.push(`${p}.steps は 2〜5 個にしてください（現在: ${steps.length}）`);
      baseSlide.steps = steps.map((st, i) => ({
        icon: st.icon || inferIcon(`${st.label} ${st.sub || ""}`, i === 0 ? "fileCode" : i === steps.length - 1 ? "zap" : "layers"),
        label: st.label || `ステップ${i + 1}`,
        sub: st.sub || "",
        chip: st.chip || ""
      }));
      baseSlide.arrows = Array.isArray(sl.arrows) && sl.arrows.length
        ? sl.arrows
        : steps.slice(0, -1).map(st => st.arrow || "次へ");

      if (Array.isArray(sl.beats) && sl.beats.length) {
        sl.beats.forEach(bt => beats.push({ ...bt, text: inlineMdToHtml(bt.text || bt.caption), speak: buildSpeak(bt, extraDict) }));
      } else {
        steps.forEach((st, i) => pushItemBeat(i, st));
      }
    } else if (layout === "compare-rows") {
      const rows = sl.rows || [];
      if (rows.length < 2 || rows.length > 4) errors.push(`${p}.rows は 2〜4 行にしてください（現在: ${rows.length}）`);
      baseSlide.leftHeader = sl.leftHeader || "仕組み";
      baseSlide.rightHeader = sl.rightHeader || "メリット";
      baseSlide.leftIcon = sl.leftIcon || inferIcon(baseSlide.leftHeader, "shield");
      baseSlide.rightIcon = sl.rightIcon || inferIcon(baseSlide.rightHeader, "server");
      baseSlide.rows = rows.map((r, i) => {
        const isNg = Boolean(r.ng || r.bad);
        return {
          question: r.question || `確認 ${i + 1}`,
          left: inlineMdToHtml(r.left || ""),
          ...(r.leftStyle || r.highlight || isNg || i === 0 ? { leftStyle: r.leftStyle || r.highlight || "pink" } : {}),
          ...(isNg ? { bad: true, mark: r.mark || "✕" } : r.mark ? { mark: r.mark } : {}),
          right: inlineMdToHtml(r.right || ""),
          rightStyle: r.rightStyle || (isNg ? "yellow" : "slate")
        };
      });
      if (Array.isArray(sl.beats) && sl.beats.length) {
        sl.beats.forEach(bt => beats.push({ ...bt, text: inlineMdToHtml(bt.text || bt.caption), speak: buildSpeak(bt, extraDict) }));
      } else {
        rows.forEach((r, i) => pushItemBeat(i, r));
      }
    } else if (layout === "memory-split") {
      const cards = sl.cards || [];
      if (cards.length < 2 || cards.length > 3) errors.push(`${p}.cards は 2〜3 枚にしてください（現在: ${cards.length}）`);
      const defaultTagStyles = ["", "pink", "mint"];
      baseSlide.cards = cards.map((c, i) => ({
        tag: c.tag || `パターン ${i + 1}`,
        tagStyle: c.tagStyle ?? c.style ?? defaultTagStyles[i % defaultTagStyles.length],
        sub: c.sub || "",
        slots: (c.slots || []).map(slot => {
          const left = slot.left || "";
          const right = slot.right || "";
          if (left.length > 26 || right.length > 22) {
            warnings.push(`${p}.cards[${i}]: slot の片側が長めです ("${left}" / "${right}") — 左26文字・右22文字以内が見やすいです`);
          }
          return {
            left,
            right,
            ...(slot.style || slot.tone ? { style: slot.style || slot.tone } : {})
          };
        }),
        note: c.note || ""
      }));
      if (Array.isArray(sl.beats) && sl.beats.length) {
        sl.beats.forEach(bt => beats.push({ ...bt, text: inlineMdToHtml(bt.text || bt.caption), speak: buildSpeak(bt, extraDict) }));
      } else {
        cards.forEach((c, i) => pushItemBeat(i, c));
      }
    } else if (layout === "gate-funnel") {
      const gates = sl.gates || [];
      const cases = sl.cases || [];
      if (gates.length !== 3) errors.push(`${p}.gates はちょうど 3 個にしてください（現在: ${gates.length}）`);
      if (cases.length < 2 || cases.length > 6) errors.push(`${p}.cases は 2〜6 個にしてください（現在: ${cases.length}）`);
      baseSlide.gates = gates;
      baseSlide.goalIcon = sl.goalIcon || inferIcon(sl.goalLabel || sl.goal || "server", "server");
      baseSlide.goalLabel = sl.goalLabel || sl.goal || "実行";
      baseSlide.cases = cases.map(c => ({
        label: c.code ? `<code>${escapeHtml(c.code)}</code>` : inlineMdToHtml(c.label || ""),
        stopAt: c.stopAt,
        badge: c.badge || (c.stopAt === "pass" ? "✓ すべて通過！" : "✕ 停止")
      }));
      if (Array.isArray(sl.beats) && sl.beats.length) {
        sl.beats.forEach(bt => beats.push({ ...bt, text: inlineMdToHtml(bt.text || bt.caption), speak: buildSpeak(bt, extraDict) }));
      } else {
        cases.forEach((c, i) => pushItemBeat(i, c));
      }
    } else if (layout === "timeline-lanes") {
      const lanes = sl.lanes || [];
      if (lanes.length < 2 || lanes.length > 3) errors.push(`${p}.lanes は 2〜3 本にしてください（現在: ${lanes.length}）`);
      if (Array.isArray(sl.ticks) && sl.ticks.length) baseSlide.ticks = sl.ticks;
      baseSlide.lanes = lanes.map((ln, i) => {
        const badgeStyle = ln.badgeStyle || (i === 0 ? "bad" : "good");
        return {
          title: ln.title || `レーン ${i + 1}`,
          icon: ln.icon || (badgeStyle === "bad" ? "warn" : "zap"),
          badge: ln.badge || "",
          badgeStyle,
          segments: (ln.segments || []).map(seg => ({
            label: seg.label || "",
            kind: seg.kind || seg.tone || "work",
            flex: seg.flex ?? seg.width ?? 1,
            ...(seg.tag ? { tag: seg.tag } : {})
          }))
        };
      });
      if (Array.isArray(sl.beats) && sl.beats.length) {
        sl.beats.forEach(bt => beats.push({ ...bt, text: inlineMdToHtml(bt.text || bt.caption), speak: buildSpeak(bt, extraDict) }));
      } else {
        lanes.forEach((ln, i) => pushItemBeat(i, ln));
      }
    } else if (layout === "chapter-question") {
      if (sl.sub) baseSlide.sub = inlineMdToHtml(sl.sub);
      if (Array.isArray(sl.beats) && sl.beats.length) {
        sl.beats.forEach(bt => beats.push({ ...bt, text: inlineMdToHtml(bt.text || bt.caption), speak: buildSpeak(bt, extraDict) }));
      } else {
        const html = inlineMdToHtml(sl.caption || sl.sub || sl.title);
        beats.push({
          showAll: true,
          text: html,
          subtitle: buildSubtitle(sl, html),
          speak: buildSpeak({ speak: sl.speak, talk: sl.talk, caption: sl.caption || sl.title }, extraDict)
        });
      }
    } else if (layout === "vs-impact") {
      if (!sl.left || !sl.right) errors.push(`${p}: vs 型は left と right の両方が必要です`);
      const normSide = (sd, defTone) => ({
        label: sd?.label ? inlineMdToHtml(sd.label) : "",
        value: sd?.value ? inlineMdToHtml(sd.value) : "",
        ...(sd?.sub ? { sub: inlineMdToHtml(sd.sub) } : {}),
        ...(Array.isArray(sd?.tags) ? { tags: sd.tags.map(t => typeof t === "string" ? { text: t } : t) } : {}),
        ...(sd?.tone || defTone ? { tone: sd?.tone || defTone } : {})
      });
      baseSlide.left = normSide(sl.left, "");
      baseSlide.right = normSide(sl.right, "");
      if (sl.divider !== undefined) baseSlide.divider = sl.divider;
      if (sl.punchline) {
        baseSlide.punchline = {
          before: sl.punchline.before ? inlineMdToHtml(sl.punchline.before) : "",
          highlight: inlineMdToHtml(sl.punchline.highlight || ""),
          after: sl.punchline.after ? inlineMdToHtml(sl.punchline.after) : ""
        };
      }
      if (Array.isArray(sl.beats) && sl.beats.length) {
        sl.beats.forEach(bt => beats.push({ ...bt, text: inlineMdToHtml(bt.text || bt.caption), speak: buildSpeak(bt, extraDict) }));
      } else {
        if (sl.left) pushItemBeat(0, sl.left);
        if (sl.right) pushItemBeat(1, sl.right);
        if (sl.punchline && (sl.punchline.caption || sl.punchline.talk || sl.punchline.speak)) {
          const html = inlineMdToHtml(sl.punchline.caption || sl.punchline.talk);
          beats.push({
            showAll: true,
            showConclusion: true,
            text: html,
            subtitle: buildSubtitle(sl.punchline, html),
            speak: buildSpeak(sl.punchline, extraDict)
          });
        }
      }
    } else if (layout === "packet-anatomy") {
      if (sl.foundation) {
        baseSlide.foundation = {
          title: inlineMdToHtml(sl.foundation.title || ""),
          badge: sl.foundation.badge ? inlineMdToHtml(sl.foundation.badge) : ""
        };
        const children = sl.children || [];
        if (children.length < 2 || children.length > 4) errors.push(`${p}.children は 2〜4 個にしてください（現在: ${children.length}）`);
        baseSlide.children = children.map(ch => ({
          title: inlineMdToHtml(ch.title || ""),
          sub: ch.sub ? inlineMdToHtml(ch.sub) : ""
        }));
        if (Array.isArray(sl.beats) && sl.beats.length) {
          sl.beats.forEach(bt => beats.push({ ...bt, text: inlineMdToHtml(bt.text || bt.caption), speak: buildSpeak(bt, extraDict) }));
        } else {
          pushItemBeat(0, sl.foundation);
          children.forEach((ch, i) => pushItemBeat(i + 1, ch));
        }
      } else {
        const rows = sl.rows || [];
        if (rows.length < 1 || rows.length > 4) errors.push(`${p}.rows は 1〜4 行にしてください（現在: ${rows.length}）`);
        if (sl.leftHeader) baseSlide.leftHeader = sl.leftHeader;
        if (sl.rightHeader) baseSlide.rightHeader = sl.rightHeader;
        baseSlide.rows = rows.map(r => ({
          ...(r.prefix ? { prefix: r.prefix } : {}),
          cells: (r.cells || []).map(c => ({
            ...(c.label ? { label: inlineMdToHtml(c.label) } : {}),
            value: inlineMdToHtml(c.value || ""),
            ...(c.sub ? { sub: inlineMdToHtml(c.sub) } : {}),
            ...(c.tone ? { tone: c.tone } : {}),
            ...(c.flex || c.width ? { flex: c.flex ?? c.width } : {})
          })),
          ...(r.result ? { result: inlineMdToHtml(r.result) } : {})
        }));
        if (Array.isArray(sl.beats) && sl.beats.length) {
          sl.beats.forEach(bt => beats.push({ ...bt, text: inlineMdToHtml(bt.text || bt.caption), speak: buildSpeak(bt, extraDict) }));
        } else {
          rows.forEach((r, i) => pushItemBeat(i, r));
        }
      }
    } else if (layout === "summary-grid") {
      const variant = sl.variant || "grid";
      if (variant !== "grid") baseSlide.variant = variant;
      const items = sl.items || [];
      if (variant === "oneline") {
        if (sl.lead) baseSlide.lead = inlineMdToHtml(sl.lead);
        baseSlide.headline = inlineMdToHtml(sl.headline || items[0]?.answer || "");
        if (sl.sub) baseSlide.sub = inlineMdToHtml(sl.sub);
        if (Array.isArray(sl.tags)) baseSlide.tags = sl.tags.map(t => inlineMdToHtml(t));
        if (!baseSlide.headline) errors.push(`${p}: summary(oneline) は headline が必須です`);
      } else {
        const minItems = variant === "pillars" ? 2 : 3;
        const maxItems = variant === "pillars" ? 3 : variant === "checklist" ? 4 : 6;
        if (items.length < minItems || items.length > maxItems) {
          errors.push(`${p}.items (${variant}) は ${minItems}〜${maxItems} 個にしてください（現在: ${items.length}）`);
        }
        baseSlide.items = items.map((it, i) => {
          const ans = it.answer || "";
          if (variant === "grid" && ans.length > 18) warnings.push(`${p}.items[${i}].answer が長めです (${ans.length}文字 / 1行に収まる14文字前後が目安)`);
          return {
            ...(it.icon ? { icon: it.icon } : {}),
            pill: it.pill || (variant === "checklist" ? "" : `ポイント ${i + 1}`),
            answer: inlineMdToHtml(ans),
            lines: (it.lines || []).map(l => inlineMdToHtml(l))
          };
        });
      }
      if (Array.isArray(sl.beats) && sl.beats.length) {
        sl.beats.forEach(bt => beats.push({ ...bt, text: inlineMdToHtml(bt.text || bt.caption), speak: buildSpeak(bt, extraDict) }));
      } else if (variant === "oneline") {
        const html = inlineMdToHtml(sl.caption || sl.talk || sl.headline);
        beats.push({
          showAll: true,
          text: html,
          subtitle: buildSubtitle(sl, html),
          speak: buildSpeak({ speak: sl.speak, talk: sl.talk, caption: sl.caption || sl.headline }, extraDict)
        });
      } else {
        const itemHasTalk = items.some(it => it.caption || it.talk || it.speak);
        if (itemHasTalk) {
          items.forEach((it, i) => pushItemBeat(i, it));
        } else if (Array.isArray(sl.groups) && sl.groups.length) {
          // 弱い LLM が 2枚ずつまとめて解説したいとき用の group サポート
          let seen = -1;
          sl.groups.forEach(gr => {
            const idxs = gr.indices || [];
            seen = Math.max(seen, ...idxs);
            const html = inlineMdToHtml(gr.caption || gr.talk);
            beats.push({
              focus: idxs,
              revealed: seen,
              text: html,
              subtitle: buildSubtitle(gr, html),
              speak: buildSpeak(gr, extraDict)
            });
          });
        }
      }
    } else if (layout === "layer-stack") {
      const layers = sl.layers || [];
      if (layers.length < 2 || layers.length > 5) errors.push(`${p}.layers は 2〜5 層にしてください（現在: ${layers.length}）`);
      baseSlide.layers = layers.map(ly => ({
        label: inlineMdToHtml(ly.label || ""),
        ...(ly.detail ? { detail: inlineMdToHtml(ly.detail) } : {}),
        ...(ly.tag ? { tag: ly.tag } : {}),
        tone: ly.tone || "base"
      }));
      if (Array.isArray(sl.beats) && sl.beats.length) {
        sl.beats.forEach(bt => beats.push({ ...bt, text: inlineMdToHtml(bt.text || bt.caption), speak: buildSpeak(bt, extraDict) }));
      } else {
        layers.forEach((ly, i) => pushItemBeat(i, ly));
      }
    } else if (layout === "arch-compare") {
      if (!sl.left || !sl.right) errors.push(`${p}: arch 型は left と right の両方が必要です`);
      const normArch = (sd) => ({
        title: sd.title || "",
        ...(sd.badge ? { badge: sd.badge } : {}),
        ...(sd.badgeStyle ? { badgeStyle: sd.badgeStyle } : {}),
        ...(sd.tone ? { tone: sd.tone } : {}),
        columns: (sd.columns || []).map(col => ({
          blocks: (col.blocks || []).map(blk => ({ label: inlineMdToHtml(blk.label || ""), tone: blk.tone || "app" }))
        })),
        bases: (sd.bases || []).map(bs => ({ label: inlineMdToHtml(bs.label || ""), tone: bs.tone || "" }))
      });
      baseSlide.left = normArch(sl.left);
      baseSlide.right = normArch(sl.right);
      if (sl.divider) baseSlide.divider = sl.divider;
      if (sl.punchline) {
        baseSlide.punchline = {
          before: sl.punchline.before ? inlineMdToHtml(sl.punchline.before) : "",
          highlight: inlineMdToHtml(sl.punchline.highlight || ""),
          after: sl.punchline.after ? inlineMdToHtml(sl.punchline.after) : ""
        };
      }
      if (Array.isArray(sl.beats) && sl.beats.length) {
        sl.beats.forEach(bt => beats.push({ ...bt, text: inlineMdToHtml(bt.text || bt.caption), speak: buildSpeak(bt, extraDict) }));
      } else {
        pushItemBeat(0, sl.left);
        pushItemBeat(1, sl.right);
        if (sl.punchline && (sl.punchline.caption || sl.punchline.talk || sl.punchline.speak)) {
          const html = inlineMdToHtml(sl.punchline.caption || sl.punchline.talk);
          beats.push({
            showAll: true,
            showConclusion: true,
            text: html,
            subtitle: buildSubtitle(sl.punchline, html),
            speak: buildSpeak(sl.punchline, extraDict)
          });
        }
      }
    } else if (layout === "network-flow") {
      baseSlide.source = {
        icon: sl.source?.icon || "laptop",
        label: inlineMdToHtml(sl.source?.label || "送信元"),
        ...(sl.source?.sub ? { sub: inlineMdToHtml(sl.source.sub) } : {})
      };
      baseSlide.hub = {
        icon: sl.hub?.icon || "cloud",
        label: inlineMdToHtml(sl.hub?.label || "中継ハブ"),
        ...(sl.hub?.sub ? { sub: inlineMdToHtml(sl.hub.sub) } : {})
      };
      baseSlide.targets = (sl.targets || []).map(tg => ({
        icon: tg.icon || "server",
        label: inlineMdToHtml(tg.label || "配信先"),
        ...(tg.sub ? { sub: inlineMdToHtml(tg.sub) } : {})
      }));
      if (sl.inLabel) baseSlide.inLabel = sl.inLabel;
      if (sl.outLabel) baseSlide.outLabel = sl.outLabel;
      if (sl.payload) baseSlide.payload = sl.payload;
      if (Array.isArray(sl.beats) && sl.beats.length) {
        sl.beats.forEach(bt => beats.push({ ...bt, text: inlineMdToHtml(bt.text || bt.caption), speak: buildSpeak(bt, extraDict) }));
      } else {
        if (sl.source) pushItemBeat(0, sl.source);
        if (sl.hub) pushItemBeat(1, sl.hub);
        if (sl.deliver) pushItemBeat(2, sl.deliver);
      }
    } else if (layout === "decision-tree") {
      baseSlide.origin = {
        icon: sl.origin?.icon || "box",
        label: inlineMdToHtml(sl.origin?.label || "起点"),
        ...(sl.origin?.sub ? { sub: inlineMdToHtml(sl.origin.sub) } : {})
      };
      const branches = sl.branches || [];
      if (branches.length < 2 || branches.length > 4) errors.push(`${p}.branches は 2〜4 個にしてください（現在: ${branches.length}）`);
      baseSlide.branches = branches.map(br => ({
        label: inlineMdToHtml(br.label || ""),
        result: inlineMdToHtml(br.result || ""),
        status: br.status || "ok"
      }));
      if (Array.isArray(sl.beats) && sl.beats.length) {
        sl.beats.forEach(bt => beats.push({ ...bt, text: inlineMdToHtml(bt.text || bt.caption), speak: buildSpeak(bt, extraDict) }));
      } else {
        branches.forEach((br, i) => pushItemBeat(i, br));
      }
    } else if (layout === "sequence-diagram") {
      const actors = sl.actors || [];
      const events = sl.events || [];
      if (actors.length < 2 || actors.length > 4) errors.push(`${p}.actors は 2〜4 個にしてください（現在: ${actors.length}）`);
      if (events.length < 2 || events.length > 6) errors.push(`${p}.events は 2〜6 個にしてください（現在: ${events.length}）`);
      baseSlide.actors = actors.map(ac => ({
        icon: ac.icon || inferIcon(ac.label, "server"),
        label: inlineMdToHtml(ac.label || "")
      }));
      baseSlide.events = events.map(ev => ({
        ...(ev.kind ? { kind: ev.kind } : {}),
        ...(ev.from !== undefined ? { from: ev.from } : {}),
        ...(ev.to !== undefined ? { to: ev.to } : {}),
        ...(ev.on !== undefined ? { on: ev.on } : {}),
        ...(Array.isArray(ev.span) ? { span: ev.span } : {}),
        label: inlineMdToHtml(ev.label || ""),
        ...(ev.tag ? { tag: ev.tag } : {}),
        ...(ev.dashed ? { dashed: true } : {}),
        ...(ev.tone ? { tone: ev.tone } : {})
      }));
      if (Array.isArray(sl.beats) && sl.beats.length) {
        sl.beats.forEach(bt => beats.push({ ...bt, text: inlineMdToHtml(bt.text || bt.caption), speak: buildSpeak(bt, extraDict) }));
      } else {
        events.forEach((ev, i) => pushItemBeat(i, ev));
      }
    }

    // まとめビートの自動生成（最後の要素がまだフォーカスされていない場合は必ずハイライトする）
    const totalVisualItems =
      layout === "pipeline-flow" ? (baseSlide.steps?.length || 0) :
      layout === "compare-rows" ? (baseSlide.rows?.length || 0) :
      layout === "memory-split" ? (baseSlide.cards?.length || 0) :
      layout === "gate-funnel" ? (baseSlide.cases?.length || 0) :
      layout === "timeline-lanes" ? (baseSlide.lanes?.length || 0) :
      layout === "packet-anatomy" ? (baseSlide.foundation ? 1 + (baseSlide.children?.length || 0) : (baseSlide.rows?.length || 0)) :
      layout === "vs-impact" || layout === "arch-compare" ? 2 :
      layout === "layer-stack" ? (baseSlide.layers?.length || 0) :
      layout === "network-flow" ? 3 :
      layout === "decision-tree" ? (baseSlide.branches?.length || 0) :
      layout === "sequence-diagram" ? (baseSlide.events?.length || 0) :
      layout === "summary-grid" ? (baseSlide.items?.length || 0) : 0;

    if (!Array.isArray(sl.beats) || !sl.beats.length) {
      if (summary && (summary.caption || summary.talk || summary.speak || summary.text)) {
        const html = inlineMdToHtml(summary.caption || summary.text || summary.talk || summary.speak);
        const lastIdx = totalVisualItems - 1;
        // 最後の要素に個別ビートが無い（例: 4ステップのうち3つまで個別で4つ目をsummaryで解説）場合は
        // showAll にせず最後の要素を明確にフォーカス強調しつつ結論ピルも表示する
        const lastItemUnfocused = totalVisualItems > 0 && beats.length === totalVisualItems - 1 && layout !== "summary-grid";
        if (lastItemUnfocused) {
          beats.push({
            focus: lastIdx,
            revealed: lastIdx,
            ...(baseSlide.conclusion ? { showConclusion: true } : {}),
            text: html,
            subtitle: buildSubtitle(summary, html),
            speak: buildSpeak(summary, extraDict)
          });
        } else {
          beats.push({
            showAll: true,
            showConclusion: Boolean(baseSlide.conclusion),
            text: html,
            subtitle: buildSubtitle(summary, html),
            speak: buildSpeak(summary, extraDict)
          });
        }
      } else if (beats.length) {
        // 全要素が個別解説されており別枠の総括ビートが無い場合は、最後の要素のフォーカス強調を消さず維持し結論ピルだけ重ねる
        const last = beats[beats.length - 1];
        if (baseSlide.conclusion) last.showConclusion = true;
      }
    }

    if (!beats.length) errors.push(`${p}: 解説文（caption / talk / summary）が 1 つもありません`);
    baseSlide.beats = beats;
    compiledSlides.push(baseSlide);
  });

  if (errors.length) {
    const err = new Error("Deck Spec 検証エラー:\n- " + errors.join("\n- "));
    err.validationErrors = errors;
    throw err;
  }

  const block = {
    type: "slide-deck",
    title: spec.title,
    videoSrc: videoSrc ?? spec.videoSrc ?? `../assets/video/${spec.slug}.mp4`,
    guideSteps: spec.guideSteps || [
      "「解説動画（音声付き）」でナレーション付きアニメーション動画を再生する",
      "「対話スライド」に切り替えると、クリックや「読み上げ ON」で自分のペースで 1 ステップずつ確認できる"
    ],
    slides: compiledSlides
  };

  return { block, warnings, meta: { slug: spec.slug, title: spec.title, subtitle: spec.subtitle || "", voice: spec.voice || "ja-JP-NanamiNeural", rate: spec.rate || "+4%" } };
}

// 文字列リテラル・コメントを考慮して `{ ... }` の対応閉じ括弧位置を返す
function findMatchingBrace(src, openIdx) {
  let depth = 0;
  let inStr = null;
  let esc = false;
  let inLineComment = false;
  let inBlockComment = false;

  for (let i = openIdx; i < src.length; i++) {
    const ch = src[i];
    const next = src[i + 1];
    if (inLineComment) {
      if (ch === "\n") inLineComment = false;
      continue;
    }
    if (inBlockComment) {
      if (ch === "*" && next === "/") { inBlockComment = false; i++; }
      continue;
    }
    if (inStr) {
      if (esc) { esc = false; continue; }
      if (ch === "\\") { esc = true; continue; }
      if (ch === inStr) inStr = null;
      continue;
    }
    if (ch === "/" && next === "/") { inLineComment = true; i++; continue; }
    if (ch === "/" && next === "*") { inBlockComment = true; i++; continue; }
    if (ch === '"' || ch === "'" || ch === "`") { inStr = ch; continue; }
    if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

// ガイド HTML 内の slide-deck ブロックを安全に置換（無ければ第1章 blocks 先頭へ挿入）
export function injectDeckIntoGuideHtml(guidePath, block) {
  const html = readFileSync(guidePath, "utf8");
  const indent = "            ";
  const formatted = JSON.stringify(block, null, 2)
    .split("\n")
    .map((line, i) => (i === 0 ? line : indent + line))
    .join("\n");

  const existingRe = /\{\s*\n?\s*(?:"type"|type)\s*:\s*["']slide-deck["']/;
  const m = existingRe.exec(html);
  if (m) {
    const startIdx = m.index;
    const endIdx = findMatchingBrace(html, startIdx);
    if (endIdx < 0) throw new Error(`既存 slide-deck ブロックの終端が見つかりません: ${guidePath}`);
    const updated = html.slice(0, startIdx) + formatted + html.slice(endIdx + 1);
    writeFileSync(guidePath, updated);
    return "replaced";
  }

  // 既存の slide-deck が無い場合は最初の blocks: [ の直後に挿入
  const blocksRe = /\bblocks\s*:\s*\[/;
  const bm = blocksRe.exec(html);
  if (!bm) throw new Error(`GUIDE_CONFIG の blocks 配列が見つかりません: ${guidePath}`);
  const insertAt = bm.index + bm[0].length;
  const updated = html.slice(0, insertAt) + "\n" + indent + formatted + "," + html.slice(insertAt);
  writeFileSync(guidePath, updated);
  return "inserted";
}

// CLI エントリポイント
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const specArg = args.find(a => !a.startsWith("--"));
  if (!specArg) {
    console.error("使い方: node scripts/compile-deck.mjs decks/<slug>.deck.json [--inject guides/<slug>.html] [--out compiled.json]");
    process.exit(1);
  }
  const opt = name => { const i = args.indexOf(name); return i >= 0 && args[i + 1] ? args[i + 1] : null; };
  const specPath = resolve(ROOT, specArg);
  const spec = JSON.parse(readFileSync(specPath, "utf8"));
  const { block, warnings, meta } = compileDeckSpec(spec);

  for (const w of warnings) console.warn(`⚠ ${w}`);
  const beatCount = block.slides.reduce((a, s) => a + s.beats.length, 0);
  console.log(`Compiled ${meta.slug}: ${block.slides.length} slides, ${beatCount} beats`);

  const outArg = opt("--out");
  if (outArg) {
    const outPath = resolve(ROOT, outArg);
    writeFileSync(outPath, JSON.stringify(block, null, 2) + "\n");
    console.log(`Wrote compiled block -> ${outPath}`);
  }

  const injectArg = opt("--inject");
  if (injectArg) {
    const guidePath = resolve(ROOT, injectArg);
    if (!existsSync(guidePath)) throw new Error(`注入先ガイドが見つかりません: ${guidePath}`);
    const mode = injectDeckIntoGuideHtml(guidePath, block);
    console.log(`Injected (${mode}) slide-deck -> ${guidePath}`);
  }
}

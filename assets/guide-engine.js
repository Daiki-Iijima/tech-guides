// =========================================================================
// ★ GUIDE_ENGINE — ここから下は共通エンジン（通常は編集不要）
// =========================================================================
(() => {
  const cfg = GUIDE_CONFIG;
  const meta = cfg.meta;
  const totalChapters = cfg.chapters.length;

  // Apply theme & brand metadata
  if (meta.accent) document.documentElement.style.setProperty("--accent", meta.accent);
  if (meta.accentWarm) document.documentElement.style.setProperty("--accent-warm", meta.accentWarm);
  document.title = meta.title;
  document.getElementById("brandTitle").textContent = meta.title;
  document.getElementById("brandBadge").textContent = meta.badge || "";
  document.getElementById("brandLogo").innerHTML = meta.logoSvg || "";
  document.getElementById("sidebarFooter").textContent = meta.sidebarNote || "";
  document.querySelector(".topbar")?.insertAdjacentHTML("afterbegin", `<a class="back-link" href="../index.html">← 一覧へ</a>`);

  // Utilities
  // Also escapes quotes: the result is used inside attribute values (data-step-cmd, data-copy-text, …).
  function esc(s) {
    return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }

  // Single-pass syntax highlighter (ts/js, json, bash, sql, py, rust, yaml/toml)
  const TOKENIZERS = {
    ts: /\/\/[^\n]*|\/\*[\s\S]*?\*\/|`[^`\\]*(?:\\.[^`\\]*)*`|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\b(?:import|export|from|const|let|var|function|return|async|await|if|else|for|while|of|in|new|interface|type|as|try|catch|throw|default|class|extends|typeof|void)\b|\b(?:true|false|null|undefined)\b|\b(?:Bun|Deno|Response|Request|Database|console|JSON|Object|Array|Promise|Error|Math|Date|string|number|boolean|any|unknown|never|Record)\b|\b\d[\d_]*(?:\.\d+)?\b|\b[A-Za-z_$][\w$]*(?=\s*\()|\b[A-Za-z_$][\w$]*(?=\s*:)|=>|\?\?|\.\.\.|===|!==|==|!=|<=|>=|&&|\|\|/g,
    json: /\/\/[^\n]*|"(?:\\.|[^"\\])*"(?=\s*:)|"(?:\\.|[^"\\])*"|\b(?:true|false|null)\b|-?\b\d+(?:\.\d+)?\b/g,
    bash: /#[^\n]*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|(?:^|\s)(--?[A-Za-z0-9][\w=.-]*)|\b(?:bunx|bun|npm|npx|pnpm|yarn|node|deno|uv|pip|python|cargo|rustc|docker|brew|curl|git|cat|ls|echo|mytool)\b|\||&&|>/g,
    sql: /--[^\n]*|'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|\b(?:SELECT|FROM|WHERE|INSERT|INTO|VALUES|UPDATE|SET|DELETE|CREATE|TABLE|IF|NOT|EXISTS|PRIMARY|KEY|INTEGER|TEXT|INT|AND|OR|ORDER|BY|LIMIT)\b|\$[A-Za-z_]\w*|\b\d+\b/gi,
    py: /#[^\n]*|"""[\s\S]*?"""|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\b(?:import|from|as|def|class|return|async|await|if|elif|else|for|in|while|with|try|except|raise|pass|lambda|yield)\b|\b(?:True|False|None)\b|\b\d[\d_]*(?:\.\d+)?\b|\b[A-Za-z_]\w*(?=\s*\()/g,
    rust: /\/\/[^\n]*|"(?:\\.|[^"\\])*"|\b(?:fn|let|mut|pub|use|mod|struct|enum|impl|trait|for|in|if|else|match|return|async|await|where|const|type)\b|\b(?:true|false|Some|None|Ok|Err|Result|Option|Vec|String)\b|\b\d[\d_]*(?:\.\d+)?\b|\b[A-Za-z_]\w*!?(?=\s*\()/g,
    toml: /#[^\n]*|^\[[^\]]+\]|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\b(?:true|false)\b|\b\d+(?:\.\d+)?\b|[A-Za-z0-9_-]+(?=\s*=)/gm
  };
  TOKENIZERS.js = TOKENIZERS.ts;
  TOKENIZERS.yaml = TOKENIZERS.toml;

  const TS_KW = new Set(["import","export","from","const","let","var","function","return","async","await","if","else","for","while","of","in","new","interface","type","as","try","catch","throw","default","class","extends","typeof","void"]);
  const TS_LIT = new Set(["true","false","null","undefined"]);
  const TS_TYPE = new Set(["Bun","Deno","Response","Request","Database","console","JSON","Object","Array","Promise","Error","Math","Date","string","number","boolean","any","unknown","never","Record"]);
  const PY_KW = new Set(["import","from","as","def","class","return","async","await","if","elif","else","for","in","while","with","try","except","raise","pass","lambda","yield"]);
  const RS_KW = new Set(["fn","let","mut","pub","use","mod","struct","enum","impl","trait","for","in","if","else","match","return","async","await","where","const","type"]);

  // Generic tokenizer for the remaining languages: groups = (comment)(string)(extra)(prop)(number)(identifier)
  const C_COM = String.raw`\/\/[^\n]*|\/\*[\s\S]*?\*\/`;
  const DQ = String.raw`"(?:\\.|[^"\\\n])*"`, SQ = String.raw`'(?:\\.|[^'\\\n])*'`, TQ = String.raw`"""[\s\S]*?"""`;
  const NUM = String.raw`\b0[xXbB][\da-fA-F_]+\b|\b\d[\d_]*(?:\.\d+)?(?:[eE][+-]?\d+)?[a-zA-Z]*\b`;
  const ID = String.raw`[A-Za-z_]\w*`;
  const GENERIC = {};
  function defLang(names, d) {
    const re = new RegExp(`(${d.com || "(?!)"})|(${d.str || `${DQ}|${SQ}`})|(${d.x || "(?!)"})|(${d.p || "(?!)"})|(${d.num || NUM})|(${d.id || ID})`, d.flags || "gm");
    const def = { re, kw: new Set(d.kw.split(" ")), lit: new Set((d.lit || "").split(" ")), xCls: d.xCls || "tok-kw", types: d.types !== false };
    for (const n of names.split(" ")) GENERIC[n] = def;
  }
  const C_KW = "auto break case char const continue default do double else enum extern float for goto if inline int long register restrict return short signed sizeof static struct switch typedef union unsigned void volatile while bool";
  defLang("c", { com: C_COM, x: String.raw`#\s*[a-z]+`, kw: C_KW, lit: "NULL true false" });
  defLang("cpp", { com: C_COM, x: String.raw`#\s*[a-z]+`, kw: C_KW + " class namespace template typename public private protected virtual override final new delete this using operator try catch throw noexcept constexpr consteval constinit decltype mutable explicit friend co_await co_return co_yield concept requires static_cast dynamic_cast reinterpret_cast const_cast std", lit: "nullptr true false NULL" });
  defLang("go", { com: C_COM, str: "`[^`]*`|" + DQ + "|" + SQ, kw: "break case chan const continue default defer else fallthrough for func go goto if import interface map package range return select struct switch type var", lit: "true false nil iota" });
  defLang("java", { com: C_COM, str: TQ + "|" + DQ + "|" + SQ, x: "@" + ID, kw: "abstract assert boolean break byte case catch char class const continue default do double else enum extends final finally float for if implements import instanceof int interface long native new package private protected public record return short static super switch synchronized this throw throws try var void volatile while yield sealed permits", lit: "true false null" });
  defLang("kt", { com: C_COM, str: TQ + "|" + DQ + "|" + SQ, x: "@" + ID, kw: "as break class continue do else for fun if in interface is object package return super this throw try typealias val var when while by constructor data enum import init inner internal lateinit open override private protected public sealed suspend companion abstract", lit: "true false null" });
  defLang("cs", { com: C_COM, str: String.raw`@"(?:""|[^"])*"|` + TQ + "|" + DQ + "|" + SQ, x: String.raw`#\s*[a-z]+`, kw: "abstract as async await base bool break byte case catch char class const continue decimal default delegate do double else enum event explicit extern finally fixed float for foreach get set init if implicit in int interface internal is lock long namespace new object operator out override params private protected public readonly record ref return sealed short static string struct switch this throw try typeof uint ulong using var virtual void volatile while yield", lit: "true false null" });
  defLang("swift", { com: C_COM, str: TQ + "|" + DQ, x: String.raw`@[A-Za-z_]\w*|#[A-Za-z]\w*`, kw: "actor associatedtype async await break case catch class continue default defer do else enum extension fallthrough for func guard if import in init inout internal is let mutating nonisolated open operator override private protected public repeat rethrows return self Self some any static struct subscript super switch throw throws try typealias var where while", lit: "true false nil" });
  defLang("dart", { com: C_COM, str: TQ + "|'''[\\s\\S]*?'''|" + DQ + "|" + SQ, x: "@" + ID, kw: "abstract as assert async await base break case catch class const continue covariant default deferred do dynamic else enum export extends extension external factory final finally for get if implements import in interface is late library mixin new on operator part required rethrow return sealed set show static super switch sync this throw try typedef var void when while with yield", lit: "true false null" });
  defLang("scala", { com: C_COM, str: TQ + "|" + DQ + "|" + SQ, x: "@" + ID, kw: "abstract case catch class def do else enum export extends final finally for given if implicit import lazy match new object override package private protected return sealed super then this throw trait try type using val var while with yield", lit: "true false null" });
  defLang("zig", { com: String.raw`\/\/[^\n]*`, str: String.raw`\\\\[^\n]*|` + DQ + "|" + SQ, x: "@" + ID, xCls: "tok-fn", kw: "addrspace align allowzero and anyframe anytype asm break callconv catch comptime const continue defer else enum errdefer error export extern fn for if inline noalias noinline nosuspend opaque or orelse packed pub resume return struct suspend switch test threadlocal try union unreachable usingnamespace var volatile while", lit: "true false null undefined" });
  defLang("php", { com: String.raw`\/\/[^\n]*|#(?!\[)[^\n]*|\/\*[\s\S]*?\*\/`, x: String.raw`<\?php|\?>`, p: String.raw`\$[A-Za-z_]\w*`, kw: "abstract and array as break callable case catch class clone const continue declare default do echo else elseif empty enum extends final finally fn for foreach function global goto if implements include include_once instanceof insteadof interface isset list match namespace new or print private protected public readonly require require_once return static switch throw trait try unset use var while yield", lit: "true false null TRUE FALSE NULL" });
  defLang("rb", { com: String.raw`#[^\n]*|^=begin[\s\S]*?^=end`, p: String.raw`(?<!:):[A-Za-z_]\w*[?!]?|@@?[A-Za-z_]\w*|\$[A-Za-z_]\w*`, id: String.raw`[A-Za-z_]\w*[?!]?`, kw: "alias and begin break case class def defined? do else elsif end ensure for if in module next not or redo rescue retry return self super then undef unless until when while yield require require_relative attr_accessor attr_reader puts", lit: "true false nil" });
  defLang("ex", { com: String.raw`#[^\n]*`, str: TQ + "|" + DQ + "|" + SQ, p: String.raw`(?<!:):[A-Za-z_]\w*[?!]?|@[A-Za-z_]\w*`, id: String.raw`[A-Za-z_]\w*[?!]?`, kw: "after alias and case catch cond def defp defmodule defmacro defstruct defimpl defprotocol do else end fn for if import in not or quote raise receive require rescue try unless unquote use when with", lit: "true false nil" });
  defLang("lua", { com: String.raw`--\[\[[\s\S]*?\]\]|--[^\n]*`, str: String.raw`\[\[[\s\S]*?\]\]|` + DQ + "|" + SQ, kw: "and break do else elseif end for function goto if in local not or repeat return then until while", lit: "true false nil" });
  defLang("hs", { com: String.raw`\{-[\s\S]*?-\}|--[^\n]*`, str: DQ + String.raw`|'(?:\\.|[^'\\\n])'`, id: String.raw`[A-Za-z_][\w']*`, kw: "case class data default deriving do else forall if import in infix infixl infixr instance let module newtype of qualified then type where", lit: "True False" });
  defLang("html", { com: "<!--[\\s\\S]*?-->", str: String.raw`"[^"]*"|'[^']*'`, x: String.raw`<\/?[A-Za-z][\w-]*|\/?>|<!DOCTYPE[^>]*>`, p: String.raw`[\w:@.-]+(?==)`, num: "(?!)", id: "(?!)", kw: "", types: false });
  defLang("css", { com: String.raw`\/\*[\s\S]*?\*\/`, x: String.raw`@[\w-]+|!important`, p: String.raw`--[\w-]+|[\w-]+(?=\s*:[^:{]*[;}])`, num: String.raw`#[\da-fA-F]{3,8}\b|-?\b\d+(?:\.\d+)?(?:px|rem|em|%|vh|vw|s|ms|fr|deg)?`, id: String.raw`[A-Za-z_][\w-]*`, kw: "", lit: "none auto inherit initial unset", types: false });
  defLang("dockerfile", { com: String.raw`#[^\n]*`, p: String.raw`--[\w-]+|\$\{?\w+\}?`, kw: "FROM AS RUN CMD ENTRYPOINT COPY ADD ENV ARG WORKDIR EXPOSE VOLUME USER LABEL HEALTHCHECK SHELL ONBUILD STOPSIGNAL", types: false });
  defLang("ini", { com: String.raw`^\s*[;#][^\n]*`, x: String.raw`^\s*\[[^\]\n]+\]`, xCls: "tok-type", p: String.raw`^\s*[\w.-]+(?=\s*=)`, kw: "", lit: "true false yes no on off", types: false });

  function highlightGeneric(code, g) {
    const re = g.re;
    re.lastIndex = 0;
    let out = "", last = 0, m;
    while ((m = re.exec(code)) !== null) {
      if (!m[0]) { re.lastIndex++; continue; }
      const tok = m[0];
      const cls = m[1] ? "tok-com" : m[2] ? "tok-str" : m[3] ? g.xCls : m[4] ? "tok-prop" : m[5] ? "tok-num"
        : g.kw.has(tok) ? "tok-kw" : g.lit.has(tok) ? "tok-num"
        : /^\s*\(/.test(code.slice(m.index + tok.length)) ? "tok-fn"
        : g.types && /^[A-Z]/.test(tok) ? "tok-type" : "";
      out += esc(code.slice(last, m.index)) + (cls ? `<span class="${cls}">${esc(tok)}</span>` : esc(tok));
      last = m.index + tok.length;
    }
    return out + esc(code.slice(last));
  }

  function highlightCode(src, lang = "ts") {
    const code = String(src ?? "");
    if (GENERIC[lang]) return highlightGeneric(code, GENERIC[lang]);
    const re = TOKENIZERS[lang];
    if (!re) return esc(code);
    re.lastIndex = 0;
    let out = "", last = 0, m;
    while ((m = re.exec(code)) !== null) {
      if (m.index > last) out += esc(code.slice(last, m.index));
      const tok = m[0];
      if (lang === "ts" || lang === "js") {
        let cls = "";
        if (tok.startsWith("//") || tok.startsWith("/*")) cls = "tok-com";
        else if (tok[0] === '"' || tok[0] === "'" || tok[0] === "`") cls = "tok-str";
        else if (TS_KW.has(tok)) cls = "tok-kw";
        else if (TS_LIT.has(tok) || /^\d/.test(tok)) cls = "tok-num";
        else if (TS_TYPE.has(tok)) cls = "tok-type";
        else if (tok === "=>" || tok === "??" || tok === "..." || /^[=!<>|&]/.test(tok)) cls = "tok-op";
        else cls = /^\s*\(/.test(code.slice(m.index + tok.length)) ? "tok-fn" : "tok-prop";
        out += `<span class="${cls}">${esc(tok)}</span>`;
      } else if (lang === "json") {
        let cls = tok.startsWith("//") ? "tok-com"
          : tok[0] === '"' ? (/^\s*:/.test(code.slice(m.index + tok.length)) ? "tok-prop" : "tok-str")
          : (tok === "true" || tok === "false" || tok === "null") ? "tok-kw" : "tok-num";
        out += `<span class="${cls}">${esc(tok)}</span>`;
      } else if (lang === "bash") {
        if (m[1]) out += esc(tok.slice(0, tok.length - m[1].length)) + `<span class="tok-prop">${esc(m[1])}</span>`;
        else if (tok.startsWith("#")) out += `<span class="tok-com">${esc(tok)}</span>`;
        else if (tok[0] === '"' || tok[0] === "'") out += `<span class="tok-str">${esc(tok)}</span>`;
        else if (tok === "|" || tok === "&&" || tok === ">") out += `<span class="tok-op">${esc(tok)}</span>`;
        else out += `<span class="tok-fn">${esc(tok)}</span>`;
      } else if (lang === "sql") {
        let cls = tok.startsWith("--") ? "tok-com" : (tok[0] === "'" || tok[0] === '"') ? "tok-str" : tok.startsWith("$") ? "tok-prop" : /^\d/.test(tok) ? "tok-num" : "tok-kw";
        out += `<span class="${cls}">${esc(tok)}</span>`;
      } else if (lang === "py") {
        let cls = tok.startsWith("#") ? "tok-com" : (tok[0] === '"' || tok[0] === "'") ? "tok-str" : PY_KW.has(tok) ? "tok-kw" : (/^(True|False|None|\d)/.test(tok)) ? "tok-num" : "tok-fn";
        out += `<span class="${cls}">${esc(tok)}</span>`;
      } else if (lang === "rust") {
        let cls = tok.startsWith("//") ? "tok-com" : tok[0] === '"' ? "tok-str" : RS_KW.has(tok) ? "tok-kw" : (/^(true|false|\d)/.test(tok)) ? "tok-num" : (/^[A-Z]/.test(tok)) ? "tok-type" : "tok-fn";
        out += `<span class="${cls}">${esc(tok)}</span>`;
      } else if (lang === "toml" || lang === "yaml") {
        let cls = tok.startsWith("#") ? "tok-com" : tok.startsWith("[") ? "tok-type" : (tok[0] === '"' || tok[0] === "'") ? "tok-str" : (/^(true|false|\d)/.test(tok)) ? "tok-num" : "tok-prop";
        out += `<span class="${cls}">${esc(tok)}</span>`;
      }
      last = m.index + tok.length;
    }
    if (last < code.length) out += esc(code.slice(last));
    return out;
  }

  // Nerd Font-style inline SVGs
  const NF_SVG = {
    folderOpen: `<svg viewBox="0 0 16 16" fill="none"><path d="M1.5 3.5A1.5 1.5 0 0 1 3 2h3.1l1.3 1.5H13a1.5 1.5 0 0 1 1.5 1.5v.8H3.4a1.2 1.2 0 0 0-1.15.86L1.5 9.2V3.5z" fill="#e5c07b" opacity="0.72"/><path d="M2.65 6.8h11.7a.9.9 0 0 1 .87 1.13l-1.22 4.65A1.3 1.3 0 0 1 12.74 13.5H2.4a1 1 0 0 1-.97-1.25l1.22-4.65a1 1 0 0 1 0-.8z" fill="#e5c07b"/></svg>`,
    folder: `<svg viewBox="0 0 16 16" fill="none"><path d="M1.5 3.5A1.5 1.5 0 0 1 3 2h3.1l1.3 1.5H13A1.5 1.5 0 0 1 14.5 5v7A1.5 1.5 0 0 1 13 13.5H3A1.5 1.5 0 0 1 1.5 12V3.5z" fill="#d4b468"/></svg>`,
    pkg: `<svg viewBox="0 0 16 16" fill="none"><path d="M8 1.6 13.8 4.8v6.4L8 14.4 2.2 11.2V4.8L8 1.6z" stroke="#7dd3fc" stroke-width="1.35" stroke-linejoin="round" fill="rgba(125,211,252,0.14)"/><path d="M2.4 5 8 8.1 13.6 5M8 8.1v6.1" stroke="#7dd3fc" stroke-width="1.25"/></svg>`,
    ts: `<svg viewBox="0 0 16 16" fill="none"><rect x="1.5" y="1.5" width="13" height="13" rx="2" fill="#3178c6"/><path d="M4.2 7.2h4.2v1.1H6.85v4.3H5.75V8.3H4.2V7.2zm5.15 4.8c.38.28.9.45 1.48.45.82 0 1.28-.37 1.28-.93 0-.52-.33-.8-1.15-1.08-1.06-.35-1.72-.83-1.72-1.78 0-1.02.86-1.72 2.12-1.72.68 0 1.2.15 1.56.34l-.3 1.03c-.26-.13-.7-.3-1.28-.3-.65 0-1.03.32-1.03.78 0 .48.36.73 1.22 1.04 1.08.38 1.66.89 1.66 1.83 0 1.05-.83 1.85-2.31 1.85-.72 0-1.41-.19-1.8-.45l.27-1.06z" fill="#fff"/></svg>`,
    js: `<svg viewBox="0 0 16 16" fill="none"><rect x="1.5" y="1.5" width="13" height="13" rx="2" fill="#f7df1e"/><path d="M6.8 11.1c0 1.1-.6 1.6-1.6 1.6-.6 0-1.1-.2-1.4-.6l.7-.8c.2.3.4.4.7.4.3 0 .5-.2.5-.7V6.8h1.1v4.3zm1.6.5c.3.5.9.8 1.7.8 1.1 0 1.9-.6 1.9-1.6 0-.9-.5-1.3-1.5-1.7l-.5-.2c-.4-.2-.6-.3-.6-.6 0-.3.2-.5.6-.5.4 0 .7.2.9.5l.8-.6c-.4-.6-1-.9-1.7-.9-1 0-1.7.6-1.7 1.5 0 .9.5 1.3 1.4 1.7l.5.2c.5.2.7.3.7.7 0 .3-.3.5-.8.5-.5 0-.9-.2-1.1-.6l-.6.8z" fill="#151923"/></svg>`,
    py: `<svg viewBox="0 0 16 16" fill="none"><path d="M8 1.8c-2.5 0-2.4 1.1-2.4 1.1v1.2h2.5v.4H4.6S2.5 4.2 2.5 7.2c0 3 1.8 2.9 1.8 2.9h1.1V8.6s-.1-1.8 1.8-1.8h3s1.7 0 1.7-1.7V3.4s.3-1.6-3.9-1.6zM6.7 3a.55.55 0 1 1 0 1.1.55.55 0 0 1 0-1.1z" fill="#60a5fa"/><path d="M8 14.2c2.5 0 2.4-1.1 2.4-1.1v-1.2H7.9v-.4h3.5s2.1.3 2.1-2.7c0-3-1.8-2.9-1.8-2.9h-1.1v1.5s.1 1.8-1.8 1.8h-3s-1.7 0-1.7 1.7v1.7s-.3 1.6 3.9 1.6zM9.3 13a.55.55 0 1 1 0-1.1.55.55 0 0 1 0 1.1z" fill="#facc15"/></svg>`,
    rust: `<svg viewBox="0 0 16 16" fill="none"><circle cx="8" cy="8" r="5.5" stroke="#fb923c" stroke-width="1.6"/><circle cx="8" cy="8" r="2" fill="#fb923c"/></svg>`,
    json: `<svg viewBox="0 0 16 16" fill="none"><path d="M5.7 2.8c-1.1 0-1.6.55-1.6 1.6v2c0 .75-.35 1.2-1.1 1.35v.5c.75.15 1.1.6 1.1 1.35v2c0 1.05.5 1.6 1.6 1.6h.5v-1.2h-.3c-.45 0-.65-.25-.65-.75V9.5c0-.8-.35-1.3-.95-1.5.6-.2.95-.7.95-1.5V4.75c0-.5.2-.75.65-.75h.3V2.8h-.5zm4.6 0h-.5V4h.3c.45 0 .65.25.65.75V6.5c0 .8.35 1.3.95 1.5-.6.2-.95.7-.95 1.5v1.75c0 .5-.2.75-.65.75h-.3v1.2h.5c1.1 0 1.6-.55 1.6-1.6v-2c0-.75.35-1.2 1.1-1.35v-.5c-.75-.15-1.1-.6-1.1-1.35v-2c0-1.05-.5-1.6-1.6-1.6z" fill="#facc15"/></svg>`,
    lock: `<svg viewBox="0 0 16 16" fill="none"><rect x="3" y="7" width="10" height="7" rx="1.6" fill="#f472b6"/><path d="M5.2 7V5.2a2.8 2.8 0 0 1 5.6 0V7" stroke="#f472b6" stroke-width="1.6" stroke-linecap="round"/><circle cx="8" cy="10.4" r="1.1" fill="#0d1017"/></svg>`,
    git: `<svg viewBox="0 0 16 16" fill="none"><path d="M14.3 7.2 8.8 1.7a1.1 1.1 0 0 0-1.6 0L5.9 3l1.6 1.6a1.3 1.3 0 0 1 1.65 1.65L10.7 7.8a1.3 1.3 0 1 1-.8.8L8.4 7.1v3.7a1.3 1.3 0 1 1-1.1 0V6.9a1.3 1.3 0 0 1-.7-1.7L5 3.6 1.7 7.2a1.1 1.1 0 0 0 0 1.6l5.5 5.5a1.1 1.1 0 0 0 1.6 0l5.5-5.5a1.1 1.1 0 0 0 0-1.6z" fill="#f97316"/></svg>`,
    toml: `<svg viewBox="0 0 16 16" fill="none"><path d="M3 3h10v2H9v8H7V5H3V3z" fill="#94a3b8"/></svg>`,
    file: `<svg viewBox="0 0 16 16" fill="none"><path d="M3.5 2A1.2 1.2 0 0 1 4.7 1h4.6L13 4.7v9.1a1.2 1.2 0 0 1-1.2 1.2H4.7a1.2 1.2 0 0 1-1.2-1.2V2z" fill="#86efac"/><path d="M9.2 1v3.7H13" fill="#15803d"/><path d="M5.5 7.5h5M5.5 9.8h5M5.5 12h3.2" stroke="#0d1017" stroke-width="1.2" stroke-linecap="round"/></svg>`
  };
  // Language badges for the generic languages: [bg, label, fg]
  const BADGES = {
    php: ["#777bb4", "php"], rb: ["#cc342d", "rb"], c: ["#5c6bc0", "C"], h: ["#7e57c2", "H"], cpp: ["#00599c", "C++"],
    go: ["#00add8", "Go"], java: ["#e76f00", "J"], kt: ["#7f52ff", "K"], cs: ["#68217a", "C#"], swift: ["#f05138", "S"],
    ex: ["#6e4a7e", "ex"], dart: ["#0175c2", "D"], html: ["#e34f26", "<>"], css: ["#1572b6", "#"], zig: ["#f7a41d", "Z", "#151923"],
    lua: ["#000080", "Lua"], hs: ["#5e5086", "λ"], scala: ["#dc322f", "S"], docker: ["#2496ed", "🐳"]
  };
  for (const [k, [bg, label, fg = "#fff"]] of Object.entries(BADGES)) {
    NF_SVG[k] = `<svg viewBox="0 0 16 16" fill="none"><rect x="1.5" y="1.5" width="13" height="13" rx="2" fill="${bg}"/><text x="8" y="11" text-anchor="middle" font-family="Menlo,monospace" font-weight="700" font-size="${label.length > 2 ? 5.2 : label.length > 1 ? 6.5 : 8.5}" fill="${fg}">${label.replace("<", "&lt;").replace(">", "&gt;")}</text></svg>`;
  }
  const EXT_META = {
    php: ["php", "php", "PHP"], rb: ["rb", "rb", "Ruby"], c: ["c", "c", "C"], h: ["h", "c", "C Header"], cpp: ["cpp", "cpp", "C++"],
    go: ["go", "go", "Go"], java: ["java", "java", "Java"], kt: ["kt", "kt", "Kotlin"], cs: ["cs", "cs", "C#"], swift: ["swift", "swift", "Swift"],
    ex: ["ex", "ex", "Elixir"], exs: ["ex", "ex", "Elixir"], dart: ["dart", "dart", "Dart"], html: ["html", "html", "HTML"], css: ["css", "css", "CSS"],
    zig: ["zig", "zig", "Zig"], lua: ["lua", "lua", "Lua"], hs: ["hs", "hs", "Haskell"], scala: ["scala", "scala", "Scala"]
  };
  const nfIcon = (k) => `<span class="nf-icon" aria-hidden="true">${NF_SVG[k] || NF_SVG.file}</span>`;

  // UI icons (Lucide, ISC): block kinds, chapter kinds, callouts. Inline so they follow the theme colour.
  const UI_ICONS = {
    table: '<path d="M3 9h18"/><path d="M9 3v18"/><rect x="3" y="3" width="18" height="18" rx="2"/>',
    bench: '<path d="m12 14 4-4"/><path d="M3.34 19a10 10 0 1 1 17.32 0"/>',
    grid: '<rect width="7" height="7" x="3" y="3" rx="1"/><rect width="7" height="7" x="14" y="3" rx="1"/><rect width="7" height="7" x="14" y="14" rx="1"/><rect width="7" height="7" x="3" y="14" rx="1"/>',
    install: '<path d="M12 15V3"/><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/>',
    term: '<path d="m7 11 2-2-2-2"/><path d="M11 13h4"/><rect width="18" height="18" x="3" y="3" rx="2" ry="2"/>',
    code: '<path d="m18 16 4-4-4-4"/><path d="m6 8-4 4 4 4"/><path d="m14.5 4-5 16"/>',
    compare: '<circle cx="18" cy="18" r="3"/><circle cx="6" cy="6" r="3"/><path d="M13 6h3a2 2 0 0 1 2 2v7"/><path d="M11 18H8a2 2 0 0 1-2-2V9"/>',
    api: '<path d="M14.536 21.686a.5.5 0 0 0 .937-.024l6.5-19a.496.496 0 0 0-.635-.635l-19 6.5a.5.5 0 0 0-.024.937l7.93 3.18a2 2 0 0 1 1.112 1.11z"/><path d="m21.854 2.147-10.94 10.939"/>',
    flags: '<path d="M10 5H3"/><path d="M12 19H3"/><path d="M14 3v4"/><path d="M16 17v4"/><path d="M21 12h-9"/><path d="M21 19h-5"/><path d="M21 5h-7"/><path d="M8 10v4"/><path d="M8 12H3"/>',
    quiz: '<circle cx="12" cy="12" r="10"/><path d="M9 9.5a3 2.5 0 016 0c0 2-2 2-3 3.5"/><path d="M12 17h.01"/>',
    check: '<path d="M13 5h8"/><path d="M13 12h8"/><path d="M13 19h8"/><path d="m3 17 2 2 4-4"/><path d="m3 7 2 2 4-4"/>',
    sheet: '<path d="M12 5v16"/><path d="M16 13h2"/><path d="M16 9h2"/><path d="M20.001 19A2 2 0 0022 17V5a2 2 0 00-1.999-2L16 3.002A5 5 0 0012 5a5 5 0 00-4-2H4a2 2 0 00-2 2v12a2 2 0 001.999 2H8a5 5 0 014 2 5 5 0 014-2z"/><path d="M6 13h2"/><path d="M6 9h2"/>',
    diagram: '<rect width="8" height="8" x="3" y="3" rx="2"/><path d="M7 11v4a2 2 0 0 0 2 2h4"/><rect width="8" height="8" x="13" y="13" rx="2"/>',
    hint: '<path d="M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5"/><path d="M9 18h6"/><path d="M10 22h4"/>',
    warn: '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
    ok: '<circle cx="12" cy="12" r="10"/><path d="m16 9-5.5 5.5L8 12"/>',
    book: '<path d="M12 5v16"/><path d="M20.001 19A2 2 0 0022 17V5a2 2 0 00-1.999-2L16 3.002A5 5 0 0012 5a5 5 0 00-4-2H4a2 2 0 00-2 2v12a2 2 0 001.999 2H8a5 5 0 014 2 5 5 0 014-2z"/>'
  };
  const uiIcon = (k, cls = "ui-ico") => `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${UI_ICONS[k]}</svg>`;
  // block type -> [icon, label]; a chapter takes the kind of its most hands-on block (CHAPTER_KIND order)
  const BLOCK_KIND = {
    "comparison-table": ["table", "比較表"], benchmark: ["bench", "ベンチマーク"], pillars: ["grid", "概要"], install: ["install", "インストール"],
    "vsc-workbench": ["term", "ターミナル"], "code-playground": ["code", "プレイグラウンド"], "code-compare": ["compare", "コード比較"],
    "api-tester": ["api", "API テスター"], "flag-builder": ["flags", "オプション組み立て"], quiz: ["quiz", "クイズ"],
    checklist: ["check", "チェックリスト"], cheatsheet: ["sheet", "早見表"], diagram: ["diagram", "図解"]
  };
  const CHAPTER_KIND = ["quiz", "vsc-workbench", "api-tester", "code-playground", "flag-builder", "benchmark", "code-compare", "cheatsheet", "diagram", "pillars", "comparison-table", "install", "checklist"];
  const chapterKind = (ch) => BLOCK_KIND[CHAPTER_KIND.find(t => (ch.blocks || []).some(b => b.type === t))] || ["book", "解説"];
  const WARN_TITLE = /注意|落とし穴|ハマ|危険|気をつけ|罠|やってはいけない|避け|アンチパターン|NG/;
  const HINT_TITLE = /コツ|ヒント|ポイント|ベストプラクティス|おすすめ|Tips/i;
  // Classification from scripts/guide-meta.mjs, embedded per guide by the build (absent when a file is opened directly)
  const guideMeta = (() => { try { return JSON.parse(document.getElementById("guide-meta")?.textContent || "null"); } catch { return null; } })();
  const iconTile = (icon, color, cls = "icon-tile") => `<span class="${cls}" style="--k:${color}" aria-hidden="true"><img src="../assets/icons/${esc(icon)}.svg" alt="" /></span>`;

  function getFileMeta(path) {
    const name = path.split("/").pop();
    if (name.endsWith(".ts") || name.endsWith(".tsx")) return { iconKey: "ts", lang: "ts", langLabel: "TypeScript" };
    if (name.endsWith(".js") || name.endsWith(".jsx")) return { iconKey: "js", lang: "js", langLabel: "JavaScript" };
    if (name.endsWith(".py")) return { iconKey: "py", lang: "py", langLabel: "Python" };
    if (name.endsWith(".rs")) return { iconKey: "rust", lang: "rust", langLabel: "Rust" };
    if (name.endsWith(".lock")) return { iconKey: "lock", lang: "json", langLabel: "Lockfile" };
    if (name.endsWith(".json")) return { iconKey: "json", lang: "json", langLabel: "JSON" };
    if (name.endsWith(".toml")) return { iconKey: "toml", lang: "toml", langLabel: "TOML" };
    if (name.endsWith(".yml") || name.endsWith(".yaml")) return { iconKey: "toml", lang: "yaml", langLabel: "YAML" };
    if (name.startsWith(".git")) return { iconKey: "git", lang: "bash", langLabel: "Ignore" };
    if (name === "Dockerfile" || name.startsWith("Dockerfile.") || name.endsWith(".dockerfile")) return { iconKey: "docker", lang: "dockerfile", langLabel: "Dockerfile" };
    const ext = EXT_META[name.slice(name.lastIndexOf(".") + 1)];
    if (name.includes(".") && ext) return { iconKey: ext[0], lang: ext[1], langLabel: ext[2] };
    return { iconKey: "file", lang: "bash", langLabel: "Plain Text" };
  }

  // True LCS line diff
  function computeLineDiff(prevText, nextText) {
    const a = prevText ? prevText.split("\n") : [];
    const b = nextText ? nextText.split("\n") : [];
    if (!prevText) return { ops: b.map((text, i) => ({ type: "add", text, lineNum: i + 1 })), added: b.length, removed: 0 };
    const m = a.length, n = b.length;
    const dp = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1));
    for (let i = m - 1; i >= 0; i--)
      for (let j = n - 1; j >= 0; j--)
        dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    const ops = [];
    let i = 0, j = 0, ln = 1, added = 0, removed = 0;
    while (i < m && j < n) {
      if (a[i] === b[j]) { ops.push({ type: "same", text: b[j], lineNum: ln++ }); i++; j++; }
      else if (dp[i + 1][j] >= dp[i][j + 1]) { ops.push({ type: "del", text: a[i++], lineNum: "" }); removed++; }
      else { ops.push({ type: "add", text: b[j++], lineNum: ln++ }); added++; }
    }
    while (i < m) { ops.push({ type: "del", text: a[i++], lineNum: "" }); removed++; }
    while (j < n) { ops.push({ type: "add", text: b[j++], lineNum: ln++ }); added++; }
    return { ops, added, removed };
  }

  function renderVscCodeLines(content, lang, prevContent = null) {
    if (prevContent !== null && prevContent !== content) {
      const diff = computeLineDiff(prevContent, content);
      const html = diff.ops.map(op => {
        const cls = op.type === "add" ? "diff-add" : op.type === "del" ? "diff-del" : "";
        const mark = op.type === "add" ? "+" : op.type === "del" ? "-" : "";
        return `<div class="vsc-line ${cls}"><span class="vsc-ln">${op.lineNum}</span><span class="vsc-diff-mark">${mark}</span><span class="vsc-lc">${highlightCode(op.text, lang)}</span></div>`;
      }).join("");
      return { html, added: diff.added, removed: diff.removed };
    }
    const html = content.split("\n").map((line, idx) =>
      `<div class="vsc-line"><span class="vsc-ln">${idx + 1}</span><span class="vsc-diff-mark"></span><span class="vsc-lc">${highlightCode(line, lang)}</span></div>`
    ).join("");
    return { html, added: 0, removed: 0 };
  }

  function stripSimpleTS(code) {
    return code
      .replace(/^\s*(export\s+)?interface\s+\w+[^{]*\{[\s\S]*?\}\s*$/gm, "")
      .replace(/^\s*(export\s+)?type\s+\w+\s*=\s*[^;]+;\s*$/gm, "")
      .replace(/(\bfunction\s+\w*\s*\(|(?:const|let|var)\s+\w+\s*=\s*(?:async\s*)?\()([^()]*)\)(\s*:\s*[A-Za-z_][\w\[\]<>|\s]*)?(?=\s*(=>|\{))/g, (_, p, params) => `${p}${params.replace(/(\w+)\??\s*:\s*[A-Za-z_][\w\[\]<>|.\s]*/g, "$1")})`)
      .replace(/\b(const|let|var)\s+(\w+)\s*:\s*[A-Za-z_][\w\[\]<>|.\s]*(?=\s*=)/g, "$1 $2")
      .replace(/\s+as\s+[A-Za-z_]\w*(?:\[\])?/g, "");
  }

  // State & persistence
  const STORAGE_KEY = meta.storageKey || "interactive_guide_default";
  const defaultState = () => ({
    chapter: 0,
    done: Array(totalChapters).fill(false),
    theme: meta.defaultTheme || "dark"
  });
  let state = (() => {
    try {
      const s = JSON.parse(localStorage.getItem(STORAGE_KEY));
      if (s && Array.isArray(s.done) && s.done.length === totalChapters) return { ...defaultState(), ...s };
    } catch {}
    return defaultState();
  })();
  const saveState = () => { try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch {} };

  function showToast(msg) {
    const el = document.getElementById("toast");
    el.textContent = msg;
    el.classList.add("show");
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => el.classList.remove("show"), 2200);
  }

  function launchConfetti() {
    const canvas = document.getElementById("confettiCanvas");
    const ctx = canvas.getContext("2d");
    canvas.width = window.innerWidth; canvas.height = window.innerHeight;
    const colors = [meta.accent || "#f472b6", meta.accentWarm || "#fb923c", "#34d399", "#60a5fa", "#fde047"];
    const pieces = Array.from({ length: 90 }, () => ({
      x: Math.random() * canvas.width, y: -20 - Math.random() * 160, r: 4 + Math.random() * 5,
      vx: (Math.random() - 0.5) * 4, vy: 3 + Math.random() * 5, rot: Math.random() * 6, vrot: (Math.random() - 0.5) * 0.2,
      color: colors[Math.floor(Math.random() * colors.length)]
    }));
    let f = 0;
    (function tick() {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      pieces.forEach(p => {
        p.x += p.vx; p.y += p.vy; p.rot += p.vrot;
        ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.rot); ctx.fillStyle = p.color; ctx.fillRect(-p.r/2, -p.r/2, p.r, p.r*1.4); ctx.restore();
      });
      if (++f < 130) requestAnimationFrame(tick); else ctx.clearRect(0, 0, canvas.width, canvas.height);
    })();
  }

  function applyTheme() {
    document.documentElement.setAttribute("data-theme", state.theme);
    document.getElementById("themeToggle").innerHTML = state.theme === "dark"
      ? `☀️<span class="btn-label"> ライト</span>`
      : `🌙<span class="btn-label"> ダーク</span>`;
  }
  document.getElementById("themeToggle").addEventListener("click", () => {
    state.theme = state.theme === "dark" ? "light" : "dark";
    applyTheme(); saveState();
  });
  applyTheme();

  // Build sidebar & chapter containers
  const sidebarNav = document.getElementById("sidebarNav");
  const mainRoot = document.getElementById("mainRoot");
  const resetHooks = [];

  // Chapter <-> URL hash (#ch-1 …): back/forward and shared links land on the same chapter.
  const chapterHash = (i) => `#ch-${i + 1}`;
  const chapterFromHash = () => {
    const m = /^#ch-(\d+)$/.exec(location.hash);
    const i = m ? Number(m[1]) - 1 : -1;
    return i >= 0 && i < totalChapters ? i : -1;
  };
  if (chapterFromHash() >= 0) state.chapter = chapterFromHash();
  else if (!(state.chapter >= 0 && state.chapter < totalChapters)) state.chapter = 0;

  function renderToc(btn, i) {
    const toc = document.createElement("div");
    toc.className = "nav-toc";
    mainRoot.querySelectorAll(".chapter")[i]?.querySelectorAll(":scope > h2").forEach(h2 => {
      const a = document.createElement("button");
      a.className = "nav-toc-item";
      const clone = h2.cloneNode(true);
      clone.querySelector(".section-tag")?.remove();
      a.textContent = clone.textContent.trim();
      a.addEventListener("click", () => h2.scrollIntoView({ behavior: "smooth", block: "start" }));
      toc.appendChild(a);
    });
    if (toc.childElementCount) btn.after(toc);
  }

  function renderNav() {
    sidebarNav.querySelectorAll(".nav-toc").forEach(el => el.remove());
    sidebarNav.querySelectorAll(".nav-item").forEach((btn, i) => {
      btn.classList.toggle("active", i === state.chapter);
      btn.classList.toggle("done", !!state.done[i]);
      btn.querySelector(".nav-num").textContent = state.done[i] ? "✓" : String(i + 1);
      if (i === state.chapter) renderToc(btn, i);
      if (i === state.chapter && window.innerWidth <= 1024) {
        btn.scrollIntoView({ behavior: "smooth", inline: "center", block: "nearest" });
      }
    });
    mainRoot.querySelectorAll(".chapter").forEach((sec, i) => sec.classList.toggle("active", i === state.chapter));
    const doneCount = state.done.filter(Boolean).length;
    document.getElementById("progressText").textContent = `${doneCount} / ${totalChapters} 完了`;
    document.getElementById("progressBar").style.width = `${(doneCount / Math.max(totalChapters, 1)) * 100}%`;
    if (location.hash !== chapterHash(state.chapter)) history.replaceState(history.state, "", chapterHash(state.chapter));
  }
  function goToChapter(i) {
    if (location.hash !== chapterHash(i)) history.pushState(null, "", chapterHash(i));
    state.chapter = i; saveState(); renderNav(); window.scrollTo({ top: 0, behavior: "smooth" });
  }
  window.addEventListener("popstate", () => {
    const i = chapterFromHash();
    if (i < 0 || i === state.chapter) return;
    state.chapter = i; saveState(); renderNav(); window.scrollTo({ top: 0 });
  });
  function markDone(i) { if (!state.done[i]) { state.done[i] = true; saveState(); renderNav(); } }

  function makeHeading(block) {
    if (!block.heading) return null;
    const h2 = document.createElement("h2");
    const icon = BLOCK_KIND[block.type] ? uiIcon(BLOCK_KIND[block.type][0], "ui-ico block-ico") : "";
    if (block.tag) h2.innerHTML = `${icon}<span class="section-tag ${block.tag.kind || ""}">${esc(block.tag.text)}</span> ${block.heading}`;
    else h2.innerHTML = icon + block.heading;
    return h2;
  }

  // Copy button delegation
  document.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-copy-text]");
    if (!btn) return;
    navigator.clipboard?.writeText(btn.dataset.copyText).then(() => showToast("コピーしました")).catch(() => showToast("コピーに失敗しました"));
  });

  // Block Renderers
  function renderBlock(block, chIdx) {
    const frag = document.createDocumentFragment();
    const h2 = makeHeading(block);
    if (h2) frag.appendChild(h2);
    else if (BLOCK_KIND[block.type] && !["quiz", "diagram"].includes(block.type)) {
      // Headless demo: a small label so the reader sees what kind of block follows
      const label = document.createElement("div");
      label.className = "block-kind";
      label.innerHTML = `${uiIcon(BLOCK_KIND[block.type][0])}${BLOCK_KIND[block.type][1]}`;
      frag.appendChild(label);
    }
    if (block.guideSteps?.length) {
      const gs = document.createElement("div");
      gs.className = "guide-steps";
      gs.innerHTML = `<div class="guide-steps-title">触ってみよう</div><ol>${block.guideSteps.map(s => `<li>${s}</li>`).join("")}</ol>`;
      frag.appendChild(gs);
    }

    if (block.type === "callout") {
      const variant = ["tldr", "tip", "warn"].includes(block.variant) ? block.variant : "tip";
      const el = document.createElement("aside");
      el.className = `callout callout-${variant}`;
      el.innerHTML = `<div class="callout-title">${block.title ?? { tldr: "要点", tip: "ヒント", warn: "注意" }[variant]}</div><div class="callout-body">${block.html || ""}</div>`;
      frag.appendChild(el);
    }

    else if (block.type === "diagram") {
      const fig = document.createElement("figure");
      fig.className = "diagram";
      const node = (n) => `<div class="diagram-label">${n.label}</div>${n.sub ? `<div class="diagram-sub">${n.sub}</div>` : ""}`;
      const box = (n) => `<div class="diagram-box">${node(n)}${n.children?.length ? `<div class="diagram-children">${n.children.map(box).join("")}</div>` : ""}</div>`;
      const flow = (block.steps || []).map((s, i) =>
        (i ? `<div class="diagram-arrow"><span>${block.arrows?.[i - 1] ?? ""}</span></div>` : "") + `<div class="diagram-node">${node(s)}</div>`
      ).join("");
      fig.innerHTML = (block.nested ? `<div class="diagram-nested">${box(block.nested)}</div>` : `<div class="diagram-flow">${flow}</div>`)
        + (block.caption ? `<figcaption>${block.caption}</figcaption>` : "");
      frag.appendChild(fig);
    }

    else if (block.type === "comparison-table") {
      const wrap = document.createElement("div");
      wrap.className = "table-wrap";
      const hi = block.highlightCol ?? -1;
      wrap.innerHTML = `<table>
        <thead><tr>${block.headers.map((h, i) => `<th class="${i === hi ? "col-highlight" : ""}">${h}</th>`).join("")}</tr></thead>
        <tbody>${block.rows.map(r => `<tr>${r.map((c, i) => `<td class="${i === hi ? "col-highlight" : ""}">${c}</td>`).join("")}</tr>`).join("")}</tbody>
      </table>`;
      frag.appendChild(wrap);
    }

    else if (block.type === "benchmark") {
      const card = document.createElement("div");
      card.className = "card";
      let activeId = block.tabs[0].id;
      card.innerHTML = `
        <div class="card-header">
          <div class="tabs" style="margin-bottom:0;">
            ${block.tabs.map((t, i) => `<button class="tab-btn ${i === 0 ? "active" : ""}" data-tab="${esc(t.id)}">${esc(t.label)}</button>`).join("")}
          </div>
          <button class="btn btn-primary btn-sm" data-rerun>▶ 再計測</button>
        </div>
        <p data-cap style="font-size:0.81rem; color:var(--text-muted); margin-bottom:12px;"></p>
        <div data-bars></div>
        <div class="why-fast" data-why></div>
      `;
      const render = (animate = true) => {
        const tab = block.tabs.find(t => t.id === activeId) || block.tabs[0];
        card.querySelector("[data-cap]").textContent = tab.caption || "";
        card.querySelector("[data-why]").innerHTML = tab.whyHtml || "";
        const bars = card.querySelector("[data-bars]");
        bars.innerHTML = tab.items.map((it, idx) => `
          <div class="bench-row">
            <div class="bench-header"><span>${esc(it.name)}</span><span style="font-family:var(--mono); color:${it.kind === "fast" ? "var(--accent)" : "var(--text-muted)"};">${animate ? esc(it.valueText) : "—"}</span></div>
            <div class="bench-track"><div class="bench-fill ${it.kind}" data-bf="${idx}" style="width:0%"></div></div>
          </div>
        `).join("");
        if (animate) requestAnimationFrame(() => tab.items.forEach((it, idx) => {
          const el = bars.querySelector(`[data-bf="${idx}"]`);
          if (el) el.style.width = it.pct + "%";
        }));
      };
      card.addEventListener("click", (e) => {
        const tb = e.target.closest("[data-tab]");
        if (tb) {
          card.querySelectorAll("[data-tab]").forEach(b => b.classList.remove("active"));
          tb.classList.add("active"); activeId = tb.dataset.tab; render(true); return;
        }
        if (e.target.closest("[data-rerun]")) { render(false); setTimeout(() => render(true), 60); markDone(chIdx); }
      });
      render(true);
      frag.appendChild(card);
    }

    else if (block.type === "pillars") {
      const grid = document.createElement("div");
      grid.className = "grid-4";
      grid.style.marginBottom = "12px";
      grid.innerHTML = block.items.map((it, i) => `
        <button class="pillar-card ${i === 0 ? "active" : ""}" data-pid="${esc(it.id)}">
          <div class="pillar-title">${esc(it.title)}</div>
          <div class="pillar-sub">${esc(it.sub)}</div>
        </button>
      `).join("");
      const detail = document.createElement("div");
      detail.className = "card";
      const show = (id) => {
        const it = block.items.find(x => x.id === id) || block.items[0];
        detail.innerHTML = `
          <div class="card-header" style="margin-bottom:8px;">
            <span class="card-title">${esc(it.detailTitle)}</span>
            ${it.badge ? `<span class="diff-badge diff-badge-add">${esc(it.badge)}</span>` : ""}
          </div>
          <p style="font-size:0.85rem; color:var(--text-muted); margin-bottom:10px;">${it.descHtml}</p>
          <div class="code-box">${highlightCode(it.code, it.lang || "bash")}</div>
        `;
      };
      grid.addEventListener("click", (e) => {
        const btn = e.target.closest("[data-pid]");
        if (!btn) return;
        grid.querySelectorAll(".pillar-card").forEach(c => c.classList.remove("active"));
        btn.classList.add("active"); show(btn.dataset.pid);
      });
      show(block.items[0].id);
      frag.appendChild(grid);
      frag.appendChild(detail);
    }

    else if (block.type === "install") {
      const card = document.createElement("div");
      card.className = "card";
      card.innerHTML = `
        <div class="tabs">${block.tabs.map((t, i) => `<button class="tab-btn ${i === 0 ? "active" : ""}" data-it="${esc(t.id)}">${esc(t.label)}</button>`).join("")}</div>
        <div class="code-box"><button class="copy-btn" data-copy-text="">コピー</button><span data-cmd></span></div>
      `;
      const setTab = (id) => {
        const t = block.tabs.find(x => x.id === id) || block.tabs[0];
        card.querySelector("[data-cmd]").innerHTML = highlightCode(t.cmd, "bash");
        card.querySelector(".copy-btn").dataset.copyText = t.cmd;
      };
      card.addEventListener("click", (e) => {
        const b = e.target.closest("[data-it]");
        if (!b) return;
        card.querySelectorAll("[data-it]").forEach(x => x.classList.remove("active"));
        b.classList.add("active"); setTab(b.dataset.it);
      });
      setTab(block.tabs[0].id);
      frag.appendChild(card);
    }

    else if (block.type === "vsc-workbench") {
      const wb = document.createElement("div");
      wb.className = "vsc-workbench";
      const stepCmds = block.commands.filter(c => c.step);
      const doneSteps = new Set();
      let files = new Map(Object.entries(block.initialFiles || {}));
      let prevContents = new Map();
      let fileStatus = new Map();
      let openTabs = [];
      let activeFile = null;
      let expandedDirs = new Set(block.initialExpanded || []);
      let termHistory = [], historyIdx = -1, animId = 0;

      wb.innerHTML = `
        <div class="vsc-titlebar">
          <div class="vsc-titlebar-left"><span class="dot r"></span><span class="dot y"></span><span class="dot g"></span></div>
          <div class="vsc-titlebar-center">${esc(block.workspaceName)} — Visual Studio Code</div>
          <div class="vsc-titlebar-right" data-vfs-badge></div>
        </div>
        <div class="vsc-upper">
          <div class="vsc-explorer">
            <div class="vsc-explorer-head"><span>Explorer</span><span data-fcount style="font-family:var(--mono); font-size:0.68rem;">0 files</span></div>
            <div class="vsc-tree" data-tree></div>
          </div>
          <div class="vsc-editor-pane">
            <div class="vsc-tabs" data-tabs></div>
            <div class="vsc-breadcrumb" data-crumb style="display:none;">
              <div class="vsc-breadcrumb-path" data-crumb-path></div>
              <div class="vsc-breadcrumb-actions">
                <span data-diff-badge></span>
                <button class="copy-btn" style="position:static;" data-copy-text="">コピー</button>
              </div>
            </div>
            <div class="vsc-code-scroll" data-code></div>
          </div>
        </div>
        <div class="vsc-panel-header">
          <div style="display:flex; gap:14px; align-items:center;">
            <span class="vsc-panel-tab">TERMINAL</span>
            <span style="font-weight:500; opacity:0.6;">zsh — ~/${esc(block.workspaceName)}</span>
          </div>
          <div class="vsc-step-bar" data-steps></div>
        </div>
        <div class="vsc-terminal-pane">
          <div class="term-body" data-term-out></div>
          <div class="term-input-row" data-term-row>
            <span class="term-prompt"><span class="prompt-dir">~/${esc(block.workspaceName)} </span>$</span>
            <input type="text" class="term-input" data-term-in placeholder="コマンドを入力..." autocomplete="off" />
            <span class="term-status-pill" data-term-pill></span>
            <div class="cmd-dropdown-wrap" data-dd-wrap>
              <button class="cmd-dropdown-btn" data-dd-btn type="button" aria-expanded="false">コマンド候補 ▾</button>
              <div class="cmd-dropdown-menu" data-dd-menu role="listbox"></div>
            </div>
          </div>
        </div>
        <div class="vsc-statusbar">
          <div class="vsc-statusbar-group"><span class="vsc-status-accent">${esc(block.runtimeLabel || "CLI")}</span><span data-st-file>No file open</span></div>
          <div class="vsc-statusbar-group"><span data-st-lang>Plain Text</span><span class="vsc-statusbar-hide-sm">UTF-8</span><span class="vsc-statusbar-hide-sm">Spaces: 2</span></div>
        </div>
      `;

      const treeEl = wb.querySelector("[data-tree]");
      const tabsEl = wb.querySelector("[data-tabs]");
      const crumbEl = wb.querySelector("[data-crumb]");
      const crumbPathEl = wb.querySelector("[data-crumb-path]");
      const codeEl = wb.querySelector("[data-code]");
      const diffBadgeEl = wb.querySelector("[data-diff-badge]");
      const copyBtn = crumbEl.querySelector(".copy-btn");
      const termOut = wb.querySelector("[data-term-out]");
      const termIn = wb.querySelector("[data-term-in]");
      const termRow = wb.querySelector("[data-term-row]");
      const termPill = wb.querySelector("[data-term-pill]");
      const ddBtn = wb.querySelector("[data-dd-btn]");
      const ddMenu = wb.querySelector("[data-dd-menu]");
      const stepsEl = wb.querySelector("[data-steps]");

      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      const appendTerm = (html) => {
        const d = document.createElement("div");
        d.innerHTML = html;
        termOut.appendChild(d);
        termOut.scrollTop = termOut.scrollHeight;
      };

      // Build hierarchical tree structure from flat Map paths
      function buildHierarchy(fileMap) {
        const root = { dirs: new Map(), files: [] };
        for (const path of fileMap.keys()) {
          const parts = path.split("/");
          let node = root;
          for (let i = 0; i < parts.length - 1; i++) {
            const seg = parts[i];
            const full = parts.slice(0, i + 1).join("/");
            if (!node.dirs.has(seg)) node.dirs.set(seg, { name: seg, path: full, dirs: new Map(), files: [] });
            node = node.dirs.get(seg);
          }
          node.files.push({ name: parts[parts.length - 1], path });
        }
        return root;
      }

      function renderTree() {
        wb.querySelector("[data-fcount]").textContent = `${files.size} files`;
        if (files.size === 0) {
          treeEl.innerHTML = `<div class="vsc-tree-empty">フォルダは空です。<br>下のターミナルで <code>${esc(block.welcomeCommand || "init")}</code> を実行してください。</div>`;
          return;
        }
        const rows = [`<div class="vsc-tree-root">${nfIcon("folderOpen")}<span>${esc(block.workspaceName)}</span></div>`];
        const walk = (node, prefix) => {
          const dirList = [...node.dirs.values()].sort((a, b) => a.name.localeCompare(b.name));
          const fileList = [...node.files].sort((a, b) => a.name.localeCompare(b.name));
          const total = dirList.length + fileList.length;
          let idx = 0;
          dirList.forEach(dir => {
            const isLast = ++idx === total;
            const branch = isLast ? "└─" : "├─";
            const childPrefix = prefix + (isLast ? "  " : "│ ");
            const isOpen = expandedDirs.has(dir.path);
            rows.push(`
              <button class="vsc-tree-item is-folder" data-dir="${esc(dir.path)}">
                <span class="vsc-tree-guides">${prefix}${branch}</span>
                ${nfIcon(isOpen ? "folderOpen" : "folder")}
                <span class="vsc-tree-name">${esc(dir.name)}</span>
              </button>
            `);
            if (isOpen) walk(dir, childPrefix);
          });
          fileList.forEach(f => {
            const isLast = ++idx === total;
            const branch = isLast ? "└─" : "├─";
            const m = getFileMeta(f.path);
            const st = fileStatus.get(f.path);
            const stCls = st === "new" ? "status-new" : st === "mod" ? "status-mod" : "";
            const flag = st === "new" ? `<span class="vsc-git-flag u">○</span>` : st === "mod" ? `<span class="vsc-git-flag m">○</span>` : "";
            rows.push(`
              <button class="vsc-tree-item ${activeFile === f.path ? "active" : ""} ${stCls}" data-file="${esc(f.path)}">
                <span class="vsc-tree-guides">${prefix}${branch}</span>
                ${nfIcon(m.iconKey)}
                <span class="vsc-tree-name">${esc(f.name)}</span>
                ${flag}
              </button>
            `);
          });
        };
        walk(buildHierarchy(files), "");
        treeEl.innerHTML = rows.join("");
      }

      function renderEditor() {
        if (!activeFile || !files.has(activeFile)) {
          tabsEl.innerHTML = ""; crumbEl.style.display = "none";
          wb.querySelector("[data-st-file]").textContent = "No file open";
          wb.querySelector("[data-st-lang]").textContent = "Plain Text";
          codeEl.innerHTML = files.size === 0
            ? `<div class="vsc-welcome"><strong>${esc(block.workspaceName)} (空のワークスペース)</strong><span>まずは <code>${esc(block.welcomeCommand)}</code> を実行してみましょう</span><button class="btn btn-primary btn-sm" data-welcome-run>${esc(block.welcomeButtonLabel || "▶ 実行")}</button></div>`
            : `<div class="vsc-welcome"><strong>ファイルを選択してください</strong><span>左のツリーをクリックすると中身を確認できます</span></div>`;
          return;
        }
        tabsEl.innerHTML = openTabs.map(p => {
          const m = getFileMeta(p);
          const st = fileStatus.get(p);
          const dot = st === "new" ? `<span style="color:#34d399;">●</span>` : st === "mod" ? `<span style="color:#facc15;">●</span>` : "";
          return `<button class="vsc-tab ${p === activeFile ? "active" : ""}" data-tab="${esc(p)}">${nfIcon(m.iconKey)}<span>${esc(p)}</span>${dot}<span class="vsc-tab-close" data-close-tab="${esc(p)}">×</span></button>`;
        }).join("");

        const m = getFileMeta(activeFile);
        const content = files.get(activeFile) || "";
        const prev = prevContents.has(activeFile) ? prevContents.get(activeFile) : null;
        crumbEl.style.display = "flex";
        const segs = [block.workspaceName, ...activeFile.split("/")];
        crumbPathEl.innerHTML = segs.map((s, i) => i === segs.length - 1 ? `<span style="color:#eef1f8;">${esc(s)}</span>` : `<span>${esc(s)}</span><span>›</span>`).join("");
        copyBtn.dataset.copyText = content;
        const rendered = renderVscCodeLines(content, m.lang, prev);
        codeEl.innerHTML = rendered.html;
        const badges = [];
        if (rendered.added) badges.push(`<span class="diff-badge diff-badge-add">+${rendered.added}行</span>`);
        if (rendered.removed) badges.push(`<span class="diff-badge diff-badge-del">-${rendered.removed}行</span>`);
        diffBadgeEl.innerHTML = badges.join(" ");
        wb.querySelector("[data-st-file]").textContent = activeFile;
        wb.querySelector("[data-st-lang]").textContent = m.langLabel;
      }

      function openFile(path) {
        if (!files.has(path)) return;
        if (!openTabs.includes(path)) openTabs.push(path);
        activeFile = path;
        renderTree(); renderEditor();
      }

      function renderStepsAndDropdown() {
        stepsEl.innerHTML = stepCmds.map(c => {
          const done = doneSteps.has(c.cmd);
          return `<button class="vsc-step-pill ${done ? "done" : ""}" data-step-cmd="${esc(c.cmd)}"><span class="vsc-step-dot">${done ? "✓" : ""}</span>${esc(c.stepLabel || c.cmd)}</button>`;
        }).join("");
        const head = `<div class="cmd-dropdown-head"><span>クリックしてコマンドを実行</span><span>${doneSteps.size} / ${stepCmds.length}</span></div>`;
        ddMenu.innerHTML = head + block.commands.map(c => {
          const done = doneSteps.has(c.cmd);
          const tag = c.step ? `<span class="cmd-option-tag ${done ? "done" : ""}">${done ? "✓ 完了" : esc(c.step)}</span>` : "";
          return `<button class="cmd-option" type="button" data-cmd="${esc(c.cmd)}"><div class="cmd-option-top"><span class="cmd-option-code">${esc(c.cmd)}</span>${tag}</div><div class="cmd-option-desc">${esc(c.desc)}</div></button>`;
        }).join("");
      }

      const setDd = (open) => {
        ddMenu.classList.toggle("open", open);
        ddBtn.setAttribute("aria-expanded", String(open));
        ddBtn.textContent = open ? "コマンド候補 ▴" : "コマンド候補 ▾";
      };

      async function execCmd(raw, id = ++animId) {
        const cmd = raw.trim();
        if (!cmd) return;
        termHistory.unshift(cmd); historyIdx = -1;
        appendTerm(`<span style="color:var(--accent);">$</span> ${highlightCode(cmd, "bash")}`);
        await sleep(50);
        if (id !== animId) return;

        const matched = block.commands.find(c => c.cmd === cmd);
        const markStep = () => {
          if (!matched?.step) return;
          doneSteps.add(matched.cmd);
          renderStepsAndDropdown();
          if (doneSteps.size === stepCmds.length) markDone(chIdx);
        };
        // A guide's own command with output/mutate wins over the built-in clear / ls / cat.
        if (!(matched && (matched.output || matched.mutate))) {
          let builtin = true;
          if (cmd === "clear") termOut.innerHTML = "";
          else if (cmd === "ls") appendTerm(files.size ? [...files.keys()].join("  ") : `<span class="tok-com">(empty)</span>`);
          else if (cmd.startsWith("cat ")) {
            const target = cmd.slice(4).trim();
            if (files.has(target)) {
              appendTerm(highlightCode(files.get(target), getFileMeta(target).lang));
              openFile(target);
            } else {
              appendTerm(`<span style="color:#f87171;">cat: ${esc(target)}: No such file</span>`);
            }
          } else builtin = false;
          if (builtin) { markStep(); return; }
        }

        if (!matched) {
          appendTerm(`<span style="color:#f87171;">command not found: ${esc(cmd)}</span>（右下の「コマンド候補」を参照）`);
          return;
        }

        const lines = typeof matched.output === "function" ? matched.output(files) : (matched.output || []);
        for (const line of lines) {
          if (id !== animId) return;
          appendTerm(line);
          await sleep(50);
        }
        if (matched.mutate) {
          const before = new Map(files);
          matched.mutate(files);
          const nextStatus = new Map(), nextPrev = new Map();
          let addedCount = 0;
          for (const [p, v] of files.entries()) {
            if (!before.has(p)) { nextStatus.set(p, "new"); nextPrev.set(p, ""); addedCount++; }
            else if (before.get(p) !== v) { nextStatus.set(p, "mod"); nextPrev.set(p, before.get(p)); }
          }
          fileStatus = nextStatus; prevContents = nextPrev;
          openTabs = openTabs.filter(p => files.has(p));
          wb.querySelector("[data-vfs-badge]").innerHTML = addedCount ? `<span class="diff-badge diff-badge-add">+${addedCount} ファイル</span>` : "";
        }
        if (matched.openFile && files.has(matched.openFile)) openFile(matched.openFile);
        else { renderTree(); renderEditor(); }

        markStep();
      }

      async function typeAndExec(cmd) {
        const id = ++animId;
        setDd(false);
        termRow.classList.add("typing");
        termPill.className = "term-status-pill show"; termPill.textContent = "入力中...";
        termIn.value = ""; termIn.focus({ preventScroll: true });
        const per = Math.max(14, Math.min(26, Math.floor(320 / Math.max(cmd.length, 1))));
        for (let i = 1; i <= cmd.length; i++) {
          if (id !== animId) return;
          termIn.value = cmd.slice(0, i);
          await sleep(per);
        }
        if (id !== animId) return;
        termPill.className = "term-status-pill show enter"; termPill.textContent = "↵ Enter";
        await sleep(120);
        if (id !== animId) return;
        termIn.value = ""; termRow.classList.remove("typing"); termPill.className = "term-status-pill";
        await execCmd(cmd, id);
      }

      wb.addEventListener("click", (e) => {
        const dir = e.target.closest("[data-dir]");
        if (dir) { expandedDirs.has(dir.dataset.dir) ? expandedDirs.delete(dir.dataset.dir) : expandedDirs.add(dir.dataset.dir); renderTree(); return; }
        const f = e.target.closest("[data-file]");
        if (f) { openFile(f.dataset.file); return; }
        const close = e.target.closest("[data-close-tab]");
        if (close) {
          e.stopPropagation();
          const idx = openTabs.indexOf(close.dataset.closeTab);
          if (idx >= 0) openTabs.splice(idx, 1);
          if (activeFile === close.dataset.closeTab) activeFile = openTabs[Math.max(0, idx - 1)] || null;
          renderTree(); renderEditor(); return;
        }
        const tab = e.target.closest("[data-tab]");
        if (tab) { openFile(tab.dataset.tab); return; }
        if (e.target.closest("[data-welcome-run]")) { typeAndExec(block.welcomeCommand); return; }
        const sp = e.target.closest("[data-step-cmd]");
        if (sp) { typeAndExec(sp.dataset.stepCmd); return; }
        if (e.target.closest("[data-dd-btn]")) { e.stopPropagation(); setDd(!ddMenu.classList.contains("open")); return; }
        const opt = e.target.closest("[data-cmd]");
        if (opt) { typeAndExec(opt.dataset.cmd); return; }
      });

      document.addEventListener("click", (e) => { if (!wb.querySelector("[data-dd-wrap]").contains(e.target)) setDd(false); });
      termIn.addEventListener("keydown", (e) => {
        if (e.key === "Escape") { setDd(false); return; }
        if (e.key === "Enter") { const v = termIn.value; termIn.value = ""; setDd(false); execCmd(v); }
        else if (e.key === "ArrowUp" && historyIdx + 1 < termHistory.length) { termIn.value = termHistory[++historyIdx]; e.preventDefault(); }
        else if (e.key === "ArrowDown") { historyIdx = historyIdx > 0 ? historyIdx - 1 : -1; termIn.value = historyIdx >= 0 ? termHistory[historyIdx] : ""; e.preventDefault(); }
      });

      const initWb = () => {
        animId++; doneSteps.clear();
        files = new Map(Object.entries(block.initialFiles || {}));
        prevContents.clear(); fileStatus.clear(); openTabs = []; activeFile = null;
        expandedDirs = new Set(block.initialExpanded || []);
        termOut.innerHTML = "";
        wb.querySelector("[data-vfs-badge]").innerHTML = "";
        appendTerm(`<span class="tok-com">コマンドを入力して Enter、または右下の「コマンド候補 ▾」から選べます。</span>`);
        if (files.size) openFile([...files.keys()][0]);
        else { renderTree(); renderEditor(); }
        renderStepsAndDropdown();
      };
      initWb();
      resetHooks.push(initWb);
      frag.appendChild(wb);
    }

    else if (block.type === "code-playground") {
      const card = document.createElement("div");
      card.className = "card";
      const m = getFileMeta(block.filename || "index.ts");
      const lang = block.lang || m.lang;
      card.innerHTML = `
        <div class="card-header">
          <div class="tabs" style="margin-bottom:0;">
            ${block.presets.map((p, i) => `<button class="tab-btn ${i === 0 ? "active" : ""}" data-pre="${esc(p.id)}">${esc(p.label)}</button>`).join("")}
          </div>
          <div style="display:flex; gap:8px;">
            <button class="btn btn-sm" data-clear>クリア</button>
            <button class="btn btn-primary btn-sm" data-run>${esc(block.runLabel || "▶ 実行")}</button>
          </div>
        </div>
        <div class="vsc-frame">
          <div class="vsc-frame-bar">
            <div class="vsc-frame-tab">${nfIcon(m.iconKey)} ${esc(block.filename || "index.ts")}</div>
            ${block.readOnly ? `<span class="readonly-badge" title="ブラウザでは動かない言語のため、プリセットを切り替えて結果を見比べます">プリセット比較モード（編集不可）</span>` : ""}
            <span style="font-family:var(--mono); font-size:0.7rem; color:#64748b;">${esc(m.langLabel)} · UTF-8</span>
          </div>
          <div class="code-editor-wrap">
            <div class="code-gutter" data-gutter aria-hidden="true"></div>
            <div class="code-editor-stage">
              <pre class="code-highlight-layer" aria-hidden="true"><code data-hl></code></pre>
              <textarea class="code-textarea" data-ta spellcheck="false" autocomplete="off"></textarea>
            </div>
          </div>
        </div>
        <div style="display:flex; justify-content:space-between; align-items:center; margin:10px 0 6px;">
          <span style="font-size:0.78rem; font-weight:700; color:var(--text-muted);">出力コンソール (Cmd/Ctrl + Enter)</span>
          <span data-timing style="font-family:var(--mono); font-size:0.76rem; color:var(--accent-green);"></span>
        </div>
        <div class="console-out${block.outputMode === "html" ? " console-html" : ""}" data-out></div>
      `;
      const ta = card.querySelector("[data-ta]");
      const hl = card.querySelector("[data-hl]");
      const gutter = card.querySelector("[data-gutter]");
      const pre = hl.parentElement;
      const outEl = card.querySelector("[data-out]");
      const timeEl = card.querySelector("[data-timing]");
      if (block.readOnly) ta.readOnly = true;
      // Code the reader sees plus the hidden parts (simulator body etc.) the guide keeps out of the editor.
      const fullCode = () => (block.hiddenPrefix || "") + ta.value + (block.hiddenSuffix || "");
      const showOutput = (output) => {
        if (block.outputMode !== "html") { outEl.textContent = output; return; }
        // Guides are our own static files: dropping <script> and on* handlers is enough here.
        const tpl = document.createElement("template");
        tpl.innerHTML = String(output);
        tpl.content.querySelectorAll("script").forEach(s => s.remove());
        tpl.content.querySelectorAll("*").forEach(el => [...el.attributes].forEach(a => { if (/^on/i.test(a.name)) el.removeAttribute(a.name); }));
        outEl.replaceChildren(tpl.content);
      };

      const sync = () => {
        hl.innerHTML = highlightCode(ta.value, lang) + "\n";
        gutter.textContent = Array.from({ length: ta.value.split("\n").length }, (_, i) => i + 1).join("\n");
      };
      ta.addEventListener("input", sync);
      ta.addEventListener("scroll", () => { pre.scrollTop = ta.scrollTop; pre.scrollLeft = ta.scrollLeft; gutter.scrollTop = ta.scrollTop; });
      ta.addEventListener("keydown", (e) => {
        if (e.key === "Tab") { e.preventDefault(); const s = ta.selectionStart; ta.value = ta.value.slice(0, s) + "  " + ta.value.slice(ta.selectionEnd); ta.selectionStart = ta.selectionEnd = s + 2; sync(); }
        if ((e.metaKey || e.ctrlKey) && e.key === "Enter") { e.preventDefault(); run(false); }
      });

      async function run(silent = false) {
        const t0 = performance.now();
        try {
          let output = "";
          if (typeof block.run === "function") {
            output = await block.run(fullCode());
          } else {
            const logs = [];
            const mockConsole = {
              log: (...a) => logs.push(a.map(x => typeof x === "object" ? JSON.stringify(x, null, 2) : String(x)).join(" ")),
              error: (...a) => logs.push("[ERROR] " + a.map(String).join(" "))
            };
            const AsyncFn = Object.getPrototypeOf(async function(){}).constructor;
            await new AsyncFn("console", stripSimpleTS(fullCode()))(mockConsole);
            output = logs.join("\n") || "(出力なし)";
          }
          outEl.style.color = "#cbd5e1";
          showOutput(output);
          timeEl.textContent = `完了 (${(performance.now() - t0).toFixed(2)} ms)`;
          if (!silent) markDone(chIdx);
        } catch (err) {
          outEl.style.color = "#f87171";
          outEl.textContent = `Error:\n${err.message}`;
          timeEl.textContent = "エラー";
        }
      }

      card.addEventListener("click", (e) => {
        const pb = e.target.closest("[data-pre]");
        if (pb) {
          card.querySelectorAll("[data-pre]").forEach(x => x.classList.remove("active"));
          pb.classList.add("active");
          ta.value = block.presets.find(x => x.id === pb.dataset.pre).code;
          sync(); run(false); return;
        }
        if (e.target.closest("[data-run]")) run(false);
        if (e.target.closest("[data-clear]")) { outEl.textContent = ""; timeEl.textContent = ""; }
      });

      ta.value = block.presets[0].code; sync();
      if (block.autoRunInitial) run(true);
      frag.appendChild(card);
    }

    else if (block.type === "code-compare") {
      const card = document.createElement("div");
      card.className = "card";
      card.innerHTML = `
        <div class="card-header" style="margin-bottom:10px;">
          <div class="tabs" style="margin-bottom:0;">
            ${block.tabs.map((t, i) => `<button class="tab-btn ${i === 0 ? "active" : ""}" data-ct="${esc(t.id)}">${esc(t.label)}</button>`).join("")}
          </div>
          <span class="diff-badge diff-badge-add" data-sum></span>
        </div>
        <div class="grid-2">
          <div><div style="font-size:0.78rem; font-weight:700; color:var(--text-muted); margin-bottom:6px;">${esc(block.leftTitle || "従来")}</div><div class="code-box" data-left style="font-size:0.8rem;"></div></div>
          <div><div style="font-size:0.78rem; font-weight:700; color:var(--accent); margin-bottom:6px;">${esc(block.rightTitle || "新ツール")}</div><div class="code-box" data-right style="font-size:0.8rem;"></div></div>
        </div>
      `;
      const renderLines = (lines) => lines.map(l => {
        const cls = l.d === "del" ? "diff-del" : l.d === "add" ? "diff-add" : "";
        const p = l.d === "del" ? "- " : l.d === "add" ? "+ " : "  ";
        return `<span class="code-line ${cls}">${l.t ? p + highlightCode(l.t, block.lang || "ts") : ""}</span>`;
      }).join("");
      const show = (id) => {
        const t = block.tabs.find(x => x.id === id) || block.tabs[0];
        card.querySelector("[data-sum]").textContent = t.summary || "";
        card.querySelector("[data-left]").innerHTML = renderLines(t.left);
        card.querySelector("[data-right]").innerHTML = renderLines(t.right);
      };
      card.addEventListener("click", (e) => {
        const b = e.target.closest("[data-ct]");
        if (!b) return;
        card.querySelectorAll("[data-ct]").forEach(x => x.classList.remove("active"));
        b.classList.add("active"); show(b.dataset.ct);
      });
      show(block.tabs[0].id);
      frag.appendChild(card);
    }

    else if (block.type === "api-tester") {
      const grid = document.createElement("div");
      grid.className = "grid-server";
      grid.style.marginBottom = "18px";
      const m = getFileMeta(block.filename || "server.ts");
      grid.innerHTML = `
        <div class="card" style="margin-bottom:0;">
          <div class="vsc-frame">
            <div class="vsc-frame-bar">
              <div class="vsc-frame-tab">${nfIcon(m.iconKey)} ${esc(block.filename || "server.ts")}</div>
              <span data-match class="diff-badge diff-badge-mod" style="display:none;"></span>
            </div>
            <div class="code-box" data-srv-code style="font-size:0.78rem;"></div>
          </div>
        </div>
        <div class="card" style="margin-bottom:0; display:flex; flex-direction:column;">
          <div class="card-header" style="margin-bottom:6px;">
            <span class="card-title"><span class="section-tag live">LIVE</span> API テスター</span>
            <span data-lat style="font-family:var(--mono); font-size:0.78rem; color:var(--accent-green);"></span>
          </div>
          <div class="chip-row">${block.presets.map((p, i) => `<button class="chip" data-ap="${i}">${esc(p.label)}</button>`).join("")}</div>
          <div class="http-bar">
            <select class="select" data-m>${["GET", "POST", "PUT", "PATCH", "DELETE"].map(m => `<option>${m}</option>`).join("")}</select>
            <input class="input" data-p value="${esc(block.presets[0]?.path || "/")}" style="flex:1; min-width:0;" />
            <button class="btn btn-primary btn-sm" data-send>送信</button>
          </div>
          <div style="display:flex; justify-content:space-between; margin-bottom:6px; font-size:0.78rem; color:var(--text-muted);">
            <span>Response</span><span data-st class="status-badge status-2xx">待機中</span>
          </div>
          <div class="console-out" data-res style="flex:1; min-height:130px;"></div>
          <div style="margin-top:10px;">
            <div style="font-size:0.74rem; color:var(--text-muted); margin-bottom:4px;">アクセスログ</div>
            <div class="console-out" data-log style="min-height:60px; max-height:86px; font-size:0.75rem; padding:8px 10px;">Listening on http://localhost:3000 ...</div>
          </div>
        </div>
      `;
      const renderCode = (activeId, label) => {
        grid.querySelector("[data-srv-code]").innerHTML = block.codeBlocks.map(cb => {
          const html = highlightCode(cb.code, block.lang || m.lang);
          return cb.id ? `<span class="route-block${activeId === cb.id ? " route-active" : ""}">${html}</span>` : `<span class="code-line">${html}</span>`;
        }).join("");
        const badge = grid.querySelector("[data-match]");
        if (label) { badge.style.display = "inline-flex"; badge.textContent = "▶ " + label; }
        else badge.style.display = "none";
      };
      const send = (silent = false) => {
        const method = grid.querySelector("[data-m]").value;
        const path = grid.querySelector("[data-p]").value.trim() || "/";
        const res = block.handleRequest({ method, path });
        const us = (85 + Math.random() * 140).toFixed(0);
        renderCode(res.routeId, res.routeLabel);
        const stEl = grid.querySelector("[data-st]");
        stEl.textContent = `${res.status} ${res.status < 300 ? "OK" : "Error"}`;
        stEl.className = "status-badge " + (res.status < 400 ? "status-2xx" : "status-4xx");
        grid.querySelector("[data-lat]").textContent = `${us} µs`;
        const bodyHtml = res.isJson ? highlightCode(res.body, "json") : `<span class="tok-str">${esc(res.body)}</span>`;
        grid.querySelector("[data-res]").innerHTML =
          `<span class="code-line"><span class="tok-kw">HTTP/1.1</span> <span class="tok-num">${res.status}</span></span>` +
          `<span class="code-line"><span class="tok-prop">Content-Type</span>: <span class="tok-str">${esc(res.contentType)}</span></span>\n${bodyHtml}`;
        const logEl = grid.querySelector("[data-log]");
        logEl.textContent += `\n[${new Date().toTimeString().slice(0, 8)}] ${method} ${path} -> ${res.status} (${us} µs)`;
        logEl.scrollTop = logEl.scrollHeight;
        if (!silent) markDone(chIdx);
      };
      grid.addEventListener("click", (e) => {
        const pb = e.target.closest("[data-ap]");
        if (pb) {
          grid.querySelectorAll("[data-ap]").forEach(x => x.classList.remove("active"));
          pb.classList.add("active");
          const p = block.presets[Number(pb.dataset.ap)];
          grid.querySelector("[data-m]").value = p.method;
          grid.querySelector("[data-p]").value = p.path;
          send(false); return;
        }
        if (e.target.closest("[data-send]")) send(false);
      });
      renderCode(null, null);
      if (typeof block.initialPresetIndex === "number" && block.presets[block.initialPresetIndex]) {
        const p = block.presets[block.initialPresetIndex];
        grid.querySelector(`[data-ap="${block.initialPresetIndex}"]`)?.classList.add("active");
        grid.querySelector("[data-m]").value = p.method;
        grid.querySelector("[data-p]").value = p.path;
        send(true);
      }
      frag.appendChild(grid);
    }

    else if (block.type === "flag-builder") {
      const card = document.createElement("div");
      card.className = "card";
      let prevTokens = null;
      card.innerHTML = `
        ${(block.selects || []).length ? `<div style="display:flex; gap:12px; flex-wrap:wrap; margin-bottom:12px;">${block.selects.map(s => `<label style="font-size:0.82rem; display:flex; align-items:center; gap:6px;">${esc(s.label)}:<select class="select" data-fs="${esc(s.id)}">${s.options.map(o => `<option value="${esc(o.value)}">${esc(o.label)}</option>`).join("")}</select></label>`).join("")}</div>` : ""}
        <div class="grid-2" style="margin-bottom:12px;">
          ${block.flags.map(f => `<label class="flag-toggle"><input type="checkbox" data-ff="${esc(f.id)}" ${f.checked ? "checked" : ""} /><div><strong><code>${esc(f.flag)}</code></strong><div style="color:var(--text-muted); font-size:0.76rem;">${esc(f.desc)}</div></div></label>`).join("")}
        </div>
        <div class="code-box" style="margin-bottom:12px;"><button class="copy-btn" data-copy-text="">コピー</button><span data-vis></span></div>
        <div data-prev style="padding:11px 13px; border-radius:9px; background:var(--bg-elevated); border:1px solid var(--border); font-size:0.83rem;"></div>
      `;
      const update = (showDiff = false) => {
        const st = {};
        card.querySelectorAll("[data-fs]").forEach(el => st[el.dataset.fs] = el.value);
        card.querySelectorAll("[data-ff]").forEach(el => st[el.dataset.ff] = el.checked);
        const res = block.build(st);
        const prevSet = new Set(prevTokens || []);
        card.querySelector("[data-vis]").innerHTML = res.tokens.map((tok, i) => {
          const changed = showDiff && prevTokens && !prevSet.has(tok) && i >= 2;
          const colored = i === 0 ? `<span class="tok-fn">${esc(tok)}</span>` : tok.startsWith("--") ? `<span class="tok-prop">${esc(tok)}</span>` : tok.startsWith("./") ? `<span class="tok-str">${esc(tok)}</span>` : esc(tok);
          return `<span class="flag-token ${changed ? "flag-changed" : ""}">${colored}</span>`;
        }).join(" ");
        card.querySelector(".copy-btn").dataset.copyText = res.plain;
        card.querySelector("[data-prev]").innerHTML = res.previewHtml;
        prevTokens = [...res.tokens];
      };
      card.addEventListener("change", () => { update(true); markDone(chIdx); });
      update(false);
      frag.appendChild(card);
    }

    else if (block.type === "quiz") {
      const card = document.createElement("div");
      card.className = "card";
      const answered = new Map();
      card.innerHTML = `
        <div class="card-header"><span class="card-title">${uiIcon("quiz")}${esc(block.title || "クイズ")}</span><span data-score style="font-weight:700; font-family:var(--mono); font-size:0.84rem; color:var(--accent);">0 / ${block.questions.length}</span></div>
        <div data-qs></div>
        <div data-done style="display:none; padding:14px; border-radius:10px; background:rgba(52,211,153,0.12); border:1px solid var(--accent-green); text-align:center; margin-top:12px;"></div>
      `;
      const renderQs = () => {
        answered.clear();
        card.querySelector("[data-score]").textContent = `0 / ${block.questions.length}`;
        card.querySelector("[data-done]").style.display = "none";
        card.querySelector("[data-qs]").innerHTML = block.questions.map((item, qi) => `
          <div class="quiz-q" data-qi="${qi}">
            <div style="font-weight:700; font-size:0.9rem;">${item.q}</div>
            <div class="quiz-options">${item.options.map((opt, oi) => `<button class="quiz-opt" data-q="${qi}" data-o="${oi}">${opt}</button>`).join("")}</div>
            <div class="quiz-exp" data-exp="${qi}">${item.exp}</div>
          </div>
        `).join("");
      };
      card.addEventListener("click", (e) => {
        const btn = e.target.closest(".quiz-opt");
        if (!btn || btn.disabled) return;
        const qi = Number(btn.dataset.q), oi = Number(btn.dataset.o);
        const item = block.questions[qi];
        const box = card.querySelector(`.quiz-q[data-qi="${qi}"]`);
        box.querySelectorAll(".quiz-opt").forEach((b, idx) => {
          b.disabled = true;
          if (idx === item.ans) b.classList.add("correct");
          else if (idx === oi) b.classList.add("wrong");
        });
        box.querySelector(`[data-exp="${qi}"]`).style.display = "block";
        answered.set(qi, oi === item.ans);
        const score = [...answered.values()].filter(Boolean).length;
        card.querySelector("[data-score]").textContent = `${score} / ${block.questions.length}`;
        if (answered.size === block.questions.length) {
          const banner = card.querySelector("[data-done]");
          banner.style.display = "block";
          banner.innerHTML = `<div style="font-size:1.1rem; font-weight:800;">🎉 完了！ ${block.questions.length} 問中 ${score} 問正解</div>`;
          markDone(chIdx); launchConfetti();
        }
      });
      renderQs();
      resetHooks.push(renderQs);
      frag.appendChild(card);
    }

    else if (block.type === "checklist") {
      const grid = document.createElement("div");
      grid.className = "grid-2";
      grid.style.marginBottom = "18px";
      grid.innerHTML = block.cards.map(c => {
        const kind = WARN_TITLE.test(c.title) ? "warn" : HINT_TITLE.test(c.title) ? "hint" : "ok";
        return `
        <div class="card check-card check-${kind}" style="margin-bottom:0;">
          <h3>${uiIcon(kind)}${esc(c.title)}</h3>
          <ul class="point-list">${c.items.map(it => `<li><span>${it}</span></li>`).join("")}</ul>
        </div>
      `;
      }).join("");
      frag.appendChild(grid);
    }

    else if (block.type === "cheatsheet") {
      const card = document.createElement("div");
      card.className = "card";
      card.innerHTML = `
        <input class="input" data-q placeholder="キーワードで絞り込み..." style="width:100%; margin-bottom:12px;" />
        <div class="table-wrap" style="margin-bottom:0;">
          <table>
            <thead><tr><th>用途</th><th>${esc(block.leftHeader || "従来")}</th><th class="col-highlight">${esc(block.rightHeader || "コマンド")}</th></tr></thead>
            <tbody data-body></tbody>
          </table>
        </div>
      `;
      const renderRows = (q = "") => {
        const term = q.trim().toLowerCase();
        const list = block.rows.filter(r => r.some(c => c.toLowerCase().includes(term)));
        card.querySelector("[data-body]").innerHTML = list.map(([use, oldC, newC]) => `
          <tr><td>${esc(use)}</td><td style="font-family:var(--mono); color:var(--text-muted); font-size:0.8rem;">${esc(oldC)}</td><td class="col-highlight"><button class="chip" data-copy-text="${esc(newC)}">${esc(newC)}</button></td></tr>
        `).join("");
      };
      card.querySelector("[data-q]").addEventListener("input", (e) => renderRows(e.target.value));
      renderRows();
      frag.appendChild(card);
    }

    return frag;
  }

  // Header: the guide's logo, its kind / language / topic tags and a few related guides
  if (guideMeta) {
    const m = guideMeta;
    document.getElementById("brandLogo").innerHTML = iconTile(m.icon, m.kind.color, "icon-tile brand-tile");
    const strip = document.createElement("nav");
    strip.className = "guide-tags";
    strip.setAttribute("aria-label", "このガイドの分類と関連ガイド");
    strip.innerHTML = `<div class="guide-tags-row">`
      + `<a class="gtag gtag-kind" href="../index.html#kind=${encodeURIComponent(m.kind.key)}" title="${esc(m.kind.label)}の一覧へ">${iconTile(m.kind.icon, m.kind.color)}${esc(m.kind.label)}</a>`
      + m.langs.map(l => `<a class="gtag gtag-lang" href="${esc(l.href)}" title="${esc(l.label)} の${l.href.startsWith("../") ? "一覧" : "解説"}へ">${iconTile(l.icon, "#334155")}${esc(l.label)}</a>`).join("")
      + m.topics.map(t => `<a class="gtag gtag-topic" href="../index.html#topic=${encodeURIComponent(t)}" title="${esc(t)} の一覧へ">#${esc(t)}</a>`).join("")
      + `</div>`
      + (m.related.length ? `<div class="guide-tags-row guide-related"><span class="gtag-label">関連</span>${m.related.map(r => `<a class="gtag gtag-rel" href="${esc(r.href)}">${iconTile(r.icon, r.color)}${esc(r.title)}</a>`).join("")}</div>` : "");
    mainRoot.appendChild(strip);
  }

  // Mount all chapters
  cfg.chapters.forEach((ch, idx) => {
    const [kindIcon, kindLabel] = chapterKind(ch);
    const navBtn = document.createElement("button");
    navBtn.className = "nav-item";
    navBtn.innerHTML = `<span class="nav-num">${idx + 1}</span>${uiIcon(kindIcon, "ui-ico nav-ico")}<span>${esc(ch.navTitle)}</span>`;
    navBtn.title = kindLabel;
    navBtn.addEventListener("click", () => goToChapter(idx));
    sidebarNav.appendChild(navBtn);

    const sec = document.createElement("section");
    sec.className = "chapter";
    // Long leads get a calmer measure and a rule on the left (text itself untouched)
    const longLead = String(ch.leadHtml || "").replace(/<[^>]+>/g, "").length > 140;
    sec.innerHTML = `
      <div class="chapter-header">
        <div class="chapter-eyebrow">Chapter ${String(idx + 1).padStart(2, "0")} / ${String(totalChapters).padStart(2, "0")}<span class="chapter-kind">${uiIcon(kindIcon)}${kindLabel}</span></div>
        <h1>${ch.titleHtml}</h1>
        <p class="lead${longLead ? " lead-long" : ""}">${ch.leadHtml}</p>
      </div>
    `;
    (ch.blocks || []).forEach(block => sec.appendChild(renderBlock(block, idx)));

    const footer = document.createElement("div");
    footer.className = "chapter-footer";
    const isLast = idx === totalChapters - 1;
    const nextTitle = !isLast ? cfg.chapters[idx + 1].navTitle : "";
    footer.innerHTML = `
      ${idx > 0 ? `<button class="btn" data-prev>← 戻る</button>` : `<span style="font-size:0.8rem; color:var(--text-muted);">操作または「次へ」で完了</span>`}
      ${isLast ? `<button class="btn btn-success" data-finish>ガイド完了</button>` : `<button class="btn btn-primary" data-next>次へ：${esc(nextTitle)} →</button>`}
    `;
    footer.querySelector("[data-prev]")?.addEventListener("click", () => goToChapter(idx - 1));
    footer.querySelector("[data-next]")?.addEventListener("click", () => { markDone(idx); goToChapter(idx + 1); });
    footer.querySelector("[data-finish]")?.addEventListener("click", () => { markDone(idx); launchConfetti(); showToast("全チャプター完了！"); });
    sec.appendChild(footer);
    mainRoot.appendChild(sec);
  });

  document.getElementById("resetBtn").addEventListener("click", () => {
    state = defaultState();
    saveState(); applyTheme(); renderNav();
    resetHooks.forEach(fn => fn());
    showToast("進捗とデモをリセットしました");
  });

  renderNav();
})();

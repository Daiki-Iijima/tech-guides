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
  document.body.insertAdjacentHTML("afterbegin", `<div class="read-progress" id="readProgress" aria-hidden="true"></div>`);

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
    book: '<path d="M12 5v16"/><path d="M20.001 19A2 2 0 0022 17V5a2 2 0 00-1.999-2L16 3.002A5 5 0 0012 5a5 5 0 00-4-2H4a2 2 0 00-2 2v12a2 2 0 001.999 2H8a5 5 0 014 2 5 5 0 014-2z"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/>',
    moon: '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>',
    rotateCcw: '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/>',
    arrowLeft: '<path d="m12 19-7-7 7-7"/><path d="M19 12H5"/>',
    arrowRight: '<path d="M5 12h14"/><path d="m12 5 7 7-7 7"/>',
    arrowUp: '<path d="m5 12 7-7 7 7"/><path d="M12 19V5"/>',
    play: '<polygon points="6 3 20 12 6 21 6 3"/>',
    pause: '<rect x="6" y="4" width="4" height="16"/><rect x="14" y="4" width="4" height="16"/>',
    copy: '<rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
    checkSm: '<path d="M20 6 9 17l-5-5"/>',
    xSm: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
    trophy: '<path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6"/><path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18"/><path d="M4 22h16"/><path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22"/><path d="M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22"/><path d="M18 2H6v7a6 6 0 0 0 12 0V2Z"/>',
    trash: '<path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/>',
    sparkles: '<path d="M11.017 2.814a1 1 0 0 1 1.966 0l1.051 5.558a2 2 0 0 0 1.594 1.594l5.558 1.051a1 1 0 0 1 0 1.966l-5.558 1.051a2 2 0 0 0-1.594 1.594l-1.051 5.558a1 1 0 0 1-1.966 0l-1.051-5.558a2 2 0 0 0-1.594-1.594l-5.558-1.051a1 1 0 0 1 0-1.966l5.558-1.051a2 2 0 0 0 1.594-1.594z"/>',
    info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/>',
    monitor: '<rect width="20" height="14" x="2" y="3" rx="2"/><line x1="8" x2="16" y1="21" y2="21"/><line x1="12" x2="12" y1="17" y2="21"/>',
    server: '<rect width="20" height="8" x="2" y="2" rx="2" ry="2"/><rect width="20" height="8" x="2" y="14" rx="2" ry="2"/><line x1="6" x2="6.01" y1="6" y2="6"/><line x1="6" x2="6.01" y1="18" y2="18"/>',
    database: '<ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M3 5V19A9 3 0 0 0 21 19V5"/><path d="M3 12A9 3 0 0 0 21 12"/>',
    cpu: '<rect width="16" height="16" x="4" y="4" rx="2"/><rect width="6" height="6" x="9" y="9" rx="1"/><path d="M15 2v2"/><path d="M15 20v2"/><path d="M2 15h2"/><path d="M2 9h2"/><path d="M20 15h2"/><path d="M20 9h2"/><path d="M9 2v2"/><path d="M9 20v2"/>',
    lock: '<rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
    shield: '<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/>',
    fileCode: '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="m10 13-2 2 2 2"/><path d="m14 17 2-2-2-2"/>',
    network: '<rect x="16" y="16" width="6" height="6" rx="1"/><rect x="2" y="16" width="6" height="6" rx="1"/><rect x="9" y="2" width="6" height="6" rx="1"/><path d="M5 16v-3a1 1 0 0 1 1-1h12a1 1 0 0 1 1 1v3"/><path d="M12 12V8"/>',
    workflow: '<rect width="8" height="8" x="3" y="3" rx="2"/><path d="M7 11v4a2 2 0 0 0 2 2h4"/><rect width="8" height="8" x="13" y="13" rx="2"/>',
    hammer: '<path d="m15 12-8.373 8.373a1 1 0 1 1-3-3L12 9"/><path d="m18 15 4-4"/><path d="m21.5 11.5-1.914-1.914A2 2 0 0 1 19 8.172V7l-2.26-2.26a6 6 0 0 0-4.202-1.756L9 2.96l.92.82A6.18 6.18 0 0 1 12 8.4V10l2 2h1.172a2 2 0 0 1 1.414.586L18.5 14.5"/>',
    user: '<path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>',
    box: '<path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/><path d="m3.3 7 8.7 5 8.7-5"/><path d="M12 22V12"/>',
    gitBranch: '<line x1="6" x2="6" y1="3" y2="15"/><circle cx="18" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M18 9a9 9 0 0 1-9 9"/>',
    layers: '<path d="m12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83Z"/><path d="m22 17.65-9.17 4.16a2 2 0 0 1-1.66 0L2 17.65"/><path d="m22 12.65-9.17 4.16a2 2 0 0 1-1.66 0L2 12.65"/>',
    zap: '<path d="M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z"/>',
    globe: '<circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20"/><path d="M2 12h20"/>',
    slides: '<rect width="20" height="14" x="2" y="3" rx="2"/><path d="M8 21h8"/><path d="M12 17v4"/><polygon points="10 7.5 15 10 10 12.5 10 7.5"/>',
    maximize: '<path d="M8 3H5a2 2 0 0 0-2 2v3"/><path d="M21 8V5a2 2 0 0 0-2-2h-3"/><path d="M3 16v3a2 2 0 0 0 2 2h3"/><path d="M16 21h3a2 2 0 0 0 2-2v-3"/>',
    volume2: '<path d="M11 4.702a.705.705 0 0 0-1.203-.498L6.413 7.587A1.4 1.4 0 0 1 5.416 8H3a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2.416a1.4 1.4 0 0 1 .997.413l3.383 3.384A.705.705 0 0 0 11 19.298z"/><path d="M16 9a5 5 0 0 1 0 6"/><path d="M19.364 18.364a9 9 0 0 0 0-12.728"/>',
    volumeX: '<path d="M11 4.702a.705.705 0 0 0-1.203-.498L6.413 7.587A1.4 1.4 0 0 1 5.416 8H3a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2.416a1.4 1.4 0 0 1 .997.413l3.383 3.384A.705.705 0 0 0 11 19.298z"/><line x1="22" x2="16" y1="9" y2="15"/><line x1="16" x2="22" y1="9" y2="15"/>',
    video: '<path d="m16 13 5.223 3.482a.5.5 0 0 0 .777-.416V7.87a.5.5 0 0 0-.752-.432L16 10.5"/><rect x="2" y="6" width="14" height="12" rx="2"/>'
  };
  const uiIcon = (k, cls = "ui-ico") => `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${UI_ICONS[k] || UI_ICONS.sparkles}</svg>`;
  // Pick a contextual Lucide icon from Japanese / English concept labels (used in diagrams and pillars)
  function inferConceptIcon(text) {
    const s = String(text || "").toLowerCase();
    if (/エラー.*(?:ゼロ|なし|無く|防ぐ|防止)|安全/.test(s)) return "shield";
    if (/エラー|例外|失敗|警告|404|500|バグ|panic|error/.test(s)) return "warn";
    if (/認証|暗号|鍵|jwt|oauth|tls|ssl|ssh|署名|パスワード|ハッシュ|hash|secret|token|cookie/.test(s)) return "lock";
    if (/権限|セキュリティ|ガード|検証|バリデ|validate|schema|guard|firewall|acl|cors/.test(s)) return "shield";
    if (/db|sql|テーブル|データべ|データベ|永続|ストレージ|ディスク|model|orm|redis|キャッシュ|cache|sqlite|postgres|mongo|repo|リポジトリ/.test(s)) return "database";
    if (/ブラウザ|画面|ui|dom|html|css|view|ビュー|コンポーネント|レンダ|クライアント|client|browser|app/.test(s)) return "monitor";
    if (/サーバー|server|api|endpoint|エンドポイント|ハンドラ|handler|wsgi|asgi|controller|コントローラ|worker|ワーカー/.test(s)) return "server";
    if (/http|dns|url|web|リクエスト|request|レスポンス|response|fetch|通信|tcp|udp|socket|grpc/.test(s)) return "globe";
    if (/ネットワーク|パケット|ルーティング|ルート|route|router|proxy|プロキシ|分散|ノード|クラスタ|cluster/.test(s)) return "network";
    if (/cpu|メモリ|memory|ram|スタック|ヒープ|レジスタ|カーネル|kernel|os|プロセス|スレッド|並列|並行|jit|vm|ランタイム/.test(s)) return "cpu";
    if (/git|commit|コミット|ブランチ|branch|マージ|merge|tree|blob|差分|diff/.test(s)) return "gitBranch";
    if (/コンテナ|docker|pod|image|パッケージ|package|モジュール|module|npm|cargo|pip|crate/.test(s)) return "box";
    if (/ビルド|コンパイル|compile|build|バンドル|bundle|生成|generate|ast|構文|パーサ|parser|型|type/.test(s)) return "hammer";
    if (/ターミナル|cli|コマンド|command|シェル|shell|bash|zsh|スクリプト/.test(s)) return "term";
    if (/テスト|test|spec|lint|整形|format|チェック|check/.test(s)) return "check";
    if (/ミドルウェア|middleware|層|レイヤ|layer|プラグイン|plugin|フック|hook|フィルター|filter|スタック/.test(s)) return "layers";
    if (/イベント|event|キュー|queue|ストリーム|stream|シグナル|signal|状態|state|store|非同期|async|reactive|pub/.test(s)) return "zap";
    if (/ユーザー|user|入力|input|フォーム|form|操作/.test(s)) return "user";
    if (/設定|config|env|ini|toml|yaml|json|ファイル|file|ソース|コード|code|テンプレート/.test(s)) return "fileCode";
    return "workflow";
  }
  document.querySelector(".topbar")?.insertAdjacentHTML("afterbegin", `<a class="back-link" href="../index.html">${uiIcon("arrowLeft")}<span>一覧へ</span></a>`);
  const resetBtnEl = document.getElementById("resetBtn");
  if (resetBtnEl) resetBtnEl.innerHTML = `${uiIcon("rotateCcw")}<span class="btn-label"> リセット</span>`;
  // block type -> [icon, label]; a chapter takes the kind of its most hands-on block (CHAPTER_KIND order)
  const BLOCK_KIND = {
    "comparison-table": ["table", "比較表"], benchmark: ["bench", "ベンチマーク"], pillars: ["grid", "概要"], install: ["install", "インストール"],
    "vsc-workbench": ["term", "ターミナル"], "code-playground": ["code", "プレイグラウンド"], "code-compare": ["compare", "コード比較"],
    "api-tester": ["api", "API テスター"], "flag-builder": ["flags", "オプション組み立て"], quiz: ["quiz", "クイズ"],
    checklist: ["check", "チェックリスト"], cheatsheet: ["sheet", "早見表"], diagram: ["diagram", "図解"], "slide-deck": ["slides", "スライド解説"]
  };
  const CHAPTER_KIND = ["quiz", "slide-deck", "vsc-workbench", "api-tester", "code-playground", "flag-builder", "benchmark", "code-compare", "cheatsheet", "diagram", "pillars", "comparison-table", "install", "checklist"];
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
      ? `${uiIcon("sun")}<span class="btn-label"> ライト</span>`
      : `${uiIcon("moon")}<span class="btn-label"> ダーク</span>`;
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
  function markDone(i) {
    if (!state.done[i]) {
      state.done[i] = true; saveState(); renderNav();
      const btn = sidebarNav.querySelectorAll(".nav-item")[i];
      if (btn) { btn.classList.remove("just-done"); void btn.offsetWidth; btn.classList.add("just-done"); }
    }
  }

  function makeHeading(block) {
    if (!block.heading) return null;
    const h2 = document.createElement("h2");
    const icon = BLOCK_KIND[block.type] ? uiIcon(BLOCK_KIND[block.type][0], "ui-ico block-ico") : "";
    if (block.tag) h2.innerHTML = `${icon}<span class="section-tag ${block.tag.kind || ""}">${esc(block.tag.text)}</span> ${block.heading}`;
    else h2.innerHTML = icon + block.heading;
    return h2;
  }

  // Copy button delegation with inline icon/label feedback
  document.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-copy-text]");
    if (!btn) return;
    navigator.clipboard?.writeText(btn.dataset.copyText).then(() => {
      showToast("コピーしました");
      if (btn.classList.contains("copy-btn")) {
        if (!btn.dataset.origHtml) btn.dataset.origHtml = btn.innerHTML;
        btn.classList.add("copied");
        btn.innerHTML = `${uiIcon("checkSm")}<span>コピー済み</span>`;
        clearTimeout(btn._copyT);
        btn._copyT = setTimeout(() => { btn.classList.remove("copied"); btn.innerHTML = btn.dataset.origHtml; }, 1600);
      }
    }).catch(() => showToast("コピーに失敗しました"));
  });
  const flashEl = (el) => { if (!el) return; el.classList.remove("is-updated"); void el.offsetWidth; el.classList.add("is-updated"); };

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

    if (block.type === "slide-deck") {
      const slides = block.slides || [];
      const deck = document.createElement("section");
      deck.className = "slide-deck";
      deck.setAttribute("tabindex", "0");
      deck.setAttribute("aria-label", block.title || "スライド動画風解説");

      const doodlesSvg = `<svg class="sd-doodles" viewBox="0 0 960 440" preserveAspectRatio="none" aria-hidden="true">
        <path d="M310 18 l9 14 16 4 -11 12 2 16 -15-7 -14 8 2-16 -12-11 16-4z" fill="#fde047" stroke="#94a3b8" stroke-width="2" stroke-linejoin="round"/>
        <path d="M565 24 q12 -14 24 0 t24 0 t24 0" fill="none" stroke="#f9a8d4" stroke-width="4" stroke-linecap="round"/>
        <path d="M350 416 q11 -12 22 0 t22 0 t22 0" fill="none" stroke="#f9a8d4" stroke-width="4" stroke-linecap="round"/>
        <path d="M28 158 l11 18 19 8 -19 8 -11 18 -8-18 -19-8 19-8z" fill="#fbcfe8" stroke="#94a3b8" stroke-width="2" stroke-linejoin="round"/>
        <circle cx="34" cy="306" r="15" fill="#fef08a" stroke="#94a3b8" stroke-width="2"/>
        <circle cx="928" cy="196" r="18" fill="none" stroke="#94a3b8" stroke-width="3"/><circle cx="928" cy="196" r="9" fill="none" stroke="#94a3b8" stroke-width="2.5"/>
        <polygon points="920,305 944,335 908,342" fill="none" stroke="#cbd5e1" stroke-width="3" stroke-linejoin="round"/>
        <path d="M620 406 h14 v-14 h10 v14 h14 v10 h-14 v14 h-10 v-14 h-14z" fill="none" stroke="#94a3b8" stroke-width="2.2" stroke-linejoin="round"/>
      </svg>`;

      const hasVideo = Boolean(block.videoSrc);
      const canSpeak = "speechSynthesis" in window;
      deck.innerHTML = `
        <div class="sd-topbar">
          <div class="sd-topbar-left">
            <span class="sd-pill-live">${uiIcon(hasVideo ? "video" : "slides")}<span>${hasVideo ? "VIDEO & SLIDE" : "SLIDE SHOW"}</span></span>
            <span class="sd-topbar-title">${esc(block.title || "スライドでわかる仕組み")}</span>
          </div>
          <div class="sd-topbar-actions">
            ${hasVideo ? `<div class="sd-mode-switch" role="tablist">
              <button type="button" class="sd-mode-btn active" data-sd-mode="video" role="tab" aria-selected="true">${uiIcon("video")}<span>解説動画（音声付き）</span></button>
              <button type="button" class="sd-mode-btn" data-sd-mode="slides" role="tab" aria-selected="false">${uiIcon("slides")}<span>対話スライド</span></button>
            </div>` : ""}
            <span class="sd-slide-only-ctrls" style="display:${hasVideo ? "none" : "inline-flex"}; gap:6px; align-items:center;">
              ${canSpeak ? `<button type="button" class="sd-ctrl-btn" data-sd-tts title="ブラウザ読み上げのオン/オフ">${uiIcon("volumeX")}<span>読み上げ OFF</span></button>` : ""}
              <button type="button" class="sd-ctrl-btn" data-sd-fs title="全画面で表示">${uiIcon("maximize")}<span>全画面</span></button>
              <button type="button" class="sd-ctrl-btn primary" data-sd-play>${uiIcon("play")}<span>自動再生</span></button>
            </span>
          </div>
        </div>
        ${hasVideo ? `<div data-sd-video-pane>
          <div class="sd-video-wrap">
            <div class="sd-video-frame">
              <video class="sd-video-el" data-sd-video controls playsinline preload="metadata" src="${esc(block.videoSrc)}"></video>
            </div>
          </div>
          <div class="sd-video-bar">
            <span>ナレーション音声付きのスライド解説動画です。自分のペースで 1 コマずつ確認したいときは右上の「対話スライド」へ切り替えられます。</span>
            <span class="sd-speed-group">
              <span style="font-size:0.72rem; font-weight:700;">再生速度:</span>
              <button type="button" class="sd-ctrl-btn active" data-sd-rate="1">1x</button>
              <button type="button" class="sd-ctrl-btn" data-sd-rate="1.25">1.25x</button>
              <button type="button" class="sd-ctrl-btn" data-sd-rate="1.5">1.5x</button>
            </span>
          </div>
        </div>` : ""}
        <div data-sd-slides-pane style="display:${hasVideo ? "none" : "block"};">
          <div class="sd-stage-frame">
            <div class="sd-board" data-sd-board title="クリックすると次のステップへ進みます">
              ${doodlesSvg}
              <div data-sd-canvas></div>
              <div class="sd-slide-dots" data-sd-dots></div>
            </div>
          </div>
          <div class="sd-narrator">
            <div class="sd-nar-row">
              <span class="sd-nar-badge" data-sd-badge>1 / ${slides.length}</span>
              <div class="sd-nar-text" data-sd-nar></div>
            </div>
            <div class="sd-beat-bar"><div class="sd-beat-fill" data-sd-prog></div></div>
            <div class="sd-footer">
              <div class="sd-slide-tabs" data-sd-tabs></div>
              <div class="sd-nav-group">
                <button type="button" class="sd-ctrl-btn" data-sd-prev>${uiIcon("arrowLeft")}<span>前へ</span></button>
                <button type="button" class="sd-ctrl-btn primary" data-sd-next><span>次へ</span>${uiIcon("arrowRight")}</button>
              </div>
            </div>
          </div>
        </div>
      `;

      let sIdx = 0, bIdx = 0, playing = false, ttsOn = false, timer = null;
      const canvas = deck.querySelector("[data-sd-canvas]");
      const dotsEl = deck.querySelector("[data-sd-dots]");
      const tabsEl = deck.querySelector("[data-sd-tabs]");
      const badgeEl = deck.querySelector("[data-sd-badge]");
      const narEl = deck.querySelector("[data-sd-nar]");
      const progEl = deck.querySelector("[data-sd-prog]");
      const playBtn = deck.querySelector("[data-sd-play]");
      const ttsBtn = deck.querySelector("[data-sd-tts]");
      const videoEl = deck.querySelector("[data-sd-video]");
      const videoPane = deck.querySelector("[data-sd-video-pane]");
      const slidesPane = deck.querySelector("[data-sd-slides-pane]");
      const slideOnlyCtrls = deck.querySelector(".sd-slide-only-ctrls");
      videoEl?.addEventListener("ended", () => markDone(chIdx));

      const totalBeatsOf = (sl) => Math.max(1, (sl.beats || []).length);
      const totalAllBeats = slides.reduce((sum, sl) => sum + totalBeatsOf(sl), 0);
      const flatBeatIndex = () => slides.slice(0, sIdx).reduce((sum, sl) => sum + totalBeatsOf(sl), 0) + bIdx;

      // ムーザルちゃんねる風の太線・デュオトーン図解イラストアイコン（スライド専用）
      const SD_ICONS = {
        fileCode: `<svg viewBox="0 0 40 40" fill="none"><path d="M9 5h15l8 8v22a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Z" fill="#fff" stroke="#18181b" stroke-width="2.4" stroke-linejoin="round"/><path d="M24 5v8h8" fill="#fde047" stroke="#18181b" stroke-width="2.4" stroke-linejoin="round"/><rect x="11" y="10" width="9" height="4" rx="2" fill="#f45ca3"/><path d="M16 21l-4 4 4 4M24 21l4 4-4 4M21.5 19.5l-3 11" stroke="#18181b" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
        hammer: `<svg viewBox="0 0 40 40" fill="none"><circle cx="20" cy="20" r="11" fill="#fde047" stroke="#18181b" stroke-width="2.4"/><path d="M20 4v5M20 31v5M4 20h5M31 20h5M8.7 8.7l3.5 3.5M27.8 27.8l3.5 3.5M31.3 8.7l-3.5 3.5M12.2 27.8l-3.5 3.5" stroke="#18181b" stroke-width="3" stroke-linecap="round"/><circle cx="20" cy="20" r="5" fill="#fff" stroke="#18181b" stroke-width="2.4"/><circle cx="20" cy="20" r="2" fill="#f45ca3"/></svg>`,
        cpu: `<svg viewBox="0 0 40 40" fill="none"><path d="M14 4v5M20 4v5M26 4v5M14 31v5M20 31v5M26 31v5M4 14h5M4 20h5M4 26h5M31 14h5M31 20h5M31 26h5" stroke="#18181b" stroke-width="2.4" stroke-linecap="round"/><rect x="9" y="9" width="22" height="22" rx="4" fill="#fff" stroke="#18181b" stroke-width="2.4"/><rect x="14" y="14" width="12" height="12" rx="2.5" fill="#e8ff47" stroke="#18181b" stroke-width="2.2"/><circle cx="20" cy="20" r="2.2" fill="#18181b"/></svg>`,
        zap: `<svg viewBox="0 0 40 40" fill="none"><path d="M22.5 4L8 22.5h10.5L16.5 36L32 17.5H21.5L22.5 4Z" fill="#fde047" stroke="#18181b" stroke-width="2.4" stroke-linejoin="round"/><circle cx="32" cy="8" r="2.6" fill="#f45ca3" stroke="#18181b" stroke-width="1.6"/></svg>`,
        server: `<svg viewBox="0 0 40 40" fill="none"><rect x="6" y="5" width="28" height="9" rx="3" fill="#fff" stroke="#18181b" stroke-width="2.3"/><rect x="6" y="16" width="28" height="9" rx="3" fill="#fef9c3" stroke="#18181b" stroke-width="2.3"/><rect x="6" y="27" width="28" height="9" rx="3" fill="#fff" stroke="#18181b" stroke-width="2.3"/><circle cx="11.5" cy="9.5" r="2" fill="#f45ca3"/><circle cx="11.5" cy="20.5" r="2" fill="#16a34a"/><circle cx="11.5" cy="31.5" r="2" fill="#38bdf8"/><path d="M18 9.5h11M18 20.5h11M18 31.5h11" stroke="#18181b" stroke-width="2.2" stroke-linecap="round"/></svg>`,
        shield: `<svg viewBox="0 0 40 40" fill="none"><path d="M20 4l13 5v10c0 8.5-5.5 14-13 17-7.5-3-13-8.5-13-17V9l13-5Z" fill="#e8ff47" stroke="#18181b" stroke-width="2.4" stroke-linejoin="round"/><path d="M14 20.5l4.2 4.2L27 16" stroke="#18181b" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
        database: `<svg viewBox="0 0 40 40" fill="none"><ellipse cx="20" cy="10" rx="13" ry="5" fill="#fde047" stroke="#18181b" stroke-width="2.3"/><path d="M7 10v20c0 2.8 5.8 5 13 5s13-2.2 13-5V10" fill="#dbeafe" stroke="#18181b" stroke-width="2.3"/><path d="M7 17c0 2.8 5.8 5 13 5s13-2.2 13-5M7 24c0 2.8 5.8 5 13 5s13-2.2 13-5" stroke="#18181b" stroke-width="2.2"/><ellipse cx="20" cy="10" rx="13" ry="5" fill="#fde047" stroke="#18181b" stroke-width="2.3"/></svg>`,
        layers: `<svg viewBox="0 0 40 40" fill="none"><path d="M20 26L6 19l14-7 14 7-14 7Z" transform="translate(0,7)" fill="#bfdbfe" stroke="#18181b" stroke-width="2.2" stroke-linejoin="round"/><path d="M20 26L6 19l14-7 14 7-14 7Z" transform="translate(0,0)" fill="#fde047" stroke="#18181b" stroke-width="2.2" stroke-linejoin="round"/><path d="M20 19L6 12l14-7 14 7-14 7Z" fill="#f45ca3" stroke="#18181b" stroke-width="2.2" stroke-linejoin="round"/></svg>`,
        warn: `<svg viewBox="0 0 40 40" fill="none"><path d="M20 5L35 33H5L20 5Z" fill="#fde047" stroke="#18181b" stroke-width="2.5" stroke-linejoin="round"/><path d="M20 15v9" stroke="#18181b" stroke-width="3" stroke-linecap="round"/><circle cx="20" cy="28.5" r="1.9" fill="#18181b"/></svg>`,
        token: `<svg viewBox="0 0 40 40" fill="none"><rect x="4" y="9" width="32" height="22" rx="5" fill="#fde047" stroke="#18181b" stroke-width="2.4"/><circle cx="13" cy="20" r="4" fill="#fff" stroke="#18181b" stroke-width="2"/><path d="M21 17h10M21 23h7" stroke="#18181b" stroke-width="2.4" stroke-linecap="round"/><circle cx="31" cy="25" r="5" fill="#86efac" stroke="#18181b" stroke-width="2"/><path d="M28.8 25l1.6 1.6 3-3" stroke="#18181b" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
        box: `<svg viewBox="0 0 40 40" fill="none"><path d="M20 4.5L33.5 11.8L20 19.2L6.5 11.8Z" fill="#fef9c3" stroke="#18181b" stroke-width="2.2" stroke-linejoin="round"/><path d="M6.5 11.8L20 19.2V35L6.5 27.6Z" fill="#fde047" stroke="#18181b" stroke-width="2.2" stroke-linejoin="round"/><path d="M33.5 11.8L20 19.2V35L33.5 27.6Z" fill="#fb923c" stroke="#18181b" stroke-width="2.2" stroke-linejoin="round"/><path d="M13.2 8.2L26.8 15.5" stroke="#18181b" stroke-width="2" stroke-linecap="round"/></svg>`,
        link: `<svg viewBox="0 0 40 40" fill="none"><circle cx="12" cy="20" r="6" fill="#fbcfe8" stroke="#18181b" stroke-width="2.4"/><circle cx="29" cy="20" r="6" fill="#f45ca3" stroke="#18181b" stroke-width="2.4"/><path d="M18 20h5M21 16.5L24.5 20 21 23.5" stroke="#18181b" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
        gem: `<svg viewBox="0 0 40 40" fill="none"><path d="M11 8h18l6 9-15 18L5 17l6-9Z" fill="#86efac" stroke="#18181b" stroke-width="2.4" stroke-linejoin="round"/><path d="M5 17h30M11 8l4 9 5 18 5-18 4-9" stroke="#18181b" stroke-width="2" stroke-linejoin="round"/></svg>`,
        check: `<svg viewBox="0 0 40 40" fill="none"><circle cx="20" cy="20" r="14" fill="#86efac" stroke="#18181b" stroke-width="2.4"/><path d="M13 20.5l4.8 4.8L27.5 15" stroke="#18181b" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
        laptop: `<svg viewBox="0 0 40 40" fill="none"><rect x="7" y="8" width="26" height="17" rx="3" fill="#dbeafe" stroke="#18181b" stroke-width="2.3"/><path d="M14 14l-3 2.5 3 2.5M26 14l3 2.5-3 2.5M21.5 13l-3 7" stroke="#18181b" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><path d="M4 27h32l-2.5 5H6.5L4 27Z" fill="#fde047" stroke="#18181b" stroke-width="2.3" stroke-linejoin="round"/></svg>`,
        cloud: `<svg viewBox="0 0 40 40" fill="none"><path d="M11 30h19a7 7 0 0 0 1.4-13.8A9 9 0 0 0 14 13.5 6.5 6.5 0 0 0 11 30Z" fill="#fef08a" stroke="#18181b" stroke-width="2.4" stroke-linejoin="round"/><path d="M15 23h10M20 18v10" stroke="#f45ca3" stroke-width="2.5" stroke-linecap="round"/></svg>`
      };
      const sdIcon = (name) => `<span class="sd-emblem" aria-hidden="true">${SD_ICONS[name] || SD_ICONS.layers}</span>`;

      function renderSlideBody(sl, beat) {
        const beats = sl.beats || [];
        const b = beats[beat] || {};
        const showAll = Boolean(b.showAll);
        const focus = b.focus; // index or array of indices
        const isFocused = (i) => Array.isArray(focus) ? focus.includes(i) : focus === i;
        const itemState = (i, revealedUpTo) => {
          if (showAll) return "is-all";
          if (isFocused(i)) return "is-focus";
          if (typeof revealedUpTo === "number" && i > revealedUpTo) return "is-hidden";
          return "is-dim";
        };
        const kickerHtml = sl.kicker ? `<div class="sd-kicker">${esc(sl.kicker)}</div>` : "";
        const headingHtml = `<h3 class="sd-heading">${sl.title}</h3>`;
        const conclusionHtml = sl.conclusion
          ? `<div class="sd-conclusion ${b.showConclusion ? "shown" : ""}">
               <span class="sd-conclusion-lead">${esc(sl.conclusion.lead)} ${uiIcon("arrowRight")}</span>
               <span class="sd-conclusion-pill">${sl.conclusion.pill}</span>
             </div>`
          : "";
        const footnoteHtml = sl.footnote ? `<div class="sd-footnote">${sl.footnote}</div>` : "";

        if (sl.layout === "compare-rows") {
          const rows = sl.rows || [];
          const revealed = b.revealed ?? (showAll ? rows.length - 1 : (typeof focus === "number" ? focus : rows.length - 1));
          return `<div class="sd-card">
            ${kickerHtml}${headingHtml}
            <div class="sd-cmp-head">
              <div></div>
              <div class="sd-col-title"><span class="sd-col-ico">${sdIcon(sl.leftIcon || "token")}</span><span>${esc(sl.leftHeader || "")}</span></div>
              <div></div>
              <div class="sd-col-title"><span class="sd-col-ico alt">${sdIcon(sl.rightIcon || "server")}</span><span>${esc(sl.rightHeader || "")}</span></div>
            </div>
            <div class="sd-cmp-rows">
              ${rows.map((r, i) => {
                const st = itemState(i, revealed);
                const markShown = showAll || i <= revealed;
                const leftCls = r.leftStyle === "pink" && (showAll || isFocused(i)) ? "pink" : r.leftStyle === "yellow" ? "yellow" : "";
                const rightCls = r.rightStyle || "slate";
                return `<div class="sd-cmp-row sd-step-item ${st}">
                  <div class="sd-cmp-q"><span class="sd-num-circle">${i + 1}</span><span>${r.question}</span></div>
                  <div class="sd-pill ${leftCls}">${r.left}</div>
                  <div class="sd-conn"><span class="sd-mark ${r.bad ? "bad" : ""} ${markShown ? "shown" : ""}">${r.mark || "✓"}</span></div>
                  <div class="sd-pill ${rightCls}">${r.right}</div>
                </div>`;
              }).join("")}
            </div>
            ${conclusionHtml}${footnoteHtml}
          </div>`;
        }

        if (sl.layout === "gate-funnel") {
          const gates = sl.gates || ["1", "2", "3"];
          const cases = sl.cases || [];
          const revealed = b.revealed ?? (showAll ? cases.length - 1 : (typeof focus === "number" ? focus : 0));
          // Exact shared percentages for header pills, vertical barrier lines, and beam stops
          const gatePos = [26, 56, 86];
          const stopPct = { 1: gatePos[0], 2: gatePos[1], 3: gatePos[2], pass: 100 };
          return `<div class="sd-card sd-card-open">
            ${kickerHtml}${headingHtml}
            <div class="sd-funnel-wrap">
              <div class="sd-funnel-headers">
                <div></div>
                <div class="sd-funnel-axis">
                  ${gates.map((g, idx) => `<span class="sd-gate-pill" style="left:${gatePos[idx] ?? 50}%">${esc(g)}</span>`).join("")}
                </div>
                <div></div>
              </div>
              <div class="sd-funnel-body">
                <div class="sd-funnel-lines">
                  <div></div>
                  <div class="sd-funnel-axis">
                    ${gatePos.map(pos => `<span class="sd-gate-line" style="left:${pos}%"></span>`).join("")}
                  </div>
                  <div></div>
                </div>
                ${cases.map((c, i) => {
                  const st = itemState(i, revealed);
                  const activeBeam = showAll || i <= revealed;
                  const isPass = c.stopAt === "pass";
                  const pct = stopPct[c.stopAt] ?? gatePos[0];
                  const w = activeBeam ? `${pct}%` : "0%";
                  const cleanBadge = String(c.badge || (isPass ? "✓ 通過" : "ここで停止")).replace(/^[✕✖]\s*/, "");
                  return `<div class="sd-funnel-row sd-step-item ${st} ${isPass ? "is-pass" : ""}">
                    <div class="sd-funnel-label">${c.label}</div>
                    <div class="sd-funnel-track">
                      <span class="sd-funnel-beam" style="width:${w}"></span>
                      ${!isPass ? `<span class="sd-funnel-hit ${activeBeam ? "shown" : ""}" style="left:${pct}%">✕</span>` : ""}
                      <span class="sd-funnel-stop ${isPass ? "ok" : ""} ${activeBeam ? "shown" : ""}" style="${isPass ? "right:6px" : `right:calc(${100 - pct}% + 15px)`}">${esc(cleanBadge)}</span>
                    </div>
                    <div class="sd-funnel-goal">${i === cases.length - 1 ? `<div class="sd-goal-box">${sdIcon(sl.goalIcon || "server")}</div><span>${esc(sl.goalLabel || "実行")}</span>` : ""}</div>
                  </div>`;
                }).join("")}
              </div>
            </div>
            ${conclusionHtml}${footnoteHtml}
          </div>`;
        }

        if (sl.layout === "memory-split") {
          const cards = sl.cards || [];
          const revealed = b.revealed ?? (showAll ? cards.length - 1 : (typeof focus === "number" ? focus : 0));
          return `<div class="sd-card">
            ${kickerHtml}${headingHtml}
            <div class="sd-mem-grid">
              ${cards.map((c, i) => {
                const memIco = c.icon || (i === 0 ? "box" : i === 1 ? "link" : "gem");
                return `
                <div class="sd-mem-card sd-step-item ${itemState(i, revealed)}">
                  <div class="sd-mem-head">
                    <span class="sd-mem-head-l">${sdIcon(memIco)}<span class="sd-mem-tag ${c.tagStyle || ""}">${esc(c.tag)}</span></span>
                    <span class="sd-mem-sub">${esc(c.sub)}</span>
                  </div>
                  <div class="sd-mem-boxes">
                    ${(c.slots || []).map((slot, sI) => `<div class="sd-mem-slot ${slot.style || ""}" style="--slot-i:${sI}"><span>${slot.left}</span><span>${slot.right}</span></div>`).join("")}
                  </div>
                  <div class="sd-mem-note">${String(c.note || "").replace(/。(?=[^\s<])/g, "。<br>")}</div>
                </div>`;
              }).join("")}
            </div>
            ${conclusionHtml}${footnoteHtml}
          </div>`;
        }

        if (sl.layout === "pipeline-flow") {
          const steps = sl.steps || [];
          const revealed = b.revealed ?? (showAll ? steps.length - 1 : (typeof focus === "number" ? focus : 0));
          return `<div class="sd-card">
            ${kickerHtml}${headingHtml}
            <div class="sd-pipe-row">
              ${steps.map((st, i) => {
                const arrow = i ? `<div class="sd-pipe-arrow"><span>${esc(sl.arrows?.[i - 1] || "")}</span>${uiIcon("arrowRight")}</div>` : "";
                return arrow + `<div class="sd-pipe-node sd-step-item ${itemState(i, revealed)}">
                  <span class="sd-pipe-ico">${sdIcon(st.icon || inferConceptIcon(st.label))}</span>
                  <div class="sd-pipe-lbl">${st.label}</div>
                  <div class="sd-pipe-sub">${st.sub || ""}</div>
                  ${st.chip ? `<span class="sd-pipe-chip">${esc(st.chip)}</span>` : ""}
                </div>`;
              }).join("")}
            </div>
            ${conclusionHtml}${footnoteHtml}
          </div>`;
        }

        if (sl.layout === "timeline-lanes") {
          const lanes = sl.lanes || [];
          const revealed = b.revealed ?? (showAll ? lanes.length - 1 : (typeof focus === "number" ? focus : 0));
          const ticks = sl.ticks || ["0ms", "100ms", "200ms", "300ms"];
          const laneTotals = lanes.map(ln => (ln.segments || []).reduce((a, s) => a + (Number(s.flex) || 1), 0) || 1);
          const maxLaneFlex = Math.max(1, ...laneTotals);
          return `<div class="sd-card">
            ${kickerHtml}${headingHtml}
            <div class="sd-time-ruler">
              <div class="sd-time-ticks">${ticks.map((t, ti) => {
                const pct = ticks.length > 1 ? (ti / (ticks.length - 1)) * 100 : 0;
                const align = ti === 0 ? "is-start" : ti === ticks.length - 1 ? "is-end" : "";
                return `<span class="sd-time-tick ${align}" style="left:${pct.toFixed(2)}%">${esc(t)}</span>`;
              }).join("")}</div>
            </div>
            <div class="sd-lanes">
              ${lanes.map((ln, i) => {
                const segs = ln.segments || [];
                const totalFlex = laneTotals[i] || 1;
                const activeFlex = segs.filter(s => (s.kind || "work") !== "saved").reduce((a, s) => a + (Number(s.flex) || 1), 0) || totalFlex;
                const barWidthPct = Math.min(100, (totalFlex / maxLaneFlex) * 100);
                const sweepEndPct = Math.min(100, (activeFlex / maxLaneFlex) * 100);
                let accFlex = 0;
                return `
                <div class="sd-lane sd-step-item ${itemState(i, revealed)}" style="--sweep-end:${sweepEndPct.toFixed(1)}%">
                  <div class="sd-lane-head">
                    <span class="sd-lane-title">${sdIcon(ln.icon || "cpu")}<span>${esc(ln.title)}</span></span>
                    <span class="sd-lane-badge ${ln.badgeStyle || ""}">${esc(ln.badge)}</span>
                  </div>
                  <div class="sd-lane-track">
                    <span class="sd-playhead" aria-hidden="true"></span>
                    <div class="sd-lane-bar" style="width:${barWidthPct.toFixed(1)}%">
                      ${segs.map(seg => {
                        const fl = Number(seg.flex) || 1;
                        const kind = seg.kind || "work";
                        const isSaved = kind === "saved";
                        const delay = isSaved ? Math.min(0.6, (activeFlex / maxLaneFlex) * 1.15 + 0.12) : (accFlex / maxLaneFlex) * 1.15;
                        const dur = isSaved ? 0.45 : Math.max(0.24, (fl / maxLaneFlex) * 1.15);
                        accFlex += fl;
                        const isWait = kind === "wait";
                        return `<div class="sd-seg ${kind}" style="flex:${fl};--seg-delay:${delay.toFixed(2)}s;--seg-dur:${dur.toFixed(2)}s">
                          <span class="sd-seg-txt">${esc(seg.label)}</span>
                          ${isWait && seg.tag ? `<span class="sd-bottleneck-tag">${esc(seg.tag)}</span>` : ""}
                        </div>`;
                      }).join("")}
                    </div>
                  </div>
                </div>`;
              }).join("")}
            </div>
            ${conclusionHtml}${footnoteHtml}
          </div>`;
        }

        if (sl.layout === "chapter-question") {
          return `<div class="sd-card sd-card-dark">
            ${sl.kicker ? `<div class="sd-dark-kicker">${esc(sl.kicker)}</div>` : ""}
            <h3 class="sd-dark-q">${sl.title}</h3>
            ${sl.sub ? `<p class="sd-dark-sub">${sl.sub}</p>` : ""}
            <div class="sd-dark-bar"></div>
          </div>`;
        }

        if (sl.layout === "vs-impact") {
          const sides = [sl.left || {}, sl.right || {}];
          const revealed = b.revealed ?? (showAll ? 1 : (typeof focus === "number" ? focus : 1));
          const renderSide = (side, i) => `
            <div class="sd-vs-box sd-step-item ${side.tone || ""} ${itemState(i, revealed)}">
              ${side.label ? `<div class="sd-vs-label">${side.label}</div>` : ""}
              ${side.value ? `<div class="sd-vs-value">${side.value}</div>` : ""}
              ${Array.isArray(side.tags) && side.tags.length ? `<div class="sd-vs-tags">${side.tags.map(t => `<span class="sd-vs-tag ${t.hi ? "hi" : ""}">${esc(typeof t === "string" ? t : t.text)}</span>`).join("")}</div>` : ""}
              ${side.sub ? `<div class="sd-vs-sub">${side.sub}</div>` : ""}
            </div>`;
          const punch = sl.punchline;
          const punchHtml = punch
            ? `<div class="sd-vs-punch ${b.showConclusion || showAll ? "shown" : ""}">
                 ${punch.before ? `<span>${punch.before}</span>` : ""}
                 <mark class="sd-hl sd-hl-xl">${punch.highlight}</mark>
                 ${punch.after ? `<span>${punch.after}</span>` : ""}
               </div>`
            : "";
          return `<div class="sd-card sd-card-open sd-vs-card">
            ${sl.title ? `<h3 class="sd-heading sd-heading-center">${sl.title}</h3>` : ""}
            <div class="sd-vs-row">
              ${renderSide(sides[0], 0)}
              ${sl.divider !== "" ? `<div class="sd-vs-mid">${esc(sl.divider || "VS")}</div>` : ""}
              ${renderSide(sides[1], 1)}
            </div>
            ${punchHtml}
            ${conclusionHtml}${footnoteHtml}
          </div>`;
        }

        if (sl.layout === "packet-anatomy") {
          if (sl.foundation) {
            const children = sl.children || [];
            const revealed = b.revealed ?? (showAll ? children.length : (typeof focus === "number" ? focus : children.length));
            const foundOnTop = sl.foundationPos === "top";
            const foundBox = `<div class="sd-found-top ${foundOnTop ? "" : "is-base"} sd-step-item ${itemState(0, revealed)}">
              <div class="sd-found-title-row">${sdIcon(sl.foundation.icon || "server")}<div class="sd-found-title">${sl.foundation.title}</div></div>
              ${sl.foundation.badge ? `<div class="sd-found-badge">${sl.foundation.badge}</div>` : ""}
            </div>`;
            const childGrid = `<div class="sd-found-grid" style="--cols:${Math.min(4, Math.max(2, children.length))}">
              ${children.map((ch, i) => `
                <div class="sd-found-child sd-step-item ${itemState(i + 1, revealed)}">
                  <div class="sd-found-child-title">${ch.title}</div>
                  ${ch.sub ? `<div class="sd-found-child-sub">${ch.sub}</div>` : ""}
                </div>
              `).join("")}
            </div>`;
            return `<div class="sd-card sd-card-open sd-anat-card">
              ${sl.title ? `<h3 class="sd-heading sd-heading-center">${sl.title}</h3>` : ""}
              ${foundOnTop ? foundBox + childGrid : childGrid + foundBox}
              ${conclusionHtml}${footnoteHtml}
            </div>`;
          }
          const rows = sl.rows || [];
          const revealed = b.revealed ?? (showAll ? rows.length - 1 : (typeof focus === "number" ? focus : 0));
          const hasResult = rows.some(r => r.result);
          const hasPrefix = rows.some(r => r.prefix);
          return `<div class="sd-card sd-card-open sd-anat-card">
            ${sl.title ? `<h3 class="sd-heading sd-heading-center">${sl.title}</h3>` : ""}
            ${(sl.leftHeader || sl.rightHeader) ? `<div class="sd-anat-head ${hasPrefix ? "has-pre" : ""} ${hasResult ? "has-res" : ""}">
              ${hasPrefix ? `<div></div>` : ""}
              <div class="sd-anat-col-h">${esc(sl.leftHeader || "")}</div>
              ${hasResult ? `<div class="sd-anat-col-h">${esc(sl.rightHeader || "")}</div>` : ""}
            </div>` : ""}
            <div class="sd-anat-rows">
              ${rows.map((r, i) => `
                <div class="sd-anat-row sd-step-item ${hasPrefix ? "has-pre" : ""} ${hasResult ? "has-res" : ""} ${itemState(i, revealed)}">
                  ${hasPrefix ? `<div class="sd-anat-prefix">${esc(r.prefix || "")}</div>` : ""}
                  <div class="sd-anat-packet">
                    ${(r.cells || []).map(c => `
                      <div class="sd-anat-cell ${c.tone || ""}" style="flex:${c.flex || 1}">
                        ${c.label ? `<div class="sd-anat-cell-lbl">${c.label}</div>` : ""}
                        <div class="sd-anat-cell-val">${c.value}</div>
                        ${c.sub ? `<div class="sd-anat-cell-sub">${c.sub}</div>` : ""}
                      </div>
                    `).join("")}
                  </div>
                  ${hasResult ? `<div class="sd-anat-result">${uiIcon("arrowRight")}<span>${r.result || ""}</span></div>` : ""}
                </div>
              `).join("")}
            </div>
            ${conclusionHtml}${footnoteHtml}
          </div>`;
        }

        if (sl.layout === "summary-grid") {
          const variant = sl.variant || "grid";
          const items = sl.items || [];
          const revealed = b.revealed ?? (showAll ? items.length - 1 : (typeof focus === "number" ? focus : Array.isArray(focus) ? Math.max(...focus) : items.length - 1));
          if (variant === "oneline") {
            const tags = sl.tags || items.map(it => it.answer || it.pill || "");
            return `<div class="sd-card sd-card-open sd-sum-card sd-sum-oneline-card">
              ${kickerHtml}${sl.title ? `<h3 class="sd-heading sd-heading-center">${sl.title}</h3>` : ""}
              <div class="sd-sum-one-hero">
                ${sl.lead ? `<div class="sd-sum-one-lead">${sl.lead}</div>` : ""}
                <div class="sd-sum-one-main"><mark class="sd-hl sd-hl-xl">${sl.headline || items[0]?.answer || ""}</mark></div>
                ${sl.sub ? `<div class="sd-sum-one-sub">${sl.sub}</div>` : ""}
              </div>
              ${tags.length ? `<div class="sd-sum-one-tags">${tags.map((t, i) => `<span class="sd-sum-one-tag sd-step-item ${itemState(i, revealed)}">${t}</span>`).join("")}</div>` : ""}
              ${footnoteHtml}
            </div>`;
          }
          if (variant === "pillars") {
            return `<div class="sd-card sd-card-open sd-sum-card">
              ${kickerHtml}${sl.title ? `<h3 class="sd-heading sd-heading-center">${sl.title}</h3>` : ""}
              <div class="sd-sum-pillars" style="--pillar-cols:${Math.min(3, Math.max(2, items.length))}">
                ${items.map((it, i) => `
                  <div class="sd-sum-pillar sd-step-item ${itemState(i, revealed)}">
                    <div class="sd-sum-pillar-top">
                      <span class="sd-sum-pillar-num">${i + 1}</span>
                      ${it.icon ? `<span class="sd-sum-pillar-ico">${sdIcon(it.icon)}</span>` : ""}
                      <span class="sd-sum-pill">${esc(it.pill)}</span>
                    </div>
                    <div class="sd-sum-pillar-ans"><mark class="sd-hl">${it.answer}</mark></div>
                    ${(it.lines || []).length ? `<div class="sd-sum-pillar-desc">${it.lines.map(l => `<div>${l}</div>`).join("")}</div>` : ""}
                  </div>
                `).join("")}
              </div>
              ${conclusionHtml}${footnoteHtml}
            </div>`;
          }
          if (variant === "checklist") {
            return `<div class="sd-card sd-card-open sd-sum-card">
              ${kickerHtml}${sl.title ? `<h3 class="sd-heading sd-heading-center">${sl.title}</h3>` : ""}
              <div class="sd-sum-checklist">
                ${items.map((it, i) => `
                  <div class="sd-sum-chk-row sd-step-item ${itemState(i, revealed)}">
                    <span class="sd-sum-chk-mark">✓</span>
                    <div class="sd-sum-chk-body">
                      <div class="sd-sum-chk-head">
                        ${it.pill ? `<span class="sd-sum-pill">${esc(it.pill)}</span>` : ""}
                        <span class="sd-sum-chk-ans"><mark class="sd-hl">${it.answer}</mark></span>
                      </div>
                      ${(it.lines || []).length ? `<div class="sd-sum-chk-desc">${it.lines.join(" ／ ")}</div>` : ""}
                    </div>
                  </div>
                `).join("")}
              </div>
              ${conclusionHtml}${footnoteHtml}
            </div>`;
          }
          const cols = items.length <= 4 ? 2 : 3;
          return `<div class="sd-card sd-card-open sd-sum-card">
            ${sl.title ? `<h3 class="sd-heading sd-heading-center">${sl.title}</h3>` : ""}
            <div class="sd-sum-grid" style="--sum-cols:${cols}">
              ${items.map((it, i) => `
                <div class="sd-sum-item sd-step-item ${itemState(i, revealed)}">
                  <div class="sd-sum-pill">${esc(it.pill)}</div>
                  <div class="sd-sum-ans"><mark class="sd-hl">${it.answer}</mark></div>
                  ${(it.lines || []).length ? `<div class="sd-sum-lines">${it.lines.map(l => `<div>${l}</div>`).join("")}</div>` : ""}
                </div>
              `).join("")}
            </div>
            ${footnoteHtml}
          </div>`;
        }

        // Archetype 10: layer-stack (Vertical physical layer cake /地層スタック図)
        if (sl.layout === "layer-stack") {
          const layers = sl.layers || []; // bottom-to-top logical order (0 = base, N-1 = top)
          const revealed = b.revealed ?? (showAll ? layers.length - 1 : (typeof focus === "number" ? focus : layers.length - 1));
          // Render visually top-to-bottom (so index 0 sits at the bottom!)
          const visualOrder = layers.map((ly, idx) => ({ ly, idx })).reverse();
          return `<div class="sd-card sd-card-open sd-stack-card">
            ${kickerHtml}${sl.title ? `<h3 class="sd-heading">${sl.title}</h3>` : ""}
            <div class="sd-stack-wrap">
              <div class="sd-stack-axis"><span>上（変化しやすい）</span><div class="sd-stack-axis-line"></div><span>下（変わりにくい）</span></div>
              <div class="sd-stack-col">
                ${visualOrder.map(({ ly, idx }) => `
                  <div class="sd-stack-layer sd-step-item tone-${ly.tone || "base"} ${itemState(idx, revealed)}">
                    <div class="sd-stack-no">第 ${idx + 1} 層</div>
                    <div class="sd-stack-main">
                      <span class="sd-stack-lbl">${ly.label}</span>
                      ${ly.detail ? `<span class="sd-stack-det">${ly.detail}</span>` : ""}
                    </div>
                    ${ly.tag ? `<span class="sd-stack-tag tone-${ly.tone || "base"}">${esc(ly.tag)}</span>` : ""}
                  </div>
                `).join("")}
              </div>
            </div>
            ${conclusionHtml}${footnoteHtml}
          </div>`;
        }

        // Archetype 11: arch-compare (Side-by-side physical architecture stack comparison: e.g., VM vs Container)
        if (sl.layout === "arch-compare") {
          const sides = [sl.left || {}, sl.right || {}];
          const revealed = b.revealed ?? (showAll ? 1 : (typeof focus === "number" ? focus : 1));
          const punch = sl.punchline;
          const punchHtml = punch
            ? `<div class="sd-arch-punch ${b.showConclusion || showAll ? "shown" : ""}">
                 ${punch.before ? `<span>${punch.before}</span>` : ""}
                 <mark class="sd-hl sd-hl-xl">${punch.highlight}</mark>
                 ${punch.after ? `<span>${punch.after}</span>` : ""}
               </div>`
            : "";
          const renderSide = (sd, i) => `
            <div class="sd-arch-panel sd-step-item ${sd.tone || ""} ${itemState(i, revealed)}">
              <div class="sd-arch-head">
                <span class="sd-arch-title">${esc(sd.title || "")}</span>
                ${sd.badge ? `<span class="sd-arch-badge ${sd.badgeStyle || ""}">${esc(sd.badge)}</span>` : ""}
              </div>
              <div class="sd-arch-diagram">
                <div class="sd-arch-cols" style="--acols:${Math.min(3, Math.max(1, (sd.columns || []).length))}">
                  ${(sd.columns || []).map(col => `
                    <div class="sd-arch-col">
                      ${(col.blocks || []).map(blk => `<div class="sd-arch-blk ${blk.tone || "app"}">${blk.label}</div>`).join("")}
                    </div>
                  `).join("")}
                </div>
                <div class="sd-arch-bases">
                  ${(sd.bases || []).map(bs => `<div class="sd-arch-base ${bs.tone || ""}">${bs.label}</div>`).join("")}
                </div>
              </div>
            </div>`;
          return `<div class="sd-card sd-card-open sd-arch-card">
            ${sl.title ? `<h3 class="sd-heading sd-heading-center">${sl.title}</h3>` : ""}
            <div class="sd-arch-grid">
              ${renderSide(sides[0], 0)}
              <div class="sd-arch-vs">${esc(sl.divider || "VS")}</div>
              ${renderSide(sides[1], 1)}
            </div>
            ${punchHtml}${conclusionHtml}${footnoteHtml}
          </div>`;
        }

        // Archetype 12: network-flow (Animated curved topology with crisp non-distorted moving payload emblems)
        if (sl.layout === "network-flow") {
          const src = sl.source || { icon: "laptop", label: "開発元" };
          const hub = sl.hub || { icon: "cloud", label: "ハブ" };
          const targets = (sl.targets || []).slice(0, 3);
          const revealed = b.revealed ?? (showAll ? 2 : (typeof focus === "number" ? focus : 2));
          const payloadKind = sl.payload || "box";
          const payloadSvg = SD_ICONS[payloadKind] || SD_ICONS.box;
          const tYs = targets.length === 1 ? [130] : targets.length === 2 ? [75, 185] : [48, 130, 212];
          const pathInActive = showAll || revealed >= 1;
          const pathOutActive = showAll || revealed >= 2;
          return `<div class="sd-card sd-card-open sd-net-card">
            ${kickerHtml}${sl.title ? `<h3 class="sd-heading">${sl.title}</h3>` : ""}
            <div class="sd-net-stage">
              <div class="sd-net-col sd-net-left">
                <div class="sd-net-node sd-step-item ${itemState(0, revealed)}">
                  <div class="sd-net-ico">${sdIcon(src.icon || "laptop")}</div>
                  <div class="sd-net-lbl">${src.label}</div>
                  ${src.sub ? `<div class="sd-net-sub">${src.sub}</div>` : ""}
                </div>
              </div>
              <div class="sd-net-wire is-in">
                <svg viewBox="0 0 160 260" preserveAspectRatio="none">
                  <path class="sd-net-path ${pathInActive ? "is-live" : ""}" vector-effect="non-scaling-stroke" d="M6,130 L150,130" />
                </svg>
                <span class="sd-net-arrow-tip ${pathInActive ? "is-live" : ""}" style="top:50%" aria-hidden="true"></span>
                ${pathInActive ? `<div class="sd-net-cargo is-in" style="--cdelay:0s" aria-hidden="true">${payloadSvg}</div><div class="sd-net-cargo is-in" style="--cdelay:-0.5s" aria-hidden="true">${payloadSvg}</div>` : ""}
                ${sl.inLabel ? `<span class="sd-net-edge-lbl ${pathInActive ? "shown" : ""}">${esc(sl.inLabel)}</span>` : ""}
              </div>
              <div class="sd-net-col sd-net-mid">
                <div class="sd-net-node is-hub sd-step-item ${itemState(1, revealed)}">
                  <div class="sd-net-ico">${sdIcon(hub.icon || "cloud")}</div>
                  <div class="sd-net-lbl">${hub.label}</div>
                  ${hub.sub ? `<div class="sd-net-sub">${hub.sub}</div>` : ""}
                </div>
              </div>
              <div class="sd-net-wire is-fan">
                <svg viewBox="0 0 180 260" preserveAspectRatio="none">
                  ${tYs.map(y => `<path class="sd-net-path out ${pathOutActive ? "is-live" : ""}" vector-effect="non-scaling-stroke" d="M6,130 C78,130 100,${y} 170,${y}" />`).join("")}
                </svg>
                ${tYs.map(y => `<span class="sd-net-arrow-tip out ${pathOutActive ? "is-live" : ""}" style="top:${((y / 260) * 100).toFixed(2)}%" aria-hidden="true"></span>`).join("")}
                ${pathOutActive ? tYs.map((y, idx) => `<div class="sd-net-cargo is-out" style="--cy:${((y / 260) * 100).toFixed(2)}%;--cdelay:${(-idx * 0.33).toFixed(2)}s" aria-hidden="true">${payloadSvg}</div>`).join("") : ""}
                ${sl.outLabel ? `<span class="sd-net-edge-lbl ${pathOutActive ? "shown" : ""}">${esc(sl.outLabel)}</span>` : ""}
              </div>
              <div class="sd-net-col sd-net-right">
                ${targets.map(tg => `
                  <div class="sd-net-node is-target sd-step-item ${itemState(2, revealed)}">
                    <div class="sd-net-ico sm">${sdIcon(tg.icon || "server")}</div>
                    <div class="sd-net-tmeta">
                      <div class="sd-net-lbl">${tg.label}</div>
                      ${tg.sub ? `<div class="sd-net-sub">${tg.sub}</div>` : ""}
                    </div>
                  </div>
                `).join("")}
              </div>
            </div>
            ${conclusionHtml}${footnoteHtml}
          </div>`;
        }

        // Archetype 14: sequence-diagram (Vertical actor lifelines + time ↓ arrows + bottleneck span)
        if (sl.layout === "sequence-diagram") {
          const actors = (sl.actors || []).slice(0, 4);
          const events = (sl.events || []).slice(0, 6);
          const revealed = b.revealed ?? (showAll ? events.length - 1 : (typeof focus === "number" ? focus : events.length - 1));
          const n = Math.max(2, actors.length);
          const colCenter = (idx) => ((idx + 0.5) / n) * 100;
          return `<div class="sd-card sd-card-open sd-seq-card">
            ${kickerHtml}${sl.title ? `<h3 class="sd-heading">${sl.title}</h3>` : ""}
            <div class="sd-seq-wrap">
              <div class="sd-seq-time-axis"><span>時間</span><div class="sd-seq-time-line"></div><span>↓</span></div>
              <div class="sd-seq-main">
                <div class="sd-seq-actors" style="--seq-n:${n}">
                  ${actors.map(ac => `
                    <div class="sd-seq-actor">
                      <div class="sd-seq-actor-ico">${sdIcon(ac.icon || "server")}</div>
                      <div class="sd-seq-actor-lbl">${ac.label}</div>
                    </div>
                  `).join("")}
                </div>
                <div class="sd-seq-body">
                  <div class="sd-seq-lifelines" style="--seq-n:${n}">
                    ${actors.map(() => `<div class="sd-seq-ll"></div>`).join("")}
                  </div>
                  <div class="sd-seq-events">
                    ${events.map((ev, i) => {
                      const st = itemState(i, revealed);
                      if (ev.kind === "wait" || (ev.from !== undefined && ev.from === ev.to)) {
                        const spanPair = Array.isArray(ev.span) && ev.span.length === 2 ? ev.span : null;
                        let boxStyle;
                        if (spanPair) {
                          const x1 = colCenter(Math.min(spanPair[0], spanPair[1]));
                          const x2 = colCenter(Math.max(spanPair[0], spanPair[1]));
                          const pad = 8;
                          const leftPct = Math.max(2, x1 - pad);
                          const rightPct = Math.min(98, x2 + pad);
                          boxStyle = `left:${leftPct.toFixed(1)}%;width:${(rightPct - leftPct).toFixed(1)}%;transform:translateY(-50%)`;
                        } else {
                          const cx = Math.min(68, Math.max(32, colCenter(ev.on ?? ev.from ?? 1)));
                          boxStyle = `left:${cx.toFixed(1)}%;transform:translate(-50%,-50%)`;
                        }
                        return `<div class="sd-seq-ev is-span sd-step-item ${st}">
                          <div class="sd-seq-wait-box" style="${boxStyle}">
                            <span class="sd-seq-wait-tag">${esc(ev.tag || "⚠ ボトルネック")}</span>
                            <span class="sd-seq-wait-lbl">${ev.label}</span>
                          </div>
                        </div>`;
                      }
                      const fromX = colCenter(ev.from ?? 0);
                      const toX = colCenter(ev.to ?? 1);
                      const leftX = Math.min(fromX, toX);
                      const widthX = Math.max(8, Math.abs(toX - fromX));
                      const dir = toX >= fromX ? "ltr" : "rtl";
                      const tone = ev.tone || (ev.dashed ? "ret" : "req");
                      return `<div class="sd-seq-ev sd-step-item ${st}">
                        <div class="sd-seq-msg dir-${dir} tone-${tone} ${ev.dashed ? "is-dashed" : ""}" style="left:${leftX}%;width:${widthX}%">
                          <div class="sd-seq-msg-lbl">${ev.label}</div>
                          <div class="sd-seq-msg-track">
                            <div class="sd-seq-msg-line"></div>
                            <span class="sd-seq-msg-head" aria-hidden="true"></span>
                          </div>
                        </div>
                      </div>`;
                    }).join("")}
                  </div>
                </div>
              </div>
            </div>
            ${conclusionHtml}${footnoteHtml}
          </div>`;
        }

        // Archetype 13: decision-tree (Origin node forking into distinct outcomes — ムーザル f_415 style)
        if (sl.layout === "decision-tree") {
          const origin = sl.origin || { icon: "box", label: "起点" };
          const branches = (sl.branches || []).slice(0, 4);
          const revealed = b.revealed ?? (showAll ? branches.length - 1 : (typeof focus === "number" ? focus : branches.length - 1));
          const ys = branches.length === 2 ? [72, 188] : branches.length === 3 ? [46, 130, 214] : [36, 98, 162, 224];
          return `<div class="sd-card sd-card-open sd-branch-card">
            ${kickerHtml}${sl.title ? `<h3 class="sd-heading">${sl.title}</h3>` : ""}
            <div class="sd-branch-stage">
              <div class="sd-branch-origin">
                <div class="sd-branch-orig-ico">${sdIcon(origin.icon || "box")}</div>
                <div class="sd-branch-orig-lbl">${origin.label}</div>
                ${origin.sub ? `<div class="sd-branch-orig-sub">${origin.sub}</div>` : ""}
              </div>
              <div class="sd-branch-svg">
                <svg viewBox="0 0 130 260" preserveAspectRatio="none">
                  ${branches.map((br, i) => {
                    const y = ys[i] ?? 130;
                    const active = showAll || i <= revealed;
                    const isFail = br.status === "fail";
                    return `<path class="sd-branch-path ${isFail ? "is-fail" : ""} ${active ? "is-live" : ""}" d="M4,130 C58,130 72,${y} 126,${y}" />`;
                  }).join("")}
                </svg>
              </div>
              <div class="sd-branch-list">
                ${branches.map((br, i) => `
                  <div class="sd-branch-item status-${br.status || "ok"} sd-step-item ${itemState(i, revealed)}">
                    <div class="sd-branch-cond">${br.label}</div>
                    <span class="sd-branch-arrow">→</span>
                    <div class="sd-branch-res">${br.result}</div>
                  </div>
                `).join("")}
              </div>
            </div>
            ${conclusionHtml}${footnoteHtml}
          </div>`;
        }
        return "";
      }

      const cancelSpeech = () => { if (canSpeak) try { window.speechSynthesis.cancel(); } catch {} };
      const pickJaVoice = () => {
        const list = window.speechSynthesis.getVoices().filter(v => /^ja/i.test(v.lang));
        return list.find(v => /Nanami|Kyoko|O-Ren|Google/i.test(v.name)) || list[0] || null;
      };
      const speakBeat = (beatObj, onDone) => {
        cancelSpeech();
        if (!ttsOn || !canSpeak) { onDone?.(); return; }
        const txt = beatObj?.speak || String(beatObj?.text || "").replace(/<[^>]+>/g, "");
        if (!txt.trim()) { onDone?.(); return; }
        const u = new SpeechSynthesisUtterance(txt);
        u.lang = "ja-JP";
        u.rate = 1.06;
        const v = pickJaVoice();
        if (v) u.voice = v;
        u.onend = () => onDone?.();
        u.onerror = () => onDone?.();
        window.speechSynthesis.speak(u);
      };

      const stopPlay = () => {
        playing = false;
        if (timer) { clearTimeout(timer); clearInterval(timer); timer = null; }
        cancelSpeech();
        playBtn.innerHTML = `${uiIcon("play")}<span>自動再生</span>`;
      };

      let prevSlideIdx = -1;
      const render = (shouldSpeak = false) => {
        const sl = slides[sIdx];
        if (!sl) return;
        const beats = sl.beats || [{ text: "" }];
        const curBeat = beats[bIdx] || beats[0];
        const sameSlide = prevSlideIdx === sIdx;
        prevSlideIdx = sIdx;
        canvas.innerHTML = renderSlideBody(sl, bIdx);
        if (sameSlide) canvas.querySelector(".sd-card")?.style.setProperty("animation", "none");
        const focusedBeams = [...canvas.querySelectorAll(".sd-funnel-row.is-focus .sd-funnel-beam")];
        focusedBeams.forEach(el => { const target = el.style.width; el.style.width = "0%"; requestAnimationFrame(() => requestAnimationFrame(() => { el.style.width = target; })); });
        const focusedMarks = [...canvas.querySelectorAll(".sd-step-item.is-focus .sd-mark.shown, .sd-conclusion.shown")];
        focusedMarks.forEach(el => { el.classList.remove("shown"); requestAnimationFrame(() => requestAnimationFrame(() => el.classList.add("shown"))); });
        const focusedMemSlots = [...canvas.querySelectorAll(".sd-mem-card.is-focus .sd-mem-slot")];
        focusedMemSlots.forEach(el => { el.classList.remove("is-anim"); requestAnimationFrame(() => requestAnimationFrame(() => el.classList.add("is-anim"))); });
        const focusedLanes = [...canvas.querySelectorAll(".sd-lane.is-focus")];
        focusedLanes.forEach(el => { el.classList.remove("is-sweep"); requestAnimationFrame(() => requestAnimationFrame(() => el.classList.add("is-sweep"))); });
        const focusedSeqs = [...canvas.querySelectorAll(".sd-seq-ev.is-focus")];
        focusedSeqs.forEach(el => { el.classList.remove("is-draw"); requestAnimationFrame(() => requestAnimationFrame(() => el.classList.add("is-draw"))); });

        badgeEl.textContent = `スライド ${sIdx + 1}/${slides.length} · ${bIdx + 1}/${beats.length}`;
        narEl.innerHTML = curBeat.text || "";
        progEl.style.width = `${(((flatBeatIndex() + 1) / Math.max(1, totalAllBeats)) * 100).toFixed(1)}%`;
        dotsEl.innerHTML = slides.map((_, i) => `<button type="button" class="sd-slide-dot ${i === sIdx ? "active" : i < sIdx ? "done" : ""}" data-sd-goto="${i}" aria-label="スライド ${i + 1}"></button>`).join("");
        tabsEl.innerHTML = slides.map((s, i) => `<button type="button" class="sd-slide-tab ${i === sIdx ? "active" : ""}" data-sd-goto="${i}">${i + 1}. ${esc(s.tabLabel || s.kicker || `スライド${i + 1}`)}</button>`).join("");
        if (sIdx === slides.length - 1 && bIdx === beats.length - 1) markDone(chIdx);
        if (shouldSpeak && ttsOn && !playing) speakBeat(curBeat);
      };

      const stepNext = (speakManual = true) => {
        const beats = slides[sIdx]?.beats || [{}];
        if (bIdx + 1 < beats.length) { bIdx++; }
        else if (sIdx + 1 < slides.length) { sIdx++; bIdx = 0; }
        else { sIdx = 0; bIdx = 0; stopPlay(); }
        render(speakManual);
      };
      const stepPrev = () => {
        if (bIdx > 0) { bIdx--; }
        else if (sIdx > 0) { sIdx--; bIdx = Math.max(0, (slides[sIdx].beats || [{}]).length - 1); }
        render(true);
      };
      const scheduleAutoNext = () => {
        if (!playing) return;
        const beats = slides[sIdx]?.beats || [{}];
        const isEnd = sIdx === slides.length - 1 && bIdx === beats.length - 1;
        const go = () => {
          if (!playing) return;
          if (isEnd) { stopPlay(); return; }
          stepNext(false);
          scheduleAutoNext();
        };
        if (ttsOn && canSpeak) {
          speakBeat(beats[bIdx], () => { if (playing) timer = setTimeout(go, 420); });
        } else {
          timer = setTimeout(go, 4200);
        }
      };
      const startPlay = () => {
        stopPlay();
        playing = true;
        playBtn.innerHTML = `${uiIcon("pause")}<span>一時停止</span>`;
        scheduleAutoNext();
      };

      deck.addEventListener("click", (e) => {
        const modeBtn = e.target.closest("[data-sd-mode]");
        if (modeBtn) {
          const isVid = modeBtn.dataset.sdMode === "video";
          deck.querySelectorAll("[data-sd-mode]").forEach(b => {
            const on = b === modeBtn;
            b.classList.toggle("active", on);
            b.setAttribute("aria-selected", String(on));
          });
          if (videoPane) videoPane.style.display = isVid ? "block" : "none";
          if (slidesPane) slidesPane.style.display = isVid ? "none" : "block";
          if (slideOnlyCtrls) slideOnlyCtrls.style.display = isVid ? "none" : "inline-flex";
          if (isVid) stopPlay(); else videoEl?.pause();
          return;
        }
        const rateBtn = e.target.closest("[data-sd-rate]");
        if (rateBtn && videoEl) {
          videoEl.playbackRate = Number(rateBtn.dataset.sdRate) || 1;
          deck.querySelectorAll("[data-sd-rate]").forEach(b => b.classList.toggle("active", b === rateBtn));
          return;
        }
        if (e.target.closest("[data-sd-tts]")) {
          ttsOn = !ttsOn;
          if (ttsBtn) {
            ttsBtn.classList.toggle("active", ttsOn);
            ttsBtn.innerHTML = ttsOn ? `${uiIcon("volume2")}<span>読み上げ ON</span>` : `${uiIcon("volumeX")}<span>読み上げ OFF</span>`;
          }
          if (!ttsOn) cancelSpeech();
          else if (!playing) speakBeat((slides[sIdx]?.beats || [])[bIdx]);
          return;
        }
        const g = e.target.closest("[data-sd-goto]");
        if (g) { stopPlay(); sIdx = Number(g.dataset.sdGoto); bIdx = 0; render(true); return; }
        if (e.target.closest("[data-sd-next]")) { stopPlay(); stepNext(true); return; }
        if (e.target.closest("[data-sd-prev]")) { stopPlay(); stepPrev(); return; }
        if (e.target.closest("[data-sd-play]")) { playing ? stopPlay() : startPlay(); return; }
        if (e.target.closest("[data-sd-fs]")) {
          if (document.fullscreenElement === deck) document.exitFullscreen?.();
          else deck.requestFullscreen?.();
          return;
        }
        if (e.target.closest("[data-sd-board]")) { stopPlay(); stepNext(true); }
      });
      deck.addEventListener("keydown", (e) => {
        if (slidesPane && slidesPane.style.display === "none") return;
        if (e.key === "ArrowRight" || e.key === " ") { e.preventDefault(); stopPlay(); stepNext(true); }
        else if (e.key === "ArrowLeft") { e.preventDefault(); stopPlay(); stepPrev(); }
      });
      resetHooks.push(() => { stopPlay(); videoEl?.pause(); sIdx = 0; bIdx = 0; render(false); });
      render(false);
      frag.appendChild(deck);
    }

    else if (block.type === "callout") {
      const variant = ["tldr", "tip", "warn"].includes(block.variant) ? block.variant : "tip";
      const el = document.createElement("aside");
      el.className = `callout callout-${variant}`;
      el.innerHTML = `<div class="callout-title">${block.title ?? { tldr: "要点", tip: "ヒント", warn: "注意" }[variant]}</div><div class="callout-body">${block.html || ""}</div>`;
      frag.appendChild(el);
    }

    else if (block.type === "diagram") {
      const fig = document.createElement("figure");
      fig.className = "diagram";
      const isNested = Boolean(block.nested);
      const steps = block.steps || [];
      const arrowH = `<svg class="diagram-arrow-svg" viewBox="0 0 46 18" fill="none" aria-hidden="true"><line class="diagram-arrow-line" x1="2" y1="9" x2="38" y2="9" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><circle class="diagram-arrow-orb" cx="4" cy="9" r="3"/><path d="M34 4.5 41 9l-7 4.5" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
      const arrowV = `<svg class="diagram-arrow-svg-v" viewBox="0 0 18 30" fill="none" aria-hidden="true"><line class="diagram-arrow-line" x1="9" y1="2" x2="9" y2="23" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><circle class="diagram-arrow-orb-v" cx="9" cy="4" r="3"/><path d="M4.5 19 9 26l4.5-7" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
      const depthLabel = (d, hasChildren) => d === 0 ? "外層" : hasChildren ? `層 ${d + 1}` : "中心";
      const box = (n, depth = 0) => {
        const ico = n.icon || inferConceptIcon(`${n.label} ${n.sub || ""}`);
        const hasCh = Boolean(n.children?.length);
        return `<div class="diagram-box" data-depth="${Math.min(depth, 3)}" tabindex="0">
          <div class="diagram-box-head">
            <span class="diagram-ico-wrap">${uiIcon(ico)}</span>
            <span class="diagram-depth-badge">${depthLabel(depth, hasCh)}</span>
            <div class="diagram-label">${n.label}</div>
          </div>
          ${n.sub ? `<div class="diagram-sub">${n.sub}</div>` : ""}
          ${hasCh ? `<div class="diagram-children">${n.children.map(c => box(c, depth + 1)).join("")}</div>` : ""}
        </div>`;
      };
      const flow = steps.map((s, i) => {
        const ico = s.icon || inferConceptIcon(`${s.label} ${s.sub || ""}`);
        const num = String(i + 1).padStart(2, "0");
        const arrLabel = block.arrows?.[i - 1] ?? "";
        const arrowHtml = i ? `<div class="diagram-arrow" data-arr="${i - 1}"><span class="diagram-arrow-text">${arrLabel}</span>${arrowH}${arrowV}</div>` : "";
        return arrowHtml + `<div class="diagram-node" data-step="${i}" tabindex="0">
          <div class="diagram-node-head"><span class="diagram-step-num">${num}</span><span class="diagram-ico-wrap">${uiIcon(ico)}</span></div>
          <div class="diagram-label">${s.label}</div>
          ${s.sub ? `<div class="diagram-sub">${s.sub}</div>` : ""}
        </div>`;
      }).join("");
      const toolbar = !isNested && steps.length >= 2
        ? `<div class="diagram-toolbar"><span class="diagram-toolbar-label">${uiIcon("diagram")}<span>${esc(block.title || "仕組みの流れ（クリックで各段階に注目）")}</span></span><button type="button" class="diagram-play-btn" data-diag-play>${uiIcon("play")}<span>流れを追う</span></button></div>`
        : isNested
        ? `<div class="diagram-toolbar"><span class="diagram-toolbar-label">${uiIcon("layers")}<span>${esc(block.title || "重なり・構造（クリックで各層に注目）")}</span></span></div>`
        : "";
      const liveBar = !isNested && steps.length >= 2
        ? `<div class="diagram-live-bar" data-diag-bar><span class="diagram-live-step" data-diag-step></span><span class="diagram-live-text" data-diag-text></span><span class="diagram-live-nav"><button type="button" class="diagram-mini-btn" data-diag-prev aria-label="前の段階">${uiIcon("arrowLeft")}</button><button type="button" class="diagram-mini-btn" data-diag-next aria-label="次の段階">${uiIcon("arrowRight")}</button></span></div>`
        : "";
      fig.innerHTML = toolbar
        + (isNested ? `<div class="diagram-nested">${box(block.nested, 0)}</div>` : `<div class="diagram-flow">${flow}</div>`)
        + liveBar
        + (block.caption ? `<figcaption>${uiIcon("info")}<span>${block.caption}</span></figcaption>` : "");

      if (!isNested && steps.length >= 2) {
        let timer = null, cur = -1;
        const nodes = [...fig.querySelectorAll(".diagram-node")];
        const arrows = [...fig.querySelectorAll(".diagram-arrow")];
        const playBtn = fig.querySelector("[data-diag-play]");
        const barEl = fig.querySelector("[data-diag-bar]");
        const stepEl = fig.querySelector("[data-diag-step]");
        const textEl = fig.querySelector("[data-diag-text]");
        const setActive = (idx) => {
          cur = idx;
          nodes.forEach((n, i) => n.classList.toggle("is-active", i === idx));
          arrows.forEach((a, i) => a.classList.toggle("is-active", i === idx || i === idx - 1));
          if (barEl) {
            if (idx >= 0 && steps[idx]) {
              const s = steps[idx];
              const nextArr = block.arrows?.[idx] ? ` →（${block.arrows[idx]}）` : "";
              stepEl.textContent = `STEP ${idx + 1} / ${steps.length}`;
              textEl.innerHTML = `<strong>${s.label}</strong>${s.sub ? `：${s.sub}` : ""}${nextArr}`;
              barEl.classList.add("show");
            } else {
              barEl.classList.remove("show");
            }
          }
        };
        const stop = () => {
          if (timer) { clearInterval(timer); timer = null; }
          if (playBtn) { playBtn.classList.remove("playing"); playBtn.innerHTML = `${uiIcon("play")}<span>流れを追う</span>`; }
        };
        const start = () => {
          stop();
          if (playBtn) { playBtn.classList.add("playing"); playBtn.innerHTML = `${uiIcon("pause")}<span>停止</span>`; }
          setActive(0);
          timer = setInterval(() => {
            const next = cur + 1;
            if (next >= nodes.length) { stop(); setTimeout(() => setActive(-1), 900); }
            else setActive(next);
          }, 1350);
        };
        playBtn?.addEventListener("click", () => timer ? (stop(), setActive(-1)) : start());
        fig.querySelector("[data-diag-prev]")?.addEventListener("click", () => { stop(); setActive(cur <= 0 ? steps.length - 1 : cur - 1); });
        fig.querySelector("[data-diag-next]")?.addEventListener("click", () => { stop(); setActive(cur < 0 || cur >= steps.length - 1 ? 0 : cur + 1); });
        fig.addEventListener("click", (e) => {
          const n = e.target.closest(".diagram-node");
          if (!n) return;
          stop();
          const idx = Number(n.dataset.step);
          setActive(cur === idx ? -1 : idx);
        });
        resetHooks.push(() => { stop(); setActive(-1); });
      } else if (isNested) {
        fig.addEventListener("click", (e) => {
          const b = e.target.closest(".diagram-box");
          if (!b) return;
          e.stopPropagation();
          const was = b.classList.contains("is-active");
          fig.querySelectorAll(".diagram-box").forEach(x => x.classList.remove("is-active"));
          if (!was) b.classList.add("is-active");
        });
      }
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
          <button class="btn btn-primary btn-sm" data-rerun>${uiIcon("play")}<span>再計測</span></button>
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
          <div class="pillar-head"><span class="pillar-ico">${uiIcon(it.icon || inferConceptIcon(`${it.title} ${it.sub}`))}</span><span class="pillar-num">${String(i + 1).padStart(2, "0")}</span></div>
          <div class="pillar-title">${esc(it.title)}</div>
          <div class="pillar-sub">${esc(it.sub)}</div>
        </button>
      `).join("");
      const detail = document.createElement("div");
      detail.className = "card";
      const show = (id, animate = false) => {
        const it = block.items.find(x => x.id === id) || block.items[0];
        detail.innerHTML = `
          <div class="${animate ? "pillar-detail-anim" : ""}">
            <div class="card-header" style="margin-bottom:8px;">
              <span class="card-title">${uiIcon(it.icon || inferConceptIcon(`${it.title} ${it.sub}`))}${esc(it.detailTitle)}</span>
              ${it.badge ? `<span class="diff-badge diff-badge-add">${esc(it.badge)}</span>` : ""}
            </div>
            <p style="font-size:0.86rem; color:var(--text-muted); margin-bottom:10px; line-height:1.7;">${it.descHtml}</p>
            <div class="code-box"><button class="copy-btn" data-copy-text="${esc(it.code)}">${uiIcon("copy")}<span>コピー</span></button>${highlightCode(it.code, it.lang || "bash")}</div>
          </div>
        `;
      };
      grid.addEventListener("click", (e) => {
        const btn = e.target.closest("[data-pid]");
        if (!btn) return;
        grid.querySelectorAll(".pillar-card").forEach(c => c.classList.remove("active"));
        btn.classList.add("active"); show(btn.dataset.pid, true);
      });
      show(block.items[0].id, false);
      frag.appendChild(grid);
      frag.appendChild(detail);
    }

    else if (block.type === "install") {
      const card = document.createElement("div");
      card.className = "card";
      card.innerHTML = `
        <div class="tabs">${block.tabs.map((t, i) => `<button class="tab-btn ${i === 0 ? "active" : ""}" data-it="${esc(t.id)}">${esc(t.label)}</button>`).join("")}</div>
        <div class="code-box"><button class="copy-btn" data-copy-text="">${uiIcon("copy")}<span>コピー</span></button><span data-cmd></span></div>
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
                <button class="copy-btn" style="position:static;" data-copy-text="">${uiIcon("copy")}<span>コピー</span></button>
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
            <button class="btn btn-sm" data-clear>${uiIcon("trash")}<span>クリア</span></button>
            <button class="btn btn-primary btn-sm" data-run>${uiIcon("play")}<span>${esc((block.runLabel || "実行").replace(/^▶\s*/, ""))}</span></button>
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
          if (!silent) flashEl(outEl);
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
            <button class="btn btn-primary btn-sm" data-send>${uiIcon("api")}<span>送信</span></button>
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
        const resEl = grid.querySelector("[data-res]");
        resEl.innerHTML =
          `<span class="code-line"><span class="tok-kw">HTTP/1.1</span> <span class="tok-num">${res.status}</span></span>` +
          `<span class="code-line"><span class="tok-prop">Content-Type</span>: <span class="tok-str">${esc(res.contentType)}</span></span>\n${bodyHtml}`;
        if (!silent) flashEl(resEl);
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
        <div class="code-box" style="margin-bottom:12px;"><button class="copy-btn" data-copy-text="">${uiIcon("copy")}<span>コピー</span></button><span data-vis></span></div>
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
        <div class="quiz-done-banner" data-done></div>
      `;
      const LETTERS = ["A", "B", "C", "D", "E", "F"];
      const renderQs = () => {
        answered.clear();
        card.querySelector("[data-score]").textContent = `0 / ${block.questions.length}`;
        card.querySelector("[data-done]").style.display = "none";
        card.querySelector("[data-qs]").innerHTML = block.questions.map((item, qi) => `
          <div class="quiz-q" data-qi="${qi}">
            <div style="font-weight:700; font-size:0.9rem;">${item.q}</div>
            <div class="quiz-options">${item.options.map((opt, oi) => `<button class="quiz-opt" data-q="${qi}" data-o="${oi}"><span class="quiz-opt-key">${LETTERS[oi] || oi + 1}</span><span>${opt}</span></button>`).join("")}</div>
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
          const k = b.querySelector(".quiz-opt-key");
          if (idx === item.ans) { b.classList.add("correct"); if (k) k.innerHTML = uiIcon("checkSm"); }
          else if (idx === oi) { b.classList.add("wrong"); if (k) k.innerHTML = uiIcon("xSm"); }
        });
        box.querySelector(`[data-exp="${qi}"]`).style.display = "block";
        answered.set(qi, oi === item.ans);
        const score = [...answered.values()].filter(Boolean).length;
        card.querySelector("[data-score]").textContent = `${score} / ${block.questions.length}`;
        if (answered.size === block.questions.length) {
          const banner = card.querySelector("[data-done]");
          banner.style.display = "block";
          banner.innerHTML = `<div class="quiz-done-title">${uiIcon("trophy")}<span>完了！ ${block.questions.length} 問中 ${score} 問正解</span></div>`;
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

  // Compute guide-level stats & domain art for the Chapter 1 hero banner
  const CAT_TO_KIND = { "web-framework": "fw", language: "lang", computer: "computer", linux: "linux", tool: "tool" };
  const inferredKind = guideMeta?.kind?.key || CAT_TO_KIND[document.querySelector('meta[name="guide-category"]')?.content] || "computer";
  const DEMO_SET = new Set(["vsc-workbench", "code-playground", "api-tester", "flag-builder", "code-compare", "benchmark"]);
  const allBlocks = cfg.chapters.flatMap(c => c.blocks || []);
  const demoCount = allBlocks.filter(b => DEMO_SET.has(b.type)).length;
  const diagramCount = allBlocks.filter(b => b.type === "diagram").length;
  const hasQuiz = allBlocks.some(b => b.type === "quiz");

  // 8 domain-specific 60fps video-style interactive motion explainer scenes
  const MOTION_SCENES = {
    ui: {
      title: "アニメーションで見る：状態変化から画面更新まで",
      loopBack: true,
      steps: [
        { icon: "user", label: "ユーザー操作", sub: "クリック・入力", badge: "EVENT", caption: "ボタン押下や入力などのイベントが発生し、状態（State）の更新が呼ばれます。" },
        { icon: "zap", label: "状態・リアクティブ", sub: "依存関係を追跡", badge: "STATE +1", caption: "変更された状態に依存しているコンポーネントや式だけを特定します。" },
        { icon: "layers", label: "差分計算", sub: "最小の変更を抽出", badge: "DIFF", caption: "画面全体を作り直さず、本当に変わった箇所だけを素早く計算します。" },
        { icon: "monitor", label: "DOM 反映", sub: "なめらかに再描画", badge: "60fps ✓", caption: "必要な要素だけを更新するため、軽快な操作感を保ったまま画面が変わります。" }
      ]
    },
    http: {
      title: "アニメーションで見る：リクエストからレスポンスまで",
      loopBack: true,
      steps: [
        { icon: "globe", label: "クライアント", sub: "HTTP リクエスト送信", badge: "GET /api", caption: "ブラウザやアプリが URL・メソッド・ヘッダーを添えてリクエストを送ります。" },
        { icon: "network", label: "ルーター・層", sub: "URL 照合・検証", badge: "ROUTE ✓", caption: "URL パターンで担当ハンドラを見つけ、認証や入力チェックの層を通します。" },
        { icon: "server", label: "処理・データ取得", sub: "ビジネスロジック", badge: "EXEC", caption: "必要なデータを DB やキャッシュから取り出し、返却する形へ組み立てます。" },
        { icon: "monitor", label: "レスポンス返却", sub: "ステータス + JSON", badge: "200 OK", caption: "ステータスコードと本文（JSON / HTML）がクライアントへ届いて完了します。" }
      ]
    },
    db: {
      title: "アニメーションで見る：クエリ解析からデータ取得まで",
      loopBack: true,
      steps: [
        { icon: "fileCode", label: "クエリ発行", sub: "SQL / ORM / Key", badge: "SELECT", caption: "アプリが条件を指定してデータベースやキャッシュへ問い合わせを送ります。" },
        { icon: "hammer", label: "実行計画", sub: "最適な探索を選択", badge: "PLAN", caption: "条件に合うインデックスが使えるかを判断し、無駄のない探索経路を決めます。" },
        { icon: "database", label: "インデックス探索", sub: "B-Tree / メモリ参照", badge: "INDEX HIT", caption: "全件スキャンを避けて目的のページへ一気に絞り込み、対象行を読み出します。" },
        { icon: "server", label: "結果セット返却", sub: "型付きデータへ変換", badge: "ROWS ✓", caption: "取得したレコードをアプリのオブジェクトや JSON として返し、処理を続行します。" }
      ]
    },
    sec: {
      title: "アニメーションで見る：認証・暗号化と安全な検証",
      loopBack: false,
      steps: [
        { icon: "user", label: "資格情報・平文", sub: "ID / パスワード / 原文", badge: "INPUT", caption: "ユーザーからの認証情報や保護したいデータを受け取ります。" },
        { icon: "lock", label: "鍵・ハッシュ処理", sub: "暗号化・署名生成", badge: "SIGN / ENC", caption: "秘密鍵や安全なハッシュ関数を使い、改ざんや盗聴を防ぐ形式へ変換します。" },
        { icon: "network", label: "安全な通信路", sub: "TLS / トークン送付", badge: "TLS 1.3", caption: "暗号化された経路または署名付きトークンで、ネットワーク越しに受け渡します。" },
        { icon: "shield", label: "署名・権限検証", sub: "正当性を確認", badge: "VERIFIED ✓", caption: "改ざんが無いことと権限を確認できたリクエストだけを通し、安全を守ります。" }
      ]
    },
    cpu: {
      title: "アニメーションで見る：命令実行とメモリ階層",
      loopBack: true,
      steps: [
        { icon: "fileCode", label: "命令フェッチ", sub: "プログラムから取得", badge: "FETCH", caption: "CPU はプログラムカウンタが指すアドレスから次の機械語命令を読み込みます。" },
        { icon: "hammer", label: "デコード", sub: "操作と対象を解釈", badge: "DECODE", caption: "「どのレジスタ同士を足すか」「どこから読むか」を制御回路が解読します。" },
        { icon: "cpu", label: "ALU 演算", sub: "クロックに同期実行", badge: "EXECUTE", caption: "演算器（ALU）が高速に計算を行い、結果をレジスタへ一時保持します。" },
        { icon: "database", label: "キャッシュ・RAM", sub: "階層メモリへ保存", badge: "L1 HIT", caption: "よく使うデータは超高速なキャッシュに置き、主記憶（RAM）への待ちを減らします。" }
      ]
    },
    linux: {
      title: "アニメーションで見る：コマンドからカーネル・環境制御まで",
      loopBack: false,
      steps: [
        { icon: "term", label: "シェル入力", sub: "コマンド・引数解析", badge: "$ CMD", caption: "端末から入力されたコマンドとオプションをシェルが解釈し、実行準備をします。" },
        { icon: "cpu", label: "システムコール", sub: "カーネルへ依頼", badge: "SYSCALL", caption: "ファイル・プロセス・ネットワークの操作はすべて OS カーネルへ安全に橋渡しされます。" },
        { icon: "box", label: "隔離・リソース制御", sub: "権限 / Namespace", badge: "ISOLATE", caption: "ユーザー権限や cgroups / コンテナ境界に従い、許された範囲で処理を進めます。" },
        { icon: "server", label: "標準出力・反映", sub: "結果返却・ログ記録", badge: "EXIT 0", caption: "実行結果が標準出力やサービス状態に反映され、終了コード 0 で完了を伝えます。" }
      ]
    },
    lang: {
      title: "アニメーションで見る：ソースコードが実行されるまで",
      loopBack: false,
      steps: [
        { icon: "fileCode", label: "ソースコード", sub: "人間が書く記述", badge: "SOURCE", caption: "意図をわかりやすく表現したコードから処理が始まります。" },
        { icon: "layers", label: "構文解析 (AST)", sub: "構造木へ分解", badge: "PARSE", caption: "字句に分割し、式や関数の入れ子関係を表す抽象構文木（AST）を組み立てます。" },
        { icon: "shield", label: "型・静的検査", sub: "実行前にバグ検出", badge: "TYPE OK", caption: "型の整合性や安全ルールを検証し、実行時エラーの原因を事前に防ぎます。" },
        { icon: "zap", label: "変換・実行", sub: "最適化して動作", badge: "RUN ✓", caption: "バイトコードや機械語へ変換・最適化され、コンピュータ上で高速に動きます。" }
      ]
    },
    tool: {
      title: "アニメーションで見る：開発フローの自動化パイプライン",
      loopBack: false,
      steps: [
        { icon: "gitBranch", label: "変更・入力", sub: "コード保存 / コミット", badge: "CHANGE", caption: "コードの変更やコマンド実行をきっかけに開発ツールの処理が走り出します。" },
        { icon: "check", label: "検証・解析", sub: "Lint / テスト / 依存解決", badge: "CHECK", caption: "依存関係の解決や自動テスト・静的解析で品質と整合性を素早く確認します。" },
        { icon: "hammer", label: "変換・ビルド", sub: "最適化・バンドル", badge: "BUILD", caption: "不要コードの削減や変換・パッケージ化を並列で行い、成果物を生成します。" },
        { icon: "box", label: "出力・反映", sub: "即時プレビュー / 配布", badge: "READY ✓", caption: "再現性のある成果物ができあがり、手元の確認や本番配布へ安全につなげます。" }
      ]
    }
  };

  function pickMotionScene() {
    const slug = (location.pathname.split("/").pop() || "").replace(/\.html$/, "").toLowerCase();
    const topics = (guideMeta?.topics || []).join(" ");
    const hay = `${slug} ${meta.title || ""} ${topics}`.toLowerCase();
    if (/auth|jwt|oauth|crypto|tls|ssl|websec|helmet|security|permission|devise|pundit|sanctum|passport|better-auth|認証|暗号|セキュリティ/.test(hay)) return MOTION_SCENES.sec;
    if (/sql|orm|prisma|drizzle|gorm|diesel|seaorm|ef-core|dapper|jooq|mybatis|redis|ioredis|database|mongo|sqlite|alembic|flyway|activerecord|eloquent|search|db/.test(hay)) return MOTION_SCENES.db;
    if (/react|vue|svelte|solid|angular|qwik|preact|alpine|htmx|tailwind|css|sass|gsap|framer|three|pixi|d3|chart|zustand|redux|jotai|pinia|ui|フロント|アニメーション|状態管理/.test(hay)) return MOTION_SCENES.ui;
    if (/cpu|memory|binary|logic|cache|storage|linker|compiler|boot|os-process|assembly|gpu|hardware|ハードウェア|メモリ/.test(hay)) return MOTION_SCENES.cpu;
    if (inferredKind === "linux" || /docker|kubernetes|podman|ssh|nginx|apache|systemd|shell|bash|linux|wireguard|tmux/.test(hay)) return MOTION_SCENES.linux;
    if (inferredKind === "fw" || /http|dns|api|rest|graphql|websocket|socket|grpc|proxy|express|fastify|hono|axum|gin|echo|flask|fastapi|django|rails|laravel|spring|ktor|net/.test(hay)) return MOTION_SCENES.http;
    if (inferredKind === "lang") return MOTION_SCENES.lang;
    return MOTION_SCENES.tool;
  }

  function createMotionExplainer(customDiagram = null) {
    const stripTags = (s) => String(s || "").replace(/<[^>]+>/g, "").trim();
    const trunc = (s, n) => { const arr = [...s]; return arr.length > n ? arr.slice(0, n - 1).join("") + "…" : s; };
    let scene;
    if (customDiagram && Array.isArray(customDiagram.steps) && customDiagram.steps.length >= 2 && customDiagram.steps.length <= 5) {
      const ds = customDiagram.steps;
      const arrows = customDiagram.arrows || [];
      scene = {
        title: stripTags(customDiagram.heading || customDiagram.title) || "アニメーションで見る：仕組みの流れ",
        loopBack: false,
        arrows: arrows.map(a => trunc(stripTags(a), 12)),
        footerNote: stripTags(customDiagram.caption || ""),
        steps: ds.map((s, i) => {
          const lbl = stripTags(s.label);
          const sub = stripTags(s.sub || "");
          const nextArr = stripTags(arrows[i] || "");
          const caption = `${lbl}${sub ? `（${sub}）` : ""}${nextArr ? ` →「${nextArr}」で次へ進みます。` : i === ds.length - 1 ? " で一連の流れが完了します。" : " へ処理を進めます。"}`;
          return {
            icon: s.icon || inferConceptIcon(`${lbl} ${sub}`),
            label: trunc(lbl, 13),
            sub: trunc(sub, 16),
            badge: `STEP ${String(i + 1).padStart(2, "0")}`,
            caption
          };
        })
      };
    } else {
      scene = pickMotionScene();
    }

    const steps = scene.steps;
    const N = steps.length;
    const el = document.createElement("section");
    el.className = "motion-player";
    el.setAttribute("aria-label", scene.title);

    // Compute balanced layout for 2..5 steps across viewBox width 840 (generous arrow-label room)
    const W = 840;
    const padX = N <= 3 ? 42 : 16;
    const gap = N === 2 ? 140 : N === 3 ? 78 : N === 4 ? 58 : 34;
    const cardW = Math.floor((W - padX * 2 - gap * (N - 1)) / N);
    const cardH = 104, cardY = 48;
    const cardX = steps.map((_, i) => padX + i * (cardW + gap));
    const centers = cardX.map(x => x + cardW / 2);
    const cy = cardY + cardH / 2;

    const svgTracks = Array.from({ length: N - 1 }, (_, i) => {
      const x1 = cardX[i] + cardW, x2 = cardX[i + 1], mx = (x1 + x2) / 2;
      const arrText = scene.arrows?.[i] || "";
      return `<g data-mp-track="${i}">
        <line x1="${x1 + 3}" y1="${cy}" x2="${x2 - 8}" y2="${cy}" stroke="#27324b" stroke-width="2.5" stroke-linecap="round"/>
        <line class="mp-track-lit" x1="${x1 + 3}" y1="${cy}" x2="${x2 - 8}" y2="${cy}" stroke="var(--accent)" stroke-width="2.5" stroke-dasharray="5 5" stroke-linecap="round" opacity="0.25"/>
        <path d="M${x2 - 11} ${cy - 5} L${x2 - 3} ${cy} L${x2 - 11} ${cy + 5}" fill="none" stroke="#475569" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="mp-track-head"/>
        ${arrText ? `<text x="${mx}" y="${cy - 12}" text-anchor="middle" font-family="-apple-system,sans-serif" font-size="9.5" font-weight="700" fill="var(--accent)" opacity="0.95">${esc(arrText)}</text>` : ""}
      </g>`;
    }).join("");

    const loopArc = scene.loopBack
      ? `<path data-mp-return d="M ${centers[N - 1]} ${cardY + cardH + 2} C ${centers[N - 1]} 188, ${centers[0]} 188, ${centers[0]} ${cardY + cardH + 6}" fill="none" stroke="var(--accent-warm)" stroke-width="1.8" stroke-dasharray="5 5" opacity="0.22"/>
         <path data-mp-return-head d="M ${centers[0] - 5} ${cardY + cardH + 11} L ${centers[0]} ${cardY + cardH + 3} L ${centers[0] + 5} ${cardY + cardH + 11}" fill="none" stroke="var(--accent-warm)" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" opacity="0.25"/>`
      : "";

    const badgeW = Math.min(88, cardW - 20);
    const svgNodes = steps.map((s, i) => {
      const x = cardX[i];
      const icoPath = UI_ICONS[s.icon] || UI_ICONS.sparkles;
      const lblSize = N >= 5 ? 11 : 12.2;
      const subSize = N >= 5 ? 9.2 : 10;
      return `<g data-mp-node="${i}" style="cursor:pointer;">
        <rect class="mp-ripple" x="${x}" y="${cardY}" width="${cardW}" height="${cardH}" rx="12" fill="none" stroke="var(--accent)" stroke-width="2" opacity="0"/>
        <rect class="mp-card" x="${x}" y="${cardY}" width="${cardW}" height="${cardH}" rx="12" fill="#131928" stroke="#28334d" stroke-width="1.5"/>
        <rect class="mp-badge-bg" x="${x + (cardW - badgeW) / 2}" y="${cardY - 12}" width="${badgeW}" height="20" rx="10" fill="#182034" stroke="#313f60" stroke-width="1" opacity="0.55"/>
        <text class="mp-badge-txt" x="${x + cardW / 2}" y="${cardY + 1.5}" text-anchor="middle" font-family="Menlo,monospace" font-size="9.5" font-weight="700" fill="#94a3b8">${esc(s.badge)}</text>
        <rect class="mp-ico-bg" x="${x + cardW / 2 - 17}" y="${cardY + 17}" width="34" height="34" rx="9" fill="#1b2338" stroke="#2c3959" stroke-width="1"/>
        <g class="mp-ico" transform="translate(${x + cardW / 2 - 10}, ${cardY + 24}) scale(0.833)" fill="none" stroke="#94a3b8" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${icoPath}</g>
        <text class="mp-lbl" x="${x + cardW / 2}" y="${cardY + 70}" text-anchor="middle" font-family="-apple-system,sans-serif" font-size="${lblSize}" font-weight="700" fill="#e2e8f0">${esc(s.label)}</text>
        <text class="mp-sub" x="${x + cardW / 2}" y="${cardY + 88}" text-anchor="middle" font-family="-apple-system,sans-serif" font-size="${subSize}" fill="#8c99b5">${esc(s.sub)}</text>
      </g>`;
    }).join("");

    const totalSec = (N * 2.4).toFixed(1);
    el.innerHTML = `
      <div class="motion-head">
        <div class="motion-head-left">
          <span class="motion-live-pill"><span class="motion-live-dot"></span>MOTION</span>
          <span class="motion-title">${esc(scene.title)}</span>
        </div>
        <div class="motion-controls">
          <button type="button" class="motion-btn" data-mp-speed title="再生速度を変更">1x</button>
          <button type="button" class="motion-btn" data-mp-replay aria-label="最初から再生">${uiIcon("rotateCcw")}</button>
          <button type="button" class="motion-btn primary" data-mp-toggle>${uiIcon("pause")}<span>一時停止</span></button>
        </div>
      </div>
      <div class="motion-stage">
        <svg class="motion-svg" viewBox="0 0 840 194" role="img" aria-label="${esc(scene.title)}">
          <defs>
            <filter id="mpGlow" x="-50%" y="-50%" width="200%" height="200%">
              <feGaussianBlur stdDeviation="4" result="b"/>
              <feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge>
            </filter>
          </defs>
          ${svgTracks}
          ${loopArc}
          ${svgNodes}
          <g data-mp-packet opacity="0">
            <circle data-mp-trail2 cx="0" cy="${cy}" r="3.5" fill="var(--accent)" opacity="0.28"/>
            <circle data-mp-trail1 cx="0" cy="${cy}" r="5" fill="var(--accent)" opacity="0.52"/>
            <circle data-mp-orb cx="0" cy="${cy}" r="7" fill="#fff" stroke="var(--accent)" stroke-width="3" filter="url(#mpGlow)"/>
          </g>
        </svg>
      </div>
      <div class="motion-subtitle">
        <span class="motion-sub-badge" data-mp-step>01 / 0${N}</span>
        <span class="motion-sub-text" data-mp-cap>${esc(steps[0].caption)}</span>
      </div>
      ${scene.footerNote ? `<div class="motion-subtitle" style="border-top:1px dashed #1e263a; background:#0c101b; min-height:auto; padding:7px 15px; font-size:0.78rem; color:#94a3b8;">${uiIcon("info")}<span style="margin-left:4px;">${esc(scene.footerNote)}</span></div>` : ""}
      <div class="motion-timeline">
        <div class="motion-steps-dots">${steps.map((_, i) => `<button type="button" class="motion-step-chip ${i === 0 ? "active" : ""}" data-mp-jump="${i}">0${i + 1}</button>`).join("")}</div>
        <div class="motion-scrub" data-mp-scrub role="slider" aria-label="アニメーション再生位置" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0">
          <div class="motion-scrub-fill" data-mp-fill></div>
        </div>
        <span class="motion-time" data-mp-time>0.0s / ${totalSec}s</span>
      </div>
    `;

    const DURATION = N * 2400;
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    let playing = !reduced;
    let visible = false;
    let speed = 1;
    let elapsed = 0;
    let lastTs = null;
    let rafId = null;
    let lastStep = -1;

    const toggleBtn = el.querySelector("[data-mp-toggle]");
    const speedBtn = el.querySelector("[data-mp-speed]");
    const fillEl = el.querySelector("[data-mp-fill]");
    const scrubEl = el.querySelector("[data-mp-scrub]");
    const timeEl = el.querySelector("[data-mp-time]");
    const stepBadge = el.querySelector("[data-mp-step]");
    const capEl = el.querySelector("[data-mp-cap]");
    const pkt = el.querySelector("[data-mp-packet]");
    const orb = el.querySelector("[data-mp-orb]");
    const tr1 = el.querySelector("[data-mp-trail1]");
    const tr2 = el.querySelector("[data-mp-trail2]");
    const nodeEls = [...el.querySelectorAll("[data-mp-node]")];
    const trackEls = [...el.querySelectorAll("[data-mp-track]")];
    const jumpBtns = [...el.querySelectorAll("[data-mp-jump]")];
    const retArc = el.querySelector("[data-mp-return]");
    const retHead = el.querySelector("[data-mp-return-head]");

    const syncToggleUi = () => {
      el.classList.toggle("is-paused", !playing);
      toggleBtn.innerHTML = playing ? `${uiIcon("pause")}<span>一時停止</span>` : `${uiIcon("play")}<span>再生</span>`;
    };

    const renderFrame = (ms) => {
      const p = (ms % DURATION) / DURATION;
      const seg = p * N;
      const idx = Math.min(N - 1, Math.floor(seg));
      const local = seg - idx;

      fillEl.style.width = `${(p * 100).toFixed(2)}%`;
      scrubEl.setAttribute("aria-valuenow", String(Math.round(p * 100)));
      timeEl.textContent = `${(ms / 1000).toFixed(1)}s / ${totalSec}s`;

      if (idx !== lastStep) {
        lastStep = idx;
        stepBadge.textContent = `0${idx + 1} / 0${N}`;
        capEl.textContent = steps[idx].caption;
        jumpBtns.forEach((b, i) => b.classList.toggle("active", i === idx));
      }

      nodeEls.forEach((g, i) => {
        const active = i === idx;
        const done = i < idx;
        const card = g.querySelector(".mp-card");
        const icoBg = g.querySelector(".mp-ico-bg");
        const ico = g.querySelector(".mp-ico");
        const badgeBg = g.querySelector(".mp-badge-bg");
        const badgeTxt = g.querySelector(".mp-badge-txt");
        const ripple = g.querySelector(".mp-ripple");
        card.setAttribute("stroke", active ? "var(--accent)" : done ? "#3b4c70" : "#28334d");
        card.setAttribute("stroke-width", active ? "2.2" : "1.5");
        card.setAttribute("fill", active ? "#1a2136" : "#131928");
        icoBg.setAttribute("fill", active ? "var(--accent)" : "#1b2338");
        ico.setAttribute("stroke", active ? "#ffffff" : done ? "#cbd5e1" : "#94a3b8");
        badgeBg.setAttribute("opacity", active ? "1" : done ? "0.75" : "0.45");
        badgeBg.setAttribute("stroke", active ? "var(--accent)" : "#313f60");
        badgeTxt.setAttribute("fill", active ? "#ffffff" : "#94a3b8");
        if (active && local < 0.55) {
          const rt = local / 0.55;
          const pad = rt * 10;
          ripple.setAttribute("x", String(cardX[i] - pad));
          ripple.setAttribute("y", String(cardY - pad));
          ripple.setAttribute("width", String(cardW + pad * 2));
          ripple.setAttribute("height", String(cardH + pad * 2));
          ripple.setAttribute("opacity", String((1 - rt) * 0.7));
        } else {
          ripple.setAttribute("opacity", "0");
        }
      });

      trackEls.forEach((t, i) => {
        const lit = t.querySelector(".mp-track-lit");
        const head = t.querySelector(".mp-track-head");
        const on = i < idx || (i === idx && local > 0.55);
        lit.setAttribute("opacity", on ? "0.95" : "0.22");
        head.setAttribute("stroke", on ? "var(--accent)" : "#475569");
      });

      if (idx < N - 1 && local >= 0.55) {
        const t = Math.min(1, (local - 0.55) / 0.43);
        const ease = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
        const x1 = cardX[idx] + cardW, x2 = cardX[idx + 1];
        const px = x1 + (x2 - x1) * ease;
        pkt.setAttribute("opacity", "1");
        orb.setAttribute("cx", String(px)); orb.setAttribute("cy", String(cy));
        tr1.setAttribute("cx", String(Math.max(x1, px - 10))); tr1.setAttribute("cy", String(cy));
        tr2.setAttribute("cx", String(Math.max(x1, px - 20))); tr2.setAttribute("cy", String(cy));
      } else if (idx === N - 1 && scene.loopBack && local >= 0.55) {
        const t = Math.min(1, (local - 0.55) / 0.43);
        const u = 1 - t;
        const p0x = centers[N - 1], p0y = cardY + cardH + 2;
        const p1x = centers[N - 1], p1y = 188;
        const p2x = centers[0], p2y = 188;
        const p3x = centers[0], p3y = cardY + cardH + 6;
        const bx = u*u*u*p0x + 3*u*u*t*p1x + 3*u*t*t*p2x + t*t*t*p3x;
        const by = u*u*u*p0y + 3*u*u*t*p1y + 3*u*t*t*p2y + t*t*t*p3y;
        pkt.setAttribute("opacity", "1");
        orb.setAttribute("cx", String(bx)); orb.setAttribute("cy", String(by));
        tr1.setAttribute("cx", String(bx)); tr1.setAttribute("cy", String(by));
        tr2.setAttribute("cx", String(bx)); tr2.setAttribute("cy", String(by));
        if (retArc) retArc.setAttribute("opacity", "0.85");
        if (retHead) retHead.setAttribute("opacity", "0.95");
      } else {
        pkt.setAttribute("opacity", "0");
        if (retArc) retArc.setAttribute("opacity", "0.22");
        if (retHead) retHead.setAttribute("opacity", "0.25");
      }
    };

    const tick = (ts) => {
      if (!playing || !visible) { lastTs = null; rafId = null; return; }
      if (lastTs !== null) elapsed = (elapsed + (ts - lastTs) * speed) % DURATION;
      lastTs = ts;
      renderFrame(elapsed);
      rafId = requestAnimationFrame(tick);
    };
    const ensureLoop = () => { if (playing && visible && !rafId) { lastTs = null; rafId = requestAnimationFrame(tick); } };

    toggleBtn.addEventListener("click", () => { playing = !playing; syncToggleUi(); if (playing) ensureLoop(); });
    el.querySelector("[data-mp-replay]").addEventListener("click", () => { elapsed = 0; renderFrame(0); playing = true; syncToggleUi(); ensureLoop(); });
    speedBtn.addEventListener("click", () => { speed = speed === 1 ? 0.5 : speed === 0.5 ? 1.5 : 1; speedBtn.textContent = speed === 0.5 ? "0.5x" : speed === 1.5 ? "1.5x" : "1x"; });
    el.addEventListener("click", (e) => {
      const jmp = e.target.closest("[data-mp-jump]");
      if (jmp) { elapsed = Number(jmp.dataset.mpJump) * (DURATION / N) + 60; renderFrame(elapsed); return; }
      const nd = e.target.closest("[data-mp-node]");
      if (nd) { elapsed = Number(nd.dataset.mpNode) * (DURATION / N) + 60; renderFrame(elapsed); }
    });
    scrubEl.addEventListener("click", (e) => {
      const r = scrubEl.getBoundingClientRect();
      const ratio = Math.min(0.999, Math.max(0, (e.clientX - r.left) / Math.max(1, r.width)));
      elapsed = ratio * DURATION;
      renderFrame(elapsed);
    });

    if ("IntersectionObserver" in window) {
      const io = new IntersectionObserver((entries) => {
        visible = entries[0]?.isIntersecting ?? false;
        if (visible) ensureLoop();
      }, { threshold: 0.15 });
      io.observe(el);
    } else {
      visible = true;
      ensureLoop();
    }
    syncToggleUi();
    renderFrame(0);
    return el;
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
    const ch1Banner = idx === 0 ? `
      <div class="guide-banner">
        <img class="guide-banner-art" src="../assets/img/kind-${esc(inferredKind)}.jpg" alt="" aria-hidden="true" loading="eager" />
        <div class="guide-banner-content">
          <div class="guide-banner-kicker">${uiIcon("sparkles")}<span>触って理解するインタラクティブ解説</span></div>
          <div class="guide-banner-stats">
            <span class="guide-stat-pill">${uiIcon("book")}<span>全 ${totalChapters} 章</span></span>
            ${demoCount ? `<span class="guide-stat-pill">${uiIcon("term")}<span>体験デモ ${demoCount} 個</span></span>` : ""}
            ${diagramCount ? `<span class="guide-stat-pill">${uiIcon("diagram")}<span>図解 ${diagramCount} 枚</span></span>` : ""}
            ${hasQuiz ? `<span class="guide-stat-pill">${uiIcon("quiz")}<span>確認クイズ付き</span></span>` : ""}
          </div>
        </div>
      </div>` : "";
    sec.innerHTML = `
      ${ch1Banner}
      <div class="chapter-header">
        <div class="chapter-eyebrow">Chapter ${String(idx + 1).padStart(2, "0")} / ${String(totalChapters).padStart(2, "0")}<span class="chapter-kind">${uiIcon(kindIcon)}${kindLabel}</span></div>
        <h1>${ch.titleHtml}</h1>
        <p class="lead${longLead ? " lead-long" : ""}">${ch.leadHtml}</p>
      </div>
    `;
    const hasSlideDeck = (ch.blocks || []).some(b => b.type === "slide-deck");
    const ch1FlowDiag = idx === 0 && !hasSlideDeck
      ? (ch.blocks || []).find(b => b.type === "diagram" && !b.nested && Array.isArray(b.steps) && b.steps.length >= 2 && b.steps.length <= 5)
      : null;
    if (idx === 0 && !ch1FlowDiag && !hasSlideDeck) sec.appendChild(createMotionExplainer());
    (ch.blocks || []).forEach(block => {
      if (block === ch1FlowDiag) {
        const h2 = makeHeading(block);
        if (h2) sec.appendChild(h2);
        sec.appendChild(createMotionExplainer(block));
      } else {
        sec.appendChild(renderBlock(block, idx));
      }
    });

    const footer = document.createElement("div");
    footer.className = "chapter-footer";
    const isLast = idx === totalChapters - 1;
    const nextTitle = !isLast ? cfg.chapters[idx + 1].navTitle : "";
    footer.innerHTML = `
      ${idx > 0 ? `<button class="btn" data-prev>${uiIcon("arrowLeft")}<span>戻る</span></button>` : `<span style="font-size:0.8rem; color:var(--text-muted);">デモを操作するか「次へ」で完了マークが付きます</span>`}
      ${isLast ? `<button class="btn btn-success" data-finish>${uiIcon("trophy")}<span>ガイド完了</span></button>` : `<button class="btn btn-primary" data-next><span>次へ：${esc(nextTitle)}</span>${uiIcon("arrowRight")}</button>`}
    `;
    footer.querySelector("[data-prev]")?.addEventListener("click", () => goToChapter(idx - 1));
    footer.querySelector("[data-next]")?.addEventListener("click", () => { markDone(idx); goToChapter(idx + 1); });
    footer.querySelector("[data-finish]")?.addEventListener("click", () => { markDone(idx); launchConfetti(); showToast("全チャプター完了！"); });
    sec.appendChild(footer);
    mainRoot.appendChild(sec);
  });

  // Reading scroll progress bar & floating scroll-to-top button
  const readBar = document.getElementById("readProgress");
  const topBtn = document.createElement("button");
  topBtn.type = "button";
  topBtn.className = "scroll-top-btn";
  topBtn.setAttribute("aria-label", "ページ上部へ戻る");
  topBtn.innerHTML = uiIcon("arrowUp");
  topBtn.addEventListener("click", () => window.scrollTo({ top: 0, behavior: "smooth" }));
  document.body.appendChild(topBtn);
  const updateScrollUi = () => {
    const doc = document.documentElement;
    const max = Math.max(1, doc.scrollHeight - window.innerHeight);
    if (readBar) readBar.style.width = `${Math.min(100, Math.max(0, (window.scrollY / max) * 100))}%`;
    topBtn.classList.toggle("show", window.scrollY > 420);
  };
  window.addEventListener("scroll", updateScrollUi, { passive: true });
  updateScrollUi();

  document.getElementById("resetBtn").addEventListener("click", () => {
    state = defaultState();
    saveState(); applyTheme(); renderNav();
    resetHooks.forEach(fn => fn());
    showToast("進捗とデモをリセットしました");
  });

  renderNav();
})();

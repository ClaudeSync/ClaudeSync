// Claude's answers are written in Markdown. `parse` turns them into a small tree, `render` turns the tree
// into elements. Text is only ever inserted as text, so nothing in an answer can become markup or script.
import { h, icon } from "./dom.js";

const INLINE = /(`+)([^]*?[^`])\1(?!`)|\*\*([^\s*](?:[^]*?[^\s])?)\*\*(?!\*)|__([^\s_](?:[^]*?[^\s])?)__(?!\w)|\*([^\s*](?:[^*]*?[^\s*])?)\*(?!\*)|(?<!\w)_([^\s_](?:[^_]*?[^\s_])?)_(?!\w)|~~([^\s~](?:[^]*?[^\s])?)~~|!?\[([^\]]*)\]\(\s*<?([^\s()<>]*(?:\([^\s()]*\)[^\s()<>]*)*)>?(?:\s+"[^"]*")?\s*\)|(https?:\/\/[^\s<>"'`\])]+[^\s<>"'`\]).,;:!?])|\\([\\`*_{}[\]()#+\-.!~|>])/g;

/** Text with bold, code and links as [kind, …] entries; plain text stays a string. */
export function inline(text) {
  const out = [];
  let at = 0;
  for (const m of text.matchAll(INLINE)) {
    if (m.index > at) out.push(text.slice(at, m.index));
    at = m.index + m[0].length;
    if (m[1]) out.push(["code", m[2].replace(/^ (.*[^ ].*) $/, "$1")]);
    else if (m[3] ?? m[4]) out.push(["strong", inline(m[3] ?? m[4])]);
    else if (m[5] ?? m[6]) out.push(["em", inline(m[5] ?? m[6])]);
    else if (m[7]) out.push(["del", inline(m[7])]);
    else if (m[9] !== undefined) out.push(["link", m[9], inline(m[8] || m[9])]);
    else if (m[10]) out.push(["link", m[10], [m[10]]]);
    else if (m[11]) out.push(m[11]);
    else out.push(m[0]);
  }
  if (at < text.length) out.push(text.slice(at));
  return out;
}

const ITEM = /^(\s*)([-*+]|\d{1,9}[.)])(\s+|$)/;
const cells = (line) => line.trim().replace(/^\||\|$/g, "").split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, "|"));
const indent = (line) => line.match(/^\s*/)[0].replace(/\t/g, "    ").length;

export function parse(source) {
  return blocks(source.replace(/\r\n?/g, "\n").split("\n"), 0);
}
function blocks(lines, depth) {
  const out = [];
  let i = 0, text = [];
  const flush = () => { if (text.length) out.push(["p", inline(text.join("\n").trim())]); text = []; };
  while (i < lines.length) {
    const line = lines[i];
    const fence = line.match(/^\s{0,3}(`{3,}|~{3,})\s*([^`]*)$/);
    if (fence) {
      flush();
      const body = [], shift = indent(line);
      const close = new RegExp(`^\\s{0,3}${fence[1][0]}{${fence[1].length},}\\s*$`);
      for (i++; i < lines.length && !close.test(lines[i]); i++) body.push(lines[i].slice(Math.min(shift, indent(lines[i]))));
      i++;
      out.push(["pre", fence[2].trim().split(/\s+/)[0] || "", body.join("\n")]);
      continue;
    }
    if (!line.trim()) { flush(); i++; continue; }
    const head = line.match(/^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/);
    if (head) { flush(); out.push(["h", head[1].length, inline(head[2])]); i++; continue; }
    if (/^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(line)) { flush(); out.push(["hr"]); i++; continue; }
    if (/^\s{0,3}>/.test(line) && depth < 12) {
      flush();
      const inner = [];
      while (i < lines.length && /^\s{0,3}>/.test(lines[i])) inner.push(lines[i++].replace(/^\s{0,3}> ?/, ""));
      out.push(["quote", blocks(inner, depth + 1)]);
      continue;
    }
    if (line.includes("|") && /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/.test(lines[i + 1] || "") && lines[i + 1].includes("-") && cells(lines[i + 1]).length === cells(line).length) {
      flush();
      const top = cells(line).map(inline), rows = [];
      for (i += 2; i < lines.length && lines[i].includes("|") && lines[i].trim(); i++) rows.push(cells(lines[i]).slice(0, top.length).map(inline));
      out.push(["table", top, rows]);
      continue;
    }
    const item = line.match(ITEM);
    // A number in the middle of a paragraph only starts a list if it is a 1.
    if (item && depth < 12 && (!text.length || !/\d/.test(item[2]) || parseInt(item[2]) === 1)) {
      flush();
      const ordered = /\d/.test(item[2]), items = [], base = indent(line);
      while (i < lines.length) {
        const m = lines[i].match(ITEM);
        if (!m || indent(lines[i]) >= base + 2 || indent(lines[i]) < base || /\d/.test(m[2]) !== ordered) break;
        const width = m[0].length || 2, body = [lines[i].slice(m[0].length)];
        for (i++; i < lines.length; i++) {
          if (!lines[i].trim()) {
            const next = lines.slice(i).find((l) => l.trim());
            if (!next || indent(next) < base + 2) break;
            body.push("");
          } else if (indent(lines[i]) >= base + 2) body.push(lines[i].slice(Math.min(width, indent(lines[i]))));
          else if (ITEM.test(lines[i]) || /^\s{0,3}(#{1,6}\s|>|`{3}|~{3})/.test(lines[i])) break;
          else body.push(lines[i]);
        }
        const task = body[0].match(/^\[([ xX])\]\s+/);
        if (task) body[0] = body[0].slice(task[0].length);
        items.push({ task: task ? task[1] !== " " : null, body: blocks(body, depth + 1) });
        let skip = i;
        while (skip < lines.length && !lines[skip].trim()) skip++;
        const again = lines[skip]?.match(ITEM);
        if (again && indent(lines[skip]) >= base && indent(lines[skip]) < base + 2 && /\d/.test(again[2]) === ordered) i = skip;
      }
      out.push(["list", ordered ? parseInt(item[2]) : null, items]);
      continue;
    }
    text.push(line.trimStart());
    i++;
  }
  flush();
  return out;
}

// ---------------------------------------------------------------- Elements

let openLink = () => {};
/** `open` receives the address of a clicked link. */
export function onLink(open) { openLink = open; }

const isWeb = (url) => /^(https?:\/\/|mailto:)/i.test(url);
function spans(parts) {
  return parts.flatMap((p) => {
    if (typeof p === "string") return p.split(/ {2,}\n|\n/).flatMap((s, i) => (i ? [h("br"), s] : [s]));
    const [kind, a, b] = p;
    if (kind === "code") return h("code", {}, a);
    if (kind !== "link") return h(kind, {}, spans(a));
    return isWeb(a) ? h("a", { href: a, title: a, onclick: (ev) => { ev.preventDefault(); openLink(a); } }, spans(b)) : h("code", {}, spans(b));
  });
}
export function copyButton(text, label = "Copy") {
  const button = h("button", { type: "button", class: "icon", title: label, "aria-label": label, onclick: async () => {
    await navigator.clipboard.writeText(typeof text === "function" ? text() : text);
    button.replaceChildren(icon("check"));
    setTimeout(() => button.replaceChildren(icon("copy")), 1500);
  } }, icon("copy"));
  return button;
}
export function render(tree) {
  return tree.map(([kind, a, b]) => {
    switch (kind) {
      case "p": return h("p", {}, spans(a));
      case "h": return h(`h${Math.min(a + 1, 6)}`, {}, spans(b));
      case "hr": return h("hr");
      case "quote": return h("blockquote", {}, render(a));
      case "pre": return h("div", { class: "pre" }, h("div", { class: "lang" }, h("span", {}, a || "text"), copyButton(b, "Copy this code")), h("pre", { tabindex: 0 }, h("code", {}, b)));
      case "table": return h("div", { class: "table" }, h("table", {}, h("thead", {}, h("tr", {}, a.map((c) => h("th", {}, spans(c))))), h("tbody", {}, b.map((r) => h("tr", {}, r.map((c) => h("td", {}, spans(c))))))));
      case "list": return h(a === null ? "ul" : "ol", { start: a > 1 ? a : undefined }, b.map((item) => {
        // A single paragraph does not need the space around paragraphs.
        const only = item.body.length && item.body[0][0] === "p";
        const kids = only ? [h("span", {}, spans(item.body[0][1])), ...render(item.body.slice(1))] : render(item.body);
        return h("li", { class: item.task === null ? undefined : "task" }, item.task !== null && h("input", { type: "checkbox", checked: item.task, disabled: true }), kids);
      }));
      default: return "";
    }
  });
}
export const markdown = (text) => render(parse(text));

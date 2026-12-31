// Small helpers for building the page.
export const $ = (id) => document.getElementById(id);
export const post = (cmd, data = {}) => window.ipc.postMessage(JSON.stringify({ cmd, ...data }));
export const newId = () => [...crypto.getRandomValues(new Uint8Array(8))].map((b) => b.toString(16).padStart(2, "0")).join("");
export const COLORS = ["#d97757", "#7ea6d9", "#9bbf7a", "#d9a5c7", "#e0b35c", "#79bdb4", "#a897e0", "#c9c2b0"];

/** Builds an element. User text only ever goes in as text, never as markup. */
export function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "color") el.style.setProperty("--c", v);
    else if (k === "value" || k === "checked" || k === "readOnly") el[k] = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  el.append(...kids.flat().filter((x) => x !== null && x !== undefined && x !== false));
  return el;
}

const PATHS = {
  play: "M5.500 3.500l7 4.500-7 4.500z", queue: "M2.500 4h11M2.500 8h11M2.500 12h5.500M12 10v4M10 12h4",
  windows: "M2.500 5.500h8v7h-8zM5.500 5.500v-2h8v7h-3",
  dots: "M3.500 8h.01M8 8h.01M12.500 8h.01", down2: "M8 3v9.500M4 8.500l4 4 4-4",
  phone: "M5 2h6a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1zM7.200 11.800h1.600",
  board: "M2.500 3h11v10h-11zM6.200 3v10M9.800 3v10",   plus: "M8 3v10M3 8h10", close: "M4 4l8 8M12 4l-8 8", side: "M2.5 3.5h11v9h-11zM6 3.5v9",
  split: "M8 7.500V3M5.800 5L8 2.800 10.200 5M2.500 9.500h4v3.500h-4zM9.500 9.500h4v3.500h-4z",
  chat: "M9 3H4a1.5 1.5 0 0 0-1.5 1.5v7.5A1.5 1.5 0 0 0 4 13.5h7.5A1.5 1.5 0 0 0 13 12V7M11.5 2.5l2 2L8 10H6V8z",
  back: "M9.5 3.5L5 8l4.5 4.5", reload: "M13 8a5 5 0 1 1-1.500-3.600M13 2.500v3h-3", activity: "M2.500 3.500h11v9h-11zM10 3.500v9",
  big: "M9.500 3H13v3.500M6.500 13H3V9.500M13 3L9 7M3 13l4-4", small: "M13 7H9V3M3 9h4v4M9 7l4-4M7 9l-4 4", edit: "M10.500 3l2.500 2.500L6 12.500l-3 .5.5-3z",
  trash: "M3 4.500h10M6.500 4.500V3h3v1.500M4.500 4.500l.5 8.500h6l.5-8.500", note: "M4 2.500h8v11H4zM6 5.500h4M6 8h4",
  term: "M2.500 3.500h11v9h-11zM5 6.500L7 8.200 5 10M8.500 10.200H11", bubble: "M3 3.500h10v7H7.500L5 12.800v-2.300H3z", folder: "M2.500 4.500a1 1 0 0 1 1-1h3L8 5h4.500a1 1 0 0 1 1 1v5.500a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1z",
  open: "M4.500 6.300L8 9.800l3.500-3.500", clock: "M8 13.500a5.500 5.500 0 1 0 0-11 5.500 5.500 0 0 0 0 11zM8 5v3.200l2.200 1.300", bolt: "M8.800 2.500L4 9h3.500l-.7 4.500L11.800 7H8.200z", eye: "M1.800 8S4 4 8 4s6.200 4 6.200 4-2.200 4-6.200 4-6.200-4-6.200-4zM8 9.500a1.500 1.500 0 1 0 0-3 1.500 1.500 0 0 0 0 3z", shield: "M8 2.300l4.700 1.700v3.700c0 2.900-2 4.900-4.700 6-2.700-1.100-4.700-3.100-4.700-6V4z", skip: "M8 13.500a5.500 5.500 0 1 0 0-11 5.500 5.500 0 0 0 0 11zM4.200 4.200l7.600 7.600",
  send: "M8 13V3.500M4 7l4-4 4 4", stop: "M5 5h6v6H5z", copy: "M5.500 5.500h7v7h-7zM10.500 5.500v-2h-7v7h2", share: "M3 8h9M8.500 4L12.500 8l-4 4", file: "M4 2.500h5L12 5.500v8H4zM9 2.500v3h3",
  search: "M7 11.500a4.500 4.500 0 1 0 0-9 4.500 4.500 0 0 0 0 9zM10.300 10.300l3.200 3.200", down: "M8 2.500v8M4.500 7.500L8 11l3.500-3.500M3 13.500h10", check: "M3.500 8.500l3 3 6-7", web: "M8 13.500a5.500 5.500 0 1 0 0-11 5.500 5.500 0 0 0 0 11zM2.500 8h11M8 2.500c2 2 2 9 0 11M8 2.500c-2 2-2 9 0 11", open: "M4.500 6.500L8 10l3.500-3.500",
};
export function icon(name) {
  const s = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  s.setAttribute("viewBox", "0 0 16 16");
  s.setAttribute("class", "i");
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", PATHS[name]);
  s.append(path);
  return s;
}
export const iconButton = (name, label, onclick, cls = "") => h("button", { type: "button", class: `icon ${cls}`, title: label, "aria-label": label, onclick }, icon(name));
export const clock = (at) => new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
/** True if version `a`, like 2.6.0, comes after `b`. */
export function newer(a, b) {
  const n = (v) => (/^\d+\.\d+\.\d+$/.test(v || "") ? v.split(".").map(Number) : null), x = n(a), y = n(b), at = x && y ? x.findIndex((v, i) => v !== y[i]) : -1;
  return at >= 0 && x[at] > y[at];
}
export const today = () => new Date().toDateString();
export const plural = (n, one, many = one + "s") => `${n} ${n === 1 ? one : many}`;
export const elapsed = (since) => { const s = Math.max(0, Math.round((Date.now() - since) / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };

/** Replaces the content only if it changed, so hover, focus and scrolling survive. */
export function draw(el, signature, build) {
  const s = JSON.stringify(signature);
  if (el._drawn === s) return;
  el._drawn = s;
  el.replaceChildren(...[build()].flat(Infinity).filter(Boolean));
}
export function seg(el, options, value, pick) {
  draw(el, [options, value], () => options.map(([v, label]) => h("button", { type: "button", "aria-pressed": String(v === value), onclick: () => pick(v) }, label)));
}
/** "Today 14:20", "Yesterday", "3 Mar" or "3 Mar 2025". */
export function ago(at) {
  const d = new Date(at), days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(at).setHours(0, 0, 0, 0)) / 864e5);
  if (!at) return "";
  if (days <= 0) return clock(at);
  if (days === 1) return "Yesterday";
  return d.toLocaleDateString([], { day: "numeric", month: "short", year: d.getFullYear() === new Date().getFullYear() ? undefined : "numeric" });
}

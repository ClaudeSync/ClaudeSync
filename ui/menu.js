// Drop-down menus in the app's own look, in place of the system's lists.
import { h, icon } from "./dom.js";

let now = null, told = () => {};
/** Calls `f` whenever a menu opens or closes. */
export const watch = (f) => { told = f; };
/** Draws the open menu with this label anew. */
export const refresh = (label) => { if (now?.label === label) now.redraw(); };
/** The space the open menu takes, to keep native chat windows from covering it. */
export const box = () => now?.el.getBoundingClientRect() || null;

export function close(back) {
  if (!now) return;
  const { el, anchor } = now;
  now = null;
  el.remove();
  anchor.setAttribute?.("aria-expanded", "false");
  if (back && anchor.isConnected) anchor.focus();
  told();
}
/** Opens a menu at `anchor`. Each section is { title, about, value, row, items, pick, note } or { body } with a function that makes its content, each item { value, label, hint, icon, off, bad, act }.
    A `row` shows its items next to each other and leaves the menu open, so several things can be set in one go. With a function
    for `sections`, the menu is drawn anew after each of these. */
export function open(anchor, sections, label) {
  const key = keyOf(anchor, label), again = now?.key === key;
  close();
  if (again) return;
  const part = (s) => {
    if (s.body) return h("div", { class: "part body" }, s.body());
    const items = s.items.filter(Boolean);
    const buttons = items.map((i) => h("button", { type: "button", role: i.act ? "menuitem" : "menuitemradio", class: i.bad ? "bad" : "", disabled: !!i.off, title: s.row ? i.hint : null, "aria-checked": i.act ? null : String(i.value === s.value),
      onclick: () => {
        if (!s.row) close(true);
        s.pick(i.value);
        if (s.row && now?.el === el) redo(s, i, buttons);
      } }, i.icon && icon(i.icon), h("span", {}, h("b", {}, i.label), !s.row && i.hint && h("small", {}, i.hint)), !s.row && !i.act && h("span", { class: "tick" }, icon("check"))));
    return h("div", { class: `part ${s.row ? "chips-row" : ""}`, role: "group", "aria-label": s.title }, s.title && h("h4", {}, s.title, s.about && h("small", {}, s.about)), h("div", {}, buttons), s.note && h("p", {}, s.note));
  };
  const fill = () => el.replaceChildren(...(typeof sections === "function" ? sections() : sections).filter(Boolean).map(part));
  const redo = (s, i, buttons) => {
    if (typeof sections !== "function") return buttons.forEach((b) => b.setAttribute("aria-checked", String(b.textContent === i.label)));
    const top = el.scrollTop;
    fill();
    place();
    el.scrollTop = top;
    [...el.querySelectorAll(".part")].find((x) => x.getAttribute("aria-label") === s.title)?.querySelector('[aria-checked="true"]')?.focus({ preventScroll: true });
    told();
  };
  const el = h("div", { class: "menu", role: "menu", "aria-label": label, tabindex: -1 });
  fill();
  el.addEventListener("keydown", (ev) => {
    const all = [...el.querySelectorAll("button:not(:disabled)")], at = all.indexOf(document.activeElement);
    const to = { ArrowDown: at + 1, ArrowRight: at + 1, ArrowUp: at - 1, ArrowLeft: at - 1, Home: 0, End: all.length - 1 }[ev.key];
    if (to !== undefined) all[(to + all.length) % all.length].focus();
    else if (ev.key === "Tab") return close(true);
    else if (ev.key.length === 1 && ev.key !== " ") {
      const next = [...all.slice(at + 1), ...all.slice(0, at + 1)].find((b) => b.textContent.toLowerCase().startsWith(ev.key.toLowerCase()));
      next?.focus();
      return;
    } else return;
    ev.preventDefault();
  });
  document.body.append(el);
  now = { el, anchor, key, label, redraw() { const held = el.contains(document.activeElement); fill(); place(); if (held) el.focus({ preventScroll: true }); told(); } };
  anchor.setAttribute("aria-expanded", "true");
  // Where there is more room, and never outside of the window.
  const r = anchor.getBoundingClientRect(), below = innerHeight - r.bottom - 14, above = r.top - 14, down = el.offsetHeight <= below || below >= above;
  el.style.minWidth = `${Math.min(r.width, 340)}px`;
  el.style.maxHeight = `${Math.max(120, down ? below : above)}px`;
  const place = () => {
    el.style.left = `${Math.max(8, Math.min(r.left, innerWidth - el.offsetWidth - 8))}px`;
    el.style.top = `${down ? r.bottom + 6 : Math.max(8, r.top - el.offsetHeight - 6)}px`;
  };
  place();
  (el.querySelector('.part:not(.chips-row) [aria-checked="true"]') || el.querySelector('[aria-checked="true"]') || el.querySelector("button:not(:disabled)") || el).focus({ preventScroll: false });
  told();
}
/** The button of a menu may be drawn anew while the menu is open. It stays the same one for people. */
const keyOf = (anchor, label) => `${anchor.closest(".panel")?.dataset.id || ""}|${label || anchor.title}`;
const own = (target) => { const b = target.closest?.(".drop"); return now.anchor.contains(target) || (!!b && keyOf(b, b.dataset.menu || b.title) === now.key); };
document.addEventListener("pointerdown", (ev) => { if (now && !now.el.contains(ev.target) && !own(ev.target)) close(); }, true);
document.addEventListener("keydown", (ev) => { if (now && ev.key === "Escape") { ev.preventDefault(); ev.stopPropagation(); close(true); } }, true);
addEventListener("resize", () => close());
// When a claude.ai page makes room for the menu, the focus is away for a moment and comes back.
addEventListener("blur", () => { const was = now; setTimeout(() => { if (now === was && !document.hasFocus()) close(); }, 150); });

/** The button that opens a menu. */
export function drop(label, text, go, cls = "") {
  return h("button", { type: "button", class: `drop ${cls}`, title: label, "aria-label": `${label}: ${text}`, "aria-haspopup": "menu", "aria-expanded": "false", onclick: (ev) => go(ev.currentTarget) }, h("span", {}, text), icon("open"));
}
/** A list to choose one thing from. `options` are [value, label, hint] or items as above; an item with `act` does something and is not remembered. */
export function select(label, options, value, pick, cls = "") {
  const items = options.map((o) => (Array.isArray(o) ? { value: o[0], label: String(o[1]), hint: o[2] } : o));
  const name = () => items.find((i) => i.value === value)?.label || "";
  const el = drop(label, name(), (at) => open(at, [{ items, value, pick: (v) => {
    if (!items.find((i) => i.value === v).act) { value = v; el.firstChild.textContent = name(); el.setAttribute("aria-label", `${label}: ${name()}`); }
    pick(v);
  } }], label), cls);
  return el;
}

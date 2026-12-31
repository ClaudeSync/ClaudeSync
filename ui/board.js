// The task board: sticky notes in three columns, and what the Claudes of a team say to each other.
import { h, icon, iconButton, clock, draw } from "./dom.js";
import { critter } from "./critter.js";
import { paper, tilt } from "./stickies.js";
import { markdown } from "./markdown.js";

const COLUMNS = [["plan", "Planned", "Write a note with the plus, or let a Claude make a plan."], ["do", "Doing", "Nobody is at work right now."], ["done", "Done", "Finished notes land here."]];
const still = matchMedia("(prefers-reduced-motion: reduce)");
/** key -> { el, sign, col }; a note keeps its paper while it moves over the board. */
const papers = new Map();
let writing = null, held = null, open = false;

/** Starts writing on the note with this key. */
export const write = (key) => { writing = key; };
export const shut = () => { open = false; };

/** `notes` comes from gather(). `on` says what to do: add(), clear(), give(note, at), edit(id, text), remove(id), drop(note, target), lift(is), go(chat), big(), close(). */
export function drawBoard(el, { notes, run, state, bad, big }, on) {
  draw(el, [], () => [
    h("div", { class: "top" }, h("h2", {}, "Task board"), h("span", { class: "state" }), h("span", { class: "tools" })),
    h("div", { class: "cols" }, COLUMNS.map(([col, name]) => h("section", { class: "col", "data-col": col, "aria-label": name }, h("h3"), h("div", { class: "pile" })))),
    h("div", { class: "talk", role: "log", "aria-label": "What the team says" })]);
  const [top, cols, talk] = el.children;
  top.children[1].textContent = state;
  top.children[1].className = `state ${bad ? "bad" : ""}`;
  draw(top.children[2], [big], () => [iconButton(big ? "small" : "big", big ? "Show the chats again" : "Only the board", on.big), iconButton("close", "Close the board", on.close)]);

  const before = new Map(), fresh = !open, keep = new Set();
  if (!fresh && !still.matches) for (const [key, x] of papers) before.set(key, x.el.getBoundingClientRect());
  open = true;
  COLUMNS.forEach(([col, name, empty], i) => {
    const [head, pile] = cols.children[i].children, list = notes[col];
    draw(head, [list.length], () => [name, list.length > 0 && h("small", {}, String(list.length)), h("span", { class: "grow" }),
      col === "plan" && iconButton("plus", "New note", on.add), col === "done" && list.length > 0 && iconButton("trash", "Clear the finished ones", on.clear)]);
    pile.dataset.empty = list.length ? "" : empty;
    list.forEach((n, at) => {
      keep.add(n.key);
      let x = papers.get(n.key);
      if (!x) papers.set(n.key, (x = { el: h("article", { class: "sticky" }), sign: "", col: null }));
      x.was = x.col;
      x.col = col;
      fill(x, n, on);
      if (pile.children[at] !== x.el) pile.insertBefore(x.el, pile.children[at] || null);
    });
  });
  for (const [key, x] of papers) if (!keep.has(key)) { x.el.remove(); papers.delete(key); }
  if (writing && !papers.has(writing)) writing = null;
  if (!fresh && !still.matches && !document.hidden) for (const x of papers.values()) {
    if (x.was === null) x.el.animate([{ transform: "translateY(-18px) rotate(5deg) scale(1.08)", opacity: 0 }, { transform: `rotate(${x.el.style.getPropertyValue("--r")})`, opacity: 1 }], { duration: 260, easing: "ease-out" });
    else if (x.was !== x.col) fly(x.el, before.get(x.el.dataset.key));
  }
  chatter(talk, run);
}

/** Writes a note anew if something on it changed. */
function fill(x, n, on) {
  const { el } = x, busy = writing === n.key;
  x.note = n;
  const sign = JSON.stringify([n.title, n.more, n.col, n.who, n.busy, n.loose, busy]);
  if (x.sign !== sign && !(busy && el.querySelector("textarea"))) {
    x.sign = sign;
    el.dataset.key = n.key;
    el.className = `sticky in-${n.col} ${n.loose ? "own" : ""} ${n.busy ? "busy" : ""}`;
    el.style.setProperty("--p", paper(n.who?.color));
    el.style.setProperty("--r", `${tilt(n.key)}deg`);
    if (busy) return editor(el, n, on);
    el.replaceChildren(...[
      h("b", {}, n.title || "Empty note"), n.more && h("p", {}, n.more),
      n.col === "done" && h("span", { class: "tick" }, icon("check")),
      h("footer", {}, n.who && h("button", { type: "button", class: "who", title: `Go to ${n.who.name}`, onclick: () => on.go(n.who.id) }, critter(n.who.color, n.busy ? "generating" : n.col === "done" ? "ready" : "away", 24), h("span", {}, n.who.name)),
        h("small"),
        n.loose && h("span", { class: "tools" },
          n.col === "plan" && h("button", { type: "button", class: "give", title: "Give this note to a Claude", onclick: (ev) => on.give(x.note, ev.currentTarget) }, "Give to…"),
          n.own && n.col === "plan" && iconButton("edit", "Change the note", () => { writing = n.key; fill(x, x.note, on); }),
          n.col !== "do" && iconButton("trash", "Throw the note away", () => on.remove(x.note)))),
    ].filter(Boolean));
    el.onclick = (ev) => { if (!ev.target.closest("button, textarea") && !held?.moved) el.classList.toggle("wide"); };
    el.onpointerdown = n.loose ? (ev) => grab(ev, x, on) : null;
  }
  const hint = el.querySelector("footer small");
  if (hint) hint.textContent = n.hint || "";
}
function editor(el, n, on) {
  let over = false;
  const end = (save) => {
    if (over) return;
    over = true;
    writing = null;
    on.edit(n.own, save ? box.value : null);
  };
  const box = h("textarea", { rows: 4, "aria-label": "Text of the note", placeholder: "What is to do?", value: [n.title, n.more].filter(Boolean).join("\n"), onblur: () => end(true),
    onkeydown: (ev) => { if (ev.key === "Enter" && !ev.shiftKey && !ev.isComposing) { ev.preventDefault(); end(true); } else if (ev.key === "Escape") { ev.stopPropagation(); end(false); } } });
  el.onpointerdown = el.onclick = null;
  el.replaceChildren(box);
  requestAnimationFrame(() => { box.focus(); box.select(); });
}

/** A copy of the note flies over the board, so that the columns can cut off nothing of it. */
function ghost(el, r) {
  const g = el.cloneNode(true);
  g.classList.add("flier");
  Object.assign(g.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${el.offsetWidth}px` });
  document.body.append(g);
  return g;
}
function fly(el, from) {
  el.scrollIntoView({ block: "nearest" });
  const to = el.getBoundingClientRect();
  if (!from || !to.width || !from.width) return;
  const g = ghost(el, to), tip = el.style.getPropertyValue("--r");
  el.style.visibility = "hidden";
  const end = () => { g.remove(); el.style.visibility = ""; };
  g.animate([{ transform: `translate(${from.left - to.left}px, ${from.top - to.top}px) rotate(${tip})` }, { transform: `translate(${(from.left - to.left) / 2}px, ${(from.top - to.top) / 2 - 26}px) rotate(4deg) scale(1.06)`, offset: 0.5 }, { transform: `rotate(${tip})` }], { duration: 620, easing: "ease-in-out" }).finished.then(end, end);
}
/** The person moves a note of their own: to another column, or onto a chat. */
function grab(ev, x, on) {
  if (ev.button || ev.target.closest("button, textarea")) return;
  const { el } = x, r = el.getBoundingClientRect(), dx = ev.clientX - r.left, dy = ev.clientY - r.top;
  const mine = (held = { moved: false });
  let g = null, target = null;
  const under = (e) => {
    const at = document.elementFromPoint(e.clientX, e.clientY);
    return at?.closest("#board .col") || at?.closest(".panel");
  };
  const move = (e) => {
    if (!g) {
      if (Math.hypot(e.clientX - ev.clientX, e.clientY - ev.clientY) < 6) return;
      mine.moved = true;
      g = ghost(el, r);
      g.classList.add("lifted");
      el.classList.add("away");
      on.lift(true);
    }
    Object.assign(g.style, { left: `${e.clientX - dx}px`, top: `${e.clientY - dy}px` });
    const next = under(e);
    if (next !== target) { target?.classList.remove("here"); target = next; target?.classList.add("here"); }
  };
  const end = (e) => {
    removeEventListener("pointermove", move);
    removeEventListener("pointerup", end);
    removeEventListener("pointercancel", end);
    setTimeout(() => { if (held === mine) held = null; });
    if (!g) return;
    g.remove();
    el.classList.remove("away");
    target?.classList.remove("here");
    on.lift(false);
    if (target && e.type === "pointerup") on.drop(x.note, target.dataset.col ? { col: target.dataset.col } : { chat: target.dataset.id }, el);
  };
  addEventListener("pointermove", move);
  addEventListener("pointerup", end);
  addEventListener("pointercancel", end);
}

/** What the team says. New messages are added below, so that reading back is not disturbed. */
function chatter(el, run) {
  el.hidden = !run?.talk.length;
  if (el.hidden) return;
  const who = (id) => run.members.find((m) => m.id === id);
  if (el._run !== run) { el._run = run; el._n = 0; el.replaceChildren(h("h3", {}, "What they say")); }
  if (el._n === run.talk.length) return;
  const near = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
  for (const t of run.talk.slice(el._n)) {
    const m = who(t.from);
    el.append(h("div", { class: "said", color: m?.color }, m ? critter(m.color, "ready", 22) : h("span", { class: "me" }, icon("bubble")),
      h("div", {}, h("small", {}, h("b", {}, m?.name || t.by || "You"), ` to ${t.to ? who(t.to)?.name : "everyone"}`, h("time", {}, clock(t.at))), h("div", { class: "md" }, markdown(t.text)))));
  }
  el._n = run.talk.length;
  if (near) el.scrollTop = el.scrollHeight;
}

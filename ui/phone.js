// The person's own phone, seen from the computer. The phone holds nothing itself: it is told what is here, and what
// is done there happens here, through the same doors as a click on this page. Sign-ins and keys are never sent, and
// the phone can never switch off Claude's checks.
import { BYPASS } from "./modes.js";
import { fromPhone } from "./video.js";

const VERSION = 1, BEAT = 150, FIRST = 60, LONG = 40000;
let app;
/** Filled in by app.js: state() and board() give what is shown; page(chat, sub) gives a chat's page; the rest does what the phone asks for. */
export const connect = (a) => { app = a; };

/** phone id -> what it was told last: { state, board, page } */
const phones = new Map();
let due = false, stale = false, beat = 0;
export const there = () => phones.size > 0;

const send = (to, msg) => app.post("phone_send", { to, msg });
/** Something changed. What the phones see follows a few times a second, however much happens. */
export function soon() {
  if (!phones.size) return;
  stale = true;
  plan();
}
/** The program keeps the time, because a page's own timers rest while its window is closed. */
function plan() { if (!due) { due = true; app.post("tick", { ms: BEAT }); } }
export function tick() {
  due = false;
  beat++;
  if (stale && beat % 3 === 0) { stale = false; tell(); }
  let more = stale;
  for (const [id, w] of phones) more = turn(id, w) || more;
  if (more) plan();
}
function tell() {
  const state = JSON.stringify(app.state()), board = JSON.stringify(app.board());
  for (const [id, w] of phones) {
    if (w.state !== state) { w.state = state; send(id, { t: "state", now: Date.now(), s: JSON.parse(state) }); }
    if (w.board !== board) { w.board = board; send(id, { t: "board", b: JSON.parse(board) }); }
  }
}

// ---------------------------------------------------------------- The chat a phone looks at

const names = new WeakMap();
let named = 0;
const nameOf = (el) => names.get(el) || (names.set(el, `b${++named}`), names.get(el));
export const cut = (s, most = LONG) => { s = String(s ?? ""); return s.length > most ? `${s.slice(0, most)}\n… (${s.length - most} more characters, see them on your computer)` : s; };

function look(w, chat, sub) {
  w.page?.eye.disconnect();
  w.page = chat ? { chat, sub: sub || "", count: FIRST, sent: new Map(), order: "", older: null, n: 0, open: 0, root: undefined, dirty: true, eye: new MutationObserver(() => touch(w)) } : null;
}
function touch(w) { if (w.page) { w.page.dirty = true; plan(); } }
/** A chat said something. Text that streams in changes its page only a moment later. */
export function said(chat) { for (const w of phones.values()) if (w.page?.chat === chat) touch(w); }

/** Sends what changed on the page. True if something is left for later. */
function turn(id, w) {
  const v = w.page;
  if (!v?.dirty) return false;
  // Over a slow connection the next part waits until the last one has arrived. One that got lost is not waited for.
  if (v.open && Date.now() - v.open < 4000) return false;
  const root = app.page(v.chat, v.sub);
  if (root !== v.root) {
    v.eye.disconnect();
    if (root) v.eye.observe(root, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["open", "class"] });
    Object.assign(v, { root, sent: new Map(), order: "" });
  }
  v.dirty = false;
  const all = root ? [...root.children].filter((el) => el._m) : [], some = all.slice(-v.count);
  const m = { t: "page", chat: v.chat, sub: v.sub, order: some.map(nameOf), set: {}, add: {} };
  for (const el of some) {
    const name = nameOf(el), now = el._m(), text = JSON.stringify(now), old = v.sent.get(name);
    if (old?.text === text) continue;
    if (now.k === "a" && old && now.text.startsWith(old.raw)) m.add[name] = now.text.slice(old.raw.length); else m.set[name] = now;
    v.sent.set(name, { text, raw: now.text || "" });
  }
  const order = m.order.join(), older = all.length > some.length;
  if (order === v.order) delete m.order;
  if (!m.order && v.older === older && !Object.keys(m.set).length && !Object.keys(m.add).length) return false;
  Object.assign(v, { order, older, open: Date.now(), n: v.n + 1 });
  send(id, { ...m, older, n: v.n, first: v.n === 1 });
  return false;
}

// ---------------------------------------------------------------- What a phone asks for

const acts = {
  online(w, m, id) { w.state = w.board = ""; look(w); stale = false; tell(); },
  look(w, { chat, sub }) { look(w, chat, sub); plan(); },
  older(w) { if (w.page) { w.page.count += 120; touch(w); } },
  got(w, { n }) { if (w.page?.n === n) { w.page.open = 0; if (w.page.dirty) plan(); } },
  /** What is behind one step: the change, the command, what came out. */
  more(w, { block }) {
    const el = [...(w.page?.root?.children || [])].find((x) => names.get(x) === block);
    return el?._more ? { more: el._more() } : { ok: false };
  },
  past: () => ({ list: app.past() }),
  say: (w, { chat, text, pics, wait, clips }) => app.say(chat, String(text || ""), (Array.isArray(pics) ? pics : []).filter((x) => /^data:image\/(png|jpeg|gif|webp);base64,[\w+/=]+$/.test(x)).slice(0, 6), wait === true, (Array.isArray(clips) ? clips : []).slice(0, 2).map(fromPhone).filter(Boolean)),
  /** One of the messages that wait for Claude: "send" or "drop". */
  queue: (w, { chat, item, what }) => app.queue(chat, String(item), what === "send" ? "send" : "drop"),
  stop: (w, { chat, sub }) => app.stop(chat, sub),
  answer: (w, { chat, ask, reply }) => app.answer(chat, ask, reply || {}),
  /** Working without any check can only be switched on at the computer itself. */
  set: (w, { chat, what, value }) => (what === "mode" && value === BYPASS ? { ok: false, why: "Bypass can only be turned on at your computer." } : app.set(chat, what, String(value ?? ""))),
  start: (w, m) => app.start(m),
  open: (w, m) => app.open(m),
  carry: (w, { chat }) => app.carry(chat),
  close: (w, { chat }) => app.close(chat),
  note: (w, m) => app.note(m),
  team: (w, m) => app.team(m),
  usage: (w, { acct }) => app.usage(acct),
};
let asked = 0;
/** One message of a phone. */
export function on({ id, msg }) {
  if (msg?.t === "online") phones.set(id, phones.get(id) || { state: "", board: "", page: null });
  const w = phones.get(id), act = w && Object.hasOwn(acts, msg?.t) && acts[msg.t];
  if (!act) return;
  if (msg.re) asked = Date.now();
  let out;
  try { out = act(w, msg, id); } catch (e) { out = { ok: false, why: "That did not work on your computer." }; console.error(e); }
  if (msg.re) { send(id, { t: "re", re: msg.re, ok: true, ...out }); soon(); }
}
export function list(phonesNow) { for (const [id, w] of phones) if (!phonesNow.some((x) => x.id === id && x.on)) { look(w); phones.delete(id); } }
/** What this page tells the person also reaches the phone when it was the phone that asked for something. */
export function notice(text, bad) { if (phones.size && Date.now() - asked < 8000) send(null, { t: "notice", text, bad }); }

/** The workshop plays on the phone, too. Code that is being written comes in larger steps. */
const wrote = new Map();
export function scene(what, args) {
  if (!phones.size) return;
  const [id, kind, text] = args;
  if (what === "act" && (kind === "write" || kind === "run") && text) {
    const last = wrote.get(id);
    if (last && Date.now() - last.at < 450 && text.startsWith(last.from)) return;
    wrote.set(id, { at: Date.now(), from: text.slice(0, 40) });
    args = [id, kind, text.slice(0, 3000)];
  }
  send(null, { t: "scene", what, args });
}

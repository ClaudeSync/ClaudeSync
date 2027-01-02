import { rowsFor, sizesFor, place, drag } from "./grid.js";
import * as windows from "./windows.js";
import { critter } from "./critter.js";
import { $, post, newId, COLORS, h, icon, iconButton, clock, today, plural, elapsed, ago, draw, seg } from "./dom.js";
import * as menu from "./menu.js";
import * as chat from "./chat.js";
import * as shop from "./workshop.js";
import * as tour from "./tour.js";
import { onLink } from "./markdown.js";
import { Team, HOW } from "./team.js";
import { Crew } from "./crew.js";
import { Pair } from "./pair.js";
import { large } from "./media.js";
import { BYPASS, modeName } from "./modes.js";
import * as stickies from "./board.js";
import { gather } from "./stickies.js";
import * as usage from "./usage.js";
import * as phone from "./phone.js";


const HOME = "https://claude.ai/new";

// ---------------------------------------------------------------- State

let S = {
  v: 1, me: { name: "", color: COLORS[0] }, friend: null, accounts: [], panels: [],
  wins: [], win: "", mode: "single", picked: [], broadcast: { text: "", fresh: false }, side: true, shared: false,
  style: "app", folders: [], board: false, boardBig: false, stickies: [], team: { goal: "", how: "live", rounds: 2, size: 15, ids: [], friend: false }, shop: null,
};
/** Things that are only true while the app runs: panel id -> { status, since, waiting, busy, els } */
const live = new Map();
const notes = new Map();
let room = null, status = null, peer = null, away = false, active = null, big = null, version = "", device = "";
/** Chats stored on this computer, per account. */
let stored = [], found = [], find = "", shownChats = 25;
/** What is being written to the whole team. */
let toTeam = "";
/** For the task board: what the chats were asked since the start, and what was cleared away. */
let jobs = [];
const hiddenNotes = new Set();
let closed = false, background = true;
/** What the program says about new versions, and the ones the person does not want to read about any more. */
let upd = { on: true }, updSeen = "", updLooked = 0;
/** The person's own phones: { id, name, since, on }. */
let phones = [];
let modal = null, dragging = false, openNote = null, editing = null, ready = false;

const { select } = menu;
const account = (id) => S.accounts.find((a) => a.id === id);
const panel = (id) => S.panels.find((p) => p.id === id);
/** The window on the screen, and the chats in it. */
const win = () => S.wins.find((w) => w.id === S.win);
const here = () => S.panels.filter((p) => p.win === S.win);
const connected = () => status?.state === "connected";
const friendName = () => peer?.name || S.friend?.name || "Your friend";

let saveTimer;
function save() {
  // Never put off by the next change, so a busy chat cannot keep the last changes from being stored.
  if (ready) saveTimer ??= setTimeout(() => { saveTimer = null; post("save", { state: S }); }, 400);
}
function changed() { save(); render(); }

const isSignIn = (url) => /^https:\/\/claude\.ai\/(login|magic-link|sso-callback|logout|onboarding|signup)\b/.test(url);
const isChat = (url) => /^https:\/\/claude\.ai\/(?!oauth\b)/.test(url) && !isSignIn(url);
const chatId = (url) => url?.match(/^https:\/\/claude\.ai\/chat\/([\da-f-]{36})/)?.[1];

/** One word per panel; also the critter's mood. */
function moodOf(p) {
  const l = live.get(p.id);
  if (!l) return "closed";
  if (l.helping && l.status === "ready" && !l.waiting) return "generating";
  return l.waiting && (p.kind || l.status === "ready") ? "waiting" : l.status;
}
function words(p) {
  const l = live.get(p.id);
  if (l?.busy) return "Preparing…";
  if (p.kind) {
    if (l?.waiting) return "Needs your OK";
    if (l?.status === "signedout") return "Not set up yet";
    if (p.kind === "read") return "Imported chat";
    if (l?.helping && l.status === "ready") return `${plural(l.helping, "helper")} at work`;
  }
  switch (moodOf(p)) {
    case "loading": return "Loading…";
    case "ready": return "Ready";
    case "waiting": return "Press Enter to send";
    case "generating": return `Answering… ${elapsed(l.since)}`;
    case "limited": return "Limit reached";
    case "signedout": return "Sign in needed";
    case "offline": return "No connection";
    case "crashed": return "Stopped working";
    default: return "Closed";
  }
}
const ORDER = ["generating", "waiting", "limited", "signedout", "crashed", "offline", "ready", "loading"];
function accountMood(a) {
  const moods = S.panels.filter((p) => p.acct === a.id).map(moodOf);
  return ORDER.find((m) => moods.includes(m)) || "closed";
}
const MOODS = { generating: "Answering", waiting: "Waiting for input", limited: "Limit reached", signedout: "Signed out", ready: "Ready", closed: "No chat open", loading: "Loading", offline: "No connection", crashed: "Stopped" };
const titleOf = (p) => (p.title && p.title !== "Claude" ? p.title : "New chat");
const isCode = (p) => p.kind === "code";

function log(p, text, tone = "") {
  p.log = [{ at: Date.now(), text, tone }, ...(p.log || [])].slice(0, 60);
}

// ---------------------------------------------------------------- Accounts and panels

function openPanel(acct, url = HOME) {
  const p = { id: newId(), win: S.win, acct, url, title: "", zoom: 1, draft: "", last: "", activity: true, log: [] };
  S.panels.push(p);
  big = null;
  startPanel(p);
  setActive(p.id);
  changed();
  return p;
}
/** Opens a chat with the person's own Claude Code. */
function openCode(acct, more = {}) {
  const p = addCode(acct, more);
  big = null;
  setActive(p.id);
  changed();
  chat.focus(p);
  return p;
}
function addCode(acct, more) {
  const p = { id: newId(), win: S.win, acct, kind: "code", style: S.style, session: chat.uuid(), begun: false, folder: chat.defaultFolder(), ...chat.defaults(acct), title: "", zoom: 1, draft: "", last: "", activity: true, log: [], ...more };
  S.panels.push(p);
  startPanel(p);
  return p;
}
function startPanel(p) {
  if (p.kind) { live.set(p.id, { status: "loading", since: 0, waiting: false, busy: false }); return; }
  live.set(p.id, { status: isSignIn(p.url) ? "signedout" : "loading", since: 0, waiting: false, busy: false });
  post("open", { id: p.id, account: p.acct, url: p.url || HOME });
}
function closePanel(id) {
  if (mate().has(id)) endCrew("The team stopped, because one of its chats was closed.", true, "closed");
  if (team.run?.ids.includes(id)) team.end("The team stopped, because one of its chats was closed.", true);
  S.stickies.filter((n) => n.for === id).forEach((n) => Object.assign(n, { for: null, queued: false }, n.state === "do" && { state: "plan", hint: "Left open" }));
  post("close", { id });
  live.delete(id);
  S.panels = S.panels.filter((p) => p.id !== id);
  S.picked = S.picked.filter((x) => x !== id);
  if (big === id) big = null;
  if (active === id) active = here()[0]?.id || null;
  changed();
}

// ---------------------------------------------------------------- Windows

/** Shows another window. The chats in this one stay as they are and go on. */
function goTo(id) {
  if (S.win === id || !S.wins.some((w) => w.id === id)) return;
  win().active = active;
  S.win = id;
  big = null;
  active = here().find((p) => p.id === win().active)?.id || here()[0]?.id || null;
  changed();
}
function openWindow() {
  const w = windows.make(S.wins, newId());
  S.wins.push(w);
  goTo(w.id);
}
function moveTo(p, id) {
  if (p.win === id || !S.wins.some((w) => w.id === id)) return;
  p.win = id;
  if (big === p.id) big = null;
  if (active === p.id) active = here()[0]?.id || null;
  changed();
}
/** Its chats are closed with it, or go to the window `to`. */
function closeWindow(id, to = null) {
  if (S.wins.length < 2) return;
  const mine = S.panels.filter((p) => p.win === id);
  if (S.win === id) goTo(to || windows.beside(S.wins, id));
  mine.forEach((p) => (to ? moveTo(p, to) : closePanel(p.id)));
  S.wins = S.wins.filter((w) => w.id !== id);
  active ??= here()[0]?.id || null;
  changed();
}
function windowMenu(w, at) {
  const p = panel(active), others = S.wins.filter((x) => x !== w);
  menu.open(at, [
    { items: [{ value: "name", label: "Rename", icon: "edit", act: true }, others.length > 0 && { value: "close", label: "Close window", icon: "close", act: true }],
      pick: (what) => (what === "name" ? openModal({ kind: "window", id: w.id }) : S.panels.some((x) => x.win === w.id) ? openModal({ kind: "closeWindow", id: w.id }) : closeWindow(w.id)) },
    p && w.id === S.win && others.length > 0 && { title: `Move “${titleOf(p).slice(0, 40)}” to`, items: others.map((x) => ({ value: x.id, label: x.name, icon: "windows", act: true })), pick: (id) => moveTo(p, id) },
  ].filter(Boolean), `Window ${w.name}`);
}
function drawWindows() {
  $("wins").hidden = S.wins.length < 2;
  const tabs = S.wins.map((w) => {
    const moods = S.panels.filter((p) => p.win === w.id).map(moodOf);
    return [w.id, w.name, moods.length, ["waiting", "generating"].find((m) => moods.includes(m)) || ""];
  });
  draw($("wins"), [S.win, tabs], () => [
    ...S.wins.map((w, i) => {
      const [id, name, count, mood] = tabs[i], on = id === S.win, state = { waiting: "a chat needs you", generating: "at work" }[mood];
      return h("div", { class: `win ${on ? "on" : ""}`, "data-win": id },
        h("button", { class: "main", "aria-pressed": String(on), title: `${name}: ${plural(count, "chat")}${state ? `, ${state}` : ""}${on ? "" : ". Drop a chat here to move it."}`, onclick: () => goTo(id), ondblclick: () => openModal({ kind: "window", id }) },
          h("span", {}, name), state && h("span", { class: `dot ${mood}` }), h("small", {}, String(count))),
        on && iconButton("dots", `Rename, close or move chats: ${name}`, (ev) => windowMenu(w, ev.currentTarget)));
    }),
    iconButton("plus", "New window", openWindow)]);
}

function setActive(id) {
  if (active === id) return;
  active = id;
  render();
}
function show(id) {
  if (panel(id)) goTo(panel(id).win);
  if (big && big !== id) big = id;
  if (boardOnly()) { S.boardBig = false; if (!roomForBoard()) S.board = false; save(); }
  setActive(id);
  render();
  if (panel(id)?.kind) chat.focus(panel(id)); else post("focus", { id });
}
function nextPanel(back) {
  if (modal || tour.on()) return;
  const id = windows.next(S.panels, S.win, active, (id) => live.get(id)?.waiting, back);
  if (id) show(id);
}

/** Puts a prompt into a claude.ai chat's message box, where the person still presses Enter. Claude Code is
    made for being used by other programs, so there the prompt is sent. */
function prepare(p, text, { fresh = false, focus = false } = {}) {
  text = text.replace(/\r\n/g, "\n").trim();
  const l = live.get(p.id);
  if (!text || !l || p.kind === "read") return false;
  if (isCode(p)) {
    if (fresh && p.begun && p.style !== "term") chat.fresh(p, () => chat.say(p, text));
    else if (!chat.say(p, text)) {
      if (l.status !== "generating" || !chat.usable(p)) { if (l.status === "generating") notify(`${account(p.acct).label} is still answering.`, true); return false; }
      chat.later(p, text, { files: [], images: [] });
      notify(`${nameOf(p)} is still at work and gets this when it is done.`);
    }
    if (p.draft.trim() === text) p.draft = "";
    refill();
    return true;
  }
  if (l.status === "signedout") {
    notify(`Sign in to ${account(p.acct).label} first, then prepare the prompt again.`, true);
    return false;
  }
  l.busy = true;
  l.waiting = false;
  post("fill", { id: p.id, text, prev: p.last || "", fresh, focus });
  return true;
}
function remember(a, text) {
  a.history = [{ at: Date.now(), text }, ...(a.history || []).filter((x) => x.text !== text)].slice(0, 50);
}

// ---------------------------------------------------------------- Events from the app

const on = {
  init(e) {
    version = e.version;
    background = e.background !== false;
    device = e.device;
    if (e.state) S = { ...S, ...e.state };
    e.notes.forEach((n) => notes.set(n.id, n));
    room = e.room;
    S.panels = S.panels.filter((p) => account(p.acct));
    Object.assign(S, windows.setUp(S, newId));
    // Teams from before 2.3 could only work one after another.
    if (!S.team.size) S.team = { ...S.team, how: "live", size: 15 };
    // Nobody is at work on a note any more, and nothing starts by itself.
    S.stickies.forEach((n) => { if (n.state === "do") Object.assign(n, { state: "plan", hint: "Left open" }); n.queued = false; });
    // Working without any check ends with the app.
    S.panels.forEach((p) => { if (p.mode === "bypassPermissions") p.mode = "default"; });
    chat.folders.known = e.folders || [];
    phones = e.phones || [];
    ready = true;
    refreshChats();
    active = here().find((p) => p.id === win().active)?.id || here()[0]?.id || null;
    S.panels.forEach(startPanel);
    if (!S.me.name) modal = { kind: "welcome" };
    render();
    drawModal();
    if (!modal && !S.toured) tour.start();
  },
  opened({ id }) {
    const p = panel(id);
    if (p && p.zoom !== 1) post("zoom", { id, factor: p.zoom });
    layout(true);
  },
  usage: ({ answer }) => waitsFor(answer),
  panel({ id, kind, value }) {
    const p = panel(id), l = live.get(id);
    if (!p || !l) return;
    if (kind === "url") {
      if (isSignIn(value)) {
        if (l.status !== "signedout") log(p, "Sign in needed", "wait");
        l.status = "signedout";
        l.waiting = false;
      } else if (isChat(value)) {
        if (l.status === "signedout") { l.status = "ready"; log(p, "Signed in"); }
        if (value !== p.url && l.status !== "generating") l.waiting = false;
        p.url = value;
        rememberChat(p);
      }
    } else if (kind === "title") {
      p.title = value.replace(/\s*[-|\\–]\s*Claude$/, "").trim();
      rememberChat(p);
    } else if (kind === "loaded") {
      if (value === "failed") { l.status = "offline"; log(p, "Page could not load", "bad"); }
      else if (l.status === "loading" || l.status === "offline" || l.status === "crashed") l.status = "ready";
    } else if (kind === "sent") {
      countSent(account(p.acct));
      rememberChat(p, true);
      Object.assign(l, { status: "generating", since: Date.now(), waiting: false });
      p.last = "";
      log(p, "Message sent");
    } else if (kind === "done") {
      if (l.status === "generating") { log(p, `Answer finished (${elapsed(l.since)})`); l.status = "ready"; noteTurn(p, { ok: true }); if (closed && !atWork()) attention(`${account(p.acct).label} has answered.`); setTimeout(() => askUsage(account(p.acct), 45), 1500); }
    } else if (kind === "limited") {
      noteTurn(p, { ok: false, limited: true });
      l.status = "limited";
      log(p, "Usage limit reached", "bad");
    } else if (kind === "crashed") {
      l.status = "crashed";
      log(p, "Chat stopped working", "bad");
    } else if (kind === "focus") {
      return setActive(id);
    }
    changed();
  },
  filled({ id, result, text }) {
    const p = panel(id), l = live.get(id);
    if (!p || !l) return;
    l.busy = false;
    const name = account(p.acct).label;
    if (result === "nobox") {
      log(p, "No message box found", "bad");
      notify(`${name}: no message box on that page. Open a chat there and try again. Your prompt is still saved.`, true);
    } else {
      l.waiting = true;
      p.last = text;
      if (p.draft.trim() === text) p.draft = "";
      remember(account(p.acct), text);
      log(p, "Prompt ready to send", "wait");
      if (result === "added") notify(`${name}: the message box already had text in it, so the prompt was added below.`);
    }
    refill();
    changed();
  },
  checked: chat.checked, line: chat.onLine, bytes: chat.onBytes, ended: chat.onEnded, messages: chat.onMessages, helper: chat.onHelper, picked: chat.picked,
  chats({ lists, exports }) {
    stored = lists;
    found = (exports || []).filter((x) => !(S.brought || []).includes(`${x.path}|${x.at}`));
    for (const p of S.panels.filter(isCode)) {
      const known = lists.find((x) => x.account === p.acct)?.code.find((c) => c.id === p.session);
      if (known) p.title = known.title;
    }
    changed();
  },
  imported({ account: id, count, error, cancelled }) {
    if (cancelled) return;
    if (count) { notify(`${plural(count, "chat")} added to ${account(id).label}. You find them under Chats.`); closeModal(); }
    if (error) { if (modal?.kind === "import") { modal.error = error; drawModal(); } else notify(error, true); }
    refreshChats();
  },
  /** The window is closed, and everything goes on without it. */
  hidden() { closed = true; menu.close(); if (ready) post("save", { state: S }); },
  shown() { closed = false; refreshChats(); render(); layout(true); },
  next({ back }) { nextPanel(back); },
  update(e) {
    upd = { ...e, from: e.from || upd.from };
    if (e.looked) updLooked = e.looked;
    drawUpdate();
    if (modal?.kind === "me") drawUpdateLine();
    phone.soon();
  },
  away(e) { away = e.away; render(); },
  flush() { clearTimeout(saveTimer); if (ready) post("save", { state: S }); post("bye"); },
  removed({ id }) {
    S.accounts = S.accounts.filter((a) => a.id !== id);
    notify("Account removed. Its sign-in was erased from this computer.");
    changed();
  },
  tick: phone.tick, phone: phone.on,
  phones({ list, fresh }) {
    phones = list;
    phone.list(list);
    if (fresh && modal?.kind === "phone") modal.fresh = fresh;
    render();
    if (modal?.kind === "phone") drawModal();
  },
  pairing({ code, qr }) {
    if (modal?.kind !== "phone") return post("phone_pair_stop");
    const at = Object.assign(modal, { code, qr });
    drawModal();
    // A code works for ten minutes. If the dialog stays open, there is a new one before that.
    setTimeout(() => { if (modal === at && at.code === code && !at.fresh) post("phone_pair"); }, 570000);
  },
  problem({ message }) { notify(message, true); },
  room(e) {
    pair.reset();
    room = e.room;
    status = null;
    peer = null;
    if (!room) S.friend = null;
    changed();
    if (modal?.kind === "room") drawModal();
  },
  bad_code({ message }) { if (modal?.kind === "room") { modal.error = message; drawModal(); } },
  status(e) {
    const was = connected();
    status = e.status;
    if (!connected()) peer = null;
    pair.link(connected());
    if (was !== connected()) lastPresence = "";
    if (was && !connected() && room) notify(`${friendName()} went offline.`);
    render();
    if (modal?.kind === "room") drawModal();
  },
  notes(e) {
    e.notes.forEach((n) => notes.set(n.id, n));
    drawShared();
  },
  peer({ msg }) {
    if (msg.t === "team") pair.hear(msg);
    else if (msg.t === "presence") {
      if (!peer) notify(`${msg.name} is online.`);
      peer = msg;
      S.friend = { name: msg.name, color: msg.color };
      changed();
    } else if (msg.t === "draft") {
      const a = account(msg.account);
      if (!a) return;
      if (!(a.inbox || []).some((d) => d.id === msg.id)) {
        a.inbox = [{ id: msg.id, at: Date.now(), from: friendName(), text: msg.text }, ...(a.inbox || [])].slice(0, 50);
        S.panels.filter((p) => p.acct === a.id).forEach((p) => log(p, `Draft from ${friendName()}`, "wait"));
        notify(`${friendName()} sent a draft for ${a.label}. It is under Drafts.`); if (closed) attention(`${friendName()} sent a draft for ${a.label}.`);
      }
      post("got", { id: msg.id });
      changed();
    } else if (msg.t === "got" && msg.id === sentDraft?.id) {
      clearTimeout(sentDraft.timer);
      sentDraft = null;
      notify(`${friendName()} received your draft.`);
    }
  },
};
window.receive = (e) => on[e.ev]?.(e);
let sentDraft = null;

function sendDraft(account, text) {
  const id = newId();
  sentDraft = { id, timer: setTimeout(() => { sentDraft = null; notify("No confirmation from your friend's computer. The draft may not have arrived.", true); }, 8000) };
  post("draft", { id, account, text });
}
function countSent(a) { a.sent = a.sent?.day === today() ? { day: today(), n: a.sent.n + 1 } : { day: today(), n: 1 }; }
/** Chats opened here are remembered with their title, so they can be found again. */
function rememberChat(p, now) {
  const id = chatId(p.url), a = account(p.acct);
  if (!id || !p.title || p.title === "Claude") return;
  const old = (a.chats || []).find((c) => c.id === id);
  a.chats = [{ id, title: p.title, at: now || !old ? Date.now() : old.at }, ...(a.chats || []).filter((c) => c !== old)].slice(0, 300);
}
let chatsTimer;
function refreshChats() {
  clearTimeout(chatsTimer);
  chatsTimer = setTimeout(() => post("chats", { homes: S.accounts.map((a) => ({ account: a.id, own: a.code?.own !== false })) }), 400);
}

// ---------------------------------------------------------------- Team and workshop

/** What happens in the workshop also plays on the phone. */
const scene = Object.fromEntries(["act", "hand", "tell"].map((what) => [what, (...args) => { shop[what](...args); phone.scene(what, args); }]));
const team = new Team({
  send(id, text) {
    const p = panel(id);
    return !!p && chat.usable(p) && chat.say(p, text);
  },
  show: () => render(),
  over(message, bad) { notify(message, bad); attention(message); render(); },
  hand: scene.hand,
});
/** The live team: all at once, with a board and messages between them. */
const inPanel = { tell: (id, text, mine) => { const p = panel(id); return !!p && chat.tell(p, text, mine); }, busy: (id) => chat.busy(panel(id)), doing: (id) => chat.doing(panel(id)) };
const halt = (ids) => ids.map(panel).filter((p) => p && chat.busy(p)).forEach(chat.stop);
/** In the workshop, a friend's Claude is the one that stands for its account. */
const actorOf = (id) => { const acct = id && !panel(id) && mate().member(id)?.acct; return acct ? `friend-${acct}` : id; };
const walk = (from, to, words) => scene.tell(actorOf(from), actorOf(to), words);
const teamOver = (message, bad) => { notify(message, bad); attention(message); render(); };
const crew = new Crew({
  tell: (id, text, mine, what) => (pair.far(id) ? pair.send(id, what) : inPanel.tell(id, text, mine)),
  busy: (id) => (pair.far(id) ? pair.atWork(id) : inPanel.busy(id)),
  doing: (id) => (pair.far(id) ? pair.seen(id) : inPanel.doing(id)),
  show: () => { pair.share(); render(); },
  over(message, bad, why) { pair.ended(message, bad, why); teamOver(message, bad); },
  hand: walk,
});
/** The team with the Claudes of the friend: brings theirs into the one here, or some of these into theirs. */
const pair = new Pair({
  ...inPanel, crew, halt, show: () => render(), over: teamOver, hand: walk,
  post: (id, body) => post("team", { id, body }),
  me: () => S.me.name || "Friend", friend: friendName,
  free: () => ready && !atWork(),
  ready(ids) {
    const p = ids.map(panel).find((x) => !x || !chat.usable(x) || chat.busy(x) || x.mode === BYPASS);
    return p === undefined && ids.every(panel) ? "" : "The team did not start: one of your chats was closed, is at work or is in Bypass.";
  },
  invited() {
    const { asked } = pair;
    if (asked) {
      const text = `${friendName()} invites your Claudes to a team.`;
      notify(text); attention(text);
      // What the person is doing in another dialog comes first. The invitation stays next to the friend's name.
      if (!modal) openModal({ kind: "join" });
    } else if (modal?.kind === "join") closeModal();
    if (asked) render();
  },
  told(message, bad) { notify(message, bad); attention(message); render(); },
  began() { if (roomForBoard()) showBoard(true); },
});
/** The live team that is at work, or that was last: the one here, or the friend's with some of these Claudes in it. */
const mate = () => (pair.run || (pair.old && !crew.run && pair.old.since > (crew.old?.since || 0)) ? pair : crew);
const sharedTeam = () => !!(pair.run || crew.run?.shared);
const atWork = () => !!(team.run || crew.run || pair.run);
const canPair = () => connected() && !!peer?.teams;
/** Ends the live team and stops everyone in it. */
function endCrew(message, bad = false, why = "stop") {
  const members = mate().run?.members || [];
  mate().end(message, bad, why);
  halt(members.map((m) => m.id));
}
/** The taskbar button blinks, or, while the window is closed, Windows shows the text. */
const attention = (text) => { if (closed || !document.hasFocus()) post("attention", { text }); };
chat.connect({
  state: () => S, live, account, panel, changed, save, notify, refill, attention, log,
  redraw: (p) => { const l = live.get(p.id); if (l?.els) drawPanel(p, l); boardSoon(); phone.soon(); if (pair.run) pair.report(); else if (pair.host) pair.share(); },
  // With `more` it was added to work that goes on already.
  sent(p, text, more) { countSent(account(p.acct)); if (text && !text.startsWith("<team_")) { remember(account(p.acct), text); if (!more) noteSent(p, text); } },
  look: (shown) => openModal({ kind: "media", shown }),
  teamTasks(id) { const { run } = mate(); return run && mate().has(id) ? run.tasks.map((t) => ({ title: t.title, state: t.state, who: run.members.find((m) => m.id === (t.by || t.for))?.name || "" })) : []; },
  scene: (p, what, text) => scene.act(p.id, what, text),
  said: (p) => phone.said(p.id),
  bypass: (p) => openModal({ kind: "bypass", id: p.id }),
  past: (p) => allChats().filter((c) => c.acct === p.acct && !panelOf(c)).slice(0, 4).map((c) => ({ id: c.id, kind: c.kind, title: c.title, at: c.at, icon: KINDS[c.kind][0] })),
  openPast: (x, p) => openChat(allChats().find((c) => c.id === x.id && c.acct === p.acct), p),
  allPast: (p) => openModal({ kind: "past", from: p.id, account: "" }),
  openWeb: (acct, url) => openPanel(acct, url || undefined),
  pass: (p, text) => openModal({ kind: "pass", from: p.id, text }),
  turn(p, result) {
    // Whoever stops one of them wants the team to stop.
    if (mate().has(p.id) && result.stopped) endCrew("The team was stopped.");
    noteTurn(p, result);
    setTimeout(() => askUsage(account(p.acct), 45), 1500);
    team.finished(p.id, result);
    if (mate().run) mate().finished(p.id, result);
    chat.held(p, !result.ok);
    if (result.ok && p.queue?.length) setTimeout(() => { if (panel(p.id)) chat.goOn(p); }, 700);
    else if (!atWork()) attention(result.limit ? `${account(p.acct).label} has reached its usage limit.` : `${account(p.acct).label} is done.`);
    refreshChats();
  },
  inTeam: (id) => mate().has(id),
  shared: (id) => sharedTeam() && mate().has(id),
  word: (p, text) => mate().person(text, p.id),
  teamCall: (id, tool, input) => mate().call(id, tool, input),
  noTeam: (p) => endCrew(`The team stopped: Claude Code of ${account(p.acct).label} is too old for this. Update it, or let them take turns.`, true, "old"),
  wrote: (p, file) => mate().wrote(p.id, file),
  limit(p, info) {
    const a = account(p.acct), before = usageOf(a), now = usage.told(before, info);
    if (!now || now === before) return;
    spent.set(chat.signKey(a), { ...now, email: chat.planOf(a).email, asked: before?.asked || 0 });
    render();
    menu.refresh("Usage");
  },
  usage: usageButton,
  usageSign,
  planDone: (p, items) => { jobs = [...jobs, ...items.map((t) => ({ key: `${p.id}:${t.title}`, chat: p.id, title: t.title, state: "done" }))].slice(-80); },
  colorOf: (name) => (mate().run || mate().old)?.members.find((m) => m.name === name)?.color || S.accounts.find((a) => name.startsWith(a.label))?.color || COLORS[0],
});
onLink((url) => post("external", { url }));
tour.connect({ state: () => S, changed: () => { render(); }, end() { changed(); if (active) show(active); } });

function startTeam() {
  const t = S.team, members = t.ids.map(panel).filter((p) => p && chat.usable(p)), both = withFriend();
  if (members.length + both < 2 || !members.length || !t.goal.trim() || pair.host) return;
  // New chats join in the first one's folder.
  members.slice(1).filter((p) => !p.begun).forEach((p) => { p.folder = members[0].folder; });
  S.shop ??= true;
  const names = members.map((p) => ({ id: p.id, name: nameOf(p), color: account(p.acct).color })), together = members.every((p) => p.folder === members[0].folder);
  if (t.how === "live") {
    const late = members.find((p) => chat.busy(p));
    if (late) return notify(`${nameOf(late)} is still at work. Wait for it or stop it, then start the team.`, true);
    if (both) {
      const free = members.find((p) => p.mode === BYPASS), secret = members.find((p) => account(p.acct).private);
      if (free) return notify(`${nameOf(free)} is in Bypass and would do whatever is written to it. Choose another mode for it first.`, true);
      if (secret) return notify(`${nameOf(secret)} is hidden from your friend, so it cannot be in a team with them.`, true);
      if (t.goal.length > 20000) return notify("That task is too long to send to your friend. Put it into a file, and say here where it is.", true);
      return pair.invite({ goal: t.goal.trim(), turns: +t.size, together, members: names.map((m) => ({ ...m, shown: panel(m.id).acct })) });
    }
    // In a small window the board would cover the chats.
    if (roomForBoard()) showBoard(true);
    return crew.start({ goal: t.goal.trim(), turns: +t.size, together, members: names });
  }
  team.start({ goal: t.goal.trim(), how: t.how, rounds: +t.rounds, together, members: names });
}
function sayToAll() {
  const text = toTeam.trim();
  if (!text || !mate().run) return;
  toTeam = "";
  mate().person(text);
  const box = $("to-team");
  if (box) box.value = "";
  render();
}
function stopTeam() {
  if (mate().run) return endCrew("The team was stopped.");
  const p = panel(team.now);
  team.end("The team was stopped.");
  if (p && live.get(p.id).status === "generating") chat.stop(p);
}
/** The account's name, with a number when it has several chats in the same row of names. */
function nameOf(p) {
  const same = S.panels.filter((x) => x.acct === p.acct && x.kind === p.kind);
  return account(p.acct).label + (same.length > 1 ? ` ${same.indexOf(p) + 1}` : "");
}
function drawShop() {
  const on = S.shop ?? S.panels.some(isCode);
  const showing = (on && S.panels.length > 0) || !!tour.actors();
  $("shop").hidden = !showing;
  $("shop-toggle").classList.toggle("on", showing);
  shop.show(showing);
  if (showing) shop.cast(tour.actors() || cast());
}
const cast = () => [
    ...S.panels.filter((p) => p.kind !== "read").flatMap((p) => [{ id: p.id, label: nameOf(p), color: account(p.acct).color, mood: live.get(p.id)?.helping && live.get(p.id).status === "ready" ? "ready" : moodOf(p), real: isCode(p) },
      // Helpers come out of their Claude, small and in the same colour.
      ...chat.helpersOf(p).filter((x) => x.state === "work").slice(-6).map((x) => ({ id: `${p.id}/${x.tool}`, from: p.id, label: x.title, color: account(p.acct).color, mood: "generating", real: true }))]),
    ...(peer?.accounts || []).map((a) => ({ id: `friend-${a.id}`, label: a.label, color: a.color, mood: a.status })),
];

// ---------------------------------------------------------------- Task board

const roomForBoard = () => $("middle").clientWidth >= 880;
/** The board takes the place of the chats: when asked to, and where there is no room for both. */
const boardOnly = () => S.board && (S.boardBig || !roomForBoard());
function showBoard(on) {
  S.board = on;
  if (on) S.shared = false;
  changed();
}
let boardTimer = 0;
/** Steps come in quick succession; the board follows a few times a second. */
function boardSoon() { if (S.board) boardTimer ||= setTimeout(() => { boardTimer = 0; drawTaskBoard(); }, 80); }
const chatsForNotes = () => S.panels.filter((p) => p.kind !== "read" && p.style !== "term");
function onBoard(hidden = hiddenNotes) {
  const chats = S.panels.filter((p) => p.kind !== "read").map((p) => ({ id: p.id, name: nameOf(p), color: account(p.acct).color, busy: chat.busy(p), waits: isCode(p) && !!live.get(p.id)?.waiting, step: chat.doing(p).step || "", plan: isCode(p) ? chat.todoOf(p) : [] }));
  const { run, old } = mate();
  // The friend's Claudes have notes as well, while the team is at work.
  for (const m of run?.members || []) if (m.far) { const d = mate() === crew ? pair.seen(m.id) : m.last; chats.push({ id: m.id, name: m.name, color: m.color, busy: mate() === crew ? crew.busy(m.id) : !!d?.busy, waits: d?.state === "waits" || !!d?.waits, step: d?.step || "", plan: [] }); }
  return gather({ chats, run: run || old, live: !!run, own: S.stickies, jobs, hidden });
}
function drawTaskBoard() {
  const el = $("board"), only = boardOnly(), { run: now, old } = mate();
  $("board-toggle").classList.toggle("on", S.board);
  el.hidden = !S.board;
  el.classList.toggle("full", only);
  $("grid").hidden = only;
  if (!S.board) return stickies.shut();
  stickies.drawBoard(el, { notes: onBoard(), run: now || old, big: only, state: now ? mate().words() : old?.over || "", bad: !now && !!old?.bad }, {
    add() { const id = newId(); S.stickies.unshift({ id, text: "", state: "plan", for: null }); stickies.write(`n${id}`); changed(); },
    edit(id, text) {
      const n = S.stickies.find((x) => x.id === id);
      if (n && text !== null) n.text = text.trim();
      S.stickies = S.stickies.filter((x) => x.text);
      changed();
    },
    clear: clearDone,
    remove: removeNote,
    give: (note, at) => giveMenu(note, at),
    drop: dropNote,
    lift(is) { dragging = is; layout(true); },
    go: (id) => { if (panel(id)) show(id); },
    big() { if (boardOnly() && !S.boardBig) return showBoard(false); S.boardBig = !S.boardBig; changed(); },
    close: () => showBoard(false),
  });
}
function clearDone() {
  onBoard(new Set()).done.forEach((n) => hiddenNotes.add(n.key));
  S.stickies = S.stickies.filter((n) => n.state !== "done");
  jobs = jobs.filter((j) => j.state !== "done");
  changed();
}
function removeNote(note) { if (note.own) S.stickies = S.stickies.filter((n) => n.id !== note.own); else hiddenNotes.add(note.key); changed(); }
/** The person's own note behind a paper on the board. One that a Claude left open becomes theirs with this. */
function mine(note) {
  if (note.own) return S.stickies.find((n) => n.id === note.own);
  const n = { id: newId(), text: [note.title, note.more].filter(Boolean).join("\n"), state: "plan", for: note.who?.id || null };
  hiddenNotes.add(note.key);
  S.stickies.unshift(n);
  return n;
}
function giveMenu(note, at) {
  const list = chatsForNotes();
  if (!list.length) return openModal({ kind: "new" });
  menu.open(at, [
    { title: "Who should do it?", items: [mate().run && { value: "team", label: "The whole team", hint: "Whoever is free takes it" },
      ...list.map((p) => ({ value: p.id, label: nameOf(p), hint: !isCode(p) ? "On claude.ai: you press Enter there" : chat.busy(p) && !mate().has(p.id) ? "At work, does it next" : titleOf(p) }))],
      pick: (id) => (id === "team" ? noteToTeam(mine(note)) : startNote(mine(note), panel(id))) },
    { items: [{ value: "done", label: "It is done already", icon: "check", act: true }], pick: () => { Object.assign(mine(note), { state: "done", queued: false, hint: "" }); changed(); } }], "Give this note to");
}
function noteToTeam(n, to = null) {
  if (mate().full) return notify("The team's board is full.", true);
  S.stickies = S.stickies.filter((x) => x !== n);
  mate().note(n.text, to, `n${n.id}`);
  changed();
}
/** Hands a note to a Claude. If that one is at work, it does the note next. */
function startNote(n, p) {
  if (!n?.text || !p) return;
  if (mate().has(p.id)) return noteToTeam(n, p.id);
  const before = { ...n };
  Object.assign(n, { state: "plan", for: p.id, queued: false, hint: "" });
  if (isCode(p) && !chat.usable(p)) notify(`${nameOf(p)}: finish setting it up, or switch it to the app style first.`, true);
  else if (chat.busy(p)) {
    n.queued = isCode(p);
    notify(isCode(p) ? `${nameOf(p)} is still at work and does this note next.` : `${nameOf(p)} is still answering.`, !isCode(p));
  } else {
    Object.assign(n, { state: "do", hint: isCode(p) ? "" : "Press Enter in its chat" });
    if (!prepare(p, n.text, { focus: !isCode(p) })) Object.assign(n, before);
  }
  changed();
}
function dropNote(note, { col, chat: id }, at) {
  if (note.col === col) return;
  if (note.busy) return notify(`${note.who.name} is at work on it. Stop it in its chat first.`, true);
  const p = panel(id || (col === "do" && note.who?.id));
  if (p && p.kind === "read") return notify("This chat was brought in to read. Choose another one.", true);
  if (p) return startNote(mine(note), p);
  if (col === "do") {
    const list = chatsForNotes();
    return list.length === 1 ? startNote(mine(note), list[0]) : giveMenu(note, at);
  }
  Object.assign(mine(note), { state: col, queued: false, hint: "" }, col === "plan" && { for: null });
  changed();
}
/** A prompt was sent: it shows on the board while the Claude is at work, unless it came from a note there. */
function noteSent(p, text) {
  if (p.style === "term" || mate().has(p.id) || S.stickies.some((n) => n.state === "do" && n.for === p.id)) return;
  jobs = [...jobs.filter((j) => j.chat !== p.id || j.state === "done"), { key: `j${newId()}`, chat: p.id, title: text.trim().split("\n")[0].slice(0, 140) || "Look at the files", state: "do" }].slice(-80);
}
function noteTurn(p, { ok, limited }) {
  S.stickies.filter((n) => n.state === "do" && n.for === p.id).forEach((n) => Object.assign(n, ok ? { state: "done", hint: "" } : { state: "plan", hint: limited ? "Stopped at the usage limit" : "Was stopped" }));
  jobs = jobs.filter((j) => ok || j.chat !== p.id || j.state === "done").map((j) => (j.chat === p.id ? { ...j, state: "done" } : j));
  const next = ok && !mate().has(p.id) && !p.queue?.length && S.stickies.find((n) => n.queued && n.for === p.id);
  if (next) setTimeout(() => { if (next.queued && panel(p.id) && !chat.busy(p) && !mate().has(p.id)) startNote(next, p); }, 500);
}

// ---------------------------------------------------------------- Usage limits

/** What is known for each sign-in, and who is still to be asked. Nothing of this is stored or shown to the friend. */
const spent = new Map(), toAsk = [];
let asking = "";
/** Asks for the limits of an account, unless the last answer is younger than `age` seconds. One account after the other. */
function askUsage(a, age) {
  const key = a && chat.planOf(a) ? chat.signKey(a) : "", last = spent.get(key);
  if (!key || (last && Date.now() - last.asked < age * 1000) || asking === key || toAsk.some((x) => chat.signKey(x) === key)) return;
  toAsk.push(a);
  nextUsage();
}
function nextUsage() {
  if (asking || !toAsk.length) return;
  const a = toAsk.shift(), key = (asking = chat.signKey(a)), email = chat.planOf(a)?.email;
  const got = (answer) => {
    if (asking !== key) return;
    clearTimeout(late);
    asking = "";
    const now = usage.read(answer), before = spent.get(key);
    // When there is no answer for once, the last one still says more.
    spent.set(key, { ...(now.state === "silent" && before?.state === "ok" && before.email === email ? before : now), email, asked: Date.now() });
    render();
    menu.refresh("Usage");
    nextUsage();
  };
  const late = setTimeout(got, 32000, null);
  if (!S.panels.some((p) => chat.signKey(account(p.acct)) === key && chat.askUsage(p, got))) { waitsFor = got; post("usage", { account: a.id, own: a.code.own }); }
}
let waitsFor = () => {};
const usageOf = (a) => { const plan = chat.planOf(a), x = plan && spent.get(chat.signKey(a)); return x && x.email === plan.email ? x : null; };
function usageSign(p) {
  const a = account(p.acct), x = usageOf(a);
  return [a.color, x?.state, usage.current(x).map((r) => [r.key, r.used])];
}
/** The two little rings of a chat. */
function usageButton(p) {
  const a = account(p.acct), data = usageOf(a);
  // The first time something is to be shown.
  if (!data) askUsage(a, 60);
  if (isCode(p) && data?.state === "none") return null;
  const text = usage.summary(data);
  return h("button", { type: "button", class: "drop meter", title: text, "data-menu": "Usage", "aria-label": text, "aria-haspopup": "dialog", "aria-expanded": "false", onclick: (ev) => openUsage(p, ev.currentTarget) }, usage.rings(data, a.color));
}
function openUsage(p, at) {
  const a = account(p.acct);
  menu.open(at, () => {
    const plan = chat.planOf(a), page = !p.kind && usageOf(a)?.state !== "ok";
    return [{ body: () => usage.card(usageOf(a), { label: a.label, color: a.color, plan: plan?.plan, email: plan?.email }, page && !plan ? "web" : "") },
      page && { items: [{ value: "page", label: "Open Claude's usage page", icon: "web", act: true }], pick: () => post("nav", { id: p.id, to: "https://claude.ai/settings/usage" }) }];
  }, "Usage");
  askUsage(a, 20);
}
/** Now and then while the window is in use, and as soon as a limit has started again. */
setInterval(() => {
  if (!ready || document.hidden) return;
  for (const id of new Set(S.panels.map((p) => p.acct))) askUsage(account(id), usage.over(usageOf(account(id))) ? 60 : 600);
  if (spent.size) render();
  menu.refresh("Usage");
}, 60000);

// ---------------------------------------------------------------- What the phone sees and does

/** What the phone's lists show. No sign-ins, no paths of files: only names, moods and choices. */
function forPhone() {
  return {
    v: 1, app: version, clips: true, update: upd.release?.ipa ? { version: upd.release.version, page: upd.release.page } : null, me: S.me, folders: [...new Set([...(S.folders || []).slice(0, 12), ...chat.folders.known])],
    accounts: S.accounts.map((a) => {
      const plan = chat.planOf(a), x = usageOf(a);
      return { id: a.id, label: a.label, color: a.color, mood: accountMood(a), ready: !!plan, plan: plan?.plan || "", models: a.models || [], pick: chat.defaults(a.id), usage: x && { state: x.state, at: x.at, rows: x.rows } };
    }),
    chats: S.panels.map((p) => {
      const l = live.get(p.id), mood = moodOf(p);
      return { id: p.id, acct: p.acct, kind: p.kind || "web", name: nameOf(p), title: titleOf(p), mood, words: mood === "generating" && l.status === "generating" ? "" : words(p), since: l?.status === "generating" ? l.since : 0,
        step: isCode(p) && mood === "generating" ? chat.doing(p).step || "" : "", helping: l?.helping || 0, team: mate().has(p.id), begun: !!p.begun, folder: p.folder || "",
        ...(isCode(p) ? { plan: chat.todoOf(p).slice(0, 40).map((t) => [t.state, t.title]), queue: (p.queue || []).slice(0, 20).map((q) => ({ id: q.id, text: phone.cut(q.text, 300) || "Picture" })), mode: p.mode, model: p.model, effort: p.effort || "", term: p.style === "term", ready: chat.ready(p) } : p.kind ? { url: `https://claude.ai/chat/${p.chat}` } : { url: chatId(p.url) ? p.url : "" }) };
    }),
    cast: cast(), team: mate().run ? { goal: mate().run.goal, words: mate().words() } : team.run ? { goal: "", words: team.words(), turns: true } : null,
    friend: room ? { name: friendName(), color: peer?.color || S.friend?.color || "", on: connected() && !!peer, away: !!peer?.away, accounts: (peer?.accounts || []).map((a) => ({ label: a.label, color: a.color, mood: a.status })) } : null,
  };
}
function boardForPhone() {
  const { run: now, old } = mate(), run = now || old, who = (id) => run.members.find((m) => m.id === id);
  return { notes: onBoard(), over: now ? "" : old?.over || "", bad: !now && !!old?.bad,
    talk: (run?.talk || []).slice(-40).map((t) => ({ from: t.from ? who(t.from)?.name : t.by || "", color: t.from ? who(t.from)?.color : "", to: t.to ? who(t.to)?.name : "", text: phone.cut(t.text, 4000), at: t.at })) };
}
const GONE = { ok: false, why: "This chat was closed on your computer." };
/** Runs `f` with the chat, if it is there and not in the terminal style. */
const inChat = (id, f) => { const p = panel(id); return !p ? GONE : isCode(p) && p.style === "term" ? { ok: false, why: "This chat is in the terminal style." } : f(p) || {}; };
phone.connect({
  post, state: forPhone, board: boardForPhone, past: () => allChats().slice(0, 600).map((c) => ({ id: c.id, acct: c.acct, kind: c.kind, title: c.title, at: c.at, folder: c.folder || "", open: panelOf(c)?.id || "" })),
  page: (id, sub) => { const p = panel(id); return p ? chat.pageOf(p, sub) : null; },
  say: (id, text, pics, wait, clips = []) => inChat(id, (p) => {
    if (!isCode(p)) return { ok: false, why: "This chat can only be read here." };
    if (!chat.ready(p)) return { ok: false, why: "Finish signing this account in at your computer first." };
    if (!text.trim() && !pics.length && !clips.length) return { ok: false, why: "The message is empty." };
    if (mate().has(p.id) && text.trim()) return mate().person(text.trim(), p.id) ? {} : { ok: false, why: "The team could not be reached." };
    // What is in the message box at the computer stays there.
    const parts = { files: [], images: [...chat.pictures(pics), ...chat.videos(clips)] }, at = live.get(p.id).status === "generating";
    if (!(at ? (wait ? chat.later : chat.followUp) : chat.say)(p, text.trim(), parts)) return { ok: false, why: "Your message could not be sent. Try again in a moment." };
    changed();
  }),
  queue: (id, item, what) => inChat(id, (p) => (what === "send" ? chat.sendQueued(p, item) : chat.dropQueued(p, item)) ? {} : { ok: false, why: "That message could not be sent, or it is gone already." }),
  stop: (id, sub) => inChat(id, (p) => { if (isCode(p)) { if (sub) chat.stopSub(p, sub); else chat.stop(p); } }),
  answer: (id, ask, reply) => inChat(id, (p) => chat.answerAsk(p, ask, reply)),
  set: (id, what, value) => (what === "app" && panel(id)?.style === "term" ? chat.toggleStyle(panel(id)) || {} : inChat(id, (p) => {
    if (!isCode(p)) return { ok: false };
    if (what === "mode" && ["default", "acceptEdits", "plan", "auto", "dontAsk"].includes(value)) chat.setMode(p, value);
    else if (what === "model") chat.setModel(p, value || "default");
    else if (what === "effort") chat.setEffort(p, value);
    else return { ok: false };
  })),
  start({ acct, folder, text, pics }) {
    if (!account(acct)) return { ok: false, why: "This account is not on your computer any more." };
    const known = forPhone().folders, p = addCode(acct, { style: "app", ...(known.includes(folder) ? { folder } : {}) });
    changed();
    return { chat: p.id };
  },
  open({ acct, id, kind }) {
    const c = allChats().find((x) => x.acct === acct && x.id === id && x.kind === kind);
    if (!c || kind === "web") return { ok: false, why: "This chat is not on your computer any more." };
    let p = panelOf(c);
    if (!p) { p = addCode(acct, kind === "read" ? { kind: "read", chat: c.id, title: c.title } : { style: "app", session: c.id, begun: true, folder: c.folder, title: c.title }); changed(); }
    return { chat: p.id };
  },
  carry: (id) => inChat(id, (p) => { if (p.kind === "read") chat.carryOn(p); }),
  close: (id) => { if (panel(id)) closePanel(id); },
  note({ what, key, text, to }) {
    const words = String(text || "").trim().slice(0, 4000);
    if (what === "add") { if (words) { S.stickies.unshift({ id: newId(), text: words, state: "plan", for: null }); changed(); } return {}; }
    if (what === "clear") return clearDone() || {};
    const note = Object.values(onBoard()).flat().find((n) => n.key === key);
    if (!note) return { ok: false, why: "That note is not on the board any more." };
    if (what === "give" && note.busy) return { ok: false, why: `${note.who.name} is at work on it already.` };
    if (what === "give" && to === "team") { if (!mate().run) return { ok: false, why: "The team is not at work any more." }; noteToTeam(mine(note)); }
    else if (what === "give") return inChat(to, (p) => { if (!isCode(p)) return { ok: false, why: "On claude.ai you press Enter yourself, so give this note out at your computer." }; startNote(mine(note), p); });
    else if (what === "done" && !note.busy) { Object.assign(mine(note), { state: "done", queued: false, hint: "" }); changed(); }
    else if (what === "plan" && !note.busy) { Object.assign(mine(note), { state: "plan", queued: false, hint: "", for: null }); changed(); }
    else if (what === "edit" && note.own) { S.stickies.find((n) => n.id === note.own).text = words || note.title; changed(); }
    else if (what === "remove" && (note.loose || note.col === "done")) removeNote(note);
    else return { ok: false };
    return {};
  },
  team({ text, stop }) {
    if (!atWork()) return { ok: false, why: "The team is not at work any more." };
    if (stop) stopTeam();
    else if (mate().run && String(text || "").trim()) mate().person(String(text).trim());
    else return { ok: false };
    render();
  },
  usage: (id) => { askUsage(account(id), 20); },
});

// ---------------------------------------------------------------- What the friend sees

let lastPresence = "", presenceTimer;
function sharePresence() {
  clearTimeout(presenceTimer);
  presenceTimer = setTimeout(() => {
    const shown = S.accounts.filter((a) => !a.private);
    const focus = shown.find((a) => a.id === panel(active)?.acct);
    const presence = {
      name: S.me.name || "Friend", color: S.me.color, away, editing, focus: focus?.id || null, teams: true,
      accounts: shown.map((a) => ({ id: a.id, label: a.label, color: a.color, status: accountMood(a) })),
    };
    const now = JSON.stringify(presence);
    if (now !== lastPresence && ready) { lastPresence = now; post("presence", { presence }); }
  }, 150);
}

// ---------------------------------------------------------------- Drawing

let noticeTimer;
function notify(text, bad = false) {
  phone.notice(text, bad);
  clearTimeout(noticeTimer);
  const el = $("notice");
  el.className = bad ? "bad" : "";
  el.replaceChildren(h("span", {}, text), iconButton("close", "Dismiss", hideNotice));
  el.hidden = false;
  noticeTimer = setTimeout(hideNotice, bad ? 12000 : 6000);
  layout();
}
/** The card above the person's name: a new version, or that this one is new. */
function drawUpdate() {
  const { ready: now, newer, release, installed, from } = upd, page = release?.page || "https://github.com/ClaudeSync/ClaudeSync/releases";
  const what = now ? `ready ${now}` : newer && !installed ? `out ${release.version}` : from ? `new ${version}` : "";
  $("update").hidden = !what || updSeen === what;
  const news = () => h("button", { type: "button", class: "link", onclick: () => post("external", { url: page }) }, "What is new");
  const away = () => iconButton("close", "Dismiss", () => { updSeen = what; drawUpdate(); });
  draw($("update"), [what, page], () => (now ? [h("b", {}, `Version ${now} is ready`), away(), h("p", {}, "It opens the next time ClaudeSync starts, or right now."), news(), h("button", { type: "button", class: "primary", onclick: updateNow }, "Restart")]
    : what.startsWith("out") ? [h("b", {}, `Version ${release.version} is out`), away(), h("p", {}, "This copy is not installed, so it cannot update itself."), h("button", { type: "button", class: "primary", onclick: () => post("external", { url: page }) }, "Download")]
    : [h("b", {}, `Updated to ${version}`), away(), news()]));
}
function updateNow() {
  const busy = S.panels.filter((p) => moodOf(p) === "generating").length;
  if (busy || atWork()) openModal({ kind: "restart", busy }); else post("update_now");
}
/** In the profile: whether this is the newest version. */
function drawUpdateLine() {
  const el = $("update-line");
  if (!el) return;
  const { on, busy, error, ready: now, newer, release } = upd;
  el.replaceChildren(h("span", {}, busy ? (newer ? `Downloading ${release.version}…` : "Looking for a new version…") : now ? `Version ${now} is ready and opens with the next start.` : error ? `That did not work: ${error}.` : newer ? `Version ${release.version} is out.` : release ? `This is the newest version. Checked ${ago(updLooked)}.` : ""), " ",
    !busy && !now && h("button", { type: "button", class: "link", onclick: () => post("update_look") }, error ? "Try again" : "Check now"));
}
function hideNotice() { $("notice").hidden = true; layout(); }

function render() {
  if (!ready) return;
  document.body.classList.toggle("no-side", !S.side);
  win().active = active;
  drawWindows();
  drawSide();
  drawTop();
  drawPanels();
  drawBar();
  drawShared();
  drawTaskBoard();
  drawShop();
  layout();
  sharePresence();
  phone.soon();
}

const row = ({ mark, name, sub, badge, onclick, title, extra }) => h("div", { class: "row" },
  h("button", { class: "main", onclick, title }, mark,
    h("span", { class: "body" }, h("span", { class: "name" }, name), h("span", { class: "sub" }, sub)),
    badge ? h("span", { class: "badge" }, String(badge)) : null), extra || []);
const face = (name, color) => h("span", { class: "face", color }, (name || "?").trim()[0]?.toUpperCase() || "?");

function drawSide() {
  const mine = S.accounts.map((a) => [a.id, a.label, a.color, accountMood(a), a.inbox?.length || 0,
    S.panels.filter((p) => p.acct === a.id).map((p) => {
      const all = chat.helpersOf(p), shown = all.filter((x) => x.state === "work" || p.id === active).slice(-8);
      return [p.id, titleOf(p), p.id === active, shown.map((x) => [x.tool, x.title, x.state, x.open]), p.win === S.win ? "" : S.wins.find((w) => w.id === p.win).name];
    })]);
  draw($("mine"), mine, () => mine.length ? mine.flatMap(([id, label, color, mood, inbox, chats]) => [
    row({
      mark: critter(color, mood, 28), name: label, sub: MOODS[mood], badge: inbox,
      title: chats.length ? `Go to ${label}` : `Open a chat in ${label}`,
      onclick: () => (chats.length ? show((chats.find((c) => !c[4]) || chats[0])[0]) : openModal({ kind: "new", account: id })),
      extra: [iconButton("plus", `Open another ${label} chat`, () => openModal({ kind: "new", account: id })), iconButton("edit", `Edit ${label}`, () => openModal({ kind: "account", id }))],
    }),
    ...chats.flatMap(([pid, title, on, helpers, away]) => [h("button", { class: `chatlink ${on && !helpers.some((x) => x[3]) ? "active" : ""} ${away ? "away" : ""}`, title: away ? `${title}\nIn ${away}` : null, onclick: () => { show(pid); chat.openHelper(panel(pid)); } }, title),
      ...helpers.map(([tool, name, state, open]) => h("button", { class: `chatlink sub ${open ? "active" : ""}`, title: `Helper: ${name}`, onclick: () => { show(pid); chat.openHelper(panel(pid), tool); } },
        critter(color, state === "work" ? "generating" : state === "done" ? "ready" : "away", 16), h("span", {}, name)))]),
  ]) : h("p", { class: "empty" }, "Add an account to open your first chat."));

  const link = !room ? "none" : status?.state || "starting";
  draw($("friend"), [link, status, peer, S.friend, pair.asked?.key], () => {
    if (link === "none") return [h("p", { class: "empty" }, "See each other's activity and swap prompts, live."), h("button", { class: "soft", onclick: () => openModal({ kind: "room" }) }, "Invite or join")];
    const sub = {
      starting: "Connecting…", waiting: status?.online ? "Waiting for them to come online" : "Trying to reach the network…",
      connected: peer?.away ? "Away" : status?.direct ? "Online, direct connection" : "Online, relayed connection",
      replaced: "Code in use on another PC", error: "Connection problem",
    }[link];
    const who = peer || S.friend;
    return [
      row({ mark: face(who?.name, who?.color || "#8f8c83"), name: who?.name || "Friend", sub, onclick: () => openModal({ kind: "room" }), title: "Connection and invite code" }),
      pair.asked && h("div", { class: "invited" }, h("p", {}, `${friendName()} invites your Claudes to a team.`), h("button", { class: "primary", onclick: () => openModal({ kind: "join" }) }, "Look at it")),
      ...(peer?.accounts || []).map((a) => row({
        mark: critter(a.color, a.status, 28), name: a.label, sub: (MOODS[a.status] || "Ready") + (peer.focus === a.id ? ", in use now" : ""),
        title: `Send a draft to ${peer.name} for ${a.label}`, onclick: () => openModal({ kind: "draft", account: a.id, text: "" }),
      })),
    ];
  });
  drawChats();
  draw($("me"), [S.me, away], () => [face(S.me.name, S.me.color), h("span", {}, S.me.name || "You")]);
}

/** Every chat ClaudeSync knows about: from Claude Code, from claude.ai as far as they were opened here, and imported ones. */
function allChats() {
  const out = [];
  for (const a of S.accounts) {
    const got = stored.find((x) => x.account === a.id) || { code: [], imported: [] };
    const web = new Map((a.chats || []).map((c) => [c.id, c]));
    got.code.forEach((c) => out.push({ ...c, acct: a.id, kind: "code" }));
    got.imported.forEach((c) => { const w = web.get(c.id); web.delete(c.id); out.push({ ...c, title: w?.title || c.title, at: Math.max(c.at, w?.at || 0), acct: a.id, kind: "read" }); });
    web.forEach((c) => out.push({ ...c, acct: a.id, kind: "web" }));
  }
  return out.sort((x, y) => y.at - x.at);
}
const panelOf = (c) => S.panels.find((p) => p.acct === c.acct && (c.kind === "code" ? p.session === c.id && p.begun : p.chat === c.id || chatId(p.url) === c.id));
/** Opens a chat from the list; `into` is a new, still empty panel that makes room for it. */
function openChat(c, into) {
  if (!c) return;
  const p = panelOf(c);
  if (p) return show(p.id);
  if (into && isCode(into) && !into.begun && !into.draft.trim() && panel(into.id)) {
    const at = S.panels.indexOf(into);
    closePanel(into.id);
    openChat(c);
    S.panels.splice(at, 0, S.panels.pop());
    return changed();
  }
  if (c.kind === "web") return openPanel(c.acct, `https://claude.ai/chat/${c.id}`);
  if (c.kind === "read") return openCode(c.acct, { kind: "read", chat: c.id, title: c.title });
  openCode(c.acct, { session: c.id, begun: true, folder: c.folder, title: c.title });
}
const KINDS = { code: ["term", "on this computer"], web: ["web", "on claude.ai"], read: ["down", "imported"] };
function drawChats() {
  const words = find.toLowerCase().split(/\s+/).filter(Boolean);
  const all = allChats().filter((c) => !panelOf(c) && words.every((w) => `${c.title} ${c.folder || ""} ${account(c.acct).label}`.toLowerCase().includes(w)));
  $("chats-head").hidden = !S.accounts.length && !tour.on();
  $("find").hidden = !find && allChats().length < 8;
  $("past").hidden = !S.accounts.length;
  const list = all.slice(0, shownChats).map((c) => [c.id, c.title, c.kind, c.acct, account(c.acct).color, account(c.acct).label]);
  draw($("chats"), [list, all.length, !!find, S.accounts.length > 0, found], () => [
    found.length > 0 && S.accounts.length > 0 && h("div", { class: "found" }, h("b", {}, "Your claude.ai chats are here"), h("span", {}, "Claude's copy is in your downloads."),
      h("div", {}, h("button", { class: "primary", onclick: () => addFound() }, "Add them"), h("button", { class: "text", onclick: () => { handled(found); refreshChats(); } }, "Not now"))),
    ...list.map(([id, title, kind, , color, label], i) => h("button", { class: "chatrow", color, title: `${title}\n${label}, ${KINDS[kind][1]}`, onclick: () => openChat(all[i]) }, icon(KINDS[kind][0]), h("span", {}, title))),
    all.length > shownChats && h("button", { class: "chatrow more", onclick: () => { shownChats += 60; render(); } }, `Show more (${all.length - shownChats})`),
    !all.length && S.accounts.length > 0 && h("p", { class: "empty" }, find ? "No chat with that name." : "Chats you open here are listed here. The arrow above brings in the ones you already have on claude.ai."),
  ]);
}

/** Copies of claude.ai chats that were found among the downloads and that nobody has to be asked about again. */
function handled(list) {
  S.brought = [...list.map((x) => `${x.path}|${x.at}`), ...(S.brought || [])].slice(0, 60);
  found = found.filter((x) => !list.includes(x));
  changed();
}
const ownerOf = (x) => S.accounts.find((a) => x.email && chat.planOf(a)?.email?.toLowerCase() === x.email.toLowerCase())?.id || (S.accounts.length === 1 ? S.accounts[0].id : null);
function addFound(acct) {
  const all = found.map((x) => [x, acct || ownerOf(x)]);
  if (all.some(([, a]) => !a)) return openModal({ kind: "import" });
  for (const id of new Set(all.map(([, a]) => a))) post("import", { account: id, paths: all.filter(([, a]) => a === id).map(([x]) => x.path) });
  handled(all.map(([x]) => x));
}
const DAYS = [[0, "Today"], [1, "Yesterday"], [7, "Last 7 days"], [30, "Last 30 days"], [Infinity, "Older"]];
const groupOf = (at) => DAYS.find(([n]) => Math.round((new Date().setHours(0, 0, 0, 0) - new Date(at).setHours(0, 0, 0, 0)) / 864e5) <= n)[1];
function drawTop() {
  seg($("cols"), [["auto", "Auto"], [1, "1"], [2, "2"], [3, "3"], [4, "4"]], win().cols, (v) => { win().cols = v; big = null; changed(); });
  $("cols").title = "Chats per row";
  $("cols").hidden = $("even").hidden = here().length < 2;
  draw($("board-toggle"), 1, () => [icon("board"), "Task board"]);
  draw($("shop-toggle"), 1, () => [icon("bubble"), "Workshop"]);
  const open = [...notes.values()].filter((n) => !n.deleted).length;
  const linked = phones.filter((x) => x.on);
  $("phone").classList.toggle("on", linked.length > 0);
  $("phone").title = linked.length ? `${linked.map((x) => x.name).join(" and ")} ${linked.length > 1 ? "are" : "is"} connected` : "See and steer everything from your phone";
  draw($("shared-toggle"), [S.shared, open], () => [icon("note"), `Shared prompts${open ? ` (${open})` : ""}`]);
}

function drawPanels() {
  const grid = $("grid");
  let start = $("start");
  if (here().length) start?.remove();
  else if (!start || start._n !== S.accounts.length) {
    start?.remove();
    const first = S.accounts[0];
    start = h("div", { id: "start" },
      h("div", { class: "ghost" }, critter(COLORS[0], "ready", 84), h("h3", {}, first ? "Pick up where you left off" : "Your first chat goes here"),
        h("p", {}, "Every account gets its own Claude, signed in only on this computer."),
        first ? h("button", { class: "primary", onclick: () => openModal({ kind: "new", account: first.id }) }, "New chat") : h("button", { class: "primary", onclick: () => openModal({ kind: "account" }) }, "Add account")),
      h("div", { class: "ghost" }, critter(COLORS[1], "away", 84), h("h3", {}, "And the next one here"),
        h("p", {}, "Open as many chats and accounts side by side as you like."),
        first && h("button", { class: "soft", onclick: () => openModal({ kind: "account" }) }, "Add account")));
    start._n = S.accounts.length;
    grid.append(start);
  }
  for (const el of grid.querySelectorAll(".panel")) if (!live.has(el.dataset.id)) el.remove();
  S.panels.forEach((p) => {
    const l = live.get(p.id);
    if (!l) return;
    if (!l.els) { l.els = buildPanel(p); grid.append(l.els.root); }
    drawPanel(p, l);
  });
}

function buildPanel(p) {
  const e = {};
  const id = p.id;
  e.root = h("article", { class: "panel" },
    h("header", { class: "phead" },
      e.grip = h("div", { class: "grip", title: "Drag to move this chat" }, e.title = h("span", { class: "title" }), e.who = h("span", { class: "who" })),
      h("button", { class: "zoom opt", title: "Smaller text", "aria-label": "Smaller text", onclick: () => zoom(p, -0.1) }, "A−"),
      h("button", { class: "zoom opt", title: "Larger text", "aria-label": "Larger text", onclick: () => zoom(p, 0.1) }, "A+"),
      ...(p.kind ? [e.style = h("div", { class: "seg small", role: "group", "aria-label": "Style" })] : [
      iconButton("back", "Back", () => post("nav", { id, to: "back" }), "opt"),
      iconButton("reload", "Reload", () => { const l = live.get(id); if (l.status !== "signedout") l.status = "loading"; post("nav", { id, to: "reload" }); render(); }, "opt")]),
      e.usage = h("span", { class: "spot" }),
      iconButton("chat", "New chat in this panel", () => (p.kind ? chat.fresh(p) : post("nav", { id, to: "new" }))),
      e.toggle = iconButton("activity", "Show or hide activity", () => { p.activity = !p.activity; changed(); }),
      e.big = h("button", { class: "icon", onclick: () => { big = big === id ? null : id; setActive(id); render(); } }),
      iconButton("close", "Close panel (stays signed in)", () => closePanel(id))),
    e.sign = h("div", { class: "strip" },
      h("p", {}, "Sign in with your email. If Claude mails you a link, copy it and paste it here instead of clicking it."),
      e.link = h("input", { type: "text", placeholder: "https://claude.ai/magic-link…", "aria-label": "Sign-in link", onkeydown: (ev) => ev.key === "Enter" && useLink(p, e.link) }),
      h("button", { class: "soft", onclick: () => useLink(p, e.link) }, "Open link")),
    h("div", { class: "pbody" },
      p.kind ? chat.build(p, e) : e.hole = h("div", { class: "hole" }),
      e.act = h("aside", { class: "act", "aria-label": "Activity" },
        h("div", { class: "mood" }, e.pet = h("span"), h("div", {}, e.state = h("div", { class: "state" }), e.count = h("div", { class: "count" }))),
        e.tabs = h("div", { class: "tabs" }),
        e.feed = h("div", { class: "feed" }),
        e.draftBox = h("div", { class: "draft" },
          e.draft = h("textarea", { placeholder: "Draft for this chat", "aria-label": "Draft for this chat", value: p.draft,
            oninput: () => { p.draft = e.draft.value; e.put.disabled = e.keep.disabled = !p.draft.trim(); save(); },
            onkeydown: (ev) => { if (ev.key === "Enter" && ev.ctrlKey) { ev.preventDefault(); e.put.click(); } } }),
          h("div", { class: "actions" },
            e.keep = h("button", { class: "soft", title: "Keep under Drafts", onclick: () => keepDraft(p) }, "Save"),
            e.put = h("button", { class: "primary", title: "Ctrl+Enter", onclick: () => { prepare(p, p.draft, { focus: true }); render(); } }, "Put in chat"))))));
  e.root.dataset.id = id;
  e.root.addEventListener("pointerdown", () => setActive(id));
  e.tab = "activity";
  grabbable(e.grip, p);
  if (e.hole) watchSize.observe(e.hole);
  return e;
}
const watchSize = new ResizeObserver(() => layout());

function drawPanel(p, l) {
  const e = l.els, a = account(p.acct), mood = moodOf(p);
  e.root.classList.toggle("active", p.id === active && here().length > 1);
  e.root.classList.toggle("waiting", mood === "waiting");
  e.root.setAttribute("aria-label", `${a.label}: ${titleOf(p)}`);
  e.title.textContent = titleOf(p);
  e.who.textContent = a.label;
  e.who.style.setProperty("--c", a.color);
  e.sign.hidden = l.status !== "signedout" || !!p.kind;
  if (p.kind) {
    e.style.hidden = !isCode(p);
    draw(e.style, [p.style], () => [["app", "bubble", "App style"], ["term", "term", "Terminal style"]].map(([v, i, label]) =>
      h("button", { title: label, "aria-label": label, "aria-pressed": String(p.style === v), onclick: () => p.style !== v && chat.toggleStyle(p) }, icon(i))));
    chat.drawChat(p, l);
  }
  // In the app style, the rings sit under the message box, as in Claude's own app.
  e.usage.hidden = p.kind ? !isCode(p) || p.style !== "term" || !chat.planOf(a) : l.status === "signedout";
  draw(e.usage, [e.usage.hidden, usageSign(p)], () => (e.usage.hidden ? [] : [usageButton(p)]));
  e.act.hidden = !p.activity;
  e.toggle.classList.toggle("on", p.activity);
  e.big.hidden = here().length < 2;
  draw(e.big, big === p.id, () => icon(big === p.id ? "small" : "big"));
  e.big.title = big === p.id ? "Show all chats" : "Show only this chat";
  e.big.setAttribute("aria-label", e.big.title);
  draw(e.pet, [a.color, l.busy ? "generating" : mood], () => critter(a.color, l.busy ? "generating" : mood, 50));
  e.state.textContent = words(p);
  const sent = a.sent?.day === today() ? a.sent.n : 0;
  e.count.textContent = `${plural(sent, "message")} today`;
  e.draftBox.hidden = S.mode !== "single" || !!p.kind;
  if (document.activeElement !== e.draft) e.draft.value = p.draft;
  e.put.disabled = e.keep.disabled = !p.draft.trim() || l.busy;
  if (e.hole) draw(e.hole, [covered(), l.status === "crashed", a.color, a.label], () => l.status === "crashed"
    ? [critter(a.color, "crashed", 64), h("p", {}, "This chat stopped working."), h("button", { class: "primary", onclick: () => restart(p) }, "Open it again")]
    : [critter(a.color, "ready", 64), a.label]);

  const inbox = a.inbox || [], drafts = a.drafts || [], history = a.history || [];
  seg(e.tabs, [["activity", "Activity"], ["drafts", `Drafts${inbox.length + drafts.length ? ` ${inbox.length + drafts.length}` : ""}`], ["history", "History"]], e.tab, (v) => { e.tab = v; drawPanel(p, l); });
  const items = (list, sub, drop) => list.map((d) => h("div", { class: "item" },
    h("button", { class: "pick", title: d.text.slice(0, 600), onclick: () => useText(p, d.text) }, h("span", {}, d.text), h("small", {}, sub(d))),
    drop && iconButton("trash", "Delete", () => { drop(d); changed(); })));
  if (e.tab === "activity") draw(e.feed, ["a", p.log], () => (p.log || []).length
    ? p.log.map((x) => h("div", { class: `log ${x.tone}` }, h("time", {}, clock(x.at)), h("span", {}, x.text)))
    : h("p", { class: "empty" }, "What happens in this chat shows up here."));
  else if (e.tab === "drafts") draw(e.feed, ["d", inbox, drafts], () => inbox.length + drafts.length
    ? [...items(inbox, (d) => `From ${d.from}, ${clock(d.at)}`, (d) => { a.inbox = a.inbox.filter((x) => x !== d); }),
      ...items(drafts, (d) => `Saved ${clock(d.at)}`, (d) => { a.drafts = a.drafts.filter((x) => x !== d); })]
    : h("p", { class: "empty" }, `Saved drafts and prompts from your friend for ${a.label} are kept here.`));
  else draw(e.feed, ["h", history], () => history.length ? items(history, (d) => new Date(d.at).toLocaleString([], { dateStyle: "short", timeStyle: "short" }), (d) => { a.history = a.history.filter((x) => x !== d); })
    : h("p", { class: "empty" }, "Prompts you prepared here. Your full chats are in Claude's own menu."));
}

function zoom(p, by) {
  p.zoom = Math.min(1.6, Math.max(0.5, Math.round((p.zoom + by) * 10) / 10));
  if (p.kind) { chat.zoomed(p); render(); } else post("zoom", { id: p.id, factor: p.zoom });
  save();
}
function useLink(p, input) {
  const url = input.value.trim();
  if (!/^https:\/\/claude\.ai\//.test(url)) return notify("That is not a claude.ai link. Copy the link from the mail and paste it here.", true);
  input.value = "";
  post("nav", { id: p.id, to: url });
}
function restart(p) {
  post("close", { id: p.id });
  const { els } = live.get(p.id);
  startPanel(p);
  live.get(p.id).els = els;
  changed();
}
function keepDraft(p) {
  const a = account(p.acct);
  a.drafts = [{ at: Date.now(), text: p.draft }, ...(a.drafts || [])].slice(0, 100);
  p.draft = "";
  live.get(p.id).els.draft.value = "";
  live.get(p.id).els.tab = "drafts";
  changed();
}
/** Where a clicked draft, history entry or shared prompt goes depends on the mode. */
function useText(p, text) {
  if (S.mode === "broadcast") S.broadcast.text = text;
  else if (p) p.draft = text;
  refill(true);
  changed();
}

// ---------------------------------------------------------------- Prompt bar

const HINTS = {
  single: "Type in any chat, or write a draft in its activity panel.",
  broadcast: "One prompt for several chats. On claude.ai you press Enter in each one.",
  multi: "A different prompt for each chat, prepared together.",
  team: "Your Claudes work on one task together, and your friend's can join in.",
};
function drawBar() {
  seg($("modes"), [["single", "Individual"], ["broadcast", "Broadcast"], ["multi", "Multi-prompt"], ["team", "Team"]], S.mode, (v) => { S.mode = v; changed(); });
  const waiting = S.panels.filter((p) => !p.kind && live.get(p.id)?.waiting).length, asking = S.panels.filter((p) => p.kind && live.get(p.id)?.waiting);
  $("hint").textContent = asking.length ? `${asking.map(nameOf).join(" and ")} ${asking.length > 1 ? "need" : "needs"} your OK. Ctrl+Tab jumps there.` : team.run ? team.words() : mate().run ? mate().words() : pair.host ? `Waiting for ${friendName()} to answer` : waiting ? `${plural(waiting, "prompt")} ready. Press Enter in the chat to send; Ctrl+Tab jumps to the next one.` : HINTS[S.mode];

  S.picked = S.picked.filter(panel);
  if (S.mode === "team") return drawTeam();
  const chips = here().filter((p) => p.kind !== "read").map((p) => [p.id, `${account(p.acct).label}: ${titleOf(p)}`, account(p.acct).color, S.picked.includes(p.id)]);
  draw($("composer"), [S.mode, chips.map(([id, , , on]) => [id, on]), chips.length], () => {
    if (S.mode === "single" || !chips.length) return null;
    const picker = h("div", { class: "chips" }, chips.map(([id, , color, on]) => h("button", { class: "chip", color, "data-chip": id, "aria-pressed": String(on),
      onclick: () => { S.picked = on ? S.picked.filter((x) => x !== id) : [...S.picked, id]; changed(); } }, h("span"))));
    const go = h("button", { class: "primary", id: "go", title: "Ctrl+Enter", onclick: prepareAll });
    const keys = (ev) => { if (ev.key === "Enter" && ev.ctrlKey) { ev.preventDefault(); prepareAll(); } };
    if (S.mode === "broadcast") return h("div", { class: "cbox" },
      h("textarea", { id: "all", placeholder: "One prompt for every selected chat", "aria-label": "Prompt for all selected chats", value: S.broadcast.text, onkeydown: keys,
        oninput: (ev) => { S.broadcast.text = ev.target.value; drawGo(); save(); } }),
      h("div", { class: "cfoot" }, picker,
        h("label", {}, h("input", { type: "checkbox", checked: S.broadcast.fresh, onchange: (ev) => { S.broadcast.fresh = ev.target.checked; save(); } }), "Start new chats"), go));
    const picked = here().filter((p) => S.picked.includes(p.id));
    return h("div", { class: "cbox" },
      picked.length > 0 && h("div", { class: "multi" }, picked.map((p) => h("label", { color: account(p.acct).color }, h("b", { "data-name": p.id }),
        h("textarea", { "data-draft": p.id, placeholder: "Prompt for this chat", value: p.draft, onkeydown: keys, oninput: (ev) => { p.draft = ev.target.value; drawGo(); save(); } })))),
      h("div", { class: "cfoot" }, picker, go));
  });
  chips.forEach(([id, name]) => {
    const chip = document.querySelector(`[data-chip="${id}"] span`), label = document.querySelector(`[data-name="${id}"]`);
    if (chip) chip.textContent = name;
    if (label) label.textContent = name;
  });
  drawGo();
}
/** Whether the friend's Claudes are to be in the next team. */
const withFriend = () => S.team.how === "live" && !!S.team.friend && canPair();
function drawTeam() {
  // A team that is at work can be seen, and stopped, from every window.
  const t = S.team, can = (atWork() ? S.panels : here()).filter(isCode);
  t.ids = t.ids.filter((id) => can.some((p) => p.id === id));
  const chips = can.map((p) => [p.id, nameOf(p), account(p.acct).color, t.ids.indexOf(p.id), chat.usable(p)]);
  const pal = connected() && peer ? [friendName(), peer.color, !!peer.teams, withFriend()] : null, run = mate().run;
  draw($("composer"), ["team", chips, t.how, t.rounds, t.size, atWork(), run?.goal, pal, pair.host?.key], () => {
    if (run) return h("div", { class: "cbox" },
      h("p", { class: "goal", title: run.goal }, run.goal),
      h("textarea", { id: "to-team", placeholder: "Tell the whole team something, also while they work", "aria-label": "Message to the whole team", value: toTeam, oninput: (ev) => { toTeam = ev.target.value; $("send-team").disabled = !toTeam.trim(); },
        onkeydown: (ev) => { if (ev.key === "Enter" && !ev.shiftKey && !ev.isComposing) { ev.preventDefault(); sayToAll(); } } }),
      h("div", { class: "cfoot" }, h("span", { class: "grow" }), h("button", { class: "danger", onclick: stopTeam }, "Stop the team"), h("button", { class: "primary", id: "send-team", disabled: !toTeam.trim(), onclick: sayToAll }, "Send to everyone")));
    if (pair.host) return h("div", { class: "cbox teambox" }, h("p", { class: "muted" }, `Waiting for ${friendName()} to say yes and to pick who joins. The team starts by itself then.`), h("button", { class: "soft", onclick: () => pair.takeBack() }, "Take it back"));
    if (can.length < (pal?.[2] ? 1 : 2)) return h("div", { class: "cbox teambox" }, h("p", { class: "muted" }, can.length ? "One more Claude on this computer, and they can work together." : "A team needs at least two chats with Claude on this computer, from one account or from several."),
      h("button", { class: "primary", onclick: () => openModal({ kind: "new" }) }, "Open a chat"));
    return h("div", { class: "cbox" },
      h("textarea", { id: "goal", placeholder: "What should they work on together?", "aria-label": "Task for the team", value: t.goal, readOnly: !!team.run, oninput: (ev) => { t.goal = ev.target.value; drawGoal(); save(); },
        onkeydown: (ev) => { if (ev.key === "Enter" && ev.ctrlKey) { ev.preventDefault(); if (!team.run) startTeam(); } } }),
      h("div", { class: "cfoot" }, h("div", { class: "chips" }, chips.map(([id, name, color, at, ok]) => h("button", { class: "chip", color, "aria-pressed": String(at >= 0), disabled: !ok || !!team.run, title: ok ? (t.how === "live" ? "The first one you pick leads the team" : "Click in the order they should work") : "Finish setting it up, or switch it to the app style",
        onclick: () => { t.ids = at >= 0 ? t.ids.filter((x) => x !== id) : [...t.ids, id]; changed(); } }, h("span", {}, at >= 0 ? `${at + 1}. ${name}` : name))),
        pal && !team.run && h("button", { class: "chip", color: pal[1], id: "with-friend", "aria-pressed": String(pal[3]), disabled: !pal[2] || t.how !== "live",
          title: !pal[2] ? `${pal[0]} needs the newest ClaudeSync for this` : t.how !== "live" ? "Only when they all work at the same time" : `${pal[0]} is asked first, and picks who joins`,
          onclick: () => { t.friend = !t.friend; changed(); } }, h("span", {}, `${pal[0]}'s Claudes`))),
        !team.run && select("How they work", HOW, t.how, (v) => { t.how = v; changed(); }),
        !team.run && t.how === "live" && select("How big the task is", [[5, "Small task"], [15, "Normal task"], [40, "Big task"]], t.size, (v) => { t.size = +v; changed(); }),
        !team.run && t.how !== "live" && select("Rounds", [1, 2, 3, 4, 5].map((n) => [n, plural(n, "round")]), t.rounds, (v) => { t.rounds = +v; changed(); }),
        team.run ? h("button", { class: "danger", onclick: stopTeam }, "Stop the team") : h("button", { class: "primary", id: "start-team", title: "Ctrl+Enter", onclick: startTeam }, "Start")));
  });
  drawGoal();
}
function drawGoal() {
  const go = $("start-team");
  const both = withFriend(), few = S.team.ids.length < (both ? 1 : 2);
  if (go) { go.disabled = few || !S.team.goal.trim(); go.textContent = few ? (both ? "Pick one of yours" : "Pick two or more") : !S.team.goal.trim() ? "Write a task" : both ? `Invite ${friendName()}` : "Start the team"; }
}
function targets() {
  return here().filter((p) => S.picked.includes(p.id) && (S.mode === "broadcast" ? S.broadcast.text : p.draft).trim());
}
function drawGo() {
  const go = $("go");
  if (!go) return;
  const n = targets().length;
  go.disabled = !n;
  go.textContent = n ? `${targets().every(isCode) ? "Send to" : "Put in"} ${plural(n, "chat")}` : here().some((p) => S.picked.includes(p.id)) ? "Write a prompt" : "Select chats";
}
function prepareAll() {
  const list = targets();
  const from = S.broadcast.text;
  let first = true;
  // Chats on claude.ai come first, because the keyboard has to go to one of them.
  list.sort((x, y) => !!x.kind - !!y.kind).forEach((p) => {
    if (prepare(p, S.mode === "broadcast" ? from : p.draft, { focus: first, fresh: S.mode === "broadcast" && S.broadcast.fresh })) {
      if (first) active = p.id;
      first = false;
    }
  });
  render();
}
/** Brings text boxes up to date after their text changed from somewhere else. */
function refill(force) {
  const set = (el, v) => { if (el && el.value !== v && (force || document.activeElement !== el || !v)) el.value = v; };
  set($("all"), S.broadcast.text);
  S.panels.forEach((p) => {
    set(document.querySelector(`[data-draft="${p.id}"]`), p.draft);
    set(live.get(p.id)?.els?.draft, p.draft);
    const e = live.get(p.id)?.els;
    if (e?.input) { set(e.input, p.draft); chat.grow(e); if (force) drawPanel(p, live.get(p.id)); }
  });
}

// ---------------------------------------------------------------- Shared prompts

let noteTimer, editTimer, unsent = null;
function sendNote() {
  clearTimeout(noteTimer);
  if (!unsent) return;
  const n = unsent;
  unsent = null;
  post("note", { note: { ...n, author: S.me.name, device: "", rev: 0 } });
}
function editNote(patch) {
  const n = { ...notes.get(openNote), ...patch, author: S.me.name };
  notes.set(n.id, n);
  unsent = n;
  clearTimeout(noteTimer);
  noteTimer = setTimeout(sendNote, 200);
  if (editing !== n.id) { editing = n.id; sharePresence(); }
  clearTimeout(editTimer);
  editTimer = setTimeout(() => { editing = null; sharePresence(); }, 4000);
  drawNoteList();
}
function addNote(text = "") {
  const n = { id: newId(), title: "", text, author: S.me.name, device: "", rev: 0, deleted: false };
  notes.set(n.id, n);
  openNote = n.id;
  post("note", { note: n });
  drawShared();
  render();
  document.querySelector("#shared input")?.focus();
}
const noteName = (n) => n.title.trim() || n.text.trim().split("\n")[0].slice(0, 60) || "Untitled prompt";
const openNotes = () => [...notes.values()].filter((n) => !n.deleted).sort((a, b) => noteName(a).localeCompare(noteName(b)));
function drawNoteList() {
  const list = document.querySelector("#shared .list");
  if (!list) return;
  const all = openNotes();
  draw(list, [all.map((n) => [n.id, noteName(n), n.author]), openNote, peer?.editing], () => all.length ? all.map((n) =>
    h("div", { class: `item ${n.id === openNote ? "on" : ""}` }, h("button", { class: "pick", onclick: () => { sendNote(); openNote = n.id; drawShared(); } },
      h("span", {}, noteName(n)), h("small", {}, peer?.editing === n.id ? `${peer.name} is typing…` : `Edited by ${n.author || "you"}`))))
    : h("p", { class: "empty" }, "Prompts here are visible to both of you and update while you type."));
}
function drawShared() {
  const el = $("shared");
  el.hidden = !S.shared;
  $("shared-toggle").classList.toggle("on", S.shared);
  if (!S.shared) return;
  const n = notes.get(openNote);
  const current = n && !n.deleted ? n : null;
  draw(el, [current?.id || null], () => [
    h("div", { class: "top" }, h("h2", {}, "Shared prompts"), iconButton("plus", "New shared prompt", () => addNote()), iconButton("close", "Close", () => { S.shared = false; changed(); })),
    h("div", { class: "list" }),
    current && h("div", { class: "edit" },
      h("input", { type: "text", placeholder: "Title", "aria-label": "Title", value: current.title, oninput: (ev) => editNote({ title: ev.target.value }) }),
      h("textarea", { placeholder: "Write a prompt together", "aria-label": "Shared prompt", value: current.text, oninput: (ev) => editNote({ text: ev.target.value }) }),
      h("div", { class: "typing" }),
      h("div", { class: "actions" },
        iconButton("trash", "Delete for both of you", () => { unsent = { ...notes.get(openNote), deleted: true }; notes.set(openNote, unsent); sendNote(); openNote = null; render(); }),
        h("button", { class: "primary", onclick: () => useText(panel(active), notes.get(openNote).text) }, "Use as draft"))),
  ]);
  drawNoteList();
  if (current) {
    // While the friend types, this copy follows along instead of competing.
    const locked = peer?.editing === current.id && editing !== current.id;
    const [title, text] = [el.querySelector("input"), el.querySelector("textarea")];
    title.readOnly = text.readOnly = locked;
    if (unsent?.id !== current.id) {
      if (title.value !== current.title) title.value = current.title;
      if (text.value !== current.text) { const at = text.selectionStart; text.value = current.text; text.setSelectionRange(at, at); }
    }
    el.querySelector(".typing").textContent = locked ? `${peer.name} is typing…` : "";
  }
}

// ---------------------------------------------------------------- Layout

/** A menu that reaches over a claude.ai page would lie behind it, so the page makes room. */
const menuOver = () => {
  const m = menu.box();
  return !!m && S.panels.some((p) => {
    const r = live.get(p.id)?.els?.hole?.getBoundingClientRect();
    return r && r.width && m.left < r.right && m.right > r.left && m.top < r.bottom && m.bottom > r.top;
  });
};
const covered = () => !!modal || dragging || tour.on() || menuOver();
let framed = false, sentLayout = "";
/** Chats are native views on top of this page: keep them exactly over their holes. */
function layout(force) {
  if (force) sentLayout = "";
  if (framed) return;
  framed = true;
  requestAnimationFrame(() => {
    framed = false;
    // Before the program has said what is open.
    if (!win()) return;
    const grid = $("grid"), W = grid.clientWidth, H = grid.clientHeight;
    const ids = boardOnly() ? [] : big ? [big] : here().map((p) => p.id);
    const rows = rowsFor(ids.length, win().cols, W), key = rows.join("-");
    const sizes = sizesFor(rows, win().sizes[key]);
    const { panels, splits } = place(ids, rows, sizes, W, H);
    for (const p of S.panels) {
      const el = live.get(p.id)?.els?.root, r = panels[p.id];
      if (!el) continue;
      el.hidden = !r;
      if (r) Object.assign(el.style, { left: `${r.x}px`, top: `${r.y}px`, width: `${r.w}px`, height: `${r.h}px` });
    }
    if (!dragging) {
      grid.querySelectorAll(".split").forEach((s) => s.remove());
      splits.forEach((s) => {
        const el = h("div", { class: `split ${s.dir === "col" ? "col" : "across"}`, title: "Drag to resize, double-click to even out" });
        Object.assign(el.style, { left: `${s.x}px`, top: `${s.y}px`, width: `${s.w}px`, height: `${s.h}px` });
        el.addEventListener("pointerdown", (ev) => resize(ev, el, s, sizes, key, W, H));
        el.addEventListener("dblclick", () => { delete win().sizes[key]; changed(); });
        grid.append(el);
      });
    }
    const holes = ids.map((id) => {
      const el = live.get(id)?.els?.hole;
      if (!el || live.get(id).status === "crashed") return null; // Chats on this computer are part of this page.
      const r = el.getBoundingClientRect();
      return { id, x: r.x, y: r.y, w: r.width, h: r.height };
    }).filter(Boolean);
    const message = { panels: holes, covered: covered() };
    const now = JSON.stringify(message);
    if (now !== sentLayout) { sentLayout = now; post("layout", message); }
  });
}
menu.watch(() => { if (S.panels.some((p) => !p.kind)) render(); });
new ResizeObserver(() => layout()).observe($("grid"));
addEventListener("resize", () => { if (ready) drawTaskBoard(); layout(); });

/** Follows the pointer until it is released, with the chats out of the way so they cannot swallow it. */
function follow(el, ev, move, end) {
  dragging = true;
  el.setPointerCapture(ev.pointerId);
  drawPanels();
  layout();
  const stop = () => {
    el.removeEventListener("pointermove", move);
    dragging = false;
    end?.();
    changed();
  };
  el.addEventListener("pointermove", move);
  el.addEventListener("lostpointercapture", stop, { once: true });
}
function resize(ev, el, split, sizes, key, W, H) {
  if (ev.button) return;
  el.classList.add("on");
  const from = split.dir === "col" ? ev.clientX : ev.clientY;
  follow(el, ev, (m) => {
    const delta = (split.dir === "col" ? m.clientX : m.clientY) - from;
    win().sizes[key] = drag(sizes, split, delta, W, H);
    el.style.transform = split.dir === "col" ? `translateX(${delta}px)` : `translateY(${delta}px)`;
    layout();
  });
}
function grabbable(grip, p) {
  grip.addEventListener("pointerdown", (ev) => {
    if (ev.button || (S.wins.length < 2 && (here().length < 2 || big))) return;
    let started = false, target = null, to = null;
    const move = (m) => {
      if (!started) {
        if (Math.hypot(m.clientX - ev.clientX, m.clientY - ev.clientY) < 6) return;
        started = true;
        live.get(p.id).els.root.classList.add("lifted");
        follow(grip, ev, over, drop);
      }
    };
    const over = (m) => {
      const tab = document.elementFromPoint(m.clientX, m.clientY)?.closest(".win");
      to = tab && tab.dataset.win !== p.win ? tab.dataset.win : null;
      document.querySelectorAll(".win").forEach((el) => el.classList.toggle("target", !!to && el === tab));
      const hit = !big && here().find((o) => {
        const r = live.get(o.id).els.root.getBoundingClientRect();
        return m.clientX >= r.left && m.clientX <= r.right && m.clientY >= r.top && m.clientY <= r.bottom;
      });
      target = hit && hit !== p ? hit : null;
      S.panels.forEach((o) => live.get(o.id).els.root.classList.toggle("target", o === target));
    };
    const drop = () => {
      S.panels.forEach((o) => live.get(o.id).els.root.classList.remove("target", "lifted"));
      document.querySelectorAll(".win.target").forEach((el) => el.classList.remove("target"));
      if (to) return moveTo(p, to);
      if (target) {
        const [i, j] = [S.panels.indexOf(p), S.panels.indexOf(target)];
        [S.panels[i], S.panels[j]] = [S.panels[j], S.panels[i]];
      }
    };
    grip.addEventListener("pointermove", move);
    addEventListener("pointerup", () => grip.removeEventListener("pointermove", move), { once: true });
  });
}

// ---------------------------------------------------------------- Dialogs

function openModal(m) { modal = m; render(); drawModal(); }
function closeModal() {
  if (modal?.kind === "welcome" && !S.me.name) return;
  modal = null;
  drawModal();
  render();
}
const field = (label, input) => h("label", { class: "field" }, h("span", {}, label), input);
function colorPicker(value, pick) {
  const box = h("div", { class: "colors", role: "group", "aria-label": "Colour" });
  const paint = (now) => box.replaceChildren(...COLORS.map((c, i) => h("button", { type: "button", color: c, "aria-label": `Colour ${i + 1}`, "aria-pressed": String(c === now), onclick: () => { pick(c); paint(c); } })));
  paint(value);
  return box;
}
const cancel = (label = "Cancel") => h("button", { type: "button", class: "soft", onclick: closeModal }, label);

const dialogs = {
  welcome() {
    const name = h("input", { type: "text", maxlength: 40, placeholder: "Your name", required: true });
    let color = S.me.color;
    return [h("h3", {}, "Welcome to ClaudeSync"),
      h("p", {}, "Several Claude chats side by side, for you and a friend. Your sign-ins never leave this computer: each of you signs in to your own accounts."),
      field("What should your friend see you as?", name), colorPicker(color, (c) => { color = c; }),
      h("div", { class: "foot" }, h("button", { class: "primary" }, "Start")),
      () => { if (!name.value.trim()) return; S.me = { name: name.value.trim(), color }; closeModal(); changed(); if (!S.toured) tour.start(); }];
  },
  me() {
    const name = h("input", { type: "text", maxlength: 40, value: S.me.name });
    let color = S.me.color;
    const stay = h("input", { type: "checkbox", checked: background }), fresh = h("input", { type: "checkbox", checked: upd.on });
    setTimeout(drawUpdateLine);
    return [h("h3", {}, "Your profile"), field("Name", name), colorPicker(color, (c) => { color = c; }),
      h("label", { class: "check" }, stay, h("span", {}, "Keep running when I close the window")),
      h("p", {}, "Your Claudes go on working. The icon next to the clock opens ClaudeSync again, and quits it with a right-click."),
      upd.installed && h("label", { class: "check" }, fresh, h("span", {}, "Keep ClaudeSync up to date")),
      h("p", { id: "update-line" }),
      h("p", {}, `ClaudeSync ${version}. Unofficial: not made by or affiliated with Anthropic. Claude is a trademark of Anthropic.`),
      h("button", { type: "button", class: "link", onclick: () => openModal({ kind: "licenses" }) }, "Fonts and open-source licences"),
      h("div", { class: "foot" }, cancel(), h("button", { class: "primary" }, "Save")),
      () => { if (!name.value.trim()) return; S.me = { name: name.value.trim(), color }; if (stay.checked !== background) post("background", { keep: (background = stay.checked) }); if (upd.installed && fresh.checked !== upd.on) post("updates", { on: fresh.checked }); closeModal(); changed(); }];
  },
  restart() {
    return [h("h3", {}, "Restart for the update?"), h("p", {}, `${modal.busy > 1 ? `${modal.busy} chats are` : modal.busy ? "A chat is" : "Your team is"} still at work and would be stopped. Your chats are saved, and the update also opens by itself with the next start.`),
      h("div", { class: "foot" }, cancel(), h("button", { class: "primary" }, "Restart now")), () => { closeModal(); post("update_now"); }];
  },
  window() {
    const w = S.wins.find((x) => x.id === modal.id), name = h("input", { type: "text", maxlength: 40, value: w.name });
    return [h("h3", {}, "Rename window"), field("Name", name), h("div", { class: "foot" }, cancel(), h("button", { class: "primary" }, "Save")),
      () => { if (!name.value.trim()) return; w.name = name.value.trim(); closeModal(); changed(); }];
  },
  closeWindow() {
    const w = S.wins.find((x) => x.id === modal.id), mine = S.panels.filter((p) => p.win === w.id), busy = mine.filter((p) => moodOf(p) === "generating").length;
    const to = S.wins.find((x) => x.id === windows.beside(S.wins, w.id));
    return [h("h3", {}, `Close “${w.name}”?`),
      h("p", {}, `${mine.length > 1 ? `Its ${mine.length} chats are` : "Its chat is"} closed too, but not deleted: what was written stays in your past chats.${busy ? ` ${busy > 1 ? `${busy} of them are` : "One of them is"} still at work and would be stopped.` : ""}`),
      h("div", { class: "foot" }, cancel(), h("button", { type: "button", class: "soft", onclick: () => { closeModal(); closeWindow(w.id, to.id); } }, `Move to “${to.name}”`), h("button", { class: "danger" }, "Close window")),
      () => { closeModal(); closeWindow(w.id); }];
  },
  licenses() {
    const text = h("pre", { tabindex: 0 }, "Loading…");
    fetch("/licenses.txt").then((r) => r.text()).then((t) => { text.textContent = t; });
    return [h("h3", {}, "Licences"), text, h("div", { class: "foot" }, cancel("Close"))];
  },
  new() {
    let acct = modal.account || panel(active)?.acct || S.accounts[0]?.id;
    if (!acct) return dialogs.account();
    const plan = chat.planOf(account(acct));
    const pick = S.accounts.length > 1 && field("Account", select("Account", S.accounts.map((a) => [a.id, a.label]), acct, (v) => { modal.account = v; drawModal(); }));
    const open = (go) => () => { modal = null; drawModal(); go(); };
    return [h("h3", {}, "New chat"), pick,
      h("button", { type: "button", class: "option", onclick: open(() => openCode(acct)) }, critter(account(acct).color, "ready", 40),
        h("span", {}, h("b", {}, "Claude on this computer"), h("span", {}, "A simple chat or the terminal, whichever you like. Works with your files and programs, and asks you first."), h("small", {}, plan ? `Signed in${plan.email ? ` as ${plan.email}` : ""}` : "Needs Pro, Max, Team or Enterprise"))),
      h("button", { type: "button", class: "option", onclick: open(() => openPanel(acct)) }, critter(account(acct).color, "away", 40),
        h("span", {}, h("b", {}, "claude.ai"), h("span", {}, "The normal Claude page with everything in your account."), h("small", {}, "Works with every plan, also Free"))),
      h("div", { class: "foot" }, h("button", { type: "button", class: "link", onclick: () => openModal({ kind: "import", account: acct }) }, "Bring in chats I already have"), h("span", { class: "grow" }), cancel()), () => {}];
  },
  /** Every past chat, to look through and to open in ClaudeSync's own chat. */
  past() {
    const from = panel(modal.from), box = h("div", { class: "pastlist", tabindex: -1 }), kinds = h("div", { class: "seg", role: "group", "aria-label": "Which chats" });
    const search = h("input", { type: "text", placeholder: "Search your chats", "aria-label": "Search your chats", value: modal.find || "", oninput: () => { modal.find = search.value; modal.many = 0; list(); } });
    const all = allChats().filter((c) => !modal.account || c.acct === modal.account);
    const list = () => {
      seg(kinds, [["", "All"], ["code", "This computer"], ["claude", "claude.ai"]], modal.show || "", (v) => { modal.show = v; list(); });
      const words = (modal.find || "").toLowerCase().split(/\s+/).filter(Boolean);
      const some = all.filter((c) => (!modal.show || (modal.show === "code") === (c.kind === "code")) && words.every((w) => `${c.title} ${c.folder || ""}`.toLowerCase().includes(w)));
      const many = modal.many || 80;
      let day = "";
      box.replaceChildren(...some.slice(0, many).flatMap((c) => {
        const a = account(c.acct), group = groupOf(c.at), head = group !== day && h("h4", {}, day = group);
        const where = c.kind === "code" ? c.folder?.split(/[\\/]/).filter(Boolean).pop() || "On this computer" : c.kind === "web" ? "On claude.ai" : "From claude.ai";
        return [head, h("button", { type: "button", class: "pastrow", color: a.color, title: c.title, onclick: () => { modal = null; drawModal(); openChat(c, from); } },
          icon(KINDS[c.kind][0]), h("span", {}, h("b", {}, c.title), h("small", {}, `${S.accounts.length > 1 ? `${a.label} · ` : ""}${where}`)), h("time", {}, ago(c.at)))].filter(Boolean);
      }), ...(some.length > many ? [h("button", { type: "button", class: "text", onclick: () => { modal.many = many + 200; list(); } }, `Show more (${some.length - many})`)] : []),
      ...(some.length ? [] : [h("p", { class: "empty" }, words.length ? "No chat with that name." : modal.show === "claude" ? "Nothing from claude.ai yet. Bring your chats in below." : "Nothing here yet.")]));
    };
    list();
    return [h("div", { class: "wide-head" }, h("h3", {}, "Your past chats"), S.accounts.length > 1 && select("Account", [["", "All accounts"], ...S.accounts.map((a) => [a.id, a.label])], modal.account || "", (v) => { modal.account = v; drawModal(); })),
      h("div", { class: "wide-head" }, search, kinds), box,
      h("div", { class: "foot" }, h("button", { type: "button", class: "link", onclick: () => openModal({ kind: "import", account: modal.account || from?.acct }) }, "Bring in chats from claude.ai"), h("span", { class: "grow" }), cancel("Close")), () => {}];
  },
  bypass() {
    const p = panel(modal.id), a = p && account(p.acct), set = (mode, sure) => () => { closeModal(); if (panel(p.id)) chat.setMode(p, mode, sure); };
    if (!p) return [h("p", {}, "That chat was closed."), h("div", { class: "foot" }, cancel("Close"))];
    return [h("h3", {}, "Turn off all checks?"),
      h("p", {}, `In Bypass, ${a.label}'s Claude changes any file and runs any command without asking, and nothing looks over its shoulder. A mistake, or a trick hidden in a file or on a web page, can delete or give away your data.`),
      h("p", {}, "Auto works by itself too, but with a safety check. For almost everything that is the better choice."),
      h("p", {}, "Bypass is only for this chat, and ends when you close ClaudeSync."),
      h("div", { class: "foot" }, cancel(), h("button", { type: "button", class: "danger", onclick: set("bypassPermissions", true) }, "Use Bypass"), h("button", { class: "primary" }, "Use Auto")), set("auto")];
  },
  import() {
    const acct = modal.account || (found.length && ownerOf(found[0])) || panel(active)?.acct || S.accounts[0]?.id;
    return [h("h3", {}, "Bring in your chats"),
      S.accounts.length > 1 && field("Account", select("Account", S.accounts.map((a) => [a.id, a.label]), acct, (v) => { modal.account = v; drawModal(); })),
      found.length > 0 && h("div", { class: "found" }, h("b", {}, "Already in your downloads"), ...found.map((x) => h("span", {}, `${x.path.split(/[\\/]/).pop()}, ${ago(x.at)}`)),
        h("div", {}, h("button", { type: "button", class: "primary", onclick: () => addFound(acct) }, `Add to ${account(acct)?.label || "ClaudeSync"}`))),
      h("p", {}, "Claude sends you a copy of all your chats when you ask for it. ClaudeSync reads it on this computer and shows the chats in its own chat view, ready to read and to go on with."),
      h("ol", { class: "steps" },
        h("li", {}, "Open Claude's privacy settings and click “Export data”. ", h("button", { type: "button", class: "link", onclick: () => { modal = null; drawModal(); openPanel(acct, "https://claude.ai/settings/data-privacy-controls"); } }, "Open settings")),
        h("li", {}, "Claude mails you a link. Download the ZIP file; the link works for 24 hours."),
        h("li", {}, "Come back here. ClaudeSync finds the file in your downloads by itself.")),
      modal.error && h("p", { class: "err" }, modal.error),
      h("p", {}, "Chats with Claude on this computer are listed by themselves."),
      h("div", { class: "foot" }, cancel("Close"), h("button", { class: found.length ? "soft" : "primary" }, "Choose the file myself")),
      () => { modal.error = ""; post("import", { account: acct }); }];
  },
  pass() {
    const from = panel(modal.from), text = modal.text;
    if (!from) return [h("p", {}, "That chat was closed."), h("div", { class: "foot" }, cancel("Close"))];
    const word = h("input", { type: "text", placeholder: "What should they do with it? (optional)", "aria-label": "Your note" });
    const full = () => `${word.value.trim() ? `${word.value.trim()}\n\n` : ""}From ${nameOf(from)}'s Claude:\n\n${text}`;
    const mine = S.panels.filter((p) => p !== from && p.kind !== "read");
    const rowFor = (a, name, sub, go) => h("button", { type: "button", class: "option slim", onclick: () => { const t = full(); modal = null; drawModal(); go(t); } }, critter(a.color, "ready", 30), h("span", {}, h("b", {}, name), h("small", {}, sub)));
    return [h("h3", {}, "Send this answer to…"), word,
      ...mine.map((p) => rowFor(account(p.acct), `${nameOf(p)}: ${titleOf(p)}`, isCode(p) ? "Sent right away" : "Put into the message box; you press Enter", (t) => { if (prepare(p, t, { focus: true })) scene.hand(from.id, p.id); show(p.id); })),
      ...(connected() ? peer?.accounts || [] : []).map((a) => rowFor(a, `${friendName()}'s ${a.label}`, `Lands under Drafts; ${friendName()} decides`, (t) => { sendDraft(a.id, t); scene.hand(from.id, `friend-${a.id}`); })),
      !mine.length && !connected() && h("p", {}, "Open a second chat, or connect with your friend, to pass answers on."),
      h("div", { class: "foot" }, cancel()), () => {}];
  },
  account() {
    const a = account(modal.id);
    const used = new Set(S.accounts.map((x) => x.color));
    let color = a?.color || COLORS.find((c) => !used.has(c)) || COLORS[S.accounts.length % COLORS.length];
    const label = h("input", { type: "text", maxlength: 40, placeholder: "Work, Personal, …", value: a?.label || "" });
    const hidden = h("input", { type: "checkbox", checked: !!a?.private });
    let sure = false;
    const remove = a && h("button", { type: "button", class: "danger", onclick: () => {
      if (!sure) { sure = true; remove.textContent = "Really remove it, with its chats on this PC?"; return; }
      S.panels.filter((p) => p.acct === a.id).forEach((p) => closePanel(p.id));
      post("remove", { id: a.id });
      closeModal();
    } }, "Remove account");
    return [h("h3", {}, a ? "Edit account" : "Add account"),
      !a && h("p", {}, "Give it a name, then choose how you want to chat."),
      field("Name", label), colorPicker(color, (c) => { color = c; }),
      h("label", { class: "check" }, hidden, h("span", {}, "Hide this account and its activity from my friend")),
      a?.code && h("p", {}, chat.planOf(a) ? `Claude on this computer: signed in${chat.planOf(a).email ? ` as ${chat.planOf(a).email}` : ""}. ` : "Claude on this computer: not signed in. ",
        h("button", { type: "button", class: "link inline", onclick: () => { const old = a.code; S.panels.filter((p) => p.acct === a.id && isCode(p)).forEach((p) => post("stop", { id: p.id })); a.code = undefined; if (old.own) post("sign_out", { account: a.id, own: true }); closeModal(); changed(); } }, a.code.own ? "Sign out" : "Use another sign-in")),
      h("div", { class: "foot" }, remove, h("span", { class: "grow" }), cancel(), h("button", { class: "primary" }, a ? "Save" : "Add")),
      () => {
        const name = label.value.trim() || `Account ${S.accounts.length + 1}`;
        if (a) Object.assign(a, { label: name, color, private: hidden.checked });
        else {
          const id = newId();
          S.accounts.push({ id, label: name, color, private: hidden.checked, drafts: [], history: [], inbox: [] });
          save();
          return openModal({ kind: "new", account: id });
        }
        closeModal();
        changed();
      }];
  },
  phone() {
    const box = h("div", { class: "qr", role: "img", "aria-label": "Code for your iPhone's camera" });
    // The path only holds the squares that the program has counted.
    if (modal.qr) box.innerHTML = `<svg viewBox="-3 -3 ${+modal.qr.size + 6} ${+modal.qr.size + 6}" shape-rendering="crispEdges"><path d="${modal.qr.path.replace(/[^Mhvz\d -]/g, "")}"/></svg>`;
    const add = modal.add ?? !phones.length;
    if (add && !modal.code && !modal.asked) { modal.asked = true; post("phone_pair"); }
    if (modal.fresh) return [h("h3", {}, `${modal.fresh} is connected`), h("div", { class: "center" }, critter(COLORS[0], "ready", 84)),
      h("p", {}, "From now on it finds this computer by itself, from anywhere, as long as ClaudeSync is running here."), h("div", { class: "foot" }, h("button", { class: "primary" }, "Done")), closeModal];
    return [h("h3", {}, "ClaudeSync on your iPhone"),
      phones.length > 0 && h("div", { class: "phones" }, phones.map((x) => h("div", { class: "phone" }, icon("phone"), h("span", {}, h("b", {}, x.name), h("small", {}, x.on ? "Connected now" : `Added ${ago(x.since)}`)),
        h("button", { type: "button", class: modal.sure === x.id ? "danger" : "soft", onclick: () => { if (modal.sure === x.id) { modal.sure = null; post("phone_forget", { id: x.id }); } else { modal.sure = x.id; drawModal(); } } }, modal.sure === x.id ? "Really remove it" : "Remove")))),
      add ? [h("p", {}, "Put ClaudeSync.ipa on your iPhone first (the README says how). Then point its camera at this code."), box, h("p", {}, "Or type this code into the app:"), h("div", { class: "code" }, modal.code || "…")]
        : h("button", { type: "button", class: "soft", onclick: () => { modal.add = true; drawModal(); } }, "Add another phone"),
      h("p", {}, "A phone you add can see your chats and use Claude here, just like you at this computer. Your sign-ins stay on this computer. Lost your phone? Remove it here."),
      h("div", { class: "foot" }, cancel("Close"))];
  },
  /** A picture or video, large. */
  media() {
    const { shown } = modal;
    return [large(shown), h("div", { class: "foot" }, h("span", { class: "grow name" }, shown.name), shown.path && h("button", { type: "button", class: "soft", onclick: () => post("reveal", { path: shown.path }) }, "Show in folder"), cancel("Close"))];
  },
  /** The friend wants some of these Claudes in a team. Nothing happens before the person says yes here. */
  join() {
    const { asked } = pair, name = friendName();
    if (!asked) return [h("p", {}, "The invitation is not open any more."), h("div", { class: "foot" }, cancel("Close"))];
    const all = S.panels.filter((p) => isCode(p) && !account(p.acct).private && chat.usable(p));
    const why = (p) => (chat.busy(p) ? "At work right now" : p.mode === BYPASS ? "Not in Bypass: choose another mode for it first" : "");
    // An empty chat has nothing in it that the friend's Claudes could hear about.
    modal.ids ??= [all.filter((p) => !why(p)).find((p) => !p.begun)?.id].filter(Boolean);
    const picked = () => all.filter((p) => modal.ids.includes(p.id) && !why(p));
    const go = h("button", { class: "primary" }), ready = () => { go.disabled = !picked().length; go.textContent = go.disabled ? "Pick a chat" : "Join the team"; };
    ready();
    return [h("h3", {}, `${name} invites your Claudes to a team`),
      h("p", { class: "asked" }, asked.goal),
      h("p", {}, `With ${asked.names.join(", ") || "Claude"} on ${name}'s computer. Up to ${plural(asked.turns, "turn")} for each of yours, from your own usage limits.`),
      all.length ? h("div", { class: "joiners" }, all.map((p) => h("label", { class: "check" }, h("input", { type: "checkbox", checked: modal.ids.includes(p.id) && !why(p), disabled: !!why(p), "data-join": p.id,
        onchange: (ev) => { modal.ids = ev.target.checked ? [...modal.ids, p.id] : modal.ids.filter((x) => x !== p.id); ready(); } }),
        h("span", {}, h("b", {}, `${nameOf(p)}: ${titleOf(p)}`), h("small", {}, why(p) || `${modeName(p.mode)} · ${p.folder}`)))))
        : h("p", { class: "err" }, "You have no chat with Claude on this computer yet. Close this, open one, and come back: the invitation stays next to your friend's name."),
      h("p", {}, `${name}'s Claudes, and ${name}, can write to the ones you pick, and they work on the task in their own folder. They keep the mode shown here, so one that asks first still asks you. ${name} sees what they do and write from now on, not your files or your other chats. A new chat is best. You can stop at any time.`),
      h("div", { class: "foot" }, h("button", { type: "button", class: "soft", onclick: () => { pair.refuse(); closeModal(); } }, "No, thanks"), h("span", { class: "grow" }), cancel("Later"), go),
      () => {
        const list = picked();
        if (!pair.asked || !list.length) return;
        if (atWork()) return notify("Your own team is still at work. Stop it first.", true);
        modal = null;
        pair.accept(list.map((p) => ({ id: p.id, name: nameOf(p), color: account(p.acct).color, acct: p.acct })), list.every((p) => p.folder === list[0].folder));
        S.shop ??= true;
        S.mode = "team";
        if (roomForBoard()) S.board = true;
        drawModal();
        changed();
      }];
  },
  room() {
    const error = modal.error;
    if (room) {
      const guest = room.role === "guest";
      const line = connected() ? `Connected to ${friendName()}${status.direct ? "" : " through a relay"}.`
        : status?.state === "replaced" ? "This code is being used on another computer, so this one stepped back."
        : status?.state === "error" ? status.message
        : status?.state === "waiting" && !status.online ? "No connection to the network yet. Check your internet connection."
        : guest ? "Waiting for your friend. ClaudeSync has to be open on their computer too." : "Send this code to your friend. They choose “Invite or join” and enter it.";
      const copy = h("button", { type: "button", class: "primary", onclick: async () => {
        try { await navigator.clipboard.writeText(room.code); } catch { getSelection().selectAllChildren(document.querySelector(".code")); document.execCommand("copy"); }
        copy.textContent = "Copied";
      } }, "Copy code");
      return [h("h3", {}, connected() ? "You're connected" : guest ? "Joining your friend" : "Invite your friend"),
        h("p", { class: status?.state === "error" ? "err" : "" }, line),
        !guest && h("div", { class: "code" }, room.code),
        h("p", {}, "Your friend sees your name, account names and activity, and the shared prompts. Never your sign-ins or chats. Your Claudes only work together if you both say yes to it. To connect, both computers learn each other's internet address."),
        h("div", { class: "foot" }, h("button", { type: "button", class: "danger", onclick: () => post("room_leave") }, guest ? "Leave" : "Cancel this code"), h("span", { class: "grow" }),
          status?.state === "replaced" && h("button", { type: "button", class: "soft", onclick: () => post("room_retry") }, "Use it here"),
          cancel("Close"), !guest && copy)];
    }
    const code = h("input", { type: "text", placeholder: "XXXXX-XXXXX-XXXXX-XXXXX", "aria-label": "Invite code", value: modal.code || "", spellcheck: "false", oninput: () => { modal.code = code.value; } });
    return [h("h3", {}, "Invite or join"), h("p", {}, "One of you creates a code, the other enters it. That's only needed once."),
      h("button", { type: "button", class: "primary", onclick: () => { modal.error = null; post("room_create"); } }, "Create an invite code"),
      h("hr"), field("Got a code from your friend?", code), error && h("p", { class: "err" }, error),
      h("div", { class: "foot" }, cancel(), h("button", { class: "soft" }, "Join")),
      () => { modal.error = null; post("room_join", { code: code.value }); }];
  },
  draft() {
    const mine = panel(active)?.draft || S.broadcast.text;
    const theirs = peer?.accounts || [];
    if (!theirs.some((a) => a.id === modal.account)) modal.account = theirs[0]?.id;
    const to = select("Account", theirs.map((a) => [a.id, a.label]), modal.account, (v) => { modal.account = v; });
    const text = h("textarea", { placeholder: "Prompt", value: modal.text || mine || "", oninput: () => { modal.text = text.value; } });
    return [h("h3", {}, `Send a draft to ${friendName()}`), h("p", {}, "It lands under Drafts for that account. They decide whether to send it to Claude."),
      field("Account", to), text, h("div", { class: "foot" }, cancel(), h("button", { class: "primary" }, "Send draft")),
      () => {
        if (!text.value.trim()) return;
        if (!connected()) return notify(`${friendName()} is offline right now. Try again when they are back.`, true);
        sendDraft(modal.account, text.value.trim());
        closeModal();
      }];
  },
};
let pairingFor = null;
function drawModal() {
  const el = $("modal");
  // The code only works while it is on the screen.
  if (pairingFor && pairingFor !== modal) post("phone_pair_stop");
  pairingFor = modal?.kind === "phone" ? modal : null;
  el.hidden = !modal;
  $("side").inert = document.querySelector("main").inert = !!modal;
  if (!modal) return el.replaceChildren();
  const parts = dialogs[modal.kind]().flat().filter(Boolean);
  const submit = typeof parts.at(-1) === "function" ? parts.pop() : null;
  const form = h("form", { class: `card ${{ past: "wide", media: "viewer" }[modal.kind] || ""}`, role: "dialog", "aria-modal": "true", onsubmit: (ev) => { ev.preventDefault(); submit?.(); } }, parts);
  el.replaceChildren(form);
  form.querySelector("input[type=text], textarea")?.focus();
}
// Files that are dragged into the window go to the chat they are dropped on.
addEventListener("dragover", (ev) => { if (ev.dataTransfer?.types.includes("Files")) { ev.preventDefault(); ev.dataTransfer.dropEffect = "copy"; } });
addEventListener("drop", (ev) => {
  if (!ev.dataTransfer?.types.includes("Files")) return;
  ev.preventDefault();
  const p = !modal && here().find((x) => isCode(x) && live.get(x.id)?.els?.root.contains(ev.target));
  if (p) chat.take(p, [...ev.dataTransfer.files]);
});
$("modal").addEventListener("pointerdown", (ev) => { if (ev.target === $("modal")) closeModal(); });
addEventListener("keydown", (ev) => { if (ev.key === "Escape" && modal) closeModal(); });

// ---------------------------------------------------------------- Start

$("add").append(icon("plus"));
$("add").onclick = () => openModal({ kind: "account" });
$("me").onclick = () => openModal({ kind: "me" });
$("toggle-side").append(icon("side"));
$("toggle-side").onclick = () => { S.side = !S.side; changed(); };
$("even").onclick = () => { win().sizes = {}; big = null; changed(); };
$("new").append(icon("plus"), "New chat");
$("new").onclick = () => openModal({ kind: "new" });
$("new-win").append(icon("windows"), "New window");
$("new-win").onclick = openWindow;
$("past").append(icon("clock"));
$("past").onclick = () => openModal({ kind: "past", from: panel(active)?.id });
$("bring").append(icon("down"));
$("bring").onclick = () => openModal({ kind: "import" });
$("find").oninput = () => { find = $("find").value; shownChats = 25; drawChats(); };
$("phone").append(icon("phone"));
$("phone").onclick = () => openModal({ kind: "phone" });
$("help").onclick = tour.topics;
$("shop-toggle").onclick = () => { S.shop = $("shop").hidden; changed(); };
shop.open($("shop"));
shop.onPick((id) => {
  const [pid, tool] = id.split("/");
  if (!panel(pid) || tour.on()) return;
  show(pid);
  if (isCode(panel(pid))) chat.openHelper(panel(pid), tool);
});
addEventListener("focus", refreshChats);
$("shared-toggle").onclick = () => { S.shared = !S.shared; if (S.shared) S.board = false; changed(); };
$("board-toggle").onclick = () => showBoard(!S.board);
setInterval(() => S.panels.forEach((p) => {
  const l = live.get(p.id);
  if (l?.status === "generating" && l.els) l.els.state.textContent = words(p);
}), 1000);
post("ready");

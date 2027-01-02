// ClaudeSync on the phone: shows what is on the person's own computer and passes on what they do. The computer does
// the work; nothing of it is kept here.
import { $, post, h, icon, iconButton, draw, seg, clock, ago, plural, elapsed, newer, COLORS } from "./dom.js";
import { critter } from "./critter.js";
import { markdown, copyButton, onLink } from "./markdown.js";
import { modeButton, modelButton, modeName } from "./modes.js";
import { clock as span, readFile } from "./video.js";
import { paper, tilt } from "./stickies.js";
import * as menu from "./menu.js";
import * as usage from "./usage.js";
import * as shop from "./workshop.js";

/** S and B are the computer's lists and board as it told them last. */
let S = null, B = null, computer = null, version = "", link = { state: "connecting", network: true }, skew = 0, lastSeen = 0;
/** The version whose message was put away on this phone. */
let later = "";
let tab = "chats", picked = "", past = null, find = "", which = "", shownPast = 80, pairing = null;
/** The open chat: { id, sub, blocks: id -> { m, el }, older, away }. */
let view = null;
/** What was typed but not sent yet, and the pictures with it, for each chat. */
const drafts = new Map(), fresh = new Set(), moods = new Map();
const online = () => link.state === "online";
const chatOf = (id) => S?.chats.find((c) => c.id === id);
const account = (id) => S?.accounts.find((a) => a.id === id);

// ---------------------------------------------------------------- To and from the computer

const open = new Map();
let count = 0;
const send = (msg) => post("send", { msg });
/** Asks the computer for something. Always answers with { ok, why, … }. */
function ask(t, more = {}) {
  if (!online()) return Promise.resolve({ ok: false, why: "Your computer is not connected right now." });
  const re = ++count;
  return new Promise((done) => {
    const late = setTimeout(() => { open.delete(re); done({ ok: false, why: "Your computer did not answer. Try again." }); }, 15000);
    open.set(re, (x) => { clearTimeout(late); open.delete(re); done(x); });
    send({ t, re, ...more });
  });
}
/** Asks, and says so if it did not work. */
async function please(t, more) {
  const x = await ask(t, more);
  if (!x.ok && x.why) notify(x.why, true);
  return x;
}

const news = {
  state({ now, s }) {
    skew = Date.now() - now;
    S = s;
    lastSeen = Date.now();
    for (const c of s.chats) {
      const was = moods.get(c.id), here = view?.id === c.id;
      moods.set(c.id, c.mood);
      if (was && was !== c.mood && !here) {
        const label = account(c.acct)?.label || "Claude";
        if (c.mood === "waiting" && c.kind === "code") notify(`${label} needs your OK.`, false, ["Look", () => go(c.id)]);
        else if (was === "generating" && c.mood === "ready") fresh.add(c.id);
      }
    }
    if (view && !view.fresh && !chatOf(view.id)) { back(); notify("That chat was closed on your computer."); }
    if (chatOf(view?.id)) view.fresh = false;
    render();
  },
  board({ b }) { B = b; render(); },
  page: onPage,
  re({ re, ...x }) { open.get(re)?.(x); },
  notice({ text, bad }) { notify(text, bad); },
  scene({ what, args }) { shop[what]?.(...args); },
};
const on = {
  init(e) {
    ({ version } = e);
    computer = e.computer;
    tab = ["chats", "board", "past"].includes(e.prefs?.tab) ? e.prefs.tab : "chats";
    later = e.prefs?.later || "";
    render();
  },
  link({ link: now }) {
    const was = online();
    link = now;
    if (!was && online()) { past = null; if (view) look(); if (tab === "past") loadPast(); }
    if (was && !online()) for (const done of [...open.values()]) done({ ok: false, why: "The connection to your computer was lost." });
    render();
  },
  msg({ msg }) { news[msg?.t]?.(msg); },
  /** The camera has read a code. Nothing is connected without a tap. */
  code({ code }) { back(); closeSheet(); pairing = { code }; render(); },
  paired(e) { computer = e.computer; pairing = null; S = B = past = null; link = { state: "connecting", network: true }; render(); notify(`Connected to ${computer}.`); },
  pair_failed({ why }) { pairing = { ...pairing, busy: false, why }; render(); },
  forgotten() { computer = S = B = past = null; pairing = null; back(); render(); },
  problem({ message }) { notify(message, true); },
  native() { native = true; told = ""; document.body.classList.add("native"); tellBar(); },
  tab({ tab: n }) { if (TABS[n]) pickTab(TABS[n][0]); },
};
window.receive = (e) => on[e.ev]?.(e);

// ---------------------------------------------------------------- Connecting for the first time

function drawPair() {
  const x = pairing || {}, code = () => $("pair").querySelector("input")?.value || "";
  draw($("pair"), [x.code, x.busy, x.why, computer], () => {
    const input = h("input", { type: "text", placeholder: "Code from your computer", "aria-label": "Code from your computer", value: x.typed ?? x.code ?? "", autocapitalize: "characters", autocorrect: "off", autocomplete: "off", spellcheck: "false", maxlength: 40, oninput: () => { pairing = { ...pairing, typed: input.value }; } });
    return [critter(COLORS[0], x.busy ? "generating" : x.why ? "waiting" : "ready", 104), h("h1", {}, x.code && !x.busy ? "Connect to this computer?" : "Your Claudes, on your phone"),
      x.code ? h("p", {}, computer ? `This phone is connected to ${computer}. With this code it changes to the other computer.` : "Only go on if this is the code on your own computer's screen.")
        : h("ol", {}, h("li", {}, h("span", {}, "Open ClaudeSync on your computer and click the little phone at the top right.")), h("li", {}, h("span", {}, "Point this phone's camera at the code there, or type the code in here."))),
      h("form", { onsubmit: (ev) => { ev.preventDefault(); if (!code().trim() || x.busy) return; document.activeElement?.blur(); pairing = { ...pairing, typed: code(), busy: true, why: "" }; post("pair", { code: code() }); render(); } },
        input, x.why && h("p", { class: "err" }, x.why), h("button", { class: "primary wide", disabled: !!x.busy }, x.busy ? "Looking for your computer…" : "Connect"),
        computer && !x.busy && h("button", { type: "button", class: "soft wide", onclick: () => { pairing = null; render(); } }, "Cancel")),
      h("small", {}, "The connection goes straight to your computer and is encrypted. Your Claude sign-ins stay there. Unofficial app, not made by Anthropic.")];
  });
}

// ---------------------------------------------------------------- Start page

const TABS = [["chats", "bubble", "Chats"], ["board", "board", "Task board"], ["past", "clock", "Past chats"]];
const MOODS = { generating: "Answering", waiting: "Needs your OK", limited: "Limit reached", signedout: "Sign in at your computer", ready: "Ready", closed: "No chat open", loading: "Loading", offline: "No connection", crashed: "Stopped" };
const shortFolder = (f) => f.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || f;

function render() {
  const first = !computer || !!pairing;
  $("pair").hidden = !first;
  $("home").hidden = first;
  if (first) { shop.show(false); tellBar(); return drawPair(); }
  drawHead();
  for (const [id] of TABS) $(`t-${id}`).hidden = id !== tab;
  const needs = (S?.chats || []).filter((c) => c.kind === "code" && c.mood === "waiting");
  drawBar(needs.length);
  if (tab === "chats") drawChats(needs); else if (tab === "board") drawBoard(); else drawPast();
  const playing = tab === "chats" && !view && !!S?.cast.length;
  $("shop").hidden = !S?.cast.length;
  shop.show(playing);
  if (S) shop.cast(S.cast);
  if (view) drawChat();
  tellBar();
}
const keep = () => post("prefs", { prefs: { tab, later } });
function pickTab(id) {
  if (id !== tab) { tab = id; keep(); }
  if (id === "past") loadPast();
  render();
}
const bar = $("nav"), lens = $("lens"), at = () => TABS.findIndex(([id]) => id === tab);
function drawBar(needs) {
  draw(bar.lastChild, [tab, needs], () => TABS.map(([id, i, label]) => h("button", { type: "button", role: "tab", "aria-selected": String(id === tab), onclick: () => pickTab(id) },
    icon(i), label, id === "chats" && needs > 0 && h("i", {}, String(needs)))));
  if (lens._at !== at() && !bar.classList.contains("held")) {
    lens.classList.remove("go");
    if (lens._at !== undefined) { lens.offsetWidth; lens.classList.add("go"); }
    lens._at = at();
    lens.style.setProperty("--at", at());
  }
}
/** The drop follows the finger, and the page changes where it is let go. */
let hold = null;
bar.addEventListener("pointerdown", (ev) => { hold = { x: ev.clientX, id: ev.pointerId }; bar.classList.add("held"); });
bar.addEventListener("pointermove", (ev) => {
  if (hold?.id !== ev.pointerId || (!hold.on && Math.abs(ev.clientX - hold.x) < 8)) return;
  if (!hold.on) { hold.on = true; bar.setPointerCapture(ev.pointerId); }
  const r = bar.getBoundingClientRect();
  hold.at = Math.max(0, Math.min(TABS.length - 1, ((ev.clientX - r.left) / r.width) * TABS.length - 0.5));
  lens.style.setProperty("--at", hold.at);
});
for (const end of ["pointerup", "pointercancel"]) addEventListener(end, (ev) => {
  if (hold?.id !== ev.pointerId) return;
  const to = hold.on && end === "pointerup" ? TABS[Math.round(hold.at)][0] : null;
  hold = null;
  bar.classList.remove("held");
  lens.style.setProperty("--at", at());
  if (to) pickTab(to);
});
/** With the system's own bar in place of ours: tells it what to show. It lies over the page, so it goes when something covers the page. */
let native = false, told = "";
function tellBar() {
  if (!native) return;
  const now = { shown: !$("home").hidden && !view && !sheeted && !menu.box() && !document.body.classList.contains("typing"), tab: at(), badge: (S?.chats || []).filter((c) => c.kind === "code" && c.mood === "waiting").length };
  if (told !== (told = JSON.stringify(now))) post("bar", now);
}
/** An app that does not come from the App Store cannot update itself. It can only say that there is a new one. */
const fresher = () => (newer(S?.update?.version, version) ? S.update : null);
function drawUpdate() {
  const x = fresher();
  $("update").hidden = !x || later === x.version;
  draw($("update"), [x?.version], () => x && [h("span", {}, h("b", {}, `ClaudeSync ${x.version} is out`), `This phone has ${version}.`), h("i", {}, "Update")]);
}
$("update").onclick = () => aboutUpdate();
function aboutUpdate() {
  const x = fresher();
  if (x) sheet(() => [h("h3", {}, `Update to ${x.version}`),
    h("p", {}, "Apps from outside the App Store cannot update themselves. Download ClaudeSync.ipa and install it the way you installed this app, without deleting this one first. Your phone then stays connected."),
    h("button", { type: "button", class: "primary wide", onclick: () => { closeSheet(); post("open", { url: x.page }); } }, "Open the download page"),
    h("button", { type: "button", class: "soft wide", onclick: () => { later = x.version; keep(); closeSheet(); render(); } }, "Not this version")]);
}
function drawHead() {
  drawUpdate();
  $("head").firstChild.textContent = { chats: "ClaudeSync", board: "Task board", past: "Past chats" }[tab];
  const el = $("link");
  el.className = online() ? "on" : link.state === "refused" ? "off" : "";
  draw(el, [computer], () => h("span", {}, computer));
  el.setAttribute("aria-label", `${computer}: ${online() ? "connected" : "not connected"}`);
  $("home").classList.toggle("old", !online() && !!S);
  $("lost").hidden = online();
  $("lost").textContent = link.state === "refused" ? `${computer} does not know this phone any more. Connect it again with a new code.`
    : link.network === false ? "This phone has no internet connection right now." : lastSeen ? `Looking for ${computer}…` : `Looking for ${computer}… It has to be on, with ClaudeSync running.`;
}
$("link").onclick = () => sheet(() => [h("h3", {}, computer),
  h("p", {}, online() ? (link.direct ? "Connected directly." : "Connected through a relay, which cannot read anything.") : link.state === "refused" ? "This computer does not know this phone any more." : "Not connected. The computer has to be on, with ClaudeSync running. It may run in the background."),
  !online() && link.state !== "refused" && h("button", { type: "button", class: "primary wide", onclick: () => { closeSheet(); post("retry"); } }, "Try again now"),
  h("button", { type: "button", class: link.state === "refused" ? "primary wide" : "danger wide", onclick: () => { closeSheet(); post("forget"); } }, link.state === "refused" ? "Connect again" : "Disconnect this phone"),
  fresher() && h("button", { type: "button", class: "soft wide", onclick: aboutUpdate }, `Update to ${fresher().version}`),
  h("p", {}, `ClaudeSync ${version}. Unofficial: not made by or affiliated with Anthropic.`)]);

const blank = (mood, title, text, ...rest) => h("div", { class: "blank" }, critter(COLORS[0], mood, 84), h("h3", {}, title), text && h("p", {}, text), rest);

function sub(c) {
  if (c.kind === "code" && c.mood === "waiting") return "Needs your OK";
  if (c.mood === "generating") return c.step ? `${c.step}…` : c.words || "Answering…";
  if (c.term) return "Terminal style";
  return c.words === "Ready" && c.folder ? shortFolder(c.folder) : c.words;
}
function drawChats(needs) {
  if (!S) { draw($("accounts"), ["none", link.state], () => (link.state === "refused" ? "" : blank("generating", online() ? "One moment…" : "Looking for your computer", ""))); [$("needs"), $("crew"), $("friend")].forEach((el) => draw(el, 0, () => "")); return; }
  draw($("needs"), needs.map((c) => [c.id, c.name, c.title]), () => needs.map((c) => h("button", { type: "button", class: "needs", onclick: () => go(c.id) }, critter(account(c.acct)?.color, "waiting", 38), h("span", {}, h("b", {}, `${c.name} needs your OK`), h("small", {}, c.title)), h("em", {}, "Look"))));
  drawTeam();
  draw($("accounts"), [S.accounts.map((a) => [a.id, a.label, a.color, a.mood, a.ready, usage.current(a.usage).map((r) => r.used)]), S.chats.map((c) => [c.id, c.acct, c.title, c.mood, sub(c), fresh.has(c.id)])], () => S.accounts.length ? S.accounts.map((a) => {
    const list = S.chats.filter((c) => c.acct === a.id);
    return h("section", { class: "acc", color: a.color, "aria-label": a.label },
      h("header", {}, critter(a.color, a.mood, 40), h("div", {}, h("b", {}, a.label), h("small", {}, MOODS[a.mood] || "Ready")),
        (a.ready || a.usage) && h("button", { type: "button", class: "meter", "aria-label": usage.summary(a.usage), onclick: () => showUsage(a.id) }, usage.rings(a.usage, a.color, 30)),
        iconButton("plus", `New chat with ${a.label}`, () => newChat(a.id))),
      list.map((c) => h("button", { type: "button", class: `line ${c.mood}`, onclick: () => go(c.id) }, h("span", {}, h("b", {}, c.title), h("small", {}, sub(c))), fresh.has(c.id) && h("span", { class: "dot", role: "img", "aria-label": "New answer" }), icon("open")))
        .map((el) => { el.lastChild.classList.add("turn"); return el; }),
      !list.length && h("button", { type: "button", class: "line none", onclick: () => newChat(a.id) }, "Start a chat"));
  }) : blank("ready", "No account yet", "Add your first account in ClaudeSync on your computer."));
  const f = S.friend;
  draw($("friend"), f, () => f && [h("div", { class: "group" }, h("h2", {}, "Friend")), h("section", { class: "acc", color: f.color || "#8f8c83" },
    h("header", {}, h("span", { class: "face" }, (f.name[0] || "?").toUpperCase()), h("div", {}, h("b", {}, f.name), h("small", {}, f.on ? (f.away ? "Away" : "Online") : "Offline"))),
    f.accounts.map((a) => h("div", { class: "line" }, critter(a.color, a.mood, 30), h("span", {}, h("b", {}, a.label), h("small", {}, MOODS[a.mood] || "Ready")))))]);
}
function drawTeam() {
  const t = S.team;
  draw($("crew"), t && [t.goal, t.turns], () => {
    if (!t) return "";
    const input = h("input", { type: "text", placeholder: "Tell the whole team", "aria-label": "Tell the whole team" });
    return h("section", { class: "team", "aria-label": "Team" }, h("p"), t.goal && h("b", {}, t.goal),
      !t.turns && h("form", { onsubmit: async (ev) => { ev.preventDefault(); const text = input.value; if (text.trim() && (await please("team", { text })).ok) { input.value = ""; notify("Sent to everyone in the team."); } } }, input, h("button", { class: "primary" }, "Send")),
      h("button", { type: "button", class: "danger wide", onclick: () => sheet(() => [h("h3", {}, "Stop the team?"), h("p", {}, "Everyone in it stops at once. What they made so far stays."), h("button", { type: "button", class: "danger wide", onclick: () => { closeSheet(); please("team", { stop: true }); } }, "Stop the team"), closer("Go on")]) }, "Stop the team"));
  });
  const words = $("crew").querySelector("p");
  if (words) words.textContent = t.words;
}
function showUsage(id) {
  const build = () => { const a = account(id); return a ? [usage.card(a.usage, { label: a.label, color: a.color, plan: a.plan }, a.ready || a.usage ? "" : "web"), closer("Close")] : [closer("Close")]; };
  sheet(build, () => account(id)?.usage);
  ask("usage", { acct: id });
}
function newChat(id) {
  let acct = id, folder = S.folders[0] || "", all = false;
  sheet(() => {
    const a = account(acct), list = all ? S.folders : S.folders.slice(0, 5);
    return [h("h3", {}, "New chat"),
      S.accounts.length > 1 && seg2(S.accounts.map((x) => [x.id, x.label]), acct, (v) => { acct = v; drawSheet(); }),
      a?.ready ? [h("h4", {}, "Claude works in this folder on your computer"),
        h("div", { class: "lines", role: "radiogroup" }, list.map((f) => h("button", { type: "button", class: "line", role: "radio", "aria-checked": String(f === folder), onclick: () => { folder = f; drawSheet(); } }, icon("folder"), h("span", {}, h("b", {}, shortFolder(f)), h("small", {}, f))))),
        S.folders.length > list.length && h("button", { type: "button", class: "link", onclick: () => { all = true; drawSheet(); } }, "More folders"),
        h("button", { type: "button", class: "primary wide", onclick: async () => { closeSheet(); const x = await please("start", { acct, folder }); if (x.chat) go(x.chat); } }, "Start")]
        : [h("p", {}, `Chats from the phone use “Claude on this computer”. Sign ${a?.label || "this account"} in for that at your computer first, in a new chat there. For claude.ai, use Claude's own app.`), closer("Close")]];
  });
}
const seg2 = (options, value, pick) => { const el = h("div", { class: "chips" }); el.append(...options.map(([v, label]) => h("button", { type: "button", class: "chip", color: account(v)?.color, "aria-pressed": String(v === value), onclick: () => pick(v) }, h("span", {}, label)))); return el; };

// ---------------------------------------------------------------- Task board

const COLS = [["plan", "Planned"], ["do", "Doing"], ["done", "Done"]];
const EMPTY = { plan: "Nothing planned. Write a note with the plus, and give it to a Claude when you like.", do: "Nobody is at work right now.", done: "Finished notes land here." };
function drawBoard() {
  const el = $("t-board");
  if (!B) return draw(el, "none", () => blank("generating", "One moment…", ""));
  const { notes, talk } = B;
  if (picked === "talk" && !talk.length) picked = "";
  // Until the person picks a column, the first one with something in it.
  const col = picked || ["do", "plan", "done"].find((c) => notes[c].length) || "plan";
  draw(el, "board", () => [h("div", { class: "bhead" }, h("div", { class: "seg", role: "group", "aria-label": "Column" }), iconButton("plus", "New note", () => writeNote())), h("div", { class: "bstate" }), h("div", { class: "scrolls pile" })]);
  const [head, state, pile] = el.children;
  seg(head.firstChild, [...COLS.map(([id, name]) => [id, `${name}${notes[id].length ? ` ${notes[id].length}` : ""}`]), ...(talk.length ? [["talk", "Talk"]] : [])], col, (v) => { picked = v; pile.scrollTop = 0; render(); });
  state.textContent = S?.team?.words || B.over || "";
  state.className = `bstate ${B.bad ? "bad" : ""}`;
  state.hidden = !state.textContent;
  pile.className = `scrolls ${col === "talk" ? "talks" : "pile"}`;
  if (col === "talk") return draw(pile, ["talk", talk], () => talk.map((t) => h("div", { class: "said" }, t.from ? critter(t.color, "ready", 26) : h("span", { class: "face", color: S?.me.color }, "Me"),
    h("div", {}, h("small", { color: t.color }, h("b", {}, t.from || "You"), ` to ${t.to || "everyone"}`, h("time", {}, clock(t.at + skew))), h("div", { class: "md" }, markdown(t.text))))));
  draw(pile, [col, notes[col]], () => (notes[col].length ? [...notes[col].map(note), col === "done" && h("button", { type: "button", class: "soft", onclick: () => please("note", { what: "clear" }) }, "Clear the finished ones")] : h("p", { class: "blank", style: "grid-column:1/-1" }, EMPTY[col])));
}
function note(n) {
  const el = h("button", { type: "button", class: `sticky in-${n.col} ${n.busy ? "busy" : ""}`, onclick: () => openNote(n) }, h("b", {}, n.title), n.more && h("p", {}, n.more),
    h("footer", {}, n.who && h("span", { class: "who" }, critter(n.who.color, n.busy ? "generating" : "ready", 22), h("span", {}, n.who.name)), h("small", {}, n.hint || "")), n.col === "done" && h("span", { class: "tick" }, icon("check")));
  el.style.setProperty("--p", paper(n.who?.color));
  el.style.setProperty("--r", `${tilt(n.key)}deg`);
  return el;
}
function openNote(n) {
  const act = (what, more) => () => { closeSheet(); please("note", { what, key: n.key, ...more }); };
  const line = (i, label, f, hint) => h("button", { type: "button", class: "line", onclick: f }, i, h("span", {}, h("b", {}, label), hint && h("small", {}, hint)));
  const can = S?.chats.filter((c) => c.kind === "code" && !c.term && c.ready) || [];
  sheet(() => [h("h3", {}, n.title), n.more && h("div", { class: "md" }, markdown(n.more)), (n.who || n.hint) && h("p", {}, [n.who?.name, n.hint].filter(Boolean).join(": ")),
    !n.busy && n.col !== "done" && [h("h4", {}, can.length ? "Who should do it?" : "Open a chat first, then a Claude can do it."), h("div", { class: "lines" }, S?.team && !S.team.turns && line(icon("share"), "The whole team", act("give", { to: "team" }), "Whoever is free takes it"),
      can.map((c) => line(critter(account(c.acct)?.color, c.mood, 28), c.name, act("give", { to: c.id }), c.mood === "generating" ? "At work, does it next" : c.title)))],
    h("div", { class: "lines" }, n.busy && n.who && chatOf(n.who.id) && line(icon("bubble"), "Go to its chat", () => { closeSheet(); go(n.who.id); }), !n.busy && n.col !== "done" && line(icon("check"), "It is done already", act("done")), n.own && !n.busy && line(icon("edit"), "Change the text", () => writeNote(n)),
      n.col === "done" && line(icon("reload"), "Plan it again", act("plan")), !n.busy && (n.loose || n.col === "done") && line(icon("trash"), "Take it off the board", act("remove"))), closer("Close")]);
}
function writeNote(n) {
  const text = h("textarea", { placeholder: "What is to be done?", "aria-label": "Note", value: n ? [n.title, n.more].filter(Boolean).join("\n") : "" });
  sheet(() => [h("h3", {}, n ? "Change the note" : "New note"), text, h("button", { type: "button", class: "primary wide", onclick: () => { if (!text.value.trim()) return; closeSheet(); if (!n) picked = "plan"; please("note", { what: n ? "edit" : "add", key: n?.key, text: text.value }); render(); } }, n ? "Save" : "Put it on the board"), closer("Cancel")]);
  text.focus();
}

// ---------------------------------------------------------------- Past chats

const KINDS = { code: ["term", "On your computer"], web: ["web", "On claude.ai"], read: ["down", "From claude.ai"] };
const DAYS = [[0, "Today"], [1, "Yesterday"], [7, "Last 7 days"], [30, "Last 30 days"], [Infinity, "Older"]];
const groupOf = (at) => DAYS.find(([n]) => Math.round((new Date().setHours(0, 0, 0, 0) - new Date(at).setHours(0, 0, 0, 0)) / 864e5) <= n)[1];
async function loadPast() { const x = await ask("past"); if (x.list) { past = x.list; render(); } }
function drawPast() {
  const el = $("t-past");
  draw(el, "past", () => [h("div", { class: "phead2" }, h("input", { type: "text", placeholder: "Search your chats", "aria-label": "Search your chats", autocorrect: "off", oninput: (ev) => { find = ev.target.value; shownPast = 80; render(); } }), h("div", { class: "seg", role: "group", "aria-label": "Which chats" })), h("div", { class: "scrolls", id: "pastlist" })]);
  seg(el.querySelector(".seg"), [["", "All"], ["code", "Computer"], ["claude", "claude.ai"]], which, (v) => { which = v; render(); });
  const words = find.toLowerCase().split(/\s+/).filter(Boolean);
  const some = (past || []).filter((c) => (!which || (which === "code") === (c.kind === "code")) && words.every((w) => `${c.title} ${c.folder}`.toLowerCase().includes(w)));
  draw($("pastlist"), [past && some.slice(0, shownPast), some.length, S?.accounts.map((a) => [a.id, a.label, a.color])], () => {
    if (!past) return blank("generating", online() ? "Looking through your chats…" : "Waiting for your computer", "");
    if (!some.length) return blank("ready", words.length ? "No chat with that name" : "Nothing here yet", "");
    let day = "";
    return [...some.slice(0, shownPast).flatMap((c) => {
      const a = account(c.acct), group = groupOf(c.at), head = group !== day && h("h4", {}, day = group);
      const where = c.kind === "code" && c.folder ? shortFolder(c.folder) : KINDS[c.kind][1];
      return [head, h("button", { type: "button", class: "line", color: a?.color, onclick: () => openPast(c) }, icon(KINDS[c.kind][0]), h("span", {}, h("b", {}, c.title), h("small", {}, `${S?.accounts.length > 1 && a ? `${a.label} · ` : ""}${where}`)), h("time", {}, ago(c.at)))];
    }), some.length > shownPast && h("button", { type: "button", class: "line none", onclick: () => { shownPast += 200; render(); } }, `Show more (${some.length - shownPast})`)];
  });
}
async function openPast(c) {
  if (c.kind === "web") return post("open", { url: `https://claude.ai/chat/${c.id}` });
  if (chatOf(c.open)) return go(c.open);
  const x = await please("open", { acct: c.acct, id: c.id, kind: c.kind });
  if (x.chat) go(x.chat);
}

// ---------------------------------------------------------------- One chat

function go(id, sub = "") {
  const c = chatOf(id), was = view;
  if (c?.kind === "web") return openWeb(c);
  menu.close();
  fresh.delete(id);
  view = { id, sub, blocks: new Map(), older: false, away: false, fresh: !c, got: false };
  $("inner").replaceChildren();
  $("under").replaceChildren();
  $("under")._drawn = null;
  const el = $("chat");
  if (el.hidden) { el.classList.add("aside"); el.hidden = false; el.getBoundingClientRect(); el.classList.remove("aside"); }
  if (was) view.up = was.id === id ? was : null;
  look();
  render();
}
const look = () => { view.got = false; send({ t: "look", chat: view.id, sub: view.sub }); };
function back() {
  if (!view) return;
  document.activeElement?.blur();
  if (view.sub) { const { id } = view; view = null; return go(id); }
  view = null;
  send({ t: "look", chat: null });
  $("chat").classList.add("aside");
  setTimeout(() => { if (!view) { $("chat").hidden = true; $("inner").replaceChildren(); } }, 250);
  render();
}
function openWeb(c) {
  sheet(() => [h("h3", {}, c.title), h("p", {}, "This is a claude.ai chat. ClaudeSync does not read claude.ai pages, so it opens in Claude's own app or in your browser. Sign in there with the same account."), h("p", {}, `At your computer: ${c.words}`),
    h("button", { type: "button", class: "primary wide", onclick: () => { closeSheet(); post("open", { url: c.url || "https://claude.ai/recents" }); } }, "Open in Claude"), closer("Close")]);
}

function onPage(m) {
  if (!view || m.chat !== view.id || m.sub !== view.sub) return;
  send({ t: "got", n: m.n });
  const inner = $("inner"), msgs = $("msgs");
  if (m.first) { view.blocks.clear(); inner.replaceChildren(); view.got = true; }
  const from = msgs.scrollHeight - msgs.scrollTop, grown = m.order && view.older && !m.first && !view.blocks.has(m.order[0]);
  for (const [id, x] of Object.entries(m.add)) { const b = view.blocks.get(id); if (b) paint(id, { ...b.m, text: b.m.text + x }); }
  for (const [id, x] of Object.entries(m.set)) paint(id, x);
  if (m.order) {
    const keep = new Set(m.order);
    for (const [id, b] of view.blocks) if (!keep.has(id)) { b.el.remove(); view.blocks.delete(id); }
    m.order.forEach((id, i) => { const el = view.blocks.get(id)?.el; if (el && inner.children[i + (inner.firstChild?.className === "text older" ? 1 : 0)] !== el) inner.insertBefore(el, inner.children[i + (inner.firstChild?.className === "text older" ? 1 : 0)] || null); });
  }
  view.older = m.older;
  const top = inner.querySelector(":scope > .older");
  if (m.older && !top) inner.prepend(h("button", { type: "button", class: "text older", onclick: () => send({ t: "older" }) }, "Show earlier messages")); else if (!m.older) top?.remove();
  if (grown) msgs.scrollTop = msgs.scrollHeight - from; else if (!view.away || m.first) toEnd();
  drawChat();
}
function toEnd() { const el = $("msgs"); el.scrollTop = el.scrollHeight; }
function paint(id, m) {
  const old = view.blocks.get(id), el = draws[m.k]?.(m, old?.m.k === m.k ? old.el : null, id) || h("div");
  if (old && old.el !== el) old.el.replaceWith(el);
  view.blocks.set(id, { m, el });
}
const tags = (list) => (list || []).map((t) => h("span", { class: "tag" }, icon("file"), h("span", {}, t)));
const lines = (text, sign) => String(text).split("\n").map((t) => h("div", { class: sign === "+" ? "add" : "del" }, `${sign} ${t}`));
const detail = (d) => [d.diff && h("div", { class: "diff" }, d.diff.flatMap(([a, b]) => [...(a ? lines(a, "-") : []), ...(b ? lines(b, "+") : [])])), d.plan && h("div", { class: "md" }, markdown(d.plan)),
  d.todo && h("ul", { class: "todo" }, d.todo.map(([s, t]) => h("li", { class: s }, t))), d.body && !d.diff && h("pre", {}, d.body)];
/** One function for each kind of thing on a chat's page. */
const draws = {
  u: (m) => h("div", { class: `u ${m.task ? "task" : ""}` }, m.task && h("small", {}, "The task Claude gave it"), m.text && h("div", {}, m.text), tags(m.tags)),
  l: (m) => h("div", { class: "u letter", color: m.color }, h("small", {}, critter(m.color, "ready", 20), `${m.from} says`), h("div", { class: "md" }, markdown(m.text))),
  d: (m) => h("details", { class: "u team" }, h("summary", {}, m.title, m.sub && h("span", { class: "muted" }, ` · ${m.sub}`)), h("div", { class: "md" }, markdown(m.text))),
  a(m, old) {
    const el = old || h("div", { class: "answer" }, h("div", { class: "a md" }));
    el.firstChild.replaceChildren(...markdown(m.text));
    el._text = m.text;
    return el;
  },
  n: (m) => h("div", { class: `note ${m.team ? "team" : ""}` }, m.text),
  p: (m) => h("div", { class: "problem" }, h("span", {}, m.text)),
  w(m, old) {
    const el = old || h("div", { class: "work" }, critter(account(chatOf(view.id)?.acct)?.color, "generating", 28), h("span"));
    el.lastChild.textContent = m.text;
    return el;
  },
  h: (m) => { const el = h("button", { type: "button", class: `helper ${m.state === "work" ? "busy" : ""}`, onclick: () => go(view.id, m.sub) }, critter(account(chatOf(view.id)?.acct)?.color, m.look, 28), h("span", {}, h("b", {}, m.title), h("small", {}, m.text)), icon("open")); return el; },
  s(m, old, id) {
    const el = old || h("details", { class: "step" }, h("summary", {}, icon(m.icon), h("span", { class: "what" }), h("span", { class: "mark" })), h("div", { class: "in" }));
    el.classList.toggle("bad", !!m.bad);
    el.querySelector(".what").textContent = m.text;
    const box = el.lastChild;
    el.querySelector(".mark").replaceChildren(m.mark === "ok" ? icon("check") : m.mark);
    const load = async () => {
      if (!box.childElementCount) box.replaceChildren(h("p", { class: "muted" }, "One moment…"));
      const { more, why } = await ask("more", { block: id });
      if (!more) return box.replaceChildren(h("p", { class: "muted" }, why || "There is nothing more to see."));
      const parts = [...detail(more), more.out?.trim() && h("div", { class: "out" }, h("pre", {}, more.out))].filter(Boolean);
      box.replaceChildren(...(more.file ? [h("p", { class: "path" }, more.file)] : []), ...(parts.length || more.file ? parts : [h("p", { class: "muted" }, "There is nothing more to see.")]));
    };
    if (!old) el.addEventListener("toggle", () => { if (el.open) load(); }); else if (el.open) load();
    return el;
  },
  q: (m) => (m.questions ? questions(m) : permission(m)),
};
async function reply(m, el, x) {
  el.querySelectorAll("button, input").forEach((b) => { b.disabled = true; });
  const { ok } = await please("answer", { chat: view.id, ask: m.id, reply: x });
  if (!ok) el.querySelectorAll("button, input").forEach((b) => { b.disabled = false; });
}
function permission(m) {
  const why = h("input", { type: "text", placeholder: "Or tell Claude what to do instead", "aria-label": "What to do instead" });
  const el = h("div", { class: "ask", role: "group", "aria-label": m.ask }, h("h4", {}, icon(m.icon), m.ask), m.from && h("p", { class: "muted" }, `For the helper “${m.from}”`), m.about && h("p", {}, m.about),
    m.file && h("p", { class: "path" }, m.file), detail(m), m.touches && h("p", { class: "muted" }, `Touches ${m.touches}`), why,
    h("div", { class: "row2" }, h("button", { type: "button", class: "primary", onclick: () => reply(m, el, { yes: true }) }, m.isPlan ? "Start" : "Allow"),
      m.auto && h("button", { type: "button", class: "soft", onclick: () => reply(m, el, { yes: true, auto: true }) }, "Start in Auto"),
      m.always && h("button", { type: "button", class: "soft", onclick: () => reply(m, el, { always: true }) }, m.always),
      h("button", { type: "button", class: "soft", onclick: () => reply(m, el, { no: true, text: why.value }) }, m.isPlan ? "Keep planning" : "Don't allow")));
  return el;
}
function questions(m) {
  const picks = m.questions.map(() => new Set()), others = [];
  const ready = () => picks.every((s, i) => s.size || others[i].value.trim());
  const go = h("button", { type: "button", class: "primary", disabled: true, onclick: () => reply(m, el, { answers: Object.fromEntries(m.questions.map((q, i) => [q.question, [...picks[i], others[i].value.trim()].filter(Boolean).join(", ")])) }) }, "Answer");
  const el = h("div", { class: "ask", role: "group", "aria-label": m.ask }, m.questions.map((q, i) => {
    const show = () => { buttons.forEach((b, n) => b.setAttribute("aria-pressed", String(picks[i].has(q.options[n].label)))); go.disabled = !ready(); };
    const buttons = q.options.map((o) => h("button", { type: "button", class: "choice", "aria-pressed": "false", onclick: () => {
      const add = !picks[i].has(o.label);
      if (!q.many) { picks[i].clear(); others[i].value = ""; }
      picks[i][add ? "add" : "delete"](o.label);
      show();
    } }, h("b", {}, o.label), o.hint && h("span", {}, o.hint)));
    others[i] = h("input", { type: "text", placeholder: "Something else", "aria-label": `Another answer to: ${q.question}`, oninput: () => { if (!q.many && others[i].value.trim()) picks[i].clear(); show(); } });
    return h("div", { class: "question" }, h("h4", {}, q.question), buttons, others[i]);
  }), h("div", { class: "row2" }, go, h("button", { type: "button", class: "soft", onclick: () => reply(m, el, { skip: true }) }, "Skip")));
  return el;
}

function drawChat() {
  const c = chatOf(view.id), a = account(c?.acct), helperTitle = view.sub && (view.up?.blocks ? [...view.up.blocks.values()].find((b) => b.m.sub === view.sub)?.m.title : "");
  const busy = c?.mood === "generating", state = c ? (busy ? (c.since ? `Answering… ${elapsed(c.since + skew)}` : c.words || "At work") : c.mood === "waiting" ? "Needs your OK" : c.words) : "";
  draw($("chead"), [view.id, view.sub, c?.title, helperTitle, c?.name, a?.color, usage.current(a?.usage).map((r) => r.used), c?.mood === "waiting", c?.kind], () => [iconButton("back", view.sub ? "Back to the chat" : "Back", back),
    h("div", { class: `what ${c?.mood === "waiting" ? "waiting" : ""}`, color: a?.color }, h("b", {}, view.sub ? helperTitle || "Helper" : c?.title || "New chat"), h("small", {}, view.sub ? "Helper of " : "", c?.name || "", h("i"))),
    a?.ready ? h("button", { type: "button", class: "meter", "aria-label": usage.summary(a.usage), onclick: () => showUsage(a.id) }, usage.rings(a.usage, a.color, 26)) : h("span", { class: "icon" }),
    iconButton("dots", "More", options)]);
  const i = $("chead").querySelector("i");
  if (i) i.textContent = state ? ` · ${state}` : "";
  // A copy button under each finished answer.
  const list = [...view.blocks.values()].filter((b) => b.m.k === "a");
  for (const b of list) {
    const over = !busy || b !== list.at(-1);
    if (over && !b.el.querySelector(":scope > .acts")) b.el.append(h("div", { class: "acts" }, copyButton(() => b.el._text, "Copy")));
  }
  drawUnder(c, a, busy);
  const hello = view.got && !view.blocks.size && c && !c.term;
  if (hello && !$("inner").childElementCount) $("inner").append(Object.assign(blank("ready", c.begun ? "Nothing to see yet" : `What should ${a?.label || "Claude"} do?`, c.folder ? `Works in ${shortFolder(c.folder)} on your computer.` : ""), { id: "hello" }));
  else if (!hello) $("hello")?.remove();
}
function drawUnder(c, a, busy) {
  const el = $("under"), strip = (text, ...buttons) => h("div", { class: "strip" }, h("p", {}, text), buttons);
  const kind = !c ? "none" : view.sub ? "sub" : c.kind === "read" ? "read" : c.term ? "term" : !c.ready ? "sign" : "box", helper = view.sub && [...(view.up?.blocks.values() || [])].find((b) => b.m.sub === view.sub)?.m;
  if (kind !== "box") return draw(el, [kind, S.cast.some((x) => x.id === `${view.id}/${view.sub}`)], () => ({
    none: () => "", sign: () => strip(`${a.label} is not signed in for chats on your computer yet. Do that at your computer.`),
    read: () => strip("This chat came from your claude.ai export.", h("button", { type: "button", class: "soft", onclick: () => post("open", { url: c.url }) }, "Open claude.ai"), h("button", { type: "button", class: "primary", onclick: () => please("carry", { chat: view.id }) }, "Go on here")),
    term: () => strip("This chat runs in the terminal style. In the app style you can follow it and write here.", h("button", { type: "button", class: "primary", onclick: async () => { await please("set", { chat: view.id, what: "app" }); setTimeout(() => view && look(), 1500); } }, "Switch to the app style")),
    sub: () => strip("A helper. It reports back to its Claude by itself.", S.cast.some((x) => x.id === `${view.id}/${view.sub}`) && h("button", { type: "button", class: "soft", onclick: () => please("stop", { chat: view.id, sub: view.sub }) }, "Stop this helper"), h("button", { type: "button", class: "primary", onclick: back }, "Back to the chat")),
  }[kind]()));
  const d = drafts.get(view.id) || { text: "", pics: [], clips: [], reading: 0 };
  drafts.set(view.id, d);
  draw(el, ["box", view.id], () => {
    const input = h("textarea", { rows: 1, placeholder: "Message Claude", "aria-label": `Message ${a.label}`, value: d.text, oninput: () => { d.text = input.value; grow(); foot(); } });
    const file = h("input", { type: "file", accept: "image/*,video/*", multiple: true, hidden: true, onchange: async () => { const all = [...file.files], films = all.filter((f) => /^video\//.test(f.type)); addClips(d, films, () => d.foot?.()); for (const f of all.filter((f) => !films.includes(f)).slice(0, 6 - d.pics.length)) { const src = await shrink(f); if (src) d.pics.push(src); else notify("That picture could not be read.", true); } file.value = ""; foot(); } });
    return [h("div", { class: "steps-now" }), h("div", { class: "later" }), h("div", { class: "cbox" }, h("div", { class: "extras" }), input, h("div", { class: "foot" }), file)];
  });
  const [extras, input, bar, file] = el.lastChild.children, [now_, later] = el.children;
  // Claude's own list for the work at hand, and what waits until it is done. Computers before 2.7 do not send them.
  const plan = c.plan || [], queue = c.queue || [], done = plan.filter((t) => t[0] === "done").length;
  now_.hidden = !plan.length;
  later.hidden = !queue.length;
  draw(now_, [plan, view.steps], () => plan.length > 0 && [h("button", { type: "button", "aria-expanded": String(!!view.steps), onclick: () => { view.steps = !view.steps; drawChat(); } }, h("b", {}, done === plan.length ? "All steps done" : (plan.find((t) => t[0] === "doing") || plan.find((t) => t[0] !== "done"))[1]), h("small", {}, `${done} of ${plan.length}`)),
    h("i", { style: `--part:${(done / plan.length) * 100}%` }), view.steps && h("ul", { class: "todo" }, plan.map(([state, title]) => h("li", { class: { done: "completed", doing: "in_progress" }[state] || "" }, title)))]);
  draw(later, [queue], () => queue.map((q) => h("div", {}, h("span", {}, q.text), h("button", { type: "button", class: "text", onclick: () => please("queue", { chat: view.id, item: q.id, what: "send" }) }, "Send now"), iconButton("trash", "Throw it away", () => please("queue", { chat: view.id, item: q.id, what: "drop" })))));
  const grow = () => { input.style.height = "auto"; input.style.height = `${input.scrollHeight}px`; };
  const submit = async (wait = false) => {
    const { text, pics, clips } = d, id = view.id;
    if (d.reading || (!text.trim() && !pics.length && !clips.length)) return;
    Object.assign(d, { text: "", pics: [], clips: [], busy: true });
    input.value = "";
    view.away = false;
    grow();
    foot();
    const { ok } = await please("say", { chat: id, text, pics, wait, ...(clips.length ? { clips } : {}) });
    d.busy = false;
    // Nothing that was written gets lost.
    if (!ok) { Object.assign(d, { text: d.text ? `${text}\n${d.text}` : text, pics: [...pics, ...d.pics], clips: [...clips, ...d.clips] }); if (view?.id === id) input.value = d.text; }
    if (view?.id === id) { grow(); drawChat(); }
  };
  function foot() {
    const empty = !d.text.trim() && !d.pics.length && !d.clips.length, now = chatOf(c.id) || c, busy = now.mood === "generating" || now.mood === "waiting", halt = busy && empty;
    d.foot = () => { if (el.isConnected && view?.id === c.id) foot(); };
    draw(extras, [d.pics.map((x) => x.length + x.slice(-40)), d.clips.map((x) => [x.name, x.length, x.sheets[0].length]), d.reading], () => [d.reading > 0 && h("span", { class: "tag" }, icon("play"), "Reading the video…"),
      ...d.clips.map((x) => h("span", { class: "tag pic clip" }, h("img", { src: x.sheets[0], alt: x.name }), h("span", {}, `Video, ${span(x.length)}`), iconButton("close", "Remove video", () => { d.clips = d.clips.filter((y) => y !== x); foot(); }))), ...d.pics.map((src) => h("span", { class: "tag pic" }, h("img", { src, alt: "Picture" }), iconButton("close", "Remove picture", () => { d.pics = d.pics.filter((x) => x !== src); foot(); })))]);
    draw(bar, [halt, busy, now.team, empty, now.mode, now.model, now.effort, account(now.acct)?.models, !!d.busy, !!d.reading], () => [iconButton("plus", "Add a picture or video", () => file.click()),
      modeButton(now, account(now.acct), (v) => please("set", { chat: now.id, what: "mode", value: v }), true), h("span", { class: "grow" }),
      modelButton(now, account(now.acct), (v) => please("set", { chat: now.id, what: "model", value: v }), (v) => please("set", { chat: now.id, what: "effort", value: v })),
      busy && !empty && !now.team && h("button", { type: "button", class: "soft wait", disabled: !!d.busy || !!d.reading, onpointerdown: (ev) => ev.preventDefault(), onclick: () => submit(true) }, "Queue"),
      halt ? iconButton("stop", "Stop", () => please("stop", { chat: now.id }), "go halt") : h("button", { type: "button", class: "icon go", "aria-label": "Send", disabled: empty || !!d.busy || !!d.reading, onpointerdown: (ev) => ev.preventDefault(), onclick: () => submit() }, icon("send"))]);
    document.documentElement.style.setProperty("--foot", `${el.offsetHeight}px`);
  }
  foot();
  // The open menu follows what the computer says about the model.
  menu.refresh("Model and effort");
}
/** Claude gets a few pictures of a video. They are taken here, so the video itself never has to be sent. */
async function addClips(d, files, show) {
  if (!files.length) return;
  // Computers before 2.8 would leave them out without a word.
  if (!S?.clips) return notify("To send videos, update ClaudeSync on your computer first.", true);
  const some = files.slice(0, Math.max(0, 2 - d.clips.length - d.reading));
  if (some.length < files.length) notify("Two videos at a time. Send these first.", true);
  d.reading += some.length;
  show();
  for (const f of some) {
    try { d.clips.push(await readFile(f)); } catch (e) { post("log", { text: `video: ${e.message}` }); notify("That video could not be read.", true); }
    d.reading--;
    show();
  }
}
/** A photo from the phone is far larger than Claude needs it. */
async function shrink(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const size = Math.min(1, 1568 / Math.max(img.naturalWidth, img.naturalHeight)), canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(img.naturalWidth * size));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * size));
    const g = canvas.getContext("2d");
    g.fillStyle = "#fff";
    g.fillRect(0, 0, canvas.width, canvas.height);
    g.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", 0.85);
  } catch { return null; } finally { URL.revokeObjectURL(url); }
}
function options() {
  const c = chatOf(view.id), id = view.id;
  if (!c) return;
  const line = (i, label, hint, f) => h("button", { type: "button", class: "line", onclick: f }, icon(i), h("span", {}, h("b", {}, label), hint && h("small", {}, hint)));
  sheet(() => [h("h3", {}, c.title), h("p", {}, [c.folder && `Works in ${c.folder}`, c.kind === "code" && `Mode: ${modeName(c.mode)}`].filter(Boolean).join(". ")),
    h("div", { class: "lines" }, line("plus", "New chat with this account", "", () => newChat(c.acct)),
      line("close", "Close this chat", "It stays under Past chats, and closes on your computer too", () => { closeSheet(); back(); if (view) back(); please("close", { chat: id }); })), closer("Cancel")]);
}

// ---------------------------------------------------------------- Sheets and messages from above

let sheeted = null;
function sheet(build, watch) { menu.close(); sheeted = { build, watch, last: JSON.stringify(watch?.()) }; $("sheet").hidden = $("veil").hidden = false; drawSheet(); $("sheet").scrollTop = 0; tellBar(); }
function drawSheet() { $("sheet").replaceChildren(...sheeted.build().flat(Infinity).filter(Boolean)); }
function closeSheet() { if (!sheeted) return; sheeted = null; document.activeElement?.blur(); $("sheet").hidden = true; $("veil").hidden = true; tellBar(); }
const closer = (label) => h("button", { type: "button", class: "soft wide", onclick: closeSheet }, label);
$("veil").onclick = () => { closeSheet(); menu.close(); };
let veil;
menu.watch(() => { clearTimeout(veil); tellBar(); if (menu.box()) $("veil").hidden = false; else veil = setTimeout(() => { if (!sheeted && !menu.box()) $("veil").hidden = true; }, 280); });

let noticeTimer;
function notify(text, bad = false, act = null) {
  clearTimeout(noticeTimer);
  const el = $("notice");
  el.className = bad ? "bad" : "";
  el.replaceChildren(h("span", {}, text), act ? h("button", { type: "button", class: "soft", onclick: () => { el.hidden = true; act[1](); } }, act[0]) : "", iconButton("close", "Dismiss", () => { el.hidden = true; }));
  el.hidden = true;
  el.offsetHeight;
  el.hidden = false;
  noticeTimer = setTimeout(() => { el.hidden = true; }, bad || act ? 9000 : 4000);
}

// ---------------------------------------------------------------- Fingers and the keyboard

$("msgs").addEventListener("scroll", () => { if (!view) return; const el = $("msgs"); view.away = el.scrollHeight - el.scrollTop - el.clientHeight > 90; $("tail").hidden = !view.away; }, { passive: true });
$("tail").append(icon("down2"));
$("tail").onclick = () => { view.away = false; $("tail").hidden = true; $("msgs").scrollTo({ top: $("msgs").scrollHeight, behavior: "smooth" }); };
/** The keyboard covers the page: what is on it moves up. */
const room = window.visualViewport;
function fit() {
  const kb = Math.max(0, innerHeight - room.height - room.offsetTop), typing = kb > 80;
  document.documentElement.style.setProperty("--tall", typing ? `${room.height}px` : "100%");
  document.documentElement.style.setProperty("--kb", typing ? `${kb}px` : "0px");
  $("sheet").classList.toggle("lift", typing);
  document.body.classList.toggle("typing", typing);
  tellBar();
  scrollTo(0, 0);
  if (view && !view.away) toEnd();
}
room.addEventListener("resize", fit);
room.addEventListener("scroll", fit);
/** A swipe from the left edge goes back, as everywhere on an iPhone. */
let swipe = null;
$("chat").addEventListener("touchstart", (ev) => { const t = ev.touches[0]; swipe = ev.touches.length === 1 && t.clientX < 26 ? { x: t.clientX, y: t.clientY, dx: 0 } : null; }, { passive: true });
$("chat").addEventListener("touchmove", (ev) => {
  if (!swipe) return;
  const t = ev.touches[0];
  swipe.dx = Math.max(0, t.clientX - swipe.x);
  if (!swipe.on && Math.abs(t.clientY - swipe.y) > 14 && swipe.dx < 14) { swipe = null; return; }
  if (swipe.dx > 8) { swipe.on = true; $("chat").classList.add("drag"); $("chat").style.transform = `translateX(${swipe.dx}px)`; }
}, { passive: true });
$("chat").addEventListener("touchend", () => { const far = swipe?.on && swipe.dx > innerWidth * 0.28; swipe = null; $("chat").classList.remove("drag"); $("chat").style.transform = ""; if (far) back(); });
$("chat").addEventListener("touchcancel", () => { swipe = null; $("chat").classList.remove("drag"); $("chat").style.transform = ""; });

// ---------------------------------------------------------------- Start

// This page is not served over the web, so the system's clipboard is only reached through the app.
Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (text) => post("copy", { text }) } });
onLink((url) => post("open", { url }));
shop.open($("shop"));
shop.onPick((id) => { const [chat, tool] = id.split("/"); if (chatOf(chat)) go(chat, tool || ""); });
setInterval(() => {
  if (document.hidden) return;
  if (view && chatOf(view.id)?.mood === "generating") drawChat();
  if (sheeted?.watch) { const now = JSON.stringify(sheeted.watch()); if (now !== sheeted.last) { sheeted.last = now; drawSheet(); } }
}, 1000);
post("ready");

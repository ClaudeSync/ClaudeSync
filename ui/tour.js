// The guided tour: a critter walks through the interface, points at the real buttons and lets people try things.
// It starts by itself the first time and is always there behind the question mark.
import { h, icon, iconButton, seg, COLORS, draw } from "./dom.js";
import { critter } from "./critter.js";
import { paper, tilt } from "./stickies.js";
import * as shop from "./workshop.js";

/** Filled in by app.js: state(), changed(), end(), first() opens the first chat. */
let app;
export const connect = (a) => { app = a; };
let at = -1, root = null, timers = [], before = null;
export const on = () => at >= 0;

// ---------------------------------------------------------------- Small examples to try

const say = (text) => h("p", { class: "try-say", role: "status" }, text);

function tryKinds() {
  const row = (i, title, ...lines) => h("div", { class: "try-kind" }, icon(i), h("div", {}, h("b", {}, title), lines.map((l) => h("span", {}, l))));
  return [row("term", "Claude on this computer", "Works with your files and programs. Needs Pro, Max, Team or Enterprise."), row("web", "claude.ai", "The normal Claude page with your account. Works with every plan.")];
}
function tryAsk() {
  const box = h("div", {}), answer = (yes) => box.replaceChildren(say(yes ? "Now Claude would write the file and go on." : "Now nothing is changed, and Claude looks for another way."), h("button", { class: "link", onclick: show }, "Try again"));
  const show = () => box.replaceChildren(h("div", { class: "ask" }, h("h4", {}, icon("edit"), "Create or replace shopping.txt?"), h("div", { class: "diff" }, h("div", { class: "add" }, "+ milk"), h("div", { class: "add" }, "+ bread")),
    h("div", { class: "row2" }, h("button", { class: "primary", onclick: () => answer(true) }, "Allow"), h("button", { class: "soft", onclick: () => answer(false) }, "Don't allow"))));
  show();
  return box;
}
function tryEffort() {
  const row = h("div", { class: "try-chips" }), view = h("div", { class: "try-moods" }), text = say("");
  const LEVELS = [["Low", "Quick answers for quick questions."], ["Medium", "A bit of thought. Good for most things."], ["High", "Thinks a problem through before it starts."], ["Extra", "For hard problems and long work."], ["Max", "Takes as long as it needs. Uses up the limit fastest."]];
  const show = (n) => {
    row.replaceChildren(...LEVELS.map(([label], i) => h("button", { "aria-pressed": String(i === n), onclick: () => show(i) }, label)));
    view.replaceChildren(critter(COLORS[0], "generating", 40 + n * 6));
    text.textContent = LEVELS[n][1];
  };
  show(1);
  return [row, view, text];
}
function tryHelpers() {
  const crew = h("div", { class: "try-crew" }), text = say("");
  const WHO = [["", "Your Claude. Click a small one."], ["Draws the pictures", "Reads game.js, writes draw.js"], ["Makes the sounds", "Writes sound.js"], ["Looks for mistakes", "Runs the tests"]];
  const show = (n) => {
    crew.replaceChildren(...[1, 0, 2, 3].map((i) => h("button", { "aria-label": WHO[i][0] || "Claude", "aria-pressed": String(i === n), onclick: () => show(i) }, critter(COLORS[0], "generating", i ? 27 : 50))));
    text.textContent = n ? `${WHO[n][0]}: ${WHO[n][1]}` : WHO[0][1];
  };
  show(0);
  return [crew, text];
}
function tryStyle() {
  const s = h("div", { class: "seg small" }), view = h("div", {});
  const show = (style) => {
    draw(s, [style], () => [["app", "bubble", "App"], ["term", "term", "Terminal"]].map(([v, i, label]) => h("button", { "aria-pressed": String(v === style), onclick: () => show(v) }, icon(i), label)));
    view.className = `try-view ${style}`;
    view.replaceChildren(...(style === "app" ? [h("div", { class: "me" }, "What is in this folder?"), h("div", { class: "it" }, "Two photos and a list.")] : [h("div", {}, h("i", {}, "> "), "What is in this folder?"), h("div", {}, h("i", {}, "● "), "Two photos and a list."), h("div", {}, h("i", {}, "> "), h("u", {}))]));
  };
  show("app");
  return [s, view];
}
function tryMoods() {
  return h("div", { class: "try-moods" }, [["ready", "Ready"], ["generating", "Working"], ["waiting", "Needs you"], ["limited", "Limit reached"]].map(([mood, text], i) => h("div", {}, critter(COLORS[i], mood, 44), h("span", {}, text))));
}
const MODES = {
  single: ["Individual", "Every chat for itself. Just type in it.", ["Plan my trip", "", ""]],
  broadcast: ["Broadcast", "One prompt goes to all the chats you pick. Good for comparing answers.", ["Name my cat", "Name my cat", "Name my cat"]],
  multi: ["Multi-prompt", "A different prompt for each chat, sent together.", ["Write the text", "Draw a logo", "Find a name"]],
  team: ["Team", "Your Claudes on this computer share one task. They work at the same time, see each other and talk.", ["Start page", "Colours", "Contact form"]],
};
function tryModes() {
  const s = h("div", { class: "seg small" }), view = h("div", { class: "try-modes" }), text = say("");
  const show = (mode) => {
    seg(s, Object.entries(MODES).map(([k, v]) => [k, v[0]]), mode, show);
    text.textContent = MODES[mode][1];
    view.replaceChildren(...MODES[mode][2].map((t, i) => h("div", { class: `try-panel ${t ? "lit" : ""}`, color: COLORS[i] }, critter(COLORS[i], t ? "generating" : "ready", 30), h("span", {}, t || "…"))));
  };
  show("broadcast");
  return [s, view, text];
}
function tryBoard() {
  const NOTES = ["Add a contact page", "Pick nicer photos", "Write the about text"], COLS = ["Planned", "Doing", "Done"], at = [1, 0, 2], view = h("div", { class: "try-board" }), text = say("Click a note to move it on.");
  const show = () => view.replaceChildren(...COLS.map((name, c) => h("div", {}, h("span", {}, name), NOTES.map((note, i) => at[i] === c && h("button", { class: "try-note", style: `--p:${paper(i === 2 ? COLORS[1] : c ? COLORS[0] : "")};--r:${tilt(note)}deg`, onclick: () => { at[i] = (c + 1) % 3; text.textContent = ["Back to the plan.", "A Claude is at work on it now.", "Finished!"][at[i]]; show(); } },
    c > 0 && critter(COLORS[i === 2 ? 1 : 0], c === 1 ? "generating" : "ready", 20), note)))));
  show();
  return [view, text];
}
function tryFriend() {
  return h("div", { class: "try-two" }, h("div", {}, h("b", {}, "Your friend sees"), h("span", {}, "your name, your account names, who is busy, shared prompts")), h("div", {}, h("b", {}, "Never"), h("span", {}, "your sign-ins, your files, your chats, except what a Claude writes in a team with your friend")));
}
const keys = (...rows) => h("dl", { class: "try-keys" }, rows.map(([k, text]) => [h("dt", {}, k.split("+").map((x) => h("kbd", {}, x))), h("dd", {}, text)]).flat());

// ---------------------------------------------------------------- The steps

/** `see` names the parts of the window that stay bright; without a visible one the card sits in the middle. */
const STEPS = [
  { title: "Hi, I'm your guide", topic: null, text: ["ClaudeSync puts all your Claudes side by side, lets them work together, and lets a friend join in.", "A minute, and you know your way around."], next: "Show me around" },
  { title: "Your accounts", topic: ["side", "Accounts"], see: "#accounts, #mine", text: ["Each Claude account gets its own place and its own sign-in, kept only on this computer. The plus adds one.", "Click an account to jump to its chat. The pen next to it changes the name or removes it."] },
  { title: "Open a chat", topic: ["plus", "Opening chats"], see: "#new", text: ["There are two kinds. Open as many as you like, also several with one account."], demo: tryKinds },
  { title: "Chats side by side", topic: ["activity", "Arranging chats"], see: "#middle", text: ["Drag the gap between two chats to resize them. With two or more chats, the numbers at the top set how many share a row.", "At the top of each chat: text size, new chat, the activity panel, enlarge, and close. Closing never deletes a chat."] },
  { title: "More windows", topic: ["windows", "Windows"], see: "#new-win, #wins:not([hidden])", text: ["“New window” gives you a fresh, empty place with chats of its own, for example one for work and one for home. The tabs at the top switch between them, and the chats you do not see go on working.", "Windows are saved with everything in them. Click the dots on a tab to rename or close it, and drag a chat by its title onto another tab to move it there."] },
  { title: "Claude asks first", topic: ["check", "Permissions"], see: ".panel .ask, .panel .foot .drop.mode", text: ["On this computer, Claude can change files and run commands, but only after your OK. Try it:"], demo: tryAsk, after: "The list under the message box sets how much Claude may do by itself. In “Auto” it just gets on with it, with a safety check." },
  { title: "Model, effort and usage", topic: ["bolt", "Model, effort and usage"], see: ".panel .foot .drop.model, .panel .foot .meter", both: true, text: ["Next to it you pick the exact model, like Opus 5.6 or Fable 5, and how hard it thinks. You can change both in the middle of a chat."], demo: tryEffort, after: "The two little rings beside it show how much of your limits is used: the outer one for the 5 hours, the inner one for the week. Click them for details." },
  { title: "Two styles", topic: ["term", "App or terminal style"], see: ".panel .phead .seg", text: ["Every chat on this computer can look like the Claude app or like Claude's terminal. Switch whenever you like, the chat goes on."], demo: tryStyle },
  { title: "What the critters tell you", topic: ["bubble", "Critters and activity"], see: ".panel .act", text: ["Each account has a critter. One look and you know what its Claude is doing."], demo: tryMoods, after: "The activity panel next to a chat lists every step, and keeps your drafts and earlier prompts." },
  { title: "One prompt or many", topic: ["send", "Prompt modes and Team"], see: "#modes", text: ["Down here you choose how prompts are sent."], demo: tryModes, after: "While Claude works on this computer, Enter sends it a follow-up, and “Queue” keeps a message until it is done. On claude.ai pages the prompt is only filled in, and you press Enter there. “Send to…” under an answer passes it on to another chat or to your friend." },
  { title: "The workshop", topic: ["edit", "The workshop"], see: "#shop", shop: true, text: ["Here you watch them work, in the real code they write. When one tells another something, the critter walks over with it.", "Hide it with “Workshop” at the top."] },
  { title: "The task board", topic: ["board", "The task board"], see: "#board:not([hidden]), #board-toggle", text: ["Sticky notes show what every Claude is doing and what it plans. “Task board” at the top opens and closes it."], demo: tryBoard, after: "The plus adds a note of your own. Drag it onto a chat, or use “Give to…”, and that Claude starts on it." },
  { title: "Little helpers", topic: ["split", "Helper chats"], see: ".panel .subs:not([hidden]), .panel .helper", text: ["For big tasks, Claude sends off helpers. They hop out of your critter, small and in the same colour, and work in the workshop."], demo: tryHelpers, after: "Each helper has its own chat. Open it from the row on top of the chat, from the list on the left, or with a click on the small critter." },
  { title: "Together with a friend", topic: ["share", "Working with a friend"], see: "#friend, #friend-head", text: ["Create an invite code, send it to your friend, done. You see who is busy and can send each other drafts. Nothing reaches Claude until its owner sends it.", "In “Team” you can also invite your friend's Claudes to work on one task with yours. Your friend says yes first and picks which ones."], demo: tryFriend, after: "“Shared prompts” at the top is a list that both of you can edit." },
  { title: "On your iPhone", topic: ["phone", "ClaudeSync on your iPhone"], see: "#phone", text: ["Put ClaudeSync.ipa on your iPhone, click the little phone up here and scan the code. Then you can read, write and give your OK from the sofa.", "This computer does the work: it has to be on, with ClaudeSync running."] },
  { title: "Your chats", topic: ["down", "Finding and bringing in chats"], see: "#chats-head, #find, #chats", text: ["Earlier chats are listed here, and the clock shows all of them with a search. One click opens a chat again.", "The arrow brings in the chats you already have on claude.ai, from the copy Claude mails you when you ask for your data."] },
  { title: "That's it!", topic: ["note", "Shortcuts"], see: "#help", text: ["The question mark brings me back at any time."], demo: () => keys(["Enter", "Send"], ["Shift+Enter", "New line"], ["Ctrl+Tab", "Next chat"], ["Ctrl+Enter", "Send from the prompt box below"]), after: "Closing the window does not stop your Claudes. The icon next to the clock opens it again, or quits with a right-click.", next: "Start" },
];
const TOPICS = STEPS.length;

// ---------------------------------------------------------------- Showing it

export function start(step = 0) {
  if (!root) {
    root = h("div", { id: "tour", role: "dialog", "aria-modal": "true", "aria-label": "Tour" });
    root.append(root.spot = h("div", { class: "spot" }), root.card = h("div", { class: "guide", tabindex: -1 }));
    document.body.append(root);
    addEventListener("resize", () => on() && place());
    // Parts of the window grow and move while people try things.
    const moved = new ResizeObserver(() => on() && place());
    [root.card, document.getElementById("middle"), document.getElementById("mine"), document.getElementById("friend")].forEach((el) => moved.observe(el));
  }
  before ??= { side: app.state().side };
  app.state().side = true;
  root.hidden = false;
  go(step);
}
export const topics = () => start(TOPICS);

function go(step) {
  timers.forEach(clearTimeout);
  timers = [];
  at = step;
  document.getElementById("side").inert = document.querySelector("main").inert = true;
  app.changed();
  const s = STEPS[at], last = at === STEPS.length - 1;
  const leave = iconButton("close", s && !last ? "Skip the tour" : "Close", end, "leave");
  if (!s) root.card.replaceChildren(h("div", { class: "head" }, critter(COLORS[0], "ready", 46), h("h3", {}, "How everything works"), leave),
    h("div", { class: "topics" }, STEPS.map((x, i) => x.topic && h("button", { onclick: () => go(i) }, icon(x.topic[0]), x.topic[1]))),
    h("div", { class: "foot" }, h("span", { class: "grow" }), h("button", { class: "primary", onclick: () => go(0) }, "Take the whole tour")));
  else root.card.replaceChildren(h("div", { class: "head" }, critter(COLORS[at % COLORS.length], last || !at ? "waiting" : "ready", 46), h("h3", {}, s.title), leave),
    ...s.text.map((t) => h("p", {}, t)), ...(s.demo ? [h("div", { class: "try" }, s.demo())] : []), ...(s.after ? [h("p", {}, s.after)] : []),
    h("div", { class: "foot" }, h("div", { class: "dots", "aria-label": `Step ${at + 1} of ${STEPS.length}` }, STEPS.map((_, i) => h("i", { class: i === at ? "now" : i < at ? "past" : "" }))), h("span", { class: "grow" }),
      at > 0 && h("button", { class: "text", onclick: () => go(at - 1) }, "Back"), h("button", { class: "primary", onclick: () => (last ? end() : go(at + 1)) }, s.next || "Next")));
  if (s?.shop) play();
  requestAnimationFrame(() => requestAnimationFrame(() => { if (on()) { place(); root.card.querySelector(".foot .primary").focus({ preventScroll: true }); } }));
}
export function end() {
  if (!on()) return;
  timers.forEach(clearTimeout);
  at = -1;
  root.hidden = true;
  Object.assign(app.state(), before, { toured: true });
  before = null;
  document.getElementById("side").inert = document.querySelector("main").inert = false;
  app.end();
}

function place(alone = false) {
  const found = STEPS[at]?.see ? [...document.querySelectorAll(STEPS[at].see)].filter((el) => el.getClientRects().length) : [];
  const seen = (STEPS[at]?.both ? found.filter((el) => el.closest(".panel") === found[0].closest(".panel")) : found).map((el) => el.getBoundingClientRect()).filter((r) => r.width && r.height);
  // Of several chats, the first one is enough to show what is meant.
  const list = STEPS[at]?.see?.startsWith(".panel") && (alone || !STEPS[at].both) ? seen.slice(0, 1) : seen;
  const W = innerWidth, H = innerHeight, gap = 16, c = root.card.getBoundingClientRect(), w = c.width, t = c.height;
  let x = (W - w) / 2, y = (H - t) / 2;
  root.spot.classList.toggle("none", !list.length);
  if (list.length) {
    const L = Math.max(4, Math.min(...list.map((r) => r.left)) - 6), T = Math.max(4, Math.min(...list.map((r) => r.top)) - 6);
    const R = Math.min(W - 4, Math.max(...list.map((r) => r.right)) + 6), B = Math.min(H - 4, Math.max(...list.map((r) => r.bottom)) + 6);
    Object.assign(root.spot.style, { left: `${L}px`, top: `${T}px`, width: `${R - L}px`, height: `${B - T}px` });
    const spots = [[Math.max(R + 2, Math.min(R + gap, W - w - 8)), T], [L - gap - w, T], [L, B + gap], [L, T - gap - t]].map(([a, b], i) => (i < 2 ? [a, Math.min(b, H - t - gap)] : [Math.max(gap, Math.min(a, W - w - gap)), b]));
    const free = spots.find(([a, b]) => a >= gap && b >= gap && a + w <= W - 8 && b + t <= H - gap);
    if (!free && list.length > 1 && STEPS[at].both) return place(true);
    // Nothing free around it: the card goes into the middle of it.
    [x, y] = free || [(L + R - w) / 2, (T + B - t) / 2];
  }
  Object.assign(root.card.style, { left: `${Math.round(Math.max(8, Math.min(x, W - w - 8)))}px`, top: `${Math.round(Math.max(8, Math.min(y, H - t - 8)))}px` });
}
addEventListener("keydown", (ev) => {
  if (!on() || ev.ctrlKey || ev.altKey) return;
  if (ev.key === "Escape") end();
  else if (ev.key === "ArrowRight" && at < STEPS.length - 1) go(at + 1);
  else if (ev.key === "ArrowLeft" && at > 0 && at < TOPICS) go(at - 1);
});

// ---------------------------------------------------------------- The workshop example

const CODE = 'const friends = ["Work", "Personal"];\n\nfunction hello(name) {\n  return `Hi ${name}!`; // say it nicely\n}\n\nfriends.map(hello);';
/** While the workshop is explained, sample critters play in it. */
export const actors = () => (STEPS[at]?.shop ? ["Work", "Personal", "Friend"].map((label, i) => ({ id: `tour-${i}`, label, color: COLORS[i], mood: "generating", real: true })) : null);
function play() {
  const scene = [[0, () => { shop.act("tour-0", "write", CODE); shop.act("tour-1", "read"); shop.act("tour-2", "run"); }], [4200, () => { shop.act("tour-0", "ok"); shop.act("tour-1", "rest"); }], [5200, () => { shop.act("tour-0", "rest"); shop.hand("tour-0", "tour-1"); }],
    [9500, () => { shop.act("tour-1", "write", `${CODE}\n\n// checked, works!`); shop.act("tour-2", "read"); }], [13000, () => { shop.act("tour-1", "talk"); shop.act("tour-2", "rest"); }], [14500, () => { shop.act("tour-1", "rest"); play(); }]];
  timers = scene.map(([ms, f]) => setTimeout(f, ms + 60));
}

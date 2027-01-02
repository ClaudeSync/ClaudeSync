// "Claude on this computer": a simple chat of its own (app style) or the real terminal, both run by the
// person's own Claude Code. Every step that changes something waits here for a yes.
import { h, icon, iconButton, post, draw, plural, clock, elapsed, ago } from "./dom.js";
import { select } from "./menu.js";
import { BYPASS, modeButton, modelButton, modelOf, modeName, readModels } from "./modes.js";
import { critter } from "./critter.js";
import { ALLOW, SERVER, serve, teamTool } from "./crew.js";
import { kindOf, preview, urlOf } from "./media.js";
import * as queue from "./queue.js";
import * as video from "./video.js";
import { follow } from "./stickies.js";
import { markdown, copyButton } from "./markdown.js";
import { cut } from "./phone.js";
import { Terminal } from "./xterm/xterm.js";
import { FitAddon } from "./xterm/fit.js";
import { WebLinksAddon } from "./xterm/links.js";

/** Filled in by app.js: state(), live, account(), changed(), save(), log(), notify(), pass(), turn(), scene(), openWeb(), and for live teams inTeam(), word(), teamCall(), noTeam(), shared(), look() for a picture or video, teamTasks(), wrote(), colorOf(), and planDone() for the task board, limit(), usage() and usageSign() for the usage limits. */
let app;
export const connect = (a) => { app = a; };

/** What Claude Code said about its sign-in, per account; "pc" is the sign-in this computer already had. */
const checks = new Map();
const pending = new Set();
export const folders = { known: [] };

export const uuid = () => crypto.randomUUID();
const homeOf = (p) => ({ account: p.acct, own: app.account(p.acct).code?.own !== false });
const partOf = (p) => ({ ...homeOf(p), folder: p.folder, session: p.session, mode: p.mode, model: p.model, effort: p.effort || "" });
const baseName = (path) => path.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || path;
const code = (p) => app.live.get(p.id)?.code;

export function recheck(acct) {
  const a = app.account(acct);
  for (const own of a.code ? [a.code.own] : [false]) {
    const key = own ? acct : "pc";
    checks.delete(key);
    pending.add(key);
    post("check", { account: acct, own });
  }
}
export function checked({ account, own, state }) {
  const key = own ? account : "pc";
  pending.delete(key);
  checks.set(key, state);
  app.changed();
}
/** Which page a panel shows: checking, install, signin or ready. */
function stage(p) {
  if (p.kind === "read") return "ready";
  const a = app.account(p.acct), key = a.code ? (a.code.own ? p.acct : "pc") : "pc";
  const c = checks.get(key);
  if (!c) { if (!pending.has(key)) recheck(p.acct); return "checking"; }
  if (!c.found) return "install";
  return a.code && c.signed ? "ready" : "signin";
}
export const usable = (p) => p.kind === "code" && p.style !== "term" && stage(p) === "ready";
/** Two accounts can share the sign-in that this PC already had. */
export const signKey = (a) => (a.code ? (a.code.own ? a.id : "pc") : "");
export const planOf = (a) => { const c = a.code && checks.get(a.code.own ? a.id : "pc"); return c?.signed ? c : null; };

// ---------------------------------------------------------------- One panel

export function build(p, e) {
  const c = app.live.get(p.id).code = { run: 0, on: false, task: "chat", cards: new Map(), asks: new Map(), refused: new Set(), text: null, last: null, talk: [], images: [], files: [], view: null, loaded: false, next: null,
    helpers: new Map(), sub: null, asked: new Map(), team: false, trail: [], step: "", plan: [], writes: new Map(), kept: new Map(), videos: new Map(), sending: null, paused: false, soon: false, followed: false, free: false, renew: false, helped: false, said: "" };
  e.card = h("div", { class: "stage" });
  e.termStrip = h("div", { class: "strip" });
  e.termBox = h("div", { class: "term" });
  e.termPane = h("div", { class: "termpane" }, e.termStrip, e.termBox);
  e.msgs = h("div", { class: "msgs", tabindex: -1 });
  e.inner = h("div", { class: "inner" });
  e.hello = h("div", { class: "hello" });
  e.msgs.append(e.hello, e.inner);
  e.subs = h("div", { class: "subs", role: "tablist", "aria-label": "This chat and its helpers" });
  e.lane = h("div", { class: "lane" });
  e.subFoot = h("div", { class: "strip readfoot" });
  e.input = h("textarea", { rows: 1, placeholder: "Message Claude", "aria-label": `Message ${app.account(p.acct).label}`, value: p.draft,
    oninput: () => { p.draft = e.input.value; grow(e); drawFoot(p); app.save(); },
    onkeydown: (ev) => { if (ev.key === "Enter" && !ev.shiftKey && !ev.isComposing) { ev.preventDefault(); submit(p, ev.ctrlKey); } },
    onpaste: (ev) => { const files = [...(ev.clipboardData?.items || [])].filter((x) => x.kind === "file").map((x) => x.getAsFile()).filter((f) => f && /^(image|video)\//.test(f.type)); if (files.length) { ev.preventDefault(); take(p, files); } } });
  e.extras = h("div", { class: "extras" });
  e.foot = h("div", { class: "foot" });
  e.plan = h("div", { class: "progress" });
  e.queue = h("div", { class: "queue", "aria-label": "Messages for later" });
  e.box = h("div", { class: "cbox" }, e.extras, e.input, e.foot);
  e.readFoot = h("div", { class: "strip readfoot" });
  e.chat = h("div", { class: "chat" }, e.subs, e.msgs, e.lane, h("div", { class: "under" }, e.plan, e.queue, e.box, e.readFoot, e.subFoot));
  e.code = h("div", { class: "cc" }, e.card, e.termPane, e.chat);
  new ResizeObserver(() => fit(p)).observe(e.termBox);
  e.msgs.addEventListener("scroll", () => { c.away = e.msgs.scrollHeight - e.msgs.scrollTop - e.msgs.clientHeight > 60; });
  return e.code;
}
export function grow(e) {
  if (!e.input.offsetParent) return;
  e.input.style.height = "auto";
  e.input.style.height = `${Math.min(e.input.scrollHeight, 190)}px`;
}

export function drawChat(p, l) {
  const e = l.els, c = l.code, at = stage(p), a = app.account(p.acct);
  const tool = c.task !== "chat";
  const terminal = tool || (p.kind === "code" && p.style === "term" && p.begun && at === "ready");
  const page = tool ? "" : at !== "ready" ? at : p.style === "term" && !p.begun && p.kind === "code" ? "begin" : "";
  e.card.hidden = !page;
  e.termPane.hidden = !terminal;
  e.chat.hidden = !!page || terminal;
  e.code.style.setProperty("--zoom", p.zoom);
  if (page) draw(e.card, [page, a, checks.get("pc"), checks.get(a.id), p.folder, folders.known], () => stages[page](p, a));
  if (at !== "ready" && l.status !== "generating") l.status = at === "checking" ? "loading" : "signedout";
  else if (["loading", "signedout"].includes(l.status)) l.status = "ready";
  if (terminal) {
    drawStrip(p, c, e, a);
    if (!tool && !c.on && !c.over) startTerm(p, "chat");
  } else if (!page) {
    if (!c.loaded) load(p, c);
    const empty = p.kind === "code" && !p.begun && !e.inner.childElementCount;
    e.hello.hidden = !empty;
    const past = empty ? app.past(p) : [];
    if (empty) draw(e.hello, [app.state().me.name, a.color, p.folder, folders.known, past, p.mode], () => hello(p, a, past));
    drawSubs(p, l, a);
    e.box.hidden = p.kind === "read" || !!c.sub;
    drawProgress(p, c, e);
    drawQueue(p, l);
    e.readFoot.hidden = p.kind !== "read";
    if (p.kind === "read") draw(e.readFoot, [p.chat], () => [h("p", {}, "Brought in from your claude.ai export."),
      h("button", { class: "soft", onclick: () => app.openWeb(p.acct, `https://claude.ai/chat/${p.chat}`) }, "Open on claude.ai"),
      h("button", { class: "primary", onclick: () => carryOn(p) }, "Continue on this computer")]);
    drawFoot(p);
  }
}

// ---------------------------------------------------------------- Before the first message

const card = (a, mood, title, ...rest) => [critter(a.color, mood, 72), h("h3", {}, title), ...rest];
const stages = {
  checking: (p, a) => card(a, "generating", "Looking for Claude Code…"),
  install: (p, a) => card(a, "ready", "One thing to install first",
    h("p", {}, "Claude on this computer runs on Claude Code, Anthropic's own free program. Using it takes a Pro, Max, Team or Enterprise plan. With a Free account, use the claude.ai window instead."),
    h("button", { class: "primary", onclick: () => startTerm(p, "install") }, "Install Claude Code"),
    h("button", { class: "link", onclick: () => recheck(p.acct) }, "I have it already, look again")),
  signin(p, a) {
    const pc = checks.get("pc"), own = a.code?.own && checks.get(a.id);
    const taken = app.state().accounts.find((x) => x !== a && x.code && !x.code.own);
    const plan = (c) => (c.plan ? ` (${c.plan[0].toUpperCase()}${c.plan.slice(1)})` : "");
    const mine = () => { a.code = { own: true }; app.changed(); startTerm(p, "login"); };
    return card(a, "signedout", `Sign in for ${a.label}`,
      h("p", {}, "Claude's own sign-in opens in your browser. ClaudeSync never sees your password or keys. This needs a Pro, Max, Team or Enterprise plan."),
      own?.error && h("p", { class: "err" }, own.error),
      pc?.signed && !taken && h("button", { class: "primary", onclick: () => { a.code = { own: false }; app.changed(); } }, `Use ${pc.email || "the account"}${plan(pc)}, already on this PC`),
      h("button", { class: pc?.signed && !taken ? "soft" : "primary", onclick: mine }, pc?.signed ? "Sign in with another account" : "Sign in"),
      h("button", { class: "link", onclick: () => app.openWeb(p.acct) }, "I have a Free account"));
  },
  begin: (p, a) => card(a, "ready", "Claude's terminal", folderPicker(p),
    h("p", {}, "The real Claude Code, in the folder you choose."),
    h("button", { class: "primary", onclick: () => begin(p) }, "Start")),
};
function folderPicker(p) {
  const recent = (app.state().folders || []).filter((f) => !folders.known.includes(f)).slice(0, 5);
  const all = [...new Set([p.folder, ...folders.known, ...recent].filter(Boolean))];
  return h("label", { class: "folder" }, icon("folder"), h("span", {}, "Works in"), select("Folder Claude works in", [...all.map((f) => [f, baseName(f)]), ["?", "Choose another folder…"]], p.folder,
    (v) => { if (v === "?") { post("pick", { id: p.id, what: "folder", folder: p.folder || null }); app.redraw(p); } else setFolder(p, v); }));
}
export function setFolder(p, folder) {
  p.folder = folder;
  const s = app.state();
  s.folders = [folder, ...(s.folders || []).filter((f) => f !== folder)].slice(0, 12);
  app.changed();
}
/** What a new chat of this account starts with: what was chosen last. Working without any check is never carried over. */
export function defaults(acct) {
  const last = app.account(acct)?.pick || {};
  return { mode: ["acceptEdits", "auto"].includes(last.mode) ? last.mode : "default", model: last.model || "", effort: last.effort || "" };
}
const IDEAS = ["What is in this folder?", "Tidy up this folder: suggest a plan first", "Build me a small web page"];
function hello(p, a, past) {
  const hour = new Date().getHours(), name = app.state().me.name;
  const greeting = hour < 5 ? "Up late" : hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
  return [critter(a.color, "ready", 64), h("h3", {}, name ? `${greeting}, ${name}` : greeting), folderPicker(p),
    h("p", {}, `Claude can read this folder. ${{ default: "It asks before it changes files or runs commands.", plan: "It plans first and changes nothing yet.", acceptEdits: "It changes files by itself, and asks before most commands.", auto: "It changes files and runs commands by itself, with a safety check.", [BYPASS]: "It changes files and runs commands without any check.", dontAsk: "It never asks, and skips what is not allowed." }[p.mode]} Pick only folders you trust.`),
    h("div", { class: "ideas" }, IDEAS.map((t) => h("button", { class: "soft", onclick: () => { p.draft = t; app.refill(true); focus(p); } }, t))),
    h("div", { class: "earlier" }, h("div", { class: "earlier-head" }, h("h4", {}, past.length ? "Your earlier chats" : "No earlier chats yet"), h("button", { class: "link", onclick: () => app.allPast(p) }, past.length ? "Show all" : "Bring in chats from claude.ai")),
      past.map((x) => h("button", { class: "chatrow", color: a.color, title: x.title, onclick: () => app.openPast(x, p) }, icon(x.icon), h("span", {}, x.title), h("small", {}, ago(x.at)))))];
}
function begin(p) {
  p.begun = true;
  if (!p.title) p.title = baseName(p.folder);
  setFolder(p, p.folder);
}

// ---------------------------------------------------------------- Progress and queue

const RING = 2 * Math.PI * 6;
/** Claude's own list for the work at hand, above the message box, as in Claude's app. In a live team without one, the team's tasks. */
function drawProgress(p, c, e) {
  const own = todoOf(p), team = own.length ? [] : app.teamTasks(p.id), plan = own.length ? own : team, open = app.state().progress !== false;
  e.plan.hidden = !plan.length || e.box.hidden;
  draw(e.plan, [plan.map((t) => [t.title, t.state, t.who]), open, team.length > 0], () => {
    if (!plan.length) return null;
    const { done, all, now } = queue.progress(plan), over = done === all;
    const ring = h("span", { class: "dial" });
    ring.innerHTML = `<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6"/><circle class="fill" cx="8" cy="8" r="6" stroke-dasharray="${(done / all) * RING} ${RING}" transform="rotate(-90 8 8)"/></svg>`;
    return [h("button", { type: "button", class: "phase", "aria-expanded": String(open), title: open ? "Hide the steps" : "Show the steps", onclick: () => { app.state().progress = !open; app.changed(); } },
      ring, h("span", { class: "now" }, over ? "All steps done" : now), h("small", {}, `${team.length ? "Team, " : ""}${done} of ${all}`), icon("open")),
      open && h("ul", {}, plan.map((t) => h("li", { class: t.state }, h("span", { class: "dot" }, t.state === "done" ? icon("check") : null), h("span", {}, t.title), t.who && h("small", {}, t.who))))];
  });
  // The step that Claude is at stays in view, without moving anything else.
  const list = e.plan.querySelector("ul"), at = list?.querySelector(".doing");
  if (at && list._at !== at) { list._at = at; list.scrollTop = at.offsetTop - list.offsetTop - 40; }
}
function drawQueue(p, l) {
  const c = l.code, e = l.els, list = p.queue || [], busy = working_(p, l), team = app.inTeam(p.id);
  e.queue.hidden = !list.length || e.box.hidden;
  draw(e.queue, [list, busy, c.paused, team, [...c.kept.keys()]], () => list.length > 0 && [h("p", {}, icon("queue"), queue.words(list.length, { busy, paused: c.paused, team })),
    ...list.map((q) => h("div", { class: "later" }, h("span", { class: "text", title: q.text }, q.text || "Without words"),
      (q.files?.length > 0 || q.pics > 0) && h("small", {}, [q.files?.length && plural(q.files.length, "file"), q.pics && (c.kept.has(q.id) ? plural(q.pics, "picture") : `${plural(q.pics, "picture")} not kept`)].filter(Boolean).join(", ")),
      h("button", { type: "button", class: "text", title: busy ? "Claude reads it before its next step" : "Send it now", onclick: () => sendQueued(p, q.id) }, "Send now"),
      iconButton("edit", "Change it", () => editQueued(p, q.id)), iconButton("trash", "Throw it away", () => { queue.take(p, c.kept, q.id); app.changed(); })))]);
}
/** Whether a new message would come in the middle of something. */
const working_ = (p, l) => l.status === "generating" || !!l.code.next;
function editQueued(p, id) {
  const c = code(p), q = queue.take(p, c.kept, id);
  if (!q) return;
  p.draft = [p.draft.trim(), q.text].filter(Boolean).join("\n\n");
  c.files = [...new Set([...c.files, ...q.files])];
  c.images = [...c.images, ...q.images];
  app.refill(true);
  grow(app.live.get(p.id).els);
  app.changed();
  focus(p);
}
export function sendQueued(p, id, again = () => sendQueued(p, id)) {
  const l = app.live.get(p.id), c = l.code, waits = (p.queue || []).find((q) => q.id === id);
  if (!waits) return false;
  if (!seen(p, { files: waits.files || [], images: c.kept.get(id) || [] }, again)) return true;
  const q = queue.take(p, c.kept, id);
  // Nothing is left of it if its only video could not be read.
  q.images = q.images.filter((i) => i.src);
  if (!q.text && !q.files.length && !q.images.length) { app.changed(); return true; }
  // The parts are taken out while they are sent, and what is in the message box stays there.
  const parts = { files: q.files, images: q.images };
  const ok = app.inTeam(p.id) && q.text && !q.files.length && !q.images.length ? app.word(p, q.text) : working_(p, l) || app.inTeam(p.id) ? followUp(p, q.text, parts) : say(p, q.text, parts);
  if (!ok) queue.back(p, c.kept, q);
  app.changed();
  return ok;
}
export const dropQueued = (p, id) => { const q = queue.take(p, code(p).kept, id); app.changed(); return !!q; };
/** After a stop or a failure, the queue waits until the person sends something again. */
export const held = (p, on) => { const c = code(p); if (c) c.paused = on; };
/** The next message in the row goes out, once Claude is really done. After a stop or a limit nothing starts by itself. */
export function goOn(p) {
  const l = app.live.get(p.id), c = l?.code;
  if (!c || !p.queue?.length || c.paused || app.inTeam(p.id) || !usable(p) || busy(p)) return false;
  return sendQueued(p, p.queue[0].id, () => goOn(p));
}
/** A message that came while Claude Code was being started anew goes out once the chat is there again. */
function soon(p) {
  const c = code(p);
  if (!c?.soon || c.next) return;
  c.soon = false;
  goOn(p);
}
/** For a message that is to wait until Claude is done. */
export function later(p, text, parts = code(p)) {
  const c = code(p);
  queue.add(p, c.kept, { id: uuid(), text, files: parts.files, images: parts.images });
  // What was on hold has been sent or thrown away meanwhile: this is a new row.
  if (p.queue.length === 1) c.paused = false;
  if (c.next) c.soon = true;
  Object.assign(parts, { files: [], images: [] });
  app.changed();
  return true;
}
/** A message in the middle of the work. Claude Code gives it to the model before its next step, or starts anew with it
    if the work was just finished. */
export function followUp(p, text, parts = code(p)) {
  const l = app.live.get(p.id), c = l?.code;
  if (!c || c.next || !usable(p)) return false;
  if (l.status === "generating") c.followed = true;
  return tell(p, text, true, parts);
}

// ---------------------------------------------------------------- Input

function drawFoot(p) {
  const l = app.live.get(p.id), e = l.els, c = l.code, a = app.account(p.acct), busy = l.status === "generating";
  const empty = !p.draft.trim() && !c.images.length && !c.files.length;
  const clips = c.files.filter((f) => kindOf(f) === "video").map((f) => videoOf(p, f)), about = (v) => h("small", {}, v.busy ? "Reading…" : v.clip ? `${video.clock(v.clip.length)}, Claude sees ${v.clip.count} moments of it` : "Claude cannot see it");
  draw(e.extras, [p.carry?.title, c.files, c.images.map((i) => [i.id, !!i.busy]), clips.map((v) => v.busy), !!c.sending], () => [
    p.carry && h("span", { class: "tag" }, icon("chat"), h("span", {}, `Goes on from: ${p.carry.title}`), iconButton("close", "Do not send the earlier chat along", () => { p.carry = null; app.changed(); })),
    ...c.files.map((f) => h("span", { class: `tag ${kindOf(f) ? "pic" : ""}`, title: f }, kindOf(f) ? preview({ path: f }, app.look) : icon("file"), !kindOf(f) && h("span", {}, baseName(f)), kindOf(f) === "video" && about(videoOf(p, f)), iconButton("close", `Remove ${baseName(f)}`, () => { c.files = c.files.filter((x) => x !== f); drawFoot(p); }))),
    ...c.images.map((i) => h("span", { class: "tag pic" }, i.src ? preview({ src: i.src, name: i.name || "Pasted picture" }, app.look) : icon("play"), i.name && h("span", {}, i.name), i.name && about(i), iconButton("close", i.name ? `Remove ${i.name}` : "Remove picture", () => { c.images = c.images.filter((x) => x !== i); drawFoot(p); }))),
    c.sending && h("span", { class: "tag" }, "Goes out as soon as the video is read")]);
  // Claude takes messages while it works, too. With something written, there is a button for each way to send it.
  const halt = busy || (l.helping > 0 && empty), team = app.inTeam(p.id);
  e.input.placeholder = busy ? "Add something while Claude works" : "Message Claude";
  draw(e.foot, [halt, busy, team, empty, p.mode, p.model, p.effort, p.begun && p.folder, a.models, app.usageSign(p)], () => [
    iconButton("plus", "Add files", () => post("pick", { id: p.id, what: "files", folder: p.folder || null })),
    modeButton(p, a, (v) => setMode(p, v)),
    p.begun && h("button", { class: "text opt", title: `Open ${p.folder}`, onclick: () => post("open_folder", { path: p.folder }) }, icon("folder"), h("span", {}, baseName(p.folder))),
    h("span", { class: "grow" }),
    modelButton(p, a, (v) => setModel(p, v), (v) => setEffort(p, v)),
    app.usage(p),
    halt && iconButton("stop", "Stop", () => stop(p), "go halt"),
    busy && !empty && !team && h("button", { type: "button", class: "soft wait", title: "Claude gets it when it is done (Ctrl+Enter)", onclick: () => submit(p, true) }, "Queue"),
    (!halt || !empty) && h("button", { type: "button", class: "icon go", title: busy ? "Send now, Claude reads it before its next step (Enter)" : "Send (Enter)", "aria-label": "Send", disabled: empty, onclick: () => submit(p) }, icon("send"))]);
}
const choose = (p, what) => { const a = app.account(p.acct); a.pick = { ...a.pick, ...what }; };
export function setMode(p, mode, sure) {
  if (mode === p.mode) return;
  if (mode === BYPASS && app.shared(p.id)) return app.notify("Not while a friend's Claudes are in the team. What they write could make this one do something nobody has checked.", true);
  if (mode === BYPASS && !sure) return app.bypass(p);
  const c = code(p), before = p.mode;
  p.mode = mode;
  if (mode !== BYPASS) choose(p, { mode });
  // Claude Code only drops its checks in a chat that was started for it, so it starts anew with the next message.
  if (c) c.renew = mode === BYPASS && c.on && !c.free;
  if (c?.on && !c.renew) request(p, { subtype: "set_permission_mode", mode }, (error) => {
    p.mode = before;
    app.notify(mode === "auto" ? `Auto is not available for ${app.account(p.acct).label} right now. This chat stays on “${modeName(before)}”. ${error}` : error, true);
  });
  app.changed();
}
export function setModel(p, model) {
  const a = app.account(p.acct), before = { model: p.model, effort: p.effort, mode: p.mode };
  p.model = model === "default" ? "" : model;
  const now = modelOf(p, a);
  choose(p, { model: p.model });
  if (code(p)?.on) request(p, { subtype: "set_model", model }, (error) => {
    // In a running chat, Claude Code tries a model out before it takes it.
    if (p.model !== (model === "default" ? "" : model)) return;
    p.model = before.model;
    choose(p, { model: p.model });
    if (before.effort !== p.effort && !p.effort) setEffort(p, before.effort);
    if (before.mode === "auto" && p.mode === "default") setMode(p, "auto");
    app.notify(/not.?found|not exist|access/i.test(error) ? `${now.name} is not available for ${a.label}. This chat stays with ${modelOf(p, a).name}.` : error, true);
    app.changed();
  });
  if (p.effort && !now.efforts.includes(p.effort)) setEffort(p, "");
  if (p.mode === "auto" && !now.auto) { setMode(p, "default"); app.notify(`${now.name} has no Auto, so this chat asks first again.`); }
  app.changed();
}
export function setEffort(p, effort) {
  const before = p.effort;
  p.effort = effort;
  choose(p, { effort });
  if (code(p)?.on) request(p, { subtype: "apply_flag_settings", settings: { effortLevel: effort || null } }, (error) => { p.effort = before; app.notify(error, true); });
  app.changed();
}
/** Asks Claude Code for a change, and takes it back if it says no. */
function request(p, what, undo, ok) {
  const id = uuid();
  code(p).asked.set(id, { what: what.subtype, undo, ok });
  post("say", { id: p.id, message: { type: "control_request", request_id: id, request: what } });
}
const control = (p, request) => post("say", { id: p.id, message: { type: "control_request", request_id: uuid(), request } });

/** Pictures and videos that were pasted or dropped. The page is not told where such a file is, so it takes what is in it. */
export function take(p, files) {
  const c = code(p);
  if (!c || !usable(p)) return;
  for (const file of files) {
    if (/^video\//.test(file.type) || kindOf(file.name) === "video") {
      const v = { id: uuid(), type: "image/jpeg", src: "", name: video.plain(file.name || "Video"), clip: null, busy: true };
      v.ready = video.readFile(file).then((clip) => { v.clip = clip; v.src = clip.sheets[0]; }, () => { c.images = c.images.filter((x) => x !== v); app.notify(`ClaudeSync cannot read ${v.name}. Save it as an MP4 with H.264, or send it from the iPhone app.`, true); }).then(() => { v.busy = false; if (app.live.get(p.id)) drawFoot(p); });
      c.images.push(v);
    } else if (!/^image\/(png|jpeg|gif|webp)$/.test(file.type)) app.notify("Only pictures and videos can be dropped here. Add other files with the plus.", true);
    else if (file.size > 5e6) app.notify("That picture is larger than 5 MB. Add it as a file instead.", true);
    else {
      const reader = new FileReader();
      reader.onload = () => { c.images.push({ id: uuid(), type: file.type, src: reader.result }); drawFoot(p); };
      reader.readAsDataURL(file);
    }
  }
  drawFoot(p);
}
/** What Claude gets to see of a video file: { busy, clip, ready }. It is read once, as soon as the file is added. */
function videoOf(p, f) {
  const c = code(p);
  let v = c.videos.get(f);
  if (!v) {
    c.videos.set(f, (v = { busy: true, clip: null }));
    v.ready = video.read(urlOf(f), baseName(f)).then((clip) => { v.clip = clip; }, () => app.notify(`ClaudeSync cannot read ${baseName(f)}, so Claude only gets the file. To let Claude see it, save it as an MP4 with H.264, or send it from the iPhone app.`, true)).then(() => { v.busy = false; if (app.live.get(p.id)) drawFoot(p); });
  }
  return v;
}
/** True if all videos of a message have been read. Otherwise `then` runs when they are. */
function seen(p, parts, then) {
  const open = [...parts.files.filter((f) => kindOf(f) === "video").map((f) => videoOf(p, f)), ...parts.images].filter((x) => x.busy);
  if (open.length) Promise.all(open.map((x) => x.ready)).then(() => { if (app.live.get(p.id)) then(); });
  return !open.length;
}
export function picked({ id, what, paths }) {
  const p = app.panel(id), c = p && code(p);
  if (!c || !paths.length) return;
  if (what === "folder") setFolder(p, paths[0]);
  else { c.files = [...new Set([...c.files, ...paths])]; drawFoot(p); }
}
/** Sends what is in the message box. With `wait` it is for after the work at hand. */
function submit(p, wait = false) {
  const text = p.draft.trim(), c = code(p), l = app.live.get(p.id);
  if (!text && !c.images.length && !c.files.length) return;
  // A message for later takes its videos along; they only have to be read when it goes out.
  const row = working_(p, l) && (wait || c.next);
  if (!row && !(app.inTeam(p.id) && text) && !seen(p, c, () => { const s = c.sending; c.sending = null; if (s) submit(p, s.wait); drawFoot(p); })) { c.sending = { wait }; return drawFoot(p); }
  if (app.inTeam(p.id) && text ? app.word(p, text) : !working_(p, l) ? say(p, text) : wait || c.next ? later(p, text) : followUp(p, text)) { p.draft = ""; app.refill(true); grow(app.live.get(p.id).els); app.changed(); }
}
const plain = (s) => s.replace(/["<>\r\n]+/g, " ").trim().slice(0, 80);

/** Sends a message to Claude Code, which is made for being used by other programs. */
export function say(p, text, parts = code(p)) {
  const l = app.live.get(p.id), c = l?.code;
  if (!c || l.status === "generating" || p.kind !== "code") return false;
  if (stage(p) !== "ready") { app.notify(`${app.account(p.acct).label}: finish setting up Claude Code first.`, true); return false; }
  if (p.style === "term") return typeInto(p, text);
  if (c.next) return false;
  if (anew(p, c, () => say(p, text, parts))) return true;
  const { full, content, pictures } = compose(p, parts, text);
  if (!p.begun) { p.begun = true; setFolder(p, p.folder); }
  c.loaded = true;
  if (!p.title) p.title = headline(text) || "New chat";
  bubble(p, l, full, pictures);
  forget(p, parts);
  transmit(p, l, content);
  app.log(p, "Message sent");
  app.sent(p, text);
  return true;
}
/** Claude Code only drops its checks when it starts anew. Then the message waits for that. */
function anew(p, c, then) {
  if (!c.renew || !c.on) return false;
  c.renew = false;
  c.next = () => { then(); app.changed(); };
  c.stopped = true;
  post("stop", { id: p.id });
  return true;
}
/** The text with everything that goes along: an earlier chat, files and pictures. */
function compose(p, c, text) {
  let full = text;
  if (p.carry) full = `<earlier_chat title="${plain(p.carry.title)}">\n${p.carry.text}\n</earlier_chat>\n\n${text}`;
  if (c.files.length) full += `${full ? "\n\n" : ""}${c.files.map((f) => `@"${f}"`).join("\n")}`;
  const plainOnes = c.images.filter((i) => i.src && !i.clip).map((i) => i.src), clips = [...c.files.map((f) => code(p).videos.get(f)), ...c.images].map((v) => v?.clip).filter(Boolean);
  if (clips.length) full += `${full ? "\n\n" : ""}${video.words(clips, plainOnes.length)}`;
  const pictures = [...plainOnes, ...clips.flatMap((x) => x.sheets)];
  const content = [...pictures.map((src) => ({ type: "image", source: { type: "base64", media_type: src.slice(5, src.indexOf(";")), data: src.split(",")[1] } })), ...(full ? [{ type: "text", text: full }] : [])];
  return { full, content, pictures };
}
function forget(p, c) { p.carry = null; c.files.forEach((f) => code(p).videos.delete(f)); c.images = []; c.files = []; }
function transmit(p, l, content, more = {}) {
  const c = l.code;
  ensure(p, c);
  equip(p, c);
  post("say", { id: p.id, message: { type: "user", message: { role: "user", content }, ...more } });
  if (l.status === "generating") return;
  c.step = "";
  if (c.plan.length && c.plan.every((t) => t.state === "done")) { app.planDone(p, c.plan); c.plan = []; }
  Object.assign(l, { status: "generating", since: Date.now(), waiting: false });
  clearTimeout(c.settle);
  Object.assign(c, { stopped: false, failed: false, away: false, steps: 0, helped: l.helping > 0, halt: 0, hushed: false, said: "", sub: null, paused: false, followed: false });
  working(p, l, "Thinking…");
  app.scene(p, "think");
}
/** A message in a live team. Unlike say(), it also reaches a Claude that is at work: Claude Code gives it to the model
    before the next step. Without `mine` it is marked as not coming from the person, so it can never pass for their word. */
export function tell(p, text, mine, parts = code(p)) {
  const l = app.live.get(p.id), c = l?.code;
  if (!c || !usable(p)) return false;
  if (c.next) { const first = c.next; c.next = () => { first(); tell(p, text, mine, parts); }; return true; }
  const free = l.status !== "generating";
  if (mine && free) return say(p, text, parts);
  if (free && anew(p, c, () => tell(p, text, mine, parts))) return true;
  const { full, content, pictures } = mine ? compose(p, parts, text) : { full: text, content: [{ type: "text", text }], pictures: [] };
  bubble(p, l, full, pictures);
  if (mine) forget(p, parts);
  transmit(p, l, content, { ...(mine ? {} : { isSynthetic: true }), ...(free ? {} : { priority: "next" }) });
  if (mine) app.sent(p, text, true);
  return true;
}
/** A Claude in a live team gets the team's tools, over the connection that is there anyway. */
function equip(p, c) {
  if (c.team || !app.inTeam(p.id)) return;
  c.team = true;
  request(p, { subtype: "mcp_set_servers", servers: { [SERVER]: { type: "sdk", name: SERVER } } }, () => { c.team = false; app.noTeam(p); });
  request(p, { subtype: "apply_flag_settings", settings: { permissions: { allow: ALLOW } } }, () => {});
}
export const busy = (p) => { const l = app.live.get(p?.id); return !!l && (l.status === "generating" || l.helping > 0 || !!l.code?.next); };
/** Asks the Claude Code of this chat how much of the limits is used. False if it does not run. */
export function askUsage(p, then) {
  if (p.kind !== "code" || p.style === "term" || !code(p)?.on) return false;
  // Without the look through old chats, and without holding up what the person sends next.
  request(p, { subtype: "get_usage", skip_behaviors: true, detached: true }, () => then({ old: true }), then);
  return true;
}
/** The to-do list that this Claude keeps for itself. In a chat that was only opened to read, nothing is planned any more. */
export const todoOf = (p) => { const c = app.live.get(p.id)?.code; return c?.on && p.style !== "term" ? c.plan : []; };
function track(p, l, b, old) {
  if (l.main) return;
  const { plan, gone } = follow(l.code.plan, b);
  l.code.plan = plan;
  if (gone.length && !old) app.planDone(p, gone);
}
/** What teammates can see of a chat: its state, its latest steps and its last words. */
export function doing(p) {
  const l = app.live.get(p?.id), c = l?.code;
  return c ? { state: l.waiting ? "waits" : "", step: c.step, steps: c.trail.slice(-8), said: c.talk.findLast(([who]) => who === "Claude")?.[1] || "" } : {};
}
function headline(text) { const t = readPrompt(text); return (t.kind === "text" ? t.text || t.clips?.[0]?.name || "" : t.title || "").trim().split("\n")[0].slice(0, 70); }
function ensure(p, c) {
  if (c.on) return;
  c.on = true;
  c.free = p.mode === BYPASS;
  c.renew = c.team = false;
  c.asked.clear();
  c.run++;
  post("start", { id: p.id, run: c.run, ...partOf(p) });
  post("say", { id: p.id, message: { type: "control_request", request_id: "hello", request: { subtype: "initialize" } } });
}
export function stop(p) {
  const l = app.live.get(p.id), c = l.code;
  closeAsks(p, l);
  if (l.status === "generating") { c.stopped = true; control(p, { subtype: "interrupt" }); }
  // Claude Code would now start an answer about each of the stopped helpers, or about what a teammate wrote. That has to stop as well.
  if (l.helping > 0 || c.team || c.followed) c.halt = Date.now() + 10000;
  for (const x of c.helpers.values()) stopHelper(p, x);
  app.redraw(p);
}

// ---------------------------------------------------------------- Messages

/** Finds out what one stored or sent prompt is: the person's words, a command, or a note from the program. */
export function readPrompt(text) {
  let carry = null, m;
  if ((m = text.match(/^<earlier_chat title="([^"]*)">[^]*?<\/earlier_chat>\s*/))) { carry = m[1]; text = text.slice(m[0].length); }
  if ((m = text.match(/^<team_turn round="(\d+)" rounds="(\d+)" from="([^"]*)" goal="([^"]*)">([^]*)<\/team_turn>\s*$/))) return { kind: "team", round: m[1], rounds: m[2], from: m[3], title: `Team: ${m[4]}`, text: m[5].trim() };
  if ((m = text.match(/^<team_start goal="([^"]*)" as="(\w+)">([^]*?)<\/team_start>/))) return { kind: "start", lead: m[2] === "lead", title: `Team: ${m[1]}`, goal: m[1], text: m[3].trim() };
  if ((m = text.match(/^<team_message from="([^"]*)">([^]*)<\/team_message>\s*$/))) return { kind: "letter", from: m[1], text: m[2].trim() };
  if ((m = text.match(/^<team_note>([^]*)<\/team_note>\s*$/))) return { kind: "notice", text: m[1].trim() };
  if ((m = text.match(/^<team_word to="[^"]*">([^]*?)<\/team_word>/))) return { kind: "text", text: m[1].trim(), team: true, carry };
  if ((m = text.match(/<command-name>([^<]*)<\/command-name>[^]*?(?:<command-args>([^<]*)<\/command-args>)?/))) return { kind: "text", text: `${m[1]} ${text.match(/<command-args>([^<]*)</)?.[1] || ""}`.trim() };
  if ((m = text.match(/^<local-command-(?:stdout|stderr)>([^]*)<\/local-command/))) return { kind: "note", text: m[1].replace(/\x1b\[[\d;]*m/g, "").trim() };
  if (/^\[Request interrupted/.test(text)) return { kind: "note", text: "Stopped" };
  text = text.replace(/<system-reminder>[^]*?<\/system-reminder>/g, "").trim();
  if (/^<[a-z-]+>/.test(text) && !carry) return { kind: "none", text: "" };
  const { text: words, clips } = video.split(text);
  return { kind: "text", text: words, clips, carry };
}
/** `model` tells the phone what this part of the page says. */
function put(l, el, model) {
  const e = l.els;
  if (model) el._m = model;
  if (l.code.work && el !== l.code.work) e.inner.insertBefore(el, l.code.work); else e.inner.append(el);
  // Pictures only take up their room once they are there.
  for (const x of el.querySelectorAll?.(".shot > img, .shot > video") || []) x.addEventListener(x.localName === "img" ? "load" : "loadedmetadata", () => { if (!l.code.away) e.msgs.scrollTop = e.msgs.scrollHeight; }, { once: true });
  if (!l.code.away) e.msgs.scrollTop = e.msgs.scrollHeight;
  return el;
}
const noted = (text, cls = "") => Object.assign(h("div", { class: `note ${cls}` }, text), { _m: () => ({ k: "n", text, team: cls === "team" }) });
const note = (l, text, cls = "") => text && put(l, noted(text, cls));

function bubble(p, l, text, pictures = [], names = []) {
  const m = readPrompt(text), c = l.code;
  if (l.main && m.kind === "text" && m.text) return put(l, h("div", { class: "u task" }, h("small", {}, "The task Claude gave it"), h("div", {}, m.text)), () => ({ k: "u", task: true, text: cut(m.text) }));
  if (m.kind === "none" || (!m.text && !pictures.length && !names.length && !m.carry)) return;
  if (m.kind === "note") return note(l, m.text);
  if (m.kind === "notice") return note(l, m.text, "team");
  if (l.status !== "generating") finishTurn(p, l);
  c.talk.push([m.from && m.kind === "letter" ? m.from : "Me", m.text]);
  if (m.kind === "letter") {
    const color = app.colorOf(m.from);
    return put(l, h("div", { class: "u letter", color }, h("small", {}, critter(color, "ready", 18), `${m.from} says`), h("div", { class: "md" }, markdown(m.text))), () => ({ k: "l", from: m.from, color, text: cut(m.text) }));
  }
  if (m.kind === "start") return put(l, h("details", { class: "u team" }, h("summary", {}, m.title, h("span", { class: "muted" }, m.lead ? " · leads the team" : " · in the team")), h("div", { class: "md" }, markdown(m.text))), () => ({ k: "d", title: m.title, sub: m.lead ? "leads the team" : "in the team", text: cut(m.text) }));
  if (m.kind === "team") return put(l, h("details", { class: "u team" }, h("summary", {}, `Team, round ${m.round} of ${m.rounds}`, m.from && h("span", { class: "muted" }, ` from ${m.from}`)), h("div", { class: "md" }, markdown(m.text))), () => ({ k: "d", title: `Team, round ${m.round} of ${m.rounds}`, sub: m.from ? `from ${m.from}` : "", text: cut(m.text) }));
  // The sheets of a video come last. The video itself stands for them, or the first one if it is not on this computer.
  const clips = m.clips || [], files = [], own = Math.max(0, pictures.length - clips.reduce((n, x) => n + x.count, 0)), shown = pictures.slice(0, own).map((src) => ({ src }));
  const words = m.text.replace(/(?:^|\n)@"([^"\n]+)"/g, (_, f) => { if (kindOf(f)) shown.push({ path: f }); else files.push(baseName(f)); return ""; }).trim();
  let at = own;
  for (const x of clips) {
    if (!shown.some((s) => s.path && video.plain(baseName(s.path)) === x.name)) { if (pictures[at]) shown.push({ src: pictures[at], name: x.name }); files.push(`${x.name}, ${x.length}`); }
    at += x.count;
  }
  put(l, h("div", { class: "u" },
    m.team && h("span", { class: "tag" }, icon("share"), h("span", {}, "To the whole team")),
    m.carry !== null && m.carry !== undefined && h("span", { class: "tag" }, icon("chat"), h("span", {}, `Goes on from: ${m.carry}`)),
    shown.length > 0 && h("div", { class: "shots" }, shown.map((x) => preview(x, app.look))), words && h("div", {}, words),
    [...names, ...files].map((n) => h("span", { class: "tag" }, icon("file"), h("span", {}, n)))),
  () => ({ k: "u", text: cut(words), tags: [m.team && "To the whole team", m.carry != null && `Goes on from: ${m.carry}`, ...names, ...files, ...shown.filter((x) => x.path).map((x) => baseName(x.path)), own && plural(own, "picture")].filter(Boolean) }));
}
function answer(l) {
  const t = { el: h("div", { class: "a md" }), raw: "" };
  put(l, t.el, () => ({ k: "a", text: t.raw }));
  return t;
}
function paint(l, t) {
  t.due = false;
  t.el.replaceChildren(...markdown(t.raw));
  if (!l.code.away) l.els.msgs.scrollTop = l.els.msgs.scrollHeight;
}
/** Adds the buttons under a finished answer. */
function finishTurn(p, l) {
  const c = l.code, t = c.last;
  c.last = null;
  if (t && !t.done) {
    t.done = true;
    t.el.after(h("div", { class: "acts" }, copyButton(() => t.raw, "Copy answer"), h("button", { type: "button", class: "text", title: "Give this answer to another Claude or to your friend", onclick: () => app.pass(p, t.raw) }, icon("share"), "Send to…")));
  }
}
/** The line at the end that shows Claude is busy. */
function working(p, l, text) {
  const c = l.code;
  if (!text) { c.work?.remove(); c.work = null; return; }
  if (!c.work) c.work = h("div", { class: "work" }, critter(app.account(p.acct).color, "generating", 26), h("span"));
  c.work._m = () => ({ k: "w", text });
  c.work.lastChild.textContent = text;
  if (c.work.parentNode !== l.els.inner) put(l, c.work);
}
function problem(p, l, text, action) {
  text = String(text).replace(/\s*\[[a-z]+(_[a-z]+)+\]\s*$/, "");
  put(l, h("div", { class: "problem" }, h("span", {}, text), action), () => ({ k: "p", text }));
}

/** One step Claude takes on the computer, in plain words. */
export function describe(name, input = {}) {
  const file = input.file_path || input.notebook_path || input.path, short = file ? baseName(file) : "";
  const first = (s) => String(s || "").trim().split("\n")[0].slice(0, 110);
  switch (name) {
    case "Bash": case "PowerShell": return { act: "run", icon: "term", text: first(input.description || input.command), ask: "Run this command?", body: input.command, file: null };
    case "Read": return { act: "read", icon: "file", text: `Read ${short}`, ask: `Read ${short}?`, file };
    case "Write": return { act: "write", icon: "edit", text: `Write ${short}`, ask: `Create or replace ${short}?`, body: input.content, file };
    case "Edit": case "MultiEdit": case "NotebookEdit": return { act: "write", icon: "edit", text: `Edit ${short}`, ask: `Change ${short}?`, diff: input.edits || [input], body: input.new_source, file };
    case "Glob": case "Grep": case "LS": return { act: "read", icon: "search", text: `Search for ${first(input.pattern || input.path || "files")}`, ask: "Search here?", body: input.path };
    case "WebFetch": return { act: "read", icon: "web", text: `Open ${first(input.url)}`, ask: "Open this page?", body: input.url };
    case "WebSearch": return { act: "read", icon: "web", text: `Search the web for ${first(input.query)}`, ask: "Search the web?", body: input.query };
    case "Task": case "Agent": return { act: "think", icon: "chat", text: `Ask a helper: ${first(input.description || input.prompt)}`, ask: "Start a helper?", body: input.prompt };
    case "ToolSearch": return { act: "think", icon: "search", text: "Get a tool ready", ask: "Get a tool ready?" };
    case "TodoWrite": case "TaskCreate": case "TaskUpdate": return { act: "think", icon: "note", text: "Update the plan", ask: "Update the plan?", todo: input.todos, body: input.todos ? null : input.subject };
    case "AskUserQuestion": return { act: "ask", icon: "bubble", text: `Question: ${first(input.questions?.[0]?.question)}`, ask: "Claude has a question" };
    case "ExitPlanMode": return { act: "think", icon: "note", text: "Make a plan", ask: "Start with this plan?", plan: input.plan };
    default: {
      const own = ourStep(teamTool(name), input, first);
      if (own) return own;
      const nice = name.replace(/^mcp__/, "").replace(/__/g, ": ").replace(/_/g, " ");
      return { act: "run", icon: "note", text: nice, ask: `Use ${nice}?`, body: Object.keys(input).length ? JSON.stringify(input, null, 2) : "" };
    }
  }
}
/** What a Claude does with its team, in plain words. */
function ourStep(tool, input, first) {
  const tasks = Array.isArray(input.tasks) ? input.tasks : [];
  switch (tool) {
    case "look": return { act: "read", icon: "eye", text: input.who ? `Look at what ${first(input.who)} does` : "Look at what the team does", team: true };
    case "say": return { act: "think", icon: "bubble", text: `Tell ${first(input.to) || "everyone"}: ${first(input.message)}`, body: input.message, team: true };
    case "add_tasks": return { act: "think", icon: "note", text: `Put ${plural(tasks.length, "task")} on the board`, body: tasks.map((t) => `${t?.title || ""}${t?.for ? ` (${t.for})` : ""}`).join("\n"), team: true };
    case "take_task": return { act: "think", icon: "note", text: `Take task ${first(input.task)}`, team: true };
    case "finish_task": return { act: "think", icon: "check", text: `Finish task ${first(input.task)}`, body: input.note, team: true };
  }
  return null;
}
function details(d) {
  const lines = (text, sign) => String(text ?? "").split("\n").map((t) => h("div", { class: sign === "+" ? "add" : "del" }, `${sign} ${t}`));
  if (d.diff?.some((x) => x.old_string !== undefined)) return h("div", { class: "diff" }, d.diff.map((x) => [...lines(x.old_string, "-"), ...lines(x.new_string, "+")]).flat());
  if (d.plan) return h("div", { class: "md plan" }, markdown(d.plan));
  if (d.todo) return h("ul", { class: "todo" }, d.todo.map((t) => h("li", { class: t.status }, t.content)));
  return d.body ? h("pre", { tabindex: 0 }, d.body) : null;
}
/** The same for the phone, which shows it in its own way. */
const plainDetails = (d) => ({ diff: d.diff?.some((x) => x.old_string !== undefined) ? d.diff.map((x) => [cut(x.old_string), cut(x.new_string)]) : null, plan: d.plan ? cut(d.plan) : null,
  todo: d.todo?.map((t) => [t.status, String(t.content)]) || null, body: d.body ? cut(d.body) : null });
function step(p, l, b) {
  const d = describe(b.name, b.input), c = l.code;
  if (/^(Task|Agent)$/.test(b.name)) {
    const x = helper(p, l.main || l, b.id, { title: b.input.description, kind: b.input.subagent_type, prompt: b.input.prompt });
    return put(l, helperCard(p, l.main || l, x), () => ({ k: "h", sub: x.tool, title: x.title, state: x.state, look: lookOf(x), text: x.state === "work" ? `${x.last || "Getting started"}…` : STATES[x.state] }));
  }
  const mark = h("span", { class: "mark" });
  const out = h("div", { class: "out" });
  const el = h("details", { class: "step" }, h("summary", {}, icon(d.icon), h("span", { class: "what" }, d.text), mark), details(d), out,
    d.file && h("button", { type: "button", class: "link", onclick: () => post("reveal", { path: d.file }) }, "Show in folder"));
  el._more = () => ({ ...plainDetails(d), out: cut(out.textContent), file: d.file || "" });
  put(l, el, () => ({ k: "s", icon: d.icon, text: d.text, bad: el.classList.contains("bad"), mark: mark.textContent || (mark.childElementCount ? "ok" : "") }));
  c.cards.set(b.id, { el, mark, out, d, name: b.name });
}
function stepDone(p, l, b, old) {
  const x = (l.main || l).code.helpers.get(b.id);
  if (x) {
    // Most helpers go on by themselves after this. Then the answer is a note for Claude, not for people.
    if (/^Async agent launched/.test(b.text)) return;
    x.result = b.text;
    return settle(p, l.main || l, x, b.error ? "failed" : "done");
  }
  const s = l.code.cards.get(b.id);
  if (!s) return;
  s.el.classList.toggle("bad", b.error);
  s.mark.replaceChildren(l.code.refused.has(b.id) ? "Not allowed" : b.error ? "Did not work" : icon("check"));
  if (!old && l.code.work) working(p, l, "Thinking…");
  // A picture that Claude looked at, or one it made.
  const shots = b.error ? [] : kindOf(s.d.file) ? [{ path: s.d.file }] : (b.pictures || []).map((src) => ({ src }));
  if (shots.length) { s.el.append(h("div", { class: "shots" }, shots.map((x) => preview(x, app.look)))); s.el.open = true; }
  const text = shots.length ? b.text.replace(/^\(picture\)$/gm, "") : b.text;
  if (text.trim()) s.out.replaceChildren(h("pre", { tabindex: 0 }, text));
  if (s.name === "AskUserQuestion" && !b.error) s.el.open = true;
  if (!old) { app.scene(p, b.error ? "oops" : "ok"); wrote(p, l, b); }
}
/** Teammates are told which files were changed. */
function wrote(p, l, b) {
  const { writes } = (l.main || l).code, file = writes.get(b.id);
  writes.delete(b.id);
  if (file && !b.error) app.wrote(p, file);
}
const willWrite = (l, b, d) => { if (d.act === "write" && d.file) l.code.writes.set(b.id, d.file); };

export function onLine({ id, run, line }) {
  const p = app.panel(id), l = app.live.get(id);
  if (p && l?.code?.run === run) { feed(p, l, line, false); app.said(p); }
}
function feed(p, l, m, old) {
  const c = l.code;
  if (m.parent) { if (!l.main && !old) fromHelper(p, l, m); return; }
  if (!old && ((m.type === "stream_event" && m.event.type === "content_block_start") || m.type === "assistant")) wake(p, l);
  if (c.hushed && (m.type === "stream_event" || m.type === "assistant")) return;
  if (m.type === "stream_event") {
    const { type, content_block: b, delta } = m.event;
    if (type === "content_block_start") {
      if (b.type === "text") { c.text = answer(l); working(p, l, "Writing…"); }
      else working(p, l, b.type === "tool_use" ? "Getting ready…" : "Thinking…");
      c.partial = b.type === "tool_use" ? { name: b.name, json: "" } : null;
    } else if (type === "content_block_delta" && delta.type === "text_delta" && c.text) {
      c.text.raw += delta.text;
      if (!c.text.due) { c.text.due = true; const t = c.text; setTimeout(() => t.due && paint(l, t), 60); }
    } else if (type === "content_block_delta" && delta.type === "input_json_delta" && c.partial) {
      // Code appears in the workshop while it is still being written.
      c.partial.json += delta.partial_json;
      if (Date.now() - (c.shownAt || 0) < 120) return;
      c.shownAt = Date.now();
      const code = c.partial.json.match(/"(?:content|new_string)"\s*:\s*"((?:[^"\\]|\\.)*)/)?.[1];
      if (code && /^(Write|Edit|MultiEdit)$/.test(c.partial.name)) app.scene(p, "write", unescape(code));
    }
    return;
  }
  if (m.type === "assistant") {
    for (const b of m.content) {
      if (b.type === "text") {
        if (m.error) { c.text?.el.remove(); c.text = null; failure(p, l, b.text, m.error, old); continue; }
        const t = c.text || answer(l);
        c.text = null;
        t.raw = b.text;
        paint(l, t);
        if (!b.text.trim()) { t.el.remove(); continue; }
        c.last = t;
        c.talk.push(["Claude", b.text]);
        if (!old) app.scene(p, "talk");
      } else if (b.type === "tool_use") {
        c.text = null;
        track(p, l, b, old);
        step(p, l, b);
        if (!old) {
          const d = describe(b.name, b.input);
          c.steps++;
          c.trail = [...c.trail.slice(-11), (c.step = d.text)];
          willWrite(l, b, d);
          app.log(p, d.text);
          working(p, l, d.team ? "Working with the team…" : { run: "Running a command…", write: `Working on ${d.file ? baseName(d.file) : "a file"}…`, read: "Looking around…" }[d.act] || "Thinking…");
          app.redraw(p);
          app.scene(p, d.act, b.input.content || b.input.new_string || b.input.command || d.text);
        }
      }
    }
    return;
  }
  if (m.type === "user") {
    if (m.summary) return note(l, "Earlier messages were summarised");
    const texts = [], names = [], shown = [];
    let pictures = 0;
    for (const b of m.content) {
      if (b.type === "tool_result") { track(p, l, b, old); stepDone(p, l, b, old); }
      else if (b.type === "text") texts.push(b.text);
      else if (b.type === "file") names.push(b.name);
      else if (b.type === "image") { if (b.src) shown.push(b.src); else pictures++; }
    }
    pictures -= video.split(texts.join("\n\n")).clips.reduce((n, x) => n + x.count, 0);
    if (pictures > 0) names.push(plural(pictures, "picture"));
    // Live, the person's own messages are on the page already; only notes come back.
    if (old && (texts.length || names.length || shown.length)) bubble(p, l, texts.join("\n\n"), shown, names);
    else if (texts.length) { const t = readPrompt(texts.join("\n")); if (t.kind === "note" && !(c.stopped && t.text === "Stopped") && !/^Set model/.test(t.text)) note(l, t.text); }
    return;
  }
  if (old) return;
  if (m.type === "system") {
    if (m.subtype === "init" && m.session_id !== p.session) { p.session = m.session_id; app.save(); }
    else if (m.subtype === "compact_boundary") note(l, "Earlier messages were summarised");
    else if (m.subtype.startsWith("task_")) onTask(p, l, m);
    else if (m.subtype === "status" && m.status === "requesting" && (c.halt || c.followed || app.inTeam(p.id)) && l.status !== "generating") wake(p, l);
    else if (m.subtype === "permission_denied") {
      c.refused.add(m.tool_use_id);
      if (p.mode === "auto") app.log(p, "Auto stopped a step it found risky", "wait");
    }
    if (m.permissionMode && m.permissionMode !== p.mode && !c.renew && ![...c.asked.values()].some((x) => x.what === "set_permission_mode")) {
      if (p.mode === "auto" && m.permissionMode === "default") note(l, "Claude Code left Auto. It asks first again.");
      p.mode = m.permissionMode;
      app.changed();
    }
  } else if (m.type === "control_request") {
    const r = m.request;
    if (r.subtype === "mcp_message" && r.server_name === SERVER) {
      // If a friend's computer runs the team, the answer takes a moment.
      const answer = serve(r.message, (tool, input) => app.teamCall(p.id, tool, input)), give = (x) => respond(p, m.request_id, { mcp_response: x });
      if (answer.then) answer.then(give); else give(answer);
    }
    // The team's own tools only touch its board. Everything else still asks.
    else if (r.subtype === "can_use_tool" && teamTool(r.tool_name)) respond(p, m.request_id, { behavior: "allow", updatedInput: r.input });
    else if (r.subtype === "can_use_tool") ask(p, l, m);
    else post("say", { id: p.id, message: { type: "control_response", response: { subtype: "error", request_id: m.request_id, error: "Not supported by this app" } } });
  } else if (m.type === "control_cancel_request") closeAsk(p, l, m.request_id, "No longer needed");
  else if (m.type === "control_response" && m.response.request_id === "hello") {
    const models = readModels(m.response.response?.models);
    if (models.length) { app.account(p.acct).models = models; app.changed(); }
  } else if (m.type === "control_response") {
    const asked = c.asked.get(m.response.request_id);
    c.asked.delete(m.response.request_id);
    if (asked && (m.response.subtype === "error" || Object.keys(m.response.response?.errors || {}).length)) { asked.undo(m.response.error || "Claude Code did not accept that."); app.changed(); }
    else asked?.ok?.(m.response.response);
  } else if (m.type === "rate_limit_event") {
    const i = m.rate_limit_info || {};
    c.reset = i.resetsAt ? i.resetsAt * 1000 : null;
    app.limit(p, i);
    if (i.status === "allowed_warning") app.log(p, i.utilization ? `${Math.round(i.utilization * 100)}% of the usage limit used` : "Close to the usage limit", "wait");
  } else if (m.type === "result") done(p, l, m);
}
const unescape = (s) => { try { return JSON.parse(`"${s.replace(/\\(u[\da-f]{0,3})?$/i, "")}"`); } catch { return ""; } };

function failure(p, l, text, kind, old) {
  const c = l.code;
  c.failed = true;
  if (kind === "model_not_found" && !old) {
    if (app.account(p.acct).pick?.model === p.model) choose(p, { model: "" });
    const again = () => {
      setModel(p, "default");
      const mine = c.talk.findLast(([who]) => who === "Me")?.[1];
      if (!p.draft && mine) { p.draft = l.els.input.value = mine; grow(l.els); app.redraw(p); }
      focus(p);
    };
    return problem(p, l, `${modelOf(p, app.account(p.acct)).name} is not available for ${app.account(p.acct).label}. Pick another model under the message box, or go on with the default one.`, h("button", { class: "soft", onclick: again }, "Use the default model"));
  }
  const signIn = /auth|login|oauth|billing_error/i.test(kind) || /\/login/.test(text);
  if (kind === "rate_limit" && !old) text = `Usage limit reached${c.reset > Date.now() ? `. It opens again at ${clock(c.reset)}` : ""}. ClaudeSync waits with you: it never switches accounts to get around a limit.`;
  problem(p, l, text.replace(/ · Please run \/login/, ""), signIn && !old && h("button", { class: "soft", onclick: () => { app.live.get(p.id).status = "ready"; recheck(p.acct); app.changed(); } }, "Check sign-in"));
}
function done(p, l, m) {
  const c = l.code, ok = !m.is_error && !c.stopped;
  if (l.status !== "generating" && !c.stopped) return;
  if (m.is_error && !c.failed && !c.stopped) problem(p, l, (m.errors || []).join("\n") || m.result || "Something went wrong. Try again.");
  if (c.hushed) { Object.assign(c, { hushed: false, stopped: false, text: null }); return; }
  if (c.stopped) note(l, "Stopped");
  working(p, l, "");
  closeAsks(p, l);
  finishTurn(p, l);
  const limited = m.api_error_status === 429, stopped = c.stopped;
  l.status = limited ? "limited" : "ready";
  const more = ok && l.helping > 0;
  app.log(p, limited ? "Usage limit reached" : c.stopped ? "Stopped" : more ? `Waits for ${plural(l.helping, "helper")}` : `Answer finished (${elapsed(l.since)})`, limited ? "bad" : "");
  c.text = null;
  c.stopped = false;
  app.scene(p, limited ? "sleep" : "rest");
  if (typeof m.result === "string" && m.result.trim()) c.said = m.result;
  if (!ok || !c.helped) { c.helped = false; app.turn(p, { ok, limited, stopped, text: c.said }); }
  else rest(p, l, 1200);
  app.changed();
}
/** Claude goes on by itself when a helper reports back. */
function wake(p, l) {
  const c = l.code;
  clearTimeout(c.settle);
  if (Date.now() < c.halt) {
    if (!c.stopped) { c.stopped = c.hushed = true; control(p, { subtype: "interrupt" }); }
    return;
  }
  if (l.status !== "ready" || c.stopped || !c.on) return;
  Object.assign(l, { status: "generating", since: c.helped ? l.since : Date.now() });
  c.followed = false;
  app.changed();
}
/** With helpers, an answer is only complete once all of them are back and Claude has nothing to add. */
function rest(p, l, wait) {
  const c = l.code;
  clearTimeout(c.settle);
  if (l.status === "generating") return;
  working(p, l, l.helping ? `${plural(l.helping, "helper is", "helpers are")} at work…` : "");
  if (l.helping || !c.helped) return;
  c.settle = setTimeout(() => { c.helped = false; app.turn(p, { ok: true, limited: false, text: c.said }); app.changed(); }, wait);
}
export function onEnded({ id, run, code: exit, error }) {
  const p = app.panel(id), l = app.live.get(id), c = l?.code;
  if (!c || c.run !== run) return;
  c.on = false;
  clearTimeout(c.settle);
  c.helped = false;
  for (const x of c.helpers.values()) if (x.state === "work") settle(p, l, x, "stopped");
  const next = c.next, task = c.task;
  c.next = null;
  if (task !== "chat") {
    c.over = true;
    if (exit === 0) { c.task = "chat"; c.over = false; if (task === "install") app.notify("Claude Code is installed."); }
    recheck(p.acct);
  } else if (next) { c.stopped = false; next(); if (c.loaded) soon(p); }
  else if (p.style === "term") c.over = true;
  else if (l.status === "generating") {
    problem(p, l, `Claude Code stopped. ${error || "Send your message again."}`.trim());
    working(p, l, "");
    closeAsks(p, l);
    l.status = "ready";
    app.scene(p, "oops");
    app.turn(p, { ok: false, text: "" });
  }
  app.changed();
}

// ---------------------------------------------------------------- Helpers

const STATES = { work: "At work", done: "Finished", stopped: "Stopped", failed: "Did not work" };
const lookOf = (x) => (x.state === "work" ? "generating" : x.state === "done" ? "ready" : "away");
const actorOf = (p, x) => ({ id: `${p.id}/${x.tool}` });

/** The helper that was started by the step `tool`. */
function helper(p, l, tool, more = {}) {
  const c = l.code;
  let x = c.helpers.get(tool);
  if (!x) {
    x = { tool, id: null, title: "", kind: "", state: "work", stored: false, lines: [], cards: [], last: "", result: "" };
    c.helpers.set(tool, x);
    if (c.on) c.helped = true;
    // In an old chat without a file for this helper, there is nobody at work any more.
    if (!c.on || l.status !== "generating") x.state = "done";
    count(p, l);
  }
  if (more.prompt && !x.prompt) { x.prompt = more.prompt; x.lines.unshift({ type: "user", content: [{ type: "text", text: more.prompt }] }); }
  x.title = more.title || x.title || "Helper";
  x.kind = more.kind || x.kind;
  return x;
}
function count(p, l) {
  l.helping = [...l.code.helpers.values()].filter((x) => x.state === "work").length;
  app.changed();
}
function settle(p, l, x, state) {
  const was = x.state;
  x.state = state;
  if (x.lane) { working(p, x.lane, ""); if (state !== "work") finishTurn(p, x.lane); }
  x.cards.forEach((paint) => paint());
  if (was === state) return;
  if (was === "work") { app.log(p, `Helper ${{ done: "finished", stopped: "stopped", failed: "did not finish" }[state]}: ${x.title}`); app.scene(actorOf(p, x), state === "done" ? "ok" : "oops"); }
  count(p, l);
  // Claude is told about it and usually goes on at once. If it does not, the answer counts as complete.
  if (l.status === "ready" && l.code.on) rest(p, l, 6000);
}
/** What Claude Code reports about work in the background. Only helpers count, not programs that keep running. */
function onTask(p, l, m) {
  const c = l.code, known = [...c.helpers.values()].find((x) => x.id === m.task_id);
  if (m.subtype === "task_started") {
    if (m.task_type !== "local_agent" || (!known && !m.tool_use_id)) return;
    const x = known || helper(p, l, m.tool_use_id, { title: m.description, kind: m.subagent_type, prompt: m.prompt });
    x.id = m.task_id;
    x.stored = false;
    c.helped = true;
    if (x.state !== "work") { x.state = "work"; x.cards.forEach((paint) => paint()); count(p, l); }
    return;
  }
  if (!known) return;
  if (m.subtype === "task_progress") { known.last = m.description || known.last; progress(p, known); }
  const end = { completed: "done", failed: "failed", stopped: "stopped", killed: "stopped" }[m.subtype === "task_updated" ? m.patch?.status : m.status];
  if (end) settle(p, l, known, end);
}
function progress(p, x) {
  x.cards.forEach((paint) => paint());
  if (x.lane && x.state === "work") working(p, x.lane, `${x.last || "Thinking"}…`);
}
/** One message of a helper, while it works. */
function fromHelper(p, l, m) {
  const x = helper(p, l, m.parent), line = { ...m, parent: null };
  x.lines.push(line);
  if (x.lane) feed(p, x.lane, line, true);
  for (const b of m.content || []) {
    if (b.type === "tool_use") {
      const d = describe(b.name, b.input);
      x.last = d.text;
      willWrite(l, b, d);
      app.scene(actorOf(p, x), d.act, b.input.content || b.input.new_string || b.input.command || d.text);
    } else if (b.type === "tool_result") { app.scene(actorOf(p, x), b.error ? "oops" : "ok"); wrote(p, l, b); }
  }
  progress(p, x);
}
function stopHelper(p, x) {
  if (x.state === "work" && x.id) control(p, { subtype: "stop_task", task_id: x.id });
}
/** A helper's place in the chat that started it. */
function helperCard(p, l, x) {
  const face = h("span"), what = h("small");
  const el = h("button", { type: "button", class: "helper", title: "See what this helper does", onclick: () => openHelper(p, x.tool) }, face, h("span", {}, h("b", {}, x.title), what), h("span", { class: "go-on" }, "Open"));
  const paint = () => {
    draw(face, [x.state], () => critter(app.account(p.acct).color, lookOf(x), 26));
    what.textContent = x.state === "work" ? `${x.last || "Getting started"}…` : STATES[x.state];
    el.classList.toggle("busy", x.state === "work");
  };
  paint();
  x.cards.push(paint);
  return el;
}
function open(p, l, x) {
  if (x.lane) return;
  fill(p, l, x, x.lines);
  // What Claude Code has stored is complete, also for chats from before.
  if (x.id && x.state !== "work") post("messages", { id: p.id, home: homeOf(p), chat: p.session, imported: false, helper: x.id });
}
/** The page of a chat, or of one of its helpers. Nothing in the terminal style, which has no such page. */
export function pageOf(p, sub) {
  const l = app.live.get(p.id), x = sub && l?.code?.helpers.get(sub);
  if (!l?.code || (sub && !x) || (p.kind === "code" && p.style === "term")) return null;
  if (x) open(p, l, x);
  return x ? x.lane.els.inner : l.els?.inner || null;
}
/** The phone's answer to a question or a request for permission. */
export function answerAsk(p, id, reply) {
  const el = code(p)?.asks.get(id);
  if (!el) return { ok: false, why: "This was answered already." };
  return el._do(reply) === false ? { ok: false, why: "Something is missing in the answer." } : { ok: true };
}
/** Pictures from the phone, in the form of those from the clipboard. */
export const videos = (list) => list.map((clip) => ({ id: uuid(), type: "image/jpeg", src: clip.sheets[0], name: clip.name, clip }));
export const pictures = (list) => list.map((src) => ({ id: uuid(), type: src.slice(5, src.indexOf(";")), src }));
export const stopSub = (p, sub) => { const x = code(p)?.helpers.get(sub); if (x) stopHelper(p, x); };
export const ready = (p) => stage(p) === "ready";

/** Shows a helper's own chat in place of the main one; without `tool`, the main chat again. */
export function openHelper(p, tool = null) {
  const l = app.live.get(p.id), c = l?.code, x = c?.helpers.get(tool);
  if (!c) return;
  c.sub = x ? tool : null;
  if (x) open(p, l, x);
  app.changed();
  if (x) requestAnimationFrame(() => { x.lane.els.msgs.scrollTop = x.lane.els.msgs.scrollHeight; });
}
function fill(p, l, x, lines) {
  const inner = h("div", { class: "inner" }), msgs = h("div", { class: "msgs", tabindex: -1 }, inner);
  const lane = x.lane = { main: l, status: "ready", els: { inner, msgs }, code: { cards: new Map(), asks: new Map(), refused: l.code.refused, talk: [], text: null, last: null, work: null, away: false } };
  msgs.addEventListener("scroll", () => { lane.code.away = msgs.scrollHeight - msgs.scrollTop - msgs.clientHeight > 60; });
  const all = lines.some((m) => m.type === "assistant") || !x.result ? lines : [...lines, { type: "assistant", content: [{ type: "text", text: x.result }] }];
  all.forEach((m) => feed(p, lane, m, true));
  if (x.state === "work") working(p, lane, `${x.last || "Thinking"}…`); else finishTurn(p, lane);
}
export function onHelper({ id, chat, helper: which, messages }) {
  const p = app.panel(id), l = app.live.get(id), x = l?.code && p.session === chat && [...l.code.helpers.values()].find((x) => x.id === which);
  if (!x || x.state === "work" || !messages?.length) return;
  fill(p, l, x, messages);
  app.redraw(p);
  x.lane.els.msgs.scrollTop = x.lane.els.msgs.scrollHeight;
}
/** The row on top that leads to the helpers' chats, and the chat of the open one. */
function drawSubs(p, l, a) {
  const c = l.code, e = l.els, list = [...c.helpers.values()], x = c.helpers.get(c.sub);
  if (!x) c.sub = null;
  e.subs.hidden = !list.length;
  draw(e.subs, [c.sub, a.color, list.map((x) => [x.tool, x.title, x.state])], () => [
    h("button", { type: "button", role: "tab", "aria-selected": String(!c.sub), onclick: () => openHelper(p) }, icon("bubble"), h("span", {}, "Chat")),
    ...list.map((x) => h("button", { type: "button", role: "tab", "aria-selected": String(c.sub === x.tool), title: `${x.title}: ${STATES[x.state]}`, onclick: () => openHelper(p, x.tool) }, critter(a.color, lookOf(x), 18), h("span", {}, x.title)))]);
  e.msgs.hidden = !!x;
  e.lane.hidden = e.subFoot.hidden = !x;
  if (!x) return;
  if (e.lane.firstChild !== x.lane?.els.msgs) e.lane.replaceChildren(x.lane.els.msgs);
  draw(e.subFoot, [x.tool, x.state, a.label], () => [h("p", {}, x.state === "work" ? `A helper of ${a.label}'s Claude. It reports back by itself.` : `A helper of ${a.label}'s Claude. ${STATES[x.state]}.`),
    h("div", { class: "pair" }, x.state === "work" && h("button", { class: "soft", onclick: () => stopHelper(p, x) }, "Stop this helper"), h("button", { class: "primary", onclick: () => openHelper(p) }, "Back to the chat"))]);
}
/** For the sidebar and the workshop: { tool, title, state, open }. */
export const helpersOf = (p) => [...(app.live.get(p.id)?.code?.helpers.values() || [])].map((x) => ({ tool: x.tool, title: x.title, state: x.state, open: app.live.get(p.id).code.sub === x.tool }));

// ---------------------------------------------------------------- Permission and questions

const respond = (p, id, response) => post("say", { id: p.id, message: { type: "control_response", response: { subtype: "success", request_id: id, response } } });
function closeAsk(p, l, id, text) {
  const a = l.code.asks.get(id);
  if (!a) return;
  l.code.asks.delete(id);
  if (text) a.replaceWith(noted(text)); else a.remove();
  l.waiting = l.code.asks.size > 0;
  if (!l.waiting && l.code.work) working(p, l, "Working…");
  app.changed();
}
const closeAsks = (p, l) => [...l.code.asks.keys()].forEach((id) => closeAsk(p, l, id, "No longer needed"));

function ask(p, l, m) {
  const r = m.request, d = describe(r.tool_name, r.input);
  const reply = (text, response, scene) => { if (response.behavior === "deny") l.code.refused.add(r.tool_use_id); respond(p, m.request_id, response); closeAsk(p, l, m.request_id, text); app.scene(p, scene || "ok"); };
  const el = h("div", { class: "ask", role: "group", "aria-label": d.ask });
  const from = r.agent_id && [...l.code.helpers.values()].find((x) => x.id === r.agent_id);
  const shown = { k: "q", id: m.request_id, ask: d.ask, icon: d.icon, from: from?.title || "" };
  l.code.sub = null;
  if (r.tool_name === "AskUserQuestion") {
    const send = (answers) => reply("", { behavior: "allow", updatedInput: { ...r.input, answers } }), skip = () => reply("Skipped", { behavior: "deny", message: "The user did not want to answer. Continue with your best judgement." });
    question(el, r.input, send, skip);
    const list = (r.input.questions || []).map((q) => ({ question: String(q.question), many: !!q.multiSelect, options: (q.options || []).map((o) => ({ label: String(o.label), hint: String(o.description || "") })) }));
    shown.questions = list;
    el._do = (a) => {
      if (a.skip) return skip();
      const answers = Object.fromEntries(list.map((q) => [q.question, String(a.answers?.[q.question] ?? "").trim()]));
      if (Object.values(answers).some((x) => !x)) return false;
      send(answers);
    };
  } else {
    const plan = r.tool_name === "ExitPlanMode";
    // Only for this chat: nothing is written into the folder's or the account's settings.
    const all = r.permission_suggestions || [];
    const rule = all.find((s) => s.type === "addRules"), edits = d.act === "write" && all.find((s) => s.type === "setMode" && s.mode === "acceptEdits");
    const more = edits ? ["Allow all edits in this chat", edits] : rule ? ["Allow this kind in this chat", rule] : null;
    const why = h("input", { type: "text", placeholder: "Or tell Claude what to do instead", "aria-label": "What to do instead", onkeydown: (ev) => ev.key === "Enter" && no() });
    const no = () => reply(plan ? "Kept planning" : "", { behavior: "deny", message: why.value.trim() ? `The user did not allow this and says: ${why.value.trim()}` : "The user did not allow this." }, "oops");
    const yes = () => reply("", { behavior: "allow", updatedInput: r.input }), auto = plan && r.auto_mode_offered !== false && modelOf(p, app.account(p.acct)).auto;
    const always = () => reply(`Allowed in this chat: ${d.text}`, { behavior: "allow", updatedInput: r.input, updatedPermissions: [{ ...more[1], destination: "session" }] });
    const begin = (mode) => reply("Plan accepted", { behavior: "allow", updatedInput: r.input, updatedPermissions: [{ type: "setMode", mode, destination: "session" }] });
    el.append(...[h("h4", {}, icon(d.icon), d.ask), from && h("p", { class: "muted" }, `For the helper “${from.title}”`), r.tool_name.match(/^(Bash|PowerShell)$/) && r.input.description && h("p", {}, r.input.description), details(d),
      r.blocked_path && d.file !== r.blocked_path && h("p", { class: "muted" }, `Touches ${r.blocked_path}`), why,
      h("div", { class: "row2" },
        h("button", { class: "primary", onclick: () => (plan ? begin("default") : yes()) }, plan ? "Start" : "Allow"),
        auto && h("button", { class: "soft", onclick: () => begin("auto") }, "Start in Auto"),
        more && !plan && h("button", { class: "soft", onclick: always }, more[0]),
        h("button", { class: "soft", onclick: no }, plan ? "Keep planning" : "Don't allow"))].filter(Boolean));
    Object.assign(shown, { ...plainDetails(d), plan: plan ? cut(d.plan) : null, isPlan: plan, auto, always: more && !plan ? more[0] : "", file: d.file || "", about: /^(Bash|PowerShell)$/.test(r.tool_name) ? r.input.description || "" : "", touches: r.blocked_path && d.file !== r.blocked_path ? r.blocked_path : "" });
    el._do = (a) => {
      if (a.no) { why.value = String(a.text || ""); return no(); }
      if (plan) return begin(a.auto && auto ? "auto" : "default");
      if (a.always) return more ? always() : false;
      return a.yes ? yes() : false;
    };
  }
  l.code.asks.set(m.request_id, el);
  l.waiting = true;
  l.code.away = false;
  put(l, el, () => shown);
  working(p, l, d.act === "ask" ? "Waiting for your answer" : "Waiting for your OK");
  app.log(p, d.act === "ask" ? "Claude has a question" : "Waiting for your OK", "wait");
  app.scene(p, "ask");
  app.attention(`${app.account(p.acct).label} ${d.act === "ask" ? "has a question." : "is waiting for your OK."}`);
  app.changed();
}
function question(el, input, send, skip) {
  const picks = (input.questions || []).map(() => new Set());
  const others = [];
  const ready = () => picks.every((s, i) => s.size || others[i].value.trim());
  const go = h("button", { class: "primary", disabled: true, onclick: () => send(Object.fromEntries(input.questions.map((q, i) => [q.question, [...picks[i], others[i].value.trim()].filter(Boolean).join(", ")]))) }, "Answer");
  el.append(...(input.questions || []).map((q, i) => {
    const buttons = (q.options || []).map((o) => h("button", { type: "button", class: "choice", "aria-pressed": "false", onclick: (ev) => {
      const on = !picks[i].has(o.label);
      if (!q.multiSelect) { picks[i].clear(); buttons.forEach((b) => b.setAttribute("aria-pressed", "false")); others[i].value = ""; }
      picks[i][on ? "add" : "delete"](o.label);
      ev.currentTarget.setAttribute("aria-pressed", String(on));
      go.disabled = !ready();
    } }, h("b", {}, o.label), o.description && h("span", {}, o.description)));
    others[i] = h("input", { type: "text", placeholder: "Something else", "aria-label": `Another answer to: ${q.question}`, oninput: () => {
      if (!q.multiSelect && others[i].value.trim()) { picks[i].clear(); buttons.forEach((b) => b.setAttribute("aria-pressed", "false")); }
      go.disabled = !ready();
    }, onkeydown: (ev) => ev.key === "Enter" && ready() && go.click() });
    return h("div", { class: "question" }, h("h4", {}, q.question), buttons, others[i]);
  }), h("div", { class: "row2" }, go, h("button", { class: "soft", onclick: skip }, "Skip")));
}

// ---------------------------------------------------------------- Stored chats

function load(p, c) {
  c.loaded = true;
  if (p.kind === "read") post("messages", { id: p.id, home: homeOf(p), chat: p.chat, imported: true });
  else if (p.begun) post("messages", { id: p.id, home: homeOf(p), chat: p.session, imported: false });
  else setTimeout(() => soon(p));
}
export function onMessages({ id, chat, messages, helpers }) {
  const p = app.panel(id), l = app.live.get(id), c = l?.code;
  if (!c || (p.kind === "read" ? p.chat : p.session) !== chat || l.status === "generating") return;
  l.els.inner.replaceChildren();
  Object.assign(c, { talk: [], last: null, text: null, work: null, away: false, sub: null, plan: [] });
  c.cards.clear();
  c.helpers.clear();
  l.helping = 0;
  // In the order in which they were sent off, helpers of helpers last.
  const order = (messages || []).flatMap((m) => m.content || []).filter((b) => b.type === "tool_use").map((b) => b.id), at = (x) => (order.includes(x.tool) ? order.indexOf(x.tool) : order.length);
  for (const x of (helpers || []).sort((x, y) => at(x) - at(y))) c.helpers.set(x.tool || x.id, { tool: x.tool || x.id, id: x.id, title: x.title, kind: x.kind, state: x.done ? "done" : "stopped", stored: true, lines: [], cards: [], last: "" });
  if (!messages && p.kind === "read") problem(p, l, "This chat is not on this computer any more.");
  (messages || []).forEach((m) => feed(p, l, m, true));
  if (c.plan.every((t) => t.state === "done")) c.plan = [];
  finishTurn(p, l);
  requestAnimationFrame(() => { l.els.msgs.scrollTop = l.els.msgs.scrollHeight; });
  app.changed();
  soon(p);
}
/** Turns a chat from claude.ai into one that goes on here. Claude gets the earlier messages with the first new one. */
export function carryOn(p) {
  const talk = code(p).talk.map(([who, text]) => `${who}: ${text}`).join("\n\n");
  Object.assign(p, { kind: "code", style: "app", session: uuid(), begun: false, ...defaults(p.acct), folder: p.folder || defaultFolder(),
    carry: { title: p.title, text: (talk.length > 60000 ? `(…)\n${talk.slice(-60000)}` : talk).replaceAll("</earlier_chat>", "‹/earlier_chat>") } });
  delete p.chat;
  app.changed();
  focus(p);
}
export const defaultFolder = () => app.state().folders?.[0] || folders.known[0] || "";

// ---------------------------------------------------------------- Terminal

const THEME = { background: "#1f1e1d", foreground: "#e8e6dc", cursor: "#d97757", cursorAccent: "#1f1e1d", selectionBackground: "#5a4a40",
  black: "#30302e", red: "#ef8f80", green: "#8fb573", yellow: "#e9b872", blue: "#7ea6d9", magenta: "#d9a5c7", cyan: "#79bdb4", white: "#d6d3c8",
  brightBlack: "#8f8c83", brightRed: "#f5a99d", brightGreen: "#a9cb90", brightYellow: "#f2cb92", brightBlue: "#9dbde6", brightMagenta: "#e6bdd7", brightCyan: "#97d2ca", brightWhite: "#faf9f5" };

function view(p) {
  const l = app.live.get(p.id), c = l.code;
  if (c.view) return c.view;
  const term = new Terminal({ theme: THEME, fontFamily: '"Cascadia Mono", Consolas, monospace', fontSize: 13, scrollback: 5000, cursorBlink: true, allowProposedApi: false,
    linkHandler: { activate: (ev, url) => openLink(p, url) } });
  const fitter = new FitAddon();
  term.loadAddon(fitter);
  term.loadAddon(new WebLinksAddon((ev, url) => openLink(p, url)));
  term.open(l.els.termBox);
  term.onData((text) => post("keys", { id: p.id, text }));
  term.onResize(({ cols, rows }) => c.on && post("size", { id: p.id, cols, rows }));
  term.onTitleChange((t) => { const s = t.replace(/^[^\p{L}\p{N}]+/u, "").trim(); if (s && c.task === "chat" && s !== "Claude Code" && s !== "claude") { p.title = s.slice(0, 70); app.changed(); } });
  // Copy and paste work like everywhere else in Windows.
  term.attachCustomKeyEventHandler((ev) => {
    const key = ev.key.toLowerCase();
    return !(ev.ctrlKey && !ev.altKey && (key === "v" || (key === "c" && term.hasSelection())));
  });
  return (c.view = { term, fitter });
}
function openLink(p, url) {
  // The sign-in page belongs to this account, so its own window is the right place for it.
  if (/^https:\/\/claude\.ai\/oauth\//.test(url)) app.openWeb(p.acct, url);
  else post("external", { url });
}
function fit(p) {
  const c = code(p), box = app.live.get(p.id)?.els?.termBox;
  if (!c?.view || !box?.clientWidth) return;
  const size = Math.round(13 * p.zoom);
  if (c.view.term.options.fontSize !== size) c.view.term.options.fontSize = size;
  c.view.fitter.fit();
}
export const zoomed = (p) => fit(p);
export function startTerm(p, task) {
  const l = app.live.get(p.id), c = l.code;
  Object.assign(c, { on: true, over: false, task, link: "" });
  c.run++;
  const run = c.run;
  l.els.termPane.hidden = false;
  l.els.card.hidden = l.els.chat.hidden = true;
  requestAnimationFrame(() => {
    if (c.run !== run) return;
    const { term } = view(p);
    fit(p);
    term.reset();
    post("terminal", { id: p.id, run, task, cols: term.cols, rows: term.rows, ...partOf(p), folder: p.folder || "", session: p.session || uuid() });
    focus(p);
  });
  app.changed();
}
export function onBytes({ id, run, data }) {
  const p = app.panel(id), l = app.live.get(id), c = l?.code;
  if (!c?.view || c.run !== run) return;
  const bytes = Uint8Array.from(atob(data), (x) => x.charCodeAt(0));
  c.view.term.write(bytes, () => {
    const link = c.task === "login" && !c.link && c.run === run && signInLink(c.view.term);
    if (link) { c.link = link; app.redraw(p); }
  });
  if (c.task === "chat") pulse(p, l);
}
/** Finds the sign-in address on the screen, also when it runs over several lines. */
function signInLink(term) {
  const b = term.buffer.active;
  for (let y = 0; y < b.length; y++) {
    let text = b.getLine(y).translateToString(true);
    const from = text.indexOf("https://claude.ai/oauth/");
    if (from < 0) continue;
    let end = y;
    while (b.getLine(end).translateToString(true).length === term.cols && end + 1 < b.length) text += b.getLine(++end).translateToString(true);
    // The line below has to be there already, so that the address is complete.
    return end + 1 < b.length && b.getLine(end + 1).translateToString(true) ? text.slice(from).match(/^\S+/)[0] : "";
  }
  return "";
}
/** In the terminal, output for a while means that Claude is at work; only used for the activity display. */
function pulse(p, l) {
  const c = l.code, now = Date.now();
  if (c.lastOut && now - c.lastOut < 400) c.streak = (c.streak || 0) + 1; else c.streak = 0;
  c.lastOut = now;
  clearTimeout(c.quiet);
  if (c.streak > 12 && l.status === "ready") { Object.assign(l, { status: "generating", since: now }); app.scene(p, "run", ""); app.changed(); }
  c.quiet = setTimeout(() => { c.streak = 0; if (l.status === "generating" && p.style === "term") { l.status = "ready"; app.scene(p, "rest"); app.changed(); } }, 1600);
}
function typeInto(p, text) {
  if (!code(p).on) return false;
  post("keys", { id: p.id, text: `\x1b[200~${text}\x1b[201~` });
  setTimeout(() => post("keys", { id: p.id, text: "\r" }), 200);
  app.sent(p, text);
  return true;
}
function drawStrip(p, c, e, a) {
  const again = (label) => h("button", { class: "soft", onclick: () => startTerm(p, c.task) }, label);
  const leave = h("button", { class: "soft", onclick: () => { const go = () => { c.task = "chat"; c.over = false; recheck(p.acct); app.changed(); }; if (c.on) { c.next = null; post("stop", { id: p.id }); c.run++; c.on = false; } go(); } }, "Back");
  e.termStrip.hidden = c.task === "chat" && !c.over;
  draw(e.termStrip, [c.task, c.over, c.link], () => {
    if (c.task === "install") return [h("p", {}, c.over ? "The installer stopped. What it said is below." : "This is Anthropic's official installer. It closes by itself when it is done."), c.over && again("Try again"), leave];
    if (c.task === "login") return [h("p", {}, c.over ? "Sign-in did not finish." : `Sign in to the account for ${a.label} in your browser. Wrong account there? Use ${a.label}'s own window instead, then paste the code below.`),
      !c.over && c.link && h("button", { class: "primary", onclick: () => app.openWeb(p.acct, c.link) }, `Use ${a.label}'s window`), c.over && again("Try again"), leave];
    return [h("p", {}, "Claude Code was closed."), again("Start again"), h("button", { class: "soft", onclick: () => toggleStyle(p) }, "App style")];
  });
}
const inTeam = (p) => app.inTeam(p.id) && !app.notify("This Claude is in the team that is at work. Stop the team first.", true);
/** Changes between the app style and the terminal style. The chat goes on, because both use the same stored chat. */
export function toggleStyle(p) {
  const l = app.live.get(p.id), c = l.code;
  if (c.next || inTeam(p)) return;
  if (c.task !== "chat") return;
  // This stops what is going on, and what was to come after it waits for the person.
  if (busy(p) && p.queue?.length) c.paused = true;
  const go = () => {
    p.style = p.style === "term" ? "app" : "term";
    app.state().style = p.style;
    Object.assign(c, { on: false, over: false, loaded: false, streak: 0 });
    l.status = "ready";
    closeAsks(p, l);
    working(p, l, "");
    app.changed();
    focus(p);
  };
  if (!c.on) return go();
  clearTimeout(c.quiet);
  c.next = go;
  c.stopped = true;
  post("stop", { id: p.id });
}

export function focus(p) {
  const l = app.live.get(p.id), e = l?.els;
  if (!e?.code) return;
  post("focus_ui");
  requestAnimationFrame(() => { if (!e.termPane.hidden) l.code.view?.term.focus(); else if (!e.chat.hidden && !e.box.hidden) e.input.focus(); });
}
/** Starts a new chat in the same panel and folder. */
export function fresh(p, then) {
  if (inTeam(p)) return;
  const l = app.live.get(p.id), c = l.code;
  if (p.queue?.length) c.paused = true;
  const go = () => {
    Object.assign(p, { kind: "code", session: uuid(), begun: false, title: "", carry: null, folder: p.folder || defaultFolder(), mode: p.mode === BYPASS ? "default" : p.mode || "default", model: p.model || "", effort: p.effort || "", style: p.style || "app" });
    delete p.chat;
    l.els.inner.replaceChildren();
    Object.assign(c, { on: false, over: false, loaded: true, talk: [], trail: [], step: "", plan: [], last: null, text: null, work: null, sub: null, helped: false });
    c.helpers.clear();
    l.helping = 0;
    c.cards.clear();
    c.asks.clear();
    Object.assign(l, { status: "ready", waiting: false });
    app.changed();
    focus(p);
    then?.();
  };
  if (!c.on) return go();
  c.next = go;
  c.stopped = true;
  post("stop", { id: p.id });
}

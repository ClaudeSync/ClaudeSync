// One live team over two computers. The computer that starts the team runs it: the board, the turns and the messages are
// there, in crew.js. The friend's computer brings some of its own Claudes along, after the friend has said yes and picked them.
//
// Everything goes through the encrypted room. The friend's side never sends a finished message for Claude, only the parts of
// one, and each side writes the marks around them itself. So nothing from the other computer can pass for the person's word.
import { attr, friendly, inside, letter, notice, opening, NOTES, shortPath, since, word } from "./crew.js";

/** How long a lost connection may take to come back before the team ends, and how large one message may be. */
const PATIENCE = 120000, MOST = 300000;
/** A friend's program that never stops waking somebody is cut off some turns after the ones that were agreed on. */
const SPARE = 5;

const line = (s, most = 160) => inside(s).replace(/\s+/g, " ").slice(0, most);
const words = (s, most = 30000) => inside(typeof s === "string" ? s : "").slice(0, most);
const whole = (n, most = 1e6) => (Number.isInteger(n) && n >= 0 && n <= most ? n : 0);
const tint = (c) => (/^#[\da-f]{6}$/i.test(c) ? c : "#8b8d98");
const rows = (x, most) => (Array.isArray(x) ? x.slice(0, most).filter((r) => r && typeof r === "object") : []);
const id = () => crypto.randomUUID();
const size = (body) => new TextEncoder().encode(JSON.stringify(body)).length;

/** Carries messages in order, and once each, also if the connection is lost in between. What was not confirmed is sent again. */
export class Line {
  constructor({ send, got, lost, patience = PATIENCE }) { Object.assign(this, { send, got, lost, patience, up: false, no: 0, seen: 0, out: [], asked: 0 }); }
  say(body) {
    this.out.push({ ...body, n: ++this.no });
    if (this.up) this.send({ ...this.out.at(-1), ack: this.seen });
  }
  /** For what is only true right now. It is not kept, because there is a newer one after the connection is back. */
  now(body) { if (this.up) this.send({ ...body, ack: this.seen }); }
  hear(m) {
    if (Number.isInteger(m.ack)) this.out = this.out.filter((x) => x.n > m.ack);
    if (m.op === "sync") { this.asked = 0; for (const x of this.out) this.send({ ...x, ack: this.seen }); return; }
    if (!m.n) { if (m.op !== "ack") this.got(m); return; }
    if (m.n > this.seen + 1) { if (this.asked !== this.seen + 1) { this.asked = this.seen + 1; this.now({ op: "sync" }); } return; }
    const fresh = m.n === this.seen + 1;
    if (fresh) this.seen = m.n;
    this.now({ op: "ack" });
    if (fresh) this.got(m);
  }
  link(up) {
    this.up = up;
    clearTimeout(this.timer);
    if (up) { this.asked = 0; this.send({ op: "sync", ack: this.seen }); } else this.timer = setTimeout(() => this.lost(), this.patience);
  }
  shut() { clearTimeout(this.timer); this.up = false; }
}

/** Both sides of a shared team. The app gives it:
      post(id, body)         sends something to the friend
      me(), friend()         the names of the two people
      crew                   the live team that this computer runs
      tell, busy, doing      what crew.js gets as well, for the chats of this computer
      free()                 whether an invitation can be shown now
      ready(ids)             why these chats cannot start now, or ""
      halt(ids)              stops these chats
      show(), invited(), over(message, bad), told(message, bad), hand(from, to, words) */
export class Pair {
  constructor(app) {
    Object.assign(this, app);
    Object.assign(this, { up: false, lines: new Map(), dead: new Set(), host: null, asked: null, run: null, old: null });
  }

  // ---- The connection

  line(key) {
    const l = new Line({ patience: this.patience, send: (body) => this.post(key, body), got: (m) => this.got(key, m), lost: () => this.lost(key) });
    l.up = this.up;
    this.lines.set(key, l);
    return l;
  }
  link(up) {
    this.up = up;
    // Also when it says "connected" twice: what was on its way in between may be gone.
    for (const l of this.lines.values()) if (up || l.up) l.link(up);
    if (this.host) this.host.board = "";
    if (this.run) this.run.seen = "";
    if (up) { this.share(); this.report(); }
    this.show();
  }
  /** The person left the room, or joined another one. */
  reset() {
    this.stopAll("The connection to your friend was ended, and with it the team.");
    for (const [key, l] of this.lines) { l.shut(); this.dead.add(key); }
    this.lines.clear();
    this.up = false;
  }
  hear({ id: key, body }) {
    if (!body || typeof body !== "object" || typeof key !== "string") return;
    const l = this.lines.get(key);
    if (l && body.op === "gone") return this.lost(key, true);
    if (l) { l.hear(body); return this.tidy(key); }
    if (body.op === "gone") return;
    if (body.op === "invite" && body.n === 1 && !this.dead.has(key)) return this.line(key).hear(body);
    this.post(key, { op: "gone" });
  }
  /** Nothing more is said here, but the last words still have to arrive. */
  close(key) {
    const l = this.lines.get(key);
    if (!l) return;
    l.closing = true;
    if (!l.up) l.link(false);
    this.tidy(key);
  }
  tidy(key) {
    const l = this.lines.get(key);
    if (!l?.closing || l.out.length) return;
    l.shut();
    this.lines.delete(key);
    this.dead.add(key);
  }
  lost(key, gone = false) {
    // Someone who has just come back has not said their name yet.
    const l = this.lines.get(key), name = [this.host, this.run].find((x) => x?.key === key)?.other || this.friend();
    l?.shut();
    this.lines.delete(key);
    this.dead.add(key);
    if (!l || l.closing) return;
    this.stopAll(gone ? `The team stopped: ClaudeSync was closed on ${name}'s computer.` : `The team stopped: the connection to ${name} was lost.`, key);
  }
  /** Ends whatever is going on, without a word to the other side. */
  stopAll(message, key = "") {
    if (this.host && (!key || this.host.key === key)) {
      const { on } = this.host;
      this.host = null;
      if (on) this.crew.end(message, true); else this.told(message.replace("The team stopped", "No team"), true);
    }
    if (this.asked && (!key || this.asked.key === key)) { this.asked = null; this.invited(); }
    if (this.run && (!key || this.run.key === key)) this.finish(message, true);
    this.show();
  }
  got(key, m) {
    if (m.op === "invite") return this.invitation(key, m);
    if (this.host?.key === key) return this.fromGuest(m);
    if (this.asked?.key === key && m.op === "over") { this.asked = null; this.close(key); this.told(`${this.friend()} took the invitation back.`); this.invited(); return; }
    if (this.run?.key === key) return this.fromHost(m);
  }

  // ---------------------------------------------------------------- The side that starts the team

  /** Asks the friend. `members` are the chats of this computer; the first one leads. */
  invite({ goal, turns, together, members }) {
    const key = id(), l = this.line(key);
    this.host = { key, line: l, goal, turns, together, members, other: this.friend(), on: false, far: new Map(), talk: 0, board: "" };
    l.say({ op: "invite", goal, turns, names: members.map((m) => m.name) });
    this.show();
  }
  /** The person does not want to wait for the answer any longer. */
  takeBack() {
    const h = this.host;
    if (!h || h.on) return;
    this.host = null;
    h.line.say({ op: "over" });
    this.close(h.key);
    this.show();
  }
  fromGuest(m) {
    const h = this.host, name = this.friend(), far = typeof m.key === "string" ? h.far.get(m.key) : null;
    if (m.op === "no") {
      if (h.on) return;
      this.host = null;
      this.close(h.key);
      this.told(m.why === "busy" ? `${name} is busy with another team right now. Try again later.` : `${name} said no to the team.`, true);
      return this.show();
    }
    if (m.op === "yes") return h.on ? undefined : this.begin(m);
    if (!h.on) return;
    if (m.op === "call") return this.answer(m, far);
    if (m.op === "turn" && far) {
      far.turns++;
      this.heard(m.state, true);
      return this.crew.finished(far.id, { ok: m.ok === true, limited: m.limited === true });
    }
    if (m.op === "state") return rows(m.list, 8).forEach((s) => this.heard(s)) || this.show();
    if (m.op === "wrote" && far) return this.crew.wrote(far.id, shortPath(line(m.path, 300)));
    if (m.op === "word" && words(m.text)) return this.crew.person(words(m.text), null, attr(name));
    if (m.op === "note" && words(m.text)) return this.crew.run.tasks.length < 60 && this.crew.note(words(m.text, 6000), null, "", attr(name));
    if (m.op === "leave") {
      const why = { limit: "reached a usage limit", closed: "closed one of the chats", ready: "has a chat that is not ready", old: "has a Claude Code that is too old for this", turns: "has used up all turns" }[m.why];
      this.leaving = true;
      this.crew.end(why ? `The team stopped: ${name} ${why}.` : `${name} stopped the team.`, true, "stop");
      this.leaving = false;
      if (!why) this.halt(h.members.map((x) => x.id));
    }
  }
  begin(m) {
    const h = this.host, name = this.friend(), taken = new Set(h.members.map((x) => x.name.toLowerCase()));
    const far = rows(m.members, 8).filter((x) => typeof x.key === "string" && x.key).map((x, i) => {
      const base = `${attr(x.name) || "Claude"} (${attr(name)})`;
      let called = base;
      for (let i = 2; taken.has(called.toLowerCase()); i++) called = `${base} ${i}`;
      taken.add(called.toLowerCase());
      return { key: x.key, id: `far:${i}`, name: called, color: tint(x.color), acct: line(x.acct, 64), far: true, told: 0, turns: 0, last: null };
    });
    const late = far.length ? this.ready(h.members.map((x) => x.id)) : "none";
    if (late) {
      this.host = null;
      h.line.say({ op: "over", text: "The team could not start." });
      this.close(h.key);
      this.told(far.length ? late : `${name} brought no Claude along.`, true);
      return this.show();
    }
    far.forEach((x) => h.far.set(x.key, x));
    const all = [...h.members, ...far];
    h.all = all;
    h.on = true;
    h.line.say({ op: "begin", members: all.map((x) => ({ name: x.name, color: x.color, acct: x.far ? "" : x.shown || "", key: x.key || "" })) });
    this.told(`${name} is in. The team starts.`);
    this.began?.();
    this.crew.start({ goal: h.goal, turns: h.turns, together: h.together, members: all, shared: { me: attr(this.me()), friend: attr(name) } });
  }
  /** One of the friend's Claudes uses a tool of the team. */
  answer(m, far) {
    let text, ok = true;
    try {
      if (!far) throw new Error("There is no team at work right now. Go on by yourself.");
      text = this.crew.call(far.id, String(m.tool), m.input && typeof m.input === "object" ? m.input : {});
    } catch (e) { ok = false; text = String(e.message || e); }
    this.lines.get(this.host?.key)?.say({ op: "answer", no: whole(m.no, 1e9), ok, text });
  }
  heard(s, ended = false) {
    const far = s && typeof s.key === "string" && this.host.far.get(s.key);
    if (!far) return;
    const was = this.atWork(far.id);
    far.last = { told: whole(s.told), turns: whole(s.turns), busy: s.busy === true, state: s.state === "waits" ? "waits" : "", step: line(s.step), steps: (Array.isArray(s.steps) ? s.steps : []).slice(-8).map((x) => line(x)), said: words(s.said, 6000) };
    // It came to rest without the end of a turn: maybe there is something for it, or the team is done.
    if (!ended && was && !this.atWork(far.id) && this.crew.run) { this.crew.offer(); this.crew.calm(); }
  }
  far(member) { return this.host && [...this.host.far.values()].find((x) => x.id === member); }
  /** For crew.js. A message that is still on its way counts as work, and so does the end of a turn that has not arrived yet. */
  atWork(member) { const x = this.far(member); return !!x && (x.told !== (x.last?.told || 0) || x.turns !== (x.last?.turns || 0) || !!x.last?.busy); }
  seen(member) { return this.far(member)?.last || {}; }
  send(member, what) {
    const x = this.far(member);
    if (!x || !what) return false;
    x.told++;
    const { from, ...rest } = what;
    this.host.line.say({ op: "tell", key: x.key, ...rest, ...(from ? { from: this.host.all.findIndex((y) => y.id === from) } : {}) });
    return true;
  }
  /** The team that this computer runs has changed: the friend's board follows. */
  share() {
    const h = this.host, r = this.crew.run;
    if (!h?.on || !r) return;
    this.speak(r);
    h.timer ??= setTimeout(() => { h.timer = null; if (this.host === h && this.crew.run) this.board(); }, 250);
  }
  speak(r) {
    const h = this.host, at = (x) => h.all.findIndex((y) => y.id === x);
    for (const t of r.talk.slice(h.talk)) h.line.say({ op: "talk", from: at(t.from), to: at(t.to), friend: !!t.by, text: t.text.slice(0, 30000) });
    h.talk = r.talk.length;
  }
  tasks(r) {
    const at = (x) => this.host.all.findIndex((y) => y.id === x);
    return r.tasks.map((t) => ({ id: t.id, title: t.title, details: t.details.slice(0, 1000), for: at(t.for), by: at(t.by), note: t.note, state: t.state, after: t.after }));
  }
  board() {
    const { crew, host } = this, r = crew.run;
    const body = { op: "board", tasks: this.tasks(r), state: crew.words(), list: r.members.map((m) => { const d = crew.seen(m); return { busy: crew.busy(m.id), waits: d.state === "waits", step: line(d.step) }; }) };
    const now = JSON.stringify(body);
    if (now === host.board || !this.up) return;
    host.board = now;
    host.line.now(body);
  }
  /** crew.js says that the team is over. */
  ended(message, bad, why) {
    const h = this.host;
    if (!h?.on) return;
    clearTimeout(h.timer);
    const r = this.crew.old, done = !bad && !why;
    if (done && r) {
      const lead = h.all[0], last = since(r.members[0].before, this.doing(lead.id)).said;
      if (last) r.talk.push({ from: lead.id, by: "", to: null, text: words(last), at: Date.now() });
    }
    if (r && !this.leaving) {
      this.speak(r);
      h.line.say({ op: "over", tasks: this.tasks(r), done, stop: why === "stop", text: line(message, 300) });
    }
    this.host = null;
    this.close(h.key);
  }

  // ---------------------------------------------------------------- The side that was invited

  invitation(key, m) {
    const goal = words(m.goal, 20000), turns = whole(m.turns, 100);
    if (!goal || !turns || this.host || this.asked || this.run || !this.free()) {
      this.lines.get(key).say({ op: "no", why: "busy" });
      return this.close(key);
    }
    this.asked = { key, goal, turns, names: (Array.isArray(m.names) ? m.names : []).slice(0, 20).map((n) => attr(n)).filter(Boolean), at: Date.now() };
    this.invited();
    this.show();
  }
  refuse() {
    if (!this.asked) return;
    const { key } = this.asked;
    this.asked = null;
    this.lines.get(key).say({ op: "no", why: "" });
    this.close(key);
    this.show();
  }
  /** The friend's team gets these chats: { id, name, color, acct }. */
  accept(members, together) {
    const { key, goal, turns } = this.asked;
    this.asked = this.old = null;
    this.run = { key, goal, turns, together, since: Date.now(), other: this.friend(), line: this.lines.get(key), begun: false, calls: new Map(), no: 0, state: "", talk: [], tasks: [], files: new Map(), warned: new Set(), seen: "",
      members: members.map((m, i) => ({ ...m, key: String(i + 1), told: 0, turns: 0, used: 0, started: false, before: this.doing(m.id) })) };
    this.run.line.say({ op: "yes", members: this.run.members.map(({ key, name, color, acct }) => ({ key, name, color, acct })) });
    this.show();
  }
  mine() { return this.run?.members.filter((m) => !m.far) || []; }
  fromHost(m) {
    const r = this.run, who = (n) => r.members[Number.isInteger(n) ? n : -1];
    if (m.op === "begin" && !r.begun) {
      const all = rows(m.members, 40), here = this.mine();
      r.members = all.map((x, i) => {
        const own = here.find((y) => y.key === x.key), name = attr(x.name) || "Claude";
        return own ? Object.assign(own, { name }) : { id: `far:${i}`, name, color: tint(x.color), acct: line(x.acct, 64), far: true };
      });
      r.begun = true;
    } else if (m.op === "tell") this.deliver(m, who);
    else if (m.op === "answer") {
      const c = r.calls.get(m.no);
      r.calls.delete(m.no);
      if (c) { clearTimeout(c.timer); if (m.ok === true) c.yes(words(m.text, MOST)); else c.no(new Error(line(m.text, 1000))); }
    } else if (m.op === "talk") {
      const from = who(m.from), to = who(m.to), text = words(m.text);
      // The person of this computer sees their own words at once.
      if (!from && m.friend === true) return;
      r.talk.push({ from: from?.id || null, by: from ? "" : r.other, to: to?.id || null, text, at: Date.now() });
      if (from) this.hand(from.id, to?.id || null, line(text, 60));
    } else if (m.op === "board") {
      this.read(m.tasks, who);
      r.state = line(m.state, 300);
      rows(m.list, 40).forEach((s, i) => { const x = r.members[i]; if (x?.far) x.last = { busy: s.busy === true, waits: s.waits === true, step: line(s.step) }; });
    } else if (m.op === "over") {
      if (m.tasks) this.read(m.tasks, who);
      const ids = this.mine().map((x) => x.id);
      this.finish(m.done === true ? `The team has finished. ${r.other} has the result.` : m.stop === true ? `${r.other} stopped the team.` : line(m.text, 300) || "The team stopped.", m.done !== true);
      if (m.stop === true) this.halt(ids);
      this.close(r.key);
    }
    this.show();
  }
  read(tasks, who) {
    this.run.tasks = rows(tasks, 60).map((t) => ({ id: whole(t.id), title: line(t.title, 120), details: words(t.details, 1000), for: who(t.for)?.id || null, by: who(t.by)?.id || null, note: words(t.note, 1500),
      state: ["open", "doing", "done"].includes(t.state) ? t.state : "open", after: (Array.isArray(t.after) ? t.after : []).slice(0, 60).map((n) => whole(n)), from: "x" }));
  }
  /** Something for one of the Claudes here. It is put together on this side, from checked parts. */
  deliver(m, who) {
    const r = this.run, me = this.mine().find((x) => x.key === m.key);
    if (!me || !r.begun) return;
    me.told++;
    if (m.what !== "word" && me.used >= r.turns + SPARE) return this.leave("turns", `The team stopped: ${me.name} has used all turns.`, true);
    const lead = r.members[0], from = who(m.from);
    let ok = true;
    if (m.what === "open") {
      if (me.started) return this.report();
      me.started = true;
      ok = this.tell(me.id, opening({ goal: r.goal, together: r.together, members: r.members, other: r.other, from: r.other }, r.members.indexOf(me)), true);
    } else {
      const text = m.what === "letter" && from ? letter(from.name, words(m.text), 30000)
        : m.what === "word" ? letter(friendly(r.other), words(m.text), 30000)
        : m.what === "ready" ? notice(NOTES.ready(whole(m.task), m.yours === true))
        : m.what === "alone" ? notice(NOTES.alone(lead.name)) : "";
      if (text) ok = this.tell(me.id, text, false);
    }
    if (!ok) this.leave("ready", `The team stopped: ${me.name} is not ready.`, true);
    else this.report();
  }

  // What app.js asks of whatever team is at work. crew.js has the same.
  has(member) { return this.mine().some((m) => m.id === member); }
  member(member) { return this.run?.members.find((m) => m.id === member); }
  words() { const r = this.run; return !this.up ? `Waiting for the connection to ${r.other}` : r.begun ? r.state || "The team starts" : `Waiting for ${r.other} to start the team`; }
  /** A tool of the team, used by a Claude here. The answer comes from the friend's computer. */
  call(member, tool, input) {
    const r = this.run, me = this.mine().find((m) => m.id === member);
    if (!me) throw new Error("There is no team at work right now. Go on by yourself.");
    const body = { op: "call", no: ++r.no, key: me.key, tool, input };
    if (size(body) > MOST) throw new Error("That is too much at once for the other computer. Send it in parts.");
    return new Promise((yes, no) => {
      const timer = setTimeout(() => { r.calls.delete(body.no); no(new Error("The other computer does not answer right now. Go on with what you can do without it, and look again later. It may still get this.")); }, this.slow ?? 60000);
      r.calls.set(body.no, { yes, no, timer });
      r.line.say(body);
    });
  }
  person(message, to = null) {
    const r = this.run, text = inside(message);
    if (!text) return false;
    for (const m of this.mine().filter((x) => (!to || x.id === to) && (to || x.started))) {
      m.used = Math.min(m.used, r.turns - 1);
      if (!this.tell(m.id, to ? message : word(message, "everyone"), true)) { this.leave("ready", `The team stopped: ${m.name} is not ready.`, true); return false; }
    }
    // What is said to one of them in its own chat stays here.
    if (!to) { r.talk.push({ from: null, to: null, text, at: Date.now() }); r.line.say({ op: "word", text: text.slice(0, 30000) }); }
    this.report();
    this.show();
    return true;
  }
  /** A note for one of the Claudes here goes to it directly. One for the whole team goes on the friend's board. */
  note(message, to = null) { if (to) this.person(message, to); else this.run.line.say({ op: "note", text: words(message, 6000) }); }
  /** Whether the board has room for one more note. */
  get full() { return this.run.tasks.length >= 60; }
  wrote(member, path) {
    const r = this.run, me = this.mine().find((m) => m.id === member);
    if (!me) return;
    const key = path.replace(/\//g, "\\").toLowerCase(), by = r.files.get(key) || new Set();
    const other = r.together && [...by].find((x) => x !== member), pair = `${key}|${[member, other].sort().join()}`;
    r.files.set(key, by.add(member));
    if (other && !r.warned.has(pair)) { r.warned.add(pair); this.tell(member, notice(NOTES.both(this.member(other).name, path)), false); }
    r.line.say({ op: "wrote", key: me.key, path: shortPath(path) });
  }
  finished(member, { ok, limited }) {
    const me = this.mine().find((m) => m.id === member);
    if (!me) return;
    me.used++;
    me.turns++;
    this.run.line.say({ op: "turn", key: me.key, ok: !!ok, limited: !!limited, state: this.state(me) });
  }
  state(m) {
    const d = since(m.before, this.doing(m.id));
    return { key: m.key, told: m.told, turns: m.turns, busy: this.busy(m.id), state: d.state || "", step: m.started ? line(d.step) : "", steps: d.steps.map((s) => line(s)), said: m.started ? words(d.said, 6000) : "" };
  }
  /** What the Claudes here are doing goes to the friend a few times a second at most. */
  report() {
    const r = this.run;
    if (!r?.begun) return;
    r.timer ??= setTimeout(() => {
      r.timer = null;
      if (this.run !== r || !this.up) return;
      const list = this.mine().map((m) => this.state(m)), now = JSON.stringify(list);
      if (now !== r.seen) { r.seen = now; r.line.now({ op: "state", list }); }
    }, 300);
  }
  /** The person here ends it, or one of the Claudes here cannot go on. */
  leave(why, message, bad = false) {
    const r = this.run;
    if (!r) return;
    r.line.say({ op: "leave", why });
    this.finish(message, bad);
    this.close(r.key);
  }
  end(message, bad = false, why = "stop") { this.leave(why, message, bad); }
  finish(message, bad) {
    const r = this.run;
    clearTimeout(r.timer);
    this.old = Object.assign(r, { over: message, bad });
    this.run = null;
    for (const c of r.calls.values()) { clearTimeout(c.timer); c.no(new Error("There is no team at work any more. Go on by yourself.")); }
    this.over(message, bad);
  }
}

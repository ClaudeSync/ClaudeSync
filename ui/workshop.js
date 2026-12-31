// The workshop: every account's critter works inside the code that is being written. What they do follows
// what the Claudes really do: typing, reading, running commands, asking, resting, handing work over.
import { BODY } from "./critter.js";

const PX = 3, LINE = 18, FONT = '12px Consolas, "Cascadia Mono", monospace';
const canvas = document.createElement("canvas");
const g = canvas.getContext("2d");
const still = matchMedia("(prefers-reduced-motion: reduce)");
/** id -> critter; keeps its place while the list around it changes. */
const actors = new Map();
/** id -> the code that this critter is writing. */
const boards = new Map();
const sparks = [];
let crowd = 1;
let W = 0, H = 0, char = 7, now = 0, timer = 0, visible = false;

export function open(el) {
  el.prepend(canvas);
  new ResizeObserver(() => {
    const scale = devicePixelRatio || 1, r = el.getBoundingClientRect();
    [W, H] = [r.width, r.height];
    canvas.width = Math.round(W * scale);
    canvas.height = Math.round(H * scale);
    g.setTransform(scale, 0, 0, scale, 0, 0);
    g.font = FONT;
    char = g.measureText("m").width || 7;
    tick();
  }).observe(el);
}
/** Calls `f` with the id of a critter that was clicked. */
export function onPick(f) {
  const at = (ev) => [...actors.values()].filter((o) => o.x !== null && Math.abs(ev.offsetX - o.x) < (o.small ? 16 : 25) && ev.offsetY > o.y - (o.small ? 24 : 38) && ev.offsetY < o.y + 16).at(-1);
  canvas.addEventListener("click", (ev) => { const o = at(ev); if (o) f(o.id); });
  canvas.addEventListener("pointermove", (ev) => { const o = at(ev); canvas.style.cursor = o ? "pointer" : ""; canvas.title = o ? o.label : ""; });
}
export function show(on) { if (on !== visible) { visible = on; tick(); } }

const LASTING = { generating: "think", waiting: "ask", limited: "sleep", away: "sleep", crashed: "sleep" };
/** The critters that are there, in order: { id, from, label, color, mood, real }. `real` ones get detailed news through act().
    One with `from` is a helper: small, it comes out of that critter and goes back into it when it is done. */
export function cast(list) {
  const ids = new Set(list.map((a) => a.id));
  for (const [id, o] of actors) {
    if (ids.has(id)) continue;
    if (o.small && ids.has(o.from) && visible && !still.matches && !o.leaving) { o.leaving = true; o.walk = null; }
    else if (!o.leaving || !ids.has(o.from)) { actors.delete(id); boards.delete(id); }
  }
  const big = list.filter((a) => !a.from), slots = new Map();
  list.forEach((a) => {
    let o = actors.get(a.id);
    const boss = a.from && actors.get(a.from);
    if (!o) {
      actors.set(a.id, o = { id: a.id, x: null, y: 0, act: "rest", until: 0, face: -1, seed: Math.random() * 9, small: !!a.from, from: a.from, born: performance.now() });
      if (boss && boss.x !== null) { o.x = boss.x; o.y = boss.y; burst(boss, a.color); }
    }
    o.leaving = false;
    if (a.from) { o.slot = slots.get(a.from) || 0; slots.set(a.from, o.slot + 1); }
    const mood = LASTING[a.mood] || "rest";
    Object.assign(o, { label: a.label, color: a.color, place: a.from ? 0 : big.length - 1 - big.indexOf(a) });
    crowd = Math.max(1, big.length);
    if (o.mood !== mood) { o.mood = mood; if (!(a.real && mood === "think")) o.act = mood === "think" && !a.real ? "run" : mood; }
  });
  tick();
}
/** Something happened: think, read, write, run, ask, ok, oops, talk, rest, sleep. */
export function act(id, what, text = "") {
  const o = actors.get(id);
  if (!o) return;
  if (what === "write" || (what === "run" && text)) {
    const code = (what === "run" ? `> ${text}` : text).replace(/\t/g, "  ");
    const b = boards.get(id);
    if (b && code.startsWith(b.text.slice(0, 40)) && code.length >= b.text.length) b.text = code;
    else boards.set(id, { text: code, shown: 0, at: now });
  }
  if (what === "ok" || what === "oops" || what === "talk") {
    o.flash = what;
    o.until = performance.now() + 1300;
    if (what !== "talk") burst(o, what === "ok" ? "#8fb573" : "#8f8c83");
  } else o.act = what;
  tick();
}
/** One critter carries its work over to the next. */
export function hand(from, to) {
  const o = actors.get(from), other = actors.get(to);
  if (o && other) o.walk = { to, step: 0 };
  const b = boards.get(from);
  if (b) b.shown = b.text.length;
  tick();
}
/** One critter walks over to another and says something. Without `to`, it calls it out to everyone. */
export function tell(from, to, words) {
  const o = actors.get(from), other = actors.get(to);
  if (!o) return;
  words = words.replace(/[`*_#]/g, "");
  o.words = words.length > 44 ? `${words.slice(0, 43)}…` : words;
  if (other && other !== o) o.walk = { to, step: 0, words: true };
  else Object.assign(o, { flash: "say", until: performance.now() + 3200 });
  tick();
}
function burst(o, color) {
  if (still.matches) return;
  for (let i = 0; i < 9; i++) sparks.push({ x: o.x, y: o.y - 24, vx: (Math.random() - 0.5) * 130, vy: -40 - Math.random() * 90, life: 0.8, color });
}

// ---------------------------------------------------------------- Movement

const ground = () => H - 20;
/** How far apart the critters stand. */
const step = () => Math.min(96, (W - 120) / crowd);
const home = (o) => {
  const boss = o.small && actors.get(o.from);
  if (boss) return home(boss) + (o.slot % 2 ? 1 : -1) * (31 + Math.floor(o.slot / 2) * 20);
  return W - 58 - o.place * step();
};
function columns() {
  // With many at work, only the latest pieces of code have room.
  const list = [...boards].filter(([id]) => actors.has(id)).slice(-4);
  const width = Math.max(150, (W - 24) / Math.max(1, list.length));
  return list.map(([id, b], i) => ({ id, b, x: 14 + i * width, width: width - 18 }));
}
function rows(b, col) {
  const wide = Math.max(8, Math.floor((col.width - 30) / char) - 6);
  const lines = b.text.slice(0, Math.floor(b.shown)).split("\n");
  const most = Math.max(2, Math.floor((H - 34) / LINE));
  return { first: Math.max(0, lines.length - most), lines: lines.slice(-most).map((l) => (l.length > wide ? `${l.slice(0, wide - 1)}…` : l)) };
}
function goal(o, cols) {
  if (o.leaving) { const boss = actors.get(o.from); return boss ? [boss.x, boss.y] : [home(o), ground()]; }
  if (o.walk) {
    const other = actors.get(o.walk.to);
    if (!other) o.walk = null;
    else return o.walk.step === 2 ? [home(o), ground()] : [other.x + (other.x > o.x ? -46 : 46), ground()];
  }
  const col = cols.find((c) => c.id === o.id) || cols[0];
  if (o.act === "write" && col?.id === o.id) {
    const { lines } = rows(col.b, col);
    return [col.x + 30 + lines.at(-1).length * char + 24, 12 + lines.length * LINE];
  }
  if (o.act === "read" && col) {
    const { lines } = rows(col.b, col), span = Math.max(60, col.width - 90);
    return [col.x + 50 + ((Math.sin(now * 0.7 + o.seed) + 1) / 2) * span, 12 + Math.max(2, Math.ceil(lines.length / 2)) * LINE];
  }
  return [home(o), ground()];
}
function move(dt) {
  const cols = columns();
  for (const { b } of cols) {
    const left = b.text.length - b.shown;
    if (left > 0) b.shown = still.matches ? b.text.length : Math.min(b.text.length, b.shown + dt * Math.max(45, left / 2.5));
  }
  let busy = false;
  for (const o of actors.values()) {
    if (o.x === null) { o.x = W + 40; o.y = ground(); }
    const [x, y] = goal(o, cols);
    const dx = x - o.x, dy = y - o.y, far = Math.hypot(dx, dy);
    const reach = (o.act === "write" && !o.walk ? 420 : 230) * dt;
    o.moving = far > 1.5;
    if (still.matches || far <= reach) { o.x = x; o.y = y; } else { o.x += (dx / far) * reach; o.y += (dy / far) * reach; }
    if (Math.abs(dx) > 2) o.face = Math.sign(dx);
    else if (o.act === "write") o.face = 1;
    if (o.leaving && far < 6) {
      const boss = actors.get(o.from);
      actors.delete(o.id);
      boards.delete(o.id);
      if (boss) { Object.assign(boss, { flash: "got", until: performance.now() + 900 }); burst(boss, o.color); }
      busy = true;
      continue;
    }
    if (o.walk && far < 4) {
      if (o.walk.step === 2) o.walk = null;
      else if (o.walk.step === 1) { if (o.flash !== "say") o.walk.step = 2; }
      else {
        const other = actors.get(o.walk.to);
        o.walk.step = o.walk.words ? 1 : 2;
        // Whoever has something to say stays until it is said.
        if (o.walk.words) { Object.assign(o, { flash: "say", until: performance.now() + 2600 }); o.face = Math.sign(other.x - o.x) || 1; }
        Object.assign(other, { flash: "got", until: performance.now() + 1100 });
        burst(other, "#e9b872");
      }
    }
    if (o.until && performance.now() > o.until) { o.flash = null; o.until = 0; }
    busy ||= o.moving || o.walk || o.leaving || o.flash || o.act !== "rest";
  }
  for (const s of sparks) { s.x += s.vx * dt; s.y += s.vy * dt; s.vy += 260 * dt; s.life -= dt; }
  for (let i = sparks.length; i--;) if (sparks[i].life <= 0) sparks.splice(i, 1);
  return busy || sparks.length > 0 || cols.some(({ b }) => b.shown < b.text.length);
}

// ---------------------------------------------------------------- Drawing

const dot = (x, y, w, h, color) => { g.fillStyle = color; g.fillRect(Math.round(x), Math.round(y), w * PX, h * PX); };
const TOKENS = /(\/\/.*|#(?![\da-f]{3}).*|<!--.*)|("(?:[^"\\]|\\.)*"?|'(?:[^'\\]|\\.)*'?|`[^`]*`?)|\b(const|let|var|function|return|if|else|for|while|import|from|export|class|def|new|async|await|fn|pub|use|struct|in|of|try|catch|true|false|null|None|True|False|self|this)\b|(\b\d[\d.]*\b)|(<\/?[a-zA-Z][\w-]*|\/?>)/g;
const INK = ["", "#7b786f", "#8fb573", "#d97757", "#e0b35c", "#7ea6d9"];
function writeLine(text, x, y) {
  let at = 0;
  const piece = (s, color) => { g.fillStyle = color; g.fillText(s, x + at * char, y); at += s.length; };
  let last = 0;
  for (const m of text.matchAll(TOKENS)) {
    if (m.index > last) piece(text.slice(last, m.index), "#c9c5b9");
    piece(m[0], INK[m.slice(1).findIndex((v) => v !== undefined) + 1]);
    last = m.index + m[0].length;
  }
  piece(text.slice(last), "#c9c5b9");
}
function drawCode(cols) {
  g.font = FONT;
  g.textAlign = "left";
  if (!cols.length) {
    g.fillStyle = "#6f6c63";
    g.fillText(`// The workshop is open.${W > 460 ? " Give a Claude something to do." : ""}`, W > 460 ? 44 : 14, 12 + LINE);
    return;
  }
  for (const { b, x, width } of cols) {
    const { first, lines } = rows(b, { width });
    lines.forEach((line, i) => {
      const y = 12 + (i + 1) * LINE - 5;
      g.fillStyle = "#55524b";
      g.textAlign = "right";
      g.fillText(String(first + i + 1), x + 20, y);
      g.textAlign = "left";
      writeLine(line, x + 30, y);
    });
    if (Math.floor(now * 2) % 2) { g.fillStyle = "#d97757"; g.fillRect(x + 31 + lines.at(-1).length * char, 12 + (lines.length - 1) * LINE + 3, 2, LINE - 5); }
  }
}
function drawCritter(o) {
  if (!o.small) return drawBody(o);
  // Grows out of its Claude, and stays at a bit over half of its size.
  const size = 2 / 3 * (still.matches ? 1 : Math.min(1, 0.25 + (performance.now() - o.born) / 500));
  g.save();
  g.translate(Math.round(o.x), Math.round(o.y));
  g.scale(size, size);
  // Drawn around zero, so that its squares stay sharp.
  drawBody(Object.assign(Object.create(o), { x: 0, y: 0 }));
  g.restore();
}
function drawBody(o) {
  const t = now + o.seed, asleep = o.act === "sleep" && !o.walk;
  const doing = o.flash || (o.walk ? "walk" : o.act);
  const lively = !still.matches;
  let hop = 0;
  if (lively) {
    if (doing === "ask" || doing === "got") hop = Math.max(0, Math.sin(t * 6)) * 7;
    else if (doing === "write") hop = Math.floor(t * 9) % 2 * 2;
    else if (o.moving) hop = Math.abs(Math.sin(t * 13)) * 4;
    else if (doing === "run") hop = Math.floor(t * 5) % 2 * 1.5;
    else hop = Math.sin(t * 2) > 0.92 ? 1.5 : 0;
  }
  // Small ones only move by whole squares, or gaps would show between their rows.
  if (o.small) hop = Math.round(hop / PX) * PX;
  const left = o.x - 7 * PX, top = o.y - 11 * PX - hop;
  const color = asleep ? "#8d6a5c" : o.color;
  const flip = o.face < 0;
  const at = (x, w) => left + (flip ? 14 - x - w : x) * PX;
  g.fillStyle = "rgb(0 0 0 / .28)";
  g.fillRect(Math.round(left + 6), Math.round(o.y), 30, 3);
  BODY.forEach((row, y) => {
    for (const m of row.matchAll(/b+|s+/g)) dot(at(m.index, m[0].length), top + y * PX, m[0].length, 1, m[0][0] === "b" ? color : "#8fb573");
  });
  [2, 4, 9, 11].forEach((x, i) => {
    const up = lively && (o.moving || doing === "write") && Math.floor(t * 12) % 2 === i % 2 ? 1 : 0;
    dot(at(x, 1), top + 9 * PX, 1, 2 - up * 0.7, color);
  });
  const shut = asleep || (lively && t % 4.2 < 0.13);
  // The eyes look where the critter is going.
  const look = doing === "write" || o.moving ? 1 : 0;
  for (const x of [4, 9]) dot(at(x + look, 1), top + (shut ? 5 : 4) * PX, 1, shut ? 0.5 : 2, "#1f1e1d");
  props(o, doing, left, top, at, t);
  g.font = '11px "Hanken Grotesk", "Segoe UI", sans-serif';
  g.textAlign = "center";
  if (!o.small && Math.abs(o.y - ground()) < 6 && !o.walk) { g.fillStyle = "#b5b2a8"; const fits = Math.max(4, Math.min(13, Math.floor((step() - 4) / 6))); g.fillText(o.label.length > fits ? `${o.label.slice(0, fits - 1)}…` : o.label, o.x, H - 5); }
}
function props(o, doing, left, top, at, t) {
  const right = left + 14 * PX;
  if (doing === "think") for (let i = 0; i < 3; i++) { if (Math.floor(t * 3) % 4 > i || still.matches) dot(right - 4 + i * 6, top - 4 - i * 5, 1 + i * 0.4, 1 + i * 0.4, "#b5b2a8"); }
  if (doing === "ask") { dot(o.x - 1, top - 18, 1, 3, "#e9b872"); dot(o.x - 1, top - 6, 1, 1, "#e9b872"); }
  if (doing === "sleep") {
    g.font = "bold 12px Consolas, monospace"; g.fillStyle = "#8f8c83"; g.textAlign = "left";
    const f = (t * 0.6) % 1;
    g.fillText("z", right + f * 8, top + 4 - f * 14); g.fillText("Z", right + 9, top - 12);
  }
  if (doing === "write") { // A pencil, down on the line.
    const w = Math.floor(t * 9) % 2 * 2;
    dot(at(-2, 1) + w, top + 5 * PX, 1, 1, "#e0b35c"); dot(at(-3, 1) + w, top + 6 * PX, 1, 1, "#e0b35c"); dot(at(-4, 1) + w, top + 7 * PX, 1, 1, "#faf9f5");
  }
  if (doing === "read") { // A magnifying glass.
    const x = o.face < 0 ? left - 16 : right + 2, y = top + 8;
    g.strokeStyle = "#d6d3c8"; g.lineWidth = 3; g.strokeRect(x, y, 11, 11);
    dot(o.face < 0 ? x + 12 : x - 3, y + 12, 1, 2, "#d6d3c8");
    g.fillStyle = "rgb(126 166 217 / .3)"; g.fillRect(x + 1, y + 1, 9, 9);
  }
  if (doing === "run") { // A laptop with output running over its screen.
    const x = o.face < 0 ? left - 32 : right + 2, y = o.y - 24;
    dot(x, y, 10, 6.4, "#4a4945"); g.fillStyle = "#161514"; g.fillRect(x + 3, y + 3, 24, 13);
    for (let i = 0; i < 3; i++) { g.fillStyle = i % 2 ? "#8fb573" : "#7ea6d9"; g.fillRect(x + 5, y + 5 + i * 4, 4 + ((Math.floor(t * 7) * 7 + i * 11) % 17), 2); }
    dot(x - 3, y + 19, 12, 1, "#6b6962");
  }
  if (doing === "talk" || doing === "got" || doing === "say") {
    const text = doing === "say" ? o.words : doing === "got" ? "Thanks!" : "Done!";
    g.font = 'bold 11px "Hanken Grotesk", "Segoe UI", sans-serif'; g.textAlign = "center";
    const w = g.measureText(text).width + 14, x = (o.small ? o.x : Math.max(w / 2 + 4, Math.min(W - w / 2 - 4, o.x))), y = o.small ? top - 24 : Math.max(2, top - 24);
    g.fillStyle = "#faf9f5"; g.beginPath(); g.roundRect(x - w / 2, y, w, 18, 6); g.fill(); g.fillRect(o.x - 3, y + 17, 6, 4);
    g.fillStyle = "#1f1e1d"; g.fillText(text, x, y + 13);
  }
  if (doing === "walk" && !o.walk.step && o.walk.words) { // A letter.
    const y = top - 15;
    dot(o.x - 11, y, 7.4, 4.4, "#faf9f5"); g.strokeStyle = "#d97757"; g.lineWidth = 1.5; g.beginPath(); g.moveTo(o.x - 10, y + 1); g.lineTo(o.x, y + 7); g.lineTo(o.x + 10, y + 1); g.stroke();
  } else if (doing === "walk" && !o.walk.step) { // The work, held up high.
    const y = top - 17;
    dot(o.x - 12, y, 8, 5, "#faf9f5"); for (let i = 0; i < 3; i++) { g.fillStyle = INK[2 + i]; g.fillRect(o.x - 9, y + 3 + i * 4, 10 + (i * 5) % 8, 2); }
  }
}
function paint() {
  g.clearRect(0, 0, W, H);
  drawCode(columns());
  g.fillStyle = "#3b3a37";
  g.fillRect(12, ground() + 3, W - 24, 1);
  [...actors.values()].sort((a, b) => a.y - b.y).forEach(drawCritter);
  for (const s of sparks) dot(s.x, s.y, 1, 1, s.color);
}
/** Draws one frame and plans the next: 30 a second while something happens, 5 while everyone rests. */
function tick() {
  clearTimeout(timer);
  if (!visible || !W || document.hidden) return;
  const time = performance.now() / 1000, dt = Math.min(0.1, Math.max(0.001, time - now));
  now = time;
  const busy = move(dt);
  paint();
  if (still.matches && !busy) return;
  timer = setTimeout(() => requestAnimationFrame(tick), busy ? 25 : 190);
}
document.addEventListener("visibilitychange", tick);

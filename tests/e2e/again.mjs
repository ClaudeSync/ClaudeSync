// Second half: continues from the state run.mjs leaves behind. Usage: node again.mjs <quit A> <start A> <profile dir of A>
import { Browser, until, wait } from "./cdp.mjs";
import { execFileSync } from "node:child_process"; import fs from "node:fs"; import path from "node:path";
const [quit, start, dir] = process.argv.slice(2);
let a = new Browser(9333); const b = new Browser(9334); let passed = 0;
const ok = (n, v = true) => { if (!v) throw new Error(`FAILED: ${n}`); passed++; console.log("ok  ", n); };
const pages = async (x) => (await x.targets()).filter((t) => t.url.startsWith("https://claude.ai"));
const mouse = async (app, tab, type, x, y, buttons = 0, clickCount = 0) => (await app.tab(tab))("Input.dispatchMouseEvent", { type, x, y, button: buttons || type === "mouseReleased" ? "left" : "none", buttons, clickCount });
const rects = () => a.app("[...document.querySelectorAll('.panel')].map(p=>[p.querySelector('.who').textContent+p.offsetLeft,p.offsetLeft,p.offsetWidth])");
const drag = async (from, to) => { const ui = await a.ui(); await mouse(a, ui, "mouseMoved", ...from); await mouse(a, ui, "mousePressed", ...from, 1, 1); for (let i = 1; i <= 6; i++) { await mouse(a, ui, "mouseMoved", from[0] + ((to[0] - from[0]) * i) / 6, from[1] + ((to[1] - from[1]) * i) / 6, 1); await wait(40); } await mouse(a, ui, "mouseReleased", ...to, 0, 1); await wait(400); };
const centre = (sel, i = 0) => a.app(`(()=>{const r=[...document.querySelectorAll(${JSON.stringify(sel)})].filter(e=>e.offsetParent)[${i}].getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()`);

await a.app("document.querySelector('#shared-toggle').click()"); await wait(400);
// Resize
const before = await rects(); const s = await centre(".split.col"); await drag(s, [s[0] + 90, s[1]]);
const after = await rects();
ok("dragging a border resizes", Math.abs(after[0][2] - before[0][2] - 90) <= 2 && Math.abs(after[1][2] - before[1][2] + 90) <= 2);
const widths = await Promise.all((await pages(a)).map((t) => a.eval(t.id, "innerWidth"))), holes = await a.app("[...document.querySelectorAll('.hole')].map(h=>Math.round(h.getBoundingClientRect().width))");
ok("the chats follow their panels", [...widths].sort().join() === [...holes].sort().join());
// Reorder
const names = () => a.app("[...document.querySelectorAll('.panel')].sort((x,y)=>x.offsetLeft-y.offsetLeft).map(p=>p.querySelector('.who').textContent).join()");
const was = await names(); await drag(await centre(".grip", 0), await centre(".grip", 1));
ok(`dragging a title swaps chats (${was} -> ${await names()})`, (await names()) !== was);
// Columns
await a.app("[...document.querySelectorAll('#cols button')].find(b=>b.textContent==='1').click()"); await wait(400);
ok("one per row stacks them", (await a.app("new Set([...document.querySelectorAll('.panel')].map(p=>p.offsetLeft)).size")) === 1);
await a.app("[...document.querySelectorAll('#cols button')].find(b=>b.textContent==='Auto').click()"); await wait(300);
// Big and back
await a.app("document.querySelector('.panel [title=\"Show only this chat\"]').click()"); await wait(300);
ok("one chat can fill the window", (await a.app("[...document.querySelectorAll('.panel')].filter(p=>!p.hidden).length")) === 1);
await a.app("[...document.querySelectorAll('.panel')].find(p=>!p.hidden).querySelector('[title=\"Show all chats\"]').click()"); await wait(300);
// Ctrl+Tab from inside a chat
const active = () => a.app("document.querySelector('.panel.active')?.dataset.id");
const first = await active(); const send = await a.tab((await pages(a))[0].id);
for (const type of ["rawKeyDown", "keyUp"]) await send("Input.dispatchKeyEvent", { type, key: "Tab", code: "Tab", windowsVirtualKeyCode: 9, modifiers: 2 });
await wait(400); console.log(`      Ctrl+Tab via debugger: ${first} -> ${await active()}`);
// Draft kept across restart
await a.app("(()=>{const e=[...document.querySelectorAll('.draft textarea')].find(e=>e.offsetParent);e.value='unfinished thought';e.dispatchEvent(new Event('input',{bubbles:true}))})()");
const urls = (await pages(a)).map((t) => t.url).sort().join(), order = await names();
execFileSync("bash", ["-c", quit]);
await until("B sees A leave", () => b.app("/Waiting for them/.test(document.querySelector('#friend').innerText)"), 12000);
ok("closing: the friend sees it at once");
await until("processes gone", async () => { try { await a.targets(); return false; } catch { return true; } });
await wait(1500); execFileSync("bash", ["-c", start]); a = new Browser(9333);
await until("chats back", async () => (await pages(a)).length === 3);
ok("reopening: same chats", (await until("urls", async () => (await pages(a)).map((t) => t.url).sort().join() === urls)));
ok("reopening: still signed in", (await until("users", async () => { const u = await Promise.all((await pages(a)).map((t) => a.eval(t.id, "document.querySelector('#user')?.textContent"))); return u.sort().join() === "alice,alice,bob"; })));
ok("reopening: same order", (await until("order", async () => (await names()) === order)));
ok("reopening: draft is still there", await a.app("[...document.querySelectorAll('.draft textarea')].some(e=>e.value==='unfinished thought')"));
await until("friend back", () => a.app("/Alex[^]*Studio/.test(document.querySelector('#friend').innerText)")); await until("friend back on B", () => b.app("/Sam[^]*Personal/.test(document.querySelector('#friend').innerText)"));
ok("reopening: reconnects by itself");
ok("shared prompts kept", await a.app("document.querySelector('#shared-toggle').innerText.includes('(1)')"));
// Hidden account
await a.app("document.querySelector('[title=\"Edit Personal\"]').click()"); await a.app("document.querySelector('.card input[type=checkbox]').click();document.querySelector('.card .primary').click()");
await until("hidden", () => b.app("!document.querySelector('#friend').innerText.includes('Personal')"));
ok("a private account disappears for the friend");
// Remove an account
const cookies = () => fs.readdirSync(dir, { recursive: true }).filter((f) => f.endsWith("Cookies")).filter((f) => fs.readFileSync(path.join(dir, f)).includes("claude.ai")).length;
const had = cookies(); await a.app("document.querySelector('[title=\"Edit Personal\"]').click()");
await a.app("document.querySelector('.card .danger').click()"); ok("removing asks first", (await a.app("document.querySelector('.card .danger').textContent")).startsWith("Really"));
await a.app("document.querySelector('.card .danger').click()");
await until("removed", () => a.app("!document.querySelector('#mine').innerText.includes('Personal')"));
ok("removed from the list, its chats closed", (await pages(a)).length === 2);
await until(`cookies erased (had ${had})`, () => cookies() < had); ok("its sign-in is erased from disk");
ok("the other account is still signed in", (await a.eval((await pages(a))[0].id, "document.querySelector('#user').textContent")) === "alice");
// Leaving
await a.app("document.querySelector('#friend .main').click()"); await a.app("document.querySelector('.card .danger').click()");
await until("left", () => a.app("document.querySelector('.card h3').textContent==='Invite or join'")); await until("B alone", () => b.app("/Waiting/.test(document.querySelector('#friend').innerText)"));
ok("cancelling the code ends the connection");
console.log(`\n${passed} checks passed`); process.exit(0);

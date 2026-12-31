// Drives two running copies of the app (debugging ports 9333 and 9334) through everything two friends do.
import { Browser, until, wait } from "./cdp.mjs";
import fs from "node:fs"; import path from "node:path"; import { execFileSync } from "node:child_process";
const shots = process.argv[2];
const a = new Browser(9333), b = new Browser(9334);
let passed = 0, work, home, work2;
const ok = (name, v = true) => { if (!v) throw new Error(`FAILED: ${name}`); passed++; console.log("ok  ", name); };
const q = JSON.stringify;
const click = (app, text, scope = "body") => app.app(`(()=>{const e=[...document.querySelectorAll(${q(scope)}+' button')].find(e=>e.offsetParent!==null&&(e.textContent.trim()===${q(text)}||e.title===${q(text)}||e.ariaLabel===${q(text)}));if(!e)throw Error('no button '+${q(text)});e.click()})()`);
const type = (app, sel, text, i = 0) => app.app(`(()=>{const e=document.querySelectorAll(${q(sel)})[${i}];if(!e)throw Error('no field '+${q(sel)});e.focus();e.value=${q(text)};e.dispatchEvent(new Event('input',{bubbles:true}))})()`);
const states = (app) => app.app("[...document.querySelectorAll('.panel')].sort((x,y)=>x.offsetTop-y.offsetTop||x.offsetLeft-y.offsetLeft).map(p=>p.querySelector('.state').textContent.replace(/ \\d+:\\d+/,''))");
const pages = async (app) => (await app.targets()).filter((t) => !t.url.includes("app.localhost"));
const key = async (app, tab, k, code, mod = 0) => { const send = await app.tab(tab); for (const type of ["keyDown", "keyUp"]) await send("Input.dispatchKeyEvent", { type, key: k, code: k, windowsVirtualKeyCode: code, modifiers: mod, text: type === "keyDown" && k === "Enter" ? "\r" : undefined }); };
const who = (app, id) => app.eval(id, "document.querySelector('#user')?.textContent");
const box = (app, id) => app.eval(id, "window.boxText?.()");
const sent = (app, id) => app.eval(id, "window.sent||[]");
/** Picture of what the person sees: the interface with every chat drawn into its place. */
async function shot(app, name, order = [work, home, work2]) {
  if (!shots) return;
  const cap = async (id) => Buffer.from((await (await app.tab(id))("Page.captureScreenshot", { format: "png" })).result.data, "base64");
  const base = path.join(shots, `${name}.png`); fs.writeFileSync(base, await cap(await app.ui()));
  const holes = await app.app("[...document.querySelectorAll('.panel')].filter(p=>!p.hidden).map(p=>{const r=p.querySelector('.hole').getBoundingClientRect();return [Math.round(r.x),Math.round(r.y),Math.round(r.width),Math.round(r.height)]})");
  if (await app.app("document.getElementById('modal').hidden")) for (const p of order.filter(Boolean).map((id) => ({ id }))) {
    const [w, h] = await app.eval(p.id, "[innerWidth,innerHeight]");
    const i = holes.findIndex((r) => r && Math.abs(r[2] - w) < 2 && Math.abs(r[3] - h) < 2); if (i < 0) continue;
    const part = path.join(shots, "part.png"); fs.writeFileSync(part, await cap(p.id));
    execFileSync("convert", [base, part, "-geometry", `+${holes[i][0]}+${holes[i][1]}`, "-composite", base]); holes[i] = null;
  }
}
async function hello(app, name) { await until("welcome", () => app.app("!!document.querySelector('.card input')")); await type(app, ".card input", name); await click(app, "Start"); await until("tour", () => app.app("!!document.querySelector('.guide')?.offsetParent")); }
const web = async (app) => { await until("kinds", () => app.app("!!document.querySelector('.option')")); await app.app("[...document.querySelectorAll('.option')].find(b=>b.textContent.startsWith('claude.ai')).click()"); };
async function addAccount(app, label, user) {
  const before = new Set((await pages(app)).map((t) => t.id));
  await click(app, "Add account", "#side"); await type(app, ".card input", label); await click(app, "Add", ".card"); await until("kinds", () => app.app("!!document.querySelector('.option')")); await app.app("[...document.querySelectorAll('.option')].find(b=>b.textContent.startsWith('claude.ai')).click()");
  const tab = await until("panel", async () => (await pages(app)).find((t) => !before.has(t.id)));
  await until("sign-in strip", () => app.app("[...document.querySelectorAll('.panel')].at(-1).querySelector('.strip').hidden===false"));
  const i = await app.app("document.querySelectorAll('.strip input').length-1");
  await type(app, ".strip input", `https://claude.ai/magic-link?u=${user}`, i);
  await app.app(`document.querySelectorAll('.strip')[${i}].querySelector('button').click()`);
  await until(`${user} signed in`, async () => (await who(app, tab.id)) === user);
  return tab.id;
}

await Promise.all([hello(a, "Sam"), hello(b, "Alex")]);
await click(b, "Skip the tour"); let steps = 1; while (steps < 30 && !(await a.app("document.querySelector('.guide h3').textContent")).startsWith("That")) { await a.app("document.querySelector('.guide .foot .primary').click()"); await wait(60); steps++; }
await click(a, "Start", ".guide"); ok(`tour has ${steps} steps and ends`, steps === 16 && await a.app("document.querySelector('#tour').hidden && !document.querySelector('main').inert"));
await shot(a, "1-start");
work = await addAccount(a, "Work", "alice");
ok("sign in through a pasted link");
home = await addAccount(a, "Personal", "bob");
ok("two accounts signed in at once, separately", (await who(a, work)) === "alice" && (await who(a, home)) === "bob");
await click(a, "Open another Work chat");
await web(a); work2 = await until("second chat", async () => (await pages(a)).find((t) => ![work, home].includes(t.id))?.id);
await until("same account", async () => (await who(a, work2)) === "alice");
ok("a second chat of the same account needs no new sign-in");
await until("all ready", async () => (await states(a)).join() === "Ready,Ready,Ready");
ok("sign-in cookie is out of reach for page scripts", !(await a.eval(work, "document.cookie")).includes("session"));
await shot(a, "2-three-chats");

// Usage rings: claude.ai pages are not read, Claude's own page shows the limits there
const ring = (i) => a.app(`document.querySelectorAll('.panel')[${i}].querySelector('.meter').click()`), size = (id) => a.eval(id, "innerWidth+'x'+innerHeight+(document.hidden?' hidden':'')");
const full = await size(home); await ring(1); await until("the usage window", () => a.app("/does not read claude.ai pages/.test(document.querySelector('.menu')?.innerText)")); await wait(300);
ok("the usage window has room above the page", await a.app("(()=>{const m=document.querySelector('.menu').getBoundingClientRect();return m.width>200&&m.height>120&&m.right<=innerWidth&&m.bottom<=innerHeight})()") && (await size(home)) !== full); await shot(a, "2-usage", []);
await a.app("document.querySelector('.menu button').click()"); await until("Claude's usage page", async () => (await a.eval(home, "location.href")) === "https://claude.ai/settings/usage"); await until("the page is back", async () => (await size(home)) === full);
await a.app("document.querySelectorAll('.panel')[1].querySelector('[aria-label=Back]').click()"); await until("the chat again", async () => (await a.eval(home, "location.pathname")) === "/new"); await until("ready again", async () => (await states(a)).join() === "Ready,Ready,Ready"); ok("the rings lead to Claude's own usage page and back");

// Individual
await type(a, ".draft textarea", "First line\nSecond \"line\" with <b>marks</b> & 👋");
await a.app("document.querySelector('.draft textarea').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',ctrlKey:true,bubbles:true}))");
await until("prompt in the box", async () => (await box(a, work)) === "First line\nSecond \"line\" with <b>marks</b> & 👋");
await until("waiting state", async () => (await states(a))[0] === "Press Enter to send");
ok("individual: draft lands in the message box, line breaks and symbols intact");
await wait(700);
ok("individual: nothing is sent by the app", (await sent(a, work)).length === 0 && (await sent(a, home)).length === 0);
ok("individual: other chats untouched", !(await box(a, home)) && !(await box(a, work2)));
await key(a, work, "Enter", 13);
await until("answering", async () => (await states(a))[0] === "Answering…");
ok("activity: answering is noticed");
await shot(a, "3-answering");
await until("finished", async () => (await states(a))[0] === "Ready", 9000);
const log = await a.app("document.querySelector('.panel .feed').innerText");
ok("activity: the panel lists what happened", /Message sent/.test(log) && /Answer finished/.test(log) && /1 message today/.test(await a.app("document.querySelector('.count').textContent")));
await until("title", () => a.app("document.querySelector('.panel .title').textContent.startsWith('First line')"));

// Broadcast, with something already typed in one chat
await a.eval(home, "document.querySelector('.ProseMirror').focus()");
await (await a.tab(home))("Input.insertText", { text: "half a thought" });
await click(a, "Broadcast");
await a.app("(async()=>{for(let i=0;i<3;i++){document.querySelectorAll('.chip')[i].click();await new Promise(r=>setTimeout(r,30))}})()");
await type(a, "#all", "Same question for everyone");
await shot(a, "4-broadcast");
await click(a, "Put in 3 chats");
await until("prepared everywhere", async () => (await states(a)).every((s) => s === "Press Enter to send"));
ok("broadcast: prepared in all three", (await box(a, work)) === "Same question for everyone" && (await box(a, work2)) === "Same question for everyone");
ok("broadcast: text that was already there is kept", (await box(a, home)).startsWith("half a thought") && (await box(a, home)).endsWith("Same question for everyone"));
ok("broadcast: still nothing sent", (await sent(a, work)).length === 1 && (await sent(a, home)).length === 0 && (await sent(a, work2)).length === 0);
await type(a, "#all", "Better question"); await click(a, "Put in 3 chats");
await until("replaced", async () => (await box(a, work)) === "Better question" && (await box(a, work2)) === "Better question");
ok("broadcast: a corrected prompt replaces the earlier one");
await until("settled", async () => (await states(a)).every((s) => s === "Press Enter to send"));
await shot(a, "5-ready");
await Promise.all([work, home, work2].map((id) => key(a, id, "Enter", 13)));
await until("three at once", async () => (await states(a)).every((s) => s === "Answering…"));
ok("three chats answer at the same time");
await until("done", async () => (await states(a)).every((s) => s === "Ready"), 9000);

// Multi-prompt
await click(a, "Multi-prompt");
await until("three fields", () => a.app("document.querySelectorAll('[data-draft]').length===3"));
for (const [i, t] of ["one", "two LIMIT", "three"].entries()) await type(a, "[data-draft]", t, i);
await shot(a, "6-multi");
await click(a, "Put in 3 chats");
const order = [work, home, work2];
await until("different prompts", async () => { const v = await Promise.all(order.map((id) => box(a, id))); return v.join("|") === "one|two LIMIT|three"; });
ok("multi-prompt: each chat gets its own");
await until("settled", async () => (await states(a)).every((s) => s === "Press Enter to send"));
await key(a, home, "Enter", 13);
await until("limit", async () => (await states(a))[1] === "Limit reached");
ok("a usage limit is shown, not worked around");
await click(a, "Individual");

// Links
await a.eval(home, "document.querySelector('#out').click()"); await wait(800);
ok("links never replace the chat", (await a.eval(home, "location.host")) === "claude.ai");

// Task board
await click(a, "Task board"); await a.app("document.querySelector('[aria-label=\"New note\"]').click()"); await until("the note", () => a.app("!!document.querySelector('.sticky textarea')"));
await type(a, ".sticky textarea", "Note for the web"); await a.app("document.querySelector('.sticky textarea').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}))"); await wait(100);
await a.app("document.querySelector('.sticky .give').click()"); await until("menu", () => a.app("!!document.querySelector('.menu')")); const before = (await sent(a, work)).length;
await a.app("[...document.querySelectorAll('.menu button')].find((b)=>b.innerText.includes('you press Enter there')).click()");
await until("filled in", async () => (await box(a, work)) === "Note for the web"); await wait(600); await until("the note has landed", () => a.app("/Press Enter in its chat/.test(document.querySelector('[data-col=do]').innerText)"), 5000);
const doing = await a.app("document.querySelector('[data-col=do]').innerText"), more = (await sent(a, work)).length - before; if (more || !/Press Enter in its chat/.test(doing)) console.log("     ", more, q(doing), q(await a.app("document.querySelector('#board').innerText")));
ok("a note for claude.ai is only filled in", !more && /Press Enter in its chat/.test(doing));
await key(a, work, "Enter", 13); await until("note done", () => a.app("/Note for the web/.test(document.querySelector('[data-col=done]').innerText)"), 9000);
ok("and is done when the answer is there"); await click(a, "Task board");

// Friend
await click(a, "Invite or join"); await click(a, "Create an invite code");
const code = await until("code", () => a.app("document.querySelector('.code')?.textContent"));
await shot(a, "7-invite");
const his = await addAccount(b, "Studio", "carol");
await click(b, "Invite or join"); await type(b, ".card input", "ABC"); await click(b, "Join");
await until("typo message", () => b.app("document.querySelector('.err')?.textContent.includes('not complete')"));
await type(b, ".card input", ` ${code.toLowerCase().replaceAll("-", " ")} `); await click(b, "Join");
await until("A sees B", () => a.app("document.querySelector('#friend').innerText.includes('Alex')&&document.querySelector('#friend').innerText.includes('Studio')"));
await until("B sees A", () => b.app("/Sam[^]*Work[^]*Personal/.test(document.querySelector('#friend').innerText)"));
ok("invite code connects both, sloppy typing included");
for (const app of [a, b]) await app.app("dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))");
await key(b, his, "x", 88); await b.eval(his, "document.querySelector('.ProseMirror').focus()");
await (await b.tab(his))("Input.insertText", { text: "hi" }); await key(b, his, "Enter", 13);
await until("live activity", () => a.app("/Studio\\s+Answering/.test(document.querySelector('#friend').innerText)"), 4000);
ok("friend's activity shows up live");

await click(a, "Send a draft to Alex for Studio"); await type(a, ".card textarea", "Try this one"); await click(a, "Send draft");
await until("receipt", () => a.app("document.querySelector('#notice').innerText.includes('received your draft')"));
ok("draft reaches the friend's inbox, with receipt", await b.app("document.querySelector('.tabs').innerText.includes('Drafts 1')"));
ok("a friend's draft never touches the message box", !(await box(b, his)));

for (const app of [a, b]) await app.app("document.querySelector('#shared-toggle').click()");
await click(a, "New shared prompt"); await type(a, "#shared input", "Weekly summary"); await type(a, "#shared .edit textarea", "Summarise this week");
await until("note arrives", () => b.app("document.querySelector('#shared .list').innerText.includes('Weekly summary')"));
await b.app("document.querySelector('#shared .pick').click()");
await until("typing shown", () => b.app("document.querySelector('.typing').textContent.includes('Sam is typing')&&document.querySelector('#shared .edit textarea').readOnly"));
await type(a, "#shared .edit textarea", "Summarise this week in 5 points");
await until("live text", () => b.app("document.querySelector('#shared .edit textarea').value==='Summarise this week in 5 points'"));
ok("shared prompt updates live and shows who is typing");
await until("released", () => b.app("!document.querySelector('#shared .edit textarea').readOnly"), 8000);
await type(b, "#shared .edit textarea", "Alex was here");
await until("edit comes back", () => a.app("document.querySelector('#shared .edit textarea').value==='Alex was here'"));
ok("both can edit");
await shot(a, "8-together");
console.log(`\n${passed} checks passed`);
process.exit(0);

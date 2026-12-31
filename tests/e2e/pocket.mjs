// The phone's page and the computer's page, talking to each other in a browser, with a made-up Claude Code behind the
// computer. Needs Playwright with Chromium. `node pocket.mjs [folder for pictures]`
import { createRequire } from "node:module"; import http from "node:http"; import fs from "node:fs";
const { chromium } = createRequire(process.env.PLAYWRIGHT || "/")("playwright");
const root = new URL("../../", import.meta.url), shots = process.argv[2];
const kinds = { html: "text/html", css: "text/css", js: "text/javascript", woff2: "font/woff2", txt: "text/plain" };
const serve = (...dirs) => new Promise((ok) => { const s = http.createServer((q, r) => { if (q.url === "/favicon.ico") { r.statusCode = 204; return r.end(); } const f = q.url === "/" ? "index.html" : q.url.slice(1); for (const d of dirs) try { const b = fs.readFileSync(new URL(d + f, root)); r.setHeader("content-type", kinds[f.split(".").pop()]); return r.end(b); } catch {} r.statusCode = 404; r.end(); }).listen(0, () => ok(s)); });
const [pcAt, phAt] = await Promise.all([serve("ui/"), serve("ios/ui/", "ui/")]);
const browser = await chromium.launch(), errors = [];
let bad = 0;
const ok = (name, x, more = "") => { if (!x) bad++; console.log(x ? "ok  " : "FAIL", name, x ? "" : more); };
const wait = (ms) => new Promise((f) => setTimeout(f, ms));

// ---- Both pages, and between them what the program does
const pc = await (await browser.newContext({ viewport: { width: 1360, height: 860 } })).newPage();
const ph = await (await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true })).newPage();
const posts = [], phonePosts = [];
let on = false, sleeping = [];
const toPc = (e) => pc.evaluate((e) => receive(e), e), toPhone = (e) => ph.evaluate((e) => receive(e), e);
const fakes = {
  tick: ({ ms }) => setTimeout(() => toPc({ ev: "tick" }).catch(() => {}), ms),
  phone_send: ({ msg }) => { if (on) toPhone({ ev: "msg", msg }).catch(() => {}); },
};
for (const [page, name, list, act] of [[pc, "pc", posts, fakes], [ph, "phone", phonePosts, { send: ({ msg }) => { if (on) toPc({ ev: "phone", id: "ph1", msg }); } }]]) {
  page.setDefaultTimeout(5000);
  page.on("pageerror", (e) => { errors.push(e); console.log("PAGE ERROR", name, e.stack); });
  page.on("console", (m) => { if (m.type() === "error") { errors.push(m); console.log("CONSOLE", name, m.text()); } });
  await page.exposeFunction("fromPage", (s) => { const x = JSON.parse(s); list.push(x); act[x.cmd]?.(x); });
  await page.addInitScript(() => { window.ipc = { postMessage: (s) => window.fromPage(s) }; });
}
const last = (f) => posts.findLast(f), shot = async (name) => { if (shots) { await wait(350); await ph.screenshot({ path: `${shots}/pocket-${name}.png` }); } };
const text = (sel) => ph.locator(sel).innerText(), until = async (name, f, more) => { for (let i = 0; i < 50; i++) { if (await f()) return ok(name, true); await wait(80); } ok(name, false, more ? String(await more()).slice(0, 500) : ""); };

// ---- The computer
await pc.goto(`http://127.0.0.1:${pcAt.address().port}/`);
const F = "C:\\Users\\Sam\\my-website", id = "11111111-1111-4111-8111-11111111111";
const code = (n, acct, x = {}) => ({ id: `p${n}`, acct, kind: "code", style: "app", session: id + n, begun: false, folder: F, mode: "default", model: "", title: "", zoom: 1, draft: "", last: "", activity: false, log: [], ...x });
await toPc({ ev: "init", version: "2.5.0", notes: [], room: null, device: "d", folders: ["C:\\Users\\Sam\\Documents", "C:\\Users\\Sam\\Desktop"], phones: [], state: { v: 1, toured: true, me: { name: "Sam", color: "#d97757" }, mode: "single", folders: [F, "C:\\Users\\Sam\\recipes"], picked: [],
  accounts: [{ id: "a1", label: "Work", color: "#d97757", code: { own: true } }, { id: "a2", label: "Personal", color: "#7ea6d9", code: { own: false } }, { id: "a3", label: "Free one", color: "#9bbf7a", chats: [{ id: "22222222-2222-4222-8222-222222222222", title: "Holiday in Portugal", at: Date.now() - 86400e3 }] }],
  panels: [code(1, "a1"), code(2, "a2"), { id: "w1", acct: "a3", url: "https://claude.ai/chat/22222222-2222-4222-8222-222222222222", title: "Holiday in Portugal", zoom: 1, draft: "", last: "", activity: false, log: [] }, code(4, "a1", { style: "term", begun: true, title: "Server logs" })] } });
for (const [a, own] of [["a1", true], ["a2", false]]) await toPc({ ev: "checked", account: a, own, state: { found: true, signed: true, email: `${a}@example.com`, plan: own ? "max" : "pro" } });
const later = (h) => new Date(Date.now() + h * 3600e3).toISOString(), W = (u, h) => ({ utilization: u, resets_at: later(h) });
for (let i = 0; i < 2; i++) { await wait(120); const a = last((x) => x.cmd === "usage")?.account; await toPc({ ev: "usage", account: a, answer: { rate_limits_available: true, rate_limits: { five_hour: W(a === "a1" ? 42 : 12, 2.2), seven_day: W(a === "a1" ? 81 : 30, 60) } } }); }
await toPc({ ev: "chats", lists: [{ account: "a1", code: [{ id: "33333333-3333-4333-8333-333333333333", title: "Fix the contact form", at: Date.now() - 3600e3, folder: F }, { id: "44444444-4444-4444-8444-444444444444", title: "Sort the holiday photos", at: Date.now() - 3 * 86400e3, folder: "C:\\Users\\Sam\\Pictures" }], imported: [] }, { account: "a2", code: [], imported: [{ id: "55555555-5555-4555-8555-555555555555", title: "Bread without kneading", at: Date.now() - 9 * 86400e3 }] }], exports: [] });

// The dialog with the code
await pc.click("#phone"); await wait(100);
ok("the dialog asks for a code", !!last((x) => x.cmd === "phone_pair"));
await toPc({ ev: "pairing", code: "7K2QD-ABCDE-FGH12-34567", qr: { size: 2, path: "M0 0h1v1h-1zM1 1h1v1h-1z" } });
ok("and shows it, also as a picture", (await pc.locator(".code").innerText()) === "7K2QD-ABCDE-FGH12-34567" && await pc.locator(".qr path").count() === 1);
if (shots) await pc.screenshot({ path: `${shots}/pocket-pc.png` });

// ---- The phone, for the first time
await ph.goto(`http://127.0.0.1:${phAt.address().port}/`);
await toPhone({ ev: "init", computer: null, version: "2.5.0", prefs: null });
ok("asks for the code", (await text("#pair h1")) === "Your Claudes, on your phone"); await shot("1-pair");
await toPhone({ ev: "code", code: "7K2QD-ABCDE-FGH12-34567" });
ok("a scanned code waits for a tap", (await ph.locator("#pair input").inputValue()).startsWith("7K2QD") && !phonePosts.some((x) => x.cmd === "pair"));
await ph.click("#pair .primary"); await wait(100);
ok("the tap connects", phonePosts.at(-1).cmd === "pair" && phonePosts.at(-1).code === "7K2QD-ABCDE-FGH12-34567" && (await text("#pair .primary")).includes("Looking"));
await toPhone({ ev: "pair_failed", why: "Your computer did not answer." }); ok("says why it failed", (await text("#pair .err")).includes("did not answer") && await ph.locator("#pair .primary").isEnabled());
await ph.click("#pair .primary"); await toPhone({ ev: "paired", computer: "SAMS-PC" });
await toPc({ ev: "phones", list: [{ id: "ph1", name: "iPhone", since: Date.now(), on: false }], fresh: "iPhone" });
ok("the computer says that it worked", (await pc.locator("#modal h3").innerText()) === "iPhone is connected"); await pc.click("#modal .primary");
ok("nothing to see yet, only the search", (await text("#t-chats")).includes("Looking for your computer"));

const connect = async () => { on = true; await toPhone({ ev: "link", link: { state: "online", direct: true } }); await toPc({ ev: "phone", id: "ph1", msg: { t: "online" } }); await toPc({ ev: "phones", list: [{ id: "ph1", name: "iPhone", since: Date.now(), on: true }] }); };
await connect();
await until("the accounts arrive", async () => (await ph.locator(".acc").count()) === 3, () => text("#t-chats"));
ok("with their chats", (await text("#t-chats")).includes("Server logs") && (await text("#t-chats")).includes("Holiday in Portugal"), await text("#t-chats"));
ok("and their limits", (await ph.locator(".acc .meter").first().getAttribute("aria-label")) === "5-hour limit: 42% used, Weekly limit: 81% used", await ph.locator(".acc .meter").first().getAttribute("aria-label"));
ok("no sign-in details", !JSON.stringify(posts.filter((x) => x.cmd === "phone_send")).includes("example.com"));
ok("the computer shows the phone", (await pc.locator("#phone").getAttribute("title")) === "iPhone is connected");
await shot("2-chats");
await ph.locator(".acc .meter").first().click(); await until("the limits open", async () => (await text("#sheet")).includes("5-hour limit")); await shot("3-usage"); await ph.locator("#sheet .soft").click();

// ---- Writing to Claude
const L = (n) => { const run = last((x) => x.cmd === "start" && x.id === n)?.run; return (line) => toPc({ ev: "line", id: n, run, line }); };
await ph.locator(".acc .line").first().click();
await until("an empty chat says so", async () => (await text("#inner")).includes("What should Work do?"), () => text("#inner"));
await ph.fill("#under textarea", "Make the start page friendlier"); await shot("4-new"); await ph.click("#under .go");
await until("the message reaches Claude Code", () => last((x) => x.cmd === "say" && x.message?.type === "user")?.message.message.content[0].text === "Make the start page friendlier");
await until("and shows up on the phone", async () => (await ph.locator("#inner .u").count()) === 1 && (await text("#inner .u")) === "Make the start page friendlier");
ok("the box is empty again", (await ph.inputValue("#under textarea")) === "");
let one = L("p1");
await one({ type: "system", subtype: "init", session_id: `${id}1` });
await one({ type: "stream_event", event: { type: "content_block_start", content_block: { type: "text" } } });
let said = "";
for (const t of ["I'll look ", "at the page first. ", "**One** moment."]) { said += t; await one({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: t } } }); await wait(170); }
await until("the answer comes in while it is written", async () => (await text("#inner .a")).includes("One moment."), () => text("#inner"));
ok("only what is new was sent", posts.some((x) => x.msg?.t === "page" && Object.keys(x.msg.add).length));
await one({ type: "assistant", content: [{ type: "text", text: said }, { type: "tool_use", id: "t1", name: "Read", input: { file_path: `${F}\\index.html` } }] });
await one({ type: "user", content: [{ type: "tool_result", id: "t1", text: "<h1>Welcome</h1>" }] });
await until("steps show up", async () => (await text("#inner .step")).includes("Read index.html"), () => text("#inner"));
await ph.locator("#inner .step summary").first().click(); await until("and open", async () => (await text("#inner .step")).includes("<h1>Welcome</h1>"), () => text("#inner .step"));
await ph.locator("#inner .step summary").first().click();

// ---- Permission
const perm = (rid, name, input, more = {}) => one({ type: "control_request", request_id: rid, request: { subtype: "can_use_tool", tool_name: name, tool_use_id: `u-${rid}`, input, ...more } });
const answered = (rid) => last((x) => x.cmd === "say" && x.message?.response?.request_id === rid)?.message.response.response;
await one({ type: "assistant", content: [{ type: "tool_use", id: "u-r1", name: "Edit", input: { file_path: `${F}\\index.html`, old_string: "<h1>Welcome</h1>", new_string: "<h1>Hi, good to see you!</h1>" } }] });
await perm("r1", "Edit", { file_path: `${F}\\index.html`, old_string: "<h1>Welcome</h1>", new_string: "<h1>Hi, good to see you!</h1>" }, { permission_suggestions: [{ type: "setMode", mode: "acceptEdits" }] });
await until("a question for permission comes with the change", async () => (await text("#inner .ask")).includes("Hi, good to see you!"), () => text("#inner")); await shot("5-ask");
await ph.click("#inner .ask .primary"); await until("the yes arrives", () => answered("r1")?.behavior === "allow" && answered("r1").updatedInput.new_string.includes("good to see you"));
await until("and the question goes away", async () => (await ph.locator("#inner .ask").count()) === 0);
await perm("r2", "Bash", { command: "npm test", description: "Run the tests" }); await until("commands ask as well", async () => (await text("#inner .ask")).includes("npm test"));
await ph.fill("#inner .ask input", "Not now, only lint"); await ph.locator("#inner .ask .soft").last().click(); await until("a no carries the words", () => answered("r2")?.behavior === "deny" && answered("r2").message.includes("only lint"));
await perm("r3", "AskUserQuestion", { questions: [{ question: "Which colour?", options: [{ label: "Clay", description: "Warm" }, { label: "Blue" }], multiSelect: false }, { question: "Which pages?", options: [{ label: "Start" }, { label: "Contact" }], multiSelect: true }] });
await until("questions come with their choices", async () => (await ph.locator("#inner .choice").count()) === 4); ok("not ready without an answer", await ph.locator("#inner .ask .primary").isDisabled());
await ph.locator("#inner .choice").nth(0).click(); await ph.locator("#inner .choice").nth(2).click(); await ph.locator("#inner .choice").nth(3).click(); await shot("6-question"); await ph.click("#inner .ask .primary");
await until("the answers arrive", () => answered("r3")?.updatedInput.answers["Which pages?"] === "Start, Contact" && answered("r3").updatedInput.answers["Which colour?"] === "Clay", () => JSON.stringify(answered("r3")));
await perm("r4", "Bash", { command: "npm run build" }, { permission_suggestions: [{ type: "addRules", rules: [] }] }); await until("needs a badge on the other page", async () => (await text("#chead .what i")).includes("Needs your OK"));
await ph.click("#chead .icon"); await wait(350); ok("the start page shows who waits", (await text("#needs")).includes("needs your OK") && (await text("#nav i")) === "1", await text("#needs")); await shot("7-needs");
await pc.locator(".ask .primary").click(); await until("answered at the computer, it is gone on the phone", async () => (await ph.locator(".needs").count()) === 0);

// ---- Helpers
await one({ type: "assistant", content: [{ type: "tool_use", id: "h1", name: "Task", input: { description: "Check the links", prompt: "Open every link." } }] }); await one({ type: "system", subtype: "task_started", task_id: "k1", tool_use_id: "h1", task_type: "local_agent", description: "Check the links" });
await one({ parent: "h1", type: "assistant", content: [{ type: "text", text: "Two links are broken." }] });
await ph.locator(".acc .line").first().click(); await until("helpers have a card", async () => (await text("#inner .helper")).includes("Check the links")); await ph.click("#inner .helper");
await until("and a page of their own", async () => (await text("#inner")).includes("Two links are broken.") && (await text("#chead")).includes("Helper of"), () => text("#chat")); await shot("8-helper");
await ph.click("#under .soft"); await until("a helper can be stopped", () => last((x) => x.message?.request?.subtype === "stop_task")?.message.request.task_id === "k1");
await one({ type: "system", subtype: "task_updated", task_id: "k1", patch: { status: "completed" } });
await ph.click("#under .primary"); await until("back in the chat", async () => (await ph.locator("#inner .u").count()) === 1 && (await ph.locator("#inner .helper").count()) === 1);

// ---- Stop, finish, choices
ok("while Claude works there is a stop button", await ph.locator("#under .halt").count() === 1);
await ph.click("#under .halt"); await until("stop arrives", () => !!last((x) => x.message?.request?.subtype === "interrupt")); await one({ type: "result", is_error: false, result: "" });
await until("and Claude rests", async () => (await ph.locator("#under .go:not(.halt)").count()) === 1);
await ph.click("#under .mode"); await wait(250); ok("modes open from below", (await ph.locator(".menu button").count()) === 6 && await ph.locator(".menu button", { hasText: "Bypass" }).isDisabled()); await shot("9-modes");
await ph.locator(".menu button", { hasText: "Accept edits" }).click(); await until("the mode changes on the computer", () => last((x) => x.message?.request?.subtype === "set_permission_mode")?.message.request.mode === "acceptEdits");
await until("and on the phone", async () => (await text("#under .mode")) === "Accept edits"); await wait(350);
ok("Bypass is refused even if asked for", await (async () => { await toPc({ ev: "phone", id: "ph1", msg: { t: "set", re: 9999, chat: "p1", what: "mode", value: "bypassPermissions" } }); await wait(100); return last((x) => x.msg?.re === 9999)?.msg.ok === false && !posts.some((x) => x.message?.request?.mode === "bypassPermissions"); })());
await ph.click("#under .model"); await wait(200); await shot("10-model"); await ph.locator(".menu button", { hasText: "Opus 5.6" }).click(); await until("the model changes", () => last((x) => x.message?.request?.subtype === "set_model")?.message.request.model === "claude-opus-5-6"); await ph.mouse.click(200, 60); await wait(400);
ok("a tap beside the menu only closes it", await ph.locator(".menu").count() === 0 && !(await ph.locator("#chat").isHidden()) && await ph.locator("#veil").isHidden());

// ---- A picture
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
await ph.setInputFiles("#under input[type=file]", { name: "photo.png", mimeType: "image/png", buffer: png }); await until("a photo waits in the box", async () => (await ph.locator("#under .pic").count()) === 1);
await ph.fill("#under textarea", "What is this?"); await ph.click("#under .go"); await until("and goes along", () => { const c = last((x) => x.cmd === "say" && x.message?.type === "user")?.message.message.content; return c?.[0].type === "image" && c[0].source.media_type === "image/jpeg" && c[1].text === "What is this?"; });
one = L("p1"); await one({ type: "assistant", content: [{ type: "text", text: "A single **orange** pixel.\n\n```js\nconst colour = '#d97757';\n```\n\nSee [the page](https://example.org/)." }] }); await one({ type: "result", is_error: false, result: "x" });
await until("finished answers can be copied", async () => (await ph.locator("#inner .answer:last-of-type .acts button").count()) >= 1); await ph.locator("#inner .acts button").last().click(); await until("the text reaches the phone's clipboard", () => phonePosts.findLast((x) => x.cmd === "copy")?.text.startsWith("A single **orange**"));
await ph.locator("#inner .a a").click(); await until("links open outside", () => phonePosts.findLast((x) => x.cmd === "open")?.url === "https://example.org/"); await shot("11-answer");

// ---- While Claude works: its steps, a message in between, and the queue
const user = () => last((x) => x.cmd === "say" && x.message?.type === "user")?.message, words = () => user()?.message.content.at(-1).text;
await until("Claude rests again", async () => !(await ph.locator("#under .halt").count())); await ph.fill("#under textarea", "Three things, please"); await ph.click("#under .go"); await until("the task arrives", () => words() === "Three things, please"); one = L("p1");
await one({ type: "assistant", content: [{ type: "tool_use", id: "td1", name: "TodoWrite", input: { todos: [["Write the text", "completed"], ["Choose the colours", "in_progress"], ["Look at it again", "pending"]].map(([content, status]) => ({ content, status, activeForm: content })) } }] });
await until("the phone shows how far Claude is", async () => /Choose the colours\s*1 of 3/.test(await text("#under .steps-now")), () => text("#under"));
await ph.click("#under .steps-now button"); ok("a tap shows all steps", (await ph.locator("#under .steps-now li").count()) === 3);
await ph.fill("#under textarea", "Blue, not red"); await ph.click("#under .go:not(.halt)"); await until("a message goes along while Claude works", () => words() === "Blue, not red" && user().priority === "next", () => JSON.stringify(user()));
for (const t of ["Then the contact page", "Not this one"]) { await ph.fill("#under textarea", t); await ph.click("#under .wait"); await until(`“${t}” waits`, async () => (await text("#under .later")).includes(t), () => text("#under")); }
ok("nothing of it was sent", words() === "Blue, not red"); await shot("20-steps");
await ph.locator('#under .later [aria-label="Throw it away"]').last().click(); await until("one is thrown away", async () => !(await text("#under .later")).includes("Not this one"));
await one({ type: "result", is_error: false, result: "x" }); await until("the other goes out when Claude is done", () => words() === "Then the contact page"); await until("and leaves the row", async () => await ph.locator("#under .later").isHidden()); await one({ type: "result", is_error: false, result: "x" });

// What the simulator test shows on the phone: `RECORD=ios/desk.json node pocket.mjs`
if (process.env.RECORD) {
  const say = (msg) => toPc({ ev: "phone", id: "ph1", msg }), sent = (f) => last((x) => x.cmd === "phone_send" && f(x.msg)).msg;
  for (const t of ["Write the imprint\nWith the new address", "New pictures for the start page"]) await say({ t: "note", what: "add", text: t });
  await perm("r5", "Edit", { file_path: `${F}\\contact.html`, old_string: "<button>Send</button>", new_string: "<button>Send message</button>" }); await say({ t: "past", re: 5000 }); await wait(700);
  await say({ t: "look", chat: "p1", sub: "" }); await wait(300);
  fs.writeFileSync(new URL(process.env.RECORD, root), JSON.stringify({ now: Date.now(), s: sent((m) => m.t === "state").s, b: sent((m) => m.t === "board").b, page: sent((m) => m.t === "page" && m.first), past: sent((m) => m.re === 5000).list }, null, 1)); console.log("recorded"); process.exit(0);
}

// ---- The other kinds of chats
await ph.click("#chead .icon"); await wait(300);
await ph.locator(".line", { hasText: "Holiday in Portugal" }).click(); ok("claude.ai chats lead to Claude's app", (await text("#sheet")).includes("does not read claude.ai")); await ph.click("#sheet .primary"); ok("with the right address", phonePosts.at(-1).url.endsWith("/chat/22222222-2222-4222-8222-222222222222"));
await ph.locator(".line", { hasText: "Server logs" }).click(); await until("the terminal style can be changed", async () => (await text("#under")).includes("terminal style")); await ph.click("#under .primary"); await until("from the phone", async () => await pc.evaluate(() => true) && (posts.findLast((x) => x.id === "p4" && ["stop", "messages"].includes(x.cmd))), () => JSON.stringify(posts.slice(-3)));
await ph.click("#chead .icon"); await wait(300);

// ---- A new chat, past chats
await ph.locator(".acc .icon").nth(1).click(); await wait(200); await shot("12-newchat"); await ph.locator("#sheet .line", { hasText: "recipes" }).click(); await ph.click("#sheet .primary");
await until("a new chat opens in the chosen folder", async () => (await text("#inner")).includes("Works in recipes") && (await text("#chead")).includes("Personal"), () => text("#chat")); ok("on the computer too", await pc.locator(".panel").count() === 5);
await ph.click("#chead .icon"); await wait(300); await ph.click("#nav button:nth-child(3)"); await until("past chats are listed", async () => (await ph.locator("#pastlist .line").count()) >= 4, () => text("#t-past")); await shot("13-past");
await ph.fill("#t-past input", "contact"); await wait(150); ok("and found", (await ph.locator("#pastlist .line").count()) === 1); await ph.locator("#pastlist .line").click();
await until("an old chat opens", async () => (await text("#chead")).includes("Fix the contact form")); await until("the computer reads it", () => last((x) => x.cmd === "messages")?.chat === "33333333-3333-4333-8333-333333333333");
await toPc({ ev: "messages", id: last((x) => x.cmd === "messages").id, chat: "33333333-3333-4333-8333-333333333333", helpers: [], messages: Array.from({ length: 90 }, (_, i) => [{ type: "user", content: [{ type: "text", text: `Question ${i}` }] }, { type: "assistant", content: [{ type: "text", text: `Answer ${i}` }] }]).flat() });
await until("its end is there first", async () => (await text("#inner")).includes("Answer 89") && !(await text("#inner")).includes("Answer 9\n") && await ph.locator(".older").count() === 1, () => text("#inner"));
await ph.locator(".older").click(); await until("the rest comes when asked for", async () => (await text("#inner")).includes("Question 1\n"), () => text("#inner")); ok("in the right order", (await text("#inner")).indexOf("Answer 88") < (await text("#inner")).indexOf("Question 89"));

// ---- The board
await ph.click("#chead .icon"); await wait(300); await ph.click("#nav button:nth-child(2)"); await ph.click(".bhead .icon"); await ph.fill("#sheet textarea", "Write the imprint\nWith the new address"); await ph.click("#sheet .primary");
await until("a new note hangs on both boards", async () => (await text("#t-board .pile")).includes("Write the imprint")); await shot("14-board");
await ph.locator(".sticky").first().click(); await wait(200); await shot("15-note"); await ph.locator("#sheet .line", { hasText: "Personal" }).first().click(); await until("giving it to a Claude starts it", () => last((x) => x.cmd === "say" && x.message?.type === "user")?.message.message.content[0].text?.startsWith("Write the imprint"));
await ph.locator(".bhead .seg button").nth(1).click(); await until("then it is being done", async () => (await text("#t-board .pile")).includes("Write the imprint")); await ph.locator(".bhead .seg button").nth(2).click(); await until("finished ones are there too", async () => (await ph.locator(".sticky.in-done").count()) >= 1);

// ---- The bar of glass
const bar = await ph.locator("#nav").boundingBox(), lens = () => ph.locator("#lens").boundingBox(), third = bar.width / 3, y = bar.y + bar.height / 2;
await ph.mouse.move(bar.x + third * 1.5, y); await ph.mouse.down(); await ph.mouse.move(bar.x + third * 2, y, { steps: 4 }); await wait(150); const mid = await lens(); await shot("17-glass-drag");
ok("the drop follows the finger", Math.abs(mid.x + mid.width / 2 - (bar.x + third * 2)) < 8, JSON.stringify([mid, bar])); ok("and the page waits for it to be let go", !(await ph.locator("#t-board").isHidden()));
await ph.mouse.move(bar.x + third * 2.6, y, { steps: 3 }); await ph.mouse.up(); await wait(550); ok("then it changes", !(await ph.locator("#t-past").isHidden()) && Math.abs((await lens()).x - (bar.x + 4 + ((bar.width - 8) / 3) * 2)) < 2);
await ph.click("#nav button:nth-child(1)"); await wait(500); await ph.evaluate(() => { document.querySelector("#t-chats").scrollTop = 90; }); await shot("18-glass"); await ph.evaluate(() => { document.querySelector("#t-chats").scrollTop = 1e6; }); await wait(100);
ok("the end of the list comes out from under it", await ph.evaluate(() => [...document.querySelectorAll("#t-chats .line")].at(-1).getBoundingClientRect().bottom < document.querySelector("#nav").getBoundingClientRect().top)); await shot("19-glass-end");
await toPhone({ ev: "native" }); const told = () => phonePosts.findLast((x) => x.cmd === "bar"); await until("the system's bar takes over", async () => told()?.shown === true && told().tab === 0 && await ph.locator("#nav").isHidden(), () => JSON.stringify(told()));
await toPhone({ ev: "tab", tab: 1 }); ok("a tap on it changes the page", !(await ph.locator("#t-board").isHidden()) && told().tab === 1); await ph.locator(".bhead .icon").click(); await wait(100); ok("it makes room for what comes up from below", told().shown === false); await ph.locator("#sheet .soft").click(); await wait(100); ok("and comes back", told().shown === true);
await toPhone({ ev: "tab", tab: 0 }); await ph.locator(".acc .line").first().click(); await wait(100); ok("a chat has the whole screen", told().shown === false); await ph.click("#chead .icon"); await wait(350); ok("the bar is there again after it", told().shown === true); await ph.evaluate(() => document.body.classList.remove("native"));

// ---- Lost and found
on = false; await toPhone({ ev: "link", link: { state: "connecting", network: true } }); await toPc({ ev: "phones", list: [{ id: "ph1", name: "iPhone", since: Date.now(), on: false }] });
ok("says that it looks for the computer", (await text("#lost")).includes("Looking for SAMS-PC")); await ph.click("#nav button:nth-child(1)"); await shot("16-lost");
const before = posts.length; await wait(300); ok("nothing is sent to a phone that is away", !posts.slice(before).some((x) => x.cmd === "phone_send" || x.cmd === "tick"));
await connect(); await until("back again", async () => await ph.locator("#lost").isHidden() && !(await ph.locator("#home").getAttribute("class"))?.includes("old"));
await toPhone({ ev: "link", link: { state: "refused" } }); ok("a removed phone hears about it", (await text("#lost")).includes("does not know this phone"));
await ph.click("#link"); await ph.click("#sheet .primary"); ok("and can start over", phonePosts.at(-1).cmd === "forget"); await toPhone({ ev: "forgotten" }); ok("with the first page", !(await ph.locator("#pair").isHidden()));

ok("no errors on either page", !errors.length);
console.log(bad ? `${bad} FAILED` : "all fine");
await browser.close(); pcAt.close(); phAt.close(); process.exit(bad ? 1 : 0);

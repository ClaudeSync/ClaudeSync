// Progress, follow-ups, the queue, and pictures and videos in a chat: one copy of the app with a real Claude Code, against
// a stand-in for the model. The copy needs a name of its own (src/sys.rs).
// Usage: node follow.mjs <folder with F/claudesync.exe>
import { Browser, until, wait } from "./cdp.mjs"; import fs from "node:fs"; import path from "node:path"; import { spawn, execFileSync } from "node:child_process";
const root = path.resolve(process.argv[2]), dir = path.join(root, "F"), exe = path.join(dir, "claudesync.exe"), work = path.join(dir, "work"), data = path.join(dir, "data"), cfg = path.join(dir, "cfg"), PORT = 9443, API = 8792;
let n = 0; const t0 = Date.now(), kids = [];
const ok = (what, v = true, why = "") => { console.log(`${v ? "ok  " : "FAIL"} ${++n} ${what} (${((Date.now() - t0) / 1000).toFixed(1)}s)`); if (!v) { process.exitCode = 1; if (why) console.log("     ", String(why).slice(0, 1200)); } };
for (const d of [work, data, cfg]) { fs.rmSync(d, { recursive: true, force: true }); fs.mkdirSync(d, { recursive: true }); }
fs.writeFileSync(path.join(cfg, "settings.json"), '{"apiKeyHelper":"echo sk-ant-test-not-real"}'); fs.writeFileSync(path.join(cfg, ".claude.json"), '{"hasCompletedOnboarding":true}');
fs.mkdirSync(path.join(data, "ClaudeSync"), { recursive: true });
fs.writeFileSync(path.join(data, "ClaudeSync", "state.json"), JSON.stringify({ v: 1, toured: true, me: { name: "Sam", color: "#d97757" }, side: true, shop: false, style: "app", folders: [work], picked: [], mode: "single",
  accounts: [{ id: "acc", label: "Work", color: "#d97757", private: false, code: { own: false }, drafts: [], history: [], inbox: [] }],
  panels: [{ id: "p0", acct: "acc", kind: "code", style: "app", session: crypto.randomUUID(), begun: false, folder: work, mode: "acceptEdits", model: "", title: "", zoom: 1, draft: "", last: "", activity: false, log: [] }] }));
const env = { ...process.env, LOCALAPPDATA: data, CLAUDE_CONFIG_DIR: cfg, ANTHROPIC_BASE_URL: `http://127.0.0.1:${API}`, CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1", WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${PORT} --disable-features=CalculateNativeWinOcclusion --disable-backgrounding-occluded-windows --disable-renderer-backgrounding` };
const run = (f, a, m) => { const k = spawn(f, a, { stdio: "ignore", ...m }); kids.push(k); return k; };
let b; const start = () => { run(exe, ["--portable"], { env, cwd: dir }); b = new Browser(PORT); };
const quit = () => { try { execFileSync(exe, ["--quit"], { env, timeout: 9000, stdio: "ignore" }); } catch {} };
const js = (f, ...x) => b.app(`(${f})(${x.map((v) => JSON.stringify(v)).join(",")})`);
const text = (sel) => js((s) => document.querySelector(s)?.innerText || "", sel), chat = () => text(".panel .inner");
const shot = async (name) => { const t = await b.tab(await b.ui()); fs.writeFileSync(path.join(root, `f-${name}.png`), Buffer.from((await t("Page.captureScreenshot", { format: "png" })).result.data, "base64")); };
const click = (t, sel = "body") => until(`button "${t}"`, () => js((t, s) => { const x = [...document.querySelectorAll(`${s} button`)].find((x) => x.offsetParent && !x.disabled && (x.textContent.trim() || x.title).startsWith(t)); x?.click(); return !!x; }, t, sel));
const write = (t, key = {}) => js((t, key) => { const x = document.querySelector(".panel .under textarea"); x.value = t; x.dispatchEvent(new Event("input", { bubbles: true })); if (key) x.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, ...key })); }, t, key);
const busy = () => js(() => !!document.querySelector(".panel .halt")), idle = () => until("Claude is done", async () => !(await busy()), 30000);
const end = async () => { quit(); await wait(1200); kids.forEach((k) => { try { k.kill(); } catch {} }); process.exit(); };
setTimeout(async () => { ok("in time", false); await end(); }, 110000);
try {
  run(process.execPath, [path.join(import.meta.dirname, "api.mjs"), String(API), path.join(root, "f-api.log")]); await wait(300); start();
  await until("the app", () => js(() => !!document.querySelector(".panel .drop.mode")), 60000);

  // Pictures and a video. The page draws them itself, so that no file has to be kept for this.
  const make = await js(async () => {
    const c = Object.assign(document.createElement("canvas"), { width: 320, height: 200 }), g = c.getContext("2d"), paint = (i) => { g.fillStyle = `hsl(${i * 9} 70% 55%)`; g.fillRect(0, 0, 320, 200); g.fillStyle = "#fff"; g.font = "60px sans-serif"; g.fillText(String(i), 120, 120); };
    paint(1); const png = c.toDataURL("image/png"), rec = new MediaRecorder(c.captureStream(20), { mimeType: "video/webm" }), parts = []; rec.ondataavailable = (e) => parts.push(e.data); rec.start();
    for (let i = 0; i < 20; i++) { paint(i); await new Promise((r) => setTimeout(r, 50)); }
    await new Promise((r) => { rec.onstop = r; rec.stop(); });
    return { png, webm: await new Promise((r) => { const f = new FileReader(); f.onload = () => r(f.result); f.readAsDataURL(new Blob(parts)); }) };
  });
  const bytes = (u) => Buffer.from(u.split(",")[1], "base64"), png = path.join(work, "my picture ü.png"), webm = path.join(work, "clip.webm"); fs.writeFileSync(png, bytes(make.png)); fs.writeFileSync(webm, bytes(make.webm)); fs.writeFileSync(path.join(work, "list.txt"), "x");
  await js((paths) => window.receive({ ev: "picked", id: "p0", what: "files", paths }), [png, webm, path.join(work, "list.txt"), path.join(work, "gone.png")]);
  const loaded = (sel) => js((s) => ({ img: [...document.querySelectorAll(`${s} .shot img`)].map((x) => x.naturalWidth), video: [...document.querySelectorAll(`${s} .shot video`)].map((x) => x.videoWidth) }), sel);
  await until("previews", async () => { const x = await loaded(".extras"); return x.img.includes(320) && x.video[0] === 320; }); ok("a picture and a video show above the message box before they are sent", (await text(".extras")).includes("list.txt"));
  ok("a file that is gone shows its name", await until("its name", async () => (await text(".extras")).includes("gone.png"))); await shot("1-attached");
  await js((src) => { const f = document.querySelector(".panel .under textarea"), bin = Uint8Array.from(atob(src.split(",")[1]), (c) => c.charCodeAt(0)), dt = new DataTransfer(); dt.items.add(new File([bin], "x.png", { type: "image/png" })); f.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true })); }, make.png);
  await until("the pasted one", async () => (await loaded(".extras")).img.filter((w) => w === 320).length === 2); await write("Look at these"); await idle();
  await until("in the chat", async () => { const x = await loaded(".inner .u"); return x.img.filter((w) => w === 320).length === 2 && x.video[0] === 320; }); ok("they show in the chat, also the pasted one"); await shot("2-sent");
  await js(() => document.querySelector(".inner .u .shot.video").click()); await until("the video plays", () => js(() => { const v = document.querySelector(".card video.large"); return v && !v.error && v.currentTime > 0.2; })); ok("a click plays the video large"); await shot("3-video"); await click("Close", ".card");
  await js(() => document.querySelector(".inner .u .shot.image").click()); ok("and shows a picture large", await until("large", () => js(() => document.querySelector(".card img.large")?.naturalWidth === 320))); await click("Close", ".card");
  // A video: Claude gets pictures of it, for a file as well as for a pasted one, which the page knows no place of.
  const sent = () => { const t = fs.readFileSync(path.join(root, "f-api.log"), "utf8").trim().split("\n").filter((x) => x.includes(" videos=")).at(-1); return t.match(/images=\d+ videos=\S*/)[0]; };
  ok("with the message, Claude got pictures of the video", sent() === "images=3 videos=clip.webm", sent());
  await js(async (src) => { const bin = Uint8Array.from(atob(src.split(",")[1]), (c) => c.charCodeAt(0)), dt = new DataTransfer(); dt.items.add(new File([bin], "screen.webm", { type: "video/webm" })); document.querySelector(".panel .inner").dispatchEvent(new DragEvent("drop", { dataTransfer: dt, bubbles: true, cancelable: true })); }, make.webm); await write("And this one?");
  await until("the dropped video goes out when it is read", async () => /screen\.webm, 0:0\d/.test(await text(".inner"))); await idle(); ok("a dropped video goes along, sent right after dropping it", sent() === "images=1 videos=screen.webm" && !/<video/.test(await chat()), sent()); await shot("2-dropped");
  fs.writeFileSync(path.join(work, "bad.mp4"), "no video"); await js((paths) => window.receive({ ev: "picked", id: "p0", what: "files", paths }), [path.join(work, "bad.mp4")]); await until("says that it cannot be read", async () => /cannot read bad\.mp4/.test(await text("body"))); ok("a video that cannot be read is named", /Claude cannot see it/.test(await text(".extras")), await text(".extras")); await js(() => document.querySelector('.extras [aria-label^="Remove"]').click());
  const code = (p) => js(async (p) => (await fetch(`/media?p=${encodeURIComponent(p)}`)).status, p); ok("other files and network places are not given out", (await code(path.join(cfg, "settings.json"))) === 404 && (await code("\\\\127.0.0.1\\share\\a.png")) === 404);

  // Progress
  await write(`TODOME ${work}`); await until("the steps", async () => /\d of 3/.test(await text(".progress"))); const seen = new Set(); while (await busy()) { const t = (await text(".progress .phase")).replace(/\s+/g, " "); if (!seen.has(t)) { seen.add(t); if (/1 of 3/.test(t)) await shot("4-progress"); } await wait(40); }
  const last = (await text(".progress")).replace(/\s+/g, " "); ok("the progress moves on with the work", seen.size >= 3 && /All steps done 3 of 3/.test(last) && /Choose the colours/.test(last), [...seen].join(" | ") + " || " + last);
  await click("All steps done", ".progress"); ok("the steps can be folded away", !(await js(() => !!document.querySelector(".progress ul")))); await click("All steps done", ".progress");

  // A follow-up in the middle of an answer
  await write("SLOWLY count the sheep please"); await until("at work", busy); await wait(900); await write("Use blue", null);
  ok("while Claude works there are Stop, Queue and Send", await until("buttons", () => js(() => ["halt", "wait", "go:not(.halt)"].every((c) => document.querySelector(`.panel .foot .${c}`))))); await write("Use blue");
  await until("the follow-up is in the chat", async () => /Use blue/.test(await chat())); ok("a follow-up goes out at once, while Claude still answers", await busy());
  await write("First one later", { ctrlKey: true }); await write("Second one later", { ctrlKey: true }); await until("the row", async () => /2 messages for when Claude is done/.test(await text(".queue"))); await shot("5-queue"); ok("Ctrl+Enter puts messages into the queue", !/one later/.test(await chat()));
  await until("all answers", async () => /You said: Second one later/.test(await chat()), 40000); await idle(); const all = await chat(), at = ["You said: SLOWLY", "You said: Use blue", "You said: First one", "You said: Second one"].map((x) => all.indexOf(x)); ok("all are answered, in this order", at.every((x, i) => x >= 0 && (!i || x > at[i - 1])), JSON.stringify(at) + all.slice(-900)); ok("and the row is empty", !(await text(".queue")));

  // Stop holds the row
  await write("SLOWLY one more long answer to stop"); await until("at work", busy); await write("After the stop", { ctrlKey: true }); await write("Throw me away", { ctrlKey: true }); await js(() => document.querySelector(".panel .halt").click()); await idle(); await wait(1600);
  ok("after a stop nothing starts by itself", /2 messages on hold/.test(await text(".queue")) && !(await busy()), await text(".queue")); await js(() => [...document.querySelectorAll('.queue [title="Throw it away"]')].at(-1).click()); await until("one left", async () => /1 message on/.test(await text(".queue")));
  // Written while the chat goes back from the terminal style to the app style
  await js(() => [...document.querySelectorAll('.queue [title="Throw it away"]')].at(-1).click()); const style = (s) => js((s) => document.querySelector(`.panel [aria-label="${s} style"]`).click(), s);
  await style("Terminal"); await until("the terminal", () => js(() => !!document.querySelector(".panel .xterm-rows")?.innerText.trim()), 20000); await wait(1500); await style("App"); await write("In between"); await until("an answer to what was written in between", async () => (await js(() => document.querySelector(".panel .chat").offsetParent !== null)) && /You said: In between/.test(await chat()) && /You said: Use blue/.test(await chat()), 20000); await idle(); ok("a message written while the chat changes its style goes out, and the chat is complete", !(await text(".queue")), await text(".queue"));
  await write("SLOWLY stop this too"); await until("at work", busy); await write("After the stop", { ctrlKey: true }); await js(() => document.querySelector(".panel .halt").click()); await idle();
  // Closed and opened again: the queue and the pictures are still there.
  await wait(700); quit(); await wait(2500); start(); await until("the app again", () => js(() => !!document.querySelector(".panel .drop.mode")), 40000);
  await until("the old pictures", async () => { const x = await loaded(".inner .u"); return x.img.filter((w) => w === 320).length === 2 && x.video[0] === 320; }); ok("the dropped video is still named, and no note for Claude shows", /screen\.webm, 0:0\d/.test(await text(".inner")) && !/<video/.test(await chat())); ok("after a restart, the pictures and the video are still in the chat");
  ok("and so is the message in the queue", /After the stop/.test(await text(".queue")), await text(".queue")); await shot("6-again"); await click("Send now", ".queue"); await until("its answer", async () => /You said: After the stop/.test(await chat())); ok("“Send now” sends it");
} catch (e) { ok(e.message, false); await shot("fail").catch(() => {}); console.log((await js(() => document.body.innerText).catch(() => "")).slice(-1500)); }
await end();

// Closing the window: everything goes on in the background, with the real Claude Code. The model is a stand-in.
// Usage: node background.mjs <C: drive> <pictures dir> <start command> <command for window.exe> <quit command>
import { a, until, wait, fs, drive, ok, shot, js, helpers, click, idle, type, has, last, connect } from "./kit.mjs";
import { execSync } from "node:child_process";
const [start, tool, quit] = process.argv.slice(4), D = `${drive}/users/root/AppData/Local/ClaudeSync`;
const run = (c) => execSync(c, { stdio: ["ignore", "pipe", "ignore"], timeout: 20000 }).toString().trim(), win = (what) => run(`${tool} ${what}`), look = () => win("state").split(" ");
const saved = (f) => { try { return JSON.parse(fs.readFileSync(`${D}/${f}`)); } catch { return null; } };
const is = (what) => until(`the window is ${what}`, () => look()[0] === what, 9000);
const ready = async () => { await until("start", () => a.app("document.querySelectorAll('.panel .drop.model').length === 2")); await helpers(); };
try {
  await ready(); const [, id] = look();
  await type(0, "SLOWLY first"); win("close"); await is("hidden"); ok("the X hides the window");
  await until("the interface rests", () => js(() => document.hidden), 3000); ok("the interface rests"); await idle(0); ok("the answer arrives while it is closed", /You said: SLOWLY first/.test(await last(0)), await last(0));
  await type(1, "RUNCMD"); await has(1, "Create a folder"); ok("and so does a question", look()[0] === "hidden"); ok("told once where it went", saved("background.json")?.told === true, JSON.stringify(saved("background.json")));
  await until("saved", () => saved("state.json")?.panels[0].begun, 5000); ok("everything is saved");
  run(start); await is("open"); ok("starting it again opens the same window", look()[1] === id, look().join()); await until("awake", () => js(() => !document.hidden), 5000); await wait(300); await shot("back-1"); await click("Allow", 1); await idle(1); ok("the question can be answered");
  await type(0, "second"); await idle(0); ok("the chat goes on", /You said: second/.test(await last(0)));
  win("close"); await is("hidden"); win("icon"); await is("open"); await until("awake", () => js(() => !document.hidden), 5000); ok("the icon next to the clock opens it");
  win("close"); await is("hidden"); run(quit); await is("none"); ok("it can be quit for good from the background");
  run(start); await until("open again", () => look()[0] === "open", 20000); connect(); await ready(); await has(0, "You said: second"); ok("after that, everything is still there");
  await js(() => document.querySelector("#me").click()); await until("the profile", () => js(() => !!document.querySelector(".card .check input"))); ok("the profile has a switch for it", await js(() => document.querySelector(".card .check input").checked)); await wait(200); await shot("back-2");
  await js(() => { document.querySelector(".card .check input").click(); document.querySelector(".card .primary").click(); }); await until("kept", () => saved("background.json")?.keep === false, 5000); win("close"); await is("none"); ok("switched off, the X quits");
} catch (e) { ok(e.message, false); await shot("back-failed").catch(() => {}); }
process.exit();

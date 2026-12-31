// The phone app and the real program with the real Claude Code, connected through a relay. The model is a stand-in.
// The phone app runs as its Linux preview, whose page is drawn by WebKit, as on the iPhone.
// Usage: node phone.mjs <C: drive> <pictures dir> <start command> <phone program> <display> <stop command> <command for window.exe>
import { a, until, wait, fs, drive, ok, shot, js, helpers, idle, has, last, connect, shots } from "./kit.mjs";
import { spawn, execSync } from "node:child_process"; import readline from "node:readline";
const [start, program, display, stop, tool] = process.argv.slice(4), folder = fs.mkdtempSync("/tmp/pocket-");
const saved = (f) => { try { return JSON.parse(fs.readFileSync(`${drive}/users/root/AppData/Local/ClaudeSync/${f}`)); } catch { return null; } };
let phone, answers = new Map(), n = 0, said = [];
function launch() {
  phone = spawn(program, [], { env: { ...process.env, DISPLAY: display, CLAUDESYNC_FOLDER: folder, CLAUDESYNC_RELAY: "http://127.0.0.1:3340", WEBKIT_DISABLE_COMPOSITING_MODE: "1", LIBGL_ALWAYS_SOFTWARE: "1" }, stdio: ["pipe", "pipe", "ignore"] });
  readline.createInterface({ input: phone.stdout }).on("line", (l) => { try { const x = JSON.parse(l); answers.get(x.n)?.(x.v); } catch { said.push(l); } });
}
const line = (x) => phone.stdin.write(`${x.replace(/\n/g, " ")}\n`);
/** Runs a function on the phone's page and gives back what it returns. */
const ph = (f, ...x) => new Promise((done) => { const id = ++n; const late = setTimeout(() => done(undefined), 3000); answers.set(id, (v) => { clearTimeout(late); answers.delete(id); done(v); }); line(`(async () => { let v; try { v = await (${f})(${x.map((v) => JSON.stringify(v)).join(",")}); } catch (e) { v = "ERROR " + e; } window.ipc.postMessage(JSON.stringify({ cmd: "log", text: JSON.stringify({ n: ${id}, v }) })); })()`); });
const sees = async (sel, text, ms) => { try { await until(`"${text}" in ${sel} on the phone`, () => ph((s, t) => !!document.querySelector(s)?.offsetParent !== undefined && document.querySelector(s)?.innerText.includes(t), sel, text), ms); } catch (e) { throw new Error(`${e.message}: ${await ph((s) => document.querySelector(s)?.innerText, sel)}`); } };
const tap = (sel, text = "") => until(`${sel} ${text} on the phone`, () => ph((s, t) => { const b = [...document.querySelectorAll(s)].find((x) => x.offsetParent && x.innerText.includes(t)); if (!b || b.disabled) return false; b.click(); return true; }, sel, text));
const write = async (text) => { await ph((t) => { const x = document.querySelector("#under textarea"); x.value = t; x.dispatchEvent(new Event("input", { bubbles: true })); }, text); await tap("#under .go:not(.halt)"); };
const picture = async (name) => { await wait(400); try { execSync(`import -display ${display} -window root ${shots}/phone-${name}.png`, { timeout: 8000 }); } catch {} };
try {
  await until("start", () => a.app("document.querySelectorAll('.panel .drop.model').length === 2")); await helpers(); launch();
  await sees("#pair h1", "Your Claudes"); ok("the phone app starts"); await picture("0");
  await js(() => document.querySelector("#phone").click()); await until("a code", () => js(() => /^[A-Z0-9-]{23}$/.test(document.querySelector("#modal .code")?.textContent))); const code = await js(() => document.querySelector("#modal .code").textContent);
  ok("the computer shows a code to scan", await js(() => document.querySelector(".qr path").getAttribute("d").length > 500)); await shot("phone-pc");
  line(`claudesync://pair/${code}`); await sees("#pair h1", "Connect to this computer?"); await tap("#pair .primary");
  await sees("#home", "Work", 20000); ok("scanned, tapped, connected"); ok("the computer says so", await js(() => /is connected/.test(document.querySelector("#modal h3").textContent))); await js(() => document.querySelector("#modal .primary").click());
  ok("the computer keeps the phone, its own key encrypted", saved("phones.json")?.list.length === 1 && !/^[0-9a-f]{64}$/.test(saved("phones.json").key)); await picture("1");
  await tap(".acc .line"); await sees("#inner", "What should"); await write("Hello from the sofa"); await sees("#inner", "You said: Hello from the sofa", 20000); ok("a message from the phone gets its answer"); await idle(0); ok("and is in the chat on the computer", /You said: Hello from the sofa/.test(await last(0)), await last(0));
  await write("RUNCMD"); await sees("#inner .ask", "Create a folder", 20000); ok("Claude asks on the phone"); await picture("2"); await tap("#inner .ask .primary"); await until("done", () => ph(() => !document.querySelector(".ask") && !!document.querySelector("#under .go:not(.halt)")), 20000); ok("and goes on with the yes");
  line("sleep"); await until("away", () => js(() => !document.querySelector("#phone").classList.contains("on")), 25000); ok("the computer notices when the phone sleeps");
  await wait(300); line("wake"); await until("back", () => js(() => document.querySelector("#phone").classList.contains("on")), 20000); await write("SLOWLY after a nap"); await sees("#inner", "You said: SLOWLY after a nap", 20000); ok("and goes on after waking up"); await picture("3");
  execSync(`${tool} close`, { stdio: "ignore", timeout: 20000 }); await until("in the background", () => js(() => document.hidden), 9000); await wait(2500); await until("rested", () => ph(() => !!document.querySelector("#under .go:not(.halt)")), 9000); await write("Are you still there?"); await sees("#inner", "You said: Are you still there?", 20000); ok("works while ClaudeSync is only in the background on the computer", await js(() => document.hidden));
  execSync(stop, { stdio: "ignore" }); await until("lost", () => ph(() => document.querySelector("#link").className !== "on"), 25000); ok("the phone notices when the computer is off"); spawn("bash", ["-c", start], { detached: true, stdio: "ignore" }).unref();
  await until("open again", async () => { connect(); try { return await a.app("document.querySelectorAll('.panel .drop.model').length === 2"); } catch { return false; } }, 30000); await until("found again", () => ph(() => document.querySelector("#link").className === "on"), 30000); ok("and finds it again by itself");
  await sees("#inner", "You said: SLOWLY after a nap", 20000); ok("with the chat as it was");
  phone.kill(); await wait(500); launch(); await sees("#home", "Work", 20000); ok("the phone app remembers its computer");
  await helpers(); await js(() => document.querySelector("#phone").click()); await until("the list", () => js(() => !!document.querySelector(".phones .soft"))); await js(() => document.querySelector(".phones .soft").click()); await js(() => document.querySelector(".phones .danger").click());
  await sees("#lost", "does not know this phone", 25000); ok("removed on the computer, it is out", saved("phones.json").list.length === 0);
} catch (e) { ok(e.message, false); await shot("phone-failed-pc").catch(() => {}); await picture("failed"); }
phone?.kill(); fs.rmSync(folder, { recursive: true, force: true }); process.exit();

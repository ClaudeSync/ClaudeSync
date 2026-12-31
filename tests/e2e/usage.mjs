// The usage rings with the real Claude Code and a made-up subscription. The first account has one, the second signs in with a key.
// Usage: node usage.mjs <C: drive> <pictures dir>, with limits.mjs freshly started
import { a, until, wait, drive, ok, shot, js, helpers, idle, type, has, last } from "./kit.mjs";
import { execSync } from "node:child_process";
const set = (q = "") => fetch(`http://127.0.0.1:8097/${q}`).then((r) => r.json());
const ring = (i) => js((i) => P(i).querySelector(".meter")?.getAttribute("aria-label") || "", i), tap = (i) => js((i) => P(i).querySelector(".meter").click(), i);
const card = () => js(() => document.querySelector(".menu")?.innerText.replace(/\s+/g, " ") || "");
// Started by a small launcher, one Claude Code can be two processes with the same arguments.
const processes = () => execSync("ps -eo pid,args").toString().split("\n").filter((l) => /claude\.exe.*stream-json/.test(l) && !/ps -eo/.test(l)).filter((l) => { try { return execSync(`tr '\\0' '\\n' < /proc/${l.trim().split(" ")[0]}/environ`).toString().includes(drive.replace(/\/drive_c.*/, "")); } catch { return false; } }).map((l) => l.replace(/.*claude\.exe/, "")).filter((l, i, all) => all.indexOf(l) === i).length;
try {
  await until("start", () => a.app("document.querySelectorAll('.panel .drop.model').length === 2")); await helpers();
  await until("the rings", async () => /42%/.test(await ring(0)), 40000); ok("the rings fill up without a chat", await ring(0) === "5-hour limit: 42% used, Weekly limit: 81% used", await ring(0));
  ok("asked once", (await set()).asked === 1, JSON.stringify(await set())); await until("the second account", async () => !(await ring(1)), 40000); ok("no rings for a key without limits");
  await until("the short helper is gone", () => processes() === 0, 8000); ok("nothing keeps running for it");
  await tap(0); await wait(400); ok("the window", /Work Pro plan.*5-hour limit 42% used Resets in 2 h 1\d min, at .*Weekly limit 81% used Resets \S+ at /.test(await card()), await card()); await shot("usage-card"); await tap(0); await wait(100); ok("closes", !(await card()));
  await set("?five=55&week=82"); await js(() => { const d = Date.now; Date.now = () => d() + 60000; });
  await type(0, "Hello"); await until("an answer", async () => (await last(0))?.length > 3, 30000); await idle(0); const words = await last(0);
  await until("new numbers", async () => /55%.*82%/.test(await ring(0)), 15000); ok("after an answer the numbers are new", (await set()).asked === 2, JSON.stringify(await set())); ok("the running chat told them", processes() === 1, processes()); ok("the chat shows nothing of it", (await last(0)) === words && !/get_usage|control/.test(await js(() => P(0).innerText)));
  await type(0, "Hello again"); await idle(0); await wait(300); ok("the chat goes on", (await js(() => P(0).querySelectorAll(".me, .you, .mine").length)) !== 1);
  await js(() => P(0).querySelector('[aria-label="Terminal style"]').click()); await until("the ring on top", () => js(() => !!P(0).querySelector(".phead .meter")), 15000); ok("terminal style shows them on top", /55%/.test(await ring(0)), await ring(0)); await wait(1500); await shot("usage-term");
  ok("the terminal took over from the app style", processes() === 0, processes());
} catch (e) { ok(e.message, false); await shot("usage-failed").catch(() => {}); }
process.exit();

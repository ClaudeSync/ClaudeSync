// The task board with the real Claude Code: own notes, one after the other, a Claude's own list, stopping, a restart. The model is a stand-in.
// Usage: node board.mjs <C: drive> <pictures dir> <restart command>
import { a, until, wait, fs, drive, restart, FOLDER, ok, shot, js, helpers, click, idle, type, notes, connect } from "./kit.mjs";
import { execSync } from "node:child_process";
const add = async (text) => { await js(() => document.querySelector('[aria-label="New note"]').click()); await until("the note", () => js(() => !!document.querySelector(".sticky textarea"))); await js((t) => { const x = document.querySelector(".sticky textarea"); x.value = t; x.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); }, text); await wait(80); };
const give = async (text, who) => { await js((t) => [...document.querySelectorAll("#board .sticky")].find((x) => x.innerText.includes(t)).querySelector(".give").click(), text); await until("menu", () => js(() => !!document.querySelector(".menu"))); await js((w) => [...document.querySelectorAll(".menu button")].find((b) => (b.querySelector("b") || b).textContent.trim() === w).click(), who); await wait(80); };
const at = (col, text, ms = 15000) => until(`"${text}" in ${col}`, async () => (await notes())[col].some((n) => n.includes(text)), ms);
const there = (f) => fs.existsSync(`${drive}/work/${f}`);
try {
  await until("start", () => a.app("document.querySelectorAll('.panel .drop.model').length === 2")); await helpers();
  ok("the board is closed at first", await js(() => document.querySelector("#board").hidden)); await click("Task board"); ok("the button opens it", await js(() => !document.querySelector("#board").hidden));
  await add(`MAKEFILE ${FOLDER}\\note.txt`); await add("LONG story"); await add("A thing for later"); ok("three notes", (await notes()).plan.length === 3, JSON.stringify(await notes()));
  await give("LONG story", "Personal"); await at("do", "LONG story"); ok("a given note is in the works"); await give("MAKEFILE", "Personal"); ok("the next one waits", (await notes()).plan.some((n) => /MAKEFILE.*Next for Personal/.test(n)), JSON.stringify(await notes())); await shot("board-1");
  await at("done", "LONG story"); await at("do", "MAKEFILE"); ok("it starts by itself when the first is done"); await at("done", "MAKEFILE"); ok("and really did it", there("note.txt"));
  // The list a Claude keeps for itself
  await type(0, `TODOME ${FOLDER}`); await at("do", "Write the text"); ok("its own list hangs on the board", (await notes()).plan.filter((n) => /Choose the colours|Look at it again/.test(n)).length === 2, JSON.stringify(await notes()));
  await at("do", "Choose the colours"); ok("the notes move while it works", (await notes()).done.some((n) => n.includes("Write the text"))); await shot("board-2"); await idle(0); await wait(400);
  ok("all done", (await notes()).do.length === 0 && (await notes()).done.some((n) => n.includes("Look at it again")) && (await notes()).done.length >= 5, JSON.stringify(await notes()));
  // Stopping, and a limit
  await give("A thing for later", "Work").catch(() => {}); await at("done", "A thing for later"); await add("LONG again"); await add("after that"); await give("LONG again", "Work"); await at("do", "LONG again"); await give("after that", "Work"); await js(() => P(0).querySelector(".halt").click()); await idle(0); await wait(1500);
  const n = await notes(); ok("after a stop it is planned again, and nothing starts by itself", n.plan.some((x) => /LONG again.*Was stopped/.test(x)) && n.plan.some((x) => x.includes("after that")) && !n.do.length, JSON.stringify(n));
  await add("LIMIT"); await give("LIMIT", "Personal"); await at("plan", "Stopped at the usage limit", 25000); ok("a usage limit puts it back, too"); await shot("board-3");
  await js(() => document.querySelector('[aria-label="Only the board"]').click()); await wait(300); ok("the whole window for the board", await js(() => !document.querySelector("#grid").offsetParent)); await shot("board-4"); await js(() => document.querySelector('[aria-label="Show the chats again"]').click());
  // Again after a restart
  await wait(900); execSync(restart, { stdio: "ignore" }); connect(); await wait(1500); await until("restart", async () => { try { return await a.app("document.querySelectorAll('.panel').length === 2"); } catch { return false; } }, 30000); await wait(600);
  const m = await notes(); ok("own notes are still there after a restart, and nobody works on them", m.plan.some((x) => x.includes("LONG again")) && m.plan.some((x) => x.includes("after that")) && !m.do.length && !m.plan.some((x) => /Next for/.test(x)), JSON.stringify(m));
} catch (e) { ok(e.message, false); await shot("board-fail").catch(() => {}); console.log(JSON.stringify(await notes().catch(() => "")), (await a.app("document.body.innerText").catch(() => "")).slice(0, 2000)); }
process.exit();

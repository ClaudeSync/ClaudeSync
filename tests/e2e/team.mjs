// A live team: two real Claude Codes work on one task at the same time, see each other and talk, against a stand-in for the model.
// Usage: node team.mjs <C: drive> <pictures dir> <restart command> <log of api.mjs>
import { a, until, wait, fs, drive, restart, FOLDER, ok, shot, js, helpers, click, has, idle, type, foot, notes, connect } from "./kit.mjs";
import { execSync } from "node:child_process";
const board = () => js(() => document.querySelector("#board")?.innerText || ""), chatOf = (i) => js((i) => P(i).querySelector(".inner").innerText, i);
const notice = (text) => until(`the notice "${text}"`, () => js((t) => !document.querySelector("#notice").hidden && document.querySelector("#notice").innerText.includes(t), text), 40000);
const goal = async (text) => { await until("goal", () => js(() => !!document.querySelector("#goal"))); await js((t) => { const g = document.querySelector("#goal"); g.value = t; g.dispatchEvent(new Event("input", { bubbles: true })); }, text); };
const all = async (text) => { await until("the box for all", () => js(() => !!document.querySelector("#to-team"))); await js((t) => { const g = document.querySelector("#to-team"); g.value = t; g.dispatchEvent(new Event("input", { bubbles: true })); }, text); await click("Send to everyone"); };
const read = (f) => fs.readFileSync(`${drive}/work/${f}`, "utf8");
try {
  await until("start", () => a.app("document.querySelectorAll('.panel .drop.model').length === 2")); await helpers();
  await click("Team"); await goal(`TEAMJOB ${FOLDER}`);
  for (let i = 0; i < 2; i++) { await js(() => [...document.querySelectorAll(".chip")].find((c) => c.getAttribute("aria-pressed") === "false")?.click()); await wait(120); }
  ok("working together live is the first choice", await js(() => /Together, live/.test(document.querySelector("#composer").innerText) && /Normal task/.test(document.querySelector("#composer").innerText))); await shot("team-1-start");
  await click("Start the team"); await until("both at work", () => js(() => !!P(0).querySelector(".halt") && !!P(1).querySelector(".halt")), 40000); ok("both work at the same time, and the board opened by itself", await js(() => !document.querySelector("#board").hidden));
  await until("tasks", async () => /Write page\.html/.test(await board())); ok("the board shows the tasks", /Check that both fit together/.test(await board()), await board()); await wait(1200); await shot("team-2-both");
  await until("letter", () => js(() => /Work says/.test(P(1).innerText) && !!P(1).querySelector(".halt")), 40000); ok("a message arrives while the other one works"); await wait(500); await shot("team-3-letter");
  await all("Make it blue, please"); await until("in both", () => js(() => [0, 1].every((i) => /To the whole team\s*Make it blue/.test(P(i).innerText)))); ok("the person can speak to all of them while they work");
  await notice("The team has finished."); await wait(400); await shot("team-4-done");
  ok("what one said changed what the other wrote", read("page.html").includes('class="hero"') && read("style.css").includes(".hero"), read("page.html"));
  const b = (await board()).replace(/\s+/g, " "); const n = await notes(); ok("all tasks are finished on the board", ["page.html", "style.css", "fit together"].every((t) => n.done.some((x) => x.includes(t))) && !n.do.length && !n.plan.length && /Work to Personal/.test(b) && /Personal to Work/.test(b), JSON.stringify(n) + b);
  ok("the leader tells the person", /We made page\.html and style\.css together/.test(await chatOf(0)) && !(await js(() => !!document.querySelector(".ask"))));
  ok("nothing of the inner workings shows", !/mcp__|NON-USER|<team_|jsonrpc/.test(await js(() => [...document.querySelectorAll(".panel")].map((p) => { const c = p.cloneNode(true); c.querySelectorAll("details:not([open]) > :not(summary)").forEach((x) => x.remove()); return c.textContent; }).join(" "))));
  // Afterwards each chat is an ordinary one again.
  await type(1, "ordinary words"); await idle(1); ok("afterwards the chats go on as usual", await js(() => !P(1).querySelector(".problem")));
  // Stopping, in the middle of the work.
  await goal(`TEAMJOB ${FOLDER} again`); await click("Start the team"); await until("both at work", () => js(() => !!P(0).querySelector(".halt") && !!P(1).querySelector(".halt")), 40000); await wait(300);
  await js(() => P(1).querySelector(".halt").click()); await notice("The team was stopped."); await idle(0); await idle(1); await wait(3500); ok("stopping one of them stops them all, and nobody wakes up again", await js(() => [0, 1].every((i) => !P(i).querySelector(".halt")))); await shot("team-5-stopped");
  // A limit
  await goal(`TEAMJOB ${FOLDER} third`); await click("Start the team"); await until("both at work", () => js(() => !!P(0).querySelector(".halt") && !!P(1).querySelector(".halt")), 40000); await all("LIMIT"); await notice("reached its usage limit"); ok("a usage limit ends the team and says whose it is"); await js(() => [0, 1].forEach((i) => P(i).querySelector(".halt")?.click())); await idle(0); await idle(1);
  // Opened again from what Claude Code has stored
  execSync(restart, { stdio: "ignore" }); connect(); await wait(1500); await until("restart", async () => { try { return await a.app("document.querySelectorAll('.panel').length === 2"); } catch { return false; } }, 30000); await helpers();
  await until("the old chat", () => js(() => /Work says/.test(P(1)?.innerText || "") && /We made/.test(P(0)?.innerText || "")), 15000); ok("the messages of the team are still there after a restart", await js(() => /To the whole team/.test(P(1).innerText)) && !/NON-USER|<team_/.test(await chatOf(1))); await shot("team-6-again");
} catch (e) { ok(e.message, false); await shot("team-fail").catch(() => {}); console.log((await a.app("document.body.innerText").catch(() => "")).slice(0, 2600)); }
process.exit();

// Drives the app with the real Claude Code against a stand-in for the model. Usage: node code.mjs <C: drive> <pictures dir> <restart command>
import { execSync } from "node:child_process";
import { a, connect, until, wait, fs, drive, shots, restart, FOLDER, ok, shot, js, helpers, click, has, idle, type, choose } from "./kit.mjs";
try {
  await until("start", () => a.app("!!document.querySelector('.panel')")); await helpers();
  await has(0, "Sign in for Work", 30000); ok("asks how to sign in"); await shot("code-1-signin");
  await click("Use ", 0); await until("chat", () => js(() => P(0).querySelector(".hello")?.innerText.includes("Works in"))); ok("uses the sign-in that is on this computer");
  await until("second", () => js(() => !!P(1).querySelector(".hello")?.offsetParent)); ok("the other account has its own sign-in");
  await type(0, "hello there"); await has(0, "You said: hello there", 25000); await idle(0); ok("chat answers");
  await type(1, "hi from two"); await has(1, "You said: hi from two", 25000); await idle(1); ok("second account answers");
  await type(0, `MAKEFILE ${FOLDER}\\one.txt`); await has(0, "Create or replace one.txt?", 15000); await shot("code-2-ask"); ok("nothing is written before the OK", !fs.existsSync(`${drive}/work/one.txt`));
  await click("Allow", 0); await has(0, "It worked"); await idle(0); ok("file written after the OK", fs.readFileSync(`${drive}/work/one.txt`, "utf8") === "hello\nworld\n");
  await type(0, `MAKEFILE ${FOLDER}\\two.txt`); await has(0, "Create or replace two.txt?", 15000); await click("Don't allow", 0); await idle(0); ok("no file without the OK", !fs.existsSync(`${drive}/work/two.txt`));
  await type(0, `MAKEFILE ${FOLDER}\\three.txt`); await has(0, "Create or replace three.txt?", 15000); await click("Allow all edits", 0); await idle(0);
  await type(0, `MAKEFILE ${FOLDER}\\four.txt`); await idle(0); await until("four", () => fs.existsSync(`${drive}/work/four.txt`)); ok("allowing all edits in a chat works"); ok("the panel shows that choice", await js(() => P(0).querySelector(".foot .mode").innerText.trim() === "Accept edits"));
  await type(1, "RUNCMD"); await has(1, "Run this command?", 15000); await click("Allow", 1); await idle(1); ok("a command runs after the OK", await js(() => { const s = [...P(1).querySelectorAll("details.step")].at(-1); s.open = true; return /completed/.test(s.innerText); })); // Wine's PowerShell does nothing
  await type(1, "ASKME"); await has(1, "Which colour?", 15000); await click("Blue", 1); await click("Answer", 1); await idle(1); ok("questions can be answered", (await js(() => P(1).innerText)).includes("It worked"));
  await type(0, "LONG"); await has(0, "Line 3 of"); await js(() => P(0).querySelector(".halt").click()); await has(0, "Stopped"); await idle(0); ok("stop works");
  await type(0, "LIMIT"); await has(0, "Usage limit reached", 20000); await idle(0); ok("a limit is shown and the chat waits"); await shot("code-3");
  await type(0, "back again"); await has(0, "You said: back again"); await idle(0); ok("goes on after a limit");
  // Team
  await click("Team"); await until("goal", () => a.app("!!document.querySelector('#goal')"));
  await js(() => { const g = document.querySelector("#goal"); g.value = "Say hello"; g.dispatchEvent(new Event("input", { bubbles: true })); }); await choose("How they work", "Take turns"); await click("Work"); 
  await js(() => { [...document.querySelectorAll(".chip")].filter((c) => c.getAttribute("aria-pressed") === "false").forEach((c) => c.click()); }); await wait(200);
  await js(() => { [...document.querySelectorAll(".chip")].filter((c) => c.getAttribute("aria-pressed") === "false").forEach((c) => c.click()); }); await click("Start the team"); await wait(900); await shot("code-4-team");
  await until("team done", () => a.app("/team (is )?(finished|done|ready)|finished/i.test(document.querySelector('#notice').innerText) && !B('Stop the team')"), 40000); console.log("     ", await a.app("document.querySelector('#notice').innerText")); ok("the team takes turns", (await js(() => [P(0).querySelectorAll(".u.team").length, P(1).querySelectorAll(".u.team").length])).every((x) => x >= 1)); await shot("code-5-team-done"); await click("Individual");
  // Terminal
  const screen = (i = 0) => js((i) => { const r = P(i).querySelector(".xterm-rows"); return r ? [...r.children].map((x) => x.textContent.replace(/\u00a0/g, " ").trimEnd()).join("\n").trim() : ""; }, i);
  const see = (t, ms = 15000) => until(`"${t}" in the terminal`, async () => (await screen()).replace(/\s+/g, "").includes(t.replace(/\s+/g, "")), ms);
  const key = async (k, code, text, rest = 120) => { const t = await a.tab(await a.ui()); for (const type of ["keyDown", "keyUp"]) await t("Input.dispatchKeyEvent", { type, key: k, code: k, windowsVirtualKeyCode: code, text: type === "keyDown" ? text : undefined }); await wait(rest); };
  await js(() => P(0).querySelector('[aria-label="Terminal style"]').click()); await see("Trust this folder?"); await wait(400); await shot("code-6-trust"); await key("ArrowDown", 40); await wait(200); await key("Enter", 13, "\r");
  await see("You said: <team_turn"); ok("the terminal style goes on with the same chat"); await wait(700);
  for (const c of "typed here") await key(c, c.toUpperCase().charCodeAt(0), c, 15); await wait(300); await key("Enter", 13, "\r"); await wait(2000); await shot("code-6-term");
  await js(() => P(0).querySelector('[aria-label="App style"]').click()); await has(0, "You said: typed here"); ok("typing in the terminal works, and it is there in the app style"); await shot("code-7-back");
  await type(0, "after the terminal"); await has(0, "You said: after the terminal", 20000); await idle(0); ok("the chat goes on after switching");
  // Start again
  await wait(600);
  execSync(restart, { stdio: "ignore" }); connect(); await until("restart", () => a.app("!!document.querySelector('.panel')")); await helpers();
  await has(0, "You said: after the terminal", 20000); ok("chats are there after a restart"); await type(0, "remember me"); await has(0, "You said: remember me", 25000); await idle(0); ok("and they go on");
  // Signing in with a third account
  await js(() => { document.querySelector("#add").click(); }); await until("dialog", () => js(() => !!document.querySelector("dialog input, .modal input, #modal input")));
  await js(() => { const x = [...document.querySelectorAll("input[type=text]")].find((x) => x.closest("form, dialog")); x.value = "Third"; x.dispatchEvent(new Event("input", { bubbles: true })); }); await click("Add"); await click("Claude on this computer"); await has(2, "Sign in for Third"); await click("Sign in", 2);
  await until("sign-in", async () => (await screen(2)).replace(/\s+/g, "").includes("Openingbrowser"), 15000); await shot("code-9-login"); console.log("      " + (await screen(2)).split("\n").slice(0, 6).join("\n      ")); await click("Back", 2); await has(2, "Sign in for Third"); ok("a new account gets Claude's own sign-in");
  await js(() => P(2).querySelector('[title^="Close"]').click());
  await wait(800); ok("closed chats are in the list", await js(() => { P(1).querySelector('[aria-label="Close this chat"], [title^="Close"]').click(); return true; })); await until("list", () => js(() => document.querySelector("#chats").innerText.includes("hi from two"))); await js(() => document.querySelector("#chats button").click()); await has(1, "You said: hi from two"); ok("and open from it"); await shot("code-8");
} catch (e) { ok(e.message, false); await shot("code-fail").catch(() => {}); console.log((await a.app("document.body.innerText").catch(() => "")).slice(0, 1500)); }
process.exit();

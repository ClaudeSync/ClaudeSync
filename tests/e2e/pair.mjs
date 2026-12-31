// A team over two computers: two copies of the app, each with a real Claude Code, connected through a relay on this machine,
// against a stand-in for the model. The copies need names of their own (src/sys.rs), or the second one only shows the first.
// Usage: node pair.mjs <folder with A/claudesync.exe and B/claudesync.exe> <relay program>
import { Browser, until, wait } from "./cdp.mjs"; import fs from "node:fs"; import path from "node:path"; import { spawn, execFileSync } from "node:child_process";
const [root, relay] = process.argv.slice(2).map((x) => path.resolve(x)), here = import.meta.dirname, kids = [];
let n = 0; const t0 = Date.now();
const ok = (what, v = true, why = "") => { console.log(`${v ? "ok  " : "FAIL"} ${++n} ${what} (${((Date.now() - t0) / 1000).toFixed(1)}s)`); if (!v) { process.exitCode = 1; if (why) console.log("     ", String(why).slice(0, 1500)); } };
const run = (file, args, more) => { const k = spawn(file, args, { stdio: "ignore", ...more }); kids.push(k); return k; };
/** One computer with its person. */
class Side {
  constructor(name, person, port, labels) { Object.assign(this, { name, person, port, dir: path.join(root, name), labels }); }
  start() {
    const cfg = path.join(this.dir, "cfg"), data = path.join(this.dir, "data"), work = (this.work = path.join(this.dir, "work"));
    if (!this.seeded) {
      for (const d of [cfg, data, work, path.join(this.dir, "shots")]) { fs.rmSync(d, { recursive: true, force: true }); fs.mkdirSync(d, { recursive: true }); }
      fs.writeFileSync(path.join(cfg, "settings.json"), '{"apiKeyHelper":"echo sk-ant-test-not-real"}'); fs.writeFileSync(path.join(cfg, ".claude.json"), '{"hasCompletedOnboarding":true}');
      fs.mkdirSync(path.join(data, "ClaudeSync"), { recursive: true });
      const colors = ["#d97757", "#6a9bcc"];
      fs.writeFileSync(path.join(data, "ClaudeSync", "state.json"), JSON.stringify({ v: 1, toured: true, me: { name: this.person, color: colors[0] }, friend: null, side: true, board: false, shop: true, style: "app", folders: [work], picked: [], mode: "team",
        accounts: this.labels.map((label, i) => ({ id: `${this.name}acc${i}`, label, color: colors[i], private: false, code: { own: false }, drafts: [], history: [], inbox: [] })),
        panels: this.labels.map((_, i) => ({ id: `${this.name}p${i}`, acct: `${this.name}acc${i}`, kind: "code", style: "app", session: crypto.randomUUID(), begun: false, folder: work, mode: "acceptEdits", model: "", title: "", zoom: 1, draft: "", last: "", activity: false, log: [] })) }));
      this.seeded = true;
    }
    const env = { ...process.env, LOCALAPPDATA: data, CLAUDE_CONFIG_DIR: cfg, ANTHROPIC_BASE_URL: "http://127.0.0.1:8791", CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1", CLAUDESYNC_RELAY: "http://127.0.0.1:3340", WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${this.port}` };
    this.exe = path.join(this.dir, "claudesync.exe"); this.env = env; this.app = run(this.exe, ["--portable"], { env, cwd: this.dir }); this.b = new Browser(this.port);
  }
  js(f, ...x) { return this.b.app(`(${f})(${x.map((v) => JSON.stringify(v)).join(",")})`); }
  text(sel = "body") { return this.js((s) => document.querySelector(s)?.innerText || "", sel); }
  click(text, root = "body") { return until(`${this.person}: button "${text}"`, () => this.js((t, r) => { const b = [...document.querySelectorAll(`${r} button`)].find((x) => x.offsetParent && !x.disabled && x.textContent.trim().startsWith(t)); b?.click(); return !!b; }, text, root)); }
  see(text, sel = "body", ms = 25000) { return until(`${this.person} sees "${text}"`, async () => (await this.text(sel)).includes(text), ms); }
  type(sel, text) { return until(`${this.person}: ${sel}`, () => this.js((s, t) => { const g = document.querySelector(s); if (!g) return false; g.value = t; g.dispatchEvent(new Event("input", { bubbles: true })); return true; }, sel, text)); }
  chat(i) { return this.js((i) => document.querySelectorAll(".panel")[i]?.querySelector(".inner").innerText || "", i); }
  async shot(name) { const t = await this.b.tab(await this.b.ui()); fs.writeFileSync(path.join(root, `${name}-${this.person}.png`), Buffer.from((await t("Page.captureScreenshot", { format: "png" })).result.data, "base64")); }
  busy() { return this.js(() => document.querySelectorAll(".panel .halt").length); }
  quit() { try { execFileSync(this.exe, ["--quit"], { env: this.env, timeout: 9000, stdio: "ignore" }); } catch {} }
}
const A = new Side("A", "Jake", 9441, ["Work", "Home"]), B = new Side("B", "Sam", 9442, ["Studio"]), both = [A, B];
const end = async () => { both.forEach((s) => s.exe && s.quit()); await wait(1500); kids.forEach((k) => { try { k.kill(); } catch {} }); process.exit(); };
setTimeout(async () => { ok("in time", false); await end(); }, 150000);
const invite = async (goal) => {
  await A.type("#goal", goal);
  await A.js(() => { const c = [...document.querySelectorAll(".chip")].filter((x) => x.id !== "with-friend"); if (c[0].getAttribute("aria-pressed") === "false") c[0].click(); });
  if (await A.js(() => document.querySelector("#with-friend")?.getAttribute("aria-pressed") === "false")) await A.js(() => document.querySelector("#with-friend").click());
  await A.click("Invite Sam"); await B.see("invites your Claudes to a team", ".card");
};
/** A chat with something in it is not ticked by itself: its content would come along. */
const join = async () => { await B.js(() => { const x = document.querySelector("[data-join]"); if (!x.checked) x.click(); }); await B.click("Join the team", ".card"); };
try {
  run(process.execPath, [path.join(here, "api.mjs"), "8791", path.join(root, "api.log")]); run(relay, []); await wait(500);
  both.forEach((s) => s.start());
  await Promise.all(both.map((s) => until(`${s.person}'s app`, () => s.js(() => document.querySelectorAll(".panel .drop.mode").length > 0), 60000)));
  ok("both copies are open");
  ok("without a friend there is nobody to invite", !(await A.js(() => !!document.querySelector("#with-friend"))));
  await A.click("Invite or join"); await A.click("Create an invite code"); const code = await until("the code", () => A.js(() => document.querySelector(".card .code")?.textContent.trim()));
  await B.click("Invite or join"); await B.type('[aria-label="Invite code"]', code); await B.click("Join", ".card");
  await Promise.all(both.map((s) => s.see("You're connected", ".card", 40000))); await A.see("Studio", "#friend"); await B.see("Work", "#friend"); ok("both are connected and see each other's accounts");
  for (const s of both) await s.click("Close", ".card");
  await invite("TEAMJOB HERE"); await A.see("Waiting for Sam", "#composer"); await wait(200); await B.shot("1-invited"); await A.shot("1-waiting");
  const card = await B.text(".card"); ok("the invitation says what it is about", /TEAMJOB HERE/.test(card) && /Studio/.test(card) && /Accept edits/.test(card) && /With Work on Jake's computer/.test(card), card);
  await B.click("Later", ".card"); await B.see("Look at it", "#friend"); ok("“Later” keeps it in the sidebar", !(await A.busy())); await B.click("Look at it", "#friend"); await B.click("Join the team", ".card");
  await A.see("page.html", "#board"); await B.see("page.html", "#board"); ok("the team is at work, and both see the board"); await wait(900); await A.shot("2-work"); await B.shot("2-work");
  await A.type("#to-team", "Hello from Jake"); await A.click("Send to everyone"); await until("Jake's words at Sam's", async () => /Jake, your person's friend says\s*Hello from Jake/.test(await B.chat(0))); ok("what Jake writes arrives as Jake's words, not as Sam's");
  await B.type("#to-team", "Hello from Sam"); await B.click("Send to everyone"); await until("Sam's words at Jake's", async () => /Sam, your person's friend says\s*Hello from Sam/.test(await A.chat(0))); ok("and the other way round");
  await Promise.all([A.see("The team has finished.", "#notice", 60000), B.see("The team has finished. Jake has the result.", "#notice", 60000)]); await wait(400); await A.shot("3-done"); await B.shot("3-done");
  const page = fs.existsSync(path.join(B.work, "page.html")) && fs.readFileSync(path.join(B.work, "page.html"), "utf8");
  ok("each wrote a file on its own computer, and they agreed on the name", page && page.includes('class="hero"') && fs.existsSync(path.join(A.work, "style.css")) && !fs.existsSync(path.join(A.work, "page.html")), page);
  const [ba, bb] = [await A.text("#board"), await B.text("#board")]; ok("both boards end the same", [ba, bb].every((t) => /Write page\.html/.test(t) && /We made page\.html and style\.css together/.test(t) && /Studio \(Sam\)/.test(t)), ba + "\n----\n" + bb);
  ok("nothing of the inner workings shows", ![ba, bb, await A.chat(0), await B.chat(0)].some((t) => /mcp__|<team_|jsonrpc/.test(t)));
  // Saying no
  await invite("TEAMJOB HERE no"); await B.click("No, thanks", ".card"); await A.see("Sam said no to the team.", "#notice"); ok("no means no", !(await B.busy()) && !(await A.busy()));
  // The friend stops it
  await invite("TEAMJOB HERE stop"); ok("a used chat has to be picked by hand", /Pick a chat/.test(await B.text(".card"))); await join(); await until("Sam's Claude at work", () => B.busy()); await B.click("Stop the team"); await A.see("Sam stopped the team.", "#notice"); await wait(3500); ok("when Sam stops it, all of them stop", !(await A.busy()) && !(await B.busy()));
  // The friend's app is closed and opened again in the middle of it
  await invite("TEAMJOB HERE again"); await join(); await until("Sam's Claude at work", () => B.busy()); B.quit(); await A.see("Sam went offline.", "#notice"); await wait(1500); B.start();
  await A.see("ClaudeSync was closed on Sam's computer", "#notice", 40000); ok("closing the app ends the team with a reason");
  const errors = (await A.text("#notice")) + (await B.text("#notice")); ok("nothing else went wrong", !/error|undefined/i.test(errors), errors);
} catch (e) { ok(e.message, false); for (const s of both) { await s.shot("fail").catch(() => {}); console.log(s.person, (await s.text().catch(() => "")).slice(0, 1800)); } }
await end();

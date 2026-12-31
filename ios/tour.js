// Runs on the phone app's page in the simulator, see test.sh. Taps through the app and says how it went.
(async () => {
  const log = (text) => window.ipc.postMessage(JSON.stringify({ cmd: "log", text }));
  const wait = (ms) => new Promise((f) => setTimeout(f, ms)), $ = (s) => document.querySelector(s);
  const until = async (name, f) => { for (let i = 0; i < 150; i++) { try { if (f()) return log(`ok   ${name}`); } catch {} await wait(100); } log(`FAIL ${name}`); };
  const has = (sel, text) => () => $(sel).innerText.includes(text);
  const shot = async (name) => { await wait(700); log(`SHOT ${name}`); await wait(2500); };
  const tap = (sel, text = "") => { const el = [...document.querySelectorAll(sel)].find((x) => x.offsetParent && x.innerText.includes(text)); if (el) el.click(); else log(`FAIL nothing to tap: ${sel} ${text}`); };
  /** The bar at the bottom: the system's own one, or that of the page. */
  const native = () => document.body.classList.contains("native");
  const turn = (n) => (native() ? window.ipc.postMessage(JSON.stringify({ cmd: "press", tab: n })) : document.querySelectorAll("#nav button")[n].click());
  addEventListener("error", (e) => log(`FAIL ${e.message}`)); addEventListener("unhandledrejection", (e) => log(`FAIL ${e.reason}`));
  await wait(400);
  if (!$("#pair").hidden) {
    log(`ok   the page is there, ${innerWidth} x ${innerHeight} on a screen of ${screen.width} x ${screen.height}, clear of the notch: ${getComputedStyle($("#pair")).paddingTop}`);
    if (innerWidth !== screen.width || innerHeight !== screen.height) log("FAIL the page does not fill the screen");
    log(`ok   the bar is ${native() ? "the system's glass" : "drawn by the page"}`); await document.fonts.ready; log(`${document.fonts.check('16px "Hanken Grotesk"') ? "ok  " : "FAIL"} its own fonts`); await shot("1-connect");
    const x = $("#pair input"); x.value = "7K2QD-ABCDE-FGH12-34567"; x.dispatchEvent(new Event("input", { bubbles: true })); tap("#pair .primary");
    await until("connected with the code", has("#t-chats", "Work")); await wait(4500); await shot("2-chats"); $("#t-chats").scrollTop = 70; await shot("2-glass"); $("#t-chats").scrollTop = 0;
    await until("a newer version is announced", has("#update", "99.0.0")); tap("#update"); await until("and how to get it", has("#sheet", "ClaudeSync.ipa")); await shot("2-update"); tap("#sheet .soft"); await until("the message can be put away", () => $("#update").hidden);
    tap(".acc .meter"); await until("the limits", has("#sheet", "5-hour limit")); await shot("3-limits"); tap("#sheet .soft");
    tap(".acc .line"); await until("a chat opens", has("#inner", "friendlier")); await shot("4-chat"); tap("#chead .icon"); await wait(500);
    tap("#accounts .acc:nth-child(2) .line"); await until("another one too", () => $("#under .go:not(.halt)"));
    const t = $("#under textarea"); t.value = "Hello from the iPhone"; t.dispatchEvent(new Event("input", { bubbles: true })); tap("#under .go"); await until("a message gets its answer", has("#inner", "You said: Hello from the iPhone")); await shot("5-answer");
    tap("#under .model"); await until("the models", has(".menu", "Opus")); await shot("6-models"); $("#veil").click(); await wait(500); tap("#chead .icon"); await wait(500);
    turn(1); await until("the board", () => $("#t-board .sticky")); await shot("7-board"); turn(2); await until("past chats", () => $("#pastlist .line")); await shot("8-past"); turn(0); await until("back to the chats", () => !$("#t-chats").hidden);
    log("DONE first");
  } else { await until("remembers its computer and connects", () => $("#link").className === "on" && has("#t-chats", "Work")()); await wait(1500); log(`${$("#update").hidden ? "ok  " : "FAIL"} the message stays away`); $("#t-chats").scrollTop = 70; log(`ok   the bar is ${native() ? "the system's glass" : "drawn by the page"}`); await shot(native() ? "9-again" : "9-glass-page"); log("DONE second"); }
})();

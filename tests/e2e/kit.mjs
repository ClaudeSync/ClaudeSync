// What the runs with the real Claude Code share: finding things in the app, clicking and typing.
import { Browser, until, wait } from "./cdp.mjs"; import fs from "node:fs";
export { until, wait, fs };
export const [drive, shots, restart] = process.argv.slice(2);
export const FOLDER = process.env.FOLDER || "C:\\work"; // <C: drive>/work, as the app calls it
export const connect = () => (a = new Browser(+process.env.PORT || 9333));
export let a; connect();
let n = 0; const t0 = Date.now();
export const ok = (what, v = true, why = "") => { console.log(`${v ? "ok  " : "FAIL"} ${++n} ${what} (${((Date.now() - t0) / 1000).toFixed(1)}s)`); if (!v) process.exitCode = 1;  if (!v && why) console.log("     ", why); };
export const shot = async (name) => fs.writeFileSync(`${shots}/${name}.png`, Buffer.from((await (await a.tab(await a.ui()))("Page.captureScreenshot", { format: "png" })).result.data, "base64"));
export const js = (f, ...x) => a.app(`(${f})(${x.map((v) => JSON.stringify(v)).join(",")})`);
// In the simulator, drawing underlines crashes the old browser and measuring text on a canvas gives zero.
export const helpers = () => a.app(`delete window.OffscreenCanvas;document.head.append(Object.assign(document.createElement('style'),{textContent:'.xterm *{text-decoration:none!important}'}));window.P=(i)=>document.querySelectorAll('.panel')[i]; window.B=(t,r=document)=>[...r.querySelectorAll('button')].find(b=>b.offsetParent&&b.textContent.trim().startsWith(t)); 1`);
setTimeout(() => { console.log("FAIL gave up after 95 s"); process.exit(1); }, 95000);
export const click = (text, i) => until(`button "${text}"`, () => js((t, i) => { const b = B(t, i === null ? document : P(i)); if (!b || b.disabled) return false; b.click(); return true; }, text, i ?? null));
export const has = (i, text, ms = 12000) => until(`"${text}" in chat ${i + 1}`, () => js((i, t) => P(i)?.innerText.includes(t), i, text), ms);
export const last = (i) => js((i) => [...P(i).querySelectorAll(".inner > :not(.work):not(.acts)")].at(-1)?.innerText, i);
export const idle = (i) => until(`chat ${i + 1} is done`, () => js((i) => !P(i).querySelector(".halt") && !P(i).querySelector(".work"), i), 20000);
export async function type(i, text) { await js((i, t) => { const x = P(i).querySelector(".under textarea"); x.value = t; x.dispatchEvent(new Event("input", { bubbles: true })); x.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); }, i, text); }
/** Opens the menu behind `button` in chat `i` and picks an entry. */
export async function pick(i, button, entry) {
  await until(`the menu ${button}`, () => js((i, b) => { const x = P(i).querySelector(b); if (!x?.offsetParent) return false; x.click(); return true; }, i, button)); await until("menu", () => js(() => !!document.querySelector(".menu")));
  await js((t) => [...document.querySelectorAll(".menu button")].find((b) => (b.querySelector("b") || b).textContent.trim() === t).click(), entry); await js(() => { if (document.querySelector(".menu")) document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
}
export const foot = (i) => js((i) => P(i).querySelector(".foot").innerText.replace(/\s+/g, " ").trim(), i);
/** Picks an entry of one of the drop-downs of the prompt box below. */
export async function choose(label, entry) {
  await until(`the list ${label}`, () => js((l) => { const x = document.querySelector(`[aria-label^="${l}:"]`); if (!x) return false; x.click(); return true; }, label)); await until("menu", () => js(() => !!document.querySelector(".menu")));
  await js((t) => [...document.querySelectorAll(".menu button")].find((b) => (b.querySelector("b") || b).textContent.trim() === t).click(), entry); await wait(100);
}
/** The notes on the task board, by column. */
export const notes = () => js(() => Object.fromEntries([...document.querySelectorAll("#board .col")].map((c) => [c.dataset.col, [...c.querySelectorAll(".sticky")].map((x) => ["b", "p", ".who", "small"].map((q) => x.querySelector(q)?.textContent).filter(Boolean).join(" / "))])));

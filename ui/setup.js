// The setup window: install, update or remove ClaudeSync.
import { $, COLORS, h, post } from "./dom.js";
import { critter } from "./critter.js";

let info = null;
const check = (label, on = true) => { const box = h("input", { type: "checkbox", checked: on }); return [h("label", { class: "check" }, box, h("span", {}, label)), box]; };
const page = (...parts) => $("page").replaceChildren(...parts.flat().filter(Boolean));

/** Lines of code on the left, with critters at work between them. */
function art(mood) {
  const inks = ["#d97757", "#7ea6d9", "#8fb573", "#e0b35c", "#8f8c83"], rows = [];
  let n = 0;
  for (let y = 0; y < 15; y++) {
    let x = 26 + [0, 16, 32, 32, 16, 0, 0, 16, 32, 48, 32, 16, 0, 0, 16][y];
    for (const w of [[58, 34], [88], [44, 62], [30, 24, 50], [70], [22], [64, 40], [96], [52, 28], [66], [40, 48], [26], [14], [50, 70], [80, 26]][y]) {
      const line = h("div", { class: "line" });
      Object.assign(line.style, { left: `${x}px`, top: `${36 + y * 28}px`, width: `${w}px`, background: inks[(y * 3 + n) % 5], animationDelay: `${n++ * 45}ms` });
      rows.push(line);
      x += w + 8;
    }
  }
  const at = (el, left, top) => { Object.assign(el.style, { left: `${left}px`, top: `${top}px` }); return el; };
  $("art").replaceChildren(...rows, at(critter(COLORS[0], mood, 96), 158, 118), at(critter(COLORS[1], mood === "generating" ? "generating" : mood, 64), 40, 262), at(critter(COLORS[2], mood, 64), 190, 356));
}
const unofficial = h("p", { class: "small" }, "Unofficial and free. Not made by or affiliated with Anthropic.");
const close = (label = "Close") => h("button", { class: "soft", onclick: () => post("close") }, label);
const space = () => h("span", { class: "grow" });

function start() {
  art("ready");
  if (info.remove) {
    const [data, box] = check("Also delete my accounts, sign-ins, settings and the chats stored by ClaudeSync on this PC", false);
    return page(space(), h("h1", {}, "Remove ClaudeSync?"), h("p", {}, "Your files and your chats on claude.ai stay as they are. ClaudeSync is closed first."), data,
      h("div", { class: "row2" }, h("button", { class: "danger", onclick: () => work("Removing…", () => post("uninstall", { data: box.checked })) }, "Remove"), close("Keep it")), space());
  }
  const [desktop, onDesktop] = check("Shortcut on the desktop"), [menu, inMenu] = check("Entry in the Start menu");
  const old = info.installed, update = old && old !== info.version;
  const install = () => work(update ? "Updating…" : "Installing…", () => post("install", { desktop: onDesktop.checked, menu: inMenu.checked }));
  page(space(), h("h1", {}, update ? "Update ClaudeSync" : old ? "ClaudeSync is installed" : "Install ClaudeSync"),
    h("p", {}, update ? `Version ${old} becomes ${info.version}. Your accounts, chats and settings stay.` : old ? `You have version ${old} already.` : "All your Claudes side by side, working together, and shared with a friend."),
    (!old || update) && [desktop, menu],
    h("div", { class: "row2" }, !old || update ? h("button", { class: "primary", onclick: install }, update ? "Update" : "Install") : h("button", { class: "primary", onclick: () => post("open") }, "Open ClaudeSync"),
      old && !update ? h("button", { class: "soft", onclick: install }, "Repair") : !old && h("button", { class: "text", onclick: () => post("portable") }, "Run without installing")),
    space(), h("p", { class: "small" }, `Only for your Windows user, no administrator needed. Goes to ${info.folder}`), unofficial);
  document.querySelector(".primary").focus();
}
let doing = "";
function work(words, go) {
  doing = words;
  art("generating");
  page(space(), h("h1", {}, words), h("div", { class: "bar" }), space());
  go();
}
const on = {
  setup(e) { info = e; start(); },
  done() {
    art(info.remove ? "away" : "ready");
    if (info.remove) return page(space(), h("h1", {}, "ClaudeSync is removed"), h("p", {}, "Thanks for having us."), h("div", { class: "row2" }, close()), space());
    page(space(), h("h1", {}, "All set"), h("p", {}, "The critters have moved in. You find ClaudeSync in the Start menu."), h("div", { class: "row2" }, h("button", { class: "primary", onclick: () => post("open") }, "Open ClaudeSync"), close()), space(), unofficial);
    document.querySelector(".primary").focus();
  },
  failed({ message }) {
    art("crashed");
    page(space(), h("h1", {}, "That did not work"), h("p", { class: "err" }, message), h("div", { class: "row2" }, h("button", { class: "primary", onclick: start }, "Try again"), close()), space());
  },
};
window.receive = (e) => on[e.ev]?.(e);
post("ready");

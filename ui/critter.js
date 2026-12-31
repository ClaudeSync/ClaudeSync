// The little pixel companion that sits next to every chat and acts out what the chat is doing.
export const BODY = [
  "......s.......",
  ".....ss.......",
  "..bbbbbbbbbb..",
  "..bbbbbbbbbb..",
  "..bbbbbbbbbb..",
  "bbbbbbbbbbbbbb",
  "bbbbbbbbbbbbbb",
  "..bbbbbbbbbb..",
  "..bbbbbbbbbb..",
];

/** `mood` becomes a class; the style sheet does the acting. */
export function critter(color, mood = "ready", size = 44) {
  const px = (x, y, w, h, cls) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" class="${cls}"/>`;
  let body = "";
  BODY.forEach((line, y) => {
    for (const m of line.matchAll(/b+|s+/g)) body += px(m.index, y, m[0].length, 1.04, m[0][0] === "b" ? "b" : "s");
  });
  const legs = [2, 4, 9, 11].map((x, i) => px(x, 8.9, 1, 2.1, `b leg l${i % 2}`)).join("");
  const eyes = px(4, 4, 1, 2, "eye") + px(9, 4, 1, 2, "eye");
  const extras = `<g class="think">${px(12, 1, 1, 1, "t t0")}${px(13.5, -0.5, 1, 1, "t t1")}${px(15, -2, 1, 1, "t t2")}</g>`
    + `<g class="call">${px(13, -2, 1, 2.6, "c")}${px(13, 1.4, 1, 1, "c")}</g>`
    + `<g class="zzz">${px(12.6, -2.8, 3, .7, "z")}${px(14.3, -2.1, .8, .7, "z")}${px(13.3, -1.4, .8, .7, "z")}${px(12.6, -.7, 3, .7, "z")}</g>`;
  const el = document.createElement("span");
  el.className = `critter ${mood}`;
  el.style.setProperty("--c", color);
  el.style.width = `${size}px`;
  el.setAttribute("aria-hidden", "true");
  el.innerHTML = `<svg viewBox="0 -3 17 14.2" shape-rendering="crispEdges"><g class="hop">${legs}${body}${eyes}</g>${extras}</svg>`;
  return el;
}

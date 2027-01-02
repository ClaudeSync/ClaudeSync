// Claude takes pictures, not videos. So a video becomes a few sheets, each with up to four moments of it and their times.
// Used by the computer and by the phone; everything happens on the device that has the video.

const SIDE = 2, PER = SIDE * SIDE, MOST = 16, EDGE = 1568;

/** "0:07", "1:02:03", or "0:07.5" where the moments are close together. */
export function clock(s, fine = false) {
  const t = fine ? Math.round(s * 10) / 10 : Math.floor(s), h = Math.floor(t / 3600), m = Math.floor(t / 60) % 60, rest = t % 60;
  const sec = (fine ? rest.toFixed(1) : String(rest)).padStart(fine ? 4 : 2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
}
/** Which moments to look at: one a second in a short video, otherwise spread over all of it. The first and last ones belong to it. */
export function moments(length) {
  const n = Math.min(MOST, Math.max(PER, Math.ceil(length))), end = Math.max(0, length - Math.min(0.1, length / 10));
  return Array.from({ length: n }, (_, i) => (end * i) / (n - 1));
}
export const plain = (s) => String(s).replace(/["<>\r\n]+/g, " ").trim().slice(0, 80) || "Video";
/** What Claude reads about the videos of a message. Their sheets come after `before` other pictures. */
export function words(clips, before = 0) {
  return clips.map((c) => {
    const from = before + 1, to = (before += c.sheets.length);
    return `<video name="${plain(c.name)}" length="${clock(c.length)}" pictures="${c.sheets.length}">\nYou see this video as still pictures: ${from === to ? `picture ${to}` : `pictures ${from} to ${to}`} of this message. Each shows up to ${PER} moments in order, from left to right and from top to bottom, with the time in the corner. What happens in between and the sound are missing.\n</video>`;
  }).join("\n");
}
/** Takes that out of a message again: { text, clips: [{ name, length, count }] }. */
export function split(text) {
  const clips = [];
  for (let m; (m = text.match(/\s*<video name="([^"<>]*)" length="([\d:.]*)" pictures="(\d{1,2})">[^<]*<\/video>\s*$/)); text = text.slice(0, m.index)) clips.unshift({ name: m[1], length: m[2], count: +m[3] });
  return { text, clips };
}

const event = (v, name, ms = 8000) => new Promise((yes, no) => {
  const done = (f, x) => { clearTimeout(timer); v.removeEventListener(name, ok); v.removeEventListener("error", bad); f(x); };
  const ok = () => done(yes), bad = () => done(no, new Error("This video cannot be read.")), timer = setTimeout(bad, ms);
  v.addEventListener(name, ok);
  v.addEventListener("error", bad);
});
/** Reads a video: { name, length, count, sheets: [data URL] }, where `count` is the number of moments. Throws if the browser does not know the format. */
export async function read(url, name) {
  const v = Object.assign(document.createElement("video"), { muted: true, playsInline: true, preload: "auto" });
  try {
    const there = event(v, "loadeddata", 15000);
    v.src = url;
    v.load();
    // The iPhone only loads a video once it has been started. Without sound that is allowed.
    v.play().then(() => v.pause(), () => {});
    await there;
    v.pause();
    const go = async (t) => { const at = event(v, "seeked"); v.currentTime = t; await at; };
    // A recording that was never finished properly only knows its length at its end.
    if (!Number.isFinite(v.duration)) await go(1e7);
    const length = Number.isFinite(v.duration) ? v.duration : v.currentTime;
    if (!v.videoWidth || !(length > 0)) throw new Error("There is no picture in this video.");
    const at = moments(length), fine = at[1] - at[0] < 1, size = Math.min(1, EDGE / SIDE / Math.max(v.videoWidth, v.videoHeight));
    const w = Math.max(1, Math.round(v.videoWidth * size)), high = Math.max(1, Math.round(v.videoHeight * size)), sheets = [];
    for (let i = 0; i < at.length; i += PER) {
      const some = at.slice(i, i + PER), c = Object.assign(document.createElement("canvas"), { width: w * SIDE, height: high * Math.ceil(some.length / SIDE) }), g = c.getContext("2d");
      g.fillRect(0, 0, c.width, c.height);
      for (const [n, t] of some.entries()) {
        await go(Math.max(t, 0.001));
        const x = (n % SIDE) * w, y = Math.floor(n / SIDE) * high, text = clock(t, fine), font = Math.max(12, Math.min(22, Math.round(w / 18)));
        g.drawImage(v, x, y, w, high);
        g.font = `600 ${font}px sans-serif`;
        g.fillStyle = "rgb(0 0 0 / .7)";
        g.fillRect(x, y, g.measureText(text).width + font, font * 1.5);
        g.fillStyle = "#fff";
        g.fillText(text, x + font / 2, y + font * 1.1);
      }
      sheets.push(c.toDataURL("image/jpeg", 0.82));
    }
    return { name: plain(name), length, count: at.length, sheets };
  } finally { v.removeAttribute("src"); v.load(); }
}
/** The same for a file that was picked, pasted or dropped. */
export async function readFile(file) {
  const url = URL.createObjectURL(file);
  try { return await read(url, file.name || "Video"); } finally { URL.revokeObjectURL(url); }
}
/** Checks a video that came from the phone, or null. */
export function fromPhone(x) {
  const sheets = Array.isArray(x?.sheets) ? x.sheets.filter((s) => typeof s === "string" && /^data:image\/jpeg;base64,[\w+/=]+$/.test(s)).slice(0, MOST / PER) : [];
  return sheets.length && Number.isFinite(x.length) && x.length > 0 && x.length < 360000 ? { name: plain(x.name || "Video"), length: x.length, count: sheets.length * PER, sheets } : null;
}

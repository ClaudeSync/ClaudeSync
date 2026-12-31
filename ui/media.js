// Pictures and videos in a chat: small previews, and the large view behind them.
import { h, icon, iconButton } from "./dom.js";

const baseName = (path) => String(path).split(/[\\/]/).filter(Boolean).pop() || String(path);
/** "image", "video" or "" for a file, by its name. */
export const kindOf = (path) => (/\.(png|jpe?g|gif|webp|bmp|avif|svg)$/i.test(path || "") ? "image" : /\.(mp4|m4v|mov|webm|ogv)$/i.test(path || "") ? "video" : "");
/** Where the page finds a file of this computer. The program only gives out pictures and videos (src/media.rs). */
export const urlOf = (path) => `/media?p=${encodeURIComponent(path)}`;

/** One picture or video, as { path } on this computer or { src } from the message itself. `open` shows it large. If it cannot be
    shown, because it is gone or the browser does not know the format, its name takes its place. */
export function preview({ path = "", src = "", name = path ? baseName(path) : "Picture" }, open) {
  const kind = path ? kindOf(path) : "image", from = src || urlOf(path);
  const instead = () => el.replaceWith(h("span", { class: "tag", title: path || null }, icon("file"), h("span", {}, name)));
  const inner = kind === "video"
    // Without a poster, the first picture of the video stands for it.
    ? h("video", { src: `${from}#t=0.1`, preload: "metadata", tabindex: -1, onerror: instead })
    : h("img", { src: from, alt: name, loading: "lazy", onerror: instead });
  if (kind === "video") inner.muted = true;
  const el = h("button", { type: "button", class: `shot ${kind}`, title: `Look at ${name}`, "aria-label": `Look at ${name}`, onclick: () => open({ path, src, name, kind }) }, inner, kind === "video" && h("span", { class: "play" }, icon("play")));
  return el;
}
/** The large view, for the dialog. */
export const large = ({ path, src, name, kind }) => (kind === "video" ? h("video", { class: "large", src: urlOf(path), controls: true, autoplay: true, "aria-label": name }) : h("img", { class: "large", src: src || urlOf(path), alt: name }));

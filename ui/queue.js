// What the person wrote while Claude was at work, for afterwards. It is stored with the chat, so nothing gets lost;
// only pictures from the clipboard stay in memory. Nothing here touches the page.

/** Puts a message at the end. `kept` holds the pictures of each one while the program runs. */
export function add(p, kept, { id, text, files = [], images = [] }) {
  if (images.length) kept.set(id, images);
  p.queue = [...(p.queue || []), { id, text, files, pics: images.length }];
}
/** Takes a message out, with everything that belongs to it. */
export function take(p, kept, id) {
  const item = (p.queue || []).find((q) => q.id === id);
  if (!item) return null;
  p.queue = p.queue.filter((q) => q !== item);
  const images = kept.get(id) || [];
  kept.delete(id);
  return { ...item, files: item.files || [], images };
}
/** Puts one back in front, if it could not be sent. */
export function back(p, kept, item) {
  const { images, ...rest } = item;
  if (images.length) kept.set(item.id, images);
  p.queue = [rest, ...(p.queue || [])];
}
/** What the row above the message box says about the messages in it. */
export function words(n, { busy, paused, team }) {
  const what = n === 1 ? "1 message" : `${n} messages`;
  return team ? `${what} for after the team` : paused ? `${what} on hold: Claude was stopped` : busy ? `${what} for when Claude is done` : `${what} not sent yet`;
}

/** The list of a Claude's own steps in short: { done, all, now }, where `now` is the one it is at, or the next one. */
export function progress(plan) {
  const done = plan.filter((t) => t.state === "done").length, now = plan.find((t) => t.state === "doing") || plan.find((t) => t.state !== "done");
  return { done, all: plan.length, now: now?.title || "" };
}

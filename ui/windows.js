// Windows: each one holds chats of its own, with its own arrangement. One is on the screen; the chats in the others go on.
// No DOM, so it can be tested on its own.

/** "Window 1", "Window 2", …, also when others were renamed or closed. */
export function freeName(wins) {
  let n = wins.length + 1;
  while (wins.some((w) => w.name === `Window ${n}`)) n++;
  return `Window ${n}`;
}
export const make = (wins, id, name = "") => ({ id, name: name.trim() || freeName(wins), cols: "auto", sizes: {}, active: null });

/** Puts the stored state in order: there is always a window, and every chat is in one that exists.
    Before 2.5.1 there was only one, whose arrangement belonged to the whole app. */
export function setUp(state, newId) {
  const wins = [];
  for (const w of Array.isArray(state.wins) ? state.wins : []) if (w?.id && !wins.some((x) => x.id === w.id)) wins.push({ ...make(wins, w.id, String(w.name || "")), cols: w.cols || "auto", sizes: w.sizes || {}, active: w.active || null });
  if (!wins.length) wins.push({ ...make([], newId()), cols: state.cols || "auto", sizes: state.sizes || {} });
  const win = wins.some((w) => w.id === state.win) ? state.win : wins[0].id;
  for (const p of state.panels) if (!wins.some((w) => w.id === p.win)) p.win = win;
  return { wins, win };
}
/** The one to show when `id` goes away: its neighbour. */
export function beside(wins, id) {
  const at = wins.findIndex((w) => w.id === id);
  return (wins[at + 1] || wins[at - 1])?.id || null;
}
/** What Ctrl+Tab goes to: a chat that waits, first in this window, then in the others; otherwise the next one here. */
export function next(panels, win, active, waits, back) {
  const ids = panels.filter((p) => p.win === win).map((p) => p.id), from = ids.indexOf(active);
  const order = ids.map((_, i) => ids[(from + (back ? -1 - i : 1 + i) + 2 * ids.length) % ids.length]);
  return order.find(waits) || panels.filter((p) => p.win !== win).map((p) => p.id).find(waits) || order[0] || null;
}

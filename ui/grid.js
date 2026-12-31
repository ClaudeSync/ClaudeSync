// Pure geometry for the panel grid: no DOM, so it can be tested on its own.
export const GAP = 6;
export const MIN = 240;

/** How many panels go in each row. */
export function rowsFor(n, cols, width = 1200) {
  if (n <= 0) return [];
  const fit = Math.max(1, Math.floor((width + GAP) / (MIN + GAP)));
  const want = cols === "auto" ? (n <= 3 ? n : Math.ceil(Math.sqrt(n))) : Number(cols) || 1;
  const c = Math.max(1, Math.min(want, n, fit));
  const rows = [];
  for (let left = n; left > 0; left -= c) rows.push(Math.min(c, left));
  return rows;
}

const even = (n) => Array(n).fill(1 / n);
const usable = (a, n) => Array.isArray(a) && a.length === n && a.every((v) => Number.isFinite(v) && v > 0);
const normal = (a) => { const t = a.reduce((x, y) => x + y, 0); return a.map((v) => v / t); };

/** Saved proportions if they still match this arrangement, equal ones otherwise. */
export function sizesFor(rows, saved) {
  return {
    rows: normal(usable(saved?.rows, rows.length) ? saved.rows : even(rows.length)),
    cols: rows.map((n, i) => normal(usable(saved?.cols?.[i], n) ? saved.cols[i] : even(n))),
  };
}

/** Pixel rectangles for every panel and for the draggable borders between them. */
export function place(ids, rows, sizes, W, H) {
  const panels = {}, splits = [];
  const spaceY = H - GAP * (rows.length - 1);
  let y = 0, k = 0;
  rows.forEach((n, r) => {
    const h = r === rows.length - 1 ? H - y : Math.round(spaceY * sizes.rows[r]);
    const spaceX = W - GAP * (n - 1);
    let x = 0;
    for (let c = 0; c < n; c++) {
      const w = c === n - 1 ? W - x : Math.round(spaceX * sizes.cols[r][c]);
      panels[ids[k++]] = { x, y, w, h };
      x += w + GAP;
      if (c < n - 1) splits.push({ dir: "col", row: r, i: c, x: x - GAP, y, w: GAP, h });
    }
    y += h + GAP;
    if (r < rows.length - 1) splits.push({ dir: "row", i: r, x: 0, y: y - GAP, w: W, h: GAP });
  });
  return { panels, splits };
}

/** New proportions after moving one border by `delta` pixels. */
export function drag(sizes, split, delta, W, H) {
  const next = { rows: [...sizes.rows], cols: sizes.cols.map((c) => [...c]) };
  const list = split.dir === "row" ? next.rows : next.cols[split.row];
  const space = (split.dir === "row" ? H : W) - GAP * (list.length - 1);
  if (space <= 0) return next;
  const pair = list[split.i] + list[split.i + 1];
  const min = Math.min((split.dir === "row" ? 160 : MIN) / space, pair / 2);
  const first = Math.min(pair - min, Math.max(min, list[split.i] + delta / space));
  list[split.i] = first;
  list[split.i + 1] = pair - first;
  return next;
}

import test from "node:test";
import assert from "node:assert/strict";
import { rowsFor, sizesFor, place, drag, GAP } from "../ui/grid.js";

test("rows", () => {
  assert.deepEqual(rowsFor(0, "auto"), []);
  assert.deepEqual(rowsFor(2, "auto"), [2]);
  assert.deepEqual(rowsFor(4, "auto"), [2, 2]);
  assert.deepEqual(rowsFor(5, "auto"), [3, 2]);
  assert.deepEqual(rowsFor(5, 2), [2, 2, 1]);
  assert.deepEqual(rowsFor(2, 4), [2], "never more columns than panels");
  assert.deepEqual(rowsFor(3, 3, 500), [2, 1], "narrow windows wrap");
});

test("panels tile the area exactly", () => {
  for (let n = 1; n <= 9; n++) for (const cols of ["auto", 1, 2, 3, 4]) for (const [W, H] of [[1213, 777], [901, 401]]) {
    const ids = [...Array(n).keys()].map(String);
    const rows = rowsFor(n, cols, W);
    const { panels, splits } = place(ids, rows, sizesFor(rows), W, H);
    assert.equal(Object.keys(panels).length, n);
    const area = Object.values(panels).reduce((a, p) => a + p.w * p.h, 0);
    const gaps = splits.reduce((a, s) => a + s.w * s.h, 0);
    assert.equal(area + gaps, W * H);
  }
});

test("dragging moves one border and respects the minimum", () => {
  const rows = [3];
  const s = sizesFor(rows);
  const W = 1200 + 2 * GAP;
  const split = { dir: "col", row: 0, i: 0 };
  const moved = place(["a", "b", "c"], rows, drag(s, split, 100, W, 500), W, 500).panels;
  assert.equal(moved.a.w, 500);
  assert.equal(moved.b.w, 300);
  assert.equal(moved.c.w, 400);
  const far = place(["a", "b", "c"], rows, drag(s, split, 9999, W, 500), W, 500).panels;
  assert.equal(far.b.w, 240);
});

test("damaged saved sizes are ignored", () => {
  assert.deepEqual(sizesFor([2], { rows: [1], cols: [[NaN, 1]] }).cols, [[0.5, 0.5]]);
  assert.deepEqual(sizesFor([2], { rows: "x" }).rows, [1]);
});

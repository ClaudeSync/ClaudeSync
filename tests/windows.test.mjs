// node --test tests/windows.test.mjs
import test from "node:test"; import assert from "node:assert/strict";
import { setUp, make, freeName, beside, next } from "../ui/windows.js";
let n = 0; const id = () => `new${++n}`;

test("what was there before windows existed becomes the first one", () => {
  const state = { cols: 2, sizes: { 2: { cols: [[0.3, 0.7]] } }, panels: [{ id: "a" }, { id: "b" }] };
  const { wins, win } = setUp(state, id);
  assert.equal(wins.length, 1);
  assert.deepEqual([wins[0].name, wins[0].cols, wins[0].sizes], ["Window 1", 2, state.sizes]);
  assert.ok(state.panels.every((p) => p.win === win && win === wins[0].id));
});
test("windows come back as they were, and no chat gets lost", () => {
  const wins = [{ id: "x", name: "Work", cols: 3, sizes: {}, active: "a" }, { id: "y", name: "Home", cols: "auto", sizes: {}, active: null }];
  const state = JSON.parse(JSON.stringify({ wins, win: "y", panels: [{ id: "a", win: "x" }, { id: "b", win: "gone" }, { id: "c" }] }));
  const got = setUp(state, id);
  assert.deepEqual(got, { wins, win: "y" });
  assert.deepEqual(state.panels.map((p) => p.win), ["x", "y", "y"]);
  assert.equal(setUp({ wins, win: "gone", panels: [] }, id).win, "x");
  const broken = setUp({ wins: [null, {}, { id: "x" }, { id: "x" }], panels: [] }, id);
  assert.deepEqual(broken.wins.map((w) => [w.id, w.name]), [["x", "Window 1"]]);
  assert.equal(setUp({ wins: "?", panels: [] }, id).wins.length, 1);
});
test("names", () => {
  const wins = [make([], "1")];
  wins.push(make(wins, "2"), make(wins, "3", "  Holiday "));
  assert.deepEqual(wins.map((w) => w.name), ["Window 1", "Window 2", "Holiday"]);
  assert.equal(freeName(wins.slice(1)), "Window 3", "never one that is in use");
  assert.equal(freeName([{ name: "Office" }, { name: "Window 2" }]), "Window 3");
});
test("the neighbour takes over", () => {
  const wins = ["a", "b", "c"].map((id) => ({ id }));
  assert.deepEqual([beside(wins, "a"), beside(wins, "b"), beside(wins, "c"), beside([{ id: "a" }], "a")], ["b", "c", "b", null]);
});
test("jumping to the next chat stays in the window, unless one elsewhere waits", () => {
  const panels = [["a", 1], ["b", 1], ["c", 2], ["d", 1]].map(([id, win]) => ({ id, win })), nobody = () => false;
  assert.equal(next(panels, 1, "b", nobody), "d");
  assert.equal(next(panels, 1, "d", nobody), "a");
  assert.equal(next(panels, 1, "a", nobody, true), "d");
  assert.equal(next(panels, 1, "a", (x) => x === "c" || x === "d"), "d");
  assert.equal(next(panels, 1, "a", (x) => x === "c"), "c");
  assert.equal(next(panels, 3, null, nobody), null);
  assert.equal(next(panels, 3, null, (x) => x === "a"), "a");
});

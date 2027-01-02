import test from "node:test"; import assert from "node:assert/strict";
import { clock, fromPhone, moments, split, words } from "../ui/video.js";

test("times are easy to read", () => {
  assert.deepEqual([0, 7.9, 65, 3723].map((s) => clock(s)), ["0:00", "0:07", "1:05", "1:02:03"]);
  assert.deepEqual([0, 7.52, 59.96, 62.5].map((s) => clock(s, true)), ["0:00.0", "0:07.5", "1:00.0", "1:02.5"]);
});
test("a few moments for a short video, never more than sixteen, from the start to the end", () => {
  assert.deepEqual([0.2, 3, 9.5, 16, 7200].map((s) => moments(s).length), [4, 4, 10, 16, 16]);
  for (const s of [0.2, 9.5, 7200]) { const m = moments(s); assert.equal(m[0], 0); assert.ok(m.at(-1) < s && m.at(-1) > s * 0.89 && m.every((x, i) => !i || x > m[i - 1]), String(s)); }
});
test("Claude is told which pictures belong to which video, and the chat does not show it", () => {
  const clips = [{ name: 'my "best" <clip>\n.mp4', length: 34, sheets: ["a", "b", "c", "d"] }, { name: "two.mov", length: 3, sheets: ["e"] }], tag = words(clips, 1);
  assert.match(tag, /pictures 2 to 5 of this message/); assert.match(tag, /picture 6 of this message/);
  for (const before of ["What is this?\n\nSecond line", ""]) assert.deepEqual(split(`${before}\n\n${tag}`), { text: before, clips: [{ name: "my  best   clip .mp4", length: "0:34", count: 4 }, { name: "two.mov", length: "0:03", count: 1 }] });
  for (const other of ["Plain words", 'Why does <video src="a.mp4"></video> not play?', `${tag}\nand then?`]) assert.deepEqual(split(other), { text: other, clips: [] });
});
test("only pictures are taken from the phone", () => {
  const good = "data:image/jpeg;base64,AAAA";
  assert.deepEqual(fromPhone({ name: 'a"b.mov', length: 5, sheets: [good, "https://example.org/x.jpg", "data:text/html;base64,AAAA", 7, good] }), { name: "a b.mov", length: 5, count: 8, sheets: [good, good] });
  assert.equal(fromPhone({ length: 5, sheets: Array(40).fill(good) }).sheets.length, 4);
  for (const bad of [null, {}, { length: 5, sheets: [] }, { length: NaN, sheets: [good] }, { length: "5", sheets: [good] }, { length: 5, sheets: "x" }]) assert.equal(fromPhone(bad), null);
});

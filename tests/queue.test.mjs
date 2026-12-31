// node --test tests/queue.test.mjs
import test from "node:test"; import assert from "node:assert/strict";
import * as queue from "../ui/queue.js"; import { kindOf, urlOf } from "../ui/media.js";

test("messages wait in order, with their files and pictures", () => {
  const p = {}, kept = new Map(), pic = { id: "i", src: "data:image/png;base64,AA" };
  queue.add(p, kept, { id: "1", text: "first" });
  queue.add(p, kept, { id: "2", text: "second", files: ["C:\\a.txt"], images: [pic] });
  assert.deepEqual(p.queue, [{ id: "1", text: "first", files: [], pics: 0 }, { id: "2", text: "second", files: ["C:\\a.txt"], pics: 1 }]);
  assert.ok(!JSON.stringify(p).includes("base64"), "pictures are not written to the disk again and again");
  const two = queue.take(p, kept, "2");
  assert.deepEqual([two.text, two.files, two.images, kept.size, p.queue.length], ["second", ["C:\\a.txt"], [pic], 0, 1]);
  queue.back(p, kept, two);
  assert.deepEqual(p.queue.map((q) => q.id), ["2", "1"]); assert.deepEqual(kept.get("2"), [pic]); assert.ok(!("images" in p.queue[0]));
  assert.equal(queue.take(p, kept, "9"), null);
  // After a restart the pictures are gone, the words are not.
  assert.deepEqual(queue.take(JSON.parse(JSON.stringify(p)), new Map(), "2").images, []);
});
test("the row says why it waits", () => {
  assert.equal(queue.words(1, { busy: true }), "1 message for when Claude is done");
  assert.equal(queue.words(2, { paused: true }), "2 messages on hold: Claude was stopped");
  assert.equal(queue.words(2, { team: true, busy: true }), "2 messages for after the team");
  assert.equal(queue.words(1, {}), "1 message not sent yet");
});
test("progress names the step at hand", () => {
  const t = (title, state) => ({ title, state });
  assert.deepEqual(queue.progress([t("a", "done"), t("b", "doing"), t("c", "open")]), { done: 1, all: 3, now: "b" });
  assert.deepEqual(queue.progress([t("a", "done"), t("b", "open")]), { done: 1, all: 2, now: "b" });
  assert.deepEqual(queue.progress([t("a", "done")]), { done: 1, all: 1, now: "" });
});
test("pictures and videos are known by their names", () => {
  assert.deepEqual(["C:\\x\\A.PNG", "b.jpeg", "c.mp4", "d.MOV", "e.txt", "png", "", null].map(kindOf), ["image", "image", "video", "video", "", "", "", ""]);
  assert.equal(urlOf("C:\\a b\\ü&c.png"), "/media?p=C%3A%5Ca%20b%5C%C3%BC%26c.png");
});

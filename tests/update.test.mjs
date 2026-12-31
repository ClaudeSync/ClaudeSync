// node --test tests/update.test.mjs
import test from "node:test"; import assert from "node:assert/strict";
import { newer } from "../ui/dom.js";

test("a message only comes for a later version", () => {
  for (const [a, b] of [["2.6.0", "2.5.1"], ["2.10.0", "2.9.9"], ["3.0.0", "2.99.99"], ["2.6.1", "2.6.0"]]) { assert.ok(newer(a, b), a); assert.ok(!newer(b, a), b); }
  for (const a of ["2.6.0", "", null, undefined, "2.7", "2.7.0-beta", "x"]) assert.ok(!newer(a, "2.6.0"), String(a));
  assert.ok(!newer("2.7.0", undefined));
});

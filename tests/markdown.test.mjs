// node --test tests/markdown.test.mjs
import test from "node:test"; import assert from "node:assert/strict";
import { parse, inline } from "../ui/markdown.js";

test("words", () => {
  assert.deepEqual(inline("a **b *c*** `x**y` [t](https://a.b/c_(d)) ~~z~~"), ["a ", ["strong", ["b ", ["em", ["c"]]]], " ", ["code", "x**y"], " ", ["link", "https://a.b/c_(d)", ["t"]], " ", ["del", ["z"]]]);
  assert.deepEqual(inline("see https://a.b/c. Then snake_case_name and 2 * 3 * 4"), ["see ", ["link", "https://a.b/c", ["https://a.b/c"]], ". Then snake_case_name and 2 * 3 * 4"]);
  assert.deepEqual(inline("\\*no\\* <b>hi</b>").join(""), "*no* <b>hi</b>");
  assert.deepEqual(inline("`` a`b ``"), [["code", "a`b"]]);
});
test("blocks", () => {
  assert.deepEqual(parse("# Hi #\ntext\nmore\n\n---\n> q\n> - x"), [["h", 1, ["Hi"]], ["p", ["text\nmore"]], ["hr"], ["quote", [["p", ["q"]], ["list", null, [{ task: null, body: [["p", ["x"]]] }]]]]]);
  assert.deepEqual(parse("```js\nlet a = `1`;\n\n  # no\n```\nend"), [["pre", "js", "let a = `1`;\n\n  # no"], ["p", ["end"]]]);
  assert.deepEqual(parse("```\nstill being written"), [["pre", "", "still being written"]]);
});
test("lists", () => {
  const [[kind, start, items]] = parse("1. one\n   - inner\n   - [x] done\n\n   ```sh\n   ls\n   ```\n2. two\nstill two\n\n3. three");
  assert.equal(kind, "list"); assert.equal(start, 1); assert.equal(items.length, 3);
  assert.deepEqual(items[0].body.map((b) => b[0]), ["p", "list", "pre"]);
  assert.equal(items[0].body[1][2][1].task, true);
  assert.equal(items[0].body[2][2], "ls");
  assert.deepEqual(items[1].body, [["p", ["two\nstill two"]]]);
  assert.equal(parse("In\n2024. was fine").length, 1);
  assert.equal(parse("- a\n1. b").length, 2);
});
test("tables", () => {
  const [[kind, top, rows]] = parse("| a | b |\n|---|:-:|\n| 1 | x \\| y |\n| 2 |\nafter");
  assert.equal(kind, "table"); assert.equal(top.length, 2);
  assert.deepEqual(rows, [[["1"], ["x | y"]], [["2"]]]);
  assert.equal(parse("a | b\nno table")[0][0], "p");
});
test("odd input ends quickly", () => {
  const began = Date.now();
  for (const s of ["*".repeat(20000), "_a ".repeat(20000), "[".repeat(20000), "`".repeat(20001), "> ".repeat(5000), "- ".repeat(5000), "|".repeat(9000) + "\n" + "|-".repeat(4000), "**a ".repeat(8000), "~~a ".repeat(8000), "    ".repeat(3000) + "- x\n".repeat(3000)]) parse(s);
  assert.ok(Date.now() - began < 4000, `${Date.now() - began} ms`);
});

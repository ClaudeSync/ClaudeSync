// node --test tests/stickies.test.mjs
import test from "node:test"; import assert from "node:assert/strict";
import { follow, gather, paper, tilt } from "../ui/stickies.js";
const use = (name, input, id = "t1") => ({ type: "tool_use", id, name, input }), todo = (...x) => use("TodoWrite", { todos: x.map(([content, status]) => ({ content, status, activeForm: content })) });
const A = { id: "a", name: "Work", color: "#d97757", busy: false, waits: false, step: "", plan: [] }, B = { ...A, id: "b", name: "Personal", color: "#7ea6d9" };
const names = (x) => Object.fromEntries(Object.entries(x).map(([k, v]) => [k, v.map((n) => n.title)]));

test("a whole list at once", () => {
  let x = follow([], todo(["Read", "in_progress"], ["Write\nmore", "pending"]));
  assert.deepEqual(x.plan.map((t) => [t.title, t.state]), [["Read", "doing"], ["Write", "open"]]);
  x = follow(x.plan, todo(["Read", "completed"], ["Write", "in_progress"]));
  assert.equal(x.gone.length, 0);
  x = follow(x.plan, todo(["Write", "completed"], ["Test", "pending"]));
  assert.deepEqual(x.gone.map((t) => t.title), ["Read"]);
  assert.deepEqual(follow(x.plan, todo()).plan, []);
  assert.deepEqual(follow([], use("TodoWrite", { todos: "x" })).plan, []);
  assert.deepEqual(follow([], use("TodoWrite", { todos: [null, {}, { content: "ok", status: "odd" }] })).plan.map((t) => t.state), ["open"]);
});
test("one task at a time", () => {
  let { plan } = follow([], use("TaskCreate", { subject: "Build", description: "A page" }, "t1"));
  ({ plan } = follow(plan, use("TaskCreate", { subject: "Test" }, "t2")));
  ({ plan } = follow(plan, { type: "tool_result", id: "t1", text: "Task #1 created successfully: Build" }));
  ({ plan } = follow(plan, { type: "tool_result", id: "t2", text: "It failed" }));
  assert.deepEqual(plan.map((t) => [t.id, t.title, t.more]), [["1", "Build", "A page"]]);
  ({ plan } = follow(plan, use("TaskUpdate", { taskId: "1", status: "in_progress" })));
  assert.equal(plan[0].state, "doing");
  ({ plan } = follow(plan, use("TaskUpdate", { taskId: 1, status: "completed", subject: "Build it" })));
  assert.deepEqual([plan[0].state, plan[0].title], ["done", "Build it"]);
  assert.deepEqual(follow(plan, use("TaskUpdate", { taskId: "1", status: "deleted" })).plan, []);
  assert.equal(follow(plan, use("Read", { file_path: "x" })).plan, plan);
});
test("own notes, with who does them and what comes next", () => {
  const own = [{ id: 1, text: "First\nmore\nlines", state: "plan" }, { id: 2, text: "Second", state: "do", for: "a" }, { id: 3, text: "Third", state: "plan", for: "a", queued: true }, { id: 4, text: "Fourth", state: "done", for: "gone" }];
  const x = gather({ chats: [{ ...A, busy: true, step: "Edit a.css" }], own, hidden: new Set(["n4"]) });
  assert.deepEqual(names(x), { plan: ["First", "Third"], do: ["Second"], done: ["Fourth"] });
  assert.equal(x.plan[0].more, "more\nlines");
  assert.equal(x.plan[1].hint, "Next for Work");
  assert.deepEqual([x.do[0].hint, x.do[0].busy, x.do[0].loose], ["Edit a.css", true, true]);
  assert.equal(x.done[0].who, undefined);
  assert.equal(gather({ chats: [{ ...A, busy: true, waits: true, step: "x" }], own }).do[0].hint, "Needs your OK");
});
test("the last prompt shows until the Claude has a list of its own", () => {
  const jobs = [{ key: "j1", chat: "a", title: "Make it nice", state: "do" }, { key: "j2", chat: "zz", title: "Of a closed chat", state: "done" }];
  assert.deepEqual(names(gather({ chats: [{ ...A, busy: true }], jobs })), { plan: [], do: ["Make it nice"], done: [] });
  const plan = [{ title: "One", state: "done" }, { title: "Two", state: "doing" }, { title: "Three", state: "open" }];
  assert.deepEqual(names(gather({ chats: [{ ...A, busy: true, plan }], jobs })), { plan: ["Three"], do: ["Two"], done: ["One"] });
  // It stopped in the middle: nobody works on that one any more, so the person may take it.
  const x = gather({ chats: [{ ...A, plan }] });
  assert.deepEqual([names(x).plan, x.plan[0].hint, x.plan[0].loose, x.plan[1].loose], [["Two", "Three"], "Left open", true, false]);
  assert.deepEqual(names(gather({ chats: [{ ...A, plan }], hidden: new Set(["a:One", "a:Two", "a:Three"]) })), { plan: ["Three"], do: [], done: [] });
});
test("a team", () => {
  const task = (id, title, state, more = {}) => ({ id, title, details: "d", note: "n", state, for: null, by: null, after: [], ...more });
  const run = { since: 5, goal: "Page", members: [A, B], tasks: [task(1, "Text", "done", { by: "a" }), task(2, "Colours", "doing", { by: "b" }), task(3, "Check", "open", { for: "a", after: [1, 2] }), task(4, "Extra", "open")] };
  const chats = [{ ...A, busy: true, step: "Think" }, { ...B, busy: true }], x = gather({ chats, run, live: true, jobs: [{ key: "j", chat: "a", title: "old", state: "do" }] });
  assert.deepEqual(names(x), { plan: ["Check", "Extra"], do: ["Colours", "Keep the team together"], done: ["Text"] });
  assert.deepEqual(x.plan.map((n) => n.hint), ["After: Colours", "For anyone"]);
  assert.equal(x.done[0].more, "n");
  assert.ok(![...x.plan, ...x.do].some((n) => n.loose));
  const over = gather({ chats: [A, B], run, live: false });
  assert.deepEqual(names(over), { plan: ["Colours", "Check", "Extra"], do: [], done: ["Text"] });
  assert.ok(over.plan.every((n) => n.loose && n.hint === "Left open"));
  assert.deepEqual(names(gather({ chats, run: { ...run, tasks: [] }, live: true })).do, ["Split up the work", "Get an overview"]);
});
test("paper", () => {
  for (const c of ["#d97757", "#7ea6d9", "#8fb573"]) assert.match(paper(c), /^#[\da-f]{6}$/);
  assert.equal(paper(undefined), paper("red"));
  assert.equal(tilt("n1"), tilt("n1"));
  for (let i = 0; i < 99; i++) assert.ok(Math.abs(tilt(`n${i}`)) <= 1.4);
});

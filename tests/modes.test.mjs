// node --test tests/modes.test.mjs
import test from "node:test"; import assert from "node:assert/strict";
globalThis.addEventListener = () => {}; globalThis.document = { addEventListener() {} };
const { readModels, familiesOf, modelOf, MODES } = await import("../ui/modes.js");
const real = [
  { value: "default", resolvedModel: "claude-opus-5-6", displayName: "Default (recommended)", description: "Use the default model (currently Opus 5.6) · $4/$20 per Mtok", supportsEffort: true, supportedEffortLevels: ["low", "high"], supportsAutoMode: true },
  { value: "opus", resolvedModel: "claude-opus-5-6", displayName: "Opus", description: "Opus 5.6 · For complex work · $4/$20 per Mtok", supportsEffort: true, supportedEffortLevels: ["low", "medium", "high", "xhigh", "max"], supportsAutoMode: true },
  { value: "haiku", resolvedModel: "claude-haiku-5-5", displayName: "Haiku", description: "Haiku 5.5 · Fastest", supportsEffort: false, supportsAutoMode: false }, { value: "" }];

test("models are shown by name, without prices", () => {
  const list = readModels(real);
  assert.deepEqual(list.map((m) => [m.value, m.name, m.hint]), [["default", "Default model", "Opus 5.6"], ["opus", "Opus 5.6", "For complex work"], ["haiku", "Haiku 5.5", "Fastest"]]);
  assert.deepEqual(list.map((m) => [m.efforts.length, m.auto]), [[2, true], [5, true], [0, false]]);
  assert.deepEqual(readModels(undefined), []);
});
const names = (a, key, now) => familiesOf(a, now).find((f) => f.key === key).versions.map((v) => v.name);
const version = (a, name) => familiesOf(a).flatMap((f) => f.versions).find((v) => v.name === name);
test("every family has its versions, newest first, also before the first chat", () => {
  assert.deepEqual(familiesOf({}).map((f) => f.name), ["Fable", "Opus", "Sonnet", "Haiku"]);
  assert.deepEqual(names({}, "fable"), ["Fable 5.2", "Fable 5.1", "Fable 5"]);
  assert.deepEqual(names({}, "opus", 0), ["Opus 5.6", "Opus 5.5", "Opus 5", "Opus 4.8", "Opus 4.7", "Opus 4.6", "Opus 4.5"]);
  assert.equal(version({}, "Fable 5").value, "claude-fable-5");
  assert.equal(version({}, "Opus 5.5").value, "claude-opus-5-5");
  const all = familiesOf({}).flatMap((f) => f.versions).map((v) => v.value);
  assert.equal(new Set(all).size, all.length);
});
test("a version that has gone is not offered", () => {
  assert.ok(names({}, "opus", Date.UTC(2027, 0, 21)).includes("Opus 4.5"));
  assert.ok(!names({}, "opus", Date.UTC(2027, 0, 23)).includes("Opus 4.5"));
});
test("each version knows its efforts and whether Auto works", () => {
  assert.deepEqual(version({}, "Opus 4.7").efforts, ["low", "medium", "high", "xhigh", "max"]);
  assert.deepEqual(version({}, "Sonnet 4.6").efforts, ["low", "medium", "high", "max"]);
  assert.deepEqual([version({}, "Haiku 4.5").efforts, version({}, "Haiku 4.5").auto], [[], false]);
  const a = { models: readModels(real) };
  assert.deepEqual([version(a, "Haiku 5.5").efforts, version(a, "Haiku 5.5").auto], [[], false], "what Claude Code says goes first");
});
test("new versions and families show up by themselves", () => {
  const a = { models: readModels([{ value: "opus", resolvedModel: "claude-opus-6-1", displayName: "Opus", description: "Opus 6.1 · For complex work", supportedEffortLevels: ["low"] },
    { value: "sonnet", resolvedModel: "claude-sonnet-7-20270301", displayName: "Sonnet", description: "Sonnet 7 · New" }, { value: "saga", resolvedModel: "claude-saga-1", displayName: "Saga", description: "Saga 1 · For long stories" }]) };
  assert.deepEqual(names(a, "opus").slice(0, 2), ["Opus 6.1", "Opus 5.6"]);
  assert.equal(names(a, "sonnet")[0], "Sonnet 7");
  assert.deepEqual([familiesOf(a).at(-1).name, familiesOf(a).at(-1).hint, names(a, "saga")], ["Saga", "For long stories", ["Saga 1"]]);
  assert.deepEqual(modelOf({ model: "opus" }, a).value, "claude-opus-6-1");
});
test("the model of a chat, also with names from older versions of the app", () => {
  const a = { models: readModels(real) };
  assert.equal(modelOf({ model: "" }, a).name, "Default model");
  assert.equal(modelOf({ model: "" }, a).hint, "Opus 5.6");
  assert.equal(modelOf({ model: "claude-opus-5-5" }, a).name, "Opus 5.5");
  assert.equal(modelOf({ model: "opus" }, a).name, "Opus 5.6");
  assert.equal(modelOf({ model: "sonnet" }, {}).name, "Sonnet 5.6");
  assert.equal(modelOf({ model: "claude-opus-4-1" }, a).name, "Opus 4.1");
  assert.equal(modelOf({ model: "gone" }, a).name, "gone");
  assert.equal(modelOf({ model: "opus" }, { models: [["opus", "Opus"]] }).name, "Opus 5.6");
});
test("every mode of Claude Code is there", () => assert.deepEqual(MODES.map((m) => m.value).sort(), ["acceptEdits", "auto", "bypassPermissions", "default", "dontAsk", "plan"]));

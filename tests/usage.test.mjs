// node --test tests/usage.test.mjs
import test from "node:test"; import assert from "node:assert/strict";
import { read, told, current, over, resets, summary } from "../ui/usage.js";
const NOW = Date.parse("2026-12-31T10:00:00Z"), at = (min) => new Date(NOW + min * 60000).toISOString();
const w = (utilization, min) => ({ utilization, resets_at: min ? at(min) : null }), full = (x) => ({ rate_limits_available: true, rate_limits: { five_hour: w(42, 130), seven_day: w(81, 3600), ...x } });
const rows = (d) => d.rows.map((r) => [r.key, r.used]);

test("reads Claude Code's answer", () => {
  const d = read(full({ seven_day_opus: null, seven_day_sonnet: null }), NOW);
  assert.deepEqual([d.state, rows(d), d.rows[0].resets], ["ok", [["five_hour", 42], ["seven_day", 81]], NOW + 130 * 60000]);
  assert.deepEqual(rows(read(full({ model_scoped: [{ display_name: "Opus", ...w(5, 60) }, { display_name: "Fable", ...w(12, 60) }], seven_day_opus: w(5, 60), seven_day_sonnet: w(7, 60) }))).slice(2), [["model_Opus", 5], ["model_Fable", 12], ["seven_day_sonnet", 7]]);
  assert.deepEqual(rows(read(full({ extra_usage: { is_enabled: true, utilization: 30 } }))).at(-1), ["extra", 30]);
  assert.equal(rows(read(full({ extra_usage: { is_enabled: false, utilization: 30 } }))).length, 2);
});
test("odd or missing answers do no harm", () => {
  assert.deepEqual([null, {}, { error: "x" }, { old: true }, { rate_limits_available: true, rate_limits: null }, { rate_limits_available: true, rate_limits: {} }].map((x) => read(x).state), ["silent", "none", "silent", "old", "silent", "none"]);
  assert.deepEqual(rows(read(full({ five_hour: { utilization: null }, seven_day: { utilization: 130, resets_at: "soon" }, model_scoped: [null, {}, "x"] }))), [["seven_day", 100]]);
  assert.deepEqual(rows(read(full({ five_hour: null, seven_day: "x", model_scoped: 7 }))), []);
  assert.deepEqual([current(null), current(undefined), over(null), summary(null)], [[], [], false, "Usage limits"]);
});
test("follows what Claude Code tells while it works", () => {
  const d = read(full(), NOW), say = (x) => told(d, { status: "allowed", rateLimitType: "five_hour", utilization: 0.5, resetsAt: NOW / 1000 + 60, ...x }, NOW);
  assert.deepEqual([rows(say({})), say({}).rows[0].resets], [[["five_hour", 50], ["seven_day", 81]], NOW + 60000]);
  assert.deepEqual(rows(say({ status: "rejected", rateLimitType: "seven_day", utilization: undefined })), [["five_hour", 42], ["seven_day", 100]]);
  assert.equal(say({ rateLimitType: "overage" }), d);
  assert.equal(say({ utilization: undefined }), d);
  assert.equal(told(null, {}), null);
  assert.deepEqual(rows(told(null, { status: "allowed", rateLimitType: "five_hour", utilization: 0.2 })), [["five_hour", 20]]);
  assert.deepEqual(rows(d), [["five_hour", 42], ["seven_day", 81]]);
});
test("a limit that started again is empty", () => {
  const d = read(full(), NOW), later = NOW + 131 * 60000;
  assert.deepEqual([over(d, NOW), over(d, later)], [false, true]);
  assert.deepEqual(current(d, later).map((r) => r.used), [0, 81]);
  assert.equal(summary(d, NOW), "5-hour limit: 42% used, Weekly limit: 81% used");
  assert.equal(summary(d, later), "5-hour limit: 0% used, Weekly limit: 81% used");
  assert.match(summary(read(full({ five_hour: w(0.4, 9) })), NOW), /less than 1% used/);
  assert.match(summary(read(full({ five_hour: w(99.9, 9) }), NOW), NOW), /limit: 99% used/);
});
test("when it resets", () => {
  const say = (min) => resets(NOW + min * 60000, NOW);
  assert.match(say(24), /^Resets in 24 min, at /); assert.match(say(0), /^Resets in 1 min, at /); assert.match(say(130), /^Resets in 2 h 10 min, at /); assert.match(say(180), /^Resets in 3 h, at /);
  assert.match(say(3 * 1440), /^Resets (?!in )\S+ at /); assert.match(say(9 * 1440), /\d/);
  assert.equal(resets(null, NOW), "Starts with your next message");
});

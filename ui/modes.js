// What Claude may do by itself, which model answers, and how long it thinks. All of it is Claude Code's own.
import * as menu from "./menu.js";

export const BYPASS = "bypassPermissions";
export const MODES = [
  { value: "default", label: "Ask first", icon: "bubble", hint: "Asks before it changes a file or runs a command" },
  { value: "acceptEdits", label: "Accept edits", icon: "edit", hint: "Changes files by itself, asks before most commands" },
  { value: "plan", label: "Plan", icon: "note", hint: "Looks around and writes a plan, changes nothing yet" },
  { value: "auto", label: "Auto", icon: "bolt", hint: "Works by itself. A safety check stops risky steps" },
  { value: "dontAsk", label: "Don't ask", icon: "skip", hint: "Never asks. Skips whatever is not allowed already" },
  { value: BYPASS, label: "Bypass", icon: "shield", hint: "Does everything, without any check", bad: true },
];
export const modeName = (value) => MODES.find((m) => m.value === value)?.label || value;

const LEVELS = [["low", "Low", "Quick answers"], ["medium", "Medium", "A bit of thought"], ["high", "High", "Thinks things through"], ["xhigh", "Extra", "For hard problems"], ["max", "Max", "As long as it takes"]];
const nice = (level) => LEVELS.find(([v]) => v === level)?.[1] || level[0].toUpperCase() + level.slice(1);

const EVERY = LEVELS.map(([v]) => v), NO_EXTRA = EVERY.filter((v) => v !== "xhigh");

// Every version that can still be chosen, newest first. What an account may use depends on its plan; Claude says so if
// it may not. Versions that are not in here yet are added as soon as Claude Code reports them.
const FAMILIES = [
  ["fable", "For your toughest challenges", ["5-2", "5-1", "5"]],
  ["opus", "For complex work and everyday tasks", ["5-6", "5-5", "5", "4-8", "4-7", "4-6", "4-5"]],
  ["sonnet", "Most efficient for simpler tasks", ["5-6", "5-5", "5", "4-6"]],
  ["haiku", "Fastest for quick answers", ["5-5", "4-5"]],
];
const LESS = { "opus-4-6": { efforts: NO_EXTRA }, "sonnet-4-6": { efforts: NO_EXTRA }, "haiku-4-5": { efforts: [], auto: false },
  "opus-4-5": { efforts: ["low", "medium", "high"], auto: false, until: Date.UTC(2027, 0, 22), hint: "Goes away on 22 January 2027" } };

/** "claude-opus-5-6" and "Opus 5.6" both mean { family: "opus", version: "5-6" }. */
function parse(text) {
  const m = String(text || "").toLowerCase().match(/^(?:claude-)?([a-z]+)[- ](\d+)(?:[-.](\d{1,2}))?(?:-\d{8})?(?:\[1m\])?$/);
  return m && { family: m[1], version: m[3] ? `${m[2]}-${m[3]}` : m[2] };
}
const big = (x) => x[0].toUpperCase() + x.slice(1);
const make = (family, version, more) => ({ value: `claude-${family}-${version}`, name: `${big(family)} ${version.replace("-", ".")}`, hint: "", efforts: EVERY, auto: true, ...LESS[`${family}-${version}`], ...more });

/** What Claude Code reports about its models, cut down to what is shown. */
export const readModels = (list) => (Array.isArray(list) ? list : []).filter((m) => m.value && m.displayName).map((m) => {
  // "Opus 5.6 · For complex work · $4/$20 per Mtok": the price is for API accounts, not for a plan.
  const [first = "", ...rest] = String(m.description || "").split(" · ").filter((x) => !/\$/.test(x));
  const main = m.value === "default";
  return { value: m.value, id: m.resolvedModel || "", name: main ? "Default model" : first.startsWith(m.displayName) ? first : m.displayName, hint: main ? first.match(/currently ([^)]+)/)?.[1] || "" : rest.join(" · "),
    efforts: m.supportsEffort === false ? [] : m.supportedEffortLevels || [], auto: m.supportsAutoMode !== false };
});
const told = (a) => (a.models?.[0]?.name ? a.models : []);
const exact = (m) => parse(m.id) || parse(m.name) || parse(m.hint);

/** The models of an account by family, each with its versions. */
export function familiesOf(a, now = Date.now()) {
  const out = FAMILIES.map(([key, hint, versions]) => ({ key, name: big(key), hint, versions: versions.map((v) => make(key, v)).filter((m) => !(m.until < now)) }));
  for (const m of told(a)) {
    const x = exact(m);
    if (!x) continue;
    let family = out.find((f) => f.key === x.family);
    if (!family) out.push(family = { key: x.family, name: big(x.family), hint: m.value === "default" ? "" : m.hint, versions: [] });
    const value = `claude-${x.family}-${x.version}`, known = family.versions.find((v) => v.value === value);
    if (known) Object.assign(known, { efforts: m.efforts, auto: m.auto });
    else family.versions.unshift(make(x.family, x.version, { efforts: m.efforts, auto: m.auto }));
  }
  return out;
}
/** The model of a chat. Names without a version, like "opus", mean what Claude Code takes them for. */
export function modelOf(p, a) {
  const main = !p.model || p.model === "default", m = told(a).find((x) => x.value === (p.model || "default"));
  if (main) return { value: "default", name: "Default model", hint: m?.hint || "", efforts: m?.efforts || EVERY, auto: m?.auto ?? true };
  const x = parse(p.model) || (m && exact(m)), all = familiesOf(a);
  const found = x ? all.flatMap((f) => f.versions).find((v) => v.value === `claude-${x.family}-${x.version}`) || make(x.family, x.version) : all.find((f) => f.key === p.model)?.versions[0];
  return found || { value: p.model, name: p.model, hint: "", efforts: EVERY, auto: true };
}

/** `away` is true on the phone, where nobody can switch off all checks. */
export function modeButton(p, a, pick, away = false) {
  const can = modelOf(p, a).auto;
  const el = menu.drop("What Claude may do", modeName(p.mode), (at) => menu.open(at, [{ value: p.mode, pick,
    items: MODES.map((m) => (m.value === "auto" && !can ? { ...m, off: true, hint: "Not available with this model" } : away && m.value === BYPASS ? { ...m, off: true, hint: "Only at your computer" } : m)) }], "What Claude may do"), `mode ${p.mode}`);
  return el;
}
export function modelButton(p, a, setModel, setEffort) {
  const m = modelOf(p, a);
  return menu.drop("Model and effort", p.effort ? `${m.name} · ${nice(p.effort)}` : m.name, (at) => menu.open(at, () => {
    const now = modelOf(p, a), main = modelOf({ model: "" }, a);
    return [
      now.efforts.length > 0 && { title: "Effort", row: true, value: p.effort || "", pick: setEffort, note: "More effort and bigger models use up your limit faster.",
        items: [{ value: "", label: "Default", hint: "What Claude suggests for this model" }, ...now.efforts.map((v) => ({ value: v, label: nice(v), hint: LEVELS.find(([x]) => x === v)?.[2] }))] },
      { title: "Model", row: true, value: now.value, pick: setModel, items: [{ value: "default", label: main.hint ? `Default (${main.hint})` : "Default", hint: "What Claude suggests for your plan" }] },
      ...familiesOf(a).map((f) => ({ title: f.name, about: f.hint, row: true, value: now.value, pick: setModel,
        items: f.versions.map((v) => ({ value: v.value, label: v.name, hint: v.hint || [!v.efforts.length && "No effort levels", !v.auto && "No Auto"].filter(Boolean).join(", ") || null })) })),
    ];
  }, "Model and effort"), "model");
}

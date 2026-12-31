// How much of an account's usage limits is used up: the two little rings, and what opens behind them.
// The numbers come from Claude Code itself (its "get_usage" request). It is the same for all chats of an account.
import { h, clock } from "./dom.js";

const share = (n) => (typeof n === "number" && isFinite(n) ? Math.min(100, Math.max(0, n)) : null);
const time = (s) => { const t = Date.parse(s || ""); return isFinite(t) ? t : null; };
const row = (key, name, w) => { const used = share(w?.utilization); return used === null ? null : { key, name, used, resets: time(w.resets_at) }; };

/** Makes sense of Claude Code's answer. `state` is ok, none (no plan limits with this sign-in), silent (no answer right now) or old. */
export function read(answer, now = Date.now()) {
  if (answer?.old) return { state: "old", rows: [], at: now };
  if (!answer || answer.error) return { state: "silent", rows: [], at: now };
  if (!answer.rate_limits_available) return { state: "none", rows: [], at: now };
  const r = answer.rate_limits;
  if (!r) return { state: "silent", rows: [], at: now };
  const models = (Array.isArray(r.model_scoped) ? r.model_scoped : []).filter((m) => typeof m?.display_name === "string");
  const named = (name) => models.some((m) => m.display_name === name);
  const rows = [row("five_hour", "5-hour limit", r.five_hour), row("seven_day", "Weekly limit", r.seven_day),
    ...models.map((m) => row(`model_${m.display_name}`, `${m.display_name}, weekly`, m)),
    !named("Opus") && row("seven_day_opus", "Opus, weekly", r.seven_day_opus), !named("Sonnet") && row("seven_day_sonnet", "Sonnet, weekly", r.seven_day_sonnet),
    r.extra_usage?.is_enabled && row("extra", "Extra usage, monthly", r.extra_usage)].filter(Boolean);
  return { state: rows.length ? "ok" : "none", rows, at: now };
}
/** While it works, Claude Code tells about one of the limits now and then. */
export function told(data, info, now = Date.now()) {
  const name = { five_hour: "5-hour limit", seven_day: "Weekly limit" }[info?.rateLimitType];
  const used = info?.status === "rejected" ? 100 : typeof info?.utilization === "number" ? share(info.utilization * 100) : null;
  if (!name || used === null) return data;
  const next = { key: info.rateLimitType, name, used, resets: info.resetsAt ? info.resetsAt * 1000 : null }, rows = data?.state === "ok" ? data.rows : [];
  const all = rows.some((r) => r.key === next.key) ? rows.map((r) => (r.key === next.key ? next : r)) : next.key === "five_hour" ? [next, ...rows] : [...rows, next];
  return { state: "ok", rows: all, at: data?.state === "ok" ? data.at : now };
}
/** A limit that has started again since the last answer is empty. */
export const current = (data, now = Date.now()) => (data?.rows || []).map((r) => (r.resets && r.resets <= now ? { ...r, used: 0, resets: null, over: true } : r));
export const over = (data, now = Date.now()) => current(data, now).some((r) => r.over);

export function resets(at, now = Date.now()) {
  if (!at) return "Starts with your next message";
  const min = Math.max(1, Math.round((at - now) / 60000));
  if (min < 60) return `Resets in ${min} min, at ${clock(at)}`;
  if (min < 24 * 60) return `Resets in ${Math.floor(min / 60)} h${min % 60 ? ` ${min % 60} min` : ""}, at ${clock(at)}`;
  return `Resets ${new Date(at).toLocaleDateString([], { weekday: "long", ...(min > 6 * 24 * 60 && { day: "numeric", month: "long" }) })} at ${clock(at)}`;
}
const level = (used) => (used >= 90 ? "high" : used >= 75 ? "much" : "");
const percent = (used) => (used > 0 && used < 1 ? "less than 1%" : `${Math.floor(used)}%`);
export function summary(data, now) {
  const rows = current(data, now).slice(0, 2);
  return rows.length ? rows.map((r) => `${r.name}: ${percent(r.used)} used`).join(", ") : "Usage limits";
}

/** Two rings: the outer one for the 5-hour limit, the inner one for the week. */
export function rings(data, color, size = 20, now) {
  const rows = current(data, now), el = document.createElement("span");
  const ring = (key, r) => {
    const x = rows.find((y) => y.key === key), n = x ? (x.used > 0 ? Math.max(3, x.used) : 0) : 0;
    return `<circle class="track${x ? "" : " open"}" cx="10" cy="10" r="${r}"/>${n ? `<circle class="fill ${key} ${level(x.used)}" cx="10" cy="10" r="${r}" pathLength="100" stroke-dasharray="${n.toFixed(1)} 100"/>` : ""}`;
  };
  el.className = "rings";
  el.setAttribute("aria-hidden", "true");
  el.style.setProperty("--c", color);
  el.style.width = el.style.height = `${size}px`;
  el.innerHTML = `<svg viewBox="0 0 20 20"><g transform="rotate(-90 10 10)">${ring("five_hour", 8.3)}${ring("seven_day", 4.3)}</g></svg>`;
  return el;
}

const WHY = {
  old: "The Claude Code on this computer is too old to tell. Close its chats, open a command prompt and run: claude update",
  silent: "Claude did not say how much is used. ClaudeSync asks again in a while.",
  none: "There are no usage limits to show for this sign-in.",
  asking: "Asking Claude…",
  web: "ClaudeSync does not read claude.ai pages, so it cannot show the limits here. Claude shows them in its settings. Or sign this account in for “Claude on this computer”, then the rings fill up.",
};
/** What opens behind the rings. `who` is { label, color, plan, email }. */
export function card(data, who, state, now = Date.now()) {
  const rows = current(data, now), nice = { pro: "Pro", max: "Max", team: "Team", enterprise: "Enterprise" }[who.plan];
  return h("div", { class: "usage", color: who.color },
    h("div", { class: "uhead" }, rings(data, who.color, 38, now), h("div", {}, h("b", {}, who.label), h("small", {}, [nice && `${nice} plan`, who.email].filter(Boolean).join(", ")))),
    rows.length ? rows.map((r) => h("div", { class: "urow" }, h("div", {}, h("b", {}, r.name), h("span", {}, `${percent(r.used)} used`)),
      h("div", { class: "bar", role: "meter", "aria-label": r.name, "aria-valuemin": 0, "aria-valuemax": 100, "aria-valuenow": Math.floor(r.used) }, h("i", { class: `${r.key} ${level(r.used)}`, style: `width:${r.used}%` })),
      r.key !== "extra" && h("small", {}, resets(r.resets, now)))) : h("p", {}, WHY[state] || WHY[data?.state] || WHY.asking),
    rows.length > 0 && h("p", {}, `All chats of ${who.label} share these limits, also on claude.ai. Checked at ${clock(data.at)}.`));
}

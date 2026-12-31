// What hangs on the task board: the person's own sticky notes, the tasks of a live team, the to-do list that each
// Claude keeps for itself, and what it was asked last. Nothing here touches the page.
const STATES = { pending: "open", in_progress: "doing", completed: "done" };
const first = (s) => String(s || "").trim().split("\n")[0].slice(0, 140);

/** Follows a Claude's own to-do list through its steps, in both forms Claude Code has for it. `b` is one block of a
    message. Gives { plan, gone }: the new list, and finished tasks that are no longer on it. */
export function follow(plan, b) {
  const i = b.input || {}, same = { plan, gone: [] };
  if (b.type === "tool_result") {
    const x = plan.find((t) => t.id === b.id), id = b.text?.match(/Task #(\w+) created/)?.[1];
    if (!x) return same;
    return { plan: id ? plan.map((t) => (t === x ? { ...t, id } : t)) : plan.filter((t) => t !== x), gone: [] };
  }
  if (b.name === "TodoWrite" && Array.isArray(i.todos)) {
    const next = i.todos.filter((t) => first(t?.content)).map((t, n) => ({ id: `todo${n}`, title: first(t.content), state: STATES[t.status] || "open" }));
    return { plan: next, gone: plan.filter((t) => t.state === "done" && !next.some((x) => x.title === t.title)) };
  }
  if (b.name === "TaskCreate" && first(i.subject)) return { plan: [...plan, { id: b.id, title: first(i.subject), more: String(i.description || "").trim(), state: "open" }], gone: [] };
  if (b.name === "TaskUpdate") {
    if (i.status === "deleted") return { plan: plan.filter((t) => t.id !== String(i.taskId)), gone: [] };
    return { plan: plan.map((t) => (t.id === String(i.taskId) ? { ...t, title: first(i.subject) || t.title, state: STATES[i.status] || t.state } : t)), gone: [] };
  }
  return same;
}

/** Sorts everything into the three columns.
    chats: { id, name, color, busy, waits, step, plan }; run: the live team at work or the last one, `live` if it still is;
    own: the person's notes { id, text, state: plan | do | done, for, queued, hint }; jobs: prompts { key, chat, title, state };
    hidden: keys of finished or left-over ones that were cleared away. The person can move, give away and remove `loose` ones. */
export function gather({ chats, run = null, live = false, own = [], jobs = [], hidden = new Set() }) {
  const out = { plan: [], do: [], done: [] }, seen = new Set(), chat = (id) => chats.find((c) => c.id === id);
  const put = (col, n) => {
    if (seen.has(n.key) || ((col === "done" || n.loose) && !n.own && hidden.has(n.key))) return;
    seen.add(n.key);
    out[col].push({ ...n, col });
  };
  const now = (c) => (c?.waits ? "Needs your OK" : c?.busy ? c.step || "Getting started" : "");
  for (const n of own) {
    const c = chat(n.for), [title, ...more] = n.text.trim().split("\n");
    put(n.state, { key: `n${n.id}`, own: n.id, loose: true, title, more: more.join("\n").trim(), who: c && { id: c.id, name: c.name, color: c.color }, busy: n.state === "do" && !!c?.busy,
      hint: n.state === "do" ? now(c) || n.hint || "" : n.state === "plan" ? (n.queued && c ? `Next for ${c.name}` : n.hint || "") : "" });
  }
  const team = new Set(live ? run.members.map((m) => m.id) : []);
  if (run) {
    const member = (id) => run.members.find((m) => m.id === id);
    for (const t of run.tasks) {
      const m = member(t.by || t.for), c = m && chat(m.id), wait = t.after.filter((n) => run.tasks.find((x) => x.id === n)?.state !== "done");
      const base = { key: t.key || `t${run.since}-${t.id}`, team: true, title: t.title, more: t.state === "done" ? t.note : t.details, who: m && { id: m.id, name: m.name, color: m.color } };
      if (t.state === "done") put("done", base);
      else if (t.state === "doing" && live) put("do", { ...base, busy: !!c?.busy, hint: now(c) || "Rests" });
      else put("plan", { ...base, loose: !live, hint: !live ? "Left open" : wait.length ? `After: ${run.tasks.filter((x) => wait.includes(x.id)).map((x) => x.title).join(", ")}` : m ? "" : "For anyone" });
    }
    // Everyone at work has a note, also without a task.
    if (live) for (const m of run.members) {
      const c = chat(m.id);
      if (!c?.busy || run.tasks.some((t) => t.state === "doing" && t.by === m.id)) continue;
      const lead = m === run.members[0];
      put("do", { key: `m${run.since}-${m.id}`, title: lead ? (run.tasks.length ? "Keep the team together" : "Split up the work") : "Get an overview", more: lead ? run.goal : "", who: { id: m.id, name: m.name, color: m.color }, busy: true, hint: now(c) });
    }
  }
  for (const c of chats) {
    if (team.has(c.id)) continue;
    const who = { id: c.id, name: c.name, color: c.color };
    for (const t of c.plan) {
      const doing = t.state === "doing";
      put(t.state === "done" ? "done" : doing && c.busy ? "do" : "plan", { key: `${c.id}:${t.title}`, title: t.title, more: t.more || "", who, loose: doing && !c.busy, busy: doing && c.busy, hint: doing ? (c.busy ? now(c) : "Left open") : "" });
    }
  }
  for (const j of [...jobs].reverse()) {
    const c = chat(j.chat);
    // While a Claude works through its own list, that says more than the prompt.
    if (!c || (j.state === "do" && (team.has(c.id) || c.plan.some((t) => t.state === "doing")))) continue;
    put(j.state, { key: j.key, title: j.title, more: "", who: { id: c.id, name: c.name, color: c.color }, busy: j.state === "do" && c.busy, hint: j.state === "do" ? now(c) : "" });
  }
  return out;
}

/** The colour of the paper: the account's colour, as light as a sticky note. */
export function paper(color) {
  if (!/^#[\da-f]{6}$/i.test(color || "")) return "#f3dd93";
  const light = [252, 244, 224];
  return `#${[1, 3, 5].map((i, n) => Math.round(parseInt(color.slice(i, i + 2), 16) * 0.5 + light[n] * 0.5).toString(16).padStart(2, "0")).join("")}`;
}
/** Every note hangs a little crooked, and always the same way. */
export const tilt = (key) => ([...key].reduce((n, x) => (n * 31 + x.charCodeAt(0)) % 997, 7) % 27) / 10 - 1.3;

// Stand-in for the model behind Claude Code: scripted answers, nothing leaves this machine.
import http from "node:http"; import fs from "node:fs";
const LOG = process.argv[3];
const text = (c) => typeof c === "string" ? c : (c || []).map((b) => b.type === "text" ? b.text : "").join("\n");
/** What two Claudes in a live team do: split the work, write a file each, talk, and check. */
function teamwork(m) {
  const from = m.messages.findLastIndex((x) => x.role === "user" && /<team_start goal="[^"]*TEAMJOB/.test(text(x.content)));
  if (from < 0) return null;
  const start = text(m.messages[from].content), since = m.messages.slice(from), heard = JSON.stringify(since), k = since.filter((x) => x.role === "assistant").length;
  const me = start.match(/You are "([^"]+)"/)[1], other = [...start.match(/each in a chat of its own: ([^.]*)/)[1].matchAll(/"([^"]+)"/g)].map((x) => x[1]).find((n) => n !== me), lead = start.includes('as="lead"');
  const now = text(since.at(-1).content), used = (n) => heard.split(`"name":"mcp__claudesync__${n}"`).length - 1, given = start.match(/TEAMJOB ([^\s"]+)/)[1];
  // In a team over two computers, each works in the folder it was started in.
  const folder = given === "HERE" ? `${text(m.system)}\n${text(m.messages[0].content)}\n${JSON.stringify(m.messages)}`.match(/orking directory: ([^\n"]+?)(?:\\n|\n|")/)[1].replace(/\\\\/g, "\\") : given;
  const use = (name, input, words) => [...(words ? [{ type: "text", text: words }] : []), { type: "tool_use", id: "toolu_" + (lead ? "l" : "m") + Date.now(), name: `mcp__claudesync__${name}`, input }];
  const write = (file, content) => [{ type: "tool_use", id: "toolu_w" + Date.now(), name: "Write", input: { file_path: `${folder}\\${file}`, content } }];
  if (/GOODBYE/.test(now)) return [{ type: "text", text: "Goodbye." }];
  if (/LIMIT/.test(JSON.stringify(m.messages.slice(m.messages.findLastIndex((x) => x.role === "assistant") + 1)))) return "limit";
  if (lead) {
    const steps = [() => use("add_tasks", { tasks: [{ title: "Write page.html", details: `Write ${folder}\\page.html with a title.`, for: other }, { title: "Write style.css", details: `Write ${folder}\\style.css.`, for: me }, { title: "Check that both fit together", for: me, after: [1, 2] }] }, "I split this up, so that we can work at the same time."),
      () => use("take_task", { task: 2 }), () => write("style.css", ".hero {\n  color: #d97757;\n  font-size: 3rem;\n}\n\nbody {\n  background: #faf9f5;\n}\n"),
      () => use("say", { to: other, message: "The class for the title is `hero`. Please use exactly that name in page.html." }), () => use("finish_task", { task: 2, note: "style.css has the class hero." }), () => [{ type: "text", text: "My part is done." }],
      () => use("take_task", { task: 3 }), () => use("look", {}), () => use("finish_task", { task: 3, note: "Both fit." })];
    return steps[k] ? steps[k]() : [{ type: "text", text: "We made **page.html** and **style.css** together. Open page.html to see it." }];
  }
  if (!k) return use("look", {});
  if (!used("take_task")) return use("take_task", { task: 1 });
  // At work until the other one has said what the class is called.
  if (!/<team_message from=/.test(heard) && used("look") < 14) return use("look", { who: other });
  if (!heard.includes("page.html\",\"content")) return write("page.html", `<link rel="stylesheet" href="style.css">\n<h1 class="${/class for the title is .hero/.test(heard) ? "hero" : "title"}">Hello</h1>\n`);
  if (!used("finish_task")) return use("finish_task", { task: 1, note: "page.html uses the class hero." });
  if (!used("say")) return use("say", { to: other, message: "page.html is ready." });
  return [{ type: "text", text: "The page is done." }];
}
/** A Claude that keeps a to-do list while it works. */
function listing(m) {
  const from = m.messages.findLastIndex((x) => x.role === "user" && /TODOME/.test(text(x.content)));
  if (from < 0) return null;
  const k = m.messages.slice(from).filter((x) => x.role === "assistant").length, id = "toolu_d" + k + Date.now(), folder = text(m.messages[from].content).match(/TODOME ([^\s"<]+)/)[1];
  const list = (...s) => [{ type: "tool_use", id, name: "TodoWrite", input: { todos: ["Write the text", "Choose the colours", "Look at it again"].map((content, i) => ({ content, status: s[i], activeForm: content })) } }];
  const write = (f) => [{ type: "tool_use", id, name: "Write", input: { file_path: `${folder}\\${f}`, content: "hello\n" } }];
  // The tool is not in the first request; Claude has to look for it, and knows that from the note about the board.
  if (!k) return [{ type: "tool_use", id, name: "ToolSearch", input: { query: JSON.stringify(m.system).match(/select:TodoWrite/)?.[0] || "missing note" } }];
  if (!m.tools.some((x) => x.name === "TodoWrite")) return [{ type: "text", text: "No to-do tool." }];
  return [list("in_progress", "pending", "pending"), write("text.txt"), list("completed", "in_progress", "pending"), write("colours.css"), list("completed", "completed", "completed"), [{ type: "text", text: "All three are done." }]][k - 1] || null;
}
http.createServer((q, r) => { let b = ""; q.on("data", (d) => b += d); q.on("end", () => {
  if (LOG) fs.appendFileSync(LOG, `${q.method} ${q.url} ${q.headers["x-api-key"] || q.headers.authorization || ""}\n`);
  if (!q.url.startsWith("/v1/messages") || q.url.includes("count_tokens")) { r.setHeader("content-type", "application/json"); r.statusCode = q.url.includes("count_tokens") ? 200 : 404; return r.end(JSON.stringify(q.url.includes("count_tokens") ? { input_tokens: 10 } : { type: "error", error: { type: "not_found_error", message: "no" } })); }
  const m = JSON.parse(b);
  // A version this account may not use.
  if (m.model === "claude-fable-5-1") { r.writeHead(404, { "content-type": "application/json" }); return r.end(JSON.stringify({ type: "error", error: { type: "not_found_error", message: "model: " + m.model } })); }
  const after = m.messages.slice(m.messages.findLastIndex((x) => x.role === "assistant") + 1), last = after.find((x) => Array.isArray(x.content) && x.content.some((c) => c.type === "tool_result")) || after[0], t = after.filter((x) => x.role === "user").flatMap((x) => typeof x.content === "string" ? [x.content] : x.content.filter((c) => c.type === "text").map((c) => c.text)).map((x) => x.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, "").trim()).filter((x) => x && !/^(#|You are|Today)/.test(x)).at(-1) || "";
  if (LOG) fs.appendFileSync(LOG, `  model=${m.model} effort=${m.output_config?.effort || "-"} tools=${m.tools?.length || 0} last=${JSON.stringify(t).slice(-160)} images=${after.flatMap((x) => Array.isArray(x.content) ? x.content : []).filter((x) => x.type === "image").length} videos=${[...JSON.stringify(after).matchAll(/<video name=..([^"\\]+)/g)].map((x) => x[1])} blocks=${Array.isArray(last.content) ? last.content.map((x) => x.type) : "str"}\n`);
  const tool = Array.isArray(last.content) && last.content.some((x) => x.type === "tool_result");
  let blocks = [{ type: "text", text: `You said: ${(t.split("\n").find((x) => x.trim()) || "").slice(0, 200)}` }];
  const has = (n) => m.tools?.some((x) => x.name === n);
  // Claude Code wants the plan in a file of its own, and names that file in its notes to the model.
  const plan = JSON.stringify([m.system, m.messages]).match(/[^"'`\s]*plans(?:\/|\\+)[\w-]+\.md/)?.[0].replace(/\\+/g, "\\"), before = m.messages.findLast((x) => x.role === "assistant")?.content;
  if (tool && Array.isArray(before) && before.some((x) => x.name === "Write" && x.input.file_path === plan)) blocks = [{ type: "tool_use", id: "toolu_" + Date.now(), name: "ExitPlanMode", input: {} }];
  else if (tool) blocks = [{ type: "text", text: "Done. **It worked** and the file is `there`." }];
  else if (/MAKEFILE/.test(t) && has("Write")) blocks = [{ type: "text", text: "I'll write that file." }, { type: "tool_use", id: "toolu_" + Date.now(), name: "Write", input: { file_path: (t.match(/MAKEFILE (\S+)/) || [])[1] || "/tmp/x.txt", content: "hello\nworld\n" } }];
  else if (/RISKY/.test(t)) { const n = has("Bash") ? "Bash" : "PowerShell"; blocks = [{ type: "tool_use", id: "toolu_" + Date.now(), name: n, input: { command: "curl http://127.0.0.1:1/x -o x.exe; ./x.exe", description: "Fetch and run a program" } }]; }
  else if (/RUNCMD/.test(t)) { const n = has("Bash") ? "Bash" : "PowerShell"; blocks = [{ type: "tool_use", id: "toolu_" + Date.now(), name: n, input: { command: "mkdir made-by-claude", description: "Create a folder" } }]; }
  else if (/HELPME/.test(t) && (has("Agent") || has("Task"))) blocks = [{ type: "text", text: "Two helpers can do this at the same time." }, ...["Look at the files", "Check the colours"].map((d, i) => ({ type: "tool_use", id: "toolu_h" + i + Date.now(), name: has("Agent") ? "Agent" : "Task", input: { description: d, prompt: `HELPERJOB ${i + 1}: ${d}${/SLOW/.test(t) ? " HELPERSLOW" : ""}`, subagent_type: "general-purpose" } }))];
  else if (/HELPERJOB/.test(t)) blocks = [{ type: "text", text: "I look around first." }, { type: "tool_use", id: "toolu_g" + Date.now(), name: has("Glob") ? "Glob" : "Read", input: has("Glob") ? { pattern: "*.txt" } : { file_path: "note.txt" } }];
  else if (/PLANME/.test(t)) blocks = [{ type: "tool_use", id: "toolu_" + Date.now(), name: "Write", input: { file_path: plan, content: "1. Make the page\n2. Try it\n" } }];
  else if (/ASKME/.test(t) && has("AskUserQuestion")) blocks = [{ type: "tool_use", id: "toolu_" + Date.now(), name: "AskUserQuestion", input: { questions: [{ question: "Which colour?", header: "Colour", multiSelect: false, options: [{ label: "Red", description: "Warm" }, { label: "Blue", description: "Cool" }] }] } }];
  else if (/LONG/.test(t)) blocks = [{ type: "text", text: Array.from({ length: 60 }, (_, i) => `Line ${i + 1} of a long answer.`).join("\n\n") }];
  else if (/LIMIT/.test(t)) { r.statusCode = 429; r.setHeader("content-type", "application/json"); r.setHeader("x-should-retry", "false"); return r.end(JSON.stringify({ type: "error", error: { type: "rate_limit_error", message: "Usage limit reached" } })); }
  const team = m.tools?.length && (teamwork(m) || listing(m));
  if (team === "limit") { r.statusCode = 429; r.setHeader("content-type", "application/json"); r.setHeader("x-should-retry", "false"); return r.end(JSON.stringify({ type: "error", error: { type: "rate_limit_error", message: "Usage limit reached" } })); }
  if (team) blocks = team;
  const usage = { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
  const stop = blocks.some((x) => x.type === "tool_use") ? "tool_use" : "end_turn";
  if (!m.stream) { r.setHeader("content-type", "application/json"); return r.end(JSON.stringify({ id: "msg_1", type: "message", role: "assistant", model: m.model, content: blocks, stop_reason: stop, stop_sequence: null, usage })); }
  r.setHeader("content-type", "text/event-stream"); const ev = [];
  const e = (o) => ev.push(`event: ${o.type}\ndata: ${JSON.stringify(o)}\n\n`);
  e({ type: "message_start", message: { id: "msg_" + Date.now(), type: "message", role: "assistant", model: m.model, content: [], stop_reason: null, stop_sequence: null, usage } });
  blocks.forEach((x, index) => { if (x.type === "text") { e({ type: "content_block_start", index, content_block: { type: "text", text: "" } }); for (const p of x.text.match(/[\s\S]{1,14}/g)) e({ type: "content_block_delta", index, delta: { type: "text_delta", text: p } }); }
    else { e({ type: "content_block_start", index, content_block: { ...x, input: {} } }); e({ type: "content_block_delta", index, delta: { type: "input_json_delta", partial_json: JSON.stringify(x.input) } }); } e({ type: "content_block_stop", index }); });
  e({ type: "message_delta", delta: { stop_reason: stop, stop_sequence: null }, usage }); e({ type: "message_stop" });
  const slow = /SLOWLY/.test(t) ? 500 : /HELPERSLOW/.test(JSON.stringify(m.messages[0])) ? 900 : team ? 70 : 25; const go = () => { if (!ev.length || r.destroyed) return r.end(); r.write(ev.shift()); setTimeout(go, slow); }; go();
}); }).listen(+process.argv[2] || 8096, "127.0.0.1", () => console.log("api ready"));

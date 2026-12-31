// Browser side of the stand-in for claude.ai: a real ProseMirror message box and a streamed answer.
import { EditorState } from "prosemirror-state";
import { EditorView } from "prosemirror-view";
import { schema } from "prosemirror-schema-basic";
import { keymap } from "prosemirror-keymap";
import { baseKeymap } from "prosemirror-commands";
const text = (doc) => { const l = []; doc.forEach((n) => l.push(n.textContent)); return l.join("\n"); };
window.sent = [];
async function submit(state) {
  const prompt = text(state.doc);
  if (!prompt.trim()) return true;
  window.sent.push(prompt);
  view.updateState(EditorState.create({ schema, plugins }));
  document.querySelector("#log").insertAdjacentHTML("beforeend", "<div class=me></div>");
  document.querySelector("#log").lastChild.textContent = prompt;
  if (location.pathname === "/new") { history.pushState({}, "", "/chat/" + Math.random().toString(36).slice(2)); document.title = prompt.slice(0, 24) + " - Claude"; }
  const res = await fetch("/api/organizations/o/chat_conversations/c/completion", { method: "POST", body: JSON.stringify({ prompt }) });
  const out = document.createElement("div"); document.querySelector("#log").append(out);
  if (res.status === 429) { out.textContent = "Limit reached"; return; }
  const r = res.body.getReader(), d = new TextDecoder();
  for (;;) { const { done, value } = await r.read(); if (done) break; out.textContent += d.decode(value); }
}
const plugins = [keymap({ Enter: (s) => { submit(s); return true; } }), keymap(baseKeymap)];
const view = new EditorView(document.querySelector("#box"), { state: EditorState.create({ schema, plugins }) });
view.dom.setAttribute("data-testid", "chat-input");
window.boxText = () => text(view.state.doc);

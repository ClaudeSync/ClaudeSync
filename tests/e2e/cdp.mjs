// Minimal remote control for a running WebView2 (its debugging port).
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
export { wait };
export class Browser {
  constructor(port) { this.base = `http://127.0.0.1:${port}`; this.tabs = new Map(); }
  async targets() { return (await (await fetch(`${this.base}/json/list`)).json()).filter((t) => t.type === "page"); }
  async tab(id) {
    if (!this.tabs.has(id)) {
      const t = (await this.targets()).find((t) => t.id === id);
      const ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
      let n = 0; const open = new Map();
      ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id) { open.get(d.id)?.(d); open.delete(d.id); } };
      this.tabs.set(id, (method, params = {}) => new Promise((r) => { const i = ++n; open.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); }));
    }
    return this.tabs.get(id);
  }
  async eval(id, code) {
    const r = await (await this.tab(id))("Runtime.evaluate", { expression: code, awaitPromise: true, returnByValue: true });
    if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description || "eval failed");
    return r.result?.result?.value;
  }
  async ui() { return (this._ui ??= await until("interface", async () => (await this.targets()).find((t) => t.url.includes("app.localhost"))?.id)); }
  async app(code) { return this.eval(await this.ui(), code); }
}
export async function until(what, f, ms = 25000) {
  const end = Date.now() + ms; let last;
  while (Date.now() < end) { try { const v = await f(); if (v) return v; } catch (e) { last = e; } await wait(150); }
  throw new Error(`timed out waiting for: ${what}${last ? ` (${last.message})` : ""}`);
}

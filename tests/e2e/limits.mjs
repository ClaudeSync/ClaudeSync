// Stand-in for Anthropic's server behind a proxy: tells made-up usage limits, passes everything about the model on to api.mjs.
// Usage: node limits.mjs <certificate for api.anthropic.com> <key>. Change the numbers with http://127.0.0.1:8097/?five=55&week=82, read there how often it was asked.
import http from "node:http"; import https from "node:https"; import net from "node:net"; import fs from "node:fs";
const now = { five: 42, week: 81, asked: 0 }, later = (h) => new Date(Date.now() + h * 3600e3).toISOString();
https.createServer({ cert: fs.readFileSync(process.argv[2]), key: fs.readFileSync(process.argv[3]) }, (q, r) => {
  if (q.url.startsWith("/v1/messages")) return q.pipe(http.request({ port: 8096, host: "127.0.0.1", path: q.url, method: q.method, headers: q.headers }, (x) => { r.writeHead(x.statusCode, x.headers); x.pipe(r); }));
  q.resume(); r.setHeader("content-type", "application/json");
  if (!q.url.startsWith("/api/oauth/usage")) { r.statusCode = 404; return r.end("{}"); }
  now.asked++;
  r.end(JSON.stringify({ five_hour: { utilization: now.five, resets_at: later(2.2) }, seven_day: { utilization: now.week, resets_at: later(60) }, seven_day_opus: null, seven_day_sonnet: null }));
}).listen(8453, "127.0.0.1");
http.createServer().on("connect", (q, s) => { const c = net.connect(8453, "127.0.0.1", () => { s.write("HTTP/1.1 200 OK\r\n\r\n"); s.pipe(c).pipe(s); }); c.on("error", () => s.destroy()); s.on("error", () => c.destroy()); }).listen(8098, "127.0.0.1");
http.createServer((q, r) => { for (const [k, v] of new URL(q.url, "http://x").searchParams) now[k] = +v; r.end(JSON.stringify(now)); }).listen(8097, "127.0.0.1", () => console.log("limits ready"));

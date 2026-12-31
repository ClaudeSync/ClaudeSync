// https stand-in for claude.ai. Usage: node mock.mjs <port> <cert.pem> <key.pem>
import https from "node:https"; import fs from "node:fs"; import { build } from "esbuild";
const [port, cert, key] = process.argv.slice(2);
const js = (await build({ entryPoints: [new URL("page.js", import.meta.url).pathname], bundle: true, write: false, format: "iife" })).outputFiles[0].text;
const css = "body{margin:0;font:15px system-ui,sans-serif;background:#262624;color:#eee;display:flex;flex-direction:column;height:100vh}#log{flex:1;padding:16px;overflow:auto}.me{background:#141413;border-radius:10px;padding:8px 12px;margin:8px 0 8px 40px;white-space:pre-wrap}#box{margin:12px;background:#30302e;border-radius:18px;padding:12px;min-height:50px}.ProseMirror{outline:none;white-space:pre-wrap}.ProseMirror p{margin:0}h1{font-weight:400;text-align:center;margin-top:12vh}";
https.createServer({ cert: fs.readFileSync(cert), key: fs.readFileSync(key) }, (req, res) => {
  const user = /session=([^;]+)/.exec(req.headers.cookie || "")?.[1];
  const url = new URL(req.url, "https://claude.ai");
  const html = (b, title = "Claude") => { res.writeHead(200, { "content-type": "text/html; charset=utf-8", "content-security-policy": "default-src 'self'; style-src 'unsafe-inline'; script-src 'self'" }); res.end(`<!doctype html><title>${title}</title><style>${css}</style>${b}`); };
  if (url.pathname === "/page.js") { res.writeHead(200, { "content-type": "text/javascript" }); return res.end(js); }
  if (url.pathname === "/magic-link") { res.writeHead(302, { "set-cookie": `session=${url.searchParams.get("u")}; Path=/; Secure; HttpOnly; Max-Age=99999`, location: "/new" }); return res.end(); }
  if (url.pathname.endsWith("/completion")) {
    let body = ""; req.on("data", (d) => (body += d)); req.on("end", () => {
      if (body.includes("LIMIT")) { res.writeHead(429); return res.end("{}"); }
      res.writeHead(200, { "content-type": "text/event-stream" }); let n = 0;
      const t = setInterval(() => { res.write(`word ${++n} `); if (n === 12) { clearInterval(t); res.end(); } }, 250);
    }); return;
  }
  if (!user && url.pathname !== "/login") { res.writeHead(302, { location: "/login" }); return res.end(); }
  if (url.pathname === "/login") return html("<h1>Sign in to Claude (test page)</h1>");
  html(`<div id=log><h1>Hello, <span id=user>${user.replace(/\W/g, "")}</span></h1><a id=out href="https://example.com/">link</a></div><div id=box></div><script src=/page.js></script>`);
}).listen(port, () => console.log("mock ready"));

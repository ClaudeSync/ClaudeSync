// Every file of the interface has to be built into the program, or the window stays empty.
import test from "node:test"; import assert from "node:assert"; import fs from "node:fs";
const ui = new URL("../ui/", import.meta.url), rust = fs.readFileSync(new URL("../src/app.rs", import.meta.url), "utf8");
const files = fs.readdirSync(ui, { recursive: true }).filter((f) => fs.statSync(new URL(f, ui)).isFile() && !/LICENSE|OFL/i.test(f)).map((f) => f.replaceAll("\\", "/"));
for (const f of files) test(`serves ${f}`, () => { assert.ok(rust.includes(`"/${f}"`), "no address"); assert.ok(rust.includes(`../ui/${f}"`), "not included"); });
// The phone app takes some of the same files, and has to bring each one that it uses.
const phone = new URL("../ios/ui/", import.meta.url), shell = fs.readFileSync(new URL("../ios/src/main.rs", import.meta.url), "utf8"), seen = new Set();
const read = (f) => { for (const d of [phone, ui]) if (fs.existsSync(new URL(f, d))) return fs.readFileSync(new URL(f, d), "utf8"); return null; };
(function follow(f) {
  if (seen.has(f)) return;
  seen.add(f);
  const text = /\.(html|css|js)$/.test(f) ? read(f) : "";
  if (text === null) return test(`phone: ${f}`, () => assert.fail("does not exist"));
  for (const [, to] of text.matchAll(/(?:from\s+|src=|href=|url\()["']?(?:\.\/|\/)([\w./-]+\.(?:js|css|woff2))/g)) follow(to);
})("index.html");
for (const f of seen) test(`phone: serves ${f}`, () => assert.ok(shell.includes(`"/${f}"`) && shell.includes(`ui/${f}"`)));

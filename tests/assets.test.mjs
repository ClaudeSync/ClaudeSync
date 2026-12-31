// Every file of the interface has to be built into the program, or the window stays empty.
import test from "node:test"; import assert from "node:assert"; import fs from "node:fs";
const ui = new URL("../ui/", import.meta.url), rust = fs.readFileSync(new URL("../src/app.rs", import.meta.url), "utf8");
const files = fs.readdirSync(ui, { recursive: true }).filter((f) => fs.statSync(new URL(f, ui)).isFile() && !/LICENSE|OFL/i.test(f));
for (const f of files) test(`serves ${f}`, () => { assert.ok(rust.includes(`"/${f}"`), "no address"); assert.ok(rust.includes(`../ui/${f}"`), "not included"); });

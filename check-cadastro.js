// Gate estático (repo sem package.json): node check-cadastro.js
// Confere sintaxe do form e se data-step do HTML bate com FIELDS.
const fs = require("fs"), assert = require("assert");
new Function(fs.readFileSync("cadastro-form.js", "utf8")); // sintaxe
const js = fs.readFileSync("cadastro-form.js", "utf8"), html = fs.readFileSync("cadastro/index.html", "utf8");
const fields = eval("(" + js.match(/var FIELDS = (\{.*?\});/)[1] + ")");
const steps = [...html.matchAll(/data-step="(\d+)"/g)].map(m => +m[1]);
assert.deepStrictEqual(steps, Object.keys(fields).map(Number), "data-step x FIELDS");
for (const names of Object.values(fields)) for (const n of names) assert(html.includes('id="f-' + n + '"'), "falta f-" + n);
console.log("OK: " + steps.length + " etapas consistentes");

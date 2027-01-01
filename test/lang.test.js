// Alle talen hebben dezelfde teksten met dezelfde invulplekken, en elke gebruikte tekst bestaat.
import assert from "node:assert";
import { readFileSync } from "node:fs";
import { translate } from "../src/i18n.js";

const LANGS = ["nl", "en", "de", "fr", "es", "ro"];
const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const slots = (text) => [...text.matchAll(/\{\{\w+\}\}/g)].map(String).sort().join() + text.split("**").length;
const tables = {};
for (const dir of ["../public/lang-", "../src/lang/"]) {
  const nl = (await import(`${dir}nl.js`)).default;
  tables[dir] = nl;
  for (const lang of LANGS) {
    const table = (await import(`${dir}${lang}.js`)).default;
    assert.deepEqual(Object.keys(table), Object.keys(nl), `${dir}${lang}: zelfde sleutels`);
    for (const key in nl) assert.ok(table[key].trim() && slots(table[key]) === slots(nl[key]), `${lang}: ${key}`);
  }
}

// Vaste sleutels in de code; van tn() en verdicts bestaan er meer vormen.
const client = ["app", "camera", "viewer", "i18n"].map((f) => read(`../public/${f}.js`)).join("\n");
const used = new Set([...client.matchAll(/\b(?:t|rich)\("([\w.]+)"/g)].map((m) => m[1]));
for (const [, key] of client.matchAll(/\btn\("([\w.]+)"/g)) used.add(`${key}.one`).add(`${key}.other`);
assert.deepEqual([...used].sort(), Object.keys(tables["../public/lang-"]).sort(), "schermteksten: niets mist en niets is ongebruikt");

const server = ["index", "account", "members", "guard", "game", "util"].map((f) => read(`../src/${f}.js`)).join("\n");
for (const key of Object.keys(tables["../src/lang/"])) {
  const name = key.replace(/^(error|push)\./, "").replace(/^empty\./, "");
  assert.ok(server.includes(`"${name}"`) || server.includes(`error.${name}`), `ongebruikt: ${key}`);
}
for (const [, key] of server.matchAll(/fail\(\d+, "([\w.]+)"/g)) assert.ok(`error.${key}` in tables["../src/lang/"], key);
for (const [, line] of server.matchAll(/notify\((.*)\)\);/g))
  for (const [, key] of line.matchAll(/(?:\}, |\? |: )"(\w+)"(?=[,) ]| :)/g)) assert.ok(`push.${key}` in tables["../src/lang/"], `${key} in ${line}`);

assert.equal(translate("en", "push.newWord", { word: "{{name}}" }), 'New topic: "{{name}}". Who will get it?', "een woord wordt nooit ingevuld");
assert.equal(translate("constructor", "error.generic"), translate("nl", "error.generic"), "onbekende taal: Nederlands");
const ro = (points) => translate("ro", "push.youWonGame", { points }).match(/cu (.*) Pinkies/)[1];
assert.deepEqual([0, 1, 19, 20, 100, 101, 119, 120].map(ro), ["0", "1", "19", "20 de", "100 de", "101", "119", "120 de"], "Roemeens: de na een getal");
const body = (path) => read(path).match(/const fill = [^]*?\n\}\);/)[0];
assert.equal(body("../public/i18n.js"), body("../src/i18n.js"), "scherm en server vullen hetzelfde in");
console.log("talen: ok");

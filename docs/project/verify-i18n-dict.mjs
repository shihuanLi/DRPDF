// Verify DICT entries: no duplicate keys, all merged entries present.
import fs from "node:fs";

const s = fs.readFileSync("src/i18n.ts", "utf8");
const seen = new Map();
const dups = [];
for (const [i, ln] of s.split("\n").entries()) {
  let m = /^  "((?:[^"\\]|\\.)*)":\s*"/.exec(ln);
  if (!m) m = /^  ([A-Za-z][\w ]*):\s*"/.exec(ln);
  if (m) {
    const k = m[1];
    if (seen.has(k)) dups.push([k, seen.get(k), i + 1]);
    else seen.set(k, i + 1);
  }
}
const merged = JSON.parse(fs.readFileSync("docs/project/i18n-merged.json", "utf8"));
const missing = Object.keys(merged).filter((k) => !seen.has(k));
console.log("DICT keys:", seen.size, "duplicates:", dups.length, JSON.stringify(dups.slice(0, 10)));
console.log("merged entries:", Object.keys(merged).length, "not-in-DICT:", missing.length, JSON.stringify(missing.slice(0, 10)));
if (dups.length || missing.length) process.exit(1);

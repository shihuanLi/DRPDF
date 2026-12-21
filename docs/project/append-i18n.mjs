// Append a JSON dictionary of entries to src/i18n.ts DICT, skipping keys already present.
import fs from "node:fs";

const file = process.argv[2];
const comment = process.argv[3] || "M13: extra entries";
const entries = JSON.parse(fs.readFileSync(file, "utf8"));
const p = "src/i18n.ts";
let s = fs.readFileSync(p, "utf8");
const idx = s.lastIndexOf("\n};");
if (idx < 0) throw new Error("DICT end not found");
const lines = [];
for (const [k, v] of Object.entries(entries)) {
  if (!s.includes(`${JSON.stringify(k)}:`)) lines.push(`  ${JSON.stringify(k)}: ${JSON.stringify(v)},`);
}
s = s.slice(0, idx) + `\n  // ${comment}\n` + lines.join("\n") + s.slice(idx);
fs.writeFileSync(p, s);
console.log("appended", lines.length, "entries (skipped", Object.keys(entries).length - lines.length, "already present)");

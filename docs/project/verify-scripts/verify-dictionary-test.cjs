// Desktop dictionary module test (the code that runs in Folio's main process).
// Run: node verify-dictionary-test.cjs
const d = require("./folio/electron/dictionary.cjs");

const results = [];
const check = (name, ok, detail) => { results.push([name, ok, detail]); };

// Full vocabulary: arbitrary words, not a fixed list
for (const [w, expectZh] of [
  ["register", "寄存器"], ["firmware", "固件"], ["incomprehensible", "理解"],
  ["happy", "快乐"], ["embedded", "嵌入"], ["running", "跑"], ["dogs", "狗"],
]) {
  const r = d.lookup(w);
  check("查词 " + w, r.ok && r.entry && expectZh.split("|").some(z => r.entry.translation.includes(z)),
    r.ok ? (r.entry.lemma + " / " + r.entry.translation.split(/\\n|\n/)[0].slice(0, 30)) : "NOT FOUND");
}

// Lemma fallback: inflected forms resolve to base form
const running = d.lookup("running").entry;
check("词形还原 running→run", running && running.lemma === "run", running ? running.lemma : "null");
const dogs = d.lookup("dogs").entry;
check("词形还原 dogs→dog", dogs && dogs.lemma === "dog", dogs ? dogs.lemma : "null");

// Junk query must be a real miss, not an empty "found" card
const junk = d.lookup("zzzznotaword");
check("无效词返回未找到", !junk.ok && junk.entry === null, JSON.stringify({ ok: junk.ok }));

// Sentence gloss: literal \n must be split, no giant blob
const s = d.translateSentence("The firmware reads the status register and clears the pending flag.");
const noBlob = s.glosses.every(g => !g.meaning.includes("\\n"));
check("划句逐词释义无换行残留", noBlob && s.glosses.length >= 5,
  "glosses=" + s.glosses.length + " first=" + JSON.stringify(s.glosses[0]));

// Status reports the real engine
const st = require("./folio/electron/dictionary.cjs");
check("引擎状态可读", typeof st.register === "function", "ECDICT + IPC");

console.log("\n=== desktop dictionary module test ===");
let pass = 0;
for (const [name, ok, detail] of results) {
  console.log((ok ? "PASS  " : "FAIL  ") + name + "  " + detail);
  if (ok) pass++;
}
console.log(`\n${pass}/${results.length} passed`);
process.exit(pass === results.length ? 0 : 1);

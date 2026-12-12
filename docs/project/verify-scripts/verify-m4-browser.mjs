// Browser-level test for verify-m4.html using playwright-core + system Edge.
// Run: node verify-m4-browser.mjs
import { chromium } from "./folio/node_modules/playwright-core/index.mjs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const EDGE = "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";
const browser = await chromium.launch({ executablePath: EDGE, headless: true, args: ["--no-sandbox", "--disable-gpu"] });
const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const page = await context.newPage();
const errors = [];
page.on("pageerror", e => errors.push(String(e)));
const fileUrl = pathToFileURL(path.join(import.meta.dirname, "verify-m4.html")).href;
await page.goto(fileUrl);
await page.waitForFunction(() => typeof window.__M4__ !== "undefined", { timeout: 15_000 });

const results = [];
const add = (name, ok, detail) => results.push([name, !!ok, detail || ""]);

// 0 - no page errors on load
add("页面加载无 JS 错误", errors.length === 0, errors.join(" | "));

// 1 - in-page self-test (8 cases)
const selfTest = await page.evaluate(() => window.__M4__.runSelfTest());
add("页内 8 项验收全过", selfTest.passed === selfTest.total, `${selfTest.passed}/${selfTest.total}`);

// 2 - CSV export contains BOM, header and Chinese meaning
const csv = await page.evaluate(() => window.__M4__.exportData.vocabularyCsv(window.__M4__.getStore().words));
add("CSV 含 BOM + 全字段表头 + 中文释义",
  csv.charCodeAt(0) === 0xFEFF && csv.includes("fsrsStability") && csv.includes("登记"),
  `BOM=${csv.charCodeAt(0) === 0xFEFF}, 字段=${csv.includes("fsrsStability")}`);

// 3 - Anki TSV has Front<TAB>Back and BOM
const anki = await page.evaluate(() => window.__M4__.exportData.ankiTsv(window.__M4__.getStore().words));
const ankiRows = await page.evaluate((t) => window.__M4__.exportData.parseDelimited(t, "\t"), anki);
add("Anki TSV 为 Front⇥Back 且带 BOM",
  anki.charCodeAt(0) === 0xFEFF && ankiRows.length === 2 && ankiRows[0][0].includes("register"),
  `rows=${ankiRows.length}, front=${ankiRows[0]?.[0]}`);

// 4 - clicking 生成 CSV button actually renders preview + bumps export KPI
const uiExport = await page.evaluate(() => {
  const before = document.getElementById("kExp").textContent;
  document.getElementById("btnCsv").click();
  return { out: document.getElementById("outCsv").textContent.slice(0, 40), after: document.getElementById("kExp").textContent };
});
add("点击生成 CSV 渲染预览并更新计数",
  uiExport.out.includes("word") && Number(uiExport.after) === Number(uiExport.out ? 1 : 0),
  JSON.stringify(uiExport));

// 5 - import sample: 2 new + 1 duplicate skips correctly
const imp = await page.evaluate(() => {
  window.__M4__.reset();
  document.getElementById("importBox").value = "word,meaning,tags\nhello,你好,基础\nworld,世界,基础\nkernel,内核,重复词";
  const before = window.__M4__.getStore().words.length;
  document.querySelector("button[onclick='doImport()']").click();
  const s = window.__M4__.getStore();
  return { before, after: s.words.length, hasHello: s.words.some(w => w.word === "hello"),
    log: document.getElementById("importLog").textContent };
});
add("CSV 导入生效（新词入库 + 重复跳过）",
  imp.before === 2 && imp.after === 4 && imp.hasHello && imp.log.includes("跳过重复 1"),
  JSON.stringify(imp));

// 6 - backup -> clear -> restore round-trip via UI
const restore = await page.evaluate(() => {
  window.__M4__.reset();
  const before = window.__M4__.getStore().words.length;
  document.querySelector("button[onclick='doBackupRestore()']")?.click();
  return { before, log: document.getElementById("restoreLog").textContent, after: window.__M4__.getStore().words.length };
});
add("备份→清空→恢复 完整还原",
  restore.log.includes("完整还原：是") && restore.after === restore.before,
  JSON.stringify(restore));

// 7 - embedded exportData logic matches desktop behavior (meaning quote preserved)
const fidelity = await page.evaluate(() => {
  const w = window.__M4__.seedWords()[0];
  const back = window.__M4__.exportData.parseVocabularyCsv(window.__M4__.exportData.vocabularyCsv([w]), []);
  return { meaning: back.entries[0]?.meaning, stability: back.entries[0]?.fsrsStability };
});
add("内联同源逻辑：转义引号与 FSRS 字段保真",
  fidelity.meaning === '登记，"注册"' && Math.abs(fidelity.stability - 5.2) < 0.001,
  JSON.stringify(fidelity));

// 8 - no page errors after all interactions
add("交互后仍无 JS 错误", errors.length === 0, errors.join(" | "));

await browser.close();

const pass = results.filter(r => r[1]).length;
console.log("=== M4 浏览器验收 ===");
for (const [name, ok, detail] of results) {
  console.log(`${ok ? "✓" : "✗"} ${name}${detail ? " — " + detail : ""}`);
}
console.log(`\n结果：${pass}/${results.length} 通过`);
process.exit(pass === results.length ? 0 : 1);

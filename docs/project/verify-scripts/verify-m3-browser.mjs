// Browser-level test for verify-m3.html using playwright-core + system Edge.
// Run: node verify-m3-browser.mjs
import { chromium } from "./folio/node_modules/playwright-core/index.mjs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const EDGE = "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";
const browser = await chromium.launch({ executablePath: EDGE, headless: true, args: ["--no-sandbox", "--disable-gpu"] });
const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const page = await context.newPage();
const errors = [];
page.on("pageerror", e => errors.push(String(e)));
const fileUrl = pathToFileURL(path.join(import.meta.dirname, "verify-m3.html")).href;
await page.goto(fileUrl);
await page.waitForFunction(() => typeof FSRS !== "undefined" && typeof window.__m3 !== "undefined", { timeout: 15_000 });

const results = [];
const add = (name, ok, detail) => results.push([name, ok, detail || ""]);

// 0 - engine version
const ver = await page.evaluate(() => window.__m3.version());
add("内联引擎为 FSRS-6", ver.includes("FSRS-6"), ver);

// 1 - in-page self-test suite (7 cases)
const selfTest = await page.evaluate(() => window.__m3.runAllTests());
add("页内 7 项验收全过", selfTest.pass === selfTest.total, `${selfTest.pass}/${selfTest.total}`);

// 2 - clean slate, add words -> due queue populated
const setup = await page.evaluate(() => {
  window.__m3.reset();
  ["register", "buffer", "kernel"].forEach(w => window.__m3.add(w));
  const s = window.__m3.state();
  return { words: s.words.length, due: s.due, queue: s.queue, totalKpi: document.getElementById("kpiTotal").textContent };
});
add("加词进入今日待复习队列", setup.words === 3 && setup.due === 3 && setup.queue === 3, JSON.stringify(setup));

// 3 - grade current card 认识 -> FSRS state written back, due pushed out, progress advances.
// Queue order is not guaranteed, so assert that exactly one card was graduated (reps=1, due pushed out).
const graded = await page.evaluate(() => {
  const before = window.__m3.state();
  window.__m3.grade("good");
  const after = window.__m3.state();
  const graduated = after.words.filter(w => w.fsrsReps === 1);
  const card = graduated[0];
  return { posBefore: before.pos, posAfter: after.pos, graduatedCount: graduated.length,
    word: card?.word, lastReview: card?.fsrsLastReview, nextReview: card?.nextReview,
    dueBefore: before.due, dueAfter: after.due, total: after.words.length };
});
add("评分写回 FSRS 状态+推进进度",
  graded.posAfter === graded.posBefore + 1 && graded.graduatedCount === 1 && graded.nextReview > 0 && graded.dueAfter === graded.dueBefore - 1,
  JSON.stringify(graded));

// 4 - finish the round -> completion screen
const done = await page.evaluate(() => {
  window.__m3.grade("hard");
  window.__m3.grade("again");
  return { text: document.getElementById("reviewArea").innerText, pos: window.__m3.state().pos };
});
add("完成整轮显示结算", /本轮复习完成/.test(done.text) && done.pos === 3, done.text.slice(0, 80));

// 5 - T-12: 不认识的词次日仍在队列（time travel）
const nextDay = await page.evaluate(() => {
  window.__m3.travel(1);
  const s = window.__m3.state();
  return { due: s.due, queue: s.queue, clock: document.getElementById("clockLabel").textContent };
});
add("T-12 次日待复习队列重建", nextDay.due >= 1 && nextDay.queue >= 1, JSON.stringify(nextDay));

// 6 - reload persistence (localStorage -> fresh page load)
await page.reload();
await page.waitForFunction(() => typeof window.__m3 !== "undefined", { timeout: 15_000 });
const persisted = await page.evaluate(() => {
  const s = window.__m3.state();
  const reviewed = s.words.filter(w => (w.fsrsReps || 0) > 0);
  return { words: s.words.length, reviewed: reviewed.length, reps: reviewed.map(w => w.fsrsReps) };
});
add("跨页面重开 FSRS 状态持久化", persisted.words === 3 && persisted.reviewed === 3, JSON.stringify(persisted));

// 7 - 认识成熟卡推后（fresh state via evaluate, no UI dependency）
const mature = await page.evaluate(() => {
  window.__m3.reset();
  const now = Date.now(), DAY = 86400000;
  const e = { fsrsState: 2, fsrsReps: 5, fsrsStability: 20, fsrsDifficulty: 5, fsrsLastReview: now - 30 * DAY, nextReview: now };
  const r = window.__m3.scheduleReview(e, "good", now);
  return { next: r.nextReview, days: r.intervalDays };
});
add("成熟卡认识→间隔推后", mature.next > Date.now() + 86400000 && mature.days > 1, JSON.stringify(mature));

// 8 - rendering integrity: no JS page errors
add("页面无运行时错误", errors.length === 0, errors.join(" | ").slice(0, 200));

await browser.close();

const pass = results.filter(r => r[1]).length;
console.log("M3 浏览器验收:", pass + "/" + results.length);
for (const [name, ok, detail] of results) {
  console.log((ok ? "  ✅" : "  ❌") + " " + name + (ok ? "" : " — " + detail));
}
process.exit(pass === results.length ? 0 : 1);

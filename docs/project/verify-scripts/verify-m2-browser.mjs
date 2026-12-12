// Browser-level test for verify-m2.html using playwright-core + system Edge.
// Run: node verify-m2-browser.mjs
import { chromium } from "./folio/node_modules/playwright-core/index.mjs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const EDGE = "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";
const browser = await chromium.launch({ executablePath: EDGE, headless: true, args: ["--no-sandbox", "--disable-gpu"] });
const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const page = await context.newPage();
const fileUrl = pathToFileURL(path.join(import.meta.dirname, "verify-m2.html")).href;
await page.goto(fileUrl);
await page.waitForFunction(() => typeof DICT !== "undefined", { timeout: 10_000 });

const results = [];
const add = (name, ok, detail) => results.push([name, ok, detail || ""]);

// 0 - clean slate
await page.evaluate(() => document.getElementById("resetBtn").click());

// 1 - click word -> card
const r1 = await page.evaluate(() => {
  const el = document.querySelector('[data-word="register"]');
  el.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, clientX: 100, clientY: 100 }));
  el.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, clientX: 100, clientY: 100 }));
  const c = document.querySelector(".card");
  return { cards: document.querySelectorAll(".card").length, text: c ? c.innerText.slice(0, 120) : "" };
});
add("单击出词卡+中文释义", r1.cards === 1 && /寄存器/.test(r1.text), JSON.stringify(r1));

// 2 - add to vocabulary
const r2 = await page.evaluate(() => {
  document.getElementById("addVocab").click();
  return { count: +document.getElementById("numVocab").textContent, stored: JSON.parse(localStorage.getItem("folio_m2_vocab") || []).length };
});
results.push(["加入生词本→计数+1", r2.count === 1 && r2.stored === 1, JSON.stringify(r2)]);

// 3 — duplicate add keeps one record (T-08)
const r3 = await page.evaluate(() => {
  const el = document.querySelector('[data-word="register"]');
  el.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, clientX: 100, clientY: 100 }));
  el.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, clientX: 100, clientY: 100 }));
  const addBtn = document.getElementById("addVocab");
  if (addBtn) addBtn.click();
  return { count: document.querySelectorAll('#sideBody .item').length, stored: JSON.parse(localStorage.getItem("folio_m2_vocab") || []).length };
});
results.push(["重复加词只保留一条(T-08)", r3.stored === 1, JSON.stringify(r3)]);

// 4 - rapid consecutive clicks never stack cards
const rapid = await page.evaluate(() => {
  let max = 0;
  for (const w of ["register", "firmware", "volatile", "buffer", "interrupt", "clock", "memory", "status"]) {
    const el = document.querySelector('[data-word="' + w + '"]');
    el.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, clientX: 100, clientY: 100 }));
    el.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, clientX: 100, clientY: 100 }));
    max = Math.max(max, document.querySelectorAll(".card").length);
  }
  return { max };
});
results.push(["快速连点不叠加多窗口", rapid.max === 1, JSON.stringify(rapid)]);

// 5 - real drag selection -> sentence card
await page.evaluate(() => closeCards());
const words = page.locator(".sentence").first().locator(".word");
const n = await words.count();
const b1 = await words.nth(0).boundingBox();
const b2 = await words.nth(Math.min(n - 1, 8)).boundingBox();
await page.mouse.move(b1.x + 2, b1.y + b1.height / 2);
await page.mouse.down();
await page.mouse.move(b2.x + b2.width - 2, b2.y + b2.height / 2, { steps: 12 });
await page.mouse.up();
const r5 = await page.evaluate(() => ({
  cards: document.querySelectorAll(".card").length,
  text: document.querySelector(".card") ? document.querySelector(".card").innerText.slice(0, 60) : "",
}));
results.push(["真实拖选出划句卡", r5.cards === 1 && /划句/.test(r5.text), JSON.stringify(r5)]);

// 6 - one-step save: clicking "存句库并划线" saves sentence AND adds underline
const r6 = await page.evaluate(() => {
  document.getElementById("doSaveSent").click();
  return {
    sent: JSON.parse(localStorage.getItem("folio_m2_sent") || []).length,
    under: JSON.parse(localStorage.getItem("folio_m2_underline") || []).length,
    marked: document.querySelectorAll(".sentence.saved-u").length,
  };
});
results.push(["一步到位存句库并划线", r6.sent === 1 && r6.under === 1 && r6.marked === 1, JSON.stringify(r6)]);

// 7 - "仅划线" adds a second underline WITHOUT adding a sentence
await page.evaluate(() => closeCards());
const w2 = page.locator(".sentence").nth(1).locator(".word");
const n2 = await w2.count();
const c1 = await w2.nth(0).boundingBox();
const c2 = await w2.nth(Math.min(n2 - 1, 6)).boundingBox();
await page.mouse.move(c1.x + 2, c1.y + c1.height / 2);
await page.mouse.down();
await page.mouse.move(c2.x + c2.width - 2, c2.y + c2.height / 2, { steps: 10 });
await page.mouse.up();
const r7 = await page.evaluate(() => {
  const sentBefore = JSON.parse(localStorage.getItem("folio_m2_sent") || []).length;
  document.getElementById("doUnderline").click();
  return {
    under: JSON.parse(localStorage.getItem("folio_m2_underline") || []).length,
    marked: document.querySelectorAll(".sentence.saved-u").length,
    sentBefore,
    sentAfter: JSON.parse(localStorage.getItem("folio_m2_sent") || []).length,
  };
});
results.push(["仅划线:只加下划线不动句库", r7.under === 2 && r7.marked === 2 && r7.sentAfter === r7.sentBefore, JSON.stringify(r7)]);

// 8 - persistence across reload (T-09, T-06)
await page.reload();
await page.waitForFunction(() => typeof DICT !== "undefined", { timeout: 10_000 });
const r8 = await page.evaluate(() => ({
  vocab: +document.getElementById("numVocab").textContent,
  sent: +document.getElementById("numSent").textContent,
  mark: +document.getElementById("numMark").textContent,
  markedEls: document.querySelectorAll(".sentence.saved-u").length,
}));
results.push(["刷新后数据保留(T-09/T-06)", r8.vocab === 1 && r8.sent === 1 && r8.mark === 2 && r8.markedEls === 2, JSON.stringify(r8)]);

// 9 - reveal jump
await page.evaluate(() => document.querySelector('[data-tab="sent"]').click());
const r9 = await page.evaluate(() => {
  const pg = document.querySelector('[data-pg]');
  if (pg) pg.click();
  return { toast: document.getElementById("toast").textContent, logHasReveal: /回溯/.test(document.getElementById("log").innerText) };
});
results.push(["句库跳回原文页码", /p\.12/.test(r9.toast) && r9.logHasReveal, JSON.stringify(r9)]);

// 10 - UX audit: Esc dismisses card
await page.evaluate(() => {
  closeCards();
  const el = document.querySelector('[data-word="register"]');
  el.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, clientX: 200, clientY: 300 }));
  el.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, clientX: 200, clientY: 300 }));
});
const beforeEsc = await page.locator(".card").count();
await page.keyboard.press("Escape");
const afterEsc = await page.locator(".card").count();
results.push(["UX: Esc关闭词卡(不误删数据)", beforeEsc === 1 && afterEsc === 0, `before=${beforeEsc} after=${afterEsc}`]);

// 11 - UX audit: two-step delete (one click does NOT delete)
const r11 = await page.evaluate(() => {
  document.querySelector('[data-tab="vocab"]').click();
  const before = JSON.parse(localStorage.getItem("folio_m2_vocab") || []).length;
  const btn = document.querySelector("#sideBody .del[data-del-v]");
  if (!btn) return { before, after: -1 };
  btn.click();
  const armed = btn.classList.contains("armed");
  const afterOne = JSON.parse(localStorage.getItem("folio_m2_vocab") || []).length;
  return { before, armed, afterOne };
});
results.push(["UX: 删除需二次确认(单击不删)", r11.armed === true && r11.afterOne === r11.before, JSON.stringify(r11)]);

// 12 - automated acceptance 6/6
const r12 = await page.evaluate(() => {
  document.getElementById("runTests").click();
  return { score: document.getElementById("score").innerText };
});
results.push(["页内自动化验收6/6", /6\s*\/\s*6/.test(r12.score) && /全通过/.test(r12.score), r12.score]);

console.log("\n=== verify-m2.html browser test (Edge) ===");
let pass = 0;
for (const [name, ok, detail] of results) {
  console.log((ok ? "PASS  " : "FAIL  ") + name + "  " + detail);
  if (ok) pass++;
}
console.log(`\n${pass}/${results.length} passed`);
await browser.close();
process.exit(pass === results.length ? 0 : 1);

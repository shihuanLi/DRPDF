// Browser-level test for verify-m1.html using playwright-core + system Edge.
// Run: node verify-browser-test.mjs
import { chromium } from "./folio/node_modules/playwright-core/index.mjs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const EDGE = "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";
const browser = await chromium.launch({ executablePath: EDGE, headless: true, args: ["--no-sandbox", "--disable-gpu"] });
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
const fileUrl = pathToFileURL(path.join(import.meta.dirname, "verify-m1.html")).href;
await page.goto(fileUrl);
await page.waitForFunction(() => typeof DICT !== "undefined", { timeout: 10_000 });

const results = [];

const init = await page.evaluate(() => ({
  dictSize: Object.keys(DICT).length,
  markedWords: document.querySelectorAll(".word[data-word]").length,
}));
results.push(["词库/文本层就绪(2687词)", init.dictSize >= 2600 && init.markedWords > 10, JSON.stringify(init)]);

const click1 = await page.evaluate(() => {
  const el = document.querySelector('[data-word="register"]');
  el.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, clientX: 100, clientY: 100 }));
  el.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, clientX: 100, clientY: 100 }));
  const cards = document.querySelectorAll(".card");
  return { cards: cards.length, text: cards[0] ? cards[0].innerText.slice(0, 120) : "" };
});
results.push(["单击出词卡(中文释义)", click1.cards === 1 && /寄存器/.test(click1.text), JSON.stringify(click1)]);

const rapid = await page.evaluate(() => {
  let max = 0;
  for (const w of ["register", "firmware", "buffer", "interrupt", "threshold", "volatile", "clock", "driver"]) {
    const el = document.querySelector('[data-word="' + w + '"]');
    el.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, clientX: 100, clientY: 100 }));
    el.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, clientX: 100, clientY: 100 }));
    max = Math.max(max, document.querySelectorAll(".card").length);
  }
  return { max, final: document.querySelectorAll(".card").length };
});
results.push(["快速连点不叠加多窗口", rapid.max === 1 && rapid.final === 1, JSON.stringify(rapid)]);

const chips = await page.evaluate(() => {
  document.querySelectorAll("#quickWords .pill").forEach((p, i) => { if (i < 6) p.click(); });
  return { cards: document.querySelectorAll(".card").length };
});
results.push(["快速试词按钮不叠加", chips.cards === 1, JSON.stringify(chips)]);

const lookup = await page.evaluate(() => {
  document.getElementById("lookupInput").value = "embedded";
  document.getElementById("lookupBtn").click();
  const hitCard = document.querySelectorAll(".card").length;
  const hitText = document.querySelector(".card") ? document.querySelector(".card").innerText : "";
  document.getElementById("lookupInput").value = "zzzznotaword";
  document.getElementById("lookupBtn").click();
  return { hitCard, hitOk: /embed|嵌入|使/.test(hitText), missText: document.querySelector(".card") ? document.querySelector(".card").innerText.slice(0, 90) : "" };
});
results.push(["查词框命中", lookup.hitCard === 1 && lookup.hitOk, "hitCard=" + lookup.hitCard + " ok=" + lookup.hitOk]);
results.push(["查词框未命中友好提示", /样本|77 万/.test(lookup.missText), JSON.stringify(lookup.missText)]);

const close = await page.evaluate(() => {
  const x = document.querySelector(".card .x"); if (x) x.click();
  const afterX = document.querySelectorAll(".card").length;
  const el = document.querySelector('[data-word="firmware"]');
  el.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, clientX: 100, clientY: 100 }));
  el.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, clientX: 100, clientY: 100 }));
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  return { afterX, afterEsc: document.querySelectorAll(".card").length };
});
results.push(["✕ / Esc 关闭卡片", close.afterX === 0 && close.afterEsc === 0, JSON.stringify(close)]);

await page.evaluate(() => closeCards());
const words = page.locator(".sentence").first().locator(".word");
const n = await words.count();
const box1 = await words.nth(0).boundingBox();
const box2 = await words.nth(Math.min(n - 1, 10)).boundingBox();
await page.mouse.move(box1.x + 2, box1.y + box1.height / 2);
await page.mouse.down();
await page.mouse.move(box2.x + box2.width - 2, box2.y + box2.height / 2, { steps: 12 });
await page.mouse.up();
const drag = await page.evaluate(() => ({
  cards: document.querySelectorAll(".card").length,
  text: document.querySelector(".card") ? document.querySelector(".card").innerText.slice(0, 60) : "",
}));
results.push(["真实拖选出释义卡(不被click误关)", drag.cards === 1 && /划句/.test(drag.text), JSON.stringify(drag)]);

const log = await page.evaluate(() => document.getElementById("log").innerText);
results.push(["消歧日志有判定记录", /dt=.*dist=/.test(log), "log length " + log.length]);

console.log("\n=== verify-m1.html browser test (Edge) ===");
let pass = 0;
for (const [name, ok, detail] of results) {
  console.log((ok ? "PASS  " : "FAIL  ") + name + "  " + detail);
  if (ok) pass++;
}
console.log(`\n${pass}/${results.length} passed`);
await browser.close();
process.exit(pass === results.length ? 0 : 1);

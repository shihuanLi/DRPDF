// Gesture-disambiguation test (UX audit): proves the selection-truth approach fixes
// both failure modes of the old dt/dist heuristic. Each case reloads fresh to avoid
// selection state bleeding between cases.
import { chromium } from "./folio/node_modules/playwright-core/index.mjs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const EDGE = "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";
const browser = await chromium.launch({ executablePath: EDGE, headless: true, args: ["--no-sandbox", "--disable-gpu"] });
const fileUrl = pathToFileURL(path.join(import.meta.dirname, "verify-m2.html")).href;

const results = [];
async function fresh() {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  await page.goto(fileUrl);
  await page.waitForFunction(() => typeof DICT !== "undefined", { timeout: 10_000 });
  await page.evaluate(() => document.getElementById("resetBtn").click());
  return page;
}
async function cardKind(page) {
  return page.evaluate(() => {
    const c = document.querySelector(".card");
    if (!c) return "none";
    return /划句/.test(c.innerText) ? "sentence" : "word";
  });
}

// Case A: normal drag -> sentence card
{
  const page = await fresh();
  const w = page.locator(".sentence").first().locator(".word");
  const b1 = await w.nth(0).boundingBox(), b2 = await w.nth(6).boundingBox();
  await page.mouse.move(b1.x + 2, b1.y + b1.height / 2);
  await page.mouse.down();
  await page.mouse.move(b2.x + b2.width - 2, b2.y + b2.height / 2, { steps: 10 });
  await page.mouse.up();
  const kind = await cardKind(page);
  results.push(["A 正常拖选→划句卡", kind === "sentence", kind]);
  await page.close();
}
// Case B: pause before drag (old: dropped) -> sentence card
{
  const page = await fresh();
  const w = page.locator(".sentence").first().locator(".word");
  const b1 = await w.nth(0).boundingBox(), b2 = await w.nth(6).boundingBox();
  await page.mouse.move(b1.x + 2, b1.y + b1.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(500);
  await page.mouse.move(b2.x + b2.width - 2, b2.y + b2.height / 2, { steps: 10 });
  await page.mouse.up();
  const kind = await cardKind(page);
  results.push(["B 停顿后拖(旧漏判)→划句卡", kind === "sentence", kind]);
  await page.close();
}
// Case C: drag out then back (old: false word card) -> NOT word card
{
  const page = await fresh();
  const w = page.locator(".sentence").first().locator(".word");
  const b1 = await w.nth(0).boundingBox();
  await page.mouse.move(b1.x + 2, b1.y + b1.height / 2);
  await page.mouse.down();
  await page.mouse.move(b1.x + 130, b1.y + b1.height / 2, { steps: 8 });
  await page.mouse.move(b1.x + 3, b1.y + b1.height / 2, { steps: 8 });
  await page.mouse.up();
  const kind = await cardKind(page);
  results.push(["C 拖出又拖回(旧误出词卡)→非词卡", kind !== "word", kind]);
  await page.close();
}
// Case D: very slow drag (old: dropped) -> sentence card
{
  const page = await fresh();
  const w = page.locator(".sentence").first().locator(".word");
  const b1 = await w.nth(0).boundingBox(), b2 = await w.nth(6).boundingBox();
  await page.mouse.move(b1.x + 2, b1.y + b1.height / 2);
  await page.mouse.down();
  await page.mouse.move(b2.x + b2.width - 2, b2.y + b2.height / 2, { steps: 40 });
  await page.mouse.up();
  const kind = await cardKind(page);
  results.push(["D 极慢拖(旧漏判)→划句卡", kind === "sentence", kind]);
  await page.close();
}
// Case E: genuine click -> word card
{
  const page = await fresh();
  const box = await page.locator('[data-word="register"]').first().boundingBox();
  await page.mouse.click(box.x + 3, box.y + box.height / 2);
  const kind = await cardKind(page);
  results.push(["E 单击→词卡", kind === "word", kind]);
  await page.close();
}
// Case F: drag then click another word -> word card (selection auto-collapsed)
{
  const page = await fresh();
  const w = page.locator(".sentence").first().locator(".word");
  const b1 = await w.nth(0).boundingBox(), b2 = await w.nth(6).boundingBox();
  await page.mouse.move(b1.x + 2, b1.y + b1.height / 2);
  await page.mouse.down();
  await page.mouse.move(b2.x + b2.width - 2, b2.y + b2.height / 2, { steps: 10 });
  await page.mouse.up();
  await page.evaluate(() => closeCards());
  const other = await page.locator(".sentence").nth(2).locator(".word").first().boundingBox();
  await page.mouse.click(other.x + 3, other.y + other.height / 2);
  const kind = await cardKind(page);
  results.push(["F 拖选后单击别处→词卡(选区自动折叠)", kind === "word", kind]);
  await page.close();
}

console.log("\n=== gesture disambiguation test (selection truth) ===");
let pass = 0;
for (const [name, ok, detail] of results) {
  console.log((ok ? "PASS  " : "FAIL  ") + name + "  [" + detail + "]");
  if (ok) pass++;
}
console.log(`\n${pass}/${results.length} passed`);
await browser.close();
process.exit(pass === results.length ? 0 : 1);

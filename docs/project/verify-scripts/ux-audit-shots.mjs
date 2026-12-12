// UX walkthrough: capture real rendered states for visual inspection.
import { chromium } from "./folio/node_modules/playwright-core/index.mjs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import fs from "node:fs";

const EDGE = "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";
const browser = await chromium.launch({ executablePath: EDGE, headless: true, args: ["--no-sandbox", "--disable-gpu"] });
const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 });
const fileUrl = pathToFileURL(path.join(import.meta.dirname, "verify-m2.html")).href;
await page.goto(fileUrl);
await page.waitForFunction(() => typeof DICT !== "undefined", { timeout: 10_000 });
await page.evaluate(() => document.getElementById("resetBtn").click());

const out = path.join(import.meta.dirname, "ux-shots");
fs.mkdirSync(out, { recursive: true });

// 1 - initial state
await page.screenshot({ path: path.join(out, "01-initial.png"), fullPage: true });

// 2 - word card after clicking a word mid-sentence
await page.evaluate(() => {
  const el = document.querySelector('[data-word="status"]');
  el.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, clientX: 300, clientY: 300 }));
  el.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, clientX: 300, clientY: 300 }));
});
await page.screenshot({ path: path.join(out, "02-wordcard.png"), fullPage: false });

// 3 - word card near right edge (does it overflow?)
await page.evaluate(() => {
  closeCards();
  const el = document.querySelectorAll('[data-word="register"]')[0];
  const r = el.getBoundingClientRect();
  el.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, clientX: r.left, clientY: r.top }));
  el.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, clientX: r.left, clientY: r.top }));
});
const overflow = await page.evaluate(() => {
  const c = document.querySelector(".card"), s = document.getElementById("stage");
  if (!c) return null;
  const cr = c.getBoundingClientRect(), sr = s.getBoundingClientRect();
  return { cardRight: Math.round(cr.right), stageRight: Math.round(sr.right), cardBottom: Math.round(cr.bottom), stageBottom: Math.round(sr.bottom), overflowX: cr.right - sr.right, overflowY: cr.bottom - sr.bottom };
});
fs.writeFileSync(path.join(out, "card-overflow.json"), JSON.stringify(overflow, null, 2));
await page.screenshot({ path: path.join(out, "03-card-edge.png"), fullPage: false });

// 4 - populate some data then view each tab
await page.evaluate(() => {
  closeCards();
  for (const w of ["register", "firmware", "volatile", "buffer"]) {
    addVocab(w, { x: 300, y: 300, bottom: 310 });
  }
  // add two sentences
  sent.unshift({ id: nowId(), sourceText: SENTENCES[0], translation: "固件读取状态寄存器并清除挂起标志", words: ["firmware", "register", "status"], docName: "firmware_guide.pdf", page: 12, createdAt: Date.now() });
  sent.unshift({ id: nowId(), sourceText: SENTENCES[1], translation: "每个外设配置自己的缓冲区并等待时钟信号", words: ["peripheral", "buffer", "clock"], docName: "firmware_guide.pdf", page: 13, createdAt: Date.now() });
  save(K_S, sent);
  under = [0, 1]; save(K_U, under);
  renderPaper(); renderSide();
});
await page.screenshot({ path: path.join(out, "04-vocab-tab.png"), fullPage: false });
await page.evaluate(() => document.querySelector('[data-tab="sent"]').click());
await page.screenshot({ path: path.join(out, "05-sent-tab.png"), fullPage: false });
await page.evaluate(() => document.querySelector('[data-tab="mark"]').click());
await page.screenshot({ path: path.join(out, "06-mark-tab.png"), fullPage: false });

// 5 - search interaction in vocab tab
await page.evaluate(() => document.querySelector('[data-tab="vocab"]').click());
const searchExists = await page.evaluate(() => !!document.querySelector(".collection-search"));
// M2 verify page has no search input (it's a simplified demo) — record it
fs.writeFileSync(path.join(out, "audit-meta.json"), JSON.stringify({ searchExistsInVerifyPage: searchExists }, null, 2));

// 6 - narrow viewport (mobile-ish) to check responsive
await page.setViewportSize({ width: 760, height: 900 });
await page.screenshot({ path: path.join(out, "07-narrow.png"), fullPage: true });

await browser.close();
console.log("shots written to", out);
console.log("card overflow:", JSON.stringify(overflow));
console.log("search in verify page:", searchExists);

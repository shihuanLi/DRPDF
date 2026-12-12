// UX screenshots for verify-m4.html — visual walkthrough of the import/export UI.
import { chromium } from "./folio/node_modules/playwright-core/index.mjs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import fs from "node:fs";

const EDGE = "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";
const outDir = path.join(import.meta.dirname, "m4-shots");
fs.mkdirSync(outDir, { recursive: true });

const browser = await chromium.launch({ executablePath: EDGE, headless: true, args: ["--no-sandbox", "--disable-gpu"] });
const context = await browser.newContext({ viewport: { width: 1280, height: 1100 }, deviceScaleFactor: 1 });
const page = await context.newPage();
const fileUrl = pathToFileURL(path.join(import.meta.dirname, "verify-m4.html")).href;
await page.goto(fileUrl);
await page.waitForFunction(() => typeof window.__M4__ !== "undefined");

// 1 - full page top
await page.screenshot({ path: path.join(outDir, "01-overview.png"), fullPage: false });

// 2 - exports expanded
await page.evaluate(() => {
  window.__M4__.runSelfTest();
  document.getElementById("btnCsv").click();
  document.getElementById("btnAnki").click();
  document.querySelector("button[onclick=\"doExport('sent')\"]").click();
});
await page.locator("section").nth(1).scrollIntoViewIfNeeded();
await page.screenshot({ path: path.join(outDir, "02-exports.png"), fullPage: false });

// 3 - import + restore
await page.evaluate(() => {
  document.getElementById("importBox").value = "word,meaning,tags\nhello,你好,基础\nworld,世界,基础\nkernel,内核,重复词";
  document.querySelector("button[onclick='doImport()']").click();
  document.querySelector("button[onclick='doBackupRestore()']").click();
});
await page.locator("section").nth(3).scrollIntoViewIfNeeded();
await page.screenshot({ path: path.join(outDir, "03-import-restore.png"), fullPage: false });

// 4 - self test results
await page.evaluate(() => window.__M4__.runSelfTest());
await page.locator("section").nth(4).scrollIntoViewIfNeeded();
await page.screenshot({ path: path.join(outDir, "04-selftest.png"), fullPage: false });

await browser.close();
console.log("Screenshots written to", outDir);

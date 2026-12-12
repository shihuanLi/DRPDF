// Screenshot M3 review states for visual UX audit.
import { chromium } from "./folio/node_modules/playwright-core/index.mjs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const EDGE = "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";
const outDir = path.join(import.meta.dirname, "m3-shots");
import fs from "node:fs";
fs.mkdirSync(outDir, { recursive: true });

const browser = await chromium.launch({ executablePath: EDGE, headless: true, args: ["--no-sandbox", "--disable-gpu"] });
const context = await browser.newContext({ viewport: { width: 1280, height: 1000 } });
const page = await context.newPage();
await page.goto(pathToFileURL(path.join(import.meta.dirname, "verify-m3.html")).href);
await page.waitForFunction(() => typeof window.__m3 !== "undefined", { timeout: 15_000 });

const shot = async (name) => { await page.screenshot({ path: path.join(outDir, name + ".png"), fullPage: true }); console.log("shot:", name); };

// 1 - empty state
await page.evaluate(() => window.__m3.reset());
await shot("01-empty");

// 2 - words added, review card visible
await page.evaluate(() => { ["register", "buffer", "kernel"].forEach(w => window.__m3.add(w)); });
await shot("02-review-card");

// 3 - after a rating (feedback banner)
await page.evaluate(() => window.__m3.grade("good"));
await shot("03-after-grade");

// 4 - completion screen
await page.evaluate(() => { window.__m3.grade("hard"); window.__m3.grade("again"); });
await shot("04-complete");

// 5 - self-test results
await page.evaluate(() => window.__m3.runAllTests());
await shot("05-selftest");

await browser.close();
console.log("saved to", outDir);

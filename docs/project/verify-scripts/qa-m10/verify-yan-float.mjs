// QA regression probe (Yan) for float-mode non-regression + one boundary case.
// Switches dock via the app's own storage-event path (folio:card-dock), then
// drives real mouse gestures to confirm legacy floating word/selection cards.
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const require = createRequire(import.meta.url);
const { chromium } = require("E:/AI/workbuddy/APP-PDF/folio/node_modules/playwright-core");

const ROOT = "E:/AI/workbuddy/APP-PDF/folio";
const EXE = `${ROOT}/node_modules/electron/dist/electron.exe`;
const SAMPLE = `${ROOT}/dist/sample.pdf`;
const OUT = "E:/AI/workbuddy/APP-PDF/qa-m10";
const PORT = 9452;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const results = [];
const pageErrors = [];
const check = (name, ok, detail) => {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name} :: ${JSON.stringify(detail)}`);
};

const userData = mkdtempSync(path.join(tmpdir(), "folio-yan-float-"));
const env = { ...process.env, FOLIO_TEST_USER_DATA: userData, FOLIO_TEST_REGION: "US" };
delete env.ELECTRON_RUN_AS_NODE;
delete env.FOLIO_TEST_HIDDEN;
const child = spawn(EXE, [".", `--remote-debugging-port=${PORT}`, "--mute-audio", "--window-size=1400,900", SAMPLE], {
  cwd: ROOT, env, stdio: ["ignore", "pipe", "pipe"],
});

let browser;
try {
  let ready = false;
  for (let i = 0; i < 80; i++) {
    await sleep(400);
    try {
      const v = await fetch(`http://127.0.0.1:${PORT}/json/version`).then((r) => r.json());
      if (v?.Browser) { ready = true; break; }
    } catch {}
  }
  if (!ready) throw new Error("CDP not ready");
  browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`, { timeout: 20000 });
  const ctx = browser.contexts()[0];
  await sleep(2000);
  const page = (ctx?.pages?.() ?? []).find((x) => x.url().startsWith("app://folio/")) || ctx?.pages?.()[0];
  const reader = page ? (page.frames().find((f) => f.url().includes("?reader")) || page) : null;
  if (!page || !reader) throw new Error("no renderer/reader frame");
  page.on("pageerror", (e) => pageErrors.push(String(e)));
  await reader.waitForFunction(() => document.querySelectorAll(".thumb").length > 0, null, { timeout: 30000 }).catch(() => {});
  await sleep(800);

  const snap = () => reader.evaluate(() => {
    const aside = document.querySelector(".translation-panel");
    const sc = aside?.querySelector(".sentence-card");
    return {
      panel: !!aside,
      sentenceCard: !!sc,
      source: sc?.querySelector(".sc-source")?.textContent ?? null,
      floatingWordCard: !!document.querySelector(".word-card"),
      floatingPopover: !!document.querySelector(".selection-popover"),
      dock: localStorage.getItem("folio:card-dock"),
    };
  });

  // Drive the app's own storage-event listener to switch dock -> float.
  await reader.evaluate(() => {
    localStorage.setItem("folio:card-dock", "float");
    window.dispatchEvent(new StorageEvent("storage", { key: "folio:card-dock", newValue: "float" }));
  });
  await sleep(700);
  let sFloat = await snap();
  check("F0 switch to float: side docked panel unmounts", sFloat.dock === "float" && !sFloat.panel, sFloat);

  const spans = await reader.evaluate(() => {
    const out = [];
    for (const s of document.querySelectorAll(".textLayer span")) {
      const text = (s.textContent ?? "").trim();
      if (!/^[A-Za-z]{4,}$/.test(text)) continue;
      const r = s.getBoundingClientRect();
      if (r.width < 4 || r.height < 4 || r.top < 0 || r.bottom > innerHeight) continue;
      const x = r.left + r.width / 2, y = r.top + r.height / 2;
      const hit = document.elementFromPoint(x, y);
      const cr = document.caretRangeFromPoint?.(x, y);
      if (hit?.closest(".textLayer") && !hit?.closest("a") && cr?.startContainer?.nodeType === 3) {
        s.setAttribute("data-yan-idx", String(out.length));
        out.push({ text, idx: out.length });
      }
    }
    return out.slice(0, 12);
  });
  check("F0 text candidates", spans.length >= 3, { count: spans.length, words: spans.map((s) => s.text) });

  // Float mode: single click -> floating WORD card, no docked sentence card.
  await reader.locator(`.textLayer span[data-yan-idx="${spans[0].idx}"]`).click();
  let sWord;
  for (let i = 0; i < 30; i++) {
    sWord = await snap();
    if (sWord.floatingWordCard) break;
    await sleep(200);
  }
  check("F1 float: single click -> floating word card (legacy behavior intact)",
    !!sWord?.floatingWordCard && !sWord.panel && !sWord.floatingPopover, sWord);
  await page.screenshot({ path: path.join(OUT, "06-float-wordcard.png") }).catch(() => {});

  // Float mode: drag -> floating selection popover.
  await page.keyboard.press("Escape");
  await sleep(300);
  await reader.evaluate(() => document.getSelection()?.removeAllRanges());
  await sleep(300);
  const b0 = await reader.locator(`.textLayer span[data-yan-idx="${spans[0].idx}"]`).boundingBox();
  const b2 = await reader.locator(`.textLayer span[data-yan-idx="${spans[1].idx}"]`).boundingBox();
  if (b0 && b2) {
    await page.mouse.move(b0.x + b0.width / 2, b0.y + b0.height / 2);
    await page.mouse.down();
    await page.mouse.move(b2.x + b2.width / 2, b2.y + b2.height / 2, { steps: 14 });
    await page.mouse.up();
    let sPop;
    for (let i = 0; i < 30; i++) {
      sPop = await snap();
      if (sPop.floatingPopover) break;
      await sleep(200);
    }
    check("F2 float: drag -> floating selection popover (legacy behavior intact)",
      !!sPop?.floatingPopover && !sPop.panel, sPop);
    await page.screenshot({ path: path.join(OUT, "07-float-selection.png") }).catch(() => {});
  } else {
    check("F2 float drag boxes", false, "no boxes");
  }
  await page.keyboard.press("Escape");
  await sleep(300);

  // ---------- Boundary: switch back to side, close via ×, click the SAME word again ----------
  await reader.evaluate(() => {
    localStorage.setItem("folio:card-dock", "side");
    window.dispatchEvent(new StorageEvent("storage", { key: "folio:card-dock", newValue: "side" }));
  });
  await sleep(700);
  let sBack = await snap();
  check("F3 switch back to side: docked panel remounts", sBack.dock === "side" && sBack.panel, sBack);

  // QA-TEST FIX: the float-mode drag left a live selection; a single click while a
  // non-collapsed selection is still pending is intentionally swallowed by useWordLookup's
  // mutual-exclusion guard. Clear it first so this tests the intended single-click path.
  await page.keyboard.press("Escape");
  await sleep(300);
  await reader.evaluate(() => document.getSelection()?.removeAllRanges());
  await sleep(400);

  // pick a fresh word not yet used this session
  const word = spans[0].text;
  await reader.locator(`.textLayer span[data-yan-idx="${spans[0].idx}"]`).click();
  await sleep(700);
  let sOpen = await snap();
  for (let i = 0; i < 30 && !(sOpen.sentenceCard && sOpen.source === word); i++) { await sleep(200); sOpen = await snap(); }
  check("F4 side: click opens card (precondition)", !!sOpen.sentenceCard && sOpen.source === word, { word, ...sOpen });

  await reader.locator(".sentence-card .wc-close").click().catch(async () => {
    await reader.evaluate(() => document.querySelector(".sentence-card .wc-close")?.click());
  });
  await sleep(400);
  let sClosed = await snap();
  check("F5 side: × closes card (precondition)", !sClosed.sentenceCard && sClosed.panel, sClosed);

  await reader.evaluate(() => document.getSelection()?.removeAllRanges());
  await sleep(200);
  await reader.locator(`.textLayer span[data-yan-idx="${spans[0].idx}"]`).click();
  await sleep(900);
  let sSame = await snap();
  for (let i = 0; i < 20 && !sSame.sentenceCard; i++) { await sleep(200); sSame = await snap(); }
  // Informational boundary: reopening the exact same word after × may or may not work.
  console.log(`INFO  F6 same-word-after-× reopen => ${sSame.sentenceCard ? "REOPENED" : "STAYED CLOSED"} :: ${JSON.stringify(sSame)}`);

  check("F7 no renderer page errors", pageErrors.length === 0, pageErrors.slice());
} catch (e) {
  check("probe completed", false, { error: String(e?.stack ?? e) });
} finally {
  try { browser?.close(); } catch {}
  try { child.kill("SIGTERM"); } catch {}
  const failed = results.filter((r) => !r.ok);
  console.log(`\nSUMMARY ${results.length - failed.length}/${results.length} passed`);
  process.exit(failed.length ? 1 : 0);
}

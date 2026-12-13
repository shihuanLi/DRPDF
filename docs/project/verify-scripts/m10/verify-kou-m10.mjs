// M10 side-dock regression probe: real Electron renderer over CDP, genuine mouse/keyboard.
// Verifies single-click / drag auto-translate, stable panel mount and invariant stage width.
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
const PORT = 9391;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const userData = mkdtempSync(path.join(tmpdir(), "folio-kou-m10-"));
const env = { ...process.env, FOLIO_TEST_USER_DATA: userData };
delete env.ELECTRON_RUN_AS_NODE;
delete env.FOLIO_TEST_HIDDEN;
const child = spawn(EXE, [".", `--remote-debugging-port=${PORT}`, "--mute-audio", SAMPLE], {
  cwd: ROOT,
  env,
  stdio: ["ignore", "pipe", "pipe"],
});

const errors = [];
const results = [];
const check = (name, ok, detail) => {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name} :: ${JSON.stringify(detail)}`);
};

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
  const resolve = async () => {
    const ctx = browser.contexts()[0];
    await sleep(1800);
    const p = (ctx?.pages?.() ?? []).find((x) => x.url().startsWith("app://folio/")) || ctx?.pages?.()[0];
    const fr = p ? (p.frames().find((f) => f.url().includes("?reader")) || p) : null;
    return { page: p, reader: fr };
  };
  let { page, reader } = await resolve();
  if (!page || !reader) throw new Error("no renderer/reader frame");
  page.on("pageerror", (e) => errors.push(String(e)));

  await reader.waitForFunction(() => document.querySelectorAll(".thumb").length > 0, null, { timeout: 25000 }).catch(() => {});
  await sleep(600);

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
        s.setAttribute("data-kou-idx", String(out.length));
        out.push({ text, idx: out.length });
      }
    }
    return out.slice(0, 10);
  });
  check("P0 text candidates", spans.length >= 2, { count: spans.length, words: spans.map((s) => s.text) });

  const snap = () => reader.evaluate(() => {
    const aside = document.querySelector(".translation-panel");
    const stage = document.querySelector(".stage");
    return {
      panel: !!aside,
      probe: aside?.getAttribute("data-kou-probe") ?? null,
      sentenceCard: !!aside?.querySelector(".sentence-card"),
      wordCard: !!aside?.querySelector(".word-card"),
      source: aside?.querySelector(".sc-source")?.textContent ?? null,
      popover: document.querySelectorAll(".selection-popover").length,
      stageWidth: stage ? Math.round(stage.getBoundingClientRect().width) : null,
      panelWidth: aside ? Math.round(aside.getBoundingClientRect().width) : null,
    };
  });

  // Initial: side panel mounted and occupying its 300px column BEFORE any interaction.
  const s0 = await snap();
  check("C0 side panel mounted before any click", s0.panel && s0.panelWidth === 300, s0);
  await reader.evaluate(() => document.querySelector(".translation-panel")?.setAttribute("data-kou-probe", "mounted"));

  // A: single click a word -> SentenceCard with the word as source, no floating toolbar.
  await reader.locator(`.textLayer span[data-kou-idx="${spans[0].idx}"]`).click();
  let sA;
  for (let i = 0; i < 30; i++) {
    sA = await snap();
    if (sA.sentenceCard) break;
    await sleep(200);
  }
  check("A single click -> SentenceCard, no popover", !!sA?.sentenceCard && sA.popover === 0 && !!sA.source, sA);

  // C: clicking a non-word area of the PDF must NOT close the card.
  await reader.locator(".viewer-container").click({ position: { x: 4, y: 4 }, force: true }).catch(() => {});
  await sleep(400);
  const sC = await snap();
  check("C click elsewhere keeps panel open", sC.sentenceCard && sC.probe === "mounted", sC);

  // D: clicking another word refreshes in place - same DOM node, same stage width.
  const widthBefore = sC.stageWidth;
  const sourceBefore = sC.source;
  await reader.locator(`.textLayer span[data-kou-idx="${spans[1].idx}"]`).click();
  let sD;
  for (let i = 0; i < 30; i++) {
    sD = await snap();
    if (sD.source && sD.source !== sourceBefore) break;
    await sleep(200);
  }
  check("D next word refreshes in place (no remount, no reflow)",
    !!sD?.sentenceCard && !!sD.source && sD.source !== sourceBefore && sD.probe === "mounted"
      && sD.stageWidth === widthBefore && sD.popover === 0,
    { widthBefore, sourceBefore, ...sD });

  // B: drag-select a passage -> SentenceCard with the passage, no floating toolbar.
  await page.keyboard.press("Escape");
  await sleep(200);
  await reader.evaluate(() => document.getSelection()?.removeAllRanges());
  await sleep(200);
  const b0 = await reader.locator(`.textLayer span[data-kou-idx="${spans[0].idx}"]`).boundingBox();
  const b2 = await reader.locator(`.textLayer span[data-kou-idx="${spans[1].idx}"]`).boundingBox();
  if (b0 && b2) {
    await page.mouse.move(b0.x + b0.width / 2, b0.y + b0.height / 2);
    await page.mouse.down();
    await page.mouse.move(b2.x + b2.width / 2, b2.y + b2.height / 2, { steps: 12 });
    await page.mouse.up();
    let sB;
    for (let i = 0; i < 30; i++) {
      sB = await snap();
      if (sB.sentenceCard && (sB.source?.length ?? 0) > (spans[1].text?.length ?? 0)) break;
      await sleep(200);
    }
    check("B drag-select -> SentenceCard with passage, no popover",
      !!sB?.sentenceCard && sB.popover === 0 && (sB.source?.length ?? 0) > spans[1].text.length && sB.probe === "mounted", sB);
  } else {
    check("B drag-select boxes", false, "no bounding boxes");
  }

  // Ctrl+X still clears the card content (panel shell remains mounted).
  await page.keyboard.press("Control+x");
  await sleep(400);
  const sX = await snap();
  check("Ctrl+X closes card content, shell stays mounted", !sX.sentenceCard && sX.panel && sX.probe === "mounted", sX);

  check("No renderer page errors", errors.length === 0, errors);
} catch (e) {
  check("probe completed", false, { error: String(e?.stack ?? e) });
} finally {
  try { browser?.close(); } catch {}
  try { child.kill("SIGTERM"); } catch {}
  const failed = results.filter((r) => !r.ok);
  console.log(`\nSUMMARY ${results.length - failed.length}/${results.length} passed`);
  process.exit(failed.length ? 1 : 0);
}

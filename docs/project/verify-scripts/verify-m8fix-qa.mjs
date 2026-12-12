// Independent QA regression probe for the two M8-fix bugs.
// Drives a real Electron renderer over CDP with genuine mouse/keyboard input.
// Unlike the engineer's probe, this script NEVER clears the selection before the
// "stale selection then single click" case, so a real deadlock cannot be masked.
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const require = createRequire(import.meta.url);
const { chromium } = require("E:/AI/workbuddy/APP-PDF/folio/node_modules/playwright-core");

const ROOT = "E:/AI/workbuddy/APP-PDF/folio";
const EXE = `${ROOT}/node_modules/electron/dist/electron.exe`;
const OUT = "E:/AI/workbuddy/APP-PDF/m8fix-qa";
const MODE = process.argv[2] || "sidebar";
const DEFAULT_PDF = MODE === "sidebar"
  ? "E:/AI/workbuddy/APP-PDF/m8fix-probe/90pages.pdf"
  : `${ROOT}/dist/sample.pdf`;
const SAMPLE = process.argv[3] || DEFAULT_PDF;
const PORT = { sidebar: 9361, word: 9362, dockfloat: 9363 }[MODE] ?? 9364;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

mkdirSync(OUT, { recursive: true });
const userData = mkdtempSync(path.join(tmpdir(), `folio-qa-${MODE}-`));
// A brand-new profile means folio:card-dock is absent => default must be "side".
const env = { ...process.env, FOLIO_TEST_USER_DATA: userData };
delete env.ELECTRON_RUN_AS_NODE;
delete env.FOLIO_TEST_HIDDEN;
const child = spawn(EXE, [".", `--remote-debugging-port=${PORT}`, "--mute-audio", SAMPLE], { cwd: ROOT, env, stdio: ["ignore", "pipe", "pipe"] });

const R = { mode: MODE, sample: SAMPLE, dockAtBoot: null, errors: [], checks: {}, data: {} };
const check = (name, ok, detail) => {
  R.checks[name] = { ok: !!ok, detail };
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
  page.on("pageerror", (e) => R.errors.push(String(e)));

  // --- Bug 2 boundary: a user who explicitly chose "float" must keep floating cards. ---
  if (MODE === "dockfloat") {
    await page.evaluate(() => localStorage.setItem("folio:card-dock", "float"));
    await page.reload();
    ({ page, reader } = await resolve());
    page.on("pageerror", (e) => R.errors.push(String(e)));
  }

  await reader.waitForFunction(() => document.querySelectorAll(".thumb").length > 0, null, { timeout: 25000 }).catch(() => {});
  await sleep(900);

  R.dockAtBoot = await reader.evaluate(() => localStorage.getItem("folio:card-dock"));
  R.data.pdfOpened = await reader.evaluate(() => ({
    thumbs: document.querySelectorAll(".thumb").length,
    page: document.querySelector(".app")?.dataset.page ?? null,
    textSpans: document.querySelectorAll(".textLayer span").length,
  }));

  const list = reader.locator(".sidebar-scroll").first();

  // ================= SIDEBAR SCROLL / CLICK / AUTO-REVEAL =================
  if (MODE === "sidebar") {
    const geom = await reader.evaluate(() => {
      const s = document.querySelector(".sidebar-scroll");
      return s ? { scrollHeight: s.scrollHeight, clientHeight: s.clientHeight, overflowY: getComputedStyle(s).overflowY, minHeight: getComputedStyle(s).minHeight, overscroll: getComputedStyle(s).overscrollBehaviorY } : null;
    });
    R.data.geom = geom;
    check("S0 sidebar is a real scroll container", !!geom && geom.scrollHeight > geom.clientHeight + 100 && geom.overflowY === "auto", geom);

    const before = await reader.evaluate(() => document.querySelector(".sidebar-scroll")?.scrollTop ?? -1);
    await list.hover();
    await page.mouse.wheel(0, 700);
    await sleep(350);
    const after = await reader.evaluate(() => document.querySelector(".sidebar-scroll")?.scrollTop ?? -1);
    await sleep(2500); // longer than the 1.5s guard window
    const settled = await reader.evaluate(() => document.querySelector(".sidebar-scroll")?.scrollTop ?? -1);
    R.data.shallow = { before, after, settled };
    check("S1 shallow scroll moves and does not bounce back after 2.5s", (after - before) > 100 && Math.abs(settled - after) < 60, R.data.shallow);

    await list.hover();
    await page.mouse.wheel(0, 16000);
    await sleep(1200);
    const deep = await reader.evaluate(() => {
      const s = document.querySelector(".sidebar-scroll");
      return {
        scrollTop: Math.round(s?.scrollTop ?? -1),
        keys: [...document.querySelectorAll(".thumb")].map((e) => Number(e.dataset.key)).filter(Number.isFinite).sort((a, b) => a - b),
        active: document.querySelector('.thumb[aria-current="page"]')?.dataset.key ?? null,
      };
    });
    R.data.deep = deep;
    check("S2 deep scroll renders second-half thumbnails", deep.keys.some((k) => k >= 45), { scrollTop: deep.scrollTop, min: deep.keys[0], max: deep.keys.at(-1) });

    const pick = deep.keys[Math.floor(deep.keys.length / 2)];
    let clickResult = { pick: null, activeAfter: null, pageAfter: null, error: null };
    if (pick) {
      try {
        await reader.locator(`.thumb[data-key="${pick}"]`).click({ timeout: 2500 });
        clickResult.pick = pick;
        await sleep(700);
        clickResult.activeAfter = await reader.evaluate(() => document.querySelector('.thumb[aria-current="page"]')?.dataset.key ?? null);
        clickResult.pageAfter = await reader.evaluate(() => document.querySelector(".app")?.dataset.page ?? null);
      } catch (e) { clickResult.error = String(e).slice(0, 160); }
    }
    R.data.deepClick = clickResult;
    check("S3 clicking a deep thumbnail sets it active", !!pick && String(clickResult.activeAfter) === String(pick), clickResult);

    // Guard-window-outside auto reveal: park the list at the top, wait past 1.5s,
    // then change the reader page by keyboard; the active thumb must be revealed.
    await list.hover();
    await page.mouse.wheel(0, -30000);
    await sleep(400);
    const parked = await reader.evaluate(() => Math.round(document.querySelector(".sidebar-scroll")?.scrollTop ?? -1));
    await sleep(1800);
    await reader.locator("body").click({ position: { x: 4, y: 4 } });
    // The renderer exposes the active page via aria-current, not .app dataset.page.
    const pageBefore = await reader.evaluate(() => document.querySelector('.thumb[aria-current="page"]')?.dataset.key ?? null);
    let navKey = null, pageAfterNav = pageBefore;
    for (const k of ["PageDown", "ArrowRight", " "]) {
      await page.keyboard.press(k);
      await sleep(350);
      pageAfterNav = await reader.evaluate(() => document.querySelector('.thumb[aria-current="page"]')?.dataset.key ?? null);
      if (pageAfterNav !== pageBefore) { navKey = k; break; }
    }
    await sleep(800);
    const revealed = await reader.evaluate(() => Math.round(document.querySelector(".sidebar-scroll")?.scrollTop ?? -1));
    R.data.autoReveal = { parked, pageBefore, pageAfterNav, navKey, revealed, active: await reader.evaluate(() => document.querySelector('.thumb[aria-current="page"]')?.dataset.key ?? null) };
    check("S4 programmatic auto-reveal still works outside the 1.5s guard", !!navKey && revealed > parked + 100, R.data.autoReveal);
    await page.screenshot({ path: `${OUT}/sidebar.png`, timeout: 8000 }).catch(() => {});
  }

  // ================= SINGLE CLICK INTO LEFT PANEL / DRAG EXCLUSION =================
  if (MODE === "word" || MODE === "dockfloat") {
    // Locate clickable English words whose caret resolves inside the text layer.
    const candidates = await reader.evaluate(() => {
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
          s.setAttribute("data-qa-idx", String(out.length));
          out.push({ text, x: Math.round(x), y: Math.round(y) });
        }
      }
      return out.slice(0, 10);
    });
    R.data.candidates = candidates;
    check("W0 usable text-layer words found", candidates.length >= 4, candidates.slice(0, 6));

    const readCard = () => reader.evaluate(() => {
      const any = document.querySelector(".word-card");
      const inPanel = document.querySelector(".translation-panel .word-card");
      const wc = inPanel || any;
      return {
        panel: !!document.querySelector(".translation-panel"),
        anyCards: document.querySelectorAll(".word-card").length,
        dockedCards: document.querySelectorAll(".translation-panel .word-card").length,
        cls: wc?.className ?? null,
        title: wc?.querySelector(".wc-title")?.textContent?.trim() ?? null,
        meaning: wc?.querySelector(".wc-meaning")?.textContent?.trim() ?? null,
        loading: !!wc?.querySelector(".wc-muted"),
        wordLabel: document.querySelector(".translation-panel")?.getAttribute("aria-label") ?? null,
        selection: document.getSelection()?.toString().slice(0, 60) ?? "",
        collapsed: document.getSelection()?.isCollapsed ?? null,
        popover: document.querySelectorAll(".selection-popover").length,
      };
    });

    const clickWord = async (i) => {
      await reader.locator(`.textLayer span[data-qa-idx="${i}"]`).click({ timeout: 2000 });
      await sleep(800);
      return readCard();
    };

    // A) default (fresh profile) single click must dock a real definition.
    await page.keyboard.press("Escape");
    await sleep(200);
    const a = await clickWord(0);
    R.data.A_defaultClick = a;
    const dockExpected = MODE === "word" ? "side" : "float";
    const aOk = dockExpected === "side"
      ? a.dockedCards >= 1 && !!a.meaning && !a.loading
      : a.anyCards >= 1 && a.dockedCards === 0 && !!a.meaning && !a.loading;
    check(dockExpected === "side" ? "W1 default single click docks a real word card" : "F1 explicit float still floats the word card", aOk, a);

    // B) stale selection from a sentence drag must NOT deadlock the next single click.
    //    Crucially: do NOT clear the selection here — clearCards via Escape only.
    await page.keyboard.press("Escape");
    await sleep(250);
    const b0 = await reader.locator('.textLayer span[data-qa-idx="1"]').boundingBox();
    const b2 = await reader.locator('.textLayer span[data-qa-idx="2"]').boundingBox();
    let dragPoint = null, staleSel = null;
    if (b0 && b2) {
      await page.mouse.move(b0.x + b0.width / 2, b0.y + b0.height / 2);
      await page.mouse.down();
      await page.mouse.move(b2.x + b2.width / 2, b2.y + b2.height / 2, { steps: 10 });
      await page.mouse.up();
      await sleep(500);
      staleSel = await reader.evaluate(() => ({
        text: document.getSelection()?.toString().slice(0, 60) ?? "",
        collapsed: document.getSelection()?.isCollapsed ?? null,
        popover: document.querySelectorAll(".selection-popover").length,
      }));
      R.data.staleSelection = staleSel;
      const b = await clickWord(3);
      R.data.afterStaleClick = b;
      check(`W2 ${MODE === "word" ? "stale selection then click still docks a word card" : "float mode keeps working after stale selection"}`,
        dockExpected === "side"
          ? b.dockedCards >= 1 && !!b.meaning && !b.loading
          : b.anyCards >= 1 && b.dockedCards === 0 && !!b.meaning && !b.loading,
        { staleBeforeClick: staleSel, after: b });
    } else {
      check("W2 stale-selection regression", false, "no bounding boxes for drag");
    }

    // C) dragging a whole sentence must NOT be misread as a single click.
    await page.keyboard.press("Escape");
    await reader.evaluate(() => document.getSelection()?.removeAllRanges());
    await sleep(250);
    const x0 = await reader.locator('.textLayer span[data-qa-idx="0"]').boundingBox();
    const x2 = await reader.locator('.textLayer span[data-qa-idx="2"]').boundingBox();
    if (x0 && x2) {
      await page.mouse.move(x0.x + x0.width / 2, x0.y + x0.height / 2);
      await page.mouse.down();
      await page.mouse.move(x2.x + x2.width / 2, x2.y + x2.height / 2, { steps: 12 });
      await page.mouse.up();
      await sleep(700);
      const c = await readCard();
      R.data.dragOnly = c;
      check("W3 drag selection does not trigger a word card", c.anyCards === 0 && c.popover >= 1, c);
    } else {
      check("W3 drag exclusion", false, "no bounding boxes for drag");
    }
    await page.screenshot({ path: `${OUT}/${MODE}.png`, timeout: 8000 }).catch(() => {});
  }

  check("Z0 no renderer page errors", R.errors.length === 0, R.errors.slice(0, 4));
} catch (e) {
  R.errors.push(String(e?.stack || e));
  console.error("PROBE ERROR", e);
} finally {
  try { await browser?.close(); } catch {}
  try { child.kill(); } catch {}
  const failed = Object.entries(R.checks).filter(([, v]) => !v.ok).map(([k]) => k);
  R.summary = { total: Object.keys(R.checks).length, passed: Object.keys(R.checks).length - failed.length, failed };
  writeFileSync(`${OUT}/${MODE}.json`, JSON.stringify(R, null, 2));
  console.log(`\nRESULT ${MODE} ${R.summary.passed}/${R.summary.total} passed`);
  if (failed.length) process.exitCode = 1;
}

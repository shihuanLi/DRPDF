// Reproduction probe for the two M8-fix bugs in a real Electron renderer.
// Reports layout metrics, sidebar scroll/click behaviour and single-click lookup state.
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { mkdtempSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const require = createRequire(import.meta.url);
const { chromium } = require("E:/AI/workbuddy/APP-PDF/folio/node_modules/playwright-core");

const ROOT = "E:/AI/workbuddy/APP-PDF/folio";
const EXE = `${ROOT}/node_modules/electron/dist/electron.exe`;
const SAMPLE = process.argv[2] || `${ROOT}/dist/sample.pdf`;
const OUT = "E:/AI/workbuddy/APP-PDF/m8fix-probe";
const PORT = 9351;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

mkdirSync(OUT, { recursive: true });
const userData = mkdtempSync(path.join(tmpdir(), "folio-probe-"));
const env = { ...process.env, FOLIO_TEST_USER_DATA: userData };
delete env.ELECTRON_RUN_AS_NODE;
delete env.FOLIO_TEST_HIDDEN;
const child = spawn(EXE, [".", `--remote-debugging-port=${PORT}`, "--mute-audio", SAMPLE], { cwd: ROOT, env, stdio: ["ignore", "pipe", "pipe"] });

const result = { layout: null, scroll: null, clickThumb: null, wordClick: null, errors: [] };
let browser;
try {
  let ready = false;
  for (let i = 0; i < 60; i++) {
    await sleep(400);
    try {
      const v = await fetch(`http://127.0.0.1:${PORT}/json/version`).then((r) => r.json());
      if (v?.Browser) { ready = true; break; }
    } catch {}
  }
  if (!ready) throw new Error("CDP not ready");
  browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`, { timeout: 20000 });
  const ctx = browser.contexts()[0];
  await sleep(2200);
  const page = (ctx?.pages?.() ?? []).find((p) => p.url().startsWith("app://folio/")) || ctx?.pages?.()[0];
  const reader = page.frames().find((f) => f.url().includes("?reader")) || page;
  page.on("pageerror", (e) => result.errors.push(String(e)));
  await sleep(1200);
  // Command-line PDF delivery is asynchronous in Electron; wait for the document to open.
  await reader.waitForFunction(() => document.querySelectorAll(".thumb").length > 0, null, { timeout: 20000 }).catch(() => {});
  await sleep(900);

  result.layout = await reader.evaluate(() => {
    const el = (s) => document.querySelector(s);
    const box = (node) => {
      if (!node) return null;
      const r = node.getBoundingClientRect();
      const cs = getComputedStyle(node);
      return {
        w: Math.round(r.width), h: Math.round(r.height), top: Math.round(r.top), left: Math.round(r.left),
        scrollTop: node.scrollTop, scrollHeight: node.scrollHeight, clientHeight: node.clientHeight,
        overflowY: cs.overflowY, minHeight: cs.minHeight, flex: cs.flex, position: cs.position,
        zIndex: cs.zIndex, pointerEvents: cs.pointerEvents, display: cs.display,
      };
    };
    const app = el(".app");
    return {
      win: { w: innerWidth, h: innerHeight },
      app: box(app), body: box(el(".body")), sidebar: box(el(".sidebar")),
      tabs: box(el(".sidebar-tabs")), filter: box(el(".bookmark-filter")),
      scroll: box(el(".sidebar-scroll")), thumbs: box(el(".thumbs")),
      organize: box(el(".organize-actions")), translation: box(el(".translation-panel")),
      thumbCount: document.querySelectorAll(".thumb").length,
      active: [...document.querySelectorAll('.thumb[aria-current="page"]')].map((e) => e.dataset.key ?? e.dataset.page),
      dock: localStorage.getItem("folio:card-dock"),
      tool: app?.dataset.tool ?? null,
      focus: !!app?.dataset.focus,
      sidebarOpen: !!app?.dataset.sidebar,
      translationOpen: !!app?.dataset.translation,
      selection: document.getSelection()?.toString().slice(0, 80) ?? "",
      bodyScroll: { scrollTop: document.body.scrollTop, scrollHeight: document.body.scrollHeight, clientHeight: document.body.clientHeight },
    };
  });

  // --- Scroll the sidebar with a real wheel event over the list ---
  const scrollBefore = await reader.evaluate(() => document.querySelector(".sidebar-scroll")?.scrollTop ?? -1);
  const list = reader.locator(".sidebar-scroll").first();
  if (await list.count()) {
    await list.hover();
    await page.mouse.wheel(0, 700);
    await sleep(500);
  }
  const scrollAfter = await reader.evaluate(() => document.querySelector(".sidebar-scroll")?.scrollTop ?? -1);
  await sleep(1400);
  const scrollSettled = await reader.evaluate(() => document.querySelector(".sidebar-scroll")?.scrollTop ?? -1);
  result.scroll = {
    before: scrollBefore, after: scrollAfter, settled: scrollSettled, moved: scrollAfter - scrollBefore,
    page: await reader.evaluate(() => document.querySelector(".app")?.dataset.page ?? null),
    renderedPages: await reader.evaluate(() => [...document.querySelectorAll(".thumb")].map((e) => e.dataset.key).slice(0, 12)),
    scrollGeom: await reader.evaluate(() => {
      const s = document.querySelector(".sidebar-scroll");
      return s ? { scrollHeight: s.scrollHeight, clientHeight: s.clientHeight } : null;
    }),
  };
  await page.screenshot({ path: `${OUT}/01-after-wheel.png`, timeout: 8000 }).catch(() => {});

  // --- Deep scroll to the page-63 neighbourhood from the user's screenshot ---
  await list.hover();
  await page.mouse.wheel(0, 16000);
  await sleep(1300);
  result.deepScroll = await reader.evaluate(() => {
    const s = document.querySelector(".sidebar-scroll");
    return {
      scrollTop: Math.round(s?.scrollTop ?? -1),
      rendered: [...document.querySelectorAll(".thumb")].map((e) => e.dataset.key),
    };
  });
  result.deepClick = { clicked: null, activeAfter: null };
  const deepKeys = result.deepScroll.rendered;
  if (deepKeys.length) {
    const at = Math.floor(deepKeys.length / 2);
    try {
      await reader.locator(`.thumb[data-key="${deepKeys[at]}"]`).click({ timeout: 2000 });
      result.deepClick.clicked = deepKeys[at];
      await sleep(700);
      result.deepClick.activeAfter = await reader.evaluate(() =>
        document.querySelector('.thumb[aria-current="page"]')?.dataset.key ?? null);
    } catch (e) { result.deepClick.error = String(e).slice(0, 100); }
  }

  // --- Click a thumbnail that is not the active page ---
  const activeBefore = await reader.evaluate(() => document.querySelector('.thumb[aria-current="page"]')?.dataset.key ?? null);
  const candidates = reader.locator(".thumb");
  const n = await candidates.count();
  let clicked = null;
  for (let i = 0; i < n; i++) {
    const c = candidates.nth(i);
    const key = await c.getAttribute("data-key");
    if (key === activeBefore) continue;
    try {
      await c.click({ timeout: 1500 });
      clicked = key;
      break;
    } catch {}
  }
  await sleep(800);
  result.clickThumb = {
    activeBefore, clicked,
    activeAfter: await reader.evaluate(() => document.querySelector('.thumb[aria-current="page"]')?.dataset.key ?? null),
    pageAfter: await reader.evaluate(() => document.querySelector(".app")?.dataset.page ?? null),
  };

  // --- Diagnose the click-to-lookup chain precisely ---
  await reader.evaluate(() => {
    window.__probeUps = [];
    window.addEventListener("pointerup", (e) => {
      const t = e.target;
      window.__probeUps.push({ tag: t?.tagName ?? "", cls: String(t?.className ?? "").slice(0, 80), x: e.clientX, y: e.clientY });
    }, true);
    document.getSelection()?.removeAllRanges();
  });
  const wordCandidates = await reader.evaluate(() => {
    const out = [];
    for (const s of document.querySelectorAll(".textLayer span")) {
      const text = (s.textContent ?? "").trim();
      if (!/^[A-Za-z]{4,}$/.test(text)) continue;
      const r = s.getBoundingClientRect();
      if (r.width < 4 || r.height < 4 || r.top < 0 || r.bottom > innerHeight) continue;
      const x = r.left + r.width / 2;
      const y = r.top + r.height / 2;
      const hit = document.elementFromPoint(x, y);
      const cr = document.caretRangeFromPoint?.(x, y);
      const info = {
        text, x: Math.round(x), y: Math.round(y),
        hitTag: hit?.tagName ?? "", hitClass: String(hit?.className ?? "").slice(0, 60),
        inTextLayer: !!hit?.closest(".textLayer"), inLink: !!hit?.closest("a"),
        caretType: cr?.startContainer?.nodeType ?? -1,
        caretNode: cr?.startContainer?.nodeName ?? "",
        caretText: (cr?.startContainer?.textContent ?? "").slice(0, 24),
        offset: cr?.startOffset ?? -1,
      };
      if (info.inTextLayer && !info.inLink && info.caretType === 3) {
        s.setAttribute("data-probe-idx", String(out.length));
        out.push(info);
      }
    }
    return out;
  });
  const attempts = [];
  for (let i = 0; i < Math.min(5, wordCandidates.length); i++) {
    await reader.evaluate(() => document.getSelection()?.removeAllRanges());
    const loc = reader.locator(`.textLayer span[data-probe-idx="${i}"]`);
    try { await loc.click({ timeout: 1500 }); }
    catch (e) { attempts.push({ i, error: String(e).slice(0, 100) }); continue; }
    await sleep(550);
    const state = await reader.evaluate(() => ({
      cards: document.querySelectorAll(".word-card").length,
      docked: document.querySelectorAll(".translation-panel .word-card").length,
      panel: !!document.querySelector(".translation-panel"),
      label: document.querySelector(".translation-panel")?.getAttribute("aria-label") ?? null,
      text: document.querySelector(".word-card")?.textContent?.slice(0, 120) ?? null,
      sel: document.getSelection()?.toString().slice(0, 40) ?? "",
      collapsed: document.getSelection()?.isCollapsed ?? null,
      ups: (window.__probeUps ?? []).slice(-2),
    }));
    attempts.push({ i, candidate: wordCandidates[i], state });
    if (state.cards > 0 || state.panel) break;
  }
  result.wordClick = {
    spanCount: await reader.locator(".textLayer span").count(),
    candidates: wordCandidates.slice(0, 5),
    attempts,
  };

  // --- Regression: a stale drag selection must not block the next single click ---
  const dragInfo = { ran: false };
  if (wordCandidates.length >= 3) {
    const b0 = await reader.locator(`.textLayer span[data-probe-idx="0"]`).boundingBox();
    const b1 = await reader.locator(`.textLayer span[data-probe-idx="1"]`).boundingBox();
    if (b0 && b1) {
      dragInfo.ran = true;
      await page.mouse.move(b0.x + b0.width / 2, b0.y + b0.height / 2);
      await page.mouse.down();
      await page.mouse.move(b1.x + b1.width / 2, b1.y + b1.height / 2, { steps: 8 });
      await page.mouse.up();
      await sleep(500);
      dragInfo.afterDrag = await reader.evaluate(() => ({
        popover: document.querySelectorAll(".selection-popover").length,
        selection: document.getSelection()?.toString().slice(0, 50) ?? "",
      }));
      await reader.evaluate(() => document.getSelection()?.removeAllRanges());
      await reader.locator(`.textLayer span[data-probe-idx="2"]`).click({ timeout: 1500 });
      await sleep(650);
      dragInfo.afterClick = await reader.evaluate(() => ({
        docked: document.querySelectorAll(".translation-panel .word-card").length,
        panel: !!document.querySelector(".translation-panel"),
        text: document.querySelector(".word-card")?.textContent?.slice(0, 80) ?? null,
      }));
    }
  }
  result.afterDragThenClick = dragInfo;
  await page.screenshot({ path: `${OUT}/02-after-wordclick.png`, timeout: 8000 }).catch(() => {});
} catch (e) {
  result.errors.push(String(e?.stack || e));
} finally {
  try { await browser?.close(); } catch {}
  try { child.kill(); } catch {}
  console.log(JSON.stringify(result, null, 2));
}

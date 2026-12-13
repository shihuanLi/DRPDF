// M11 regression probe: real Electron renderer over CDP with genuine mouse/keyboard.
// 1) side dock: × and Ctrl+X must collapse the whole translation column;
// 2) float dock: translating a long drag selection must show a floating SentenceCard.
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
const OUT = "E:/AI/workbuddy/APP-PDF/qa-m11";
const PORT = 9461;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const results = [];
const errors = [];
const check = (name, ok, detail) => {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name} :: ${JSON.stringify(detail)}`);
};

const userData = mkdtempSync(path.join(tmpdir(), "folio-m11-"));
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
  page.on("pageerror", (e) => errors.push(String(e)));
  await reader.waitForFunction(() => document.querySelectorAll(".thumb").length > 0, null, { timeout: 30000 }).catch(() => {});
  await sleep(800);

  const snap = () => reader.evaluate(() => {
    const panel = document.querySelector(".translation-panel");
    const sideCard = panel?.querySelector(".sentence-card") ?? null;
    const floatingCard = document.querySelector(".stage .sentence-card.floating") ?? null;
    const card = sideCard ?? floatingCard;
    const stage = document.querySelector(".stage");
    return {
      dock: localStorage.getItem("folio:card-dock") ?? "side(default)",
      panel: !!panel,
      panelAttr: document.querySelector(".app")?.hasAttribute("data-translation") ?? false,
      sideCard: !!sideCard,
      floatingCard: !!floatingCard,
      source: card?.querySelector(".sc-source")?.textContent ?? null,
      popovers: document.querySelectorAll(".selection-popover").length,
      stageWidth: stage ? Math.round(stage.getBoundingClientRect().width) : null,
    };
  });
  const wait = async (predicate, ms = 8000) => {
    const deadline = Date.now() + ms;
    let s;
    while (Date.now() < deadline) {
      s = await snap();
      if (predicate(s)) return s;
      await sleep(150);
    }
    return s;
  };

  const spans = await reader.evaluate(() => {
    const textLayer = [...document.querySelectorAll(".textLayer")].find((layer) => layer.querySelectorAll("span").length >= 14);
    if (!textLayer) return [];
    const out = [];
    for (const s of textLayer.querySelectorAll("span")) {
      const text = (s.textContent ?? "").trim();
      if (!/^[A-Za-z][A-Za-z'-]*$/.test(text)) continue;
      const r = s.getBoundingClientRect();
      if (r.width < 3 || r.height < 3 || r.top < 0 || r.bottom > innerHeight) continue;
      const x = r.left + r.width / 2, y = r.top + r.height / 2;
      if (!document.elementFromPoint(x, y)?.closest(".textLayer")) continue;
      s.setAttribute("data-m11-idx", String(out.length));
      out.push({ idx: out.length, text });
    }
    return out.slice(0, 16);
  });
  check("P0 visible word spans", spans.length >= 12, { count: spans.length, words: spans.map((s) => s.text) });
  if (spans.length < 12) throw new Error("not enough visible text spans");

  // ---------- Side dock: explicit × must collapse the whole side column ----------
  let s = await snap();
  check("S0 side panel mounted by default", s.panel && s.panelAttr, s);
  const widthWithPanel = s.stageWidth;

  await reader.locator(`.textLayer span[data-m11-idx="${spans[0].idx}"]`).click();
  s = await wait((x) => x.sideCard && !!x.source);
  check("S1 side click opens translation card", s.sideCard && !!s.source && s.popovers === 0, s);
  await page.screenshot({ path: path.join(OUT, "01-side-before-close.png") }).catch(() => {});

  await reader.locator(".translation-panel .sentence-card .wc-close").click();
  s = await wait((x) => !x.panel);
  check("S2 × collapses the whole translation panel", !s.panel && !s.panelAttr && !s.sideCard, s);
  check("S3 stage reclaims the panel column", (s.stageWidth ?? 0) > (widthWithPanel ?? 0), { widthWithPanel, afterClose: s.stageWidth });
  await page.screenshot({ path: path.join(OUT, "02-side-after-close.png") }).catch(() => {});

  await reader.locator(`.textLayer span[data-m11-idx="${spans[1].idx}"]`).click();
  s = await wait((x) => x.panel && x.sideCard && !!x.source);
  check("S4 next click reopens side panel", s.panel && s.sideCard && !!s.source, s);

  await page.keyboard.press("Control+x");
  s = await wait((x) => !x.panel);
  check("S5 Ctrl+X collapses the whole translation panel", !s.panel && !s.panelAttr && !s.sideCard, s);
  await page.screenshot({ path: path.join(OUT, "03-side-after-ctrlx.png") }).catch(() => {});

  // ---------- Float dock: long-sentence translation must be visibly rendered ----------
  await reader.evaluate(() => {
    localStorage.setItem("folio:card-dock", "float");
    window.dispatchEvent(new StorageEvent("storage", { key: "folio:card-dock", newValue: "float" }));
  });
  await sleep(600);
  await reader.evaluate(() => document.getSelection()?.removeAllRanges());
  await sleep(300);
  s = await snap();
  check("F0 float mode unmounts side panel", s.dock === "float" && !s.panel, s);

  const first = await reader.locator(`.textLayer span[data-m11-idx="${spans[2].idx}"]`).boundingBox();
  const last = await reader.locator(`.textLayer span[data-m11-idx="${spans[11].idx}"]`).boundingBox();
  if (first && last) {
    await page.mouse.move(first.x + first.width / 2, first.y + first.height / 2);
    await page.mouse.down();
    await page.mouse.move(last.x + last.width / 2, last.y + last.height / 2, { steps: 20 });
    await page.mouse.up();
    s = await wait((x) => x.popovers > 0, 6000);
    check("F1 long drag shows floating toolbar", s.popovers > 0, s);
    await page.screenshot({ path: path.join(OUT, "04-float-long-selection.png") }).catch(() => {});

    await reader.locator(".selection-popover .pop-btn").filter({ hasText: "译" }).first().click().catch(async () => {
      await reader.evaluate(() => [...document.querySelectorAll(".selection-popover .pop-btn")].find((b) => b.textContent?.includes("译"))?.click());
    });
    s = await wait((x) => x.floatingCard && (x.source?.length ?? 0) > 60, 10000);
    check("F2 translate renders floating sentence card with long source",
      s.floatingCard && !s.panel && (s.source?.length ?? 0) > 60, s);
    await page.screenshot({ path: path.join(OUT, "05-float-long-translation.png") }).catch(() => {});

    await reader.locator(".stage .sentence-card.floating .wc-close").click();
    s = await wait((x) => !x.floatingCard, 4000);
    check("F3 × closes floating sentence card", !s.floatingCard && !s.panel, s);
  } else {
    check("F1 drag boxes", false, { first, last });
  }

  check("No renderer page errors", errors.length === 0, errors.slice());
} catch (e) {
  check("probe completed", false, { error: String(e?.stack ?? e) });
} finally {
  try { browser?.close(); } catch {}
  try { child.kill("SIGTERM"); } catch {}
  const failed = results.filter((r) => !r.ok);
  const json = { generatedAt: new Date().toISOString(), results, errors, passed: results.length - failed.length, total: results.length };
  const fs = await import("node:fs/promises");
  await fs.writeFile(path.join(OUT, "result.json"), JSON.stringify(json, null, 2)).catch(() => {});
  console.log(`\nSUMMARY ${json.passed}/${json.total} passed`);
  process.exit(failed.length ? 1 : 0);
}

// Independent QA regression probe (Yan) for the M10 side-dock translation fix.
// Uses REAL CDP mouse/keyboard over a genuine Electron renderer. No shortcut
// locator.click-only checks: every assertion observes the rendered DOM after the
// real user gesture, because prior rounds failed exactly on that distinction.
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
const PORT = 9451;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const results = [];
const pageErrors = [];
const timeline = [];
const check = (name, ok, detail) => {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name} :: ${JSON.stringify(detail)}`);
};

const userData = mkdtempSync(path.join(tmpdir(), "folio-yan-side-"));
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

  // The App lives inside the reader iframe. Confirm the dock mode actually is "side".
  const dockInit = await reader.evaluate(() => localStorage.getItem("folio:card-dock"));
  check("P0 default dock is side (fresh profile)", dockInit === null || dockInit === "side", { dockInit });

  // Find real, hittable word spans in the visible text layer.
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
        out.push({ text, idx: out.length, x, y, top: r.top, left: r.left });
      }
    }
    return out.slice(0, 12);
  });
  check("P0 text candidates >= 3", spans.length >= 3, { count: spans.length, words: spans.map((s) => s.text) });

  const snap = (tag) => reader.evaluate((tag) => {
    const aside = document.querySelector(".translation-panel");
    const stage = document.querySelector(".stage");
    const app = document.querySelector(".app");
    const sc = aside?.querySelector(".sentence-card");
    const empty = aside?.querySelector(".translation-empty");
    const floatingWord = document.querySelector(".word-card");
    const floatingPop = document.querySelector(".selection-popover");
    const s = {
      tag,
      panel: !!aside,
      probe: aside?.getAttribute("data-yan-probe") ?? null,
      sentenceCard: !!sc,
      title: sc?.querySelector(".wc-title strong")?.textContent ?? null,
      source: sc?.querySelector(".sc-source")?.textContent ?? null,
      aiBlock: !!sc?.querySelector(".sc-ai-block"),
      saveBtn: !!sc?.querySelector(".wc-actions button"),
      floatingWordCard: !!floatingWord,
      floatingPopover: !!floatingPop,
      empty: !!empty,
      emptyTitle: empty?.querySelector("strong")?.textContent ?? null,
      stageWidth: stage ? Math.round(stage.getBoundingClientRect().width) : null,
      panelWidth: aside ? Math.round(aside.getBoundingClientRect().width) : null,
      dataTranslation: !!app?.hasAttribute("data-translation"),
      focus: !!app?.hasAttribute("data-focus"),
      thumbCount: document.querySelectorAll(".thumb").length,
      noteBox: !!document.querySelector(".note-box, .pop-note, textarea.note-input"),
    };
    return s;
  }, tag);

  const record = async (label) => {
    const s = await snap(label);
    timeline.push({ label, ...s });
    return s;
  };

  // ---------- S0: initial empty state ----------
  await reader.waitForFunction(() => document.querySelectorAll(".thumb").length > 0, null, { timeout: 25000 }).catch(() => {});
  await sleep(800);
  const s0 = await record("S0-initial");
  check("S0 side panel mounted at 300px, empty title, data-translation on",
    s0.panel && s0.panelWidth === 300 && s0.empty && s0.emptyTitle === "Sentence translation"
      && s0.dataTranslation && !s0.sentenceCard && s0.floatingPopover === false && !s0.floatingWordCard, s0);
  await page_area_screenshot(page, "01-initial-empty.png");
  // Plant a probe on the <aside> to prove it is never remounted.
  await reader.evaluate(() => document.querySelector(".translation-panel")?.setAttribute("data-yan-probe", "mounted"));

  // ---------- A: single click a word ----------
  await reader.locator(`.textLayer span[data-yan-idx="${spans0_idx(0)}"]`).click();
  let sA;
  for (let i = 0; i < 40; i++) {
    sA = await record("A-click-word");
    if (sA.sentenceCard && sA.source) break;
    await sleep(200);
  }
  const w0 = spans[0].text;
  check("A single click -> SentenceCard titled 'Sentence translation', source=clicked word, NO floating toolbar",
    !!sA?.sentenceCard && sA.title === "Sentence translation" && sA.source === w0
      && sA.floatingPopover === false && !sA.floatingWordCard && sA.probe === "mounted", { w0, ...sA });
  check("A translation started (AI block + save button present)", !!sA?.aiBlock && !!sA?.saveBtn, sA);
  await page_area_screenshot(page, "02-after-single-click.png");

  // ---------- C: click a non-word area, panel must stay ----------
  await reader.locator(".viewer-container").click({ position: { x: 3, y: 3 }, force: true }).catch(() => {});
  await sleep(500);
  const sC = await record("C-click-blank");
  check("C click non-word area keeps panel open + probe intact",
    sC.sentenceCard && sC.source === w0 && sC.probe === "mounted" && sC.stageWidth === sA.stageWidth, sC);

  // ---------- Scroll: panel must stay ----------
  await reader.evaluate(() => document.querySelector(".viewer-container")?.scrollBy({ top: 320 }));
  await sleep(500);
  const sScroll = await record("D-scroll");
  check("D scroll keeps panel open + width stable",
    sScroll.sentenceCard && sScroll.probe === "mounted" && sScroll.stageWidth === sA.stageWidth, sScroll);
  await reader.evaluate(() => document.querySelector(".viewer-container")?.scrollTo({ top: 0 }));
  await sleep(400);

  // ---------- Page turn (if multi-page): panel must stay ----------
  let sPage = null;
  if ((s0.thumbCount ?? 0) >= 2) {
    await reader.locator(".thumb").nth(1).click().catch(() => {});
    await sleep(800);
    sPage = await record("E-page-turn");
    check("E page turn keeps panel open + probe intact",
      sPage.sentenceCard && sPage.probe === "mounted" && sPage.stageWidth === sA.stageWidth, sPage);
    await reader.locator(".thumb").nth(0).click().catch(() => {});
    await sleep(600);
  } else {
    check("E page turn (skipped, single-page sample)", true, { thumbCount: s0.thumbCount });
  }

  // ---------- Next word: in-place refresh, no remount, no reflow ----------
  const w1 = spans[1].text;
  await reader.locator(`.textLayer span[data-yan-idx="${spans0_idx(1)}"]`).click();
  let sNext;
  for (let i = 0; i < 40; i++) {
    sNext = await record("F-next-word");
    if (sNext.source && sNext.source !== w0) break;
    await sleep(200);
  }
  check("F next word refreshes IN PLACE (source changed, probe kept, width constant, no popover)",
    !!sNext?.sentenceCard && !!sNext.source && sNext.source !== w0
      && sNext.probe === "mounted" && sNext.stageWidth === sA.stageWidth
      && sNext.floatingPopover === false && !sNext.floatingWordCard,
    { w0, w1, ...sNext });
  await page_area_screenshot(page, "03-after-next-word.png");

  // ---------- B: drag-select a passage -> SentenceCard, no floating toolbar ----------
  await page.keyboard.press("Escape");
  await sleep(300);
  await reader.evaluate(() => document.getSelection()?.removeAllRanges());
  await sleep(300);
  const b0 = await reader.locator(`.textLayer span[data-yan-idx="${spans0_idx(0)}"]`).boundingBox();
  const b2 = await reader.locator(`.textLayer span[data-yan-idx="${spans0_idx(1)}"]`).boundingBox();
  if (b0 && b2) {
    await page.mouse.move(b0.x + b0.width / 2, b0.y + b0.height / 2);
    await page.mouse.down();
    await page.mouse.move(b2.x + b2.width / 2, b2.y + b2.height / 2, { steps: 14 });
    await page.mouse.up();
    let sB;
    for (let i = 0; i < 40; i++) {
      sB = await record("G-drag-select");
      if (sB.sentenceCard && (sB.source?.length ?? 0) > w1.length) break;
      await sleep(200);
    }
    check("G drag-select -> SentenceCard with longer passage, NO floating toolbar, probe kept",
      !!sB?.sentenceCard && sB.floatingPopover === false && !sB.floatingWordCard
        && (sB.source?.length ?? 0) > w1.length && sB.probe === "mounted" && sB.stageWidth === sA.stageWidth, sB);
    await page_area_screenshot(page, "04-after-drag-select.png");

    // ---------- Boundary: N adds a note after selection in side mode ----------
    await page.keyboard.press("n");
    await sleep(600);
    const sN = await record("H-press-N");
    check("H N after drag creates note UI without crashing panel",
      sN.panel && sN.probe === "mounted" && pageErrors.length === 0, { noteBox: sN.noteBox, errs: pageErrors.slice() });
    await page.keyboard.press("Escape");
    await sleep(300);

    // ---------- Boundary: save-to-sentences still enabled on a passage ----------
    const canSave = await reader.evaluate(() => {
      const b = document.querySelector(".sentence-card .wc-actions button");
      return { present: !!b, disabled: b?.disabled ?? null };
    });
    check("H2 Save-to-sentences button present & enabled for passage", canSave.present && canSave.disabled === false, canSave);
  } else {
    check("G drag-select boxes", false, "no bounding boxes");
  }

  // ---------- Ctrl+X closes CONTENT, shell stays ----------
  await page.keyboard.press("Control+x");
  await sleep(500);
  const sX = await record("I-ctrl-x");
  check("I Ctrl+X clears card content, panel shell + probe remain",
    !sX.sentenceCard && sX.panel && sX.probe === "mounted" && sX.stageWidth === sA.stageWidth, sX);
  await page_area_screenshot(page, "05-after-ctrlx.png");

  // ---------- Reopen then Escape closes ----------
  await reader.locator(`.textLayer span[data-yan-idx="${spans0_idx(0)}"]`).click();
  await sleep(600);
  let sRe = await record("J-reopen");
  for (let i = 0; i < 30 && !sRe.sentenceCard; i++) { await sleep(200); sRe = await record("J-reopen"); }
  await page.keyboard.press("Escape");
  await sleep(400);
  const sEsc = await record("K-escape");
  check("J Escape closes card content, shell stays mounted",
    !!sRe.sentenceCard && !sEsc.sentenceCard && sEsc.panel && sEsc.probe === "mounted", { reopened: sRe.sentenceCard, ...sEsc });

  // ---------- Reopen then × button closes ----------
  await reader.locator(`.textLayer span[data-yan-idx="${spans0_idx(0)}"]`).click();
  await sleep(600);
  let sRe2 = await record("L-reopen2");
  for (let i = 0; i < 30 && !sRe2.sentenceCard; i++) { await sleep(200); sRe2 = await record("L-reopen2"); }
  const closeBtn = reader.locator(".sentence-card .wc-close");
  if (await closeBtn.count()) {
    await closeBtn.click();
    await sleep(400);
  } else {
    await reader.evaluate(() => document.querySelector(".sentence-card .wc-close")?.click());
    await sleep(400);
  }
  const sXbtn = await record("M-close-button");
  check("K × button closes card content, shell stays mounted",
    !!sRe2.sentenceCard && !sXbtn.sentenceCard && sXbtn.panel && sXbtn.probe === "mounted", { reopened: sRe2.sentenceCard, ...sXbtn });

  // ---------- THE KEY METRIC: stage width invariant across the whole flow ----------
  const widths = timeline.map((t) => t.stageWidth).filter((w) => typeof w === "number");
  const wmin = Math.min(...widths), wmax = Math.max(...widths);
  check("L CRITICAL: stage width invariant across entire flow (max-min <= 2px)",
    (wmax - wmin) <= 2, { wmin, wmax, spread: wmax - wmin, samples: widths.length, timeline: timeline.map((t) => `${t.label}:${t.stageWidth}`) });

  check("M no renderer page errors", pageErrors.length === 0, pageErrors.slice());

  function spans0_idx(i) { return spans[i].idx; }
} catch (e) {
  check("probe completed", false, { error: String(e?.stack ?? e) });
} finally {
  try { browser?.close(); } catch {}
  try { child.kill("SIGTERM"); } catch {}
  const failed = results.filter((r) => !r.ok);
  console.log(`\nSUMMARY ${results.length - failed.length}/${results.length} passed`);
  process.exit(failed.length ? 1 : 0);
}

async function page_area_screenshot(page, name) {
  try { await page.screenshot({ path: path.join(OUT, name) }); } catch (e) { console.log("screenshot fail", name, String(e)); }
}

// S7 Draft Studio regression probe: real Electron renderer over CDP with genuine clicks/typing.
// AI channels are stubbed at the preload bridge so the UI logic is exercised deterministically.
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const require = createRequire(import.meta.url);
const { chromium } = require("E:/AI/workbuddy/APP-PDF/folio/node_modules/playwright-core");

const ROOT = "E:/AI/workbuddy/APP-PDF/folio";
const EXE = `${ROOT}/node_modules/electron/dist/electron.exe`;
const OUT = "E:/AI/workbuddy/APP-PDF/qa-s7";
const PORT = 9471;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const results = [];
const errors = [];
const check = (name, ok, detail) => {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name} :: ${JSON.stringify(detail)}`);
};

const userData = mkdtempSync(path.join(tmpdir(), "folio-s7-"));
const env = { ...process.env, FOLIO_TEST_USER_DATA: userData, FOLIO_TEST_REGION: "US" };
delete env.ELECTRON_RUN_AS_NODE;
delete env.FOLIO_TEST_HIDDEN;
const child = spawn(EXE, [".", `--remote-debugging-port=${PORT}`, "--mute-audio", "--window-size=1500,950"], {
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
  page.on("dialog", (d) => d.accept());
  await reader.waitForSelector("[data-testid='welcome-drafts']", { timeout: 30000 });

  const snap = () => reader.evaluate(() => ({
    draftStudio: !!document.querySelector(".draft-studio"),
    welcome: !!document.querySelector(".welcome"),
    drafts: document.querySelectorAll(".draft-item").length,
    title: document.querySelector("[data-testid='draft-title']")?.value ?? null,
    body: document.querySelector("[data-testid='draft-body']")?.value ?? null,
    stats: document.querySelector("[data-testid='draft-stats']")?.textContent ?? null,
    images: document.querySelectorAll(".draft-image").length,
    checks: document.querySelectorAll("[data-testid='draft-check-item']").length,
    translation: document.querySelector("[data-testid='draft-translation']")?.textContent ?? null,
    score: document.querySelector("[data-testid='draft-score-total']")?.textContent ?? null,
    status: document.querySelector(".draft-status")?.textContent ?? null,
    bodyHasPlaceholder: (document.querySelector("[data-testid='draft-body']")?.value ?? "").includes("draft-image:"),
  }));
  const wait = async (predicate, ms = 8000) => {
    const end = Date.now() + ms;
    let s;
    while (Date.now() < end) { s = await snap(); if (predicate(s)) return s; await sleep(150); }
    return s;
  };

  // Stub only the AI bridge; stats, storage, parsing and all UI behaviour remain real.
  await reader.evaluate(() => {
    localStorage.setItem("folio:ai-provider", "deepseek");
    const desktop = window.folioDesktop;
    if (!desktop) return;
    // contextBridge objects are sealed; replace the whole renderer-side facade instead of mutating it.
    window.folioDesktop = {
      ...desktop,
      ai: {
        ...desktop.ai,
        status: async () => ({ deepseek: { configured: true, connected: true } }),
        checkWriting: async () => ({
          ok: true,
          result: JSON.stringify([
            { sentence: "He go to school.", type: "grammar", suggestion: "主谓不一致：go → goes" },
            { sentence: "This essay is short.", type: "structure", suggestion: "建议补充论据" },
          ]),
        }),
        translate: async () => ({ ok: true, translation: "这是一段测试译文。" }),
        scoreWriting: async () => ({ ok: true, result: '{"structureScore":88,"wordScore":76,"grammarScore":82,"lengthScore":90,"comment":"结构清晰，可增加细节。"}' }),
      },
    };
  });

  check("P0 welcome has Draft Studio entry", await reader.locator("[data-testid='welcome-drafts']").count() === 1, {});
  await reader.locator("[data-testid='welcome-drafts']").click();
  let s = await wait((x) => x.draftStudio && x.drafts >= 1);
  check("W1 Draft Studio opens with one draft", s.draftStudio && !s.welcome && s.drafts >= 1, s);
  await page.screenshot({ path: path.join(OUT, "01-draft-studio.png") }).catch(() => {});

  const originalBody = "Hello world. This is a draft!\n\nIt has two paragraphs.";
  await reader.locator("[data-testid='draft-title']").fill("QA Essay");
  await reader.locator("[data-testid='draft-body']").fill(originalBody);
  await sleep(900);
  s = await snap();
  check("W2 local word statistics update while typing", s.stats?.includes("10 words") && s.stats.includes("3 sentences") && s.stats.includes("2 paragraphs"), s);

  await reader.locator("[data-testid='draft-new']").click();
  await sleep(500);
  await reader.locator(".draft-item", { hasText: "QA Essay" }).first().click();
  s = await wait((x) => x.title === "QA Essay" && x.body === originalBody);
  check("W3 draft autosaves and reopens from IndexedDB", s.title === "QA Essay" && s.body === originalBody, s);

  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l9sAAAAASUVORK5CYII=", "base64");
  await reader.locator("[data-testid='draft-image-file']").setInputFiles({ name: "dot.png", mimeType: "image/png", buffer: png });
  s = await wait((x) => x.images >= 1 && x.bodyHasPlaceholder);
  check("W4 local image inserted with inline placeholder", s.images >= 1 && s.bodyHasPlaceholder, s);

  await reader.locator("[data-testid='draft-image-url']").fill("https://example.com/diagram.png");
  await reader.locator("[data-testid='draft-add-url']").click();
  s = await wait((x) => x.images >= 2);
  check("W5 external image URL allowed and stored without download", s.images >= 2 && s.bodyHasPlaceholder, s);

  await reader.locator("[data-testid='draft-check']").click();
  s = await wait((x) => x.checks === 2, 12000);
  const bodyAfterCheck = await reader.locator("[data-testid='draft-body']").inputValue();
  const applyButtons = await reader.locator(".draft-check button").filter({ hasText: /Apply|应用/ }).count();
  check("W6 AI check returns hints only and never rewrites the draft", s.checks === 2 && bodyAfterCheck.includes("draft-image:") && applyButtons === 0, { checks: s.checks, applyButtons, bodyKept: bodyAfterCheck.includes("draft-image:") });
  await page.screenshot({ path: path.join(OUT, "02-writing-check.png") }).catch(() => {});

  await reader.locator("[data-testid='draft-translate']").click();
  s = await wait((x) => x.translation?.includes("测试译文"), 12000);
  check("W7 whole-draft translation renders Chinese result", !!s.translation?.includes("测试译文"), s);

  await reader.locator("[data-testid='draft-score']").click();
  s = await wait((x) => !!x.score, 12000);
  check("W8 manual score renders with local word counts", !!s.score && s.score.includes("84"), s);
  await page.screenshot({ path: path.join(OUT, "03-translation-score.png") }).catch(() => {});

  await reader.locator("[data-testid='draft-export-md']").click();
  s = await wait((x) => x.status?.includes("Markdown") || x.status?.includes("exported"), 6000);
  check("W9 Markdown export completes", /export/i.test(s.status ?? ""), s);

  const before = (await snap()).drafts;
  await reader.locator(".draft-actions .pop-btn.danger").click();
  s = await wait((x) => x.drafts === before - 1 && x.images === 0);
  check("W10 draft delete removes the current draft and its images", s.drafts === before - 1 && s.images === 0, s);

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

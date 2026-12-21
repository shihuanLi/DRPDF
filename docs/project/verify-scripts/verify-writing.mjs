// M13 writing spelling/tense hint regression: real Electron renderer over CDP.
// Stubs the AI check channel at the preload bridge so the hint types are deterministic.
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const require = createRequire(import.meta.url);
const { chromium } = require("E:/AI/workbuddy/APP-PDF/folio/node_modules/playwright-core");

const ROOT = "E:/AI/workbuddy/APP-PDF/folio";
const EXE = `${ROOT}/node_modules/electron/dist/electron.exe`;
const OUT = "E:/AI/workbuddy/APP-PDF/qa-m13";
const PORT = 9492;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const results = [];
const errors = [];
const check = (name, ok, detail) => {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name} :: ${JSON.stringify(detail)}`);
};

const userData = mkdtempSync(path.join(tmpdir(), "folio-m13w-"));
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

  // Stub AI at the preload bridge (contextBridge object is sealed; replace whole object).
  await reader.evaluate(() => {
    const orig = window.folioDesktop;
    window.folioDesktop = {
      ...orig,
      ai: {
        ...(orig?.ai || {}),
        status: async () => ({ deepseek: { configured: true, connected: true } }),
        checkWriting: async () => ({
          ok: true,
          result: JSON.stringify([
            { sentence: "I recieve your letter.", type: "spelling", suggestion: "拼写错误：recieve 应为 receive" },
            { sentence: "He go to school yesterday.", type: "tense", suggestion: "时态错误：go 应为 went（一般过去时）" },
          ]),
        }),
      },
    };
    localStorage.setItem("folio:ai-provider", "deepseek");
    localStorage.setItem("folio:locale", "zh");
    window.dispatchEvent(new Event("folio:locale-changed"));
  });

  await reader.waitForSelector("[data-testid='welcome-drafts']", { timeout: 30000 });
  await reader.click("[data-testid='welcome-drafts']");
  await sleep(400);
  // Create a draft if none, then type text.
  const draft = reader.locator(".draft-item").first();
  if (await draft.count()) await draft.click();
  else await reader.click("[data-testid='draft-new']").catch(() => {});
  await sleep(300);
  await reader.fill("[data-testid='draft-body']", "I recieve your letter. He go to school yesterday.");
  await sleep(700);

  // Click Check writing.
  await reader.click("[data-testid='draft-check']").catch(async () => {
    await reader.getByText("检查写作", { exact: false }).first().click();
  });
  await sleep(1500);

  const snap = await reader.evaluate(() => ({
    checks: [...document.querySelectorAll("[data-testid='draft-check-item']")].map((e) => ({
      text: e.textContent,
      tag: e.querySelector(".draft-tag")?.className,
      tagText: e.querySelector(".draft-tag")?.textContent,
    })),
    status: document.querySelector(".draft-status")?.textContent || "",
    body: document.querySelector("[data-testid='draft-body']")?.value || "",
  }));

  check("two hints returned", snap.checks.length === 2, { count: snap.checks.length });
  const tags = snap.checks.map((c) => c.tagText);
  check("spelling tag shown", tags.some((x) => /拼写/.test(x || "")), { tags });
  check("tense tag shown", tags.some((x) => /时态/.test(x || "")), { tags });
  check("correct spelling in suggestion", snap.checks.some((c) => (c.text || "").includes("receive")), { texts: snap.checks.map((c) => c.text) });
  check("correct tense in suggestion", snap.checks.some((c) => (c.text || "").includes("went")), { texts: snap.checks.map((c) => c.text) });
  check("spelling css class", snap.checks.some((c) => /spelling/.test(c.tag || "")), { tags: snap.checks.map((c) => c.tag) });
  check("tense css class", snap.checks.some((c) => /tense/.test(c.tag || "")), { tags: snap.checks.map((c) => c.tag) });
  // FR-46: hints only, body unchanged, no apply button.
  check("body not rewritten", snap.body === "I recieve your letter. He go to school yesterday.", { body: snap.body });
  const hasApply = await reader.evaluate(() => [...document.querySelectorAll("button")].some((b) => /应用|替换|apply|replace/i.test(b.textContent || "")));
  check("no apply/replace button", !hasApply, { hasApply });
  check("no renderer page errors", errors.length === 0, { errors: errors.slice(0, 5) });

  await page.screenshot({ path: `${OUT}/02-writing-spelling-tense.png` }).catch(() => {});
} catch (e) {
  check("probe completed without exception", false, { error: String(e) });
} finally {
  try { browser?.close(); } catch {}
  try { child.kill("SIGKILL"); } catch {}
  const pass = results.filter((r) => r.ok).length;
  writeFileSync(`${OUT}/writing-result.json`, JSON.stringify({ pass, total: results.length, results, errors }, null, 2));
  console.log(`\nRESULT ${pass}/${results.length}`);
  process.exit(pass === results.length ? 0 : 1);
}

// M13 Chinese-localization regression probe: real Electron renderer over CDP.
// Verifies settings/dialogs/welcome show Chinese under zh locale, updater summary
// is localized, and the renderer mirrors locale to the main process for native dialogs.
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { mkdtempSync, readFileSync, existsSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const require = createRequire(import.meta.url);
const { chromium } = require("E:/AI/workbuddy/APP-PDF/folio/node_modules/playwright-core");

const ROOT = "E:/AI/workbuddy/APP-PDF/folio";
const EXE = `${ROOT}/node_modules/electron/dist/electron.exe`;
const OUT = "E:/AI/workbuddy/APP-PDF/qa-m13";
const PORT = 9491;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const results = [];
const errors = [];
const check = (name, ok, detail) => {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name} :: ${JSON.stringify(detail)}`);
};

const userData = mkdtempSync(path.join(tmpdir(), "folio-m13-"));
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

  // Open Settings via the More menu.
  await reader.evaluate(() => {
    const b = document.querySelector("[aria-label='More']") || document.querySelector(".more-btn");
    if (b) b.click();
  });
  await sleep(300);
  await reader.evaluate(() => {
    const all = [...document.querySelectorAll("*")];
    const s = all.find((e) => e.children.length === 0 && /^(Settings|设置)$/.test((e.textContent || "").trim()));
    if (s) s.click();
  });
  await sleep(600);

  // Switch the UI language to Chinese through the real Settings control.
  const switched = await reader.evaluate(() => {
    const btns = [...document.querySelectorAll("button, [role=button], label")];
    const zh = btns.find((e) => (e.textContent || "").trim() === "简体中文");
    if (zh) { zh.click(); return true; }
    return false;
  });
  check("clicked zh language option", switched, { switched });
  await sleep(700);

  // General tab: dark mode / updater summary / about.
  const general = await reader.evaluate(() => {
    const d = document.querySelector(".dialog, .settings-dialog, [role='dialog']");
    return { text: ((d ? d.textContent : document.body.textContent) || "").slice(0, 8000) };
  });
  for (const [name, zh] of [["pdf dark mode", "PDF 深色模式"], ["language label", "界面语言"], ["about section", "关于"], ["updater summary zh", "此版本不会自动更新"], ["changelog button", "查看更新日志"]]) {
    check(`zh general contains ${name}`, general.text.includes(zh), { needle: zh, found: general.text.includes(zh) });
  }
  const genLeftovers = ["Automatic updates", "PDF dark mode", "Scroll one page at a time", "View changelog", "This copy doesn't update itself.", "Each mouse wheel"];
  check("no English leftover in general tab", genLeftovers.every((e) => !general.text.includes(e)), { leftovers: genLeftovers.filter((e) => general.text.includes(e)) });

  // Storage tab.
  await reader.evaluate(() => {
    const all = [...document.querySelectorAll("*")];
    const s = all.find((e) => e.children.length === 0 && /^(Storage|存储)$/.test((e.textContent || "").trim()));
    if (s) s.click();
  });
  await sleep(500);
  const storage = await reader.evaluate(() => {
    const d = document.querySelector(".dialog, .settings-dialog, [role='dialog']");
    return { text: ((d ? d.textContent : document.body.textContent) || "").slice(0, 8000) };
  });
  for (const [name, zh] of [["storage section data", "文档"]]) {
    check(`zh storage contains ${name}`, storage.text.includes(zh), { needle: zh, found: storage.text.includes(zh) });
  }
  const storageLeftovers = ["Stored data", "Clear annotations", "Ask AI conversations", "Clear all saved"];
  check("no English leftover in storage tab", storageLeftovers.every((e) => !storage.text.includes(e)), { leftovers: storageLeftovers.filter((e) => storage.text.includes(e)) });

  // Ask AI tab: provider guide cards.
  await reader.evaluate(() => {
    const all = [...document.querySelectorAll("*")];
    const s = all.find((e) => e.children.length === 0 && /^(Ask AI|询问 AI)$/.test((e.textContent || "").trim()));
    if (s) s.click();
  });
  await sleep(500);
  const ai = await reader.evaluate(() => {
    const d = document.querySelector(".dialog, .settings-dialog, [role='dialog']");
    return { text: ((d ? d.textContent : document.body.textContent) || "").slice(0, 8000) };
  });
  for (const [name, zh] of [["provider label", "供应商"], ["chatgpt card", "ChatGPT"]]) {
    check(`zh ask-ai contains ${name}`, ai.text.includes(zh), { needle: zh, found: ai.text.includes(zh) });
  }
  const aiLeftovers = ["Use your ChatGPT plan", "No API key needed", "Check connection", "Connection verified"];
  check("no English leftover in ask-ai tab", aiLeftovers.every((e) => !ai.text.includes(e)), { leftovers: aiLeftovers.filter((e) => ai.text.includes(e)) });

  // Close settings, then open the About dialog from the More menu to verify version display.
  await reader.evaluate(() => {
    const close = document.querySelector("[aria-label='Close']") || document.querySelector(".modal-close");
    if (close) close.click();
  });
  await sleep(300);
  await reader.evaluate(() => {
    const b = document.querySelector("[aria-label='More']") || document.querySelector(".more-btn");
    if (b) b.click();
  });
  await sleep(300);
  await reader.evaluate(() => {
    const all = [...document.querySelectorAll("*")];
    const about = all.find((e) => e.children.length === 0 && /^(About Folio|关于 Folio)$/.test((e.textContent || "").trim()));
    if (about) about.click();
  });
  await sleep(500);
  const about = await reader.evaluate(() => {
    const d = document.querySelector("[role='dialog'], .modal, .dialog");
    return { text: ((d ? d.textContent : document.body.textContent) || "").slice(0, 4000) };
  });
  check("settings shows base version", /1\.17\.0/.test(general.text), { hasBaseVersion: /1\.17\.0/.test(general.text) });
  check("settings shows custom build label", general.text.includes("M13") && general.text.includes("2026-12-21"), { found: general.text.includes("M13") });
  check("settings shows zh custom build label", general.text.includes("定制版本"), { found: general.text.includes("定制版本") });

  // Main-process locale mirror written via the real setLocale() call.
  const mirror = path.join(userData, "folio-locale.json");
  let mirrorVal = null;
  for (let i = 0; i < 20; i++) {
    if (existsSync(mirror)) { try { mirrorVal = JSON.parse(readFileSync(mirror, "utf8")); } catch {} }
    if (mirrorVal?.locale === "zh") break;
    await sleep(150);
  }
  check("locale mirrored to main process", mirrorVal?.locale === "zh", { value: mirrorVal });

  await page.screenshot({ path: `${OUT}/01-settings-zh.png` }).catch(() => {});
  check("no renderer page errors", errors.length === 0, { errors: errors.slice(0, 5) });
} catch (e) {
  check("probe completed without exception", false, { error: String(e) });
} finally {
  try { browser?.close(); } catch {}
  try { child.kill("SIGKILL"); } catch {}
  const pass = results.filter((r) => r.ok).length;
  writeFileSync(`${OUT}/result.json`, JSON.stringify({ pass, total: results.length, results, errors }, null, 2));
  console.log(`\nRESULT ${pass}/${results.length}`);
  process.exit(pass === results.length ? 0 : 1);
}

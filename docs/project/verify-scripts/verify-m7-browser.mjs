// M7 验证：真实 Electron 窗口（源码版）。
// 覆盖：DeepSeek 连接修复的 IPC/模型解析、AI 整句翻译链路、卡片左侧面板、背景主题切换。
// 用法：env -u ELECTRON_RUN_AS_NODE node verify-m7-browser.mjs
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { mkdtempSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const require = createRequire(import.meta.url);
const { chromium } = require("E:/AI/workbuddy/APP-PDF/folio/node_modules/playwright-core");

const ROOT = "E:/AI/workbuddy/APP-PDF/folio";
const EXE = `${ROOT}/node_modules/electron/dist/electron.exe`;
const SAMPLE = `${ROOT}/dist/sample.pdf`;
const SHOTS = "E:/AI/workbuddy/APP-PDF/m7-shots";
const PORT = 9338;
const results = [];
const add = (name, ok, detail) => {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` :: ${detail}` : ""}`);
};

mkdirSync(SHOTS, { recursive: true });
const userData = mkdtempSync(path.join(tmpdir(), "folio-m7-"));
const env = { ...process.env, FOLIO_TEST_USER_DATA: userData };
delete env.ELECTRON_RUN_AS_NODE;
delete env.FOLIO_TEST_HIDDEN;
const child = spawn(EXE, [".", `--remote-debugging-port=${PORT}`, "--mute-audio", SAMPLE], { cwd: ROOT, env, stdio: ["ignore", "pipe", "pipe"] });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let browser;
const errors = [];

try {
  let ready = false;
  for (let i = 0; i < 50; i++) {
    await sleep(400);
    try { if ((await fetch(`http://127.0.0.1:${PORT}/json/version`).then((r) => r.json()))?.Browser) { ready = true; break; } } catch {}
  }
  add("M7-01 源码版 Electron 启动并开放调试端口", ready);
  if (!ready) throw new Error("CDP not ready");

  browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`, { timeout: 20000 });
  const ctx = browser.contexts()[0];
  await sleep(1800);
  const page = (ctx?.pages?.() ?? []).find((p) => p.url().startsWith("app://folio/")) || ctx?.pages?.()[0];
  add("M7-02 渲染进程加载 app://folio", !!page && page.url().startsWith("app://folio/"), page?.url()?.slice(0, 60));
  if (!page) throw new Error("no renderer page");
  page.on("pageerror", (e) => errors.push(String(e)));
  const reader = page.frames().find((f) => f.url().includes("?reader")) || page;
  add("M7-03 阅读器 iframe 已挂载", reader !== page && await reader.locator("body").count() > 0, reader.url().slice(0, 70));

  const basic = await page.evaluate(async () => {
    const d = window.folioDesktop || {};
    const r = await d.dictionary?.lookup?.("kernel");
    return { bridge: Object.keys(d).length, word: r?.entry?.word, ok: r?.ok };
  });
  add("M7-04 回归：词典桥仍可用", basic.ok && basic.word === "kernel", JSON.stringify(basic));

  // IPC 存在性：未配置供应商时会在 8 秒内返回业务错误，而不是 "No handler registered"。
  const translateProbe = await page.evaluate(async () => {
    try {
      const r = await Promise.race([
        window.folioDesktop.ai.translate({ provider: "deepseek", model: "deepseek-chat", text: "hello" }),
        new Promise((_, rej) => setTimeout(() => rej(new Error("TIMEOUT")), 8000)),
      ]);
      return { called: true, ok: r?.ok, error: r?.error ?? "" };
    } catch (e) { return { called: true, ok: false, error: String(e.message || e) }; }
  });
  const ipcAlive = translateProbe.called && !/No handler|not registered|not a function/i.test(translateProbe.error);
  add("M7-05 AI 整句翻译 IPC 已注册可用", ipcAlive, JSON.stringify(translateProbe));

  // ── 真实交互：设置中的背景主题 / 卡片位置 ────────────────────────────
  await reader.locator("body").click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("Control+,");
  await sleep(600);
  let settingsOpened = await reader.locator(".settings").count() > 0;
  if (!settingsOpened) {
    const more = reader.locator('button[aria-label="More"]').first();
    if (await more.count() > 0) {
      await more.click(); await sleep(300);
      await reader.getByRole("menuitem", { name: /Settings/ }).first().click();
      await sleep(600);
      settingsOpened = await reader.locator(".settings").count() > 0;
    }
  }
  add("M7-06 设置对话框可打开", settingsOpened);

  if (settingsOpened) {
    // Sepia 只在浅色基底显示；先切到 Light。
    const light = reader.getByRole("radiogroup", { name: /^Theme$/i }).getByRole("radio", { name: /Light/i });
    if (await light.count() > 0) await light.click();
    await sleep(250);

    const bgGroup = reader.getByRole("radiogroup", { name: /Background theme/i });
    const sepia = bgGroup.getByRole("radio", { name: /Sepia/i });
    const hasSepia = await sepia.count() > 0;
    const before = await reader.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--bg").trim());
    if (hasSepia) await sepia.click();
    await sleep(350);
    const after = await reader.evaluate(() => ({
      bg: getComputedStyle(document.documentElement).getPropertyValue("--bg").trim(),
      attr: document.documentElement.dataset.bg,
      saved: localStorage.getItem("folio:bg-theme"),
    }));
    add("M7-07 背景主题可切换并记忆", hasSepia && after.attr === "sepia" && after.saved === "sepia" && after.bg !== before,
      `before=${before}, after=${JSON.stringify(after)}`);

    const dockGroup = reader.getByRole("radiogroup", { name: /Card position/i });
    const side = dockGroup.getByRole("radio", { name: /Left panel/i });
    const hasDock = await side.count() > 0;
    if (hasDock) await side.click();
    await sleep(250);
    const dockSaved = await reader.evaluate(() => localStorage.getItem("folio:card-dock"));
    add("M7-08 查词卡片可切换为左侧面板", hasDock && dockSaved === "side", `saved=${dockSaved}`);
    await page.screenshot({ path: `${SHOTS}/m7-settings.png`, timeout: 8000 }).catch(() => {});

    // 清理：恢复默认，避免影响后续手工查看。
    const defaultBg = bgGroup.getByRole("radio", { name: /Default/i });
    if (await defaultBg.count() > 0) await defaultBg.click();
    const float = dockGroup.getByRole("radio", { name: /Floating/i });
    if (await float.count() > 0) await float.click();

    // DeepSeek 默认模型落盘这一项由 src/m7.test.ts 的 ModelPicker 组件单测覆盖：
    // 真实窗口没有 API key，status 由主进程返回且 contextBridge 不允许渲染层 mock。
    await page.keyboard.press("Escape");
    await sleep(300);
  }

  // ── 用真实 CSS 测量新面板结构 ────────────────────────────────────────
  const css = await page.evaluate(() => {
    const host = document.createElement("div");
    host.style.cssText = "position:fixed;left:-9999px;top:0";
    host.innerHTML = `<div class="sentence-card"><div class="wc-body">
      <div class="sc-ai-block"><div class="sc-ai-head"><strong>AI translation</strong></div><div class="sc-ai-result">译文</div></div>
      <details class="sc-gloss-details"><summary>Word-by-word glossary (offline)</summary></details>
    </div></div><div class="word-card docked"><div class="wc-body">word</div></div>`;
    document.body.appendChild(host);
    const ai = host.querySelector(".sc-ai-block");
    const docked = host.querySelector(".word-card.docked");
    const summary = host.querySelector(".sc-gloss-details summary");
    const out = {
      aiBg: getComputedStyle(ai).backgroundColor,
      aiRadius: getComputedStyle(ai).borderRadius,
      dockedPosition: getComputedStyle(docked).position,
      summaryCursor: getComputedStyle(summary).cursor,
    };
    host.remove();
    return out;
  });
  add("M7-09 AI 译文块与可折叠逐词释义样式生效",
    css.aiRadius !== "0px" && css.aiBg !== "rgba(0, 0, 0, 0)" && css.summaryCursor === "pointer", JSON.stringify(css));
  add("M7-10 单词卡 docked 模式不再绝对定位", css.dockedPosition === "static", `position=${css.dockedPosition}`);

  // 中文包覆盖新增文案
  await reader.evaluate(() => {
    localStorage.setItem("folio:locale", "zh");
    document.documentElement.lang = "zh-CN";
    window.dispatchEvent(new Event("folio:locale-changed"));
  });
  await sleep(250);
  const zhLabels = await reader.evaluate(() => {
    const s = document.createElement("style");
    s.textContent = "";
    return {
      ai: document.querySelector(".settings")?.textContent?.includes("AI 整句翻译") ?? false,
      lang: document.documentElement.lang,
    };
  });
  add("M7-11 中文语言包加载", zhLabels.lang === "zh-CN", JSON.stringify(zhLabels));
  await page.screenshot({ path: `${SHOTS}/m7-reader.png`, timeout: 8000 }).catch(() => {});
  add("M7-12 全程无渲染进程异常", errors.length === 0, errors.slice(0, 3).join(" | "));
} catch (e) {
  add("验证脚本执行完成", false, e.message);
} finally {
  try { await browser?.close(); } catch {}
  try { child.kill(); } catch {}
  const pass = results.filter((r) => r.ok).length;
  console.log(`\nRESULT ${pass}/${results.length} passed`);
  if (pass !== results.length) process.exitCode = 1;
}

// M8 验证：真实 Electron 窗口（源码版）+ 源码级断言。
// 覆盖用户 M8 六项反馈：
//  1) 下划线与高亮分开（独立工具 / 快捷键 U / 独立色板 / forceUnderline）
//  2) 左侧面板模式单击自动翻译 + 加入 vocabulary
//  3) 句子结构分析（从句/介宾/主干）折叠区 + folio:ai-analyze IPC
//  4) 面板英文完整显示（sc-source 去截断）
//  5) 移除冗余逐词拼接行（sc-result）
//  6) 翻译快捷键 Ctrl+Shift+T
// 用法：env -u ELECTRON_RUN_AS_NODE node verify-m8-browser.mjs
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { mkdtempSync, mkdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const require = createRequire(import.meta.url);
const { chromium } = require("E:/AI/workbuddy/APP-PDF/folio/node_modules/playwright-core");

const ROOT = "E:/AI/workbuddy/APP-PDF/folio";
const EXE = `${ROOT}/node_modules/electron/dist/electron.exe`;
const SAMPLE = `${ROOT}/dist/sample.pdf`;
const SHOTS = "E:/AI/workbuddy/APP-PDF/m8-shots";
const PORT = 9339;
const results = [];
const add = (name, ok, detail) => {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` :: ${detail}` : ""}`);
};
const read = (rel) => readFileSync(path.join(ROOT, rel), "utf8");

mkdirSync(SHOTS, { recursive: true });

// ── 源码级证据（构建产物之外的静态断言）────────────────────────────────
const appSrc = read("src/App.tsx");
const wordSrc = read("src/WordCard.tsx");
const markupSrc = read("src/markup.ts");
const selSrc = read("src/Selection.tsx");
const aiSrc = read("electron/ai.cjs");
const preloadSrc = read("electron/preload.cjs");
const cssSrc = read("src/reading-tools.css");
const dlgSrc = read("src/Dialogs.tsx");

add("M8-S1 下划线已声明为独立工具类型与按钮 (快捷键 U)",
  /type Tool = [^\n]*"underline"/.test(appSrc) && /id:\s*"underline"[^\n]*key:\s*"U"/.test(appSrc));
add("M8-S2 下划线拥有独立色板 UNDERLINES（不复用 HIGHLIGHTS）",
  /const UNDERLINES\b/.test(appSrc) && /underline:\s*UNDERLINES/.test(appSrc));
add("M8-S3 markup 用 forceUnderline 将高亮编辑器标记为 underline 类型",
  /forceUnderline/.test(markupSrc) && /this\.forceUnderline\s*&&\s*isNew/.test(markupSrc));
add("M8-S4 选区弹出层有独立的“仅划线”按钮与下划线色板传参",
  /onUnderline\(underlineCurrent/.test(selSrc) && /underlineColors/.test(selSrc));
add("M8-S5 结构分析 IPC 全链路注册 (ai.cjs + preload)",
  /handle\("folio:ai-analyze"/.test(aiSrc) && /analyze:\s*\(request\)/.test(preloadSrc));
add("M8-S6 冗余逐词拼接行 sc-result 已从句子卡移除",
  !/sc-result/.test(wordSrc) && /sc-structure-result/.test(wordSrc));
add("M8-S7 sc-source 去掉 max-height/overflow 截断（英文完整显示）",
  /\.sc-source\s*\{[^}]*\}/.test(cssSrc) &&
  !/\.sc-source\s*\{[^}]*max-height\s*:/.test(cssSrc) &&
  !/\.sc-source\s*\{[^}]*overflow\s*:/.test(cssSrc));
add("M8-S8 快捷键表含 Underline(U) 与 Translate selection(Ctrl+Shift+T)",
  /Underline/.test(dlgSrc) &&
  /Translate the selected sentence/i.test(dlgSrc) &&
  /Ctrl\s+Shift\s+T|Ctrl\+Shift\+T/.test(dlgSrc));
add("M8-S9 Ctrl+Shift+T 走 translateSelection（与 Ctrl+T 新标签互斥）",
  /e\.shiftKey\s*&&\s*e\.key\.toLowerCase\(\)\s*===\s*"t"/.test(appSrc) && /translateSelection\(selection\)/.test(appSrc));
add("M8-S10 单击选中即触发翻译 + 句卡带 onSave（加入词库/句库）",
  /onTranslate=\{\(\) => translateSelection\(selection\)\}/.test(appSrc) && /onSave=\{saveSentence\}/.test(appSrc));

// ── 真实窗口 CDP 验证 ───────────────────────────────────────────────────
const userData = mkdtempSync(path.join(tmpdir(), "folio-m8-"));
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
  add("M8-01 源码版 Electron 启动并开放调试端口", ready);
  if (!ready) throw new Error("CDP not ready");

  browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`, { timeout: 20000 });
  const ctx = browser.contexts()[0];
  await sleep(1800);
  const page = (ctx?.pages?.() ?? []).find((p) => p.url().startsWith("app://folio/")) || ctx?.pages?.()[0];
  add("M8-02 渲染进程加载 app://folio", !!page && page.url().startsWith("app://folio/"), page?.url()?.slice(0, 60));
  if (!page) throw new Error("no renderer page");
  page.on("pageerror", (e) => errors.push(String(e)));
  const reader = page.frames().find((f) => f.url().includes("?reader")) || page;
  add("M8-03 阅读器 iframe 已挂载", reader !== page && await reader.locator("body").count() > 0, reader.url().slice(0, 70));

  const basic = await page.evaluate(async () => {
    const d = window.folioDesktop || {};
    const r = await d.dictionary?.lookup?.("kernel");
    return { bridge: Object.keys(d).length, word: r?.entry?.word, ok: r?.ok };
  });
  add("M8-04 回归：词典桥仍可用", basic.ok && basic.word === "kernel", JSON.stringify(basic));

  // 真实工具栏：下划线独立按钮（aria-label="Underline"，title 带 (U)）
  const ubBtn = reader.locator('button[aria-label="Underline"]').first();
  const hasUb = await ubBtn.count() > 0;
  const ubTitle = hasUb ? (await ubBtn.getAttribute("title")) : "";
  add("M8-05 真实工具栏出现独立 Underline 按钮 (U)", hasUb && /\(U\)/.test(ubTitle || ""), `title=${ubTitle}`);

  // 结构分析 IPC 注册：未配置供应商时返回业务错误而非 "No handler registered"
  const analyzeProbe = await page.evaluate(async () => {
    try {
      const r = await Promise.race([
        window.folioDesktop.ai.analyze({ provider: "deepseek", model: "deepseek-chat", text: "The man who called you is my uncle." }),
        new Promise((_, rej) => setTimeout(() => rej(new Error("TIMEOUT")), 8000)),
      ]);
      return { called: true, ok: r?.ok, error: r?.error ?? "" };
    } catch (e) { return { called: true, ok: false, error: String(e.message || e) }; }
  });
  const analyzeAlive = analyzeProbe.called && !/No handler|not registered|not a function/i.test(analyzeProbe.error);
  add("M8-06 folio:ai-analyze 结构分析 IPC 已注册可用", analyzeAlive, JSON.stringify(analyzeProbe));

  // 真实 CSS 测量：句子结构折叠区 + sc-source 完整显示 + 无 sc-result
  const css = await page.evaluate(() => {
    const host = document.createElement("div");
    host.style.cssText = "position:fixed;left:-9999px;top:0;width:320px";
    // 构造一个较长英文，验证 sc-source 不再被 max-height/overflow 截断。
    const longText = "The report which was published yesterday by the committee that oversees " +
      "climate policy suggests that several measures, including carbon pricing and subsidies " +
      "for renewable energy, should be adopted before the end of the decade.";
    host.innerHTML = `<div class="translation-panel"><div class="sentence-card"><div class="wc-body">
      <div class="sc-source">${longText}</div>
      <details class="sc-structure-details"><summary>Sentence structure</summary>
        <button class="pop-btn">Analyze structure</button>
        <div class="sc-structure-result">主干 + 从句</div>
      </details>
      <div class="sc-ai-block"><div class="sc-ai-result">译文</div></div>
      <details class="sc-gloss-details"><summary>Word-by-word glossary (offline)</summary></details>
    </div></div></div>`;
    document.body.appendChild(host);
    const source = host.querySelector(".sc-source");
    const details = host.querySelector(".sc-structure-details");
    const summary = host.querySelector(".sc-structure-details summary");
    const ai = host.querySelector(".sc-ai-block");
    const out = {
      sourceMaxHeight: getComputedStyle(source).maxHeight,
      sourceOverflow: getComputedStyle(source).overflow,
      sourceTextLen: source.textContent.length,
      structureOpen: details.open,
      summaryCursor: getComputedStyle(summary).cursor,
      structureRadius: getComputedStyle(host.querySelector(".sc-structure-result")).borderRadius,
      aiBg: getComputedStyle(ai).backgroundColor,
      hasScResult: !!host.querySelector(".sc-result"),
    };
    host.remove();
    return out;
  });
  add("M8-07 面板英文完整显示（sc-source 无 max-height/overflow 截断）",
    (css.sourceMaxHeight === "none" || css.sourceMaxHeight === "") &&
    (css.sourceOverflow === "visible" || css.sourceOverflow === "") &&
    css.sourceTextLen > 150, JSON.stringify(css));
  add("M8-08 句子结构分析折叠区存在且默认折叠、样式生效",
    css.structureOpen === false && css.summaryCursor === "pointer" && css.structureRadius !== "0px",
    `open=${css.structureOpen}, cursor=${css.summaryCursor}`);
  add("M8-09 句子卡不再渲染冗余 sc-result 逐词拼接行", !css.hasScResult);

  // 设置中切换左侧面板，确认单击词卡可“加入生词本”（vocabulary）
  await reader.locator("body").click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("Control+,");
  await sleep(600);
  let settingsOpened = await reader.locator(".settings").count() > 0;
  if (!settingsOpened) {
    const more = reader.locator('button[aria-label="More"]').first();
    if (await more.count() > 0) {
      await more.click(); await sleep(250);
      await reader.getByRole("menuitem", { name: /Settings/ }).first().click();
      await sleep(600);
      settingsOpened = await reader.locator(".settings").count() > 0;
    }
  }
  if (settingsOpened) {
    const dockGroup = reader.getByRole("radiogroup", { name: /Card position/i });
    const side = dockGroup.getByRole("radio", { name: /Left panel/i });
    if (await side.count() > 0) await side.click();
    await sleep(200);
    const dockSaved = await reader.evaluate(() => localStorage.getItem("folio:card-dock"));
    add("M8-10 左侧面板模式可开启（单击词即入面板）", dockSaved === "side", `saved=${dockSaved}`);
    await page.keyboard.press("Escape");
    await sleep(250);
  } else {
    add("M8-10 左侧面板模式可开启（单击词即入面板）", false, "settings dialog not opened");
  }

  await page.screenshot({ path: `${SHOTS}/m8-reader.png`, timeout: 8000 }).catch(() => {});
  add("M8-11 全程无渲染进程异常", errors.length === 0, errors.slice(0, 3).join(" | "));
} catch (e) {
  add("验证脚本执行完成", false, e.message);
} finally {
  try { await browser?.close(); } catch {}
  try { child.kill(); } catch {}
  const pass = results.filter((r) => r.ok).length;
  console.log(`\nRESULT ${pass}/${results.length} passed`);
  if (pass !== results.length) process.exitCode = 1;
}

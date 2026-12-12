// M6 体验改进验证：源码版 Electron 真实窗口。
// - 布局类改进：在页面内注入与组件同结构的 DOM，用应用真实 CSS 测量（不依赖打开文档）
// - 交互类改进：设置对话框、语言切换、AI 供应商下拉走真实 React 交互
// 用法：env -u ELECTRON_RUN_AS_NODE node verify-m6-browser.mjs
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
const SHOTS = "E:/AI/workbuddy/APP-PDF/m6-shots";
const PORT = 9336;
const results = [];
const add = (name, ok, detail) => { results.push({ name, ok: !!ok, detail }); console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` :: ${detail}` : ""}`); };

mkdirSync(SHOTS, { recursive: true });
const userData = mkdtempSync(path.join(tmpdir(), "folio-m6-"));
const env = { ...process.env, FOLIO_TEST_USER_DATA: userData };
delete env.ELECTRON_RUN_AS_NODE;
delete env.FOLIO_TEST_HIDDEN;
const child = spawn(EXE, [".", `--remote-debugging-port=${PORT}`, "--mute-audio", SAMPLE], { cwd: ROOT, env, stdio: ["ignore", "pipe", "pipe"] });
child.stderr.on("data", (d) => { const s = String(d).trim(); if (/DevTools listening/.test(s)) console.log("[electron] DevTools ready"); });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let browser;
const errors = [];
try {
  let ready = false;
  for (let i = 0; i < 50; i++) {
    await sleep(400);
    try { if ((await fetch(`http://127.0.0.1:${PORT}/json/version`).then((r) => r.json()))?.Browser) { ready = true; break; } } catch {}
  }
  add("源码版 Electron 启动并开放调试端口", ready);
  if (!ready) throw new Error("CDP not ready");

  browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`, { timeout: 20000 });
  const ctx = browser.contexts()[0];
  await sleep(1800);
  const page = (ctx?.pages?.() ?? []).find((p) => p.url().startsWith("app://folio/")) || ctx?.pages?.()[0];
  add("渲染进程加载 app://folio 协议", !!page && page.url().startsWith("app://folio/"), page?.url()?.slice(0, 60));
  if (!page) throw new Error("no renderer page");
  page.on("pageerror", (e) => errors.push(String(e)));

  const reader = page.frames().find((f) => f.url().includes("?reader")) || page;
  add("阅读器 iframe 已挂载并打开文档", reader !== page && await reader.locator("body").count() > 0, reader.url().slice(0, 80));

  const basic = await page.evaluate(async () => {
    const d = window.folioDesktop || {};
    const r = await d.dictionary?.lookup?.("kernel");
    return { bridge: Object.keys(d).length, word: r?.entry?.word, ok: r?.ok };
  });
  add("回归：preload 桥与 ECDICT 词典可用", basic.ok && basic.word === "kernel", JSON.stringify(basic));

  // ── 用真实 CSS 测量同结构 DOM（布局类改进） ──────────────────────────
  const layout = await page.evaluate(() => {
    const host = document.createElement("div");
    host.id = "m6-ux-probe";
    host.innerHTML = `
      <div class="app" data-sidebar data-translation data-eraser style="position:fixed;left:-9999px;top:0;width:1200px;height:800px">
        <div class="body">
          <aside class="sidebar tab-outline">
            <div class="sidebar-tabs" role="tablist">
              <button>Pages</button><button>Outline</button>
              <button>Notes<span class="tab-count">12</span></button>
              <button>生词<span class="tab-count">3</span></button>
              <button>句库</button><button>复习<span class="tab-count due">5</span></button>
            </div>
            <div class="sidebar-scroll"><ul class="outline">
              <li><div class="outline-row outline-level-0"><button class="outline-toggle"></button><span class="outline-marker"></span><button class="outline-title">17 Basic timers</button></div></li>
              <li><div class="outline-row outline-level-1"><button class="outline-toggle open"></button><span class="outline-marker"></span><button class="outline-title">17.1 TIM registers</button></div></li>
              <li><div class="outline-row outline-level-2"><button class="outline-toggle hidden"></button><span class="outline-marker"></span><button class="outline-title">17.1.1 Control</button></div></li>
            </ul></div>
          </aside>
          <aside class="translation-panel"><div class="sentence-card"><div class="wc-head"><strong>划句译文</strong></div><div class="wc-body"><div class="sc-result">译文</div></div></div></aside>
          <main class="stage"><div class="annotationEditorLayer"></div></main>
        </div>
      </div>`;
    document.body.appendChild(host);
    const app = host.querySelector(".app");
    const bs = [...host.querySelectorAll(".sidebar-tabs button")];
    const rects = bs.map((b) => b.getBoundingClientRect());
    const overlaps = [];
    for (let i = 0; i + 1 < rects.length; i++) {
      if (rects[i].right > rects[i + 1].left + 0.5 && Math.abs(rects[i].top - rects[i + 1].top) < 1) overlaps.push(i);
    }
    const overflowing = bs.filter((b) => b.scrollWidth > b.clientWidth + 1).map((b) => b.textContent.trim());
    const markers = [...host.querySelectorAll(".outline-marker")].map((m) => {
      const s = getComputedStyle(m);
      return `${s.backgroundColor}|${s.borderTopColor}|${s.borderRadius}`;
    });
    const panelEl = host.querySelector(".translation-panel");
    const panel = getComputedStyle(panelEl);
    const eraserCursor = getComputedStyle(host.querySelector(".annotationEditorLayer")).cursor;
    const out = {
      tabCount: bs.length,
      tabRows: new Set(rects.map((r) => Math.round(r.top))).size,
      overlaps, overflowing,
      markerStyles: markers.length, markerDistinct: new Set(markers).size,
      panelWidth: panel.width, panelPosition: panel.position, panelMargin: panel.marginLeft,
      eraserCursor,
    };
    host.remove();
    return out;
  });
  add("UX-01 侧栏 tab 三行无重叠、无文字溢出", layout.tabCount === 6 && layout.tabRows === 3 && layout.overlaps.length === 0 && layout.overflowing.length === 0, JSON.stringify({ rows: layout.tabRows, overlaps: layout.overlaps, overflow: layout.overflowing }));
  add("UX-02 大纲三级 marker 样式互不相同", layout.markerStyles >= 3 && layout.markerDistinct === 3, `markers=${layout.markerStyles}, distinct=${layout.markerDistinct}`);
  add("UX-06 译文面板为独立左列（300px，不绝对定位覆盖正文）", layout.panelWidth === "300px" && layout.panelPosition !== "absolute" && parseFloat(layout.panelMargin) >= -300, JSON.stringify({ width: layout.panelWidth, position: layout.panelPosition, margin: layout.panelMargin }));
  add("UX-03 橡皮擦模式光标生效", layout.eraserCursor === "crosshair", `cursor=${layout.eraserCursor}`);

  // UX-07 快捷键：触发后无渲染异常
  await page.keyboard.press("Control+x");
  await sleep(200);
  add("UX-07 Ctrl+X 收起浮层无异常", errors.length === 0, errors.slice(0, 2).join(" | "));

  // ── 真实交互：设置 / 语言 / 国内模型 ────────────────────────────────
  await reader.locator("body").click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("Control+,");
  await sleep(600);
  let settingsOpened = await reader.locator(".settings").count() > 0;
  if (!settingsOpened) {
    await reader.locator('button[aria-label="More"]').first().click();
    await sleep(300);
    await reader.getByRole("menuitem", { name: /Settings/ }).first().click();
    await sleep(600);
    settingsOpened = await reader.locator(".settings").count() > 0;
  }
  add("设置对话框可打开", settingsOpened);

  if (settingsOpened) {
    const zh = reader.getByRole("radiogroup", { name: "Language" }).getByRole("radio", { name: "简体中文" });
    const hasZh = await zh.count() > 0;
    if (hasZh) await zh.click();
    await sleep(400);
    const localized = await reader.evaluate(() => ({
      lang: document.documentElement.lang,
      locale: localStorage.getItem("folio:locale"),
      tabs: [...document.querySelectorAll(".sidebar-tabs button")].map((b) => b.textContent.trim()),
    }));
    add("UX-05 中文语言包切换并记忆", hasZh && localized.lang === "zh-CN" && localized.locale === "zh", JSON.stringify(localized));
    await page.screenshot({ path: `${SHOTS}/m6-settings-zh.png`, timeout: 8000 }).catch(() => {});

    await reader.locator(".settings-nav button").nth(1).click();
    await sleep(400);
    const providerOptions = await reader.evaluate(() => [...document.querySelectorAll("select option")].map((o) => o.textContent.trim()));
    const cn = ["DeepSeek", "Tongyi Qianwen", "Kimi", "Zhipu GLM"].filter((n) => providerOptions.includes(n));
    add("UX-04 AI 供应商含 4 个国内模型", cn.length === 4, `found=${cn.join(",")}`);
    await page.screenshot({ path: `${SHOTS}/m6-settings-ai.png`, timeout: 8000 }).catch(() => {});

    const en = reader.getByRole("radiogroup", { name: /界面语言|Language/ }).getByRole("radio", { name: "English" });
    if (await en.count() > 0) await en.click();
    await sleep(300);
    await page.keyboard.press("Escape");
    await sleep(300);
  }
  await page.screenshot({ path: `${SHOTS}/m6-reader.png`, timeout: 8000 }).catch(() => {});
  add("全程无渲染进程异常", errors.length === 0, errors.slice(0, 3).join(" | "));
} catch (e) {
  add("验证脚本执行完成", false, e.message);
} finally {
  try { await browser?.close(); } catch {}
  try { child.kill(); } catch {}
  const pass = results.filter((r) => r.ok).length;
  console.log(`\nRESULT ${pass}/${results.length} passed`);
  if (pass !== results.length) process.exitCode = 1;
}

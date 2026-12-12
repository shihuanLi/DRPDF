// 打包产物验证：连接 electron-builder 产出的 Folio.exe（win-unpacked），
// 用 CDP (--remote-debugging-port) 连到真实窗口，验证启动、协议、词典 IPC、桥、无异常。
// 打包态下 FOLIO_TEST_HIDDEN 被 main.cjs 忽略，所以不用 playwright.launch 的隐藏逻辑。
// 用法：node verify-packaged-app.mjs [exePath]
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { mkdtempSync, existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
const require = createRequire(import.meta.url);
const { chromium } = require("E:/AI/workbuddy/APP-PDF/folio/node_modules/playwright-core");

const DEFAULT_EXE = "C:/Users/li.LAPTOP-KGLM8VTP/AppData/Local/Temp/folio-out-m5/win-unpacked/Folio.exe";
const exe = process.argv[2] || DEFAULT_EXE;
const PORT = 9333;
const results = [];
const add = (name, ok, detail) => { results.push({ name, ok, detail }); console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? " :: " + detail : ""}`); };

if (!existsSync(exe)) { console.error("EXE not found:", exe); process.exit(2); }

const userData = mkdtempSync(path.join(tmpdir(), "folio-pkg-"));
const env = { ...process.env, FOLIO_TEST_USER_DATA: userData };
delete env.ELECTRON_RUN_AS_NODE;

const child = spawn(exe, [`--remote-debugging-port=${PORT}`, "--mute-audio", path.join("E:/AI/workbuddy/APP-PDF/folio", "dist", "sample.pdf")],
  { env, stdio: "ignore", detached: false });

const sleep = ms => new Promise(r => setTimeout(r, ms));
let browser;
try {
  // 等 CDP 端口就绪
  let ready = false;
  for (let i = 0; i < 40; i++) {
    await sleep(500);
    try {
      const v = await fetch(`http://127.0.0.1:${PORT}/json/version`).then(r => r.json());
      if (v?.Browser) { ready = true; break; }
    } catch {}
  }
  add("打包 Folio.exe 启动并开放调试端口", ready);
  if (!ready) throw new Error("CDP not ready");

  browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`, { timeout: 20000 });
  const ctx = browser.contexts()[0];
  await sleep(1500);
  const pages = ctx?.pages?.() ?? [];
  add("渲染进程窗口存在", pages.length > 0, `pages=${pages.length}`);
  const page = pages.find(p => p.url().startsWith("app://folio/")) || pages[0];
  if (!page) throw new Error("no page");

  const url = page.url();
  add("app://folio 自定义协议加载（打包态）", url.startsWith("app://folio/"), `url=${url.slice(0, 70)}`);

  const title = await page.title();
  add("窗口标题正确", /Folio/i.test(title), `title=${title}`);

  // 词典 IPC（主进程 ecdict，asar 内 127MB 数据）
  const dict = await page.evaluate(async () => {
    const api = window.folioDesktop?.dictionary;
    if (!api) return { ok: false, error: "no bridge" };
    const r = await api.lookup("kernel");
    const s = await api.status();
    return { ok: r.ok, word: r.entry?.word, translation: (r.entry?.translation || "").slice(0, 50), status: s.ok, engine: s.engine };
  });
  add("M1 词典 IPC 在打包态可用", dict.ok && dict.status && dict.engine === "ECDICT", JSON.stringify(dict));

  const bridge = await page.evaluate(() => {
    const d = window.folioDesktop || {};
    return { keys: Object.keys(d), hasDict: !!d.dictionary };
  });
  add("preload contextBridge 暴露正常", bridge.hasDict, bridge.keys.join(","));

  // IndexedDB（M2/M3/M4 数据层）
  const idb = await page.evaluate(async () => {
    const dbs = typeof indexedDB.databases === "function" ? await indexedDB.databases() : null;
    return Array.isArray(dbs) ? dbs.map(d => d.name).filter(Boolean) : "unsupported";
  });
  add("IndexedDB 数据层可用", idb !== "unsupported", `dbs=${JSON.stringify(idb)}`);

  // 渲染无致命异常
  const errs = [];
  page.on("pageerror", e => errs.push(String(e).slice(0, 140)));
  await page.evaluate(() => { const c = document.createElement("canvas"); return !!c.getContext("2d"); });
  await sleep(400);
  add("渲染进程无未捕获异常", errs.length === 0, errs.join(" | ") || "none");

  // 安全护栏：fuses 生效（runAsNode 关闭）——子进程无法以 node 模式启动
  const fuseCheck = await new Promise(resolve => {
    const c = spawn(exe, ["-e", "process.stdout.write('NODE_MODE')"], { env: { ...env, ELECTRON_RUN_AS_NODE: "1" }, stdio: ["ignore", "pipe", "pipe"] });
    let out = ""; c.stdout?.on("data", d => out += d); c.stderr?.on("data", d => out += d);
    const t = setTimeout(() => { c.kill(); resolve(out.slice(0, 80)); }, 4000);
    c.on("close", () => { clearTimeout(t); resolve(out.slice(0, 80) || "(empty)"); });
  });
  add("安全 fuse: runAsNode 已禁用", !/NODE_MODE/.test(fuseCheck), `output=${fuseCheck.replace(/\n/g, " ")}`);
} catch (e) {
  add("验证流程", false, String(e).slice(0, 220));
} finally {
  if (browser) await browser.close().catch(() => {});
  try { child.kill("SIGTERM"); } catch {}
}

const pass = results.filter(r => r.ok).length;
console.log(`\n结果：${pass}/${results.length} 通过`);
process.exit(pass === results.length ? 0 : 1);

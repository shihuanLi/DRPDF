// Folio desktop shell: one window, PDFs (and Word documents, converted) opened from Explorer / "Open with",
// files served over app://.
const { app, BrowserWindow, Menu, protocol, net, ipcMain, dialog, shell, screen, session, globalShortcut, desktopCapturer } = require("electron");
const crypto = require("node:crypto");
const path = require("node:path");
const fs = require("node:fs");
const { pathToFileURL } = require("node:url");
const ai = require("./ai.cjs");
const { captureWebpage } = require("./webpage.cjs");
const { guardSession, resolveDestination } = require("./network.cjs");
const { safePdfName } = require("./filenames.cjs");
const { csp } = require("./csp.cjs");
const { WORD_FILE, openWord } = require("./convert.cjs");
const { defaultPaper } = require("./paper.cjs");
const { registerPrinting } = require("./printing.cjs");
const dictionary = require("./dictionary.cjs");
const spellcheck = require("./spellcheck.cjs");
const draftExport = require("./draft-export.cjs");
const { MAX_DOCUMENT_BYTES, checkDiskPath, resolvePath, readRegular } = require("./document-files.cjs");
const { isZh } = require("./locale.cjs");

if (!app.isPackaged && process.env.FOLIO_TEST_USER_DATA) app.setPath("userData", process.env.FOLIO_TEST_USER_DATA);
// Automated tests drive a window that never appears, so a local run doesn't take over the screen or focus.
const TEST_HIDDEN = !app.isPackaged && process.env.FOLIO_TEST_HIDDEN === "1";
const TEST_REGION = !app.isPackaged && process.env.FOLIO_TEST_USER_DATA ? (process.env.FOLIO_TEST_REGION || "US") : null;
// macOS gives every ordinary app a Dock icon, whatever its windows do. An accessory app has none and can't come
// forward by itself. The test scripts start a copy of Electron that is one from its first moment
// (scripts/electron-path.mjs); this covers a hidden launch of the ordinary Electron, set right away because the Dock
// starts making room for the icon as soon as the app starts.
if (TEST_HIDDEN && process.platform === "darwin") app.setActivationPolicy("accessory");

const DIST = process.env.FOLIO_DIST_DIR ? path.resolve(process.env.FOLIO_DIST_DIR) : path.join(__dirname, "..", "dist");
// Development only (e.g. http://localhost:5173); ignored by installed builds.
const DEV_URL = !app.isPackaged && process.env.FOLIO_DEV_URL ? new URL(process.env.FOLIO_DEV_URL).origin : null;
const isAppUrl = (url) => {
  try { return url.startsWith("app://folio/") || (!!DEV_URL && new URL(url).origin === DEV_URL); } catch { return false; }
};

// Sent as a response header on app:// (see csp.cjs). The page never needs the network here: PDFs are
// read from disk, and "Open a link" downloads happen in this process.
const CSP = csp({ connect: "'self' data: blob:" });

function isTrustedSender(event) {
  // M14/T04: the screenshot overlay is a second BrowserWindow, so it must be trusted too —
  // otherwise its dictionary/translate IPC calls are rejected as "Untrusted sender".
  const trusted = (win && event.sender === win.webContents)
    || (overlayWin && event.sender === overlayWin.webContents);
  if (!trusted) return false;
  const url = event.senderFrame?.url ?? "";
  return isAppUrl(url);
}

// Title bar colours follow the app theme (see src/styles.css --bg). Height is one pixel short of
// --topbar-h so the toolbar's bottom border runs underneath the window controls.
const TITLEBAR = {
  dark: { color: "#171717", symbolColor: "#edece9", height: 51 },
  light: { color: "#f5f4f1", symbolColor: "#1c1b19", height: 51 },
};

const IS_MAC = process.platform === "darwin";
const IS_LINUX = process.platform === "linux";
// DRPDF 自有更新源：以 package.json 的 build.publish[0] 为唯一事实来源，改仓库名只需改那一处。
const UPDATE_PUBLISH = require("../package.json").build?.publish?.[0] ?? {};
const UPDATE_OWNER = UPDATE_PUBLISH.owner || "shihuanLi";
const UPDATE_REPO = UPDATE_PUBLISH.repo || "DRPDF";
const RELEASES_PAGE = `https://github.com/${UPDATE_OWNER}/${UPDATE_REPO}/releases/latest`;

protocol.registerSchemesAsPrivileged([
  { scheme: "app", privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
]);

let win = null;
let overlayWin = null;
let screenshotHotkey = "CommandOrControl+Shift+S";
let printMenuItem = null;
const OPENABLE = /\.(pdf|docx?)$/i;
const pendingFiles = filesFromArgs(process.argv);
let rendererReady = false;

// macOS hands files to the app through "open-file" (Finder, the Dock, "Open With") rather than argv.
// It can fire before the app is ready, so register it right away.
app.on("open-file", (event, file) => {
  event.preventDefault();
  if (!OPENABLE.test(file)) return;
  if (win && rendererReady) {
    if (!TEST_HIDDEN) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
    void sendFile(file);
  } else {
    pendingFiles.push(file);
    if (app.isReady() && !win) createWindow();
  }
});

function filesFromArgs(argv, cwd = process.cwd()) {
  return argv.slice(1).filter(a => !a.startsWith("-") && OPENABLE.test(a))
    .map(file => path.resolve(cwd, file)).filter(file => fs.existsSync(file));
}

// The read is async and size-capped like URL downloads: a huge file or a slow network
// share shouldn't freeze the main process or balloon memory in two processes.
async function sendFiles(files) {
  for (const file of files) await sendFile(file);
}

async function sendFile(file) {
  const target = win;
  if (!file || !target) return;
  if (WORD_FILE.test(file)) return sendWordFile(file, target);
  try {
    checkDiskPath(file);
    const data = await readRegular(await resolvePath(file));
    if (!target.isDestroyed()) target.webContents.send("folio:open-file", { name: path.basename(file), data });
  } catch (err) {
    dialog.showErrorBox(isZh() ? "无法打开文件" : "Couldn't open file", `${file}\n\n${err.userMessage ?? err.message}`);
  }
}

// A Word document opens as a PDF, saved next to it ("Report.docx" gets "Report.pdf") so it's there to share
// afterwards. A folder Folio can't write to (a read-only share) just means the PDF isn't kept.
async function sendWordFile(file, target) {
  const send = (channel, payload) => { if (!target.isDestroyed()) target.webContents.send(channel, payload); };
  const original = path.basename(file);
  const token = crypto.randomUUID();
  send("folio:converting", { name: original, token });
  try {
    send("folio:open-file", { ...await openWord(file, (msg) => logConvert(`${file}: ${msg}`)), token });
  } catch (error) {
    logConvert(`${file}: ${error?.stack || error}`);
    send("folio:open-failed", { token, message: ((isZh() ? `无法将“${original}”转换为 PDF。` : `Couldn't convert “${original}” to PDF.`) + ` ${error?.userMessage ?? ""}`).trim() });
  }
}

function logConvert(msg) {
  try {
    fs.appendFileSync(path.join(app.getPath("userData"), "convert.log"), `${new Date().toISOString()} ${msg}\n`);
  } catch {}
}

// ── Auto-update ──────────────────────────────────────────────────────
// DRPDF 使用自有 GitHub 更新源（见 package.json build.publish -> shihuanLi/DRPDF）：
// 安装版（Windows NSIS / Linux AppImage）启动时与手动检查均走 electron-updater，
// 发现新版本自动下载，下载完成后用户点「重启并更新」或退出时自动安装。
// 便携版与开发版无法自我覆盖安装，保持 "unsupported"。
let autoUpdater = null;
let updateReady = null;
let updateStatus = { state: "idle" };
let updatesEnabled = false;
let automaticUpdates = true;
let activeUpdate = null;
const UPDATE_INTERVAL_MS = 4 * 60 * 60 * 1000;

function loadUpdatePreference() {
  try {
    automaticUpdates = JSON.parse(fs.readFileSync(path.join(app.getPath("userData"), "update-settings.json"), "utf8")).enabled !== false;
  } catch { automaticUpdates = true; }
}

function saveUpdatePreference(enabled) {
  if (typeof enabled !== "boolean") throw new Error("Invalid auto-update preference");
  const filename = path.join(app.getPath("userData"), "update-settings.json");
  fs.writeFileSync(filename + ".tmp", JSON.stringify({ enabled }));
  fs.renameSync(filename + ".tmp", filename);
  automaticUpdates = enabled;
  if (autoUpdater) autoUpdater.autoInstallOnAppQuit = enabled;
  if (!enabled && activeUpdate && !activeUpdate.manual) activeUpdate.token?.cancel();
  if (enabled) void checkForUpdates();
  return enabled;
}

function logUpdate(msg) {
  try {
    fs.appendFileSync(path.join(app.getPath("userData"), "update.log"), `${new Date().toISOString()} ${msg}\n`);
  } catch {}
}

function setUpdateStatus(status) {
  updateStatus = status;
  win?.webContents.send("folio:update-status-changed", status);
}

async function checkForUpdates(manual = false) {
  // Keep the reason (e.g. "system" for apt-managed copies) when a manual check finds updates unsupported.
  if (!updatesEnabled) return setUpdateStatus(updateStatus.state === "unsupported" ? updateStatus : { state: "unsupported" });
  if ((!manual && !automaticUpdates) || updateReady || activeUpdate) return;
  const operation = { manual, token: null };
  activeUpdate = operation;
  try {
    if (!autoUpdater) loadUpdater();
    const result = await autoUpdater.checkForUpdates();
    if (result?.isUpdateAvailable && NOTIFY_ONLY) {
      setUpdateStatus({ state: "available", version: result.updateInfo.version });
    } else if (result?.isUpdateAvailable && (manual || automaticUpdates)) {
      operation.token = result.cancellationToken;
      setUpdateStatus({ state: "downloading", version: result.updateInfo.version, percent: 0 });
      await autoUpdater.downloadUpdate(result.cancellationToken);
      if (operation.token?.cancelled && !updateReady) setUpdateStatus({ state: "idle" });
    } else if (result?.isUpdateAvailable) setUpdateStatus({ state: "idle" });
  } catch (error) {
    if (operation.token?.cancelled) setUpdateStatus({ state: "idle" });
    else setUpdateStatus({ state: "error", message: String(error?.message || error).split("\n")[0] });
  } finally { activeUpdate = null; }
}

/** How this copy was installed, which decides how it can be updated. */
function installKind() {
  if (!app.isPackaged) return "development";
  if (process.env.PORTABLE_EXECUTABLE_FILE) return "portable";
  if (IS_LINUX) return process.env.APPIMAGE ? "appimage" : "package";
  return "installed";
}

function installLocation() {
  if (process.env.PORTABLE_EXECUTABLE_FILE || process.env.APPIMAGE) {
    return path.dirname(process.env.PORTABLE_EXECUTABLE_FILE || process.env.APPIMAGE);
  }
  const exeDir = path.dirname(app.getPath("exe"));
  // Inside a packaged .app the exe lives in Contents/MacOS; the install folder is where the .app sits.
  return IS_MAC && /\.app[\/\\]Contents[\/\\]MacOS$/.test(exeDir) ? path.resolve(exeDir, "..", "..", "..") : exeDir;
}

// macOS only installs updates signed with an Apple Developer ID. Release builds made with the Developer ID
// certificate set folioMacSigned (see .github/workflows/release-build.yml); other Mac builds are told about
// new versions and download them from the releases page.
const MAC_SIGNED = !!require("../package.json").folioMacSigned;
const NOTIFY_ONLY = IS_MAC && !MAC_SIGNED;

function setupAutoUpdate() {
  loadUpdatePreference();
  // Installed Windows builds, Linux AppImages, and Macs check for updates. Dev runs and the portable Windows exe
  // don't; Linux packages (.deb) are updated by apt along with the rest of the system.
  // FOLIO_UPDATE_TEST lets the unpacked build be tested.
  const kind = installKind();
  if (kind === "package") {
    updateStatus = { state: "unsupported", message: "system" };
    return;
  }
  if ((kind === "development" && !process.env.FOLIO_UPDATE_TEST) || kind === "portable") {
    updateStatus = { state: "unsupported" };
    return;
  }
  updatesEnabled = true;
  // Avoid reading the updater and its dependencies from the AppImage before the first paint.
  win.once("ready-to-show", () => void checkForUpdates());
  setInterval(() => void checkForUpdates(), UPDATE_INTERVAL_MS);
}

function loadUpdater() {
  autoUpdater = require("electron-updater").autoUpdater;
  if (!app.isPackaged) autoUpdater.forceDevUpdateConfig = true; // reads dev-app-update.yml
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = automaticUpdates;
  autoUpdater.logger = { info: logUpdate, warn: logUpdate, error: logUpdate, debug() {} };
  autoUpdater.on("checking-for-update", () => setUpdateStatus({ state: "checking" }));
  autoUpdater.on("update-not-available", () => setUpdateStatus({ state: "latest", checkedAt: Date.now() }));
  autoUpdater.on("download-progress", (p) =>
    setUpdateStatus({ state: "downloading", version: updateStatus.version, percent: Math.round(p.percent) }),
  );
  autoUpdater.on("update-downloaded", (info) => {
    updateReady = info.version;
    setUpdateStatus({ state: "ready", version: info.version });
  });
  autoUpdater.on("error", (err) => {
    logUpdate(`error: ${err?.stack || err}`);
    setUpdateStatus({ state: "error", message: String(err?.message || err).split("\n")[0] });
  });
  logUpdate(`DRPDF ${app.getVersion()} (${process.arch}) starting update checks`);
}

function createWindow() {
  let savedWindow = null;
  const windowStatePath = path.join(app.getPath("userData"), "window-state.json");
  try {
    const saved = JSON.parse(fs.readFileSync(windowStatePath, "utf8"));
    const bounds = saved.bounds;
    if (bounds && [bounds.x, bounds.y, bounds.width, bounds.height].every(Number.isFinite) && bounds.width >= 600 && bounds.height >= 400) {
      const area = screen.getDisplayMatching(bounds).workArea;
      savedWindow = { bounds: { width: Math.min(bounds.width, area.width), height: Math.min(bounds.height, area.height),
        x: Math.max(area.x, Math.min(bounds.x, area.x + area.width - Math.min(bounds.width, area.width))),
        y: Math.max(area.y, Math.min(bounds.y, area.y + area.height - Math.min(bounds.height, area.height))) }, maximized: saved.maximized === true };
    }
  } catch {}
  const theme = "dark"; // the page reports its real theme on load via folio:theme
  win = new BrowserWindow({
    width: 1360,
    height: 900,
    ...(savedWindow?.bounds ?? {}),
    minWidth: 420,
    minHeight: 480,
    show: false,
    backgroundColor: TITLEBAR[theme].color,
    title: "DRPDF",
    icon: path.join(__dirname, "icon.png"),
    titleBarStyle: "hidden",
    // macOS keeps its traffic lights (inset into the top bar); Windows and Linux draw their window
    // buttons as an overlay on the right.
    ...(IS_MAC ? { trafficLightPosition: { x: 18, y: 18 } } : { titleBarOverlay: TITLEBAR[theme] }),
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      // The renderer only needs the paper size. Keep the OS region in the main process.
      additionalArguments: [`--folio-paper=${defaultPaper(TEST_REGION ?? app.getLocaleCountryCode())}`],
      contextIsolation: true,
      sandbox: true,
      plugins: true, // Chromium's PDF viewer, used for printing
      // A hidden window is throttled like a background tab; tests need it to render at full speed.
      ...(TEST_HIDDEN ? { backgroundThrottling: false } : {}),
    },
  });

  const cameraOwner = win.webContents;
  const trustedCameraOrigin = isAppUrl;
  // Folio's own page may write (never read) the clipboard, for its Copy buttons.
  // M14/T05: the screenshot overlay offers a Copy button too, so grant it the same sanitized write.
  const clipboardWrite = (contents, permission, url) =>
    (contents === cameraOwner || contents === overlayWin?.webContents)
      && permission === "clipboard-sanitized-write" && isAppUrl(url ?? "");
  cameraOwner.session.setPermissionCheckHandler((contents, permission, origin, details) =>
    contents === cameraOwner && permission === "media" && trustedCameraOrigin(details.requestingUrl || origin) && details.mediaType === "video");
  cameraOwner.session.setPermissionRequestHandler((contents, permission, callback, details) => {
    if (clipboardWrite(contents, permission, details.requestingUrl)) return callback(true);
    if (contents !== cameraOwner || permission !== "media" || !details.isMainFrame
      || !trustedCameraOrigin(details.requestingUrl) || !details.mediaTypes?.length
      || details.mediaTypes.some(type => type !== "video")) return callback(false);
    dialog.showMessageBox(win, { type: "question", title: isZh() ? "使用摄像头拍摄签名？" : "Use camera for signature?", message: isZh() ? "是否允许 DRPDF 使用摄像头拍摄签名？" : "Allow DRPDF to use your camera to capture a signature?",
      detail: isZh() ? "摄像头画面仅在本机处理，不会请求麦克风权限。" : "Camera images are processed on this device. No microphone is requested.", buttons: [isZh() ? "允许使用摄像头" : "Allow camera", isZh() ? "取消" : "Cancel"], defaultId: 1, cancelId: 1 })
      .then(result => callback(result.response === 0)).catch(() => callback(false));
  });

  win.once("ready-to-show", () => {
    if (TEST_HIDDEN) {
      // macOS moves a window back onto the screen as it is shown, wherever it was put. A window that is never
      // shown still paints there (Electron starts it in Chromium's headless mode), so tests can leave it unshown.
      if (IS_MAC) return;
      // Elsewhere a never-shown window doesn't paint, so tests couldn't screenshot it. Show it off-screen instead,
      // without taking focus or adding a taskbar button.
      win.setSkipTaskbar(true);
      win.setPosition(-32000, -32000);
      win.showInactive();
      return;
    }
    if (savedWindow?.maximized) win.maximize();
    win.show();
  });
  const saveWindow = () => {
    if (!win || win.isDestroyed() || win.isMinimized() || win.isFullScreen()) return;
    try {
      fs.writeFileSync(windowStatePath, JSON.stringify({ bounds: win.getNormalBounds(), maximized: win.isMaximized() }));
    } catch {}
  };
  let windowTimer;
  const scheduleWindowSave = () => { clearTimeout(windowTimer); windowTimer = setTimeout(saveWindow, 300); };
  win.on("resize", scheduleWindowSave);
  win.on("move", scheduleWindowSave);
  win.on("close", saveWindow);
  // Native menu accelerators (especially Cmd+W on macOS) run before a DOM keydown.
  win.webContents.on("before-input-event", (event, input) => {
    if (input.type !== "keyDown" || input.alt) return;
    let command;
    if (input.control && input.key === "Tab") command = input.shift ? "previous" : "next";
    else if (!input.shift && (IS_MAC ? input.meta : input.control)) {
      if (input.key.toLowerCase() === "t") command = "new";
      if (input.key.toLowerCase() === "w") command = "close";
    }
    if (command) { event.preventDefault(); win.webContents.send("folio:tab-command", command); }
  });
  win.loadURL(DEV_URL ? DEV_URL + "/" : "app://folio/index.html");

  // Links inside PDFs open in the default browser, never in-app (see openLink).
  win.webContents.setWindowOpenHandler(({ url }) => {
    void openLink(url);
    return { action: "deny" };
  });
  // Subframes (the print frame) may only show Folio pages, local blob: PDFs, and Chromium's built-in PDF viewer.
  const PDF_VIEWER = "chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai/";
  win.webContents.on("will-frame-navigate", (e) => {
    const allowed = isAppUrl(e.url) || e.url.startsWith("blob:app://folio/") || e.url.startsWith(PDF_VIEWER) || e.url === "about:blank";
    if (!e.isMainFrame && !allowed) e.preventDefault();
  });
  win.webContents.on("will-navigate", (e, url) => {
    if (!isAppUrl(url)) {
      e.preventDefault();
      if (/^https?:/.test(url)) void openLink(url);
    }
  });

  // The page blocks unload while annotations are unsaved; ask instead of silently refusing to close.
  win.webContents.on("will-prevent-unload", (e) => {
    const choice = dialog.showMessageBoxSync(win, {
      type: "question",
      buttons: [isZh() ? "不保存并关闭" : "Close without saving", isZh() ? "取消" : "Cancel"],
      defaultId: 1,
      cancelId: 1,
      title: isZh() ? "未保存的更改" : "Unsaved changes",
      message: isZh() ? "有一个或多个标签页包含未保存的更改。" : "One or more tabs have unsaved changes.",
      detail: isZh() ? `请在每个标记的标签页中按 ${IS_MAC ? "⌘S" : "Ctrl+S"} 保存副本，然后再关闭 DRPDF。` : `Press ${IS_MAC ? "⌘S" : "Ctrl+S"} in each marked tab to save a copy before closing DRPDF.`,
    });
    if (choice === 0) e.preventDefault();
  });

  win.on("closed", () => { clearTimeout(windowTimer); win = null; rendererReady = false; if (printMenuItem) printMenuItem.enabled = false; });
}

// ── M14/T04+T05: screenshot → selection → OCR → offline translation ───────────────────────────
// The overlay shares the main window's preload and default session, so it inherits the app://
// protocol, CSP and clipboard-write permission. It is created only AFTER the screen is captured,
// otherwise the capture would contain the overlay itself.
function createOverlay(dataUrl) {
  const previous = overlayWin;
  if (previous && !previous.isDestroyed()) previous.close();
  overlayWin = new BrowserWindow({
    fullscreen: true,
    frame: false,
    transparent: true,
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    movable: false,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      backgroundThrottling: false,
    },
  });
  // Bind every handler to this exact instance: a stale "closed" event from a previous
  // overlay must not clear the reference to the new one (that would break IPC trust).
  const current = overlayWin;
  // M16/T01: global Escape safety net while the overlay is open, even if keyboard focus is
  // stuck elsewhere. Unregistered on close so main-window dialogs keep their own Escape key.
  if (!TEST_HIDDEN) {
    globalShortcut.register("Escape", () => {
      if (overlayWin && !overlayWin.isDestroyed()) overlayWin.close();
    });
  }
  current.loadURL(DEV_URL ? DEV_URL + "/screenshot.html" : "app://folio/screenshot.html");
  current.once("ready-to-show", () => {
    if (current.isDestroyed()) return;
    // The preload caches this event, so a React mount that happens later still receives the image.
    current.webContents.send("folio:screenshot-result", dataUrl);
    current.show();
    // M16/T01: claim keyboard focus so the overlay's Escape handler actually receives keys.
    current.focus();
    current.webContents.focus();
  });
  current.on("closed", () => {
    if (!TEST_HIDDEN) globalShortcut.unregister("Escape");
    if (overlayWin === current) overlayWin = null;
    if (win && !win.isDestroyed() && !TEST_HIDDEN) win.show();
  });
}

async function startScreenshot() {
  try {
    // A zero thumbnailSize means "don't generate thumbnails at all", which would give us an
    // empty image. Ask for the primary display at native resolution instead (better OCR too).
    const display = screen.getPrimaryDisplay();
    const scale = display.scaleFactor || 1;
    const thumbnailSize = {
      width: Math.max(1, Math.round(display.size.width * scale)),
      height: Math.max(1, Math.round(display.size.height * scale)),
    };
    const sources = await desktopCapturer.getSources({ types: ["screen"], thumbnailSize });
    const source = sources[0];
    if (!source || source.thumbnail.isEmpty()) return;
    const dataUrl = source.thumbnail.toDataURL();
    if (!dataUrl) return;
    createOverlay(dataUrl);
  } catch (error) {
    // A missing screen-recording permission shows up here; never take down the app for it.
    logConvert(`screenshot failed: ${error?.stack || error}`);
  }
}

function setupMacMenu() {
  if (!IS_MAC) return;
  const menu = Menu.buildFromTemplate([
    { role: "appMenu" },
    {
      label: isZh() ? "文件" : "File",
      submenu: [
        {
          id: "file-print",
          label: isZh() ? "打印…" : "Print…",
          accelerator: "CommandOrControl+P",
          enabled: false,
          click: () => {
            if (win && !win.isDestroyed()) win.webContents.send("folio:menu-command", "print");
          },
        },
        { type: "separator" },
        { role: "close" },
      ],
    },
    { role: "editMenu" },
    { role: "viewMenu" },
    { role: "windowMenu" },
  ]);
  printMenuItem = menu.getMenuItemById("file-print");
  Menu.setApplicationMenu(menu);
}

const MAX_URL_PDF_BYTES = MAX_DOCUMENT_BYTES;

// Shown in dialogs: long enough to see where a link goes, short enough that the dialog stays readable.
const shortUrl = (url) => (url.href.length > 300 ? url.href.slice(0, 300) + "…" : url.href);

// Folio's own links (src/ai.ts) open without asking.
const FOLIO_LINKS = new Set([
  "https://chatgpt.com/settings/usage",
  "https://claude.com/claude-code",
  "https://antigravity.google/docs/getting-started",
  "https://aistudio.google.com/apikey",
]);
let askingAboutLink = false;

// Links open in the browser (mailto: in the mail app), never in Folio, and only once the user has seen where they go:
// a PDF decides both a link's address and its clickable area, which can be invisible and cover the whole page.
async function openLink(rawUrl) {
  let url;
  try { url = new URL(rawUrl); } catch { return; }
  if (url.protocol !== "http:" && url.protocol !== "https:" && url.protocol !== "mailto:") return;
  if (!FOLIO_LINKS.has(url.href)) {
    if (askingAboutLink || !win) return; // one question at a time
    askingAboutLink = true;
    const mail = url.protocol === "mailto:";
    const { response } = await dialog.showMessageBox(win, {
      type: "question",
      title: isZh() ? "打开链接？" : "Open link?",
      message: mail ? (isZh() ? "在邮件应用中打开此邮件链接？" : "Open this email link in your mail app?") : (isZh() ? `在浏览器中打开 ${url.host}？` : `Open ${url.host} in your browser?`),
      detail: shortUrl(url),
      buttons: [mail ? (isZh() ? "打开邮件应用" : "Open mail app") : (isZh() ? "打开链接" : "Open link"), isZh() ? "取消" : "Cancel"],
      defaultId: 0,
      cancelId: 1,
    }).finally(() => { askingAboutLink = false; });
    if (response !== 0) return;
  }
  await shell.openExternal(url.href);
}

// Asked before Folio opens an address on this computer or the local network, here rather than in the page: a document
// that managed to run code in the page could otherwise use Folio to reach them.
async function confirmLocalAddress(url, addresses, signal) {
  const { response } = await dialog.showMessageBox(win, {
    signal, // closing the tab that asked dismisses the question, as if Cancel was chosen
    type: "warning",
    title: isZh() ? "打开本机地址？" : "Open a local address?",
    message: isZh() ? `打开 ${url.host}？` : `Open ${url.host}?`,
    detail: isZh() ? `是否允许 ${url.origin} 连接以下解析出的地址？\n\n${addresses.join(", ")}\n\n${shortUrl(url)}` : `Allow ${url.origin} to connect to the following resolved addresses?\n\n${addresses.join(", ")}\n\n${shortUrl(url)}`,
    buttons: [isZh() ? "打开" : "Open", isZh() ? "取消" : "Cancel"],
    defaultId: 1,
    cancelId: 1,
  });
  return response === 0;
}

// The name a download gets: from Content-Disposition when the server sends one, else the URL's last segment.
function pdfNameFromResponse(url, disposition) {
  const match = /filename\*=(?:UTF-8'')?([^;]+)|filename="?([^";]+)"?/i.exec(disposition || "");
  let name = (match?.[1] || match?.[2] || "").trim();
  try { name = decodeURIComponent(name || url.pathname.split("/").filter(Boolean).pop() || ""); } catch {}
  return safePdfName(name, url.hostname);
}

// Desktop PDF downloads use the same pinned network policy as webpage capture.
// Resolves to { name, data } or { error } (error text is shown to the user as-is), or to { cancelled: true }
// once `signal` aborts.
async function downloadPdf(url, approvedLocal, signal) {
  const ses = session.fromPartition(`folio-download-${crypto.randomUUID()}`); // in-memory only
  const guard = await guardSession(ses, session.defaultSession, approvedLocal, app);
  if (signal.aborted) {
    guard.close();
    return { cancelled: true };
  }
  return new Promise((resolve) => {
    let done = false;
    const request = net.request({ url: url.toString(), redirect: "manual", session: ses, cache: "no-store" });
    const finish = (result) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (result.error || result.webpage) request.abort();
      resolve(result);
    };
    // The minute is for a silent connection, not for the whole file: a large PDF on a slow connection keeps
    // going for as long as data arrives.
    let timer;
    const alive = () => {
      clearTimeout(timer);
      if (!done) timer = setTimeout(() => finish({ error: isZh() ? "下载超时。" : "The download timed out." }), 60_000);
    };
    alive();
    request.on("redirect", alive);
    request.on("response", (response) => { alive(); response.on("data", alive); });
    signal.addEventListener("abort", () => { finish({ cancelled: true }); request.abort(); }, { once: true });
    let hops = 0;
    request.setHeader("Accept", "application/pdf,*/*;q=0.8");
    // Track redirects ourselves: the final address usually carries the real file name.
    request.on("redirect", (_status, _method, redirectUrl) => {
      const next = new URL(redirectUrl, url);
      if (++hops > 10) return finish({ error: isZh() ? "该链接重定向次数过多。" : "That link redirects too many times." });
      if (next.protocol !== "http:" && next.protocol !== "https:") return finish({ error: isZh() ? "该链接重定向到了 DRPDF 无法打开的地址。" : "That link redirects somewhere DRPDF can't open." });
      url = next;
      request.followRedirect();
    });
    request.on("error", () => finish({ error: guard.refusedLocal()
      ? (isZh() ? "该链接指向本地网络地址，DRPDF 未继续访问。" : "That link leads to a local network address, so DRPDF didn't follow it.") : (isZh() ? `无法连接 ${url.hostname}。` : `Couldn't reach ${url.hostname}.`) }));
    request.on("response", (response) => {
      if (response.statusCode < 200 || response.statusCode >= 300) {
        return finish({ error: isZh() ? `服务器返回了 ${response.statusCode}${response.statusMessage ? " " + response.statusMessage : ""}。` : `The server responded with ${response.statusCode}${response.statusMessage ? " " + response.statusMessage : ""}.` });
      }
      const header = (key) => [].concat(response.headers[key] ?? [])[0];
      // A webpage: stop downloading and let the caller render it to PDF instead.
      if (/\b(text\/html|application\/xhtml\+xml)\b/i.test(header("content-type") ?? "")) {
        return finish({ webpage: url.toString() });
      }
      const tooBig = { error: isZh() ? "该 PDF 超过 300 MB。" : "That PDF is larger than 300 MB." };
      if (Number(header("content-length")) > MAX_URL_PDF_BYTES) return finish(tooBig);
      const chunks = [];
      let size = 0;
      let verifiedHeader = false;
      const checkHeader = (head) => {
        if (head.subarray(0, 1024).indexOf("%PDF-") >= 0) return true;
        // Some servers don't label HTML; recognize it by its start.
        if (/^\s*(<!doctype html|<html|<head|<body)/i.test(head.subarray(0, 512).toString("latin1"))) {
          finish({ webpage: url.toString() });
        } else {
          finish({ error: isZh() ? "该链接不是 PDF 或网页。" : "That link isn't a PDF or a webpage." });
        }
        return false;
      };
      response.on("data", (chunk) => {
        if (done) return;
        size += chunk.byteLength;
        if (size > MAX_URL_PDF_BYTES) return finish(tooBig);
        chunks.push(chunk);
        if (!verifiedHeader && size >= 1024) {
          verifiedHeader = true;
          checkHeader(Buffer.concat(chunks, 1024));
        }
      });
      response.on("error", () => finish({ error: isZh() ? "下载已中断。" : "The download was interrupted." }));
      response.on("end", () => {
        if (done) return;
        const data = Buffer.concat(chunks);
        if (!verifiedHeader && !checkHeader(data)) return;
        finish({ name: pdfNameFromResponse(url, header("content-disposition")), data });
      });
    });
    request.end();
  }).finally(guard.close);
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  // A second launch (e.g. double-clicking another PDF) hands its file to the running window.
  app.on("second-instance", (_e, argv, cwd) => {
    const files = filesFromArgs(argv, cwd);
    if (!win || !rendererReady) {
      pendingFiles.push(...files);
      if (!win && app.isReady()) createWindow();
      return;
    }
    if (!TEST_HIDDEN) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
    void sendFiles(files);
  });

  app.whenReady().then(() => {
    protocol.handle("app", async (req) => {
      const { host, pathname } = new URL(req.url);
      if (host !== "folio") return new Response("Not found", { status: 404 });
      let file;
      try { file = path.normalize(path.join(DIST, decodeURIComponent(pathname))); } catch { return new Response("Bad request", { status: 400 }); }
      if (!file.startsWith(DIST + path.sep)) return new Response("Forbidden", { status: 403 });
      const response = await net.fetch(pathToFileURL(file).toString());
      const headers = new Headers(response.headers);
      headers.set("Content-Security-Policy", CSP);
      return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
    });

    // Only Folio's own page may call into the main process.
    const handle = (channel, listener) => ipcMain.handle(channel, (event, ...args) => {
      if (!isTrustedSender(event)) throw new Error("Untrusted sender");
      return listener(event, ...args);
    });
    const on = (channel, listener) => ipcMain.on(channel, (event, ...args) => {
      if (isTrustedSender(event)) listener(event, ...args);
    });

    ai.register(handle, (channel, payload) => win?.webContents.send(channel, payload), { confirmLocal: (url, addresses) => confirmLocalAddress(url, addresses) });
    registerPrinting(handle, () => win);
    dictionary.register(handle);
    spellcheck.register(handle);
    draftExport.register(handle, () => win);
    // M24: rebind the global screenshot hotkey from the Keyboard shortcuts dialog.
    handle("folio:set-screenshot-shortcut", (_event, accelerator) => registerScreenshotHotkey(accelerator));

    handle("folio:ready", () => {
      rendererReady = true;
      const files = pendingFiles.splice(0);
      if (files.length) setTimeout(() => void sendFiles(files), 0);
      return files.length > 0;
    });
    // Word documents picked or dropped in Folio (PDFs are read by the page itself).
    handle("folio:open-document", (_event, file) => {
      if (typeof file !== "string" || !WORD_FILE.test(file) || !path.isAbsolute(file)) throw new Error("Not a Word document");
      return openWord(file, (msg) => logConvert(`${file}: ${msg}`));
    });
    // PDF links open directly; webpages are converted to a PDF first. An address on this computer or the local
    // network opens only once the user agrees (cancelling resolves to { cancelled: true }).
    // One link opens at a time. The page names its request so it can stop it (a closed tab, another document
    // opened instead): an abandoned link would otherwise keep every other one waiting until it timed out.
    let importing = null;
    handle("folio:fetch-pdf", async (_event, rawUrl, id) => {
      let url;
      try { url = new URL(typeof rawUrl === "string" && rawUrl.length <= 8192 ? rawUrl.trim() : ""); }
      catch { return { error: isZh() ? "这不是有效的网址。" : "That isn't a valid web address." }; }
      if (url.protocol !== "http:" && url.protocol !== "https:") return { error: isZh() ? "只能打开 http:// 和 https:// 链接。" : "Only http:// and https:// links can be opened." };
      if (importing) return { error: isZh() ? "另一个链接仍在打开中。" : "Another link is still opening." };
      const controller = new AbortController();
      const { signal } = controller;
      importing = { id: typeof id === "string" ? id : "", controller };
      try {
        const destination = await resolveDestination(url, session.defaultSession);
        if (signal.aborted) return { cancelled: true };
        if (destination.local && !(await confirmLocalAddress(url, destination.addresses, signal))) return { cancelled: true };
        const approved = destination.local ? destination : null;
        const result = await downloadPdf(url, approved, signal);
        if (!result.webpage) return result;
        return await captureWebpage(result.webpage, approved?.origin === new URL(result.webpage).origin ? approved : null, signal);
      } catch {
        return signal.aborted ? { cancelled: true } : { error: isZh() ? `无法与 ${url.hostname} 建立已验证的连接。` : `Couldn't open a verified connection to ${url.hostname}.` };
      } finally { importing = null; }
    });
    handle("folio:cancel-fetch-pdf", (_event, id) => {
      if (importing?.id && importing.id === id) importing.controller.abort();
      return true;
    });
    handle("folio:app-info", () => ({ version: app.getVersion(), mode: installKind(), location: installLocation(), platform: process.platform,
      notifyOnly: NOTIFY_ONLY }));
    handle("folio:open-installation", () => shell.openPath(installLocation()));
    handle("folio:open-download", () => shell.openExternal(RELEASES_PAGE));
    handle("folio:download-ocr-model", async (_event, code) => {
      const { downloadOcrModel } = await import("./ocr-download.mjs");
      return downloadOcrModel(code, (url, options) => net.fetch(url, options));
    });
    handle("folio:update-state", () => updateStatus);
    handle("folio:auto-update-setting", () => automaticUpdates);
    handle("folio:set-auto-update-setting", (_event, enabled) => saveUpdatePreference(enabled));
    on("folio:check-update", () => void checkForUpdates(true));
    on("folio:install-update", () => {
      if (updateReady) autoUpdater.quitAndInstall(true, true);
    });
    on("folio:can-print", (_e, enabled) => {
      if (printMenuItem) printMenuItem.enabled = !!enabled && !!win && !win.isDestroyed();
    });
    // Mirror the renderer's UI language so main-process native dialogs use the same locale.
    on("folio:set-locale", (_e, locale) => {
      try {
        const file = path.join(app.getPath("userData"), "folio-locale.json");
        fs.writeFileSync(file + ".tmp", JSON.stringify({ locale: locale === "zh" ? "zh" : "en" }));
        fs.renameSync(file + ".tmp", file);
      } catch {}
    });
    on("folio:theme", (_e, theme) => {
      if (win && Object.hasOwn(TITLEBAR, theme)) {
        if (!IS_MAC) win.setTitleBarOverlay(TITLEBAR[theme]);
        win.setBackgroundColor(TITLEBAR[theme].color);
      }
    });

    // M14/T04+T05: screen capture can be started from the main window (or a test) as well as the hotkey.
    handle("folio:capture-screen", () => { void startScreenshot(); return true; });
    on("folio:screenshot-done", () => { if (overlayWin && !overlayWin.isDestroyed()) overlayWin.close(); });
    // M17: the overlay's "connect AI" entry closes itself and opens Ask AI settings in the main window.
    handle("folio:open-ai-settings", () => {
      if (overlayWin && !overlayWin.isDestroyed()) overlayWin.close();
      if (win && !win.isDestroyed()) {
        win.show();
        win.webContents.send("folio:open-ai-settings");
      }
      return true;
    });

    setupMacMenu();
    createWindow();
    setupAutoUpdate();
    // Hidden test launches don't steal the global hotkey from the developer's machine.
    if (!TEST_HIDDEN) {
      registerScreenshotHotkey("CommandOrControl+Shift+S");
    }
  });

  // M24: rebindable global screenshot hotkey, persisted by the renderer in localStorage.
  function registerScreenshotHotkey(accelerator) {
    if (TEST_HIDDEN) return true;
    const safe = typeof accelerator === "string" && accelerator.trim() ? accelerator.trim() : "CommandOrControl+Shift+S";
    globalShortcut.unregister(screenshotHotkey);
    const registered = globalShortcut.register(safe, () => {
      if (overlayWin && !overlayWin.isDestroyed()) overlayWin.close();
      else void startScreenshot();
    });
    if (registered) screenshotHotkey = safe;
    else logConvert(`Couldn't register the screenshot shortcut: ${safe}`);
    return registered;
  }

  // macOS apps stay running with no windows; clicking the Dock icon opens a new one.
  app.on("window-all-closed", () => { if (!IS_MAC) app.quit(); });
  app.on("will-quit", () => globalShortcut.unregisterAll());
  app.on("activate", () => { if (app.isReady() && !win) createWindow(); });
}

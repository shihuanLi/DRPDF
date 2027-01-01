// Minimal bridge between the Folio page and the desktop shell.
const { contextBridge, ipcRenderer, webUtils } = require("electron");

// M14/T04: the main process sends the screenshot on ready-to-show, which can happen before the
// overlay's React tree mounts. Cache the last image here so a later subscriber still gets it.
let lastScreenshot = null;
ipcRenderer.on("folio:screenshot-result", (_e, dataUrl) => { lastScreenshot = dataUrl; });

contextBridge.exposeInMainWorld("folioDesktop", {
  getPrinters: () => ipcRenderer.invoke("folio:printers"),
  printSheets: (job) => ipcRenderer.invoke("folio:print-sheets", job),
  /** Called with (name, data, note?) whenever a PDF is opened from Explorer, or a Word document has been converted. */
  onOpenFile(callback) {
    const listener = (_e, file) => callback(file.name, new Uint8Array(file.data), file.note ?? undefined, file.token);
    ipcRenderer.on("folio:open-file", listener);
    return () => ipcRenderer.removeListener("folio:open-file", listener);
  },
  /** Called with the file name when a Word document starts converting, and with a message if it fails. */
  onConverting(callback) {
    const listener = (_e, file) => callback(file.name, file.token);
    ipcRenderer.on("folio:converting", listener);
    return () => ipcRenderer.removeListener("folio:converting", listener);
  },
  onOpenFailed(callback) {
    const listener = (_e, failure) => callback(failure.message, failure.token);
    ipcRenderer.on("folio:open-failed", listener);
    return () => ipcRenderer.removeListener("folio:open-failed", listener);
  },
  onTabCommand(callback) {
    const listener = (_e, command) => callback(command);
    ipcRenderer.on("folio:tab-command", listener);
    return () => ipcRenderer.removeListener("folio:tab-command", listener);
  },
  onMenuCommand(callback) {
    const listener = (_e, command) => callback(command);
    ipcRenderer.on("folio:menu-command", listener);
    return () => ipcRenderer.removeListener("folio:menu-command", listener);
  },
  setCanPrint: (enabled) => ipcRenderer.send("folio:can-print", !!enabled),
  /** Returns the converted PDF to the tab that opened the Word document. */
  openDocument: (file) => ipcRenderer.invoke("folio:open-document", webUtils.getPathForFile(file)),
  ready: () => ipcRenderer.invoke("folio:ready"),
  platform: process.platform,
  defaultPaper: process.argv.includes("--folio-paper=A4") ? "A4" : "Letter",
  openDownload: () => ipcRenderer.invoke("folio:open-download"),
  downloadOcrModel: (code) => ipcRenderer.invoke("folio:download-ocr-model", code),
  /** M14/T04+T05: screenshot overlay bridge. */
  captureScreen: () => ipcRenderer.invoke("folio:capture-screen"),
  /** M24: rebind the global screenshot shortcut. */
  setScreenshotShortcut: (accelerator) => ipcRenderer.invoke("folio:set-screenshot-shortcut", accelerator),
  onScreenshotResult(callback) {
    const listener = (_e, dataUrl) => callback(dataUrl);
    ipcRenderer.on("folio:screenshot-result", listener);
    if (lastScreenshot) callback(lastScreenshot);
    return () => ipcRenderer.removeListener("folio:screenshot-result", listener);
  },
  onScreenshotRequest(callback) {
    const listener = () => callback();
    ipcRenderer.on("folio:screenshot-request", listener);
    return () => ipcRenderer.removeListener("folio:screenshot-request", listener);
  },
  closeScreenshot: () => ipcRenderer.send("folio:screenshot-done"),
  /** M17: from the overlay's "connect AI" entry, close the overlay and open Ask AI settings in the main window. */
  openAiSettings: () => ipcRenderer.invoke("folio:open-ai-settings"),
  onOpenAiSettings(callback) {
    const listener = () => callback();
    ipcRenderer.on("folio:open-ai-settings", listener);
    return () => ipcRenderer.removeListener("folio:open-ai-settings", listener);
  },
  /** Offline dictionary (FR-05 / FR-06 / FR-34). Runs in the main process so the index stays out of the page. */
  dictionary: {
    lookup: (word) => ipcRenderer.invoke("folio:dictionary-lookup", word),
    translate: (text) => ipcRenderer.invoke("folio:dictionary-translate", text),
    status: () => ipcRenderer.invoke("folio:dictionary-status"),
  },
  /**
   * Downloads a PDF from an http(s) link; resolves to { name, data: Uint8Array }, or null if the user said no
   * or the request was stopped with cancelFetchPdf(id).
   */
  async fetchPdf(url, id) {
    const file = await ipcRenderer.invoke("folio:fetch-pdf", url, id);
    if (file.cancelled) return null;
    if (file.error) throw new Error(file.error);
    return { name: file.name, data: new Uint8Array(file.data) };
  },
  cancelFetchPdf: (id) => ipcRenderer.invoke("folio:cancel-fetch-pdf", id),
  getAppInfo: () => ipcRenderer.invoke("folio:app-info"),
  /** Draft Studio offline spellcheck (ECDICT Set in main process) and file exports. */
  spellcheck: (words) => ipcRenderer.invoke("folio:spellcheck-words", { words }),
  spellcheckStatus: () => ipcRenderer.invoke("folio:spellcheck-status"),
  draftExport: {
    docx: (payload) => ipcRenderer.invoke("folio:draft-export-docx", payload),
    pdf: (payload) => ipcRenderer.invoke("folio:draft-export-pdf", payload),
  },
  /** Mirror the renderer UI language into the main process for native dialog text. */
  setLocale: (locale) => ipcRenderer.send("folio:set-locale", locale),
  openInstallation: () => ipcRenderer.invoke("folio:open-installation"),
  setTheme: (theme) => ipcRenderer.send("folio:theme", theme),
  installUpdate: () => ipcRenderer.send("folio:install-update"),
  /** Called with the updater state ({ state, version?, percent?, message? }) now and whenever it changes. */
  onUpdateStatus(callback) {
    const listener = (_e, status) => callback(status);
    ipcRenderer.on("folio:update-status-changed", listener);
    ipcRenderer.invoke("folio:update-state").then(callback);
    return () => ipcRenderer.removeListener("folio:update-status-changed", listener);
  },
  checkForUpdates: () => ipcRenderer.send("folio:check-update"),
  getAutoUpdateEnabled: () => ipcRenderer.invoke("folio:auto-update-setting"),
  setAutoUpdateEnabled: (enabled) => ipcRenderer.invoke("folio:set-auto-update-setting", enabled),
  ai: {
    status: () => ipcRenderer.invoke("folio:ai-status"),
    signInChatGPT: () => ipcRenderer.invoke("folio:ai-chatgpt-signin"),
    signOutChatGPT: () => ipcRenderer.invoke("folio:ai-chatgpt-signout"),
    chatgptWelcomeSeen: () => ipcRenderer.invoke("folio:ai-chatgpt-welcome-seen"),
    chatgptModels: () => ipcRenderer.invoke("folio:ai-chatgpt-models"),
    recheckClaude: () => ipcRenderer.invoke("folio:ai-claude-recheck"),
    recheckAgy: () => ipcRenderer.invoke("folio:ai-agy-recheck"),
    openRouterKey: (action, key) => ipcRenderer.invoke("folio:ai-router-key", action, key),
    openRouterModels: () => ipcRenderer.invoke("folio:ai-router-models"),
    geminiKey: (action, key) => ipcRenderer.invoke("folio:ai-gemini-key", action, key),
    geminiModels: () => ipcRenderer.invoke("folio:ai-gemini-models"),
    customEndpoint: (action, input) => ipcRenderer.invoke("folio:ai-custom-endpoint", action, input),
    customModels: () => ipcRenderer.invoke("folio:ai-custom-models"),
    cnEndpoint: (action, provider, input) => ipcRenderer.invoke("folio:ai-cn-endpoint", action, provider, input),
    cnModels: (provider) => ipcRenderer.invoke("folio:ai-cn-models", provider),
    translate: (request) => ipcRenderer.invoke("folio:ai-translate", request),
    analyze: (request) => ipcRenderer.invoke("folio:ai-analyze", request),
    checkWriting: (request) => ipcRenderer.invoke("folio:ai-check-writing", request),
    scoreWriting: (request) => ipcRenderer.invoke("folio:ai-score-writing", request),
    ask: (request) => ipcRenderer.invoke("folio:ai-ask", request),
    cancel: (id) => ipcRenderer.invoke("folio:ai-cancel", id),
    /** Called with { id, type: "delta" | "done" | "error", text?, message?, code?, link? } for every answer. */
    onEvent(callback) {
      const listener = (_e, event) => callback(event);
      ipcRenderer.on("folio:ai-event", listener);
      return () => ipcRenderer.removeListener("folio:ai-event", listener);
    },
  },
});

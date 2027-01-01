// Draft Studio file exports (Word .docx bytes from renderer, PDF via hidden BrowserWindow printToPDF).
// Supports FOLIO_TEST_EXPORT_DIR for dialog-free automated verification.

const { BrowserWindow, dialog } = require("electron");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

function escapeHtml(text) {
  return String(text ?? "")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function sanitizeFileName(name, ext) {
  const clean = String(name || "Untitled draft")
    .replace(/[\\/:*?"<>|\x00-\x1f]/g, "-")
    .replace(/\.\.+/g, ".")
    .trim()
    .replace(/[-_\s.]+$/, "") || "Untitled draft";
  return `${clean.slice(0, 120)}.${ext}`;
}

function uniquePathInDir(dir, fileName) {
  fs.mkdirSync(dir, { recursive: true });
  const ext = path.extname(fileName);
  const base = fileName.slice(0, fileName.length - ext.length);
  let candidate = path.join(dir, fileName);
  let i = 1;
  while (fs.existsSync(candidate)) {
    candidate = path.join(dir, `${base}-${i}${ext}`);
    i++;
  }
  return candidate;
}

async function resolveTarget(win, fileName, ext, label) {
  const testDir = process.env.FOLIO_TEST_EXPORT_DIR;
  if (testDir && testDir.trim()) {
    return { filePath: uniquePathInDir(testDir.trim(), fileName), canceled: false };
  }
  const options = {
    title: label,
    defaultPath: fileName,
    filters: [{ name: label, extensions: [ext] }],
  };
  const result = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options);
  if (result.canceled || !result.filePath) return { filePath: null, canceled: true };
  return { filePath: result.filePath, canceled: false };
}

/** Strips anything risky and converts non-data: images to text placeholders so print never hangs. */
function preparePrintBodyHtml(rawHtml) {
  let html = String(rawHtml || "");
  html = html
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(script|style|iframe|object|embed|link|meta|form)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, "")
    .replace(/<(script|iframe|object|embed|link|meta)\b[^>]*\/?>/gi, "")
    .replace(/\son[a-zA-Z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/\s(?:srcdoc|formaction)\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "");
  html = html.replace(/<img\b[^>]*>/gi, (tag) => {
    const src = /src="([^"]*)"/i.exec(tag)?.[1] ?? "";
    if (/^data:image\//i.test(src)) return `<img src="${src}" style="max-width:100%;height:auto;">`;
    const alt = /alt="([^"]*)"/i.exec(tag)?.[1] ?? "";
    return `<p class="img-placeholder">[图片: ${alt}]</p>`;
  });
  return html;
}

function buildPrintDocument(title, bodyHtml) {
  return `<!doctype html>
<html><head><meta charset="utf-8"><title>${escapeHtml(title)}</title>
<style>
  @page { size: A4; margin: 18mm 16mm; }
  * { box-sizing: border-box; }
  body { margin: 0; font: 12pt/1.7 "Segoe UI", "Microsoft YaHei", "SimSun", serif; color: #1c1b19; word-wrap: break-word; }
  h1.doc-title { margin: 0 0 14pt; font-size: 22pt; line-height: 1.3; border-bottom: 1.5pt solid #d6d3cc; padding-bottom: 6pt; }
  .doc-body p { margin: 0 0 8pt; }
  .doc-body h1 { font-size: 18pt; margin: 12pt 0 6pt; }
  .doc-body h2 { font-size: 15pt; margin: 10pt 0 5pt; }
  .doc-body h3, .doc-body h4 { font-size: 13pt; margin: 8pt 0 4pt; }
  .doc-body blockquote { margin: 6pt 0 6pt 24pt; padding-left: 10pt; border-left: 2pt solid #d6d3cc; color: #44413c; }
  .doc-body ul, .doc-body ol { margin: 4pt 0 8pt 20pt; padding: 0; }
  .draft-wavy { text-decoration: underline wavy #d93025; text-underline-offset: 3px; }
  .img-placeholder { color: #5c5a55; font-style: italic; }
  .doc-body img { max-width: 100%; height: auto; }
</style></head>
<body><h1 class="doc-title">${escapeHtml(title)}</h1><div class="doc-body">${bodyHtml}</div></body></html>`;
}

async function renderPdfBuffer(title, html) {
  const tmpPath = path.join(os.tmpdir(), `drpdf-draft-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.html`);
  fs.writeFileSync(tmpPath, buildPrintDocument(title, preparePrintBodyHtml(html)), "utf8");
  let printWin = null;
  try {
    printWin = new BrowserWindow({
      show: false,
      width: 900,
      height: 1200,
      webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true },
    });
    printWin.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    const expectedUrl = pathToFileURL(tmpPath).toString();
    printWin.webContents.on("will-navigate", (event, url) => {
      if (url !== expectedUrl) event.preventDefault();
    });
    let timer;
    await Promise.race([
      printWin.loadFile(tmpPath),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("PDF render load timeout")), 20000); }),
    ]).finally(() => clearTimeout(timer));
    return await printWin.webContents.printToPDF({ printBackground: true, pageSize: "A4" });
  } finally {
    if (printWin && !printWin.isDestroyed()) printWin.destroy();
    try { fs.unlinkSync(tmpPath); } catch { /* temp cleanup best-effort */ }
  }
}

function register(handle, getWindow) {
  handle("folio:draft-export-docx", async (_event, payload) => {
    try {
      const title = String(payload?.title || "Untitled draft");
      const raw = payload?.data;
      const bytes = Buffer.isBuffer(raw) ? raw
        : ArrayBuffer.isView(raw) ? Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength)
        : Buffer.from(raw || []);
      if (!bytes.length) return { ok: false, error: "Empty docx payload" };
      const fileName = sanitizeFileName(title, "docx");
      const { filePath, canceled } = await resolveTarget(getWindow?.() ?? null, fileName, "docx", "Export Word");
      if (canceled) return { ok: false, canceled: true };
      fs.writeFileSync(filePath, bytes);
      return { ok: true, path: filePath };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  });

  handle("folio:draft-export-pdf", async (_event, payload) => {
    try {
      if (!BrowserWindow) throw new Error("BrowserWindow unavailable");
      const title = String(payload?.title || "Untitled draft");
      const fileName = sanitizeFileName(title, "pdf");
      const { filePath, canceled } = await resolveTarget(getWindow?.() ?? null, fileName, "pdf", "Export PDF");
      if (canceled) return { ok: false, canceled: true };
      const pdfBuffer = await renderPdfBuffer(title, payload?.html || "");
      fs.writeFileSync(filePath, pdfBuffer);
      return { ok: true, path: filePath };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  });
}

module.exports = { register, renderPdfBuffer };

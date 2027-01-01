import { useEffect, useState, type ReactNode } from "react";
import type { PDFDocumentProxy } from "./pdf";
import { Icon } from "./icons";
import { keys } from "./platform";
import { useT } from "./i18n";
import { ARCH_BASE_LABEL } from "./productInfo";
import {
  CONFIGURABLE_SHORTCUTS,
  SHORTCUTS_CHANGED_EVENT,
  comboFromEvent,
  comboTokens,
  loadShortcuts,
  resetShortcuts,
  saveShortcuts,
  toAccelerator,
  validateCombo,
  type ShortcutActionId,
  type ShortcutMap,
} from "./shortcuts";

export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const t = useT();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={title}>
        <div className="modal-head">
          <h2>{title}</h2>
          <button className="pill-btn" onClick={onClose} aria-label={t("Close")}>
            <Icon name="close" size={16} />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function formatBytes(n: number) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 ** 2).toFixed(1)} MB`;
}

const EDITIONS: Record<string, string> = {
  installed: "Installed",
  portable: "Portable - update manually",
  appimage: "AppImage",
  package: "Linux package (updates via apt)",
};

export function AboutDialog({ onClose, onOpenVersionHistory }: { onClose: () => void; onOpenVersionHistory?: () => void }) {
  const t = useT();
  const desktop = window.folioDesktop;
  const [info, setInfo] = useState<Awaited<ReturnType<FolioDesktop["getAppInfo"]>> | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    desktop?.getAppInfo().then(info => { if (!cancelled) setInfo(info); }).catch(() => {
      if (!cancelled) setError(t("Couldn't read application details."));
    });
    return () => { cancelled = true; };
  }, [desktop]);
  return <Modal title={t("About DRPDF")} onClose={onClose}>
    <dl className="info-list">
      <div><dt>{t("Version")}</dt><dd>{info?.version ?? t(desktop ? "Loading..." : "Browser edition")}</dd></div>
      <div><dt>{t("Architecture")}</dt><dd>{ARCH_BASE_LABEL}</dd></div>
      <div><dt>{t("Edition")}</dt><dd>{t(EDITIONS[info?.mode ?? ""] ?? (desktop ? "Development" : "Web"))}</dd></div>
      {info && <div><dt>{t("Location")}</dt><dd className="installation-path">{info.location}</dd></div>}
    </dl>
    <p className="search-hint">{t("Built on the Folio architecture and developed independently as DRPDF. Version numbers increment independently.")}</p>
    <div className="about-update">
      {!desktop && <p>{t("Documents and reading preferences stay on this device.")}</p>}
      {info?.mode === "portable" && <p className="search-hint">{t("Use the Setup installer for automatic updates and a single installed copy.")}</p>}
      {info?.mode === "package" && <p className="search-hint">{t("New versions arrive with your system's software updates (apt).")}</p>}
      <div className="form-actions">
        {onOpenVersionHistory && <button className="btn ghost" onClick={onOpenVersionHistory}>{t("View version history")}</button>}
        {desktop && <button className="btn ghost" onClick={() => {
          void desktop.openInstallation().then(message => setError(message || null)).catch(() => setError(t("Couldn't open the installation folder.")));
        }}>{t("Open installation folder")}</button>}
      </div>
      {error && <p className="form-error">{error}</p>}
    </div>
  </Modal>;
}

function parsePdfDate(s?: string) {
  const m = s?.match(/D:(\d{4})(\d{2})?(\d{2})?(\d{2})?(\d{2})?/);
  if (!m) return null;
  const d = new Date(+m[1], +(m[2] ?? 1) - 1, +(m[3] ?? 1), +(m[4] ?? 0), +(m[5] ?? 0));
  return d.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

export function InfoDialog({ pdf, name, size, onClose }: { pdf: PDFDocumentProxy; name: string; size: number; onClose: () => void }) {
  const t = useT();
  const [rows, setRows] = useState<[string, string][]>([]);

  useEffect(() => {
    (async () => {
      const { info } = (await pdf.getMetadata()) as { info: Record<string, string> };
      const first = await pdf.getPage(1);
      const [, , w, h] = first.view;
      const inches = (pt: number) => (pt / 72).toFixed(2);
      setRows(
        [
          ["File", name],
          ["Title", info.Title],
          ["Author", info.Author],
          ["Subject", info.Subject],
          ["Pages", String(pdf.numPages)],
          ["Page size", `${inches(w)} × ${inches(h)} in`],
          ["File size", formatBytes(size)],
          ["Created", parsePdfDate(info.CreationDate)],
          ["Modified", parsePdfDate(info.ModDate)],
          ["Application", info.Creator],
          ["Producer", info.Producer],
          ["PDF version", info.PDFFormatVersion],
        ].filter((r): r is [string, string] => !!r[1]),
      );
    })();
  }, [pdf, name, size]);

  return (
    <Modal title={t("Document info")} onClose={onClose}>
      <dl className="info-list">
        {rows.map(([k, v]) => (
          <div key={k}>
            <dt>{t(k)}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
    </Modal>
  );
}

const SHORTCUTS: [string, string][] = [
  ["Open file", "Ctrl O"],
  ["New tab", "Ctrl T"],
  ["Close tab", "Ctrl W"],
  ["Next tab", "Control Tab"],
  ["Previous tab", "Control Shift Tab"],
  ["Open from URL", "Ctrl Shift O"],
  ["Back / forward through links", "Alt ← / Alt →"],
  ["Highlight selection or enter Highlight mode", "H"],
  ["Enter Underline mode (separate from Highlight)", "U"],
  ["Translate the selected sentence in the left panel", "Ctrl Shift T"],
  ["Screenshot translation / screenshot OCR", "Ctrl Shift S"],
  ["Write a note on the selection", "N"],
  ["Remove a clicked highlight", "Delete"],
  ["Erase a mark", "E"],
  ["Dismiss all overlays", "Ctrl X"],
  ["Find", "Ctrl F"],
  ["Save / download", "Ctrl S"],
  ["Print", "Ctrl P"],
  ["Zoom in / out", "Ctrl + / −"],
  ["Reset zoom", "Ctrl 0"],
  ["Toggle sidebar", "Ctrl \\"],
  ["Select tool", "V"],
  ["Draw", "D"],
  ["Add text", "T"],
  ["Rotate pages", "R"],
  ["In Organize pages: delete the selected pages", "Delete / Backspace"],
  ["In Organize pages: undo / redo", "Ctrl Z / Ctrl Shift Z"],
  ["Two-page view", "2"],
  ["Focus mode", "F"],
  ["First / last page", "Home / End"],
  ["Settings", "Ctrl ,"],
  ["Shortcuts", "?"],
];

const DEF_BY_LABEL = new Map(CONFIGURABLE_SHORTCUTS.map((d) => [d.labelKey, d]));

export function ShortcutsDialog({ onClose }: { onClose: () => void }) {
  const t = useT();
  const [map, setMap] = useState<ShortcutMap>(() => loadShortcuts());
  const [recording, setRecording] = useState<ShortcutActionId | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const sync = () => setMap(loadShortcuts());
    window.addEventListener(SHORTCUTS_CHANGED_EVENT, sync);
    return () => window.removeEventListener(SHORTCUTS_CHANGED_EVENT, sync);
  }, []);

  useEffect(() => {
    if (!recording) return;
    const onCapture = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === "Escape") { setRecording(null); setError(null); return; }
      const combo = comboFromEvent(e);
      if (!combo) return;
      const err = validateCombo(combo, recording, map);
      if (err) { setError(t(err)); return; }
      const next = { ...map, [recording]: combo };
      setMap(next);
      saveShortcuts(next);
      const def = CONFIGURABLE_SHORTCUTS.find((d) => d.id === recording);
      if (def?.global) void window.folioDesktop?.setScreenshotShortcut?.(toAccelerator(combo));
      setRecording(null);
      setError(null);
    };
    window.addEventListener("keydown", onCapture, true);
    return () => window.removeEventListener("keydown", onCapture, true);
  }, [recording, map, t]);

  const resetAll = () => {
    const fresh = resetShortcuts();
    setMap(fresh);
    setRecording(null);
    setError(null);
    void window.folioDesktop?.setScreenshotShortcut?.(toAccelerator(fresh.screenshot));
  };

  return (
    <Modal title={t("Keyboard shortcuts")} onClose={onClose}>
      <div className="shortcuts-custom-bar">
        <span>{t("Click any highlighted shortcut to change it.")}</span>
        <button className="pill-btn" onClick={resetAll}>{t("Restore defaults")}</button>
      </div>
      {error && <div className="shortcuts-error" role="alert">{error}</div>}
      <dl className="info-list shortcuts">
        {SHORTCUTS.map(([k, v]) => {
          const def = DEF_BY_LABEL.get(k);
          if (!def) {
            return (
              <div key={k}>
                <dt>{t(k)}</dt>
                <dd>
                  {keys(v).split(" ").map((key, i) => (key === "/" ? <span key={i}> / </span> : <kbd key={i}>{key}</kbd>))}
                </dd>
              </div>
            );
          }
          const combo = map[def.id];
          const isRecording = recording === def.id;
          return (
            <div key={k}>
              <dt>{t(k)}</dt>
              <dd>
                <button
                  type="button"
                  className={`shortcut-bind ${isRecording ? "recording" : ""}`}
                  data-testid={`shortcut-${def.id}`}
                  title={t("Click to change this shortcut")}
                  onClick={() => { setRecording(def.id); setError(null); }}
                >
                  {isRecording
                    ? t("Press a key combination…")
                    : comboTokens(combo).map((tok, i) => <kbd key={i}>{keys(tok)}</kbd>)}
                </button>
              </dd>
            </div>
          );
        })}
      </dl>
    </Modal>
  );
}

/** Returns the http(s) URL in `text`, or null if it isn't a single web link. */
export function parseWebUrl(text: string | null | undefined) {
  const value = (text ?? "").trim();
  if (!value || /\s/.test(value)) return null;
  try {
    const explicit = /^[a-z][a-z\d+.-]*:/i.test(value);
    const url = new URL(explicit ? value : "https://" + value);
    // Without a scheme, only accept text that looks like a domain ("example.com/a.pdf").
    return (url.protocol === "http:" || url.protocol === "https:") && (explicit || url.hostname.includes(".")) ? url.toString() : null;
  } catch {
    return null;
  }
}

export function OpenUrlDialog({ initial = "", onSubmit, onClose }: { initial?: string; onSubmit: (url: string) => void; onClose: () => void }) {
  const t = useT();
  const [value, setValue] = useState(initial);
  const url = parseWebUrl(value);
  return (
    <Modal title={t("Open from URL")} onClose={onClose}>
      <form
        className="password-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (url) onSubmit(url);
        }}
      >
        <p>{t("Paste a link to a PDF or a webpage. Webpages become a PDF you can highlight and mark up. You can also drop or paste a link anywhere in DRPDF.")}</p>
        <input type="url" autoFocus value={value} onChange={(e) => setValue(e.target.value)} placeholder="https://example.com/article" aria-label={t("PDF URL")} />
        {value.trim() && !url && <p className="form-error">{t("Enter an http:// or https:// address.")}</p>}
        <div className="form-actions">
          <button type="button" className="btn ghost" onClick={onClose}>
            {t("Cancel")}
          </button>
          <button type="submit" className="btn primary" disabled={!url}>
            {t("Open")}
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function PasswordDialog({
  name,
  error,
  onSubmit,
  onCancel,
}: {
  name: string;
  error?: string;
  onSubmit: (pw: string) => void;
  onCancel: () => void;
}) {
  const t = useT();
  const [pw, setPw] = useState("");
  return (
    <Modal title={t("Password required")} onClose={onCancel}>
      <form
        className="password-form"
        onSubmit={(e) => {
          e.preventDefault();
          onSubmit(pw);
        }}
      >
        <p>
          “{name}”{t(" is protected. Enter its password to open it.")}
        </p>
        <input type="password" autoFocus value={pw} onChange={(e) => setPw(e.target.value)} placeholder={t("Password")} />
        {error && <p className="form-error">{error}</p>}
        <div className="form-actions">
          <button type="button" className="btn ghost" onClick={onCancel}>
            {t("Cancel")}
          </button>
          <button type="submit" className="btn primary" disabled={!pw}>
            {t("Open")}
          </button>
        </div>
      </form>
    </Modal>
  );
}

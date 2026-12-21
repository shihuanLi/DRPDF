import { useEffect, useState } from "react";
import { Icon } from "./icons";
import { useT } from "./i18n";
import { clearVersions, HISTORY_CHANNEL, listVersions, readVersion, type PdfChange, type PdfVersion } from "./versionHistory";

// Runs of consecutive pages read as ranges (1–4, 7, 9–12), so a long list stays short.
function pageRanges(pages: number[]) {
  const parts: string[] = [];
  for (let i = 0; i < pages.length; i++) {
    const start = pages[i];
    while (pages[i + 1] === pages[i] + 1) i++;
    parts.push(pages[i] === start ? String(start) : `${start}–${pages[i]}`);
  }
  return parts.join(", ");
}
const pageList = (pages: number[], tr: (source: string) => string) => tr(pages.length === 1 ? "page" : "pages") + " " + pageRanges(pages);
const reordered = (order: number[]) => order.some((n, i) => i > 0 && n < order[i - 1]);

function Changes({ changes }: { changes: PdfChange[] }) {
  const t = useT();
  return <ul className="version-changes">{changes.map((change, i) =>
    <li key={i}>
      <div className="version-change-heading"><Icon size={14} name={change.kind === "text" ? "text" : change.kind === "image" ? "camera" : change.kind === "pages" ? "grid" : "pen"} />
        {change.kind === "text" ? change.after ? t("Edited text") : t("Removed text") : change.kind === "image" ? change.inserted ? t("Inserted image") : t("Replaced image") :
          change.kind === "pages" ? t("Organized pages") : t("Updated annotations or fields")}
        {"page" in change && <span>{t("Page")} {change.page}</span>}
      </div>
      {change.kind === "text" && <div className="version-words">
        <del aria-label={t("Previous text")}>{change.before}</del>
        {change.after && <ins aria-label={t("New text")}>{change.after}</ins>}
      </div>}
      {change.kind === "image" && <p>{change.fileName}</p>}
      {change.kind === "pages" && reordered(change.order) && <p>{t("New order:")} {pageRanges(change.order)}</p>}
      {change.kind === "pages" && !!change.inserted && <p>{t("Inserted")} {change.inserted} {t(change.inserted === 1 ? "page" : "pages")}</p>}
      {change.kind === "pages" && change.rotated && <p>{t("Rotated")} {pageList(change.rotated, t)}</p>}
      {change.kind === "pages" && change.deleted && <p>{t("Deleted")} {pageList(change.deleted, t)}</p>}
    </li>)}</ul>;
}

export function VersionHistoryPanel({ id, allowed, pending, active, canOpen, onOpen, onDownload, onClose }: {
  id: string; allowed: boolean; pending: PdfChange[]; active: boolean;
  canOpen: (id: string) => boolean;
  onOpen: (version: PdfVersion, data: Blob) => void; onDownload: (version: PdfVersion, data: Blob) => void; onClose: () => void;
}) {
  const t = useT();
  const [versions, setVersions] = useState<PdfVersion[] | null>(null);
  const [error, setError] = useState("");
  const [confirmClear, setConfirmClear] = useState(false);
  useEffect(() => {
    if (!allowed || !active) return;
    let generation = 0;
    const refresh = async () => {
      const request = ++generation;
      try { const rows = await listVersions(id); if (request === generation) { setVersions(rows); setError(""); } }
      catch { if (request === generation) setError(t("Couldn’t read version history on this device.")); }
    };
    const channel = new BroadcastChannel(HISTORY_CHANNEL);
    channel.onmessage = refresh;
    void refresh();
    return () => { generation++; channel.close(); };
  }, [id, allowed, active]);

  const recover = async (row: PdfVersion, download = false) => {
    try {
      const data = await readVersion(row.id);
      if (!data) throw new Error();
      (download ? onDownload : onOpen)(row, data);
    } catch { setError(t("This version could not be opened.")); }
  };
  return <aside className="version-panel" aria-label={t("Version history")}>
    <header><div><h2>{t("Version history")}</h2><p>{t("Stored on this device")}</p></div>
      <button className="icon-btn" aria-label={t("Close version history")} onClick={onClose}><Icon name="close" /></button></header>
    <div className="version-list">
      {error && <p role="alert">{error}</p>}
      {!allowed ? <p>{t("History is available for unencrypted PDFs up to 50 MB.")}</p> : <>
        {pending.length > 0 && <section className="version-draft"><h3>{t("Unsaved changes")}</h3><Changes changes={pending} /></section>}
        {versions === null && !error && <p role="status">{t("Loading versions…")}</p>}
        {versions?.length === 0 && <div className="version-empty"><Icon name="history" size={22} />
          <h3>{t("No saved versions yet")}</h3><p>{t("Save a copy after editing. Your original PDF and the edited version will appear here.")}</p></div>}
        {versions?.map(v => <section className="version-entry" key={v.id}>
          <h3>{t("Version")} {v.number} {v.id === id && <small>{pending.length ? t("Editing from") : t("This PDF")}</small>}</h3>
          <p className="version-date">{new Date(v.createdAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}</p>
          {v.number === 1 ? <p>{t("Original PDF")}</p> : <>
            {v.parent !== v.number - 1 && <p>{t("Edited from version")} {v.parent}</p>}
            <Changes changes={v.changes} />
          </>}
          <div className="version-actions">
            {v.id !== id && canOpen(v.id) && <button className="link small" onClick={() => void recover(v)}>{t("Open version")} {v.number}</button>}
            <button className="link small" aria-label={`${t("Download version")} ${v.number}`} onClick={() => void recover(v, true)}>{t("Download")}</button>
          </div>
        </section>)}
      </>}
    </div>
    {allowed && !!versions?.length && <footer>{confirmClear ? <>
      <p>{t("Delete all local versions of this PDF?")}</p>
      <button className="link small" onClick={() => setConfirmClear(false)}>{t("Cancel")}</button>
      <button className="link small" onClick={async () => {
        try { await clearVersions(id); setConfirmClear(false); } catch { setError(t("Couldn’t clear version history.")); }
      }}>{t("Delete history")}</button>
    </> : <button className="link small" onClick={() => setConfirmClear(true)}>{t("Clear history…")}</button>}</footer>}
  </aside>;
}

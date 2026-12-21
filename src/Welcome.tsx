import { useEffect, useState } from "react";
import { clearRecent, listRecent, removeRecent, type RecentFile } from "./recent";
import { Icon } from "./icons";
import { keys } from "./platform";
import { formatBytes } from "./Dialogs";
import { t as translated, useT } from "./i18n";
import { updateSummary } from "./updates";
import { CUSTOM_BUILD_LABEL } from "./productInfo";

function timeAgo(t: number) {
  const s = (Date.now() - t) / 1000;
  if (s < 60) return translated("Just now");
  if (s < 3600) return `${Math.floor(s / 60)}${translated("m ago")}`;
  if (s < 86400) return `${Math.floor(s / 3600)}${translated("h ago")}`;
  if (s < 86400 * 7) return `${Math.floor(s / 86400)}${translated("d ago")}`;
  return new Date(t).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function UpdateLine({ status }: { status: UpdateStatus }) {
  const t = useT();
  const desktop = window.folioDesktop!;
  const check = (
    <button className="link version-action" onClick={() => desktop.checkForUpdates()}>
      {t("Check for updates")}
    </button>
  );
  switch (status.state) {
    case "ready":
      return (
        <>
          {" · "}
          <button className="link version-action" onClick={() => desktop.installUpdate()}>
            {t("Restart to update to ")}{status.version}
          </button>
        </>
      );
    case "latest":
      return <> · {t("Up to date")} · {check}</>;
    case "error":
      return (
        <>
          <span title={status.message}> · {t("Couldn't check for updates")}</span> · {check}
        </>
      );
    case "available":
      return (
        <>
          {" · "}
          <button className="link version-action" onClick={() => void desktop.openDownload()}>
            {t("Download Folio ")}{status.version}
          </button>
        </>
      );
    case "idle":
      return <> · {check}</>;
    default:
      return <> · {updateSummary(status)}</>;
  }
}

interface Props {
  active: boolean;
  onPick: () => void;
  onOpenUrl: () => void;
  onOpenRecent: (file: RecentFile) => void;
  onSample: () => void;
  /** S7: open the independent Draft Studio instead of the PDF library. */
  onOpenDrafts: () => void;
  loading: boolean;
}

export function Welcome({ active, onPick, onOpenUrl, onOpenRecent, onSample, onOpenDrafts, loading }: Props) {
  const t = useT();
  const [recent, setRecent] = useState<RecentFile[]>([]);
  const [recentError, setRecentError] = useState<string | null>(null);
  const [version, setVersion] = useState<string | null>(null);

  const [update, setUpdate] = useState<UpdateStatus | null>(null);

  useEffect(() => {
    window.folioDesktop?.getAppInfo().then((info) => setVersion(info.version)).catch(() => {});
    return window.folioDesktop?.onUpdateStatus?.(setUpdate);
  }, []);

  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    void listRecent().then(files => { if (!cancelled) setRecent(files); });
    return () => { cancelled = true; };
  }, [active]);

  const forget = async (id: string) => {
    try { await removeRecent(id); setRecent((r) => r.filter((f) => f.id !== id)); setRecentError(null); }
    catch { setRecentError(t("Couldn’t remove the recent file and its recognized text. Please try again.")); }
  };

  return (
    <div className="welcome">
      <div className="welcome-inner">
        <div className="hero">
          <h1>{t("Read beautifully.")}</h1>
          <p>{t("A calm, fast PDF reader. Your files never leave this device.")}</p>
        </div>

        <button className="dropzone" onClick={onPick} disabled={loading}>
          <div className="dropzone-icon">
            <Icon name={loading ? "file" : "upload"} size={26} />
          </div>
          <div className="dropzone-text">
            <strong>{loading ? t("Opening…") : t("Open a PDF")}</strong>
            <span>{window.folioDesktop ? t("Drop a PDF, a Word document, a link, or a webpage anywhere, or click to browse")
              : t("Drop a PDF, a link, or a webpage anywhere, or click to browse")}</span>
          </div>
          <kbd>{keys("Ctrl O")}</kbd>
        </button>

        <div className="welcome-links">
          <button className="link" onClick={onOpenUrl} disabled={loading}>
            <Icon name="link" size={15} /> {t("Open from URL")}
          </button>
          <button className="link" onClick={onSample}>
            <Icon name="book" size={15} /> {t("Try a sample document")}
          </button>
          <button className="link" onClick={onOpenDrafts} data-testid="welcome-drafts">
            <Icon name="edit" size={15} /> {t("Draft Studio")}
          </button>
        </div>

        {recent.length > 0 && (
          <section className="recent">
            <div className="recent-head">
              <h3>{t("Recent")}</h3>
              <button
                className="link"
                onClick={async () => {
                  if (!confirm(t("Remove all recent files and all saved recognized text from this device?"))) return;
                  try { await clearRecent(); setRecent([]); setRecentError(null); }
                  catch { setRecentError(t("Couldn’t clear recent files and recognized text. Please try again.")); }
                }}
              >
                {t("Clear all")}
              </button>
            </div>
            {recentError && <p role="alert">{recentError}</p>}
            <div className="recent-grid">
              {recent.map((f) => (
                <div key={f.id} className="recent-card" onClick={() => onOpenRecent(f)} role="button" tabIndex={0} onKeyDown={(e) => e.key === "Enter" && onOpenRecent(f)}>
                  <div className="recent-thumb">
                    {f.thumb ? <img src={f.thumb} alt="" /> : <Icon name="file" size={28} />}
                    {f.lastPage > 1 && (
                      <span className="recent-progress" style={{ width: `${(f.lastPage / f.pages) * 100}%` }} />
                    )}
                  </div>
                  <div className="recent-meta">
                    <strong title={f.name}>{f.name.replace(/\.pdf$/i, "")}</strong>
                    <span>
                      {timeAgo(f.openedAt)} · {f.pages} {f.pages === 1 ? t("page") : t("pages")} · {formatBytes(f.size)}
                    </span>
                  </div>
                  <button
                    className="recent-remove"
                    title={t("Remove from recent")}
                    onClick={(e) => {
                      e.stopPropagation();
                      forget(f.id);
                    }}
                  >
                    <Icon name="close" size={13} />
                  </button>
                </div>
              ))}
            </div>
          </section>
        )}

        {version && (
          <p className="version">
            {t("Folio ")}{version} · {t("Custom build")} {CUSTOM_BUILD_LABEL}
            {update && <UpdateLine status={update} />}
          </p>
        )}
      </div>
    </div>
  );
}

import { Fragment, useState, type ReactNode } from "react";
import { Modal } from "./Dialogs";
import { releases, type Release } from "./releaseNotes";
import { customReleases } from "./customChangelog";
import { useT } from "./i18n";

// **bold** and `code` are the only inline styles the changelog uses.
function inline(text: string): ReactNode {
  return text.split(/(\*\*[^*]+\*\*|`[^`]+`)/).map((part, i) =>
    part.startsWith("**") && part.endsWith("**") ? <strong key={i}>{part.slice(2, -2)}</strong>
    : part.startsWith("`") && part.endsWith("`") ? <code key={i}>{part.slice(1, -1)}</code>
    : <Fragment key={i}>{part}</Fragment>);
}

const PAGE_SIZE = 5;

function ChangeList({ release }: { release: Release }) {
  return <ul>{release.items.map((item, i) => <li key={i}>{inline(item)}</li>)}</ul>;
}

export function ChangelogDialog({ upgradeNotes, onClose }: { upgradeNotes?: Release[]; onClose: () => void }) {
  const t = useT();
  const [page, setPage] = useState(0);
  const pages = Math.ceil(releases.length / PAGE_SIZE);
  return (
    <Modal title={t("What's new")} onClose={onClose}>
      <div className="changelog">
        {upgradeNotes ? upgradeNotes.map((r) => (
          <section key={r.version}>
            <h3>DRPDF {r.version}</h3>
            <ChangeList release={r} />
          </section>
        )) : releases.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE).map((r, i) => (
          <details key={r.version} open={i === 0}>
            <summary>DRPDF {r.version}</summary>
            <ChangeList release={r} />
          </details>
        ))}
      </div>
      {upgradeNotes ? <div className="upgrade-footer">
        <span>{t("Read past changes in Settings → About.")}</span>
        <button className="btn primary" autoFocus onClick={onClose}>{t("Done")}</button>
      </div> : <footer className="history-footer">
        <nav aria-label={t("Changelog pages")}>
          <button className="btn ghost" disabled={page === 0} onClick={() => setPage(page - 1)}>{t("Newer releases")}</button>
          <span aria-live="polite">{t("Page ")}{page + 1}{t(" of ")}{pages}</span>
          <button className="btn ghost" disabled={page + 1 >= pages} onClick={() => setPage(page + 1)}>{t("Older releases")}</button>
        </nav>
        <a href="https://github.com/Forward-Future/folio-releases/releases" target="_blank" rel="noreferrer">{t("View releases on GitHub")}</a>
      </footer>}
    </Modal>
  );
}

/** M18: DRPDF milestone changelog (M1..M18), opened from About DRPDF and Settings. */
export function CustomChangelogDialog({ onClose }: { onClose: () => void }) {
  const t = useT();
  return (
    <Modal title={t("Custom version history")} onClose={onClose}>
      <div className="changelog">
        {customReleases.map((release, i) => (
          <details key={release.milestone} open={i === 0}>
            <summary>{release.version ? `DRPDF ${release.version} · ${release.milestone} (${release.date}) — ${release.title}` : `DRPDF ${release.milestone} (${release.date}) — ${release.title}`}</summary>
            <ul>{release.items.map((item, j) => <li key={j}>{item}</li>)}</ul>
          </details>
        ))}
      </div>
      <footer className="history-footer version-history-footer">
        <span>{t("DRPDF versions increment independently from 1.0.1 (currently 1.0.8); architecture source Folio 1.17.0. M1-M17 were pre-release development milestones, M18 version independence, and M19+ new feature iterations.")}</span>
        <button className="btn primary" autoFocus onClick={onClose}>{t("Done")}</button>
      </footer>
    </Modal>
  );
}

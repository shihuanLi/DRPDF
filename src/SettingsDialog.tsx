import { clearRecognizedText } from "./recent";
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { Modal } from "./Dialogs";
import { AGY_URL, CLAUDE_CODE_URL, CN_PROVIDERS, PROVIDERS, isCnProvider, savedGeminiMode, savedProvider, saveAiPreference, signInChatGPT, subscribeAiPreferences, USAGE_URL, type AiProvider } from "./ai";
import { OpenRouterSettings } from "./OpenRouterSettings";
import { GeminiSettings } from "./GeminiSettings";
import { CustomEndpointSettings } from "./CustomEndpointSettings";
import { ChineseProviderSettings } from "./ChineseProviderSettings";
import { getLocale, setLocale, subscribeLocale, useT, type Locale } from "./i18n";
import { updateSummary } from "./updates";
import { readSignatures } from "./signatures";
import { ScanLanguagePicker } from "./ScanLanguagePicker";
import type { ScanLanguage } from "./scanLanguage";
import { Icon } from "./icons";
import { clearStoredData, countStoredData, onStoredDataCleared, type StoredCategory } from "./recent";

/** One place for every Folio preference. */
interface Props {
  initialSection?: "General" | "Ask AI";
  theme: string;
  onTheme: (theme: "light" | "dark") => void;
  /** M7: background palette and where lookup cards appear. */
  bgTheme: string;
  onBgTheme: (theme: string) => void;
  cardDock: "float" | "side";
  onCardDock: (dock: "float" | "side") => void;
  night: boolean;
  onNight: (on: boolean) => void;
  wheelPaging: boolean;
  onWheelPaging: (on: boolean) => void;
  scanLanguages: ScanLanguage[];
  onScanLanguages: (languages: ScanLanguage[]) => void;
  onOpenChangelog: () => void;
  onBackup?: () => void;
  onRestore?: () => void;
  onClose: () => void;
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="settings-section">
      <h3>{title}</h3>
      {children}
    </section>
  );
}

function Row({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <div className="settings-row">
      <div className="settings-label">
        <span>{label}</span>
        {hint && <small>{hint}</small>}
      </div>
      <div className="settings-control">{children}</div>
    </div>
  );
}

function Switch({ checked, onChange, label, disabled }: { checked: boolean; onChange: (on: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      className={`switch ${checked ? "on" : ""}`}
      onClick={() => onChange(!checked)}
    >
      <span />
    </button>
  );
}

function Choice<T extends string>({ value, options, onChange, label }: { value: T; options: readonly { id: T; name: string }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div className="segmented small" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button key={o.id} role="radio" aria-checked={value === o.id} className={value === o.id ? "on" : ""} onClick={() => onChange(o.id)}>
          {o.name}
        </button>
      ))}
    </div>
  );
}

const storedCategories = {
  notes: { label: "Saved annotations", action: "Clear annotations", question: "Clear all saved annotations?",
    detail: "This permanently removes the highlights, drawings, text boxes, notes, and bookmarks DRPDF saved on this device. Your PDF files are kept." },
  ai: { label: "Ask AI conversations", action: "Clear chats", question: "Clear all saved chats?",
    detail: "This permanently removes the Ask AI conversations DRPDF saved on this device." },
} as const;

function StoredData() {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [counts, setCounts] = useState<Awaited<ReturnType<typeof countStoredData>> | null>(null);
  const [confirm, setConfirm] = useState<StoredCategory | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const trigger = useRef<HTMLButtonElement | null>(null);
  const summary = useRef<HTMLElement>(null);

  useEffect(() => {
    if (!open) return;
    let active = true;
    const refresh = async () => {
      try {
        const next = await countStoredData();
        if (active) setCounts(next);
      } catch {
        if (active) setError(t("Couldn't count stored documents. Close and reopen this section to try again."));
      }
    };
    void refresh();
    const stop = onStoredDataCleared(() => void refresh());
    return () => { active = false; stop(); };
  }, [open]);

  const cancel = () => { setConfirm(null); trigger.current?.focus(); };
  const clear = async (kind: StoredCategory) => {
    setBusy(true);
    setError("");
    try {
      await clearStoredData(kind);
      setCounts(current => current && { ...current, [kind]: 0 });
      setConfirm(null);
      summary.current?.focus();
    } catch { setError(t("Couldn't clear the saved data. Try again.")); }
    finally { setBusy(false); }
  };

  return <details className="settings-section stored-data" onToggle={event => {
    setOpen(event.currentTarget.open);
    if (!event.currentTarget.open) { setConfirm(null); setError(""); setCounts(null); }
  }}>
    <summary ref={summary}><Icon name="chevronRight" size={15} />{t("Stored data")}</summary>
    {open && <div className="stored-body">
      <p className="stored-hint">{t("Includes documents no longer in Recent.")}</p>
      {(["notes", "ai"] as const).map(kind => {
        const { label, action } = storedCategories[kind];
        const count = counts?.[kind];
        return <Row key={kind} label={t(label)} hint={count === undefined ? "…" : `${count} ${count === 1 ? t("document") : t("documents")}`}>
          <button className="btn ghost" disabled={!count || busy} onClick={event => {
            trigger.current = event.currentTarget;
            setError("");
            setConfirm(kind);
          }}>{t(action)}…</button>
        </Row>;
      })}
      {confirm && <div key={confirm} className="stored-confirm" role="alertdialog" aria-labelledby="stored-question" aria-describedby="stored-detail"
        onKeyDown={event => { if (event.key === "Escape") { event.stopPropagation(); if (!busy) cancel(); } }}>
        <strong id="stored-question">{t(storedCategories[confirm].question)}</strong>
        <p id="stored-detail">{t(storedCategories[confirm].detail)}</p>
        <button className="btn ghost" autoFocus disabled={busy} onClick={cancel}>{t("Cancel")}</button>
        <button className="btn primary" disabled={busy} onClick={() => void clear(confirm)}>{t(storedCategories[confirm].action)}</button>
      </div>}
      {error && <p className="form-error" role="alert">{error}</p>}
    </div>}
  </details>;
}

export function SettingsDialog({ initialSection = "General", theme, onTheme, bgTheme, onBgTheme, cardDock, onCardDock, night, onNight, wheelPaging, onWheelPaging, scanLanguages, onScanLanguages, onOpenChangelog, onBackup, onRestore, onClose }: Props) {
  const desktop = window.folioDesktop;
  const ai = desktop?.ai;
  const t = useT();
  const locale = useSyncExternalStore(subscribeLocale, getLocale);
  const [error, setError] = useState<string | null>(null);
  const [ocrCleared, setOcrCleared] = useState(false);
  const [section, setSection] = useState<"General" | "Ask AI" | "Storage">(initialSection);

  // Updates
  const [info, setInfo] = useState<Awaited<ReturnType<FolioDesktop["getAppInfo"]>> | null>(null);
  const [status, setStatus] = useState<UpdateStatus>({ state: "idle" });
  const [autoUpdate, setAutoUpdate] = useState<boolean | null>(null);
  const [savingUpdate, setSavingUpdate] = useState(false);
  useEffect(() => {
    if (!desktop) return;
    let cancelled = false;
    desktop.getAppInfo().then((i) => { if (!cancelled) setInfo(i); }).catch(() => {});
    desktop.getAutoUpdateEnabled().then((on) => { if (!cancelled) setAutoUpdate(on); }).catch(() => {});
    const unsubscribe = desktop.onUpdateStatus(setStatus);
    return () => { cancelled = true; unsubscribe?.(); };
  }, [desktop]);
  // Installed Windows copies and Linux AppImages update themselves; Macs check and offer the download.
  const updatable = info?.mode === "installed" || info?.mode === "appimage";
  // Unsigned Mac builds only announce updates (with a download link); signed ones install them.
  const notifyOnly = !!info?.notifyOnly;

  // Ask AI
  const [aiStatus, setAiStatus] = useState<AiStatus | null>(null);
  const [provider, setProvider] = useState(savedProvider);
  const geminiMode = useSyncExternalStore(subscribeAiPreferences, savedGeminiMode);
  const [signingIn, setSigningIn] = useState(false);
  useEffect(() => {
    if (section !== "Ask AI") return;
    let current = true;
    void ai?.status().then(value => { if (current) setAiStatus(value); })
      .catch(() => { if (current) setError(t("Couldn't check the provider connections.")); });
    return () => { current = false; };
  }, [ai, section]);

  const [signatures, setSignatures] = useState(readSignatures);

  return (
    <Modal title={t("Settings")} onClose={onClose}>
      <div className="settings">
        <nav className="settings-nav" aria-label={t("Settings sections")}>
          {(["General", "Ask AI", "Storage"] as const).filter(name => name !== "Ask AI" || ai).map(name =>
            <button key={name} type="button" aria-current={section === name ? "page" : undefined}
              onClick={() => { setSection(name); setError(null); }}>{t(name)}</button>)}
        </nav>
        {/* M17: make the local-vs-AI split visible at a glance so users know which path needs AI. */}
        <div className="settings-source-guide" role="note">
          <span className="source-badge source-badge-local">{t("Local dictionary · offline")}</span>
          <span className="source-badge source-badge-ai">{t("AI translate")}</span>
          <p>{t("Words and phrases use the local offline dictionary (no AI tokens); sentence and screenshot translation use AI (connect a provider in Ask AI).")}</p>
        </div>
        {section === "General" && <><Section title={t("Appearance")}>
          <Row label={t("Theme")}>
            <Choice label={t("Theme")} value={theme === "dark" ? "dark" : "light"} onChange={onTheme}
              options={[{ id: "light", name: t("Light") }, { id: "dark", name: t("Dark") }]} />
          </Row>
          <Row label={t("Background theme")} hint={t("Changes the app background and panels; PDF page colors stay untouched.")}>
            <Choice label={t("Background theme")} value={bgTheme} onChange={onBgTheme}
              options={theme === "dark"
                ? [{ id: "default", name: t("Default") }, { id: "navy", name: t("Deep navy") }]
                : [{ id: "default", name: t("Default") }, { id: "sepia", name: t("Sepia") },
                   { id: "slate", name: t("Slate") }, { id: "mint", name: t("Mint") }]} />
          </Row>
          <Row label={t("Language")} hint={t("Applies to menus and buttons. PDF text and dictionary meanings are unchanged.")}>
            <Choice label={t("Language")} value={locale} onChange={(next: string) => setLocale(next as Locale)}
              options={[{ id: "en", name: "English" }, { id: "zh", name: "简体中文" }]} />
          </Row>
          <Row label={t("PDF dark mode")} hint={t("Dims bright pages for night reading. Images keep their colors.")}>
            <Switch label={t("PDF dark mode")} checked={night} onChange={onNight} />
          </Row>
        </Section>

        <Section title={t("Reading")}>
          <Row label={t("Card position")} hint={t("Show word cards in the left panel instead of floating over the PDF.")}>
            <Choice label={t("Card position")} value={cardDock} onChange={onCardDock}
              options={[{ id: "float", name: t("Floating") }, { id: "side", name: t("Left panel") }]} />
          </Row>
          <Row label={t("Scroll one page at a time")} hint={t("Turn a page with each mouse wheel click or trackpad swipe.")}>
            <Switch label={t("Scroll one page at a time")} checked={wheelPaging} onChange={onWheelPaging} />
          </Row>
          <Row label={t("Scan languages")} hint={t("Download languages once to recognize scans offline.")}>
            <ScanLanguagePicker value={scanLanguages} onChange={onScanLanguages} />
          </Row>
        </Section>

        </>}

        {ai && section === "Ask AI" && (
          <section className="settings-section">
            <Row label={t("Provider")}>
              <select aria-label={t("Ask AI provider")} className="ai-provider" value={provider} onChange={event => {
                const next = event.target.value as AiProvider;
                setProvider(next); setError(null); saveAiPreference("folio:ai-provider", next);
              }}>{Object.entries(PROVIDERS).map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select>
            </Row>
            {provider === "chatgpt" && <Row
              label="ChatGPT"
              hint={!aiStatus ? t("Checking…") : aiStatus.chatgpt.connected
                ? <>{t("Signed in")}{aiStatus.chatgpt.email ? t(" as ") + aiStatus.chatgpt.email : ""}{t(". Uses your ChatGPT plan · ")}<a href={USAGE_URL} target="_blank" rel="noreferrer">{t("Manage usage")}</a></>
                : t("Use your ChatGPT plan (Go, Plus, or Pro). No API key needed.")}
            >
              {aiStatus?.chatgpt.connected ? (
                <button className="btn ghost" onClick={async () => setAiStatus({ ...aiStatus, chatgpt: await ai!.signOutChatGPT() })}>{t("Sign out")}</button>
              ) : (
                <button className="btn primary" disabled={!aiStatus} onClick={async () => {
                  setSigningIn(true);
                  setError(null);
                  const result = await signInChatGPT(ai!);
                  setSigningIn(false);
                  setError(result.error);
                  setAiStatus(result.status);
                }}>{signingIn ? t("Open the sign-in page again") : t("Continue with ChatGPT")}</button>
              )}
            </Row>}
            {provider === "claude" && <Row
              label="Claude"
              hint={!aiStatus ? t("Checking…") : !aiStatus.claude.installed
                ? <>{t("Uses your Claude subscription through ")}<a href={CLAUDE_CODE_URL} target="_blank" rel="noreferrer">Claude Code</a>{t(". Install it and sign in once.")}</>
                : aiStatus.claude.loggedIn
                  ? `Claude Code ${aiStatus.claude.version ?? ""} ${t("is signed in")}${aiStatus.claude.subscription ? t(" with your Claude subscription") : ""}.`
                  : t("Claude Code is installed but not signed in. Run claude in a terminal and sign in.")}
            >
              <button className="btn ghost" disabled={!aiStatus} onClick={async () => setAiStatus({ ...aiStatus!, claude: await ai!.recheckClaude() })}>{t("Check again")}</button>
            </Row>}
            {provider === "gemini" && <>
              <Row label={t("Connection")}>
                <Choice label={t("Gemini connection")} value={geminiMode} onChange={next => { setError(null); saveAiPreference("folio:ai-gemini-mode", next); }}
                  options={[{ id: "agy", name: "Antigravity" }, { id: "api", name: t("API key") }]} />
              </Row>
              {geminiMode === "agy" ? <Row
                label="Antigravity"
                hint={!aiStatus ? t("Checking…") : !aiStatus.agy?.installed
                  ? <>{t("Uses your Google AI subscription through ")}<a href={AGY_URL} target="_blank" rel="noreferrer">Antigravity CLI</a> (<code>agy</code>){t(". Install it and sign in once.")}</>
                  : aiStatus.agy.loggedIn
                    ? `${`Antigravity CLI ${aiStatus.agy.version ?? ""}`.trim()} ${t("is signed in.")}`
                    : t("Antigravity CLI is installed but not signed in. Run agy in a terminal and sign in.")}
              >
                <button className="btn ghost" disabled={!aiStatus} onClick={async () => setAiStatus({ ...aiStatus!, agy: await ai!.recheckAgy() })}>{t("Check again")}</button>
              </Row> : (aiStatus ? <GeminiSettings ai={ai} configured={!!aiStatus.gemini?.configured}
                onConfigured={configured => setAiStatus({ ...aiStatus, gemini: { configured } })} /> : <p className="settings-hint">{t("Checking connection…")}</p>)}
            </>}
            {provider === "openrouter" && (aiStatus ? <OpenRouterSettings ai={ai} configured={!!aiStatus.openrouter?.configured}
              onConfigured={configured => setAiStatus({ ...aiStatus, openrouter: { configured } })} /> : <p className="settings-hint">{t("Checking connection…")}</p>)}
            {provider === "custom" && (aiStatus ? <CustomEndpointSettings ai={ai} status={aiStatus.custom}
              onStatus={custom => setAiStatus({ ...aiStatus, custom })} /> : <p className="settings-hint">{t("Checking connection…")}</p>)}
            {isCnProvider(provider) && (() => {
              const cn = provider as CnProvider;
              const meta = CN_PROVIDERS.find((p) => p.id === cn)!;
              const cnStatus = aiStatus?.[cn];
              return cnStatus ? <ChineseProviderSettings ai={ai} provider={cn} label={PROVIDERS[cn]}
                baseUrl={meta.baseUrl} defaultModel={meta.defaultModel} keyUrl={meta.keyUrl} status={cnStatus}
                onStatus={(next) => setAiStatus({ ...aiStatus!, [cn]: next })} />
                : <p className="settings-hint">{t("Checking connection…")}</p>;
            })()}
          </section>
        )}

        {section === "Storage" && <>
        {(onBackup || onRestore) && <Section title={t("Backup & restore (vocabulary & sentences)")}>
          <p className="search-hint">{t("Export all vocabulary and saved sentences to one JSON file, or restore from a previous backup. Import replaces the current collections.")}</p>
          <div className="settings-row-actions">
            {onBackup && <button className="btn ghost" onClick={onBackup}><Icon name="download" size={14} /> {t("Export JSON backup")}</button>}
            {onRestore && <button className="btn ghost" onClick={onRestore}><Icon name="upload" size={14} /> {t("Restore from JSON…")}</button>}
          </div>
        </Section>}
        <StoredData /><Section title={t("Recognized text")}>
          <Row label={t("Saved recognized text")} hint={ocrCleared ? t("Saved recognized text has been removed.") : t("Recognized text is stored on this device so you can search it later.")}>
            <button className="btn ghost" onClick={async () => {
              try { await clearRecognizedText(); setOcrCleared(true); setError(null); }
              catch { setError(t("Couldn't clear saved recognized text. Please try again.")); }
            }}>{t("Clear saved text")}</button>
          </Row>
        </Section>

        <Section title={t("Signatures")}>
          <p className="search-hint">{signatures.length ? t("Saved on this device without encryption.") : t("No saved signatures. You can remember one when you sign a document.")}</p>
          {signatures.map(signature => <Row key={signature.key} label={signature.name}
            hint={<img className="settings-signature-preview" src={signature.url} alt="" />}>
            <button className="btn ghost" aria-label={`${t("Forget")} ${signature.name}`} onClick={() => {
              try { localStorage.removeItem(signature.key); setSignatures(readSignatures()); setError(null); }
              catch { setError(t("Couldn't forget the signature. Please try again.")); }
            }}>{t("Forget")}</button>
          </Row>)}
        </Section></>}

        {desktop && section === "General" && (
          <Section title={t("Updates")}>
            {updatable && (
              <Row label={t("Automatic updates")} hint={autoUpdate === false
                ? t("Off: no background checks or downloads. You can still check manually.")
                : notifyOnly
                  ? t("DRPDF checks for new versions and lets you know; download them from the releases page.")
                  : t("Downloads updates in the background and installs them when DRPDF closes.")}>
                <Switch label={t("Automatic updates")} checked={autoUpdate === true} disabled={autoUpdate === null || savingUpdate} onChange={async (on) => {
                  setSavingUpdate(true);
                  setError(null);
                  try { setAutoUpdate(await desktop.setAutoUpdateEnabled(on)); }
                  catch { setError(t("Couldn't save the update setting. Try again.")); }
                  finally { setSavingUpdate(false); }
                }} />
              </Row>
            )}
            <Row label={`DRPDF ${info?.version ?? ""}`} hint={updateSummary(status) || (status.checkedAt ? t("Last checked ") + new Date(status.checkedAt).toLocaleString() : undefined)}>
              {updatable ? (
                <button className="btn ghost" disabled={status.state === "checking" || status.state === "downloading"}
                  onClick={() => status.state === "ready" ? desktop.installUpdate() : status.state === "available" ? void desktop.openDownload() : desktop.checkForUpdates()}>
                  {status.state === "ready" ? t("Restart and update") : status.state === "available" ? t("Download ") + status.version : t("Check for updates")}
                </button>
              ) : null}
            </Row>
          </Section>
        )}

        {section === "General" && <Section title={t("About")}>
          <Row label={t("Custom version history")} hint={t("DRPDF custom version history.")}>
            <button className="btn ghost" onClick={onOpenChangelog}>{t("View version history")}</button>
          </Row>
        </Section>}

        {error && <p className="form-error">{error}</p>}
      </div>
    </Modal>
  );
}

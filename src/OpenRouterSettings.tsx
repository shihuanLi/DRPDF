import { useEffect, useRef, useState } from "react";
import { saveAiPreference } from "./ai";
import { readSetting } from "./preferences";
import { useT } from "./i18n";

const ROUTER_ID = /^[a-z\d_~@.-]+\/[a-z\d_:./~@-]+$/i;

interface PickerProps {
  /** Where the chosen model is saved; the Ask AI panel reads the same key. */
  storageKey: string;
  load: () => Promise<{ models?: OpenRouterModel[]; error?: string }>;
  validId: (id: string) => boolean;
  idExample: string;
  /** Used when the person hasn't picked a model yet (built-in provider presets). */
  defaultModel?: string;
}

/** Searches the provider's models, or takes a typed model ID. Shared by Gemini, OpenRouter and custom endpoints. */
export function ModelPicker({ storageKey, load, validId, idExample, defaultModel }: PickerProps) {
  const t = useT();
  const [model, setModel] = useState(() => readSetting(storageKey) || defaultModel || "");
  // A preset `defaultModel` is only shown by the state initializer above; persist it so the
  // Ask AI panel (which reads this key from localStorage) sees the same model as Settings.
  // Without this, a freshly connected Chinese provider shows "deepseek-chat" but AI stays locked.
  useEffect(() => {
    if (model && !readSetting(storageKey)) saveAiPreference(storageKey, model);
  }, [model, storageKey]);
  const [editing, setEditing] = useState(!model);
  const [query, setQuery] = useState("");
  const [models, setModels] = useState<OpenRouterModel[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!editing) return;
    let current = true;
    setLoading(true);
    setError("");
    load().then(result => {
      if (!current) return;
      setModels(result.models ?? []);
      setError(result.error ?? "");
    }).catch(() => { if (current) setError(t("Couldn't load models. You can enter a model ID.")); })
      .finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [load, editing]);
  const select = (id: string) => {
    saveAiPreference(storageKey, id);
    setModel(id); setEditing(false); setQuery("");
  };
  const typed = query.trim();
  const matches = models.filter(m => (m.name + " " + m.id).toLowerCase().includes(typed.toLowerCase()));
  const custom = validId(typed) && !models.some(m => m.id === typed);
  if (!editing) return <div className="settings-row"><div className="settings-label"><span>{t("Model")}</span><small>{model}</small></div>
    <button className="btn ghost" onClick={() => setEditing(true)}>{t("Change model")}</button></div>;
  return <div className="router-model-picker">
    <label htmlFor="router-model">{t("Model")}</label>
    <input id="router-model" type="search" placeholder={t("Search models or enter an ID")} maxLength={256} value={query}
      onChange={event => setQuery(event.target.value)} />
    <div className="router-models" aria-label={t("Available models")}>
      {matches.map(m => <button key={m.id} onClick={() => select(m.id)}>
        <span>{m.name}<small>{m.id}</small></span>
        {m.contextLength && <small title={t("Context window in tokens")}>{m.contextLength.toLocaleString()}{t(" tokens")}</small>}
      </button>)}
      {custom && <button onClick={() => select(typed)}>{t("Use ")}{typed}</button>}
    </div>
    {loading && <small role="status">{t("Loading models…")}</small>}
    {!loading && !error && !matches.length && !custom && <small>{t("No matching models. You can enter an ID such as ")}{idExample}.</small>}
    {error && <small role="status">{error}</small>}
    {model && <button className="link small" onClick={() => { setEditing(false); setQuery(""); }}>{t("Cancel")}</button>}
  </div>;
}

export function OpenRouterSettings({ ai, configured, onConfigured }: { ai: FolioAi; configured: boolean; onConfigured: (configured: boolean) => void }) {
  const t = useT();
  const key = useRef<HTMLInputElement>(null);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const act = async (action: "save" | "check" | "remove") => {
    const value = action === "save" ? key.current?.value.trim() : undefined;
    if (key.current) key.current.value = "";
    setNotice(""); setError(""); setBusy(true);
    try {
      const result = await ai.openRouterKey(action, value);
      if (!result.ok) { setError(result.error || t("Couldn't update the OpenRouter key.")); return; }
      onConfigured(!!result.configured);
      setEditing(false);
      setNotice(action === "check" ? t("Connection verified.") : "");
      if (action !== "check") saveAiPreference("folio:ai-key-revision", crypto.randomUUID());
    } catch { setError(t("Couldn't update the OpenRouter key. Try again.")); }
    finally { setBusy(false); }
  };
  return <div className="router-settings">
    <p className="settings-hint">{t("OpenRouter bills your account. When you ask, OpenRouter and the provider serving your model receive the text you ask about and the conversation.")}</p>
    {configured && !editing ? <div className="settings-row">
      <div className="settings-label"><span>{t("API key")}</span><small>{t("Stored securely on this device.")}</small></div>
      <button className="link small" disabled={busy} onClick={() => { setEditing(true); setNotice(""); setError(""); }}>{t("Manage key")}</button>
      <button className="btn ghost" disabled={busy} onClick={() => void act("check")}>{busy ? t("Checking…") : t("Check connection")}</button>
    </div> : <form className="router-key" onSubmit={event => { event.preventDefault(); void act("save"); }}>
      <label htmlFor="router-key">{configured ? t("Replacement API key") : t("API key")}</label>
      <div><input ref={key} id="router-key" type="password" autoComplete="off" spellCheck={false} maxLength={512} required
        placeholder={t("Paste your OpenRouter key")} disabled={busy} />
        <button className="btn primary" disabled={busy}>{busy ? t("Checking…") : t("Verify and save")}</button></div>
      {configured && <div className="router-key-actions">
        <button type="button" className="link small" disabled={busy} onClick={() => { setEditing(false); setError(""); }}>{t("Cancel")}</button>
        <button type="button" className="link small" disabled={busy} onClick={() => void act("remove")}>{t("Remove saved key")}</button>
      </div>}
    </form>}
    {notice && <p role="status" className="settings-hint">{notice}</p>}
    {error && <p role="alert" className="form-error">{error}</p>}
    {configured && <ModelPicker storageKey="folio:ai-model:openrouter" load={ai.openRouterModels} validId={id => ROUTER_ID.test(id)} idExample="provider/model" />}
  </div>;
}

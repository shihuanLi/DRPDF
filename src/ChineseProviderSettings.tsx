import { useRef, useState } from "react";
import { saveAiPreference } from "./ai";
import { useT } from "./i18n";
import { ModelPicker } from "./OpenRouterSettings";

// Model IDs on Chinese APIs look like "deepseek-chat", "qwen-plus", "glm-4-plus".
const MODEL_ID = /^[\x21-\x7e]{1,256}$/;

interface Props {
  ai: FolioAi;
  provider: CnProvider;
  label: string;
  baseUrl: string;
  defaultModel: string;
  keyUrl: string;
  status: CustomEndpointStatus;
  onStatus: (status: CustomEndpointStatus) => void;
}

/** Settings form for the built-in Chinese OpenAI-compatible providers. The key is encrypted by the main process. */
export function ChineseProviderSettings({ ai, provider, label, baseUrl, defaultModel, keyUrl, status, onStatus }: Props) {
  const t = useT();
  const address = useRef<HTMLInputElement>(null);
  const key = useRef<HTMLInputElement>(null);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  const act = async (action: "save" | "check" | "remove") => {
    const input = action === "save" ? { baseUrl: address.current?.value.trim() || baseUrl, key: key.current?.value.trim() ?? "" } : undefined;
    if (key.current) key.current.value = "";
    setNotice(""); setError(""); setBusy(true);
    try {
      const result = await ai.cnEndpoint(action, provider, input);
      if (!result.ok || !result.status) { setError(result.error || t("Couldn't update the provider.")); return; }
      if (result.status.baseUrl !== status.baseUrl) saveAiPreference(`folio:ai-model:${provider}`, defaultModel);
      onStatus(result.status);
      setEditing(false);
      setNotice(action === "check" ? t("Connection verified.") : "");
      if (action !== "check") saveAiPreference("folio:ai-key-revision", crypto.randomUUID());
    } catch { setError(t("Couldn't update the provider. Try again.")); }
    finally { setBusy(false); }
  };

  return <div className="router-settings">
    <p className="settings-hint">{t("Connect your own API key")} · {label}. {t("Folio sends the passage you ask about and the conversation to this provider. Its terms and billing apply.")}</p>
    {status.configured && !editing ? <div className="settings-row">
      <div className="settings-label"><span>{label}</span><small title={status.baseUrl}>{status.baseUrl}{status.hasKey ? ` · ${t("key stored securely on this device")}` : ""}</small></div>
      <button className="link small" disabled={busy} onClick={() => { setEditing(true); setNotice(""); setError(""); }}>{t("Change")}</button>
      <button className="btn ghost" disabled={busy} onClick={() => void act("check")}>{busy ? t("Checking…") : t("Check connection")}</button>
    </div> : <form className="router-key" onSubmit={event => { event.preventDefault(); void act("save"); }}>
      <label htmlFor={`${provider}-url`}>{t("Base URL")}</label>
      <input ref={address} id={`${provider}-url`} type="url" autoComplete="off" spellCheck={false} maxLength={512} required disabled={busy}
        placeholder={baseUrl} defaultValue={status.baseUrl || baseUrl} />
      <label htmlFor={`${provider}-key`}>{t("API key")}</label>
      <div><input ref={key} id={`${provider}-key`} type="password" autoComplete="off" spellCheck={false} maxLength={1024} disabled={busy}
        placeholder={status.hasKey ? t("Enter the key again to keep using it") : t("Paste your API key")} />
        <button className="btn primary" disabled={busy}>{busy ? t("Checking…") : t("Connect")}</button></div>
      <a className="link small" href={keyUrl} target="_blank" rel="noopener noreferrer">{t("Get an API key")} ↗</a>
      {status.configured && <div className="router-key-actions">
        <button type="button" className="link small" disabled={busy} onClick={() => { setEditing(false); setError(""); }}>{t("Cancel")}</button>
        <button type="button" className="link small" disabled={busy} onClick={() => void act("remove")}>{t("Remove")}</button>
      </div>}
    </form>}
    {notice && <p role="status" className="settings-hint">{notice}</p>}
    {error && <p role="alert" className="form-error">{error}</p>}
    {status.configured && <ModelPicker key={status.baseUrl} storageKey={`folio:ai-model:${provider}`}
      load={() => ai.cnModels(provider)} validId={id => MODEL_ID.test(id)} idExample={defaultModel} defaultModel={defaultModel} />}
  </div>;
}

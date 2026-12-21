// S7 Draft Studio (FR-42 ~ FR-49). Independent from the PDF reader: drafts, images,
// AI checks, translation, scoring and exports all live in their own IndexedDB stores.

import { useEffect, useMemo, useRef, useState } from "react";
import { Icon } from "./icons";
import { useT } from "./i18n";
import {
  addDraftImage, createDraft, deleteDraft, deleteDraftImage, getDraft, listDraftChecks,
  listDraftImages, listDraftScores, listDrafts, saveDraftChecks, saveDraftScore, updateDraft,
  updateDraftImage, type Draft, type DraftCheck, type DraftImage, type DraftScore,
} from "./drafts";
import {
  draftFileName, draftStats, draftToMarkdown, draftToText, parseCheckResponse, parseScoreResponse,
} from "./draftText";
import { aiCheckDraft, aiScoreDraft, aiTranslateDraft, draftAiReady } from "./draftAi";

interface Props {
  active: boolean;
  onBack: () => void;
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

function downloadText(text: string, name: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export default function DraftStudio({ active, onBack }: Props) {
  const t = useT();
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [dirty, setDirty] = useState(false);
  const [images, setImages] = useState<DraftImage[]>([]);
  const [checks, setChecks] = useState<DraftCheck[]>([]);
  const [scores, setScores] = useState<DraftScore[]>([]);
  const [objectUrls, setObjectUrls] = useState<Record<string, string>>({});
  const [imageUrl, setImageUrl] = useState("");
  const [translation, setTranslation] = useState("");
  const [aiReady, setAiReady] = useState(false);
  const [busy, setBusy] = useState<"check" | "translate" | "score" | null>(null);
  const [status, setStatus] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);
  const stats = useMemo(() => draftStats(body), [body]);

  useEffect(() => {
    void (async () => {
      try {
        let list = await listDrafts();
        if (!list.length) {
          const created = await createDraft(t("Untitled draft"));
          list = [created];
        }
        setDrafts(list);
        await select(list[0]);
      } catch (error) {
        setStatus(error instanceof Error ? error.message : String(error));
      }
    })();
    void draftAiReady().then(setAiReady);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Autosave only after a real edit; selecting a draft must not create a spurious revision.
  useEffect(() => {
    if (!selectedId || !dirty) return;
    const timer = window.setTimeout(async () => {
      const current = drafts.find((d) => d.id === selectedId);
      if (!current) return;
      try {
        const saved = await updateDraft({ ...current, title: title.trim() || t("Untitled draft"), body });
        setDrafts((prev) => prev.map((d) => d.id === saved.id ? saved : d));
        setDirty(false);
      } catch (error) {
        setStatus(error instanceof Error ? error.message : String(error));
      }
    }, 500);
    return () => window.clearTimeout(timer);
  }, [title, body, dirty, selectedId, drafts, t]);

  // Object URLs are recreated when the image list changes and revoked on teardown.
  useEffect(() => {
    const urls: Record<string, string> = {};
    for (const image of images) if (image.blobRef) urls[image.id] = URL.createObjectURL(image.blobRef);
    setObjectUrls(urls);
    return () => { for (const url of Object.values(urls)) URL.revokeObjectURL(url); };
  }, [images]);

  async function select(draft: Draft) {
    setSelectedId(draft.id);
    setTitle(draft.title);
    setBody(draft.body);
    setDirty(false);
    setTranslation("");
    setStatus("");
    setImages([]);
    setChecks([]);
    setScores([]);
    const [nextImages, nextChecks, nextScores] = await Promise.all([
      listDraftImages(draft.id), listDraftChecks(draft.id), listDraftScores(draft.id),
    ]);
    setImages(nextImages);
    setChecks(nextChecks);
    setScores(nextScores);
  }

  function markDirty() { setDirty(true); }

  async function newDraft() {
    try {
      const draft = await createDraft(t("Untitled draft"));
      setDrafts((prev) => [draft, ...prev]);
      await select(draft);
      setStatus(t("New draft created."));
    } catch (error) { setStatus(error instanceof Error ? error.message : String(error)); }
  }

  async function deleteCurrent() {
    if (!selectedId || !window.confirm(t("Delete this draft and all its images and AI results?"))) return;
    try {
      await deleteDraft(selectedId);
      const list = await listDrafts();
      const next = list.length ? list : [await createDraft(t("Untitled draft"))];
      setDrafts(next);
      await select(next[0]);
      setStatus(t("Draft deleted."));
    } catch (error) { setStatus(error instanceof Error ? error.message : String(error)); }
  }

  function appendImageMarkdown(caption: string, id: string) {
    setBody((prev) => `${prev.trimEnd()}\n\n![${caption}](draft-image:${id})\n`);
    setDirty(true);
  }

  async function addLocalImage(file: File | undefined) {
    if (!file || !selectedId) return;
    if (!file.type.startsWith("image/")) { setStatus(t("Please choose an image file.")); return; }
    try {
      const height = await new Promise<number>((resolve) => {
        const url = URL.createObjectURL(file);
        const img = new Image();
        img.onload = () => { resolve(img.naturalHeight || 200); URL.revokeObjectURL(url); };
        img.onerror = () => { resolve(200); URL.revokeObjectURL(url); };
        img.src = url;
      });
      const image = await addDraftImage({
        draftId: selectedId, sourceType: "local", blobRef: file, mime: file.type,
        caption: file.name, width: 100, height,
      });
      setImages((prev) => [...prev, image]);
      appendImageMarkdown(file.name, image.id);
      setStatus(t("Image added."));
    } catch (error) { setStatus(error instanceof Error ? error.message : String(error)); }
  }

  async function addUrlImage() {
    const url = imageUrl.trim();
    if (!selectedId || !url) return;
    if (!/^https?:\/\//i.test(url)) { setStatus(t("Only http(s) image URLs are supported.")); return; }
    try {
      const image = await addDraftImage({
        draftId: selectedId, sourceType: "url", url, caption: t("Linked image"), width: 100, height: 200,
      });
      setImages((prev) => [...prev, image]);
      appendImageMarkdown(t("Linked image"), image.id);
      setImageUrl("");
      setStatus(t("Linked image added. The URL is stored, not downloaded."));
    } catch (error) { setStatus(error instanceof Error ? error.message : String(error)); }
  }

  async function changeImage(image: DraftImage, patch: Partial<DraftImage>) {
    const next = { ...image, ...patch };
    setImages((prev) => prev.map((item) => item.id === next.id ? next : item));
    try { await updateDraftImage(next); } catch (error) { setStatus(error instanceof Error ? error.message : String(error)); }
  }

  async function removeImage(image: DraftImage) {
    try {
      await deleteDraftImage(image.id);
      setImages((prev) => prev.filter((item) => item.id !== image.id));
      setBody((prev) => prev.replace(new RegExp(`\\n?!\\[[^\\]]*\\]\\(draft-image:${image.id}\\)\\n?`, "g"), "\n"));
      setDirty(true);
    } catch (error) { setStatus(error instanceof Error ? error.message : String(error)); }
  }

  async function runCheck() {
    if (!selectedId || !body.trim() || busy) return;
    setBusy("check");
    setStatus(t("Checking structure, word choice, grammar, spelling and tense…"));
    try {
      const parsed = parseCheckResponse(await aiCheckDraft(body));
      const saved = await saveDraftChecks(selectedId, parsed);
      setChecks(saved);
      setStatus(t("Check complete. Suggestions are hints only; the draft was not changed."));
    } catch (error) { setStatus(error instanceof Error ? error.message : String(error)); }
    finally { setBusy(null); }
  }

  async function dismissCheck(id: string) {
    if (!selectedId) return;
    const next = checks.filter((c) => c.id !== id);
    setChecks(next);
    await saveDraftChecks(selectedId, next.map(({ sentence, type, suggestion }) => ({ sentence, type, suggestion })));
  }

  async function runTranslate() {
    if (!body.trim() || busy) return;
    setBusy("translate");
    setStatus(t("Translating the whole draft…"));
    try {
      setTranslation(await aiTranslateDraft(body));
      setStatus(t("Translation ready."));
    } catch (error) { setStatus(error instanceof Error ? error.message : String(error)); }
    finally { setBusy(null); }
  }

  async function runScore() {
    if (!selectedId || !body.trim() || busy) return;
    setBusy("score");
    setStatus(t("Scoring the essay…"));
    try {
      const base = parseScoreResponse(await aiScoreDraft(body));
      const saved = await saveDraftScore({ ...base, draftId: selectedId, ...stats });
      setScores((prev) => [saved, ...prev]);
      setStatus(t("Score ready. Word counts were calculated locally."));
    } catch (error) { setStatus(error instanceof Error ? error.message : String(error)); }
    finally { setBusy(null); }
  }

  async function resolvedImages() {
    const out: { image: DraftImage; resolvedUrl: string }[] = [];
    for (const image of images) {
      if (image.sourceType === "url" && image.url) out.push({ image, resolvedUrl: image.url });
      else if (image.blobRef) out.push({ image, resolvedUrl: await blobToDataUrl(image.blobRef) });
    }
    return out;
  }

  async function exportMarkdown() {
    try {
      const md = draftToMarkdown({ id: selectedId ?? "", title, body, createdAt: 0, updatedAt: 0 }, await resolvedImages(), checks, scores[0] ?? null);
      downloadText(md, draftFileName(title, "md"), "text/markdown;charset=utf-8");
      setStatus(t("Markdown exported."));
    } catch (error) { setStatus(error instanceof Error ? error.message : String(error)); }
  }

  function exportText() {
    downloadText(draftToText({ id: selectedId ?? "", title, body, createdAt: 0, updatedAt: 0 }, images), draftFileName(title, "txt"), "text/plain;charset=utf-8");
    setStatus(t("Text exported."));
  }

  const latestScore = scores[0];

  return (
    <div className="draft-studio" aria-label={t("Draft Studio")} data-active={active || undefined}>
      <aside className="draft-list">
        <div className="draft-list-head">
          <strong>{t("My drafts")}</strong>
          <button className="pill-btn" onClick={() => void newDraft()} data-testid="draft-new" title={t("New draft")}>
            <Icon name="plus" size={14} /> {t("New")}
          </button>
        </div>
        <div className="draft-list-items">
          {drafts.map((draft) => (
            <button key={draft.id} className={`draft-item ${draft.id === selectedId ? "on" : ""}`}
              onClick={() => void select(draft)} title={draft.title}>
              <Icon name="file" size={14} />
              <span>{draft.title}</span>
              <small>{new Date(draft.updatedAt).toLocaleDateString()}</small>
            </button>
          ))}
        </div>
        <button className="draft-back" onClick={onBack} data-testid="draft-back">
          <Icon name="chevronLeft" size={14} /> {t("Back to reader")}
        </button>
      </aside>

      <section className="draft-editor">
        <div className="draft-editor-head">
          <input className="draft-title" value={title} onChange={(e) => { setTitle(e.target.value); markDirty(); }}
            placeholder={t("Untitled draft")} aria-label={t("Draft title")} data-testid="draft-title" />
          <div className="draft-stats" data-testid="draft-stats">
            {stats.wordCount} {t("words")} · {stats.sentenceCount} {t("sentences")} · {stats.paragraphCount} {t("paragraphs")}
          </div>
        </div>
        <textarea className="draft-body" value={body} onChange={(e) => { setBody(e.target.value); markDirty(); }}
          placeholder={t("Write an English essay, composition or story here…")}
          aria-label={t("Draft body")} data-testid="draft-body" spellCheck />
        <div className="draft-image-bar">
          <input ref={fileInput} type="file" accept="image/*" hidden data-testid="draft-image-file"
            onChange={(e) => { void addLocalImage(e.target.files?.[0]); e.target.value = ""; }} />
          <button className="pop-btn" onClick={() => fileInput.current?.click()}><Icon name="camera" size={14} /> {t("Add local image")}</button>
          <input className="draft-url" value={imageUrl} onChange={(e) => setImageUrl(e.target.value)}
            placeholder="https://…/picture.jpg" aria-label={t("Image URL")} data-testid="draft-image-url" />
          <button className="pop-btn" onClick={() => void addUrlImage()} data-testid="draft-add-url"><Icon name="link" size={14} /> {t("Add URL")}</button>
        </div>
        {images.length > 0 && (
          <div className="draft-images">
            {images.map((image) => (
              <div className="draft-image" key={image.id}>
                {image.sourceType === "url"
                  ? <img src={image.url} alt={image.caption} style={{ width: `${image.width}%` }} />
                  : objectUrls[image.id]
                    ? <img src={objectUrls[image.id]} alt={image.caption} style={{ width: `${image.width}%` }} />
                    : <div className="draft-image-placeholder" style={{ width: `${image.width}%` }} />}
                <div className="draft-image-meta">
                  <input value={image.caption} onChange={(e) => void changeImage(image, { caption: e.target.value })} aria-label={t("Image caption")} />
                  <label>{t("Width")} <input type="range" min={40} max={100} value={image.width}
                    onChange={(e) => void changeImage(image, { width: Number(e.target.value) })} /></label>
                  <small>{image.sourceType === "url" ? image.url : `${image.width}% · local`}</small>
                </div>
                <button className="pop-btn danger icon-only" onClick={() => void removeImage(image)} title={t("Remove image")} aria-label={t("Remove image")}>
                  <Icon name="trash" size={13} />
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      <aside className="draft-insights">
        <div className="draft-actions">
          <button className="pop-btn" onClick={() => void runCheck()} disabled={!!busy || !body.trim()} data-testid="draft-check">
            <Icon name="sparkle" size={14} /> {busy === "check" ? t("Checking…") : t("Check writing")}
          </button>
          <button className="pop-btn" onClick={() => void runTranslate()} disabled={!!busy || !body.trim()} data-testid="draft-translate">
            <Icon name="book" size={14} /> {busy === "translate" ? t("Translating…") : t("Translate to Chinese")}
          </button>
          <button className="pop-btn" onClick={() => void runScore()} disabled={!!busy || !body.trim()} data-testid="draft-score">
            <Icon name="check" size={14} /> {busy === "score" ? t("Scoring…") : t("Score essay (P2)")}
          </button>
          <div className="draft-export">
            <button className="pop-btn" onClick={() => void exportMarkdown()} data-testid="draft-export-md"><Icon name="download" size={14} /> MD</button>
            <button className="pop-btn" onClick={exportText} data-testid="draft-export-txt"><Icon name="download" size={14} /> TXT</button>
          </div>
          <button className="pop-btn danger" onClick={() => void deleteCurrent()}><Icon name="trash" size={14} /> {t("Delete draft")}</button>
        </div>

        {status && <div className="draft-status" role="status">{status}</div>}
        {!aiReady && <div className="draft-hint">{t("Connect an AI provider in Settings → Ask AI to enable check, translation and scoring.")}</div>}

        <section className="draft-block">
          <h3>{t("Writing checks")} <small>{t("hints only · never rewrites the draft")}</small></h3>
          {checks.length === 0 && <p className="draft-empty">{t("Click Check writing to see structure, word choice, grammar, spelling and tense hints.")}</p>}
          {checks.map((check) => (
            <div className="draft-check" key={check.id} data-testid="draft-check-item">
              <div><span className={`draft-tag ${check.type}`}>{t(check.type)}</span> <b>{check.sentence}</b></div>
              <p>{check.suggestion}</p>
              <button className="link" onClick={() => void dismissCheck(check.id)}>{t("Ignore")}</button>
            </div>
          ))}
        </section>

        <section className="draft-block">
          <h3>{t("Chinese translation")}</h3>
          {translation ? <div className="draft-translation" data-testid="draft-translation">{translation}</div>
            : <p className="draft-empty">{t("Translate the whole draft on demand; the English text stays unchanged.")}</p>}
        </section>

        <section className="draft-block">
          <h3>{t("Essay score")} <small>{t("P2 · manual trigger")}</small></h3>
          {latestScore ? (
            <div className="draft-score" data-testid="draft-score-total">
              <strong>{latestScore.totalScore}<small>/100</small></strong>
              <ul>
                <li>{t("Structure")}: {latestScore.structureScore}</li>
                <li>{t("Word choice")}: {latestScore.wordScore}</li>
                <li>{t("Grammar")}: {latestScore.grammarScore}</li>
                <li>{t("Length")}: {latestScore.lengthScore}</li>
              </ul>
              <p>{latestScore.comment}</p>
            </div>
          ) : <p className="draft-empty">{t("Word counts update as you type. Scoring runs only when you click the button.")}</p>}
        </section>
      </aside>
    </div>
  );
}

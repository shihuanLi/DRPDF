// Floating translation card for a single clicked word (FR-05 / FR-08).
// Kept separate from SelectionPopover: a click produces a collapsed selection, so it needs
// its own anchor and its own dismissal rules.

import { useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkBreaks from "remark-breaks";
import { Icon } from "./icons";
import { useT } from "./i18n";
import type { WordCardData, SentenceTranslation } from "./dictionary";

interface WordCardProps {
  word: string;
  entry: WordCardData | null;
  loading: boolean;
  error: string | null;
  anchor: { x: number; top: number; bottom: number };
  stageWidth: number;
  onClose: () => void;
  /** FR-17: add this word to the vocabulary collection. */
  onSave?: () => Promise<{ duplicate: boolean }> | void;
  /** Whether this word is already in the collection (disables the button state). */
  saved?: boolean;
  /** M7: render inside the left panel instead of floating over the PDF. */
  docked?: boolean;
  /** M21: local offline TTS pronunciation of the clicked word. */
  onSpeak?: () => void;
}

const CARD_WIDTH = 320;
const CARD_HEIGHT = 220;

function place(anchor: { x: number; top: number; bottom: number }, stageWidth: number) {
  const left = Math.min(Math.max(8, anchor.x - CARD_WIDTH / 2), Math.max(8, stageWidth - CARD_WIDTH - 8));
  const top = anchor.top - CARD_HEIGHT - 10 >= 8 ? anchor.top - CARD_HEIGHT - 10 : anchor.bottom + 10;
  return { left, top };
}

export function WordCard({ word, entry, loading, error, anchor, stageWidth, onClose, onSave, saved, docked, onSpeak }: WordCardProps) {
  const t = useT();
  const ref = useRef<HTMLDivElement>(null);
  const pos = place(anchor, stageWidth);
  const [savedState, setSavedState] = useState<"idle" | "saving" | "saved" | "exists">("idle");

  useEffect(() => {
    // Inside the left panel the card is a normal dock view; outside-click dismissal would
    // close it the moment the person clicks elsewhere in the panel.
    if (docked) return;
    const onDown = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    // Defer past the pointerup that opened the card, otherwise it dismisses itself.
    const id = window.setTimeout(() => document.addEventListener("pointerdown", onDown), 0);
    return () => {
      window.clearTimeout(id);
      document.removeEventListener("pointerdown", onDown);
    };
  }, [onClose, docked]);

  useEffect(() => { setSavedState("idle"); }, [word]);

  const handleSave = async () => {
    if (!onSave || savedState === "saving") return;
    setSavedState("saving");
    try {
      const r = await onSave();
      setSavedState(r && r.duplicate ? "exists" : "saved");
    } catch {
      setSavedState("idle");
    }
  };

  const raw = (entry?.translation || entry?.definition || "").replace(/\\n/g, "\n");
  const lines = raw.split("\n").filter(Boolean).slice(0, 6);

  return (
    <div
      ref={ref}
      className={docked ? "word-card docked" : "word-card"}
      role="dialog"
      aria-label={entry ? `Translation of ${entry.word}` : "Translation"}
      style={docked ? undefined : { left: pos.left, top: pos.top }}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div className="wc-head">
        <div className="wc-title">
          <strong>{entry?.word || word}</strong>
          {entry?.phonetic && <span className="wc-phonetic">/{entry.phonetic}/</span>}
          <span className="source-badge source-badge-local">{t("Local dictionary · offline")}</span>
        </div>
        <button className="wc-close" onClick={onClose} aria-label="Close" title="Close">
          <Icon name="close" size={14} />
        </button>
      </div>
      <div className="wc-body">
        {loading && <div className="wc-muted">查询中…</div>}
        {!loading && !entry && <div className="wc-muted">{error || "未找到释义"}</div>}
        {entry && (
          <>
            {entry.via === "lemma" && <div className="wc-via">词形还原 → {entry.lemma}</div>}
            <div className="wc-meaning">{lines.map((line, i) => <div key={i}>{line}</div>)}</div>
            {(entry.tag || entry.collins || entry.oxford) && (
              <div className="wc-tags">
                {entry.oxford && <span>牛津 {entry.oxford}</span>}
                {entry.collins && <span>柯林斯 {entry.collins}★</span>}
                {entry.tag && <span>{entry.tag.split(/\s+/).slice(0, 4).join(" · ")}</span>}
              </div>
            )}
          </>
        )}
      </div>
      <div className="wc-actions">
        <div className="wc-action-left">
          <button
            className="wc-speak"
            data-testid="word-card-speak"
            disabled={!(entry?.word || word) || !onSpeak}
            onClick={() => onSpeak?.()}
            title={t("Pronounce")}
            aria-label={t("Pronounce")}
          >
            <Icon name="volume" size={14} />
            {t("Pronounce")}
          </button>
          <button
            className="pop-btn"
            data-testid="word-card-save"
            disabled={!entry || !onSave || savedState === "saving" || savedState === "saved" || saved || savedState === "exists"}
            onClick={() => void handleSave()}
            title={saved ? "已在生词本" : "加入生词本"}
          >
            <Icon name="plus" size={14} />
            {savedState === "saved" ? "已加入" : savedState === "exists" ? "已存在" : savedState === "saving" ? "保存中…" : "加入生词本"}
          </button>
        </div>
        <span className="wc-engine">ECDICT</span>
      </div>
    </div>
  );
}

interface SentenceCardProps {
  source: string;
  result: SentenceTranslation | null;
  loading: boolean;
  onClose: () => void;
  /** FR-14: save this sentence (with gloss + source) to the sentence collection. */
  onSave?: () => Promise<void> | void;
  /** M7: real whole-sentence translation from the AI provider connected in Ask AI settings. */
  aiTranslation?: string;
  aiLoading?: boolean;
  aiError?: string;
  aiReady?: boolean;
  onAiTranslate?: () => void;
  /** M17: open Ask AI settings directly when no AI provider is connected. */
  onOpenAiSettings?: () => void;
  /** M8: on-demand sentence-structure analysis (never fired automatically). */
  structure?: string;
  structureLoading?: boolean;
  structureError?: string;
  onAnalyze?: () => void;
  /** M11: when present, render as a floating card over the PDF instead of the docked panel. */
  anchor?: { x: number; top: number; bottom: number };
  stageWidth?: number;
}

const SENTENCE_CARD_WIDTH = 380;
const SENTENCE_CARD_HEIGHT = 420;

function placeSentence(anchor: { x: number; top: number; bottom: number }, stageWidth: number) {
  const left = Math.min(Math.max(8, anchor.x - SENTENCE_CARD_WIDTH / 2), Math.max(8, stageWidth - SENTENCE_CARD_WIDTH - 8));
  const preferredTop = anchor.top - SENTENCE_CARD_HEIGHT - 10 >= 8 ? anchor.top - SENTENCE_CARD_HEIGHT - 10 : anchor.bottom + 10;
  // Keep the whole card inside the visible stage; long passages often sit low on the page.
  const stageTop = document.querySelector(".stage")?.getBoundingClientRect().top ?? 0;
  const viewportBottom = Math.max(SENTENCE_CARD_HEIGHT + 8, window.innerHeight - stageTop - 12);
  const top = Math.max(8, Math.min(preferredTop, viewportBottom - SENTENCE_CARD_HEIGHT));
  return { left, top };
}

/** Translation panel for a dragged sentence selection: AI whole-sentence result + offline word glossary. */
export function SentenceCard({ source, result, loading, onClose, onSave, aiTranslation, aiLoading, aiError, aiReady, onAiTranslate, onOpenAiSettings, structure, structureLoading, structureError, onAnalyze, anchor, stageWidth }: SentenceCardProps) {
  const t = useT();
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved">("idle");
  const floating = !!anchor && stageWidth !== undefined;
  const pos = floating ? placeSentence(anchor!, stageWidth!) : null;

  useEffect(() => { setSaveState("idle"); }, [source]);

  const handleSave = async () => {
    if (!onSave || saveState === "saving") return;
    setSaveState("saving");
    try { await onSave(); setSaveState("saved"); }
    catch { setSaveState("idle"); }
  };

  return (
    <div
      className={floating ? "sentence-card floating" : "sentence-card"}
      role={floating ? "dialog" : "region"}
      aria-label={t("Translation panel")}
      style={pos ?? undefined}
      onPointerDown={floating ? (e) => e.stopPropagation() : undefined}
    >
      <div className="wc-head">
        <div className="wc-title"><strong>{t("Sentence translation")}</strong></div>
        <button className="wc-close" onClick={onClose} aria-label={t("Close translation panel")} title={t("Close translation panel")}>
          <Icon name="close" size={14} />
        </button>
      </div>
      <div className="wc-body">
        <div className="sc-source">{source}</div>
        <div className="sc-ai-block">
          <div className="sc-ai-head">
            <strong className="source-badge source-badge-ai">{t("AI translation")}</strong>
            {aiReady !== false && (
              <button className="link small" disabled={aiLoading || !onAiTranslate} onClick={onAiTranslate}>
                {aiLoading ? t("Translating…") : t("Translate again")}
              </button>
            )}
          </div>
          {aiLoading && <div className="wc-muted">{t("Asking AI for a whole-sentence translation…")}</div>}
          {!aiLoading && aiError && <div className="sc-ai-error" role="status">{aiError}</div>}
          {!aiLoading && !aiError && aiTranslation && <div className="sc-ai-result">{aiTranslation}</div>}
          {!aiLoading && !aiError && !aiTranslation && (
            <div className="wc-muted">
              {aiReady === false ? t("Connect an AI provider in Settings to translate whole sentences.") : t("Preparing translation…")}
            </div>
          )}
          {aiReady === false && onOpenAiSettings && (
            <button type="button" className="pop-btn sc-ai-connect" onClick={onOpenAiSettings}>
              {t("Open AI settings")}
            </button>
          )}
        </div>
        {/* M8: on-demand sentence-structure analysis. Collapsed by default; only fetched when
            the reader clicks "Analyze", so a normal translation never pays for it. */}
        <details className="sc-structure-details">
          <summary>{t("Sentence structure")}</summary>
          <p className="sc-structure-hint">{t("Analyze clauses, phrases and the core sentence on demand.")}</p>
          <button className="pop-btn" disabled={structureLoading || aiReady === false || !onAnalyze} onClick={onAnalyze}>
            {structureLoading ? t("Analyzing…") : structure ? t("Analyze again") : t("Analyze structure")}
          </button>
          {structureError && <div className="sc-ai-error" role="status">{structureError}</div>}
          {/* M8+: render the AI's markdown (### headings, **bold**, lists) as real rich text
              instead of showing raw syntax. HTML/images/links are stripped for safety. */}
          {structure && (
            <div className="sc-structure-result sc-md">
              <ReactMarkdown skipHtml disallowedElements={["img", "a", "script", "style"]} remarkPlugins={[remarkBreaks]}>
                {structure}
              </ReactMarkdown>
            </div>
          )}
        </details>
        <details className="sc-gloss-details">
          <summary>{t("Word-by-word glossary (offline)")}</summary>
          {result && /gloss/i.test(result.engine ?? "") && (
            <div className="wc-muted">{t("Local word-by-word reference · not AI")}</div>
          )}
          {loading && <div className="wc-muted">{t("Generate offline gloss")}</div>}
          {result && result.glosses.length > 0 && (
            <div className="sc-glosses">
              {result.glosses.slice(0, 12).map((g, i) => (
                <span key={i}><b>{g.word}</b> {g.meaning}</span>
              ))}
            </div>
          )}
          {result && result.glosses.length === 0 && <div className="wc-muted">{t("No matching entry")}</div>}
        </details>
      </div>
      <div className="wc-actions">
        <button className="pop-btn primary" disabled={!result || !onSave || saveState !== "idle"} onClick={() => void handleSave()} title={t("Save to sentences and underline")}>
          <Icon name="plus" size={14} />
          {saveState === "saved" ? t("Saved · Underlined") : saveState === "saving" ? t("Saving") : t("Save to sentences and underline")}
        </button>
        <span className="wc-engine">{t("Auto underline · Jump back")}</span>
      </div>
    </div>
  );
}

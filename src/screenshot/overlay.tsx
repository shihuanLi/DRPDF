import { createRoot } from "react-dom/client";
import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import "../styles.css";
import { aiTranslate, aiTranslationReady } from "../aiTranslate";
import { copyText } from "../clipboard";
import { useT } from "../i18n";
import { cropToBlob, isSelectable, rectFromPoints, scaleRectToImage, type Point, type Rect } from "./geometry";
import { useScreenshotOcr } from "./useScreenshotOcr";

/** How the whole-passage AI translation is presented. */
type DisplayMode = "overlay" | "compare" | "original";

/** Clearance so the AI cover never touches the fixed guide bar or the bottom toolbar. */
const GUIDE_CLEARANCE = 72;
const TOOLBAR_CLEARANCE = 84;
/** electron/ai.cjs caps a single translation request at 8000 characters. */
const AI_TEXT_LIMIT = 8000;

export default function Overlay() {
  const t = useT();
  const [dataUrl, setDataUrl] = useState("");
  const [rect, setRect] = useState<Rect | null>(null);
  const [drag, setDrag] = useState<{ start: Point; current: Point } | null>(null);
  const [ocrText, setOcrText] = useState("");
  const [showEditor, setShowEditor] = useState(false);
  const [mode, setMode] = useState<DisplayMode>("overlay");
  const [aiTranslation, setAiTranslation] = useState("");
  const [aiNotReady, setAiNotReady] = useState(false);
  const [aiError, setAiError] = useState("");
  const [busy, setBusy] = useState(false);
  const [hint, setHint] = useState("");
  const imageRef = useRef<HTMLImageElement>(null);
  const jobRef = useRef(0);
  const { runLines, cancel: cancelOcr } = useScreenshotOcr();

  const close = useCallback(() => {
    cancelOcr();
    jobRef.current += 1;
    window.folioDesktop?.closeScreenshot();
  }, [cancelOcr]);

  useEffect(() => {
    const off = window.folioDesktop?.onScreenshotResult((url) => {
      setDataUrl(url);
      setRect(null);
      setDrag(null);
      setOcrText("");
      setAiTranslation("");
      setAiNotReady(false);
      setAiError("");
      setShowEditor(false);
      setMode("overlay");
      setHint("");
      jobRef.current += 1;
    });
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") close(); };
    window.addEventListener("keydown", onKey);
    return () => {
      off?.();
      window.removeEventListener("keydown", onKey);
    };
  }, [close]);

  const activeRect = drag ? rectFromPoints(drag.start, drag.current) : rect;

  /**
   * M17: one whole-passage AI request for the entire OCR text. Never falls back to a
   * word-by-word offline gloss when AI is unavailable — the user is told how to connect AI.
   */
  const requestAi = useCallback(async (text: string, job: number) => {
    setAiError("");
    setAiNotReady(false);
    setAiTranslation("");
    const ready = await aiTranslationReady();
    if (job !== jobRef.current) return;
    if (!ready) {
      setAiNotReady(true);
      return;
    }
    try {
      const zh = await aiTranslate(text.slice(0, AI_TEXT_LIMIT));
      if (job !== jobRef.current) return;
      setAiTranslation(zh);
    } catch (error) {
      if (job !== jobRef.current) return;
      setAiError(error instanceof Error ? error.message : t("AI translation failed"));
    }
  }, [t]);

  const analyze = useCallback(async (selection: Rect) => {
    const image = imageRef.current;
    if (!image || !image.complete || !image.naturalWidth) return;
    const job = ++jobRef.current;
    setBusy(true);
    setHint("");
    setOcrText("");
    setAiTranslation("");
    setAiNotReady(false);
    setAiError("");
    try {
      const source = scaleRectToImage(
        selection,
        { width: window.innerWidth, height: window.innerHeight },
        { width: image.naturalWidth, height: image.naturalHeight },
      );
      const blob = await cropToBlob(image, source);
      if (job !== jobRef.current) return;
      const { text } = await runLines(blob);
      if (job !== jobRef.current) return;
      setOcrText(text);
      if (!text.trim()) return;
      await requestAi(text, job);
    } catch {
      if (job === jobRef.current) setAiError(t("AI translation failed"));
    } finally {
      if (job === jobRef.current) setBusy(false);
    }
  }, [runLines, requestAi, t]);

  const retryAi = useCallback(() => {
    if (!rect || !ocrText.trim()) return;
    const job = ++jobRef.current;
    setBusy(true);
    void requestAi(ocrText, job).finally(() => {
      if (job === jobRef.current) setBusy(false);
    });
  }, [rect, ocrText, requestAi]);

  const openAiSettings = useCallback(() => {
    close();
    void window.folioDesktop?.openAiSettings?.();
  }, [close]);

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (busy) return;
    const point: Point = { x: event.clientX, y: event.clientY };
    setDrag({ start: point, current: point });
    setRect(null);
    setOcrText("");
    setAiTranslation("");
    setAiNotReady(false);
    setAiError("");
    setShowEditor(false);
    setHint("");
    jobRef.current += 1;
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!drag) return;
    setDrag({ start: drag.start, current: { x: event.clientX, y: event.clientY } });
  };

  const onPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!drag) return;
    const selection = rectFromPoints(drag.start, { x: event.clientX, y: event.clientY });
    setDrag(null);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    // M16/T01: a short click on empty space closes the overlay instead of leaving it stuck.
    if (!isSelectable(selection)) {
      close();
      return;
    }
    setRect(selection);
    void analyze(selection);
  };

  const onPointerCancel = () => {
    setDrag(null);
  };

  const copy = async () => {
    const ok = await copyText(ocrText);
    setHint(t(ok ? "Copied to clipboard" : "Copy failed, please select manually"));
  };

  const dims = activeRect ? [
    { left: 0, top: 0, width: "100%", height: activeRect.y },
    { left: 0, top: activeRect.y + activeRect.height, width: "100%", height: Math.max(0, window.innerHeight - activeRect.y - activeRect.height) },
    { left: 0, top: activeRect.y, width: activeRect.x, height: activeRect.height },
    { left: activeRect.x + activeRect.width, top: activeRect.y, width: Math.max(0, window.innerWidth - activeRect.x - activeRect.width), height: activeRect.height },
  ] : [];

  const coverBox = rect ? (() => {
    const top = Math.max(rect.y, GUIDE_CLEARANCE);
    const bottom = Math.min(rect.y + rect.height, window.innerHeight - TOOLBAR_CLEARANCE);
    return { left: rect.x, top, width: rect.width, height: Math.max(0, bottom - top) };
  })() : null;

  return (
    <div className="screenshot-overlay">
      {!dataUrl ? (
        <div className="screenshot-waiting"><span className="screenshot-spinner" /></div>
      ) : (
        <>
          <div className="screenshot-guide">
            <div className="screenshot-guide-main">
              <span className="source-badge source-badge-ai">{t("AI translate")}</span>
              {t("Drag to select English text")} · {t("Press Esc or click × to exit")}
            </div>
            <div className="screenshot-guide-note">{t("One AI call for the whole selection")}</div>
          </div>
          <button type="button" className="screenshot-close-fixed"
            onClick={close} title={t("Close")} aria-label={t("Close")}>×</button>

          <div className="screenshot-stage"
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerCancel}>
            <img ref={imageRef} className="screenshot-canvas" src={dataUrl} alt="" draggable={false} />
            {dims.map((style, index) => <div key={index} className="screenshot-dim" style={style} />)}
            {activeRect && (
              <div className="screenshot-selection" style={{
                left: activeRect.x,
                top: activeRect.y,
                width: activeRect.width,
                height: activeRect.height,
              }} />
            )}
          </div>

          {rect && !drag && mode !== "original" && aiTranslation && coverBox && (
            <div className="screenshot-ai-overlay" style={{
              left: coverBox.left, top: coverBox.top, width: coverBox.width, height: coverBox.height,
            }}>
              <span className="source-badge source-badge-ai">{t("AI translate")}</span>
              <div className="screenshot-ai-zh">{aiTranslation}</div>
              {mode === "compare" && <div className="screenshot-ai-en">{ocrText}</div>}
            </div>
          )}

          {rect && !drag && (busy || aiNotReady || aiError) && (
            <div className="screenshot-ai-notice" role="status">
              <span className="source-badge source-badge-ai">{t("AI translate")}</span>
              {busy && <div className="screenshot-ai-notice-msg">{t("Asking AI for a whole-sentence translation…")}</div>}
              {!busy && aiNotReady && (
                <>
                  <div className="screenshot-ai-notice-msg">{t("Connect AI in Settings to use screenshot translation")}</div>
                  <button type="button" className="screenshot-ai-notice-btn" onClick={openAiSettings}>
                    {t("Close and open AI settings")}
                  </button>
                </>
              )}
              {!busy && aiError && (
                <>
                  <div className="screenshot-ai-notice-msg">{aiError}</div>
                  <button type="button" className="screenshot-ai-notice-btn" onClick={retryAi}>{t("Retry")}</button>
                </>
              )}
            </div>
          )}

          {rect && !drag && (
            <div className="screenshot-toolbar">
              <div className="screenshot-group">
                <span className="screenshot-chip screenshot-chip-on">{t("AI translation")}</span>
              </div>
              <div className="screenshot-group">
                <button type="button" className={mode === "overlay" ? "on" : ""}
                  onClick={() => setMode("overlay")}>{t("Chinese overlay")}</button>
                <button type="button" className={mode === "compare" ? "on" : ""}
                  onClick={() => setMode("compare")}>{t("Compare")}</button>
                <button type="button" className={mode === "original" ? "on" : ""}
                  onClick={() => setMode("original")}>{t("Original only")}</button>
              </div>
              <div className="screenshot-group">
                <button type="button" onClick={() => setShowEditor(value => !value)}>{t("Extract text")}</button>
                <button type="button" onClick={() => void copy()} disabled={!ocrText}>{t("Copy")}</button>
              </div>
            </div>
          )}

          {rect && !drag && (showEditor || hint) && (
            <div className="screenshot-card">
              {showEditor && (
                <textarea
                  className="screenshot-editor"
                  value={ocrText}
                  onChange={(event) => setOcrText(event.target.value)}
                  rows={3}
                  spellCheck={false}
                />
              )}
              {hint && <div className="screenshot-hint">{hint}</div>}
            </div>
          )}
        </>
      )}
    </div>
  );
}

const rootElement = document.getElementById("root");
if (rootElement) createRoot(rootElement).render(<Overlay />);

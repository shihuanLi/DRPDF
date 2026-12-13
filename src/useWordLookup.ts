// Click-to-lookup with selection-based disambiguation (FR-05 / FR-07).
//
// UX audit fix: the old "dt<250ms AND dist<4px" heuristic misfired — slow drags were
// dropped and drag-out-then-back was misread as a click. We now trust the browser's
// own disambiguation: a drag produces a NON-collapsed selection, a plain click leaves
// it collapsed. `useTextSelection` already owns the non-collapsed (drag) path; this
// hook handles ONLY collapsed clicks, so the two paths are mutually exclusive with
// no magic thresholds.
//
// A collapsed click also carries the exact word range + page so the reader can dock the
// word as a sentence translation without a floating popover.

import { useCallback, useEffect, useRef, useState } from "react";
import { lookupWord, type WordCardData } from "./dictionary";

export interface WordLookup {
  word: string;
  entry: WordCardData | null;
  loading: boolean;
  error: string | null;
  x: number;
  top: number;
  bottom: number;
  /** Exact DOM range of the clicked word, reused when its sentence card is saved. */
  range?: Range;
  /** 1-based PDF page containing the clicked word. */
  page?: number;
}

/** Expands the DOM text node under a point to the word containing it, with its exact range. */
function wordAtPoint(x: number, y: number): { word: string; range: Range } | null {
  const node = document.elementFromPoint(x, y);
  if (!node || !node.closest(".textLayer")) return null;
  const selection = document.getSelection();
  if (!selection || !selection.rangeCount) return null;

  let range: Range;
  const caret = (document as Document & { caretRangeFromPoint?: (x: number, y: number) => Range | null }).caretRangeFromPoint;
  if (caret) {
    const r = caret.call(document, x, y);
    if (!r) return null;
    range = r;
  } else {
    // Firefox fallback: walk text nodes in the clicked element.
    const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
    const point = document.caretPositionFromPoint?.(x, y);
    if (!point) return null;
    range = document.createRange();
    range.setStart(point.offsetNode, point.offset);
    range.collapse(true);
    void walker;
  }

  // Expand left/right within the text node until a non-word character is reached.
  const textNode = range.startContainer;
  if (textNode.nodeType !== Node.TEXT_NODE) return null;
  const text = textNode.textContent || "";
  const at = range.startOffset;
  const isWord = (ch: string) => /[A-Za-z'-]/.test(ch);
  let start = at;
  let end = at;
  while (start > 0 && isWord(text[start - 1])) start--;
  while (end < text.length && isWord(text[end])) end++;
  const word = text.slice(start, end).replace(/^['-]+|['-]+$/g, "");
  if (!/[A-Za-z]/.test(word)) return null;
  const wordRange = document.createRange();
  wordRange.setStart(textNode, start);
  wordRange.setEnd(textNode, end);
  return { word, range: wordRange };
}

export function useWordLookup(container: HTMLElement | null, enabled: boolean) {
  const [lookup, setLookup] = useState<WordLookup | null>(null);
  const seq = useRef(0);

  const dismiss = useCallback(() => {
    seq.current++;
    setLookup(null);
  }, []);

  useEffect(() => {
    if (!enabled || !container) {
      setLookup(null);
      return;
    }
    let pressed = false;
    let hadSelection = false;

    // A drag can end with a collapsed selection (dragged out then back). Remember if a
    // non-empty selection existed at ANY point during this press — that is a drag, not
    // a click. This closes the one blind spot of pure "final selection" checking.
    const onSelectionChange = () => {
      if (!pressed) return;
      const s = document.getSelection();
      if (s && !s.isCollapsed && (s.toString() || "").trim()) hadSelection = true;
    };
    const onDown = (e: PointerEvent) => {
      pressed = e.button === 0;
      hadSelection = false;
    };
    const onUp = (e: PointerEvent) => {
      if (!pressed || e.button !== 0) return;
      pressed = false;
      if ((e.target as HTMLElement).closest(".selection-popover, .word-card, .annotationCommentButton, a")) return;
      // Selection is the source of truth (UX audit): a drag leaves text selected and
      // belongs to useTextSelection; a plain click leaves it collapsed. No dt/dist guess.
      const current = document.getSelection();
      if (hadSelection || !current || !current.isCollapsed) return;

      const hit = wordAtPoint(e.clientX, e.clientY);
      if (!hit) return;

      const target = document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null;
      const stage = (container.parentElement ?? container).getBoundingClientRect();
      const id = ++seq.current;
      const rect = (target ?? container).getBoundingClientRect();
      const pageEl = target?.closest(".page") as HTMLElement | null;
      setLookup({
        word: hit.word,
        range: hit.range,
        page: Number(pageEl?.dataset.pageNumber) || 1,
        entry: null,
        loading: true,
        error: null,
        x: (rect.left + rect.right) / 2 - stage.left,
        top: rect.top - stage.top,
        bottom: rect.bottom - stage.top,
      });

      void lookupWord(hit.word).then((entry) => {
        if (seq.current !== id) return;
        setLookup((prev) => prev ? { ...prev, entry, loading: false, error: entry ? null : "未找到释义" } : null);
      }).catch((error: unknown) => {
        if (seq.current !== id) return;
        setLookup((prev) => prev ? {
          ...prev,
          entry: null,
          loading: false,
          error: error instanceof Error ? error.message : "查询失败",
        } : null);
      });
    };

    container.addEventListener("pointerdown", onDown);
    window.addEventListener("pointerup", onUp);
    document.addEventListener("selectionchange", onSelectionChange);
    return () => {
      document.removeEventListener("selectionchange", onSelectionChange);
      container.removeEventListener("pointerdown", onDown);
      window.removeEventListener("pointerup", onUp);
    };
  }, [container, enabled]);

  return { lookup, dismiss };
}

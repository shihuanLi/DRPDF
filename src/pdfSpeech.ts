// Local offline TTS for the PDF reader (word pronunciation + current-page / selection
// read-along with word-by-word highlighting via the CSS Custom Highlight API).
// Reuses the pure helpers in draftSpeech.ts and never mutates the PDF text layer DOM.

import { useCallback, useEffect, useRef, useState } from "react";
import { useT } from "./i18n";
import {
  buildReadPlanFromNodes,
  createWordHighlightRange,
  englishVoices,
  pickEnglishVoice,
  splitSentences,
  type DomReadPlan,
  type VoiceLike,
} from "./draftSpeech";

interface HighlightRegistryLike { set(name: string, value: unknown): void; delete(name: string): void }
interface HighlightCtorLike { new (...ranges: Range[]): unknown }

export const PDF_READ_HIGHLIGHT = "pdf-read";
const CURSOR_CLASS = "pdf-read-cursor";

export function getHighlightApi(): { registry: HighlightRegistryLike; ctor: HighlightCtorLike } | null {
  const g = globalThis as { CSS?: { highlights?: HighlightRegistryLike }; Highlight?: HighlightCtorLike };
  if (!g.CSS?.highlights || !g.Highlight) return null;
  return { registry: g.CSS.highlights, ctor: g.Highlight };
}

export function clearPdfReadHighlight() {
  getHighlightApi()?.registry.delete(PDF_READ_HIGHLIGHT);
  document.querySelectorAll(`.${CURSOR_CLASS}`).forEach((el) => el.remove());
}

/**
 * Positions an absolutely-placed highlight rectangle precisely behind the spoken word.
 * Both horizontal and vertical extents come from the word's own Range rects (getClientRects),
 * so the highlight always sits on the exact line of the word being spoken and never straddles
 * two lines on dense PDFs whose textLayer spans wrap. The rectangle is semi-transparent with
 * mix-blend-mode: multiply (see reading-tools.css) so the underlying canvas glyphs stay crisp
 * and readable instead of being painted over by an opaque yellow box.
 */
export function placePdfReadHighlight(range: Range): boolean {
  const parentEl = range.startContainer.parentElement;
  const layer = parentEl?.closest(".textLayer") as HTMLElement | null;
  if (!layer || !range.startContainer.isConnected) return false;
  const rects = [...range.getClientRects()].filter((r) => r.width > 0 && r.height > 0);
  if (!rects.length) return false;
  const layerRect = layer.getBoundingClientRect();
  const left = Math.min(...rects.map((r) => r.left)) - layerRect.left - 0.5;
  const right = Math.max(...rects.map((r) => r.right)) - layerRect.left + 0.5;
  const wordTop = Math.min(...rects.map((r) => r.top));
  const wordBottom = Math.max(...rects.map((r) => r.bottom));
  // Small vertical padding so ascenders/descenders are covered without jumping into adjacent lines.
  const top = wordTop - layerRect.top - 1;
  const height = wordBottom - wordTop + 2;
  let cursor = layer.querySelector<HTMLElement>(`.${CURSOR_CLASS}`);
  if (!cursor) {
    cursor = document.createElement("div");
    cursor.className = CURSOR_CLASS;
    cursor.setAttribute("aria-hidden", "true");
    layer.appendChild(cursor);
  }
  cursor.style.left = `${left}px`;
  cursor.style.top = `${top}px`;
  cursor.style.width = `${Math.max(1, right - left)}px`;
  cursor.style.height = `${Math.max(1, height)}px`;
  // The positioned cursor now owns the highlight; drop any legacy CSS Custom Highlight
  // so two highlight mechanisms can never show stale boxes at once.
  getHighlightApi()?.registry.delete(PDF_READ_HIGHLIGHT);
  return true;
}

/** Windows SAPI voices emit sentence boundaries with charLength 0 that highlight a bare
 *  space (a tiny square between words). Only word boundaries carry a meaningful span. */
export function isWordBoundary(event: { name?: string; charLength?: number; charIndex?: number }): boolean {
  if (event.name === "sentence" && !(event.charLength && event.charLength > 0)) return false;
  return !(event.name === "word" && event.charLength === 0);
}

/** Walks a PDF textLayer and builds a read plan aligned 1:1 with its text nodes. */
export function buildPdfReadPlan(root: HTMLElement): DomReadPlan {
  const nodes: Text[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (node) => {
      const el = node.parentElement;
      if (!el || !el.closest(".textLayer")) return NodeFilter.FILTER_REJECT;
      // pdf.js appends a hidden <span class="endOfContent"> marker with no readable text.
      if (el.closest(".endOfContent")) return NodeFilter.FILTER_REJECT;
      return NodeFilter.FILTER_ACCEPT;
    },
  });
  let cur = walker.nextNode();
  while (cur) {
    nodes.push(cur as Text);
    cur = walker.nextNode();
  }
  const plan = buildReadPlanFromNodes(nodes.map((n) => n.nodeValue ?? ""));
  return { ...plan, nodes };
}

/** Finds the .textLayer element of a 1-based PDF page inside the viewer container. */
export function pageTextLayer(container: HTMLElement | null, pageNumber: number): HTMLElement | null {
  if (!container) return null;
  const page = container.querySelector<HTMLElement>(`.page[data-page-number="${pageNumber}"]`);
  return page?.querySelector<HTMLElement>(".textLayer") ?? null;
}

/** Character offset inside a read plan where a DOM range begins (-1 when unmappable). */
export function selectionShiftInPlan(plan: DomReadPlan, range: Range): number {
  const start = range.startContainer;
  if (start.nodeType === Node.TEXT_NODE) {
    const idx = plan.nodes.indexOf(start as Text);
    if (idx >= 0) {
      const seg = plan.segments[idx];
      return seg.start + Math.max(0, Math.min(range.startOffset, seg.end - seg.start));
    }
  }
  const text = (range.cloneContents().textContent ?? "").trim();
  return text ? plan.readText.indexOf(text.slice(0, 60)) : -1;
}

export type PdfReadState = "idle" | "speaking" | "paused";

export interface PdfSpeechApi {
  readState: PdfReadState;
  readRate: number;
  setReadRate: (rate: number) => void;
  /** Available English system voices, ranked by naturalness. */
  voices: VoiceLike[];
  voiceURI: string;
  setVoiceURI: (uri: string) => void;
  speakWord: (word: string) => boolean;
  readPage: (container: HTMLElement | null, pageNumber: number) => boolean;
  readSelection: (container: HTMLElement | null) => boolean;
  togglePause: () => void;
  stop: () => void;
  cancel: () => void;
}

const VOICE_STORAGE_KEY = "drpdf.tts.voiceURI";

export function usePdfSpeech(onNotice: (msg: string) => void): PdfSpeechApi {
  const t = useT();
  const [readState, setReadState] = useState<PdfReadState>("idle");
  const [readRate, setReadRate] = useState(1);
  const [voices, setVoices] = useState<VoiceLike[]>([]);
  const [voiceURI, setVoiceURIState] = useState<string>(() => {
    try { return localStorage.getItem(VOICE_STORAGE_KEY) || ""; } catch { return ""; }
  });
  const voicesRef = useRef<VoiceLike[]>([]);
  const voiceURIRef = useRef(voiceURI);
  voiceURIRef.current = voiceURI;
  const planRef = useRef<DomReadPlan | null>(null);
  const shiftRef = useRef(0);
  const seqRef = useRef(0);
  const scrollRef = useRef<HTMLElement | null>(null);
  const readRateRef = useRef(readRate);
  readRateRef.current = readRate;
  const mountedRef = useRef(true);

  const getVoices = useCallback((): VoiceLike[] => {
    const synth = window.speechSynthesis;
    if (!synth) return voicesRef.current;
    try {
      const list = synth.getVoices() as VoiceLike[];
      if (list?.length) {
        voicesRef.current = list;
        setVoices(englishVoices(list));
      }
    } catch { /* keep cached voices */ }
    return voicesRef.current;
  }, []);

  const setVoiceURI = useCallback((uri: string) => {
    setVoiceURIState(uri);
    voiceURIRef.current = uri;
    try { localStorage.setItem(VOICE_STORAGE_KEY, uri); } catch { /* ignore */ }
  }, []);

  const resolveVoice = useCallback((): VoiceLike | null => {
    const all = getVoices();
    const chosen = voiceURIRef.current;
    if (chosen) {
      const hit = all.find((v) => v.name === chosen || v.lang === chosen);
      if (hit) return hit;
    }
    return pickEnglishVoice(all);
  }, [getVoices]);

  const cancel = useCallback(() => {
    seqRef.current++;
    try { window.speechSynthesis?.cancel(); } catch { /* ignore */ }
    clearPdfReadHighlight();
    setReadState("idle");
  }, []);

  const speakText = useCallback((text: string, plan: DomReadPlan | null, shift = 0, isWord = false) => {
    const synth = window.speechSynthesis;
    if (!synth || typeof SpeechSynthesisUtterance === "undefined") {
      onNotice(t("Text-to-speech is not available in this browser."));
      return false;
    }
    const clean = text.trim();
    if (!clean) return false;
    cancel();
    const seq = seqRef.current;
    planRef.current = plan;
    const voice = resolveVoice();
    // Split long passages into sentence-sized utterances so the voice applies
    // sentence-level intonation instead of a flat word-by-word drone.
    // Single words / short selections stay as one utterance.
    const chunks = isWord || clean.length <= 200 ? [{ text: clean, start: 0 }] : splitSentences(clean);

    const speakChunk = (index: number) => {
      if (seq !== seqRef.current || !mountedRef.current || index >= chunks.length) {
        if (seq === seqRef.current && !isWord) setReadState("idle");
        return;
      }
      const chunk = chunks[index];
      shiftRef.current = shift + chunk.start;
      const utterance = new SpeechSynthesisUtterance(chunk.text);
      utterance.lang = "en-US";
      utterance.rate = readRateRef.current;
      utterance.pitch = 1;
      if (voice) utterance.voice = voice as unknown as SpeechSynthesisVoice;
      utterance.onboundary = (event) => {
        if (seq !== seqRef.current || !mountedRef.current) return;
        if (!isWordBoundary(event)) return;
        const current = planRef.current;
        if (!current) return;
        const range = createWordHighlightRange(current, event.charIndex + shiftRef.current, event.charLength ?? 0);
        if (!range) return;
        if (!placePdfReadHighlight(range)) {
          const api = getHighlightApi();
          api?.registry.set(PDF_READ_HIGHLIGHT, new api.ctor(range));
        }
        const scroller = scrollRef.current;
        const rect = range.getBoundingClientRect();
        if (scroller && rect.height > 0) {
          const box = scroller.getBoundingClientRect();
          if (rect.top < box.top + 8 || rect.bottom > box.bottom - 8) {
            scroller.scrollTop += rect.top - box.top - box.height / 2;
          }
        }
      };
      const finish = () => {
        if (seq !== seqRef.current || !mountedRef.current) return;
        clearPdfReadHighlight();
        if (isWord) return;
        if (index + 1 < chunks.length) speakChunk(index + 1);
        else setReadState("idle");
      };
      utterance.onend = finish;
      utterance.onerror = finish;
      try {
        synth.speak(utterance);
        if (!isWord) setReadState("speaking");
      } catch {
        finish();
        onNotice(t("Text-to-speech is not available in this browser."));
      }
    };

    speakChunk(0);
    return true;
  }, [cancel, onNotice, resolveVoice, t]);

  const speakWord = useCallback((word: string) => {
    const clean = word.trim();
    if (!clean) return false;
    return speakText(clean, null, 0, true);
  }, [speakText]);

  const readPage = useCallback((container: HTMLElement | null, pageNumber: number) => {
    const layer = pageTextLayer(container, pageNumber);
    if (!layer) { onNotice(t("No readable text on this page.")); return false; }
    const plan = buildPdfReadPlan(layer);
    if (!plan.readText.trim()) { onNotice(t("No readable text on this page.")); return false; }
    scrollRef.current = container;
    return speakText(plan.readText, plan, 0, false);
  }, [onNotice, speakText, t]);

  const readSelection = useCallback((container: HTMLElement | null) => {
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0 || sel.isCollapsed) {
      onNotice(t("Please select text first to read the selection."));
      return false;
    }
    const range = sel.getRangeAt(0);
    const selected = sel.toString().replace(/\s+/g, " ").trim();
    const anchor = range.commonAncestorContainer;
    const el = anchor instanceof Element ? anchor : anchor.parentElement;
    if (!container || !container.contains(el) || !el?.closest(".textLayer") || !selected) {
      onNotice(t("Please select text first to read the selection."));
      return false;
    }
    const page = Number((el.closest(".page") as HTMLElement | null)?.dataset.pageNumber) || 0;
    const layer = pageTextLayer(container, page);
    const plan = layer ? buildPdfReadPlan(layer) : null;
    const rawShift = plan ? selectionShiftInPlan(plan, sel.getRangeAt(0)) : -1;
    scrollRef.current = container;
    return speakText(selected, plan, rawShift >= 0 ? rawShift : 0, false);
  }, [onNotice, speakText, t]);

  const togglePause = useCallback(() => {
    const synth = window.speechSynthesis;
    if (!synth || readState === "idle") return;
    try {
      if (readState === "paused") { synth.resume(); setReadState("speaking"); }
      else { synth.pause(); setReadState("paused"); }
    } catch { /* ignore */ }
  }, [readState]);

  useEffect(() => {
    mountedRef.current = true;
    const synth = window.speechSynthesis;
    if (!synth) return;
    const update = () => { getVoices(); };
    update();
    synth.addEventListener?.("voiceschanged", update);
    return () => {
      mountedRef.current = false;
      synth.removeEventListener?.("voiceschanged", update);
      cancel();
    };
  }, [cancel, getVoices]);

  return {
    readState, readRate, setReadRate, voices, voiceURI, setVoiceURI,
    speakWord, readPage, readSelection, togglePause, stop: cancel, cancel,
  };
}

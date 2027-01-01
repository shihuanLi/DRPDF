// S7 Draft Studio (FR-42 ~ FR-49): rich-text writing, offline spellcheck + click dictionary,
// optional AI check / translation, and Markdown / TXT / Word / PDF exports.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Icon } from "./icons";
import { useT } from "./i18n";
import {
  addDraftImage, createDraft, deleteDraft, deleteDraftImage, listDraftChecks,
  listDraftImages, listDrafts, saveDraftChecks, updateDraft, updateDraftImage,
  type Draft, type DraftCheck, type DraftImage,
} from "./drafts";
import { draftFileName, draftPlainText, draftStats, draftToMarkdown, draftToText, parseCheckResponse } from "./draftText";
import { draftBodyToEditorHtml, sanitizeDraftHtml, type ImageRenderInfo } from "./draftHtml";
import { buildDraftDocx } from "./draftDocx";
import {
  buildReadPlan, createWordHighlightRange, pickEnglishVoice,
  type DomReadPlan, type VoiceLike,
} from "./draftSpeech";
import { aiCheckDraft, aiTranslateDraft, draftAiReady } from "./draftAi";

interface Props {
  active: boolean;
  onBack: () => void;
}

interface WordPopState {
  word: string;
  x: number;
  y: number;
  isMisspelled: boolean;
  suggestions: string[];
  suggestionsLoading: boolean;
  entry: DictionaryEntry | null;
  lookupLoading: boolean;
}

interface HighlightRegistryLike {
  set(name: string, value: unknown): void;
  delete(name: string): boolean;
}

function getHighlightApi(): { registry: HighlightRegistryLike; ctor: new (...ranges: Range[]) => unknown } | null {
  const registry = (CSS as unknown as { highlights?: HighlightRegistryLike }).highlights;
  const ctor = (globalThis as unknown as { Highlight?: new (...ranges: Range[]) => unknown }).Highlight;
  return registry && ctor ? { registry, ctor } : null;
}

function clearSpellHighlights() {
  getHighlightApi()?.registry.delete("draft-spell");
}

function clearReadHighlight() {
  getHighlightApi()?.registry.delete("draft-read");
}

const SPEAKER_SVG = (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
    <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
  </svg>
);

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

const WORD_RE = /[A-Za-z]+(?:['’][A-Za-z]+)?/g;
const SPELL_KEY_STRIP_RE = /['’](?:s|t|re|ve|ll|d)$/i;

function normalizeLookupKey(word: string): string {
  return word.toLowerCase().replace(SPELL_KEY_STRIP_RE, "");
}

function formatTranslation(raw: string, maxLen: number): string {
  const cleaned = raw.replace(/\\n|\r?\n/g, "\n").trim();
  return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen).trimEnd()}…` : cleaned;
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
  const [objectUrls, setObjectUrls] = useState<Record<string, string>>({});
  const [imageUrl, setImageUrl] = useState("");
  const [translation, setTranslation] = useState("");
  const [aiReady, setAiReady] = useState(false);
  const [busy, setBusy] = useState<"check" | "translate" | null>(null);
  const [exportBusy, setExportBusy] = useState<"pdf" | "docx" | null>(null);
  const [status, setStatus] = useState("");
  const [wordPop, setWordPop] = useState<WordPopState | null>(null);
  const [readState, setReadState] = useState<"idle" | "speaking" | "paused">("idle");
  const [readRate, setReadRate] = useState(1);

  const fileInput = useRef<HTMLInputElement>(null);
  const editorRef = useRef<HTMLDivElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const wordRangeRef = useRef<Range | null>(null);
  const savedRangeRef = useRef<Range | null>(null);
  const blobUrlCache = useRef<Map<string, { blob: Blob; url: string }>>(new Map());
  const misspelledRef = useRef<Record<string, string[]>>({});
  const spellSeqRef = useRef(0);
  const popSeqRef = useRef(0);
  const mountedRef = useRef(true);
  const voicesRef = useRef<VoiceLike[]>([]);
  const readPlanRef = useRef<DomReadPlan | null>(null);
  const readShiftRef = useRef(0);
  const readSeqRef = useRef(0);
  const wordSpeakRef = useRef(false);
  const readRateRef = useRef(readRate);
  readRateRef.current = readRate;
  const latestRef = useRef({ body, title, dirty, selectedId, drafts });
  latestRef.current = { body, title, dirty, selectedId, drafts };

  const plainBody = useMemo(() => draftPlainText(body), [body]);
  const stats = useMemo(() => draftStats(plainBody), [plainBody]);

  const imageSrcFor = useCallback((image: DraftImage): string => {
    if (image.sourceType === "url" && image.url) return image.url;
    if (!image.blobRef) return "";
    const cached = blobUrlCache.current.get(image.id);
    if (cached && cached.blob === image.blobRef) return cached.url;
    if (cached) URL.revokeObjectURL(cached.url);
    const url = URL.createObjectURL(image.blobRef);
    blobUrlCache.current.set(image.id, { blob: image.blobRef, url });
    return url;
  }, []);

  const imageInfoMap = useCallback((list: DraftImage[]): Map<string, ImageRenderInfo> => {
    const map = new Map<string, ImageRenderInfo>();
    for (const img of list) map.set(img.id, { src: imageSrcFor(img), caption: img.caption, width: img.width });
    return map;
  }, [imageSrcFor]);

  /** Walks editor text nodes and registers red wavy underlines without touching innerHTML. */
  const applySpellHighlights = useCallback((map: Record<string, string[]>) => {
    const api = getHighlightApi();
    if (!api) return;
    api.registry.delete("draft-spell");
    const root = editorRef.current;
    if (!root || !Object.keys(map).length) return;
    const ranges: Range[] = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode: (node) => (node.parentElement?.closest(".draft-inline-img-chip") ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
    });
    let current = walker.nextNode();
    while (current) {
      const node = current as Text;
      const value = node.nodeValue ?? "";
      const re = new RegExp(WORD_RE.source, "g");
      let m: RegExpExecArray | null;
      while ((m = re.exec(value)) !== null) {
        const token = m[0];
        const key = normalizeLookupKey(token);
        if (!map[key]) continue;
        const range = document.createRange();
        range.setStart(node, m.index);
        range.setEnd(node, m.index + key.length);
        ranges.push(range);
      }
      current = walker.nextNode();
    }
    if (ranges.length) api.registry.set("draft-spell", new api.ctor(...ranges));
  }, []);

  const runSpellCheckNow = useCallback(async () => {
    const root = editorRef.current;
    const bridge = window.folioDesktop?.spellcheck;
    if (!root || !bridge) return;
    const words = new Set<string>();
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode: (node) => (node.parentElement?.closest(".draft-inline-img-chip") ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
    });
    let node = walker.nextNode();
    while (node && words.size < 1500) {
      const value = (node as Text).nodeValue ?? "";
      const re = new RegExp(WORD_RE.source, "g");
      let m: RegExpExecArray | null;
      while ((m = re.exec(value)) !== null && words.size < 1500) words.add(m[0]);
      node = walker.nextNode();
    }
    const seq = ++spellSeqRef.current;
    if (!words.size) {
      misspelledRef.current = {};
      clearSpellHighlights();
      return;
    }
    try {
      const res = await bridge([...words]);
      if (seq !== spellSeqRef.current || !mountedRef.current || !res.ready) return;
      misspelledRef.current = res.misspelled;
      applySpellHighlights(res.misspelled);
    } catch { /* offline bridge unavailable: keep editor silent */ }
  }, [applySpellHighlights]);

  const getSystemVoices = useCallback((): VoiceLike[] => {
    const synth = window.speechSynthesis;
    if (!synth) return voicesRef.current;
    try {
      const list = synth.getVoices() as VoiceLike[];
      if (list?.length) voicesRef.current = list;
    } catch { /* keep cached voices */ }
    return voicesRef.current;
  }, []);

  const cancelSpeech = useCallback(() => {
    readSeqRef.current++;
    wordSpeakRef.current = false;
    try { window.speechSynthesis?.cancel(); } catch { /* ignore */ }
    clearReadHighlight();
    setReadState("idle");
  }, []);

  const closeWordPop = useCallback(() => {
    if (wordSpeakRef.current) {
      wordSpeakRef.current = false;
      try { window.speechSynthesis?.cancel(); } catch { /* ignore */ }
    }
    setWordPop(null);
  }, []);

  const speakText = useCallback((text: string, plan: DomReadPlan | null, offsetShift = 0, isWord = false) => {
    const synth = window.speechSynthesis;
    if (!synth || typeof SpeechSynthesisUtterance === "undefined") {
      setStatus(t("Text-to-speech is not available in this browser."));
      return false;
    }
    const clean = text.trim();
    if (!clean) return false;
    cancelSpeech();
    const seq = readSeqRef.current;
    wordSpeakRef.current = isWord;
    readPlanRef.current = plan;
    readShiftRef.current = offsetShift;
    const utterance = new SpeechSynthesisUtterance(clean);
    utterance.lang = "en-US";
    utterance.rate = readRateRef.current;
    const voice = pickEnglishVoice(getSystemVoices());
    if (voice) utterance.voice = voice as unknown as SpeechSynthesisVoice;
    utterance.onboundary = (event) => {
      if (seq !== readSeqRef.current || !mountedRef.current) return;
      const current = readPlanRef.current;
      const api = getHighlightApi();
      if (!current || !api) return;
      const range = createWordHighlightRange(current, event.charIndex + readShiftRef.current, event.charLength ?? 0);
      if (!range) return;
      api.registry.set("draft-read", new api.ctor(range));
      const editor = editorRef.current;
      const rect = range.getBoundingClientRect();
      if (editor && rect.height > 0) {
        const box = editor.getBoundingClientRect();
        if (rect.top < box.top + 8 || rect.bottom > box.bottom - 8) {
          editor.scrollTop += rect.top - box.top - box.height / 2;
        }
      }
    };
    const finish = () => {
      if (seq !== readSeqRef.current || !mountedRef.current) return;
      clearReadHighlight();
      wordSpeakRef.current = false;
      setReadState("idle");
    };
    utterance.onend = finish;
    utterance.onerror = finish;
    try {
      synth.speak(utterance);
      setReadState("speaking");
      return true;
    } catch {
      finish();
      setStatus(t("Text-to-speech is not available in this browser."));
      return false;
    }
  }, [cancelSpeech, getSystemVoices, t]);

  const readWholeDraft = useCallback(() => {
    const editor = editorRef.current;
    if (!editor) return;
    closeWordPop();
    const plan = buildReadPlan(editor);
    if (!plan.readText.trim()) { setStatus(t("Please select text first; reading the whole draft instead.")); return; }
    speakText(plan.readText, plan, 0, false);
  }, [closeWordPop, speakText, t]);

  const readSelectedText = useCallback(() => {
    closeWordPop();
    const editor = editorRef.current;
    const sel = window.getSelection();
    if (!editor || !sel || sel.rangeCount === 0 || sel.isCollapsed) {
      setStatus(t("Please select text first; reading the whole draft instead."));
      readWholeDraft();
      return;
    }
    const range = sel.getRangeAt(0);
    const selected = sel.toString();
    if (!editor.contains(range.commonAncestorContainer) || !selected.trim()) {
      setStatus(t("Please select text first; reading the whole draft instead."));
      readWholeDraft();
      return;
    }
    const plan = buildReadPlan(editor);
    const shift = plan.readText.indexOf(selected);
    speakText(selected, plan, shift >= 0 ? shift : 0, false);
  }, [readWholeDraft, speakText, t]);

  const togglePause = useCallback(() => {
    const synth = window.speechSynthesis;
    if (!synth || readState === "idle") return;
    try {
      if (readState === "paused") { synth.resume(); setReadState("speaking"); }
      else { synth.pause(); setReadState("paused"); }
    } catch { /* ignore */ }
  }, [readState]);

  // Sync external `body` changes to contentEditable without touching caret on ordinary typing.
  useEffect(() => {
    const el = editorRef.current;
    if (!el) return;
    if (el.innerHTML !== body) el.innerHTML = body || "<p><br></p>";
  }, [body, selectedId]);

  // Local TTS voices load asynchronously on Chromium; listen for voiceschanged.
  useEffect(() => {
    const synth = window.speechSynthesis;
    if (!synth) return;
    const update = () => { getSystemVoices(); };
    update();
    synth.addEventListener?.("voiceschanged", update);
    return () => {
      synth.removeEventListener?.("voiceschanged", update);
      cancelSpeech();
      clearReadHighlight();
    };
  }, [cancelSpeech, getSystemVoices]);

  useEffect(() => {
    if (!active) cancelSpeech();
  }, [active, cancelSpeech]);

  useEffect(() => {
    mountedRef.current = true;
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
    // Warm the main-process ECDICT word set early so first typing sees a warm index.
    void window.folioDesktop?.spellcheck?.([]).catch(() => {});
    return () => {
      mountedRef.current = false;
      spellSeqRef.current++;
      clearSpellHighlights();
      cancelSpeech();
      for (const { url } of blobUrlCache.current.values()) URL.revokeObjectURL(url);
      blobUrlCache.current.clear();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Debounced offline spellcheck on text changes (~600ms).
  useEffect(() => {
    const timer = window.setTimeout(() => { void runSpellCheckNow(); }, 600);
    return () => window.clearTimeout(timer);
  }, [body, selectedId, runSpellCheckNow]);

  // Autosave only after a real edit; selecting a draft must not create a spurious revision.
  useEffect(() => {
    if (!selectedId || !dirty) return;
    const timer = window.setTimeout(async () => {
      const current = drafts.find((d) => d.id === selectedId);
      if (!current) return;
      try {
        const saved = await updateDraft({ ...current, title: title.trim() || t("Untitled draft"), body: sanitizeDraftHtml(body) });
        setDrafts((prev) => prev.map((d) => d.id === saved.id ? saved : d));
        setDirty(false);
      } catch (error) {
        setStatus(error instanceof Error ? error.message : String(error));
      }
    }, 500);
    return () => window.clearTimeout(timer);
  }, [title, body, dirty, selectedId, drafts, t]);

  // Object URLs for the lower management list thumbnails.
  useEffect(() => {
    const urls: Record<string, string> = {};
    for (const image of images) if (image.blobRef) urls[image.id] = imageSrcFor(image);
    setObjectUrls(urls);
  }, [images, imageSrcFor]);

  // Keep inline <img> src attributes refreshed (blob: URLs are session-scoped).
  useEffect(() => {
    const root = editorRef.current;
    if (!root || !images.length) return;
    let changed = false;
    root.querySelectorAll("img[data-draft-image-id]").forEach((node) => {
      const id = node.getAttribute("data-draft-image-id");
      const found = images.find((img) => img.id === id);
      if (!found) return;
      const src = imageSrcFor(found);
      if (src && node.getAttribute("src") !== src) { node.setAttribute("src", src); changed = true; }
    });
    if (changed) {
      const html = root.innerHTML;
      setBody(html);
      latestRef.current.body = html;
    }
  }, [images, imageSrcFor]);

  // Close popover on Esc or outside pointerdown (candidate buttons inside popover never trigger it).
  useEffect(() => {
    if (!wordPop) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (popRef.current && target && !popRef.current.contains(target)) closeWordPop();
    };
    const onKeyDown = (e: KeyboardEvent) => { if (e.key === "Escape") closeWordPop(); };
    document.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [wordPop, closeWordPop]);

  // Keep popover inside the viewport.
  useEffect(() => {
    const pop = popRef.current;
    if (!pop || !wordPop) return;
    const rect = pop.getBoundingClientRect();
    let { x, y } = wordPop;
    if (x + rect.width > window.innerWidth - 10) x = Math.max(10, window.innerWidth - rect.width - 10);
    if (y + rect.height > window.innerHeight - 10) y = Math.max(10, y - rect.height - 56);
    if (x !== wordPop.x || y !== wordPop.y) setWordPop({ ...wordPop, x, y });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wordPop?.word, wordPop?.suggestions.length, wordPop?.lookupLoading]);

  async function select(draft: Draft) {
    // Flush pending edits of the previously open draft before switching.
    const prev = latestRef.current;
    if (prev.selectedId && prev.selectedId !== draft.id && prev.dirty) {
      const existing = prev.drafts.find((d) => d.id === prev.selectedId);
      if (existing) {
        try { await updateDraft({ ...existing, title: prev.title.trim() || t("Untitled draft"), body: sanitizeDraftHtml(prev.body) }); } catch { /* ignore */ }
      }
    }
    setSelectedId(draft.id);
    setTitle(draft.title);
    setDirty(false);
    setTranslation("");
    setStatus("");
    cancelSpeech();
    closeWordPop();
    wordRangeRef.current = null;
    savedRangeRef.current = null;
    clearSpellHighlights();
    misspelledRef.current = {};

    const [nextImages, nextChecks] = await Promise.all([
      listDraftImages(draft.id), listDraftChecks(draft.id),
    ]);
    const html = draftBodyToEditorHtml(draft.body, (id) => imageInfoMap(nextImages).get(id));
    setImages(nextImages);
    setChecks(nextChecks);
    setBody(html);
    latestRef.current = { ...latestRef.current, selectedId: draft.id, title: draft.title, body: html, dirty: false };
    if (editorRef.current) editorRef.current.innerHTML = html || "<p><br></p>";
    window.setTimeout(() => { void runSpellCheckNow(); }, 150);
  }

  function syncEditorToState(mark = true) {
    const el = editorRef.current;
    if (!el) return;
    const html = el.innerHTML;
    setBody(html);
    if (mark) setDirty(true);
    latestRef.current = { ...latestRef.current, body: html, dirty: mark || latestRef.current.dirty };
  }

  function markDirty() { setDirty(true); }

  function rememberSelection() {
    const sel = window.getSelection();
    const el = editorRef.current;
    if (!sel || !el || sel.rangeCount === 0) return;
    const range = sel.getRangeAt(0);
    if (el.contains(range.commonAncestorContainer)) savedRangeRef.current = range.cloneRange();
  }

  function restoreEditorSelection() {
    const el = editorRef.current;
    if (!el) return false;
    el.focus({ preventScroll: true });
    const sel = window.getSelection();
    if (!sel) return false;
    const current = sel.rangeCount ? sel.getRangeAt(0) : null;
    const selectionOutside = !current || !el.contains(current.commonAncestorContainer);
    const saved = savedRangeRef.current;
    if (selectionOutside && saved && saved.startContainer.isConnected) {
      try { sel.removeAllRanges(); sel.addRange(saved); } catch { /* stale range */ }
    }
    return true;
  }

  function execFormat(command: string, value?: string) {
    if (!restoreEditorSelection()) return;
    document.execCommand(command, false, value);
    rememberSelection();
    syncEditorToState();
    applySpellHighlights(misspelledRef.current);
  }

  function toggleWavy() {
    const el = editorRef.current;
    if (!el || !restoreEditorSelection()) return;
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return;
    const range = sel.getRangeAt(0);
    if (!el.contains(range.commonAncestorContainer)) return;

    try {
      // Toggle off when selection is inside (or covers) a .draft-wavy span.
      const anchorEl = (range.startContainer.nodeType === Node.ELEMENT_NODE ? range.startContainer : range.startContainer.parentElement) as Element | null;
      const existing = anchorEl?.closest(".draft-wavy");
      if (existing && el.contains(existing)) {
        const unwrapped: Node[] = [];
        while (existing.firstChild) {
          const child = existing.firstChild;
          existing.parentNode?.insertBefore(child, existing);
          unwrapped.push(child);
        }
        existing.remove();
        // Re-select the unwrapped text if it overlaps the original selection.
        const restore = document.createRange();
        if (unwrapped.length) {
          restore.setStartBefore(unwrapped[0]);
          restore.setEndAfter(unwrapped[unwrapped.length - 1]);
          sel.removeAllRanges();
          sel.addRange(restore);
        }
      } else {
        const span = document.createElement("span");
        span.className = "draft-wavy";
        span.setAttribute("style", "text-decoration: underline wavy #d93025; text-underline-offset: 3px;");
        span.appendChild(range.extractContents());
        range.insertNode(span);
        const newRange = document.createRange();
        newRange.selectNodeContents(span);
        sel.removeAllRanges();
        sel.addRange(newRange);
      }
    } catch {
      // Cross-boundary fallback: wrap the plain text of the selection cleanly.
      const text = range.toString();
      if (text) {
        const span = document.createElement("span");
        span.className = "draft-wavy";
        span.style.cssText = "text-decoration: underline wavy #d93025; text-underline-offset: 3px;";
        span.textContent = text;
        range.deleteContents();
        range.insertNode(span);
        const r = document.createRange();
        r.selectNodeContents(span);
        sel.removeAllRanges();
        sel.addRange(r);
      }
    }
    rememberSelection();
    syncEditorToState();
    applySpellHighlights(misspelledRef.current);
  }

  function applyPresetColor(color: string) {
    execFormat("foreColor", color);
  }

  function handleEditorPaste(e: React.ClipboardEvent<HTMLDivElement>) {
    e.preventDefault();
    const plain = e.clipboardData.getData("text/plain");
    if (!plain) return;
    restoreEditorSelection();
    document.execCommand("insertText", false, plain);
    rememberSelection();
    syncEditorToState();
  }

  async function openWordPopover(clientX: number, clientY: number) {
    const root = editorRef.current;
    if (!root) return;
    const doc = document as Document & { caretRangeFromPoint?(x: number, y: number): Range | null };
    const caret = doc.caretRangeFromPoint?.(clientX, clientY) ?? null;
    if (!caret || caret.startContainer.nodeType !== Node.TEXT_NODE || !root.contains(caret.startContainer)) {
      closeWordPop();
      return;
    }
    const textNode = caret.startContainer as Text;
    const text = textNode.nodeValue ?? "";
    const isWordChar = (ch: string) => /[A-Za-z'’\-]/.test(ch);
    let s = Math.min(caret.startOffset, text.length);
    let e = Math.min(caret.startOffset, text.length);
    while (s > 0 && isWordChar(text[s - 1])) s--;
    while (e < text.length && isWordChar(text[e])) e++;
    while (s < e && !/[A-Za-z]/.test(text[s])) s++;
    while (e > s && !/[A-Za-z]/.test(text[e - 1])) e--;
    const word = text.slice(s, e);
    if (word.length < 2 || !/[A-Za-z]/.test(word)) { closeWordPop(); return; }

    const range = document.createRange();
    range.setStart(textNode, s);
    range.setEnd(textNode, e);
    wordRangeRef.current = range.cloneRange();
    const rect = range.getBoundingClientRect();
    const x = Math.max(12, Math.min(rect.left, window.innerWidth - 352));
    const y = Math.min(rect.bottom + 8, window.innerHeight - 340);

    const seq = ++popSeqRef.current;
    const key = normalizeLookupKey(word);
    const cached = misspelledRef.current[key];
    setWordPop({
      word, x, y,
      isMisspelled: !!cached,
      suggestions: cached ?? [],
      suggestionsLoading: !cached,
      entry: null,
      lookupLoading: true,
    });

    // Local ECDICT dictionary lookup (independent of AI state, zero token usage).
    void window.folioDesktop?.dictionary.lookup(word).then((res) => {
      if (seq !== popSeqRef.current) return;
      setWordPop((prev) => prev ? { ...prev, entry: res.ok ? res.entry : null, lookupLoading: false } : null);
    }).catch(() => {
      if (seq !== popSeqRef.current) return;
      setWordPop((prev) => prev ? { ...prev, entry: null, lookupLoading: false } : null);
    });

    // Live offline spellcheck for the clicked word (handles words typed <600ms ago too).
    void window.folioDesktop?.spellcheck([word]).then((res) => {
      if (seq !== popSeqRef.current || !res.ready) return;
      const suggestions = res.misspelled[key] ?? [];
      const miss = Object.prototype.hasOwnProperty.call(res.misspelled, key);
      setWordPop((prev) => prev ? { ...prev, isMisspelled: miss, suggestions, suggestionsLoading: false } : null);
      // Merge into cache so underline rendering stays consistent.
      misspelledRef.current = { ...misspelledRef.current };
      if (miss) misspelledRef.current[key] = suggestions;
      else delete misspelledRef.current[key];
    }).catch(() => {
      if (seq !== popSeqRef.current) return;
      setWordPop((prev) => prev ? { ...prev, suggestionsLoading: false } : null);
    });
  }

  function applySuggestion(candidate: string) {
    const range = wordRangeRef.current;
    const el = editorRef.current;
    if (!range || !el) return;
    const original = wordPop?.word ?? "";
    const replacement = original && original[0] === original[0].toUpperCase() && /[A-Z]/.test(original[0])
      ? candidate.charAt(0).toUpperCase() + candidate.slice(1)
      : candidate;
    try {
      if (!range.startContainer.isConnected || !el.contains(range.startContainer)) throw new Error("stale range");
      range.deleteContents();
      range.insertNode(document.createTextNode(replacement));
    } catch {
      // Fallback if DOM shifted around the saved range.
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      let node = walker.nextNode();
      while (node) {
        const value = (node as Text).nodeValue ?? "";
        const idx = value.indexOf(original);
        if (idx >= 0) {
          (node as Text).replaceData(idx, original.length, replacement);
          break;
        }
        node = walker.nextNode();
      }
    }
    wordRangeRef.current = null;
    popSeqRef.current++;
    closeWordPop();
    syncEditorToState();
    // Immediately clear stale underline ranges, then re-run spellcheck so the red line disappears now.
    clearSpellHighlights();
    misspelledRef.current = { ...misspelledRef.current };
    delete misspelledRef.current[normalizeLookupKey(original)];
    void runSpellCheckNow();
  }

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

  function insertImageHtml(image: DraftImage) {
    if (!editorRef.current) return;
    restoreEditorSelection();
    const src = imageSrcFor(image);
    const safeSrc = sanitizeDraftHtml(`<img src="${src.replace(/"/g, "&quot;")}">`).match(/src="([^"]*)"/)?.[1] ?? "";
    const safeAlt = (image.caption || "image").replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    const tag = safeSrc
      ? `<img class="draft-inline-image" data-draft-image-id="${image.id}" src="${safeSrc}" alt="${safeAlt}" style="width: ${image.width}%">`
      : `<span class="draft-inline-img-chip" data-draft-image-id="${image.id}">[图片: ${safeAlt}]</span>`;
    document.execCommand("insertHTML", false, `${tag}<p><br></p>`);
    rememberSelection();
    syncEditorToState();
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
      insertImageHtml(image);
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
      insertImageHtml(image);
      setImageUrl("");
      setStatus(t("Linked image added. The URL is stored, not downloaded."));
    } catch (error) { setStatus(error instanceof Error ? error.message : String(error)); }
  }

  async function changeImage(image: DraftImage, patch: Partial<DraftImage>) {
    const next = { ...image, ...patch };
    setImages((prev) => prev.map((item) => item.id === next.id ? next : item));
    const root = editorRef.current;
    if (root) {
      root.querySelectorAll(`img[data-draft-image-id="${CSS.escape(next.id)}"]`).forEach((node) => {
        if (patch.width !== undefined) (node as HTMLElement).style.width = `${next.width}%`;
        if (patch.caption !== undefined) node.setAttribute("alt", next.caption);
      });
      if (patch.width !== undefined || patch.caption !== undefined) syncEditorToState();
    }
    try { await updateDraftImage(next); } catch (error) { setStatus(error instanceof Error ? error.message : String(error)); }
  }

  async function removeImage(image: DraftImage) {
    try {
      await deleteDraftImage(image.id);
      setImages((prev) => prev.filter((item) => item.id !== image.id));
      const root = editorRef.current;
      if (root) {
        const safeId = CSS.escape(image.id);
        root.querySelectorAll(`img[data-draft-image-id="${safeId}"], .draft-inline-img-chip[data-draft-image-id="${safeId}"]`).forEach((node) => node.remove());
        const cleaned = root.innerHTML.replace(new RegExp(`!\\[[^\\]]*\\]\\(draft-image:${image.id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\)`, "g"), "");
        root.innerHTML = cleaned;
      }
      syncEditorToState();
    } catch (error) { setStatus(error instanceof Error ? error.message : String(error)); }
  }

  async function runCheck() {
    if (!selectedId || !plainBody.trim() || busy) return;
    setBusy("check");
    setStatus(t("Checking structure, word choice, grammar, spelling and tense…"));
    try {
      const parsed = parseCheckResponse(await aiCheckDraft(plainBody));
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
    if (!plainBody.trim() || busy) return;
    setBusy("translate");
    setStatus(t("Translating the whole draft…"));
    try {
      setTranslation(await aiTranslateDraft(plainBody));
      setStatus(t("Translation ready."));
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
      const md = draftToMarkdown({ id: selectedId ?? "", title, body, createdAt: 0, updatedAt: 0 }, await resolvedImages(), checks, null);
      downloadText(md, draftFileName(title, "md"), "text/markdown;charset=utf-8");
      setStatus(t("Markdown exported."));
    } catch (error) { setStatus(error instanceof Error ? error.message : String(error)); }
  }

  function exportText() {
    downloadText(draftToText({ id: selectedId ?? "", title, body, createdAt: 0, updatedAt: 0 }, images), draftFileName(title, "txt"), "text/plain;charset=utf-8");
    setStatus(t("Text exported."));
  }

  async function exportWord() {
    const bridge = window.folioDesktop?.draftExport?.docx;
    if (!bridge || exportBusy) return;
    setExportBusy("docx");
    try {
      const exportTitle = title.trim() || t("Untitled draft");
      const bytes = await buildDraftDocx(exportTitle, sanitizeDraftHtml(body));
      const res = await bridge({ title: exportTitle, data: bytes });
      if (res.ok && res.path) setStatus(`${t("Word exported.")} ${t("Exported to ")}${res.path}`);
      else if (res.error) setStatus(`${t("Export failed")}: ${res.error}`);
    } catch (error) { setStatus(error instanceof Error ? error.message : String(error)); }
    finally { setExportBusy(null); }
  }

  async function exportPdf() {
    const bridge = window.folioDesktop?.draftExport?.pdf;
    if (!bridge || exportBusy) return;
    setExportBusy("pdf");
    try {
      const exportTitle = title.trim() || t("Untitled draft");
      // Local blob: images must become data: URLs so the hidden print window can render them.
      const resolved = await resolvedImages();
      const dataById = new Map(resolved.map((r) => [r.image.id, r.resolvedUrl]));
      const cleanHtml = sanitizeDraftHtml(body).replace(/<img\b[^>]*>/gi, (tag) => {
        const id = /data-draft-image-id="([^"]+)"/.exec(tag)?.[1];
        const dataUrl = id ? dataById.get(id) : undefined;
        if (!dataUrl || !dataUrl.startsWith("data:")) return tag;
        return /src="[^"]*"/i.test(tag) ? tag.replace(/src="[^"]*"/i, `src="${dataUrl}"`) : tag.replace(">", ` src="${dataUrl}">`);
      });
      const res = await bridge({ title: exportTitle, html: cleanHtml });
      if (res.ok && res.path) setStatus(`${t("PDF exported.")} ${t("Exported to ")}${res.path}`);
      else if (res.error) setStatus(`${t("Export failed")}: ${res.error}`);
    } catch (error) { setStatus(error instanceof Error ? error.message : String(error)); }
    finally { setExportBusy(null); }
  }

  const popButtonProps = { onMouseDown: (e: React.MouseEvent) => e.preventDefault() };
  const presetColors: { color: string; label: string }[] = [
    { color: "#1c1b19", label: t("Preset black") },
    { color: "#d93025", label: t("Preset red") },
    { color: "#1a73e8", label: t("Preset blue") },
    { color: "#188038", label: t("Preset green") },
  ];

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

        <div className="draft-toolbar" role="toolbar" aria-label={t("Formatting toolbar")} data-testid="draft-toolbar">
          <div className="draft-toolbar-group" role="group" aria-label={t("Body text")}>
            <button type="button" className="draft-tool-btn" {...popButtonProps} onClick={() => execFormat("formatBlock", "p")}
              title={t("Body text")} aria-label={t("Body text")} data-testid="draft-format-p">P</button>
            <button type="button" className="draft-tool-btn" {...popButtonProps} onClick={() => execFormat("formatBlock", "h1")}
              title={t("Heading 1")} aria-label={t("Heading 1")} data-testid="draft-heading-1">H1</button>
            <button type="button" className="draft-tool-btn" {...popButtonProps} onClick={() => execFormat("formatBlock", "h2")}
              title={t("Heading 2")} aria-label={t("Heading 2")} data-testid="draft-heading-2">H2</button>
            <button type="button" className="draft-tool-btn" {...popButtonProps} onClick={() => execFormat("formatBlock", "h3")}
              title={t("Heading 3")} aria-label={t("Heading 3")} data-testid="draft-heading-3">H3</button>
          </div>
          <span className="draft-toolbar-sep" />
          <div className="draft-toolbar-group" role="group" aria-label={t("Indent")}>
            <button type="button" className="draft-tool-btn" {...popButtonProps} onClick={() => execFormat("outdent")}
              title={t("Outdent")} aria-label={t("Outdent")} data-testid="draft-outdent">⇤</button>
            <button type="button" className="draft-tool-btn" {...popButtonProps} onClick={() => execFormat("indent")}
              title={t("Indent")} aria-label={t("Indent")} data-testid="draft-indent">⇥</button>
          </div>
          <span className="draft-toolbar-sep" />
          <div className="draft-toolbar-group" role="group" aria-label={t("Font color")}>
            {presetColors.map(({ color, label }) => (
              <button type="button" key={color} className="draft-color-swatch" style={{ background: color }} {...popButtonProps}
                onClick={() => applyPresetColor(color)} title={label} aria-label={`${label} ${color}`}
                data-testid={`draft-color-${color}`} />
            ))}
            <input type="color" className="draft-color-input" defaultValue="#1a73e8" title={t("Font color")} aria-label={t("Font color")}
              data-testid="draft-color-input"
              onChange={(e) => applyPresetColor(e.target.value)} />
          </div>
          <span className="draft-toolbar-sep" />
          <div className="draft-toolbar-group" role="group">
            <button type="button" className="draft-tool-btn underline" {...popButtonProps} onClick={() => execFormat("underline")}
              title={t("Underline")} aria-label={t("Underline")} data-testid="draft-underline">U</button>
            <button type="button" className="draft-tool-btn wavy" {...popButtonProps} onClick={toggleWavy}
              title={t("Wavy underline")} aria-label={t("Wavy underline")} data-testid="draft-wavy">W</button>
          </div>
        </div>

        <div ref={editorRef} className="draft-body draft-rich" contentEditable suppressContentEditableWarning
          role="textbox" aria-multiline="true" tabIndex={0}
          aria-label={t("Draft body")} data-testid="draft-body"
          data-placeholder={t("Write an English essay, composition or story here…")}
          onInput={() => syncEditorToState()}
          onPaste={handleEditorPaste}
          onMouseUp={() => { rememberSelection(); }}
          onKeyUp={() => { rememberSelection(); }}
          onKeyDown={(e) => {
            if (e.key === "Escape" && wordPop) { closeWordPop(); e.stopPropagation(); }
          }}
          onClick={(e) => {
            const sel = window.getSelection();
            if (sel && sel.isCollapsed) void openWordPopover(e.clientX, e.clientY);
            else closeWordPop();
          }}
        />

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
          <button className="pop-btn" onClick={() => void runCheck()} disabled={!!busy || !plainBody.trim()} data-testid="draft-check">
            <Icon name="sparkle" size={14} /> {busy === "check" ? t("Checking…") : t("Check writing")}
          </button>
          <button className="pop-btn" onClick={() => void runTranslate()} disabled={!!busy || !plainBody.trim()} data-testid="draft-translate">
            <Icon name="book" size={14} /> {busy === "translate" ? t("Translating…") : t("Translate to Chinese")}
          </button>
          <div className="draft-export">
            <button className="pop-btn" onClick={() => void exportMarkdown()} data-testid="draft-export-md"><Icon name="download" size={14} /> MD</button>
            <button className="pop-btn" onClick={exportText} data-testid="draft-export-txt"><Icon name="download" size={14} /> TXT</button>
            <button className="pop-btn" onClick={() => void exportPdf()} disabled={!!exportBusy} data-testid="draft-export-pdf">PDF</button>
            <button className="pop-btn" onClick={() => void exportWord()} disabled={!!exportBusy} data-testid="draft-export-docx">Word</button>
          </div>
          <button className="pop-btn danger" onClick={() => void deleteCurrent()}><Icon name="trash" size={14} /> {t("Delete draft")}</button>
        </div>

        <div className="draft-read-group" role="group" aria-label={t("Read aloud")} data-testid="draft-read-group">
          <div className="draft-read-group-title">
            <span>{t("Read aloud")}</span>
            <small>{t("Local system voice · offline, no AI or network.")}</small>
          </div>
          <div className="draft-read-buttons">
            <button type="button" className="pop-btn" onClick={readWholeDraft} data-testid="draft-read-all">
              {SPEAKER_SVG} {t("Read full draft")}
            </button>
            <button type="button" className="pop-btn" onMouseDown={(e) => e.preventDefault()}
              onClick={readSelectedText} data-testid="draft-read-selection">
              {t("Read selection")}
            </button>
            <button type="button" className="pop-btn" onClick={togglePause} disabled={readState === "idle"}
              data-testid="draft-read-pause" title={readState === "paused" ? t("Resume reading") : t("Pause reading")}>
              {readState === "paused" ? t("Resume reading") : t("Pause reading")}
            </button>
            <button type="button" className="pop-btn" onClick={() => { cancelSpeech(); setStatus(t("Reading stopped.")); }}
              disabled={readState === "idle"} data-testid="draft-read-stop">{t("Stop reading")}</button>
          </div>
          <label className="draft-read-rate-row">
            <span>{t("Reading speed")}</span>
            <select value={readRate} aria-label={t("Reading speed")} data-testid="draft-read-rate"
              onChange={(e) => setReadRate(Number(e.target.value))}>
              <option value={0.75}>0.75×</option>
              <option value={1}>1×</option>
              <option value={1.25}>1.25×</option>
              <option value={1.5}>1.5×</option>
            </select>
          </label>
          <p className="draft-read-hint">{t("Word-by-word highlight follows along while reading.")}</p>
        </div>

        <p className="draft-offline-hint">{t("Offline spellcheck and click-to-translate work locally without network or AI. AI check is for real-word misuse and grammar context, and uses tokens online.")}</p>
        {status && <div className="draft-status" role="status" data-testid="draft-status">{status}</div>}
        {!aiReady && <div className="draft-hint">{t("Connect an AI provider in Settings → Ask AI to enable AI check and translation.")}</div>}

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
      </aside>

      {wordPop && (
        <div ref={popRef} className="draft-word-pop" role="dialog" aria-label={t("Spelling and dictionary")}
          data-testid="draft-word-pop" style={{ left: `${wordPop.x}px`, top: `${wordPop.y}px` }}>
          <div className="draft-word-pop-head">
            <strong>{wordPop.word}</strong>
            <button type="button" className="draft-word-pop-speak" data-testid="draft-word-speak"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => speakText(wordPop.word, null, 0, true)}
              title={t("Pronounce")} aria-label={t("Pronounce")}>
              {SPEAKER_SVG} {t("Pronounce")}
            </button>
            <button type="button" className="draft-word-pop-close" data-testid="draft-word-pop-close"
              onMouseDown={(e) => e.preventDefault()} onClick={closeWordPop} aria-label={t("Close")}>×</button>
          </div>
          {(wordPop.isMisspelled || wordPop.suggestions.length > 0 || wordPop.suggestionsLoading) && (
            <div className="draft-word-pop-spell" data-testid="draft-spell-section">
              <div className="draft-word-pop-label">{t("Spelling suggestions")}</div>
              {wordPop.suggestionsLoading && !wordPop.suggestions.length
                ? <div className="draft-word-pop-muted">{t("Checking spelling…")}</div>
                : wordPop.suggestions.length > 0
                  ? <div className="draft-word-pop-cands">
                      {wordPop.suggestions.map((s) => (
                        <button type="button" key={s} className="draft-spell-suggestion" data-testid="draft-spell-suggestion"
                          onMouseDown={(e) => e.preventDefault()} onClick={() => applySuggestion(s)}>{s}</button>
                      ))}
                    </div>
                  : <div className="draft-word-pop-muted">{t("No suggestions")}</div>}
            </div>
          )}
          <div className="draft-word-pop-dict">
            <div className="draft-word-pop-label">{t("Local dictionary · offline")}</div>
            {wordPop.lookupLoading
              ? <div className="draft-word-pop-muted" data-testid="draft-word-lookup-loading">{t("Looking up…")}</div>
              : wordPop.entry ? (
                <div className="draft-word-pop-entry" data-testid="draft-word-definition">
                  {wordPop.entry.phonetic && <div className="draft-word-pop-phonetic">[{wordPop.entry.phonetic}]</div>}
                  {wordPop.entry.translation
                    ? <div className="draft-word-pop-trans">{formatTranslation(wordPop.entry.translation, 300)}</div>
                    : wordPop.entry.definition
                      ? <div className="draft-word-pop-def">{wordPop.entry.definition.slice(0, 240)}</div>
                      : <div className="draft-word-pop-muted">{t("No definition found")}</div>}
                </div>
              ) : <div className="draft-word-pop-muted" data-testid="draft-word-not-found">{t("No definition found")}</div>}
          </div>
        </div>
      )}
    </div>
  );
}

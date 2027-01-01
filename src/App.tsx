import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
  EventBus,
  LinkTarget,
  PDFFindController,
  PDFLinkService,
  PDFViewer,
  ScrollMode,
  SpreadMode,
} from "./viewer";
import { AnnotationEditorParamsType, AnnotationEditorType } from "pdfjs-dist";
import { loadPdf, copyPdfPages, thumbnailDataUrl, type PDFDocumentProxy } from "./pdf";
import { contentKey, getRecent, MAX_RECENT_FILE_BYTES, onStoredDataCleared, removeRecent, saveRecent, updateLastPage } from "./recent";
import { readPdfBlob, readPdfResponse } from "./pdfInput";
import { draftChanged, type DraftPage, type PageDraft } from "./organize";
import { FIT_SCALES, readView, writeView, type ReadingView } from "./session";
import { readSetting, writeSetting } from "./preferences";
import { DocumentTabBar } from "./DocumentTabBar";
import { trackTitlebar } from "./titlebar";
import type { DocumentTabs, OpenSource } from "./documentTabs";
import { SearchResults } from "./SearchResults";
import { Icon, type IconName } from "./icons";
import { Welcome } from "./Welcome";
import DraftStudio from "./DraftStudio";
import { Sidebar, type SidebarTab } from "./Sidebar";
import { MarkupController, type Mark, type MarkupState } from "./markup";
import { HighlightMenu, NoteBox, SelectionPopover, useTextSelection, type SelectionInfo } from "./Selection";
import { WordCard, SentenceCard } from "./WordCard";
import { useWordLookup } from "./useWordLookup";
import { usePdfSpeech } from "./pdfSpeech";
import { translateSentence, type SentenceTranslation, type WordCardData } from "./dictionary";
import { aiTranslate, aiTranslationReady, aiAnalyzeSentence } from "./aiTranslate";
import { NotesPanel } from "./NotesPanel";
import { VocabularyPanel, SentencesPanel } from "./CollectionPanel";
import { ReviewPanel } from "./ReviewPanel";
import { filterDueWords } from "./review";
import {
  addWord, addSentence, listWords, listSentences, removeWord, removeSentence,
  putWords, putSentences, clearCollection,
  type VocabEntry, type SentenceEntry,
} from "./collection";
import {
  vocabularyCsv, parseVocabularyCsv, ankiTsv, sentencesCsv,
  backupJson, parseBackupJson,
} from "./exportData";
import { notesJson, notesMarkdown } from "./noteExport";
import { copyText } from "./clipboard";
import { imageRegions, trackPageImages } from "./nightImages";
import { recognizeScannedPages } from "./pageOcr";
import { scanLanguagesFrom } from "./scanLanguage";
import { ImageMenu, ImageViewer, type ImageTarget } from "./ImageViewer";
import { MoreMenu, type MoreItem } from "./MoreMenu";
import { IS_MAC, keys } from "./platform";
import { AiPanel, forgetClearedChats, type AiContext } from "./AiPanel";
import { ZoomMenu } from "./ZoomMenu";
import { SearchBar, type FindResult } from "./SearchBar";
import { AboutDialog, InfoDialog, OpenUrlDialog, PasswordDialog, ShortcutsDialog, parseWebUrl } from "./Dialogs";
import { SignatureDialog } from "./SignatureDialog";
import { SignatureFields } from "./SignatureFields";
import { SignatureSuggestion } from "./SignatureSuggestion";
import { newImageDraft, type ImageDraft } from "./ImagePlacement";
import { ContentEditor, type ContentEditorHandle, type NextSelection } from "./ContentEditor";
import { VersionHistoryPanel } from "./VersionHistoryPanel";
import { saveVersion, type PdfChange } from "./versionHistory";
import { SettingsDialog } from "./SettingsDialog";
import { ChangelogDialog, CustomChangelogDialog } from "./ChangelogDialog";
import { PrintDialog } from "./PrintDialog";
import type { Release } from "./releaseNotes";
import { detectSignatureTargets, enableSignatureEditing, placeSignature, rememberSignature, uncoveredTargets, type SignatureImage, type SignatureTarget } from "./signatures";
import { keepDrawingPointer } from "./drawing";
import { useOcrSearchRefresh } from "./hooks/ocr";
import { OcrSession, copyWithText, savedMessage } from "./lib/ocr";
import { restoreForOpen } from "./lib/ocr/session/restore";
import { finishTextOnClickAway } from "./textEditing";
import { drawShapes, type Shape } from "./shapes";
import { enableWheelPaging } from "./wheelPaging";
import { LinkHistory, type HistoryState } from "./linkHistory";
import { getLocale, useT } from "./i18n";
import { eventMatchesCombo, loadShortcuts, SHORTCUTS_CHANGED_EVENT, toAccelerator, CONFIGURABLE_SHORTCUTS, type ShortcutActionId, type ShortcutMap } from "./shortcuts";

type Tool = "select" | "highlight" | "underline" | "ink" | "freetext" | "eraser";

const TOOL_MODES: Record<Tool, number> = {
  select: AnnotationEditorType.NONE,
  highlight: AnnotationEditorType.HIGHLIGHT,
  // pdf.js has no UNDERLINE editor; underline reuses HIGHLIGHT mode with a separate color and type flag.
  underline: AnnotationEditorType.HIGHLIGHT,
  ink: AnnotationEditorType.INK,
  freetext: AnnotationEditorType.FREETEXT,
  eraser: AnnotationEditorType.NONE,
};

const TOOLS: { id: Tool; icon: IconName; label: string; key: string }[] = [
  { id: "select", icon: "cursor", label: "Select", key: "V" },
  { id: "highlight", icon: "highlight", label: "Highlight", key: "H" },
  { id: "underline", icon: "underline", label: "Underline", key: "U" },
  { id: "ink", icon: "pen", label: "Draw", key: "D" },
  { id: "freetext", icon: "text", label: "Text", key: "T" },
  { id: "eraser", icon: "eraser", label: "Eraser", key: "E" },
];

const HIGHLIGHTS = [
  { name: "Yellow", hex: "#FFD84D" },
  { name: "Green", hex: "#5EDC9A" },
  { name: "Blue", hex: "#6CB8FF" },
  { name: "Pink", hex: "#FF8FC7" },
  { name: "Red", hex: "#FF5A4E" },
];

// M8: underline has its own palette, independent from highlight colors.
const UNDERLINES = [
  { name: "Blue", hex: "#2F6FED" },
  { name: "Black", hex: "#1C1B19" },
  { name: "Red", hex: "#E5533D" },
  { name: "Green", hex: "#1F9D55" },
];

const INKS = [
  { name: "Black", hex: "#1C1B19" },
  { name: "Red", hex: "#E5533D" },
  { name: "Blue", hex: "#2F6FED" },
  { name: "Green", hex: "#1F9D55" },
  { name: "Purple", hex: "#8B5CF6" },
];

const PALETTE: Partial<Record<Tool, typeof INKS>> = { highlight: HIGHLIGHTS, underline: UNDERLINES, ink: INKS, freetext: INKS };

const COLOR_PARAM: Partial<Record<Tool, number>> = {
  highlight: AnnotationEditorParamsType.HIGHLIGHT_COLOR,
  underline: AnnotationEditorParamsType.HIGHLIGHT_COLOR,
  ink: AnnotationEditorParamsType.INK_COLOR,
  freetext: AnnotationEditorParamsType.FREETEXT_COLOR,
};

interface OpenDoc {
  /** Full content identity for Recent, reading position, annotations and chat. */
  id: string;
  name: string;
  /** The file's size; its bytes live in pdf.js's worker (pdf.getData()) rather than in a second copy here. */
  size: number;
  pdf: PDFDocumentProxy;
  markupReady: Promise<void>;
  /** Used only in memory when reopening an annotated snapshot for organizing pages. */
  password?: string;
  /** Original library entry while content edits are held in memory. */
  sourceId?: string;
  historyAllowed: boolean;
  edits?: { original?: Blob; changes: PdfChange[] };
}

/** The open document's pages that reach a copy of `pages`, zero-based like pdf.js's pageIndex. */
const keptIndexes = (pages: DraftPage[]) => new Set(pages.filter(p => !p.source).map(p => p.page - 1));

function changesForCopy(doc: OpenDoc, annotated: boolean, pages?: DraftPage[]) {
  const changes = [...(doc.edits?.changes ?? [])];
  if (annotated && !changes.some(change => change.kind === "annotations")) changes.push({ kind: "annotations" });
  if (pages) {
    const order = pages.filter(p => !p.source).map(p => p.page);
    const inserted = pages.filter(p => p.source).length;
    const rotated = pages.filter(p => !p.source && p.rotation).map(p => p.page);
    const kept = new Set(order);
    const deleted = Array.from({ length: doc.pdf.numPages }, (_, i) => i + 1).filter(n => !kept.has(n));
    changes.push({ kind: "pages", order, ...(inserted && { inserted }), ...(rotated.length && { rotated }), ...deleted.length && { deleted } });
  }
  return changes;
}

interface Pending {
  name: string;
  data: Uint8Array;
  error?: string;
}

// Blob copies the bytes itself, so no copy is made here. (The cast: BlobPart rules out views over a
// SharedArrayBuffer, which pdf.js never hands out, but its types don't say so.)
const pdfBlob = (bytes: Uint8Array) => new Blob([bytes as Uint8Array<ArrayBuffer>], { type: "application/pdf" });

function saveBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export default function App({ tabs, tabKey, upgradeNotes }: { tabs: DocumentTabs; tabKey: number; upgradeNotes: Release[] }) {
  // Mirror the saved UI language to the main process on every mount (covers
  // both the reader-frame and the main-window entry paths).
  useEffect(() => { window.folioDesktop?.setLocale?.(getLocale()); }, []);
  const headerRef = useRef<HTMLElement>(null);
  const active = useSyncExternalStore(tabs.subscribe, () => tabs.active === tabKey);
  const multipleTabs = useSyncExternalStore(tabs.subscribe, () => tabs.all.length > 1);
  const containerRef = useRef<HTMLDivElement>(null);
  const innerRef = useRef<HTMLDivElement>(null);
  const viewerRef = useRef<PDFViewer | null>(null);
  const busRef = useRef<EventBus | null>(null);
  const linkRef = useRef<PDFLinkService | null>(null);
  const navigationRef = useRef<LinkHistory | null>(null);
  const [navigation, setNavigation] = useState<HistoryState>({ back: false, forward: false });
  const [backHint, setBackHint] = useState<string | null>(null);
  const backHintButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!backHint) return;
    const timer = window.setTimeout(() => {
      if (document.activeElement !== backHintButton.current) setBackHint(null);
    }, 5500);
    return () => window.clearTimeout(timer);
  }, [backHint]);
  const findRef = useRef<PDFFindController | null>(null);
  const restoreRef = useRef<ReadingView | null>(null);
  const restoringRef = useRef(false);
  const preferencesRef = useRef({ sidebar: true, spread: false });
  const opening = useRef<AbortController | null>(null);
  const lastPageRef = useRef<number>(1);
  const docRef = useRef<OpenDoc | null>(null);
  const markupRef = useRef<MarkupController | null>(null);
  const [chatGeneration, setChatGeneration] = useState(0);
  const [notesGeneration, setNotesGeneration] = useState(0);
  useEffect(() => onStoredDataCleared((category, generation) => {
    if (category === "ai") {
      forgetClearedChats(generation);
      setChatGeneration(current => Math.max(current, generation));
    } else if (category === "notes") {
      markupRef.current?.clearSaved(generation);
      if (persistRef.current) {
        setNotesGeneration(current => Math.max(current, generation));
        setNoteBox(null);
      }
    }
  }), []);
  const persistRef = useRef(false);
  const ocrRef = useRef<OcrSession | null>(null);
  const pageOcrRef = useRef<{ retry(): void } | null>(null);
  const dirtyRef = useRef(false);
  const exporting = useRef<PDFDocumentProxy | null>(null);
  const savingCopy = useRef(false);

  const [doc, setDoc] = useState<OpenDoc | null>(null);
  // S7: independent Draft Studio view. Opening a PDF always returns to the reader.
  const [view, setView] = useState<"reader" | "drafts">("reader");
  useEffect(() => { if (doc) setView("reader"); }, [doc?.id]);
  const [loading, setLoading] = useState(false);
  const [page, setPage] = useState(1);
  const [textStatus, setTextStatus] = useState<string | null>(null);
  const [scanLanguages, setScanLanguages] = useState(() => scanLanguagesFrom(readSetting("folio:scan-language")));
  const [pageInput, setPageInput] = useState("1");
  const [numPages, setNumPages] = useState(0);
  const [scale, setScale] = useState(1);
  const [wheelPaging, setWheelPaging] = useState(() => readSetting("folio:wheel-paging") === "1");
  const wheelPagingRef = useRef(wheelPaging);
  wheelPagingRef.current = wheelPaging;
  const [rotation, setRotation] = useState(0);
  const [sidebar, setSidebar] = useState(() => readSetting("folio:sidebar") !== "0" && window.innerWidth > 760);
  const [searchOpen, setSearchOpen] = useState(false);
  const [find, setFind] = useState<FindResult>({ current: 0, total: 0, state: null });
  const [theme, setTheme] = useState(document.documentElement.dataset.theme || "light");
  const [spread, setSpread] = useState(() => readSetting("folio:spread") === "1");
  const spreadRef = useRef(spread);
  spreadRef.current = spread;
  const [night, setNight] = useState(() => readSetting("folio:night") === "1");
  const tr = useT();
  const [tool, setTool] = useState<Tool>("select");
  const erasingRef = useRef(false);
  const [drawTool, setDrawTool] = useState<"Pen" | Shape>("Pen");
  const [colors, setColors] = useState<Partial<Record<Tool, string>>>({
    highlight: HIGHLIGHTS[0].hex,
    underline: UNDERLINES[0].hex,
    ink: INKS[0].hex,
    freetext: INKS[0].hex,
  });
  const colorsRef = useRef(colors);
  colorsRef.current = colors;
  const pageRef = useRef(1);
  const [dirty, setDirty] = useState(false);
  const editRevision = useRef(0);
  const markDirty = useCallback(() => { editRevision.current++; setDirty(true); }, []);
  const [contentEditing, setContentEditing] = useState(false);
  const contentEditingRef = useRef(false);
  contentEditingRef.current = contentEditing;
  const contentRef = useRef<ContentEditorHandle>(null);
  const imageFile = useRef<HTMLInputElement>(null);
  const csvFile = useRef<HTMLInputElement>(null);
  const backupFile = useRef<HTMLInputElement>(null);
  const imageLoad = useRef(0);
  const [imageDraft, setImageDraft] = useState<ImageDraft | null>(null);
  const nextSelection = useRef<NextSelection | null>(null);
  const [editorDirty, setEditorDirty] = useState(false);
  const [pageDraft, setPageDraft] = useState<PageDraft | null>(null);
  const insertedPdfs = useRef(new Set<PDFDocumentProxy>());
  useEffect(() => {
    const owned = insertedPdfs.current;
    if (!owned.size) return;
    const retained = new Set<PDFDocumentProxy>();
    if (pageDraft) {
      for (const pages of [pageDraft.pages, ...pageDraft.undo, ...pageDraft.redo]) {
        for (const page of pages) if (page.source) retained.add(page.source.pdf);
      }
    }
    for (const pdf of owned) {
      if (retained.has(pdf)) continue;
      owned.delete(pdf);
      void pdf.loadingTask.destroy().catch(() => {});
    }
  }, [pageDraft]);
  useEffect(() => {
    const owned = insertedPdfs.current;
    return () => {
      for (const pdf of owned) void pdf.loadingTask.destroy().catch(() => {});
      owned.clear();
    };
  }, []);
  const organized = pageDraft && doc && draftChanged(pageDraft, doc.pdf.numPages) ? pageDraft.pages : undefined;
  const keptOrganized = useMemo(() => organized && keptIndexes(organized), [organized]);
  const unsaved = !!doc?.sourceId || dirty || editorDirty || (!!organized && !pageDraft?.copy);
  const [focus, setFocus] = useState(false);
  // M24: user-rebindable shortcuts, kept in a ref so the always-fresh keydown handler sees edits live.
  const shortcutsRef = useRef<ShortcutMap>(loadShortcuts());
  useEffect(() => {
    const sync = () => { shortcutsRef.current = loadShortcuts(); };
    window.addEventListener(SHORTCUTS_CHANGED_EVENT, sync);
    return () => window.removeEventListener(SHORTCUTS_CHANGED_EVENT, sync);
  }, []);
  const [dragging, setDragging] = useState(false);
  const [printCopy, setPrintCopy] = useState<{ pdf: PDFDocumentProxy; bytes: Uint8Array; page: number; name: string } | null>(null);
  const preparingPrint = useRef(false);
  useEffect(() => () => { if (printCopy) void printCopy.pdf.loadingTask.destroy(); }, [printCopy]);
  const [dialog, setDialog] = useState<"info" | "shortcuts" | "about" | "url" | "settings" | "ai-settings" | "changelog" | "custom-changelog" | "upgrade" | null>(
    upgradeNotes.length ? "upgrade" : null);
  // A pasted or dropped link waits in Open from URL, so the user sees where it goes before Folio contacts it.
  const [linkDraft, setLinkDraft] = useState("");
  const openUrlDialog = (link = "") => { setLinkDraft(link); setDialog("url"); };
  // M17: the screenshot overlay's "connect AI" entry opens Ask AI settings in the main window.
  useEffect(() => window.folioDesktop?.onOpenAiSettings?.(() => setDialog("ai-settings")), []);
  // M24: apply any persisted custom global screenshot shortcut on startup.
  useEffect(() => {
    const saved = shortcutsRef.current.screenshot;
    if (saved !== CONFIGURABLE_SHORTCUTS[0].defaultCombo) {
      void window.folioDesktop?.setScreenshotShortcut?.(toAccelerator(saved));
    }
  }, []);
  const [pending, setPending] = useState<Pending | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [updateVersion, setUpdateVersion] = useState<string | null>(null);
  const [signing, setSigning] = useState<{ page: number; field?: SignatureTarget } | null>(null);
  const [readOpen, setReadOpen] = useState(false);
  const placingSignature = useRef(false);
  const [pendingStamp, setPendingStamp] = useState<{ pdf: PDFDocumentProxy; index: number; previous: number[][] } | null>(null);
  // PDF.js exposes the editor before its image is ready for undo. Keep the field in place until insertion completes.
  const stampRects = (index: number) => pendingStamp && pendingStamp.pdf === doc?.pdf && pendingStamp.index === index
    ? pendingStamp.previous : markupRef.current?.stampRects(index) ?? [];
  const [detection, setDetection] = useState<{ pdf: PDFDocumentProxy; page: number; targets: SignatureTarget[] } | null>(null);
  const signatureTargets = detection?.targets.length && detection.pdf === doc?.pdf && detection.page === page
    ? uncoveredTargets(detection.targets, stampRects(page - 1)) : [];
  const [dismissedSignaturePages, setDismissedSignaturePages] = useState<number[]>([]);
  const [markup, setMarkup] = useState<MarkupState>({ marks: [], note: "", bookmarkedPages: null });
  const [sidebarTab, setSidebarTab] = useState<SidebarTab>("pages");
  const [noteBox, setNoteBox] = useState<{ markId: string; anchor: { x: number; top: number; bottom: number }; quote: string; initial: string } | null>(null);
  const [stageWidth, setStageWidth] = useState(800);
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  const [pinned, setPinned] = useState<SelectionInfo | null>(null);
  const [highlightMenu, setHighlightMenu] = useState<{ id: string; rect: { left: number; top: number; right: number; bottom: number } } | null>(null);
  const [imageMenu, setImageMenu] = useState<{ target: ImageTarget; x: number; y: number } | null>(null);
  const [imageView, setImageView] = useState<ImageTarget | null>(null);
  const [aiOpen, setAiOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [aiContext, setAiContext] = useState<AiContext | null>(null);
  const [sentenceCard, setSentenceCard] = useState<{
    source: string; result: SentenceTranslation | null; loading: boolean;
    anchor: { x: number; top: number; bottom: number };
    /** FR-15: restore this range to underline the sentence before saving. */
    range?: Range;
    page?: number;
    /** M7: whole-sentence translation through the AI provider connected in Ask AI. */
    aiTranslation?: string;
    aiLoading?: boolean;
    aiError?: string;
    aiReady?: boolean;
    /** M8: on-demand sentence-structure analysis. */
    structure?: string;
    structureLoading?: boolean;
    structureError?: string;
  } | null>(null);
  // M7/M8-fix: single-click lookup docks in the left panel out of the box; an explicit
  // "float" preference still switches back to the floating card over the page.
  const [cardDock, setCardDock] = useState<"float" | "side">(() => readSetting("folio:card-dock") === "float" ? "float" : "side");
  // M11: the side column is open by default, but × / Ctrl+X must collapse the whole column.
  // It stays mounted while open so switching sources never reflows the PDF.
  const [translationOpen, setTranslationOpen] = useState(true);
  const [bgTheme, setBgTheme] = useState(() => readSetting("folio:bg-theme") || "default");
  // M2: vocabulary + sentence collections (loaded from IndexedDB once per app session).
  const [vocab, setVocab] = useState<VocabEntry[]>([]);
  const [sentences, setSentences] = useState<SentenceEntry[]>([]);
  const [collectionLoading, setCollectionLoading] = useState(true);
  // M3 FR-20: today's due count for the sidebar tab badge and status bar.
  const [dueCount, setDueCount] = useState(0);
  const [reviewedToday, setReviewedToday] = useState(0);
  const [ocr, setOcr] = useState<OcrSession | null>(null);
  const [ocrVersion, setOcrVersion] = useState(0);
  const [ocrPhase, setOcrPhase] = useState<"running" | "done">("done");

  // M2: load collections once on mount. `reload` is also called after add/remove so the
  // sidebar counts and lists stay in sync with what's stored in IndexedDB.
  const reloadCollections = useCallback(async () => {
    try {
      const [words, sents] = await Promise.all([listWords(), listSentences()]);
      setVocab(words);
      setSentences(sents);
      // FR-20 counters derive from the same freshly loaded words, so no extra DB round-trip.
      const now = Date.now();
      setDueCount(filterDueWords(words, now).length);
      setReviewedToday(words.filter(w => {
        if (w.fsrsLastReview == null) return false;
        const start = new Date(now); start.setHours(0, 0, 0, 0);
        return w.fsrsLastReview >= start.getTime() && w.fsrsLastReview < start.getTime() + 86_400_000;
      }).length);
    } finally {
      setCollectionLoading(false);
    }
  }, []);
  useEffect(() => { void reloadCollections(); }, [reloadCollections]);

  useLayoutEffect(() => {
    if (active && window.folioDesktop && !focus && !dialog && !signing && !pending && !imageView) {
      return trackTitlebar(headerRef.current!);
    }
  }, [active, doc, focus, dialog, signing, pending, imageView]);

  useEffect(() => { setSigning(current => current?.field ? current : null); }, [page]);
  useEffect(() => {
    if (!doc || contentEditing) return;
    let cancelled = false;
    const bus = busRef.current;
    const refresh = () => {
      void detectSignatureTargets(doc.pdf, page).then(targets => {
        if (!cancelled) setDetection({ pdf: doc.pdf, page, targets });
      }).catch(() => {});
    };
    // Undo and redo change stamp coverage without changing the PDF page or the saved notes.
    const timer = setTimeout(refresh, 350);
    bus?.on("editingaction", refresh);
    bus?.on("editingstateschanged", refresh);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      bus?.off("editingaction", refresh);
      bus?.off("editingstateschanged", refresh);
    };
  }, [doc, page, contentEditing]);
  useEffect(() => { setSigning(null); setDismissedSignaturePages([]); setDetection(null); }, [doc]);

  docRef.current = doc;
  preferencesRef.current = { sidebar, spread };

  useLayoutEffect(() => tabs.markDirty(tabKey, unsaved), [tabs, tabKey, unsaved]);
  useEffect(() => { window.dispatchEvent(new Event("folio:tab-visibility")); }, [active]);

  const toastTimer = useRef(0);
  const flash = useCallback((msg: string, ms = 2200) => {
    setToast(msg);
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), ms);
  }, []);

  // M21: local offline TTS for the PDF reader (word pronunciation + current-page / selection read-along).
  const pdfSpeech = usePdfSpeech(flash);
  useEffect(() => { pdfSpeech.cancel(); setReadOpen(false); }, [doc?.pdf.loadingTask.docId, pdfSpeech.cancel]);
  // Close the read-aloud popover on outside pointerdown or Escape.
  useEffect(() => {
    if (!readOpen) return;
    const onDown = (e: PointerEvent) => {
      if (!(e.target as Element | null)?.closest?.(".read-wrap")) setReadOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setReadOpen(false); };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("pointerdown", onDown); document.removeEventListener("keydown", onKey); };
  }, [readOpen]);

  // ── Viewer bootstrap ────────────────────────────────────────────────
  useEffect(() => {
    const container = containerRef.current!;
    const eventBus = new EventBus();
    const linkService = new PDFLinkService({ eventBus, externalLinkTarget: LinkTarget.BLANK });
    const findController = new PDFFindController({ eventBus, linkService });
    findRef.current = findController;
    const viewer = new PDFViewer({
      container,
      viewer: innerRef.current!,
      eventBus,
      linkService,
      findController,
      annotationEditorMode: AnnotationEditorType.NONE,
      annotationEditorHighlightColors: HIGHLIGHTS.map((c) => `${c.name.toLowerCase()}=${c.hex}`).join(","),
      // Records where images are drawn (used to keep them true to color in night reading). The huge
      // minimum size turns off pdf.js's own right-click image targets, which Folio doesn't use.
      imagesRightClickMinSize: 1e9,
    });
    trackPageImages(eventBus);
    const stopDrawingPointer = keepDrawingPointer(container);
    const stopTextClickAway = finishTextOnClickAway(container, viewer, eventBus);
    const stopSignatureEditing = enableSignatureEditing(container, viewer, eventBus, {
      isBusy: () => placingSignature.current,
      isContentEditing: () => contentEditingRef.current,
      onSelectStart: () => { setHighlightMenu(null); setImageMenu(null); setPinned(null); },
      onStampChanged: markDirty,
    });
    linkService.setViewer(viewer);
    const history = new LinkHistory(viewer, (state, followed) => {
      setNavigation(state);
      if (followed && tabs.active === tabKey && tabs.takeLinkHint()) {
        setBackHint(followed.from === followed.to ? "Back to previous spot" : `Back to page ${followed.from}`);
      } else setBackHint(null);
    });
    linkService.setHistory(history);
    navigationRef.current = history;
    viewerRef.current = viewer;
    markupRef.current = new MarkupController(eventBus, viewer, setMarkup);
    busRef.current = eventBus;
    linkRef.current = linkService;

    eventBus.on("pagesinit", () => {
      restoringRef.current = true;
      const saved = restoreRef.current;
      if (wheelPagingRef.current) viewer.scrollMode = ScrollMode.PAGE;
      viewer.spreadMode = (saved?.spread ?? spreadRef.current) ? SpreadMode.ODD : SpreadMode.NONE;
      viewer.pagesRotation = saved?.rotation ?? 0;
      viewer.currentScaleValue = saved?.scale ?? (window.innerWidth < 900 ? "page-width" : "auto");
      const restoredPage = Math.min(lastPageRef.current, viewer.pagesCount);
      viewer.currentPageNumber = restoredPage;
      if (saved && Number.isFinite(saved.top) && Number.isFinite(saved.left)) {
        viewer.scrollPageIntoView({ pageNumber: restoredPage, destArray: [null, { name: "XYZ" }, saved.left, saved.top, null] });
      }
      restoringRef.current = false;
    });
    eventBus.on("updateviewarea", ({ location }: { location: { pageNumber: number; top: number; left: number } }) => {
      const current = docRef.current;
      if (!current || restoringRef.current) return;
      writeView(current.id, { page: location.pageNumber, scale: viewer.currentScaleValue,
        rotation: viewer.pagesRotation, ...preferencesRef.current, top: location.top, left: location.left });
    });
    eventBus.on("pagechanging", ({ pageNumber }: { pageNumber: number }) => {
      pageRef.current = pageNumber;
      setPage(pageNumber);
      setPageInput(String(pageNumber));
    });
    eventBus.on("scalechanging", ({ scale }: { scale: number }) => setScale(scale));
    eventBus.on("rotationchanging", ({ pagesRotation }: { pagesRotation: number }) => setRotation(pagesRotation));
    eventBus.on("updatefindmatchescount", ({ matchesCount }: { matchesCount: { current: number; total: number } }) =>
      setFind((f) => ({ ...f, ...matchesCount })),
    );
    eventBus.on(
      "updatefindcontrolstate",
      ({ state, matchesCount }: { state: number; matchesCount: { current: number; total: number } }) =>
        setFind({ ...matchesCount, state }),
    );
    eventBus.on("annotationeditormodechanged", ({ mode }: { mode: number }) => {
      // One-click highlights pass through highlight mode; the reader stays in Select.
      if (markupRef.current?.quickHighlighting) return;
      // Eraser intentionally maps to NONE, same as Select. Don't let the reverse sync undo it.
      if (erasingRef.current) return;
      const entry = Object.entries(TOOL_MODES).find(([, m]) => m === mode);
      const next = entry ? (entry[0] as Tool) : "select";
      setTool(next);
      // Apply the remembered colour once the editor layer for this mode is live.
      const param = COLOR_PARAM[next];
      const value = colorsRef.current[next];
      if (param && value) eventBus.dispatch("switchannotationeditorparams", { source: null, type: param, value });
    });

    // Ctrl/⌘ + wheel or trackpad pinch zooms around the cursor.
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      if (!viewer.pdfDocument) return;
      viewer.updateScale({
        drawingDelay: 300,
        scaleFactor: Math.exp(-e.deltaY / 300),
        origin: [e.clientX, e.clientY],
      });
    };
    container.addEventListener("wheel", onWheel, { passive: false });
    return () => { stopSignatureEditing(); stopTextClickAway(); stopDrawingPointer(); container.removeEventListener("wheel", onWheel); };
  }, [tabs, tabKey]);

  useEffect(() => {
    const viewer = viewerRef.current!, bus = busRef.current!;
    const events = new AbortController();
    let stop: (() => void) | undefined;
    let generation = 0;
    const end = () => { generation++; stop?.(); stop = undefined; pageOcrRef.current = null; };
    const start = async () => {
      end();
      const current = generation;
      const pdf = viewer.pdfDocument;
      const session = ocrRef.current;
      if (!pdf || !session || session.pdf !== pdf) return;
      await session.setLanguages(scanLanguages);
      if (events.signal.aborted || current !== generation || viewer.pdfDocument !== pdf) return;
      for (const view of viewer.getCachedPageViews()) {
        view.reset({ keepAnnotationLayer: true, keepAnnotationEditorLayer: true, keepCanvasWrapper: true });
      }
      viewer.update();
      const recognition = recognizeScannedPages(bus, viewer, scanLanguages, setTextStatus, setOcrPhase);
      pageOcrRef.current = recognition;
      stop = recognition.stop;
    };
    bus.on("pagesinit", start, { signal: events.signal });
    bus.on("pagesdestroy", end, { signal: events.signal });
    if (viewer.pagesCount) start();
    return () => { events.abort(); end(); };
  }, [scanLanguages]);

  useEffect(() => {
    const viewer = viewerRef.current!;
    if (viewer.pagesCount) viewer.scrollMode = wheelPaging ? ScrollMode.PAGE : ScrollMode.VERTICAL;
    if (wheelPaging) return enableWheelPaging(containerRef.current!, viewer);
  }, [wheelPaging, doc]);

  // ── Opening documents ───────────────────────────────────────────────
  const beginOpen = useCallback(() => {
    opening.current?.abort();
    opening.current = new AbortController();
    setPending(null);
    setToast(null);
    return opening.current.signal;
  }, []);

  const openBytes = useCallback(
    async (name: string, data: Uint8Array, password?: string, signal = beginOpen(), initialPage?: number,
      edit?: { doc: OpenDoc; change: PdfChange }, exported?: OpenDoc, exportedPages?: DraftPage[]) => {
      const revision = edit?.doc;
      const viewer = viewerRef.current!;
      setLoading(true);
      setError(null);
      let unattached: PDFDocumentProxy | undefined;
      try {
        const pdf = await loadPdf(data, signal, password);
        unattached = pdf;
        const id = await contentKey(data);
        signal.throwIfAborted();
        const existing = revision ? undefined : await getRecent(id);
        const historyAllowed = !password && data.byteLength <= MAX_RECENT_FILE_BYTES && (revision ? revision.historyAllowed :
          await pdf.getMetadata().then(({ info }) => !(info as { EncryptFilterName?: string }).EncryptFilterName).catch(() => false));
        const edits = edit && { original: edit.doc.edits?.original ?? (historyAllowed ? pdfBlob(await edit.doc.pdf.getData()) : undefined),
          changes: [...changesForCopy(edit.doc, edit.doc.pdf.annotationStorage.size > 0), edit.change] };
        signal.throwIfAborted();
        const previous = revision ?? exported;
        if (previous && docRef.current !== previous) return false;
        if (!revision && !tabs.opened(tabKey, id, name)) return false;
        const saved = previous ? readView(previous.id) ?? { page: pageRef.current, scale: viewer.currentScaleValue,
          rotation: viewer.pagesRotation, ...preferencesRef.current } : readView(id);
        restoreRef.current = initialPage && !previous ? null : saved;
        lastPageRef.current = Math.min(initialPage ?? saved?.page ?? existing?.lastPage ?? 1, pdf.numPages);
        pageRef.current = lastPageRef.current;
        if (saved) {
          setSidebar(saved.sidebar);
          setSpread(saved.spread);
          spreadRef.current = saved.spread;
          preferencesRef.current = { sidebar: saved.sidebar, spread: saved.spread };
        }

        // Recognized text for scans plugs into pdf.js page by page; it must be in place before the viewer asks for text.
        // Password-protected documents keep theirs in memory only, like everything else Folio doesn't store for them.
        const session = new OcrSession(pdf, password ? null : id, scanLanguages);
        await restoreForOpen(session, signal);
        ocrRef.current?.destroy();
        ocrRef.current = session;
        setOcr(session);

        const prev = docRef.current;
        // Password-protected documents aren't stored by Folio (same rule as Recent).
        const reading = previous ? markupRef.current!.state : undefined;
        if (reading?.bookmarkedPages && exportedPages) {
          const bookmarks = new Set(reading.bookmarkedPages);
          reading.bookmarkedPages = exportedPages.flatMap((p, i) => !p.source && bookmarks.has(p.page) ? [i + 1] : []);
        }
        persistRef.current = !password && !revision;
        const markupReady = markupRef.current!.load(id, persistRef.current, reading);
        const next: OpenDoc = { id, name, size: data.byteLength, pdf, password, markupReady, sourceId: revision?.sourceId ?? revision?.id, historyAllowed, edits };
        docRef.current = next;
        setNoteBox(null);
        setPinned(null);
        setAiContext(null);
        viewer.setDocument(pdf);
        unattached = undefined;
        linkRef.current!.setDocument(pdf, null);
        navigationRef.current!.reset();
        prev?.pdf.loadingTask.destroy();

        // Markup is saved automatically; only documents Folio can't store count as having unsaved changes.
        (pdf.annotationStorage as { onSetModified: unknown }).onSetModified = () => {
          if (docRef.current === next && !persistRef.current) markDirty();
        };
        (pdf.annotationStorage as { onResetModified: unknown }).onResetModified = () => {
          // Serializing a subset or printout also resets pdf.js's flag. Only a full save clears ours.
          if (docRef.current === next && exporting.current !== pdf) setDirty(false);
        };

        setDoc(next);
        if (!revision) { nextSelection.current = null; setContentEditing(false); }
        setEditorDirty(false);
        setImageDraft(null);
        setPageDraft(draft => revision && draft ? { ...draft, copy: undefined } : null);
        setNumPages(pdf.numPages);
        setPage(lastPageRef.current);
        setPageInput(String(lastPageRef.current));
        setRotation(revision ? saved?.rotation ?? 0 : 0);
        setDirty(false);
        setTool("select");
        setPending(null);
        setSearchOpen(false);
        setFind({ current: 0, total: 0, state: null });
        document.title = `${name} — DRPDF`;

        setLoading(false);
        // Password-protected documents stay out of Recent: it would keep their bytes and a page-1
        // thumbnail unprotected on disk. Very large files are skipped too — see MAX_RECENT_FILE_BYTES.
        if (!revision && !password && data.byteLength <= MAX_RECENT_FILE_BYTES) void (async () => {
          const thumb = existing?.thumb || (await thumbnailDataUrl(pdf).catch(() => ""));
          if (signal.aborted) return;
          await saveRecent({
            id,
            name,
            size: data.byteLength,
            pages: pdf.numPages,
            openedAt: Date.now(),
            lastPage: pageRef.current,
            thumb,
            data: pdfBlob(data),
          });
        })().catch(() => {});
        return true;
      } catch (err) {
        if (signal.aborted) return;
        const e = err as { name?: string; code?: number; message?: string };
        if (e?.name === "PasswordException") {
          setPending({ name, data, error: e.code === 2 ? "Incorrect password. Try again." : undefined });
        } else {
          tabs.failed(tabKey);
          setError(`Couldn't open “${name}”. ${e?.message ?? "The file may be damaged."}`);
        }
      } finally {
        if (unattached) void unattached.loadingTask.destroy().catch(() => {});
        if (!signal.aborted) setLoading(false);
      }
    },
    [beginOpen, tabs, tabKey],
  );

  const openBlob = useCallback(async (name: string, blob: Blob) => {
    const signal = beginOpen();
    setLoading(true);
    setError(null);
    try {
      const data = await readPdfBlob(blob, signal);
      if (!signal.aborted) await openBytes(name, data, undefined, signal);
    } catch (error) {
      if (!signal.aborted) {
        setLoading(false);
        tabs.failed(tabKey);
        setError(`Couldn't open “${name}”. ${(error as Error).message}`);
        return false;
      }
    }
    return true;
  }, [beginOpen, openBytes, tabs, tabKey]);

  const openFiles = useCallback((files: FileList) => {
    tabs.open(Array.from(files, (file): OpenSource => {
      if (window.folioDesktop && /\.docx?$/i.test(file.name)) return { kind: "word", name: file.name, file };
      if (file.type && file.type !== "application/pdf" && !/\.pdf$/i.test(file.name))
        return { kind: "error", name: file.name, message: `“${file.name}” isn't a PDF.` };
      return { kind: "blob", name: file.name, blob: file };
    }));
  }, [tabs]);

  const pickFile = useCallback(() => {
    const input = document.createElement("input");
    input.type = "file";
    input.multiple = true;
    input.accept = window.folioDesktop ? "application/pdf,.pdf,.doc,.docx" : "application/pdf,.pdf";
    input.onchange = () => { if (input.files?.length) openFiles(input.files); };
    input.click();
  }, [openFiles]);

  const openUrl = useCallback(
    async (url: string) => {
      const signal = beginOpen();
      const host = new URL(url).hostname;
      setLoading(true);
      setError(null);
      setToast(`Opening ${host}…`);
      try {
        let file: { name: string; data: Uint8Array } | null;
        if (window.folioDesktop) {
          // Closing the tab or opening something else stops the download in the desktop shell too,
          // which otherwise keeps every other link waiting until it gives up.
          const desktop = window.folioDesktop;
          const request = crypto.randomUUID();
          const stop = () => { void desktop.cancelFetchPdf(request).catch(() => {}); };
          signal.addEventListener("abort", stop, { once: true });
          try { file = await desktop.fetchPdf(url, request); }
          finally { signal.removeEventListener("abort", stop); }
        } else {
          // The browser edition can only read links whose server allows cross-origin requests.
          // A minute to answer, and a minute for any pause after that: not a limit on the whole download.
          const slow = new AbortController();
          const answering = window.setTimeout(() => slow.abort(), 60_000);
          const res = await fetch(url, { signal: AbortSignal.any([signal, slow.signal]) }).catch(() => {
            throw new Error(`Couldn't download from ${host}. The site may not allow it.`);
          }).finally(() => window.clearTimeout(answering));
          const data = await readPdfResponse(res, signal, undefined, 60_000);
          const rawName = new URL(res.url || url).pathname.split("/").filter(Boolean).pop() || host;
          let name = rawName;
          try { name = decodeURIComponent(rawName); } catch {}
          file = { name: /\.pdf$/i.test(name) ? name : name + ".pdf", data };
        }
        if (signal.aborted) return;
        setToast(null);
        if (!file) { tabs.failed(tabKey); return setLoading(false); }
        await openBytes(file.name, file.data, undefined, signal);
      } catch (e: any) {
        if (signal.aborted) return;
        setToast(null);
        setLoading(false);
        tabs.failed(tabKey);
        setError(`Couldn't open that link. ${e?.message ?? ""}`.trim());
      }
    },
    [beginOpen, openBytes, tabs, tabKey],
  );

  const openSample = useCallback(async () => {
    const signal = beginOpen();
    try {
      const res = await fetch(`${import.meta.env.BASE_URL}sample.pdf`, { signal });
      const data = await readPdfResponse(res, signal);
      if (!signal.aborted) await openBytes("DRPDF sample.pdf", data, undefined, signal);
    } catch {
      if (!signal.aborted) { setLoading(false); tabs.failed(tabKey); setError("Couldn't open the sample document."); }
    }
  }, [beginOpen, openBytes, tabs, tabKey]);

  useEffect(() => {
    if (!ocr) return;
    return ocr.onPage(() => setOcrVersion(ocr.version));
  }, [ocr]);
  useOcrSearchRefresh({ session: ocr, searchOpen, phase: ocrPhase, version: ocrVersion, find: findRef, bus: busRef });

  // Remember where the reader left off.
  useEffect(() => {
    if (!doc) return;
    const saved = readView(doc.id);
    if (saved) writeView(doc.id, { ...saved, sidebar, spread });
  }, [doc, sidebar, spread]);
  useEffect(() => {
    if (!doc) return;
    const timer = window.setTimeout(() => void updateLastPage(doc.id, page), 600);
    return () => window.clearTimeout(timer);
  }, [doc, page]);

  // ── Actions ─────────────────────────────────────────────────────────
  const goTo = useCallback((n: number) => {
    const v = viewerRef.current!;
    if (!v.pdfDocument) return;
    v.currentPageNumber = Math.min(Math.max(1, n), v.pagesCount);
  }, []);
  const zoom = (steps: number) => {
    const v = viewerRef.current!;
    if (v.pdfDocument) v.updateScale({ steps, drawingDelay: 150, origin: undefined as unknown as number[] });
  };
  const setScaleValue = (value: string) => {
    const v = viewerRef.current!;
    if (v.pdfDocument) v.currentScaleValue = value;
  };
  const toggleSpread = () => {
    const v = viewerRef.current!;
    const next = !spread;
    setSpread(next);
    writeSetting("folio:spread", next ? "1" : "0");
    if (!v.pdfDocument) return;
    const value = v.currentScaleValue;
    v.spreadMode = next ? SpreadMode.ODD : SpreadMode.NONE;
    // Re-fit so "fit width/page" accounts for two pages side by side.
    if (FIT_SCALES.includes(value)) v.currentScaleValue = value;
  };
  const rotate = () => {
    const v = viewerRef.current!;
    if (v.pdfDocument) v.pagesRotation = (v.pagesRotation + 90) % 360;
  };

  const chooseTool = async (next: Tool, editContent = false) => {
    erasingRef.current = next === "eraser";
    if (!editContent) imageLoad.current++;
    if (contentRef.current && !(await contentRef.current.finish())) return false;
    const v = viewerRef.current!;
    if (!v.pdfDocument) return false;
    try {
      const owner = v.pdfDocument;
      if (next !== "select") await v.firstPagePromise;
      if (v.pdfDocument !== owner) return false;
      const current = Number(v.annotationEditorMode);
      if (current !== TOOL_MODES[next] && !(next === "select" && current === AnnotationEditorType.DISABLE)) {
        v.annotationEditorMode = { mode: TOOL_MODES[next] };
      }
      nextSelection.current = null;
      setPinned(null);
      setTool(next); setContentEditing(editContent); return true;
    } catch { flash(tr("Annotations aren’t supported for this document")); return false; }
  };
  const leaveEditMode = () => chooseTool("select");
  const startSigning = async () => { if (await chooseTool("select")) setSigning({ page }); };
  const dismissSignatureSuggestion = () => setDismissedSignaturePages(pages => pages.includes(page) ? pages : [...pages, page]);
  const addSignature = async (pageNumber: number, image: SignatureImage, rect: number[], rememberAs?: string) => {
    if (!doc || docRef.current !== doc || !active) throw new Error(tr("The document changed. Open Sign again."));
    if (placingSignature.current) throw new Error(tr("Another signature is being placed."));
    placingSignature.current = true;
    setPendingStamp({ pdf: doc.pdf, index: pageNumber - 1, previous: stampRects(pageNumber - 1) });
    try {
      if (!(await chooseTool("select")) || docRef.current !== doc) throw new Error(tr("The document changed. Open Sign again."));
      await placeSignature(viewerRef.current!, doc.pdf, pageNumber, image, rect, !!signing);
    } finally {
      placingSignature.current = false;
      setPendingStamp(null);
    }
    if (docRef.current !== doc) return;
    markDirty();
    if (rememberAs !== undefined) {
      try { rememberSignature(image, rememberAs); }
      catch { flash(tr("Signature added to the page, but couldn't be remembered on this device.")); return; }
    }
    flash(keys(tr("Signature added. Ctrl+Z to undo; Save copy to export.")));
  };
  const insertImage = useCallback(async (file: File) => {
    const editor = contentRef.current, owner = docRef.current, viewer = viewerRef.current;
    if (!editor || !owner || !viewer) return;
    const request = ++imageLoad.current, page = viewer.currentPageNumber;
    const pageView = viewer.getPageView(page-1);
    const sheet = pageView?.div.querySelector(".canvasWrapper")?.getBoundingClientRect();
    const view = containerRef.current?.getBoundingClientRect();
    try {
      // Measure the original page before committing a text edit, which replaces the viewer document.
      const viewport = pageView?.viewport ?? (await owner.pdf.getPage(page)).getViewport({ scale: 1 });
      let visible;
      if (sheet?.width && sheet.height && view) {
        const left = Math.max(sheet.left, view.left), top = Math.max(sheet.top, view.top);
        const width = Math.min(sheet.right, view.right)-left, height = Math.min(sheet.bottom, view.bottom)-top;
        if (width > 0 && height > 0) visible = new DOMRect((left-sheet.left)*viewport.width/sheet.width,
          (top-sheet.top)*viewport.height/sheet.height, width*viewport.width/sheet.width, height*viewport.height/sheet.height);
      }
      const draft = await newImageDraft(file, page, viewport, visible);
      if (request !== imageLoad.current || docRef.current !== owner || !contentRef.current) return;
      if (!(await contentRef.current.finish())) return;
      const current = docRef.current;
      if (request === imageLoad.current && current && (current.sourceId ?? current.id) === (owner.sourceId ?? owner.id)) {
        setImageDraft(draft);
      }
    } catch (err) {
      if (request === imageLoad.current && docRef.current === owner) flash(err instanceof Error ? err.message : tr("Couldn't insert this image."));
    }
  }, [flash]);

  useEffect(() => {
    if (!doc || tool !== "ink" || drawTool === "Pen") return;
    return drawShapes(containerRef.current!, viewerRef.current!, drawTool, colors.ink!, (page, data) => {
      void markupRef.current!.addShape(page, drawTool, data).catch(() => flash(tr("Couldn't add the shape")));
    });
  }, [doc, tool, drawTool, colors.ink, scale, rotation, flash]);

  const chooseColor = (hex: string) => {
    // The palette sets the color for the next passage. pdf.js leaves the last highlight selected.
    if (tool === "highlight") markupRef.current?.clearEditorSelection();
    setColors((c) => ({ ...c, [tool]: hex }));
    const param = COLOR_PARAM[tool];
    if (param) busRef.current!.dispatch("switchannotationeditorparams", { source: null, type: param, value: hex });
  };

  // ── Highlights and notes ────────────────────────────────────────────
  const liveSelection = useTextSelection(container, !!doc && !contentEditing && tool === "select" && !signing && !noteBox, doc?.pdf);
  // Single-click word lookup (FR-05/07). The hook already keeps this path mutually exclusive
  // with drag-selection by tracking non-collapsed selections during the press. Gating on
  // `liveSelection`/`pinned` here deadlocked lookup after a sentence translation: the stale
  // selection kept this hook disabled, so no click could ever produce a word card.
  const { lookup: wordLookup, dismiss: dismissWord } = useWordLookup(
    container,
    !!doc && !contentEditing && tool === "select" && !signing && !noteBox,
  );
  // Typing in the popover's note field clears the page selection, so the popover keeps its own copy.
  const selection = pinned ?? liveSelection;
  const highlightColor = colors.highlight ?? HIGHLIGHTS[0].hex;
  // Click-to-translate effects live immediately after `translateSelection` so they can
  // reuse that callback. Clicking a new source must NEVER clear the docked panel: that
  // teardown was what made the PDF column collapse and rebuild on every click.
  const underlineColor = colors.underline ?? UNDERLINES[0].hex;
  const toolRef = useRef(tool);
  toolRef.current = tool;
  // M8: the standalone Underline tool marks every highlight created while it's active as an underline.
  if (markupRef.current) markupRef.current.forceUnderline = tool === "underline";

  const quickHighlight = async (hex: string, note = "") => {
    const info = selection;
    if (!info) return;
    setColors((c) => ({ ...c, highlight: hex }));
    if (pinned) {
      const current = document.getSelection();
      current?.removeAllRanges();
      current?.addRange(info.range);
    }
    setPinned(null);
    const owner = docRef.current;
    const id = await markupRef.current!.highlightSelection(hex);
    if (owner !== docRef.current) return;
    if (!id) {
      flash(tr("Couldn't highlight that selection"));
      return;
    }
    if (note) markupRef.current!.setNote(id, note);
  };

  // FR-12: underline = a pdf.js highlight editor flagged as an underline in markup.ts.
  const quickUnderline = async (hex: string, note = "") => {
    const info = selection;
    if (!info) return;
    if (pinned) {
      const current = document.getSelection();
      current?.removeAllRanges();
      current?.addRange(info.range);
    }
    setPinned(null);
    const owner = docRef.current;
    const id = await markupRef.current!.underlineSelection(hex);
    if (owner !== docRef.current) return;
    if (!id) { flash(tr("Couldn't underline that selection")); return; }
    if (note) markupRef.current!.setNote(id, note);
  };

  // Side-dock mode deliberately shows no floating toolbar, so the N shortcut has no
  // `.pop-note` input to focus. Highlight the passage and open the existing NoteBox instead.
  const noteSelection = useCallback(async () => {
    const info = selection;
    if (!info) return;
    if (pinned) {
      const current = document.getSelection();
      current?.removeAllRanges();
      current?.addRange(info.range);
    }
    setColors((c) => ({ ...c, highlight: highlightColor }));
    const owner = docRef.current;
    const id = await markupRef.current!.highlightSelection(highlightColor);
    if (owner !== docRef.current || !id) return;
    setPinned(null);
    setNoteBox({
      markId: id,
      anchor: { x: info.x, top: info.top, bottom: info.bottom },
      quote: info.text,
      initial: "",
    });
  }, [selection, pinned, highlightColor]);

  // M2: saving helpers. Source metadata is attached at collection time so every word/sentence
  // remembers which PDF and page it came from (FR-14 / FR-18).
  const sourceInfo = useCallback(() => ({
    docId: doc?.id ?? "",
    docName: doc?.name ?? "",
    page,
  }), [doc?.id, doc?.name, page]);

  // M7: a real whole-sentence translation, independent of the ECDICT word-by-word gloss.
  const runAiTranslation = useCallback(async (source: string) => {
    setSentenceCard(prev => prev?.source === source ? { ...prev, aiLoading: true, aiError: undefined } : prev);
    try {
      const translation = await aiTranslate(source);
      setSentenceCard(prev => prev?.source === source ? { ...prev, aiTranslation: translation, aiLoading: false, aiError: undefined } : prev);
    } catch (error) {
      setSentenceCard(prev => prev?.source === source
        ? { ...prev, aiLoading: false, aiError: error instanceof Error ? error.message : "翻译失败，请重试。" }
        : prev);
    }
  }, []);

  // M8: on-demand structure analysis — never fired automatically, only from the panel button.
  const runAiStructure = useCallback(async (source: string) => {
    setSentenceCard(prev => prev?.source === source ? { ...prev, structureLoading: true, structureError: undefined } : prev);
    try {
      const analysis = await aiAnalyzeSentence(source);
      setSentenceCard(prev => prev?.source === source ? { ...prev, structure: analysis, structureLoading: false, structureError: undefined } : prev);
    } catch (error) {
      setSentenceCard(prev => prev?.source === source
        ? { ...prev, structureLoading: false, structureError: error instanceof Error ? error.message : "分析失败，请重试。" }
        : prev);
    }
  }, []);

  // M8: open the left-panel translation card for a selection. Shared by the popover button and
  // the Ctrl+Shift+T shortcut, so both paths trigger identical offline + AI translation work.
  const translateSelection = useCallback((info: SelectionInfo) => {
    const source = info.text;
    setTranslationOpen(true);
    setSentenceCard({
      source,
      result: null,
      loading: true,
      aiLoading: true,
      anchor: { x: info.x, top: info.top, bottom: info.bottom },
      range: info.range,
      page: info.page,
    });
    void translateSentence(source).then((result) => {
      setSentenceCard((prev) => prev?.source === source ? { ...prev, result, loading: false } : prev);
    }).catch(() => {
      setSentenceCard((prev) => prev?.source === source
        ? { ...prev, result: { ok: false, text: source, glosses: [], translation: "翻译失败" }, loading: false }
        : prev);
    });
    void aiTranslationReady().then((ready) => {
      setSentenceCard(prev => prev?.source === source ? { ...prev, aiReady: ready } : prev);
      if (ready) void runAiTranslation(source);
      else setSentenceCard(prev => prev?.source === source ? { ...prev, aiLoading: false } : prev);
    });
  }, [runAiTranslation]);

  // ── Side-dock auto translation ──────────────────────────────────────
  // A collapsed click (wordLookup) and a drag (selection) are two DISTINCT paths now:
  // the word feeds an ECDICT WordCard, the drag feeds the SentenceCard. Each clears the
  // other so a stale card never shadows the fresh one. Signatures stop scroll/resize from
  // re-translating an unchanged selection.
  const lastAutoSelection = useRef<string | null>(null);

  // Word path wins: a newly clicked word clears any whole-sentence card. Depend only on the
  // word text (not the whole lookup object, whose entry/loading change would re-fire this),
  // and only in side mode so the float overlay keeps its M13 semantics untouched.
  useEffect(() => {
    if (cardDock !== "side" || !wordLookup?.word) return;
    setSentenceCard(null);
    setTranslationOpen(true);
  }, [wordLookup?.word, cardDock]);

  // Drag path wins: a valid non-collapsed selection clears the word card, then translates.
  useEffect(() => {
    if (cardDock !== "side" || !selection) {
      lastAutoSelection.current = null;
      return;
    }
    const signature = `${selection.page}:${selection.text}`;
    if (signature === lastAutoSelection.current) return;
    lastAutoSelection.current = signature;
    dismissWord();
    translateSelection(selection);
  }, [selection, cardDock, translateSelection, dismissWord]);

  const saveWord = useCallback(async (data: WordCardData) => {
    const r = await addWord(data, { ...sourceInfo(), context: selection?.text?.slice(0, 300) ?? "" });
    await reloadCollections();
    return { duplicate: r.duplicate };
  }, [sourceInfo, selection?.text, reloadCollections]);

  const saveSentence = useCallback(async () => {
    if (!sentenceCard?.result) return;
    // FR-14/15: underline the saved passage so the sentence can be revealed later.
    // The selection is restored from the card's range (the popover click clears the live one).
    let markId: string | null = null;
    if (sentenceCard.range && !sentenceCard.range.collapsed) {
      const sel = document.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(sentenceCard.range);
      const owner = docRef.current;
      markId = await markupRef.current!.underlineSelection(highlightColor);
      if (owner !== docRef.current) return;
    }
    await addSentence(sentenceCard.result, {
      ...sourceInfo(),
      page: sentenceCard.page ?? sourceInfo().page,
      bbox: null,
      markId,
    });
    await reloadCollections();
  }, [sentenceCard, sourceInfo, reloadCollections, highlightColor]);

  const revealWord = useCallback((entry: VocabEntry) => {
    if (!entry.docId || !entry.page || doc?.id !== entry.docId) return;
    goTo(entry.page);
  }, [doc?.id, goTo]);

  const revealSentence = useCallback((entry: SentenceEntry) => {
    if (!entry.docId || !entry.page || doc?.id !== entry.docId) return;
    goTo(entry.page);
    // FR-15: jump to the page and flash the saved underline, if its annotation still exists.
    if (entry.markId) {
      window.setTimeout(() => markupRef.current?.reveal(entry.markId!), 350);
    }
  }, [doc?.id, goTo]);

  const dismissSelection = () => {
    setPinned(null);
    document.getSelection()?.removeAllRanges();
  };

  // M11: the only explicit close path for the translation UI. Clearing the card alone left the
  // empty side column mounted (which the user perceived as "cannot collapse"), so close the
  // whole column as well. Clearing the current lookup/selection prevents the auto-translate
  // effects from immediately reopening the same source.
  const dismissTranslation = useCallback(() => {
    dismissWord();
    setPinned(null);
    document.getSelection()?.removeAllRanges();
    setSentenceCard(null);
    setTranslationOpen(false);
    setHighlightMenu(null);
    setNoteBox(null);
    setImageMenu(null);
  }, [dismissWord]);

  // Clicking an existing highlight offers recolor, note, Ask AI, and one-click removal.
  useEffect(() => {
    if (!container) return;
    const onDown = () => setPinned(null);
    const onClick = (e: MouseEvent) => {
      if (e.button !== 0) return;
      const current = document.getSelection();
      if (current && !current.isCollapsed) return;
      if ((e.target as HTMLElement).closest("a, .annotationCommentButton, .folio-content-layer, .stampEditor")) return;
      if (toolRef.current === "eraser") {
        const hit = markupRef.current?.markAtAny(e.clientX, e.clientY);
        if (hit) { markupRef.current!.remove(hit.id); flash(tr("Mark erased")); }
        return;
      }
      if (toolRef.current !== "select") return;
      const hit = markupRef.current?.markAt(e.clientX, e.clientY);
      if (!hit) return setHighlightMenu(null);
      const stage = container.parentElement!.getBoundingClientRect();
      setHighlightMenu({ id: hit.id, rect: { left: hit.rect.left - stage.left, right: hit.rect.right - stage.left,
        top: hit.rect.top - stage.top, bottom: hit.rect.bottom - stage.top } });
    };
    const onScroll = () => setHighlightMenu(null);
    container.addEventListener("pointerdown", onDown);
    container.addEventListener("click", onClick);
    container.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      container.removeEventListener("pointerdown", onDown);
      container.removeEventListener("click", onClick);
      container.removeEventListener("scroll", onScroll);
    };
  }, [container]);
  useEffect(() => setHighlightMenu(null), [doc, scale, tool]);

  // Clicking an image offers "View larger" and, when it has a web address, "Open in browser".
  useEffect(() => {
    if (!container) return;
    const onClick = (e: MouseEvent) => {
      setImageMenu(null);
      if ((e.target as Element).closest(".folio-content-layer, .stampEditor")) return;
      if (toolRef.current !== "select" || e.button !== 0) return;
      const current = document.getSelection();
      if (current && !current.isCollapsed) return;
      if (markupRef.current?.markAt(e.clientX, e.clientY)) return; // highlights take precedence
      const pageEl = (e.target as HTMLElement).closest<HTMLElement>(".page");
      const pageNumber = Number(pageEl?.dataset.pageNumber);
      const view = pageNumber ? (viewerRef.current?.getPageView(pageNumber - 1) as unknown as
        { pdfPage?: { imageCoordinates?: ArrayLike<number> | null }; viewport?: { rotation: number } } | undefined) : undefined;
      const surface = pageEl?.querySelector(".canvasWrapper");
      if (!view?.pdfPage || !view.viewport || !surface) return;
      const box = surface.getBoundingClientRect();
      const x = (e.clientX - box.left) / box.width;
      const y = (e.clientY - box.top) / box.height;
      const hits = imageRegions(view.pdfPage, view.viewport.rotation).filter((r) => {
        const w = (r.right - r.left) * box.width;
        const h = (r.bottom - r.top) * box.height;
        // Skip tiny icons and full-page images (scanned pages), where a menu would just get in the way.
        return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom && w >= 40 && h >= 40 && (r.right - r.left) * (r.bottom - r.top) < 0.85;
      });
      if (!hits.length) return;
      const region = hits.reduce((a, b) => ((a.right - a.left) * (a.bottom - a.top) <= (b.right - b.left) * (b.bottom - b.top) ? a : b));
      const link = document.elementsFromPoint(e.clientX, e.clientY)
        .find((el): el is HTMLAnchorElement => el instanceof HTMLAnchorElement && /^https?:/i.test(el.href) && !!el.closest(".annotationLayer"));
      e.preventDefault();
      e.stopPropagation();
      setHighlightMenu(null);
      const stage = container.parentElement!.getBoundingClientRect();
      setImageMenu({ target: { pageNumber, region, rotation: view.viewport.rotation, href: link?.href ?? null }, x: e.clientX - stage.left, y: e.clientY - stage.top });
    };
    const onScroll = () => setImageMenu(null);
    container.addEventListener("click", onClick, true);
    container.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      container.removeEventListener("click", onClick, true);
      container.removeEventListener("scroll", onScroll);
    };
  }, [container]);
  useEffect(() => { setImageMenu(null); setImageView(null); }, [doc]);
  const menuMark = highlightMenu ? markup.marks.find((m) => m.id === highlightMenu.id) : undefined;

  const removeHighlight = (id: string) => {
    markupRef.current!.remove(id);
    setHighlightMenu(null);
    flash("Highlight removed");
  };

  const askAbout = (text: string, pageNumber: number) => {
    setAiContext({ text, page: pageNumber });
    setAiOpen(true);
    setHistoryOpen(false);
    document.getSelection()?.removeAllRanges();
  };

  useEffect(() => setContainer(containerRef.current), []);
  // Panels and focus mode change the space the page has: re-fit "auto"/"fit" zoom once they finish sliding.
  useEffect(() => {
    const refit = () => {
      const v = viewerRef.current;
      if (!v?.pdfDocument || !FIT_SCALES.includes(v.currentScaleValue)) return;
      // PDF.js hides the ink layer during a refit. Its pointer offsets are invalid until it is visible again.
      if (containerRef.current?.querySelector(".annotationEditorLayer.inkEditing.drawing")) {
        timer = window.setTimeout(refit, 280);
        return;
      }
      v.currentScaleValue = v.currentScaleValue;
    };
    let timer = window.setTimeout(refit, 280);
    return () => window.clearTimeout(timer);
  }, [aiOpen, sidebar, sidebarTab, focus]);
  useEffect(() => {
    const stage = container?.parentElement;
    if (!stage) return;
    const observer = new ResizeObserver(() => setStageWidth(stage.clientWidth));
    observer.observe(stage);
    return () => observer.disconnect();
  }, [container]);

  // pdf.js shows a small note button on highlights that have a note; open Folio's note box from it.
  useEffect(() => {
    if (!container) return;
    const onClick = (e: MouseEvent) => {
      const button = (e.target as HTMLElement).closest(".annotationCommentButton");
      const editorDiv = button?.parentElement?.closest<HTMLElement>("[id]");
      const markId = editorDiv && markupRef.current?.markForEditorId(editorDiv.id);
      if (!button || !markId) return;
      e.preventDefault();
      e.stopPropagation();
      const mark = markupRef.current!.state.marks.find((m) => m.id === markId);
      const stage = container.parentElement!.getBoundingClientRect();
      const r = button.getBoundingClientRect();
      setNoteBox({ markId, anchor: { x: r.left + r.width / 2 - stage.left, top: r.top - stage.top, bottom: r.bottom - stage.top },
        quote: mark?.text ?? "", initial: mark?.note ?? "" });
    };
    container.addEventListener("click", onClick, true);
    return () => container.removeEventListener("click", onClick, true);
  }, [container]);

  // Save notes and highlights before the window goes away.
  useEffect(() => {
    const flush = () => { markupRef.current?.sync(); markupRef.current?.flush(); };
    window.addEventListener("pagehide", flush);
    return () => window.removeEventListener("pagehide", flush);
  }, []);

  const currentBytes = async (doc = docRef.current, pages = organized) => {
    if (!doc || exporting.current === doc.pdf) return null;
    exporting.current = doc.pdf;
    const signal = opening.current!.signal;
    // Marks on pages that haven't been drawn yet aren't in pdf.js's annotation storage; add them for this copy only.
    // (pdf.js saves only entries keyed with its editor prefix.)
    const storage = doc.pdf.annotationStorage;
    const keys: string[] = [];
    try {
      await doc.markupReady;
      if (docRef.current !== doc) return null;
      const unrendered = await markupRef.current!.unrenderedMarks(doc.pdf);
      for (const data of unrendered) {
        const key = `pdfjs_internal_editor_folio-unrendered-${keys.length}`;
        storage.setValue(key, data);
        keys.push(key);
      }
      // An empty list requests the full PDF. For page copies, ignore marks on omitted pages, but keep form values.
      const kept = pages?.length ? keptIndexes(pages) : null;
      const annotated = [...storage].some(([, value]) => !kept || typeof value?.pageIndex !== "number" || kept.has(value.pageIndex));
      if (pages?.length) return { bytes: await copyPdfPages(doc.pdf, pages, signal, doc.password), annotated };
      return { bytes: annotated ? await doc.pdf.saveDocument() : await doc.pdf.getData(), annotated };
    } finally {
      for (const key of keys) storage.remove(key);
      if (exporting.current === doc.pdf) exporting.current = null;
    }
  };

  const copyName = organized && doc ? doc.name.replace(/\.pdf$/i, "") + " (organized).pdf" : doc?.name ?? "document.pdf";
  // Where the reader's page ended up in the organized copy; the first page if it was deleted.
  const organizedPage = (n: number) => organized ? Math.max(1, organized.findIndex(p => !p.source && p.page === n) + 1) : n;
  const saveBytes = (bytes: Uint8Array) => {
    saveBlob(pdfBlob(bytes), copyName.toLowerCase().endsWith(".pdf") ? copyName : `${copyName}.pdf`);
  };

  const exportPages = async (pages: number[]) => {
    if (contentRef.current && !(await contentRef.current.finish())) return;
    const source = docRef.current;
    if (!source || (source.sourceId ?? source.id) !== (doc?.sourceId ?? doc?.id)) return;
    try {
      const copy = await currentBytes(source, pages.map(page => ({ page })));
      if (docRef.current !== source) return;
      if (!copy) { flash(tr("Another export is in progress. Try again in a moment.")); return; }
      saveBlob(pdfBlob(copy.bytes), source.name.replace(/\.pdf$/i, "") + " (selected pages).pdf");
    } catch {
      if (docRef.current === source) flash(tr("Couldn't export the selected pages."));
    }
  };

  const exportNotes = async (format: "markdown" | "json") => {
    if (!doc) return;
    const controller = markupRef.current!;
    try {
      await doc.markupReady;
      if (docRef.current !== doc) return;
      controller.sync();
      if (format === "markdown") {
        const ok = await copyText(notesMarkdown(doc.name, controller.state));
        if (docRef.current === doc) flash(ok ? tr("Markdown copied") : tr("Copy failed"));
      } else {
        const json = await notesJson(doc, controller.state);
        if (docRef.current === doc) saveBlob(new Blob([json], { type: "application/json" }), doc.name.replace(/\.pdf$/i, "") + ".notes.json");
      }
    } catch {
      if (docRef.current === doc) flash(tr("Couldn't export notes"));
    }
  };

  // ── M4 FR-16/21/31: collection export / import / backup ──────────────
  const saveText = (text: string, name: string, type: string) =>
    saveBlob(new Blob([text], { type }), name);

  const exportVocabCsv = () => {
    if (!vocab.length) { flash("生词本为空，无可导出内容"); return; }
    saveText(vocabularyCsv(vocab), "folio-vocabulary.csv", "text/csv;charset=utf-8");
    flash(`已导出 ${vocab.length} 个生词 (CSV)`);
  };

  const exportAnki = () => {
    if (!vocab.length) { flash("生词本为空，无可导出内容"); return; }
    saveText(ankiTsv(vocab), "folio-anki.txt", "text/tab-separated-values;charset=utf-8");
    flash(`已导出 ${vocab.length} 张 Anki 卡片，可在 Anki 用「Tab 分隔」导入到 Basic 笔记类型`);
  };

  const exportSentencesCsv = () => {
    if (!sentences.length) { flash("句库为空，无可导出内容"); return; }
    saveText(sentencesCsv(sentences), "folio-sentences.csv", "text/csv;charset=utf-8");
    flash(`已导出 ${sentences.length} 个收藏句 (CSV)`);
  };

  const onCsvChosen = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = ""; // allow re-picking the same file
    if (!file) return;
    try {
      const text = await file.text();
      const existing = vocab.map(w => w.word);
      const result = parseVocabularyCsv(text, existing);
      if (result.entries.length) {
        await putWords(result.entries);
        await reloadCollections();
      }
      const parts = [`导入 ${result.entries.length} 个生词`];
      if (result.duplicates) parts.push(`跳过 ${result.duplicates} 个重复词`);
      if (result.skipped) parts.push(`忽略 ${result.skipped} 行`);
      flash(parts.join(" · "));
    } catch {
      flash("CSV 导入失败：文件格式无法识别");
    }
  };

  const backupAll = () => {
    saveText(backupJson(vocab, sentences), `folio-backup-${new Date().toISOString().slice(0, 10)}.json`, "application/json");
    flash(`已备份 ${vocab.length} 个生词 + ${sentences.length} 个收藏句`);
  };

  const onBackupChosen = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    try {
      const restored = parseBackupJson(await file.text());
      await clearCollection();
      await Promise.all([putWords(restored.vocabulary), putSentences(restored.sentences)]);
      await reloadCollections();
      flash(`已恢复 ${restored.vocabulary.length} 个生词 + ${restored.sentences.length} 个收藏句`);
    } catch (err) {
      flash(`恢复失败：${err instanceof Error ? err.message : "文件无法识别"}`);
    }
  };

  const download = async () => {
    if (contentRef.current && !(await contentRef.current.finish())) return;
    const doc = docRef.current;
    if (!doc || savingCopy.current) return;
    savingCopy.current = true;
    const revision = editRevision.current;
    try {
      const copy = await currentBytes(doc, organized);
      if (!copy || docRef.current !== doc) return;
      const withText = await copyWithText(ocr, copy.bytes, organized?.map(p => p.source ? 0 : p.page));
      if (docRef.current !== doc) return;
      const name = doc.sourceId ? copyName.replace(/\.pdf$/i, "") + " (edited).pdf" : copyName;
      const blob = pdfBlob(withText.bytes);
      saveBlob(blob, /\.pdf$/i.test(name) ? name : name + ".pdf");
      if (editRevision.current === revision) setDirty(false);
      const changes = changesForCopy(doc, copy.annotated, organized);
      let historyMessage = "";
      if (changes.length && doc.historyAllowed && blob.size <= MAX_RECENT_FILE_BYTES) {
        try {
          const original = doc.edits?.original ?? pdfBlob(await doc.pdf.getData());
          await saveVersion({ id: doc.sourceId ?? doc.id, name: doc.name, data: original },
            { id: await contentKey(withText.bytes), name, data: blob }, changes);
        } catch { historyMessage = tr("Copy exported. Couldn’t save its version history on this device."); }
      } else if (changes.length) {
        historyMessage = tr("Copy exported. History is available for unencrypted PDFs up to 50 MB.");
      }
      if (docRef.current !== doc) return;
      setError(null);
      if (doc.sourceId) {
        await openBytes(name, withText.bytes, undefined, beginOpen(), organizedPage(pageRef.current), undefined, doc, organized);
      } else if (organized) {
        setPageDraft(draft => draft?.pages === organized ? { ...draft, copy: withText.bytes } : draft);
        flash(withText.problem ? savedMessage({ markup: copy.annotated, ...withText }) : tr("Downloading organized copy"), withText.problem ? 6000 : undefined);
      } else {
        flash(savedMessage({ markup: copy.annotated, ...withText }), withText.problem ? 6000 : undefined);
      }
      if (historyMessage) {
        flash(historyMessage + (withText.problem ? ` ${savedMessage({ markup: copy.annotated, ...withText })}` : ""), 6000);
      } else if (doc.sourceId && withText.problem) {
        flash(savedMessage({ markup: copy.annotated, ...withText }), 6000);
      }
    } catch {
      if (docRef.current === doc) {
        if (dirty) setDirty(true);
        setError(tr("Couldn't save a copy of this document."));
      }
    } finally { savingCopy.current = false; }
  };

  const print = async () => {
    if (printCopy || preparingPrint.current) return;
    preparingPrint.current = true;
    try {
      if (contentRef.current && !(await contentRef.current.finish())) return;
      const source = docRef.current;
      if (!source) return;
      const copy = await currentBytes(source);
      if (!copy || docRef.current !== source) return;
      if (!window.folioDesktop) { printPdfBytes(copy.bytes); return; }
      const snapshot = await loadPdf(copy.bytes, opening.current!.signal, source.password);
      if (docRef.current !== source) { void snapshot.loadingTask.destroy(); return; }
      setPrintCopy({ pdf: snapshot, bytes: copy.bytes, page: organizedPage(page), name: source.name });
    } catch {
      if (docRef.current === doc) setError(tr("Couldn't print this document."));
    } finally {
      preparingPrint.current = false;
    }
  };

  const printPdfBytes = (bytes: Uint8Array) => {
    const url = URL.createObjectURL(pdfBlob(bytes));
    const frame = document.createElement("iframe");
    frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0";
    frame.src = url;
    frame.onload = () => {
      setTimeout(() => {
        try {
          frame.contentWindow?.focus();
          frame.contentWindow?.print();
        } catch {
          // The desktop shell denies blob: pop-ups, so a saved copy is the working fallback there.
          if (window.folioDesktop) { saveBytes(bytes); flash(tr("Couldn't print — saved a copy instead")); }
          else window.open(url, "_blank");
        }
      }, 250);
    };
    document.body.appendChild(frame);
    setTimeout(() => {
      frame.remove();
      URL.revokeObjectURL(url);
    }, 60_000);
  };

  useEffect(() => {
    const open = async (source: OpenSource) => {
      switch (source.kind) {
        case "bytes":
          await openBytes(source.name, new Uint8Array(source.data.buffer, source.data.byteOffset, source.data.byteLength), source.password);
          if (source.note && docRef.current?.name === source.name) flash(source.note);
          break;
        case "blob":
          if (!await openBlob(source.name, source.blob) && source.recentId) void removeRecent(source.recentId);
          break;
        case "word": {
          const signal = beginOpen();
          setLoading(true); setError(null); setToast(`Converting ${source.name} to PDF…`);
          try {
            const file = await window.folioDesktop!.openDocument(source.file);
            if (signal.aborted) return;
            setToast(null);
            await openBytes(file.name, new Uint8Array(file.data), undefined, signal);
            if (file.note && docRef.current?.name === file.name) flash(file.note);
          } catch (error) {
            if (signal.aborted) return;
            setToast(null); setLoading(false); tabs.failed(tabKey);
            setError(`Couldn't convert “${source.name}” to PDF. ${(error as Error).message}`);
          }
          break;
        }
        case "sample": await openSample(); break;
        case "url": await openUrl(source.url); break;
        case "converting": setLoading(true); setToast(`Converting ${source.name} to PDF…`); break;
        case "error": setLoading(false); setToast(null); setError(source.message); tabs.failed(tabKey); break;
      }
    };
    tabs.bind(tabKey, { open: source => { void open(source); }, flush: async () => {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      markupRef.current?.sync();
      await markupRef.current?.flush();
      opening.current?.abort();
    } });
  }, [tabs, tabKey, openBytes, openBlob, openSample, openUrl, beginOpen, flash]);
  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (event.key === "folio:theme" && (event.newValue === "light" || event.newValue === "dark")) {
        document.documentElement.dataset.theme = event.newValue; setTheme(event.newValue);
      }
      if (event.key === "folio:night") setNight(event.newValue === "1");
      if (event.key === "folio:card-dock") setCardDock(event.newValue === "side" ? "side" : "float");
      if (event.key === "folio:bg-theme") setBgTheme(event.newValue || "default");
      if (event.key === "folio:wheel-paging") setWheelPaging(event.newValue === "1");
      if (event.key === "folio:scan-language" || event.key === null) setScanLanguages(scanLanguagesFrom(event.newValue));
    };
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, []);
  useEffect(() => { if (active) window.folioDesktop?.setTheme(theme); }, [active, theme]);
  // The update banner appears once a new version has been downloaded (the status reports that right away too).
  useEffect(() => window.folioDesktop?.onUpdateStatus((status) => {
    if (status.state === "ready" && status.version) setUpdateVersion(status.version);
  }), []);

  const setThemeTo = (next: "light" | "dark") => {
    document.documentElement.dataset.theme = next;
    writeSetting("folio:theme", next);
    setTheme(next);
  };

  // M7: apply the background palette to the document root so it coexists with the light/dark token set.
  useEffect(() => { document.documentElement.dataset.bg = bgTheme; }, [bgTheme]);
  const setBgThemeTo = (next: string) => {
    writeSetting("folio:bg-theme", next);
    setBgTheme(next);
  };
  const setCardDockTo = (next: "float" | "side") => {
    writeSetting("folio:card-dock", next);
    setCardDock(next);
    setTranslationOpen(true);
  };

  const toggleFocus = async () => {
    const next = !focus;
    if (next && contentEditing) leaveEditMode();
    setFocus(next);
    try {
      if (next && !document.fullscreenElement) await document.documentElement.requestFullscreen();
      if (!next && document.fullscreenElement) await document.exitFullscreen();
    } catch {
      /* fullscreen can be refused; focus mode still hides the chrome */
    }
  };

  useEffect(() => {
    const onFs = () => !document.fullscreenElement && setFocus(false);
    document.addEventListener("fullscreenchange", onFs);
    return () => document.removeEventListener("fullscreenchange", onFs);
  }, []);

  useEffect(() => { writeSetting("folio:sidebar", sidebar ? "1" : "0"); }, [sidebar]);
  const setNightTo = (next: boolean) => {
    if (!writeSetting("folio:night", next ? "1" : "0")) flash("PDF dark mode changed, but couldn't save the preference.");
    setNight(next);
  };

  // ── Keyboard shortcuts ──────────────────────────────────────────────
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (tabs.active !== tabKey) return;
      const mod = e.ctrlKey || e.metaKey;
      const target = e.target;
      const typing = target instanceof Element && (target.closest("input, textarea, select, .freeTextEditor") ||
        (target instanceof HTMLElement && target.isContentEditable));
      if (e.altKey && !mod && !e.shiftKey && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
        if (e.defaultPrevented) return;
        if (typing || signing || pending || imageView || printCopy || document.querySelector('[aria-modal="true"]')) {
          // Chromium can leave the web reader here; macOS uses Option+arrow for native text editing.
          if (!IS_MAC && !window.folioDesktop) e.preventDefault();
        } else if (docRef.current) {
          e.preventDefault();
          if (e.key === "ArrowLeft") navigationRef.current?.back();
          else navigationRef.current?.forward();
        }
        return;
      }
      if (printCopy) {
        if ((e.ctrlKey || e.metaKey) && ["p", "o", "w", "t", "s", ",", "tab"].includes(e.key.toLowerCase())) e.preventDefault();
        return;
      }
      if (mod && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "t") {
        e.preventDefault(); tabs.library(); return;
      }
      if (mod && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "w") {
        e.preventDefault(); void tabs.close(tabKey); return;
      }
      if (e.ctrlKey && e.key === "Tab") {
        e.preventDefault(); tabs.cycle(e.shiftKey ? -1 : 1); return;
      }
      if (signing) return;

      if (mod && e.key === ",") {
        e.preventDefault();
        setDialog("settings");
        return;
      }
      if (mod && e.key.toLowerCase() === "o") {
        e.preventDefault();
        if (e.shiftKey) openUrlDialog();
        else pickFile();
        return;
      }
      if (!docRef.current) return;
      // A dialog owns the keyboard, and closes itself on Escape. The reader's shortcuts are swallowed
      // rather than left to act on the document behind it (or to fall through to the browser's own).
      if (dialog || pending || imageView) {
        const key = e.key.toLowerCase();
        if (mod && (["f", "s", "p", "=", "+", "-", "0", "\\"].includes(key) || (!typing && (key === "z" || key === "y")))) e.preventDefault();
        return;
      }

      // M24: user-rebound shortcuts. Unmodified defaults flow through the original chain below
      // unchanged (zero regression); a rebound combo is dispatched here and its old default is
      // swallowed so it no longer triggers the old action.
      const sc = shortcutsRef.current;
      const hasCustom = CONFIGURABLE_SHORTCUTS.some((d) => !d.global && sc[d.id] !== d.defaultCombo);
      if (hasCustom) {
        const allowTyping = !!(e.ctrlKey || e.metaKey || e.altKey);
        if (!typing || allowTyping) {
          const fire = (id: ShortcutActionId) => {
            switch (id) {
              case "translateSelection": if (selection && tool === "select") translateSelection(selection); break;
              case "highlight": if (selection && tool === "select") void quickHighlight(highlightColor); else chooseTool("highlight"); break;
              case "underline": chooseTool("underline"); break;
              case "ink": chooseTool("ink"); break;
              case "freetext": chooseTool("freetext"); break;
              case "eraseMark": chooseTool("eraser"); break;
              case "selectTool": chooseTool("select"); break;
              case "note": if (selection && tool === "select") { if (cardDock === "side") void noteSelection(); else document.querySelector<HTMLInputElement>(".pop-note")?.focus(); } break;
              case "removeHighlight": if (highlightMenu) removeHighlight(highlightMenu.id); break;
              case "dismissOverlays": dismissTranslation(); break;
              case "find": setSearchOpen(true); requestAnimationFrame(() => document.getElementById("folio-search")?.focus()); break;
              case "save": download(); break;
              case "print": print(); break;
              case "toggleSidebar": setSidebar((s) => !s); break;
              case "focusMode": toggleFocus(); break;
              case "twoPageView": toggleSpread(); break;
              case "rotate": rotate(); break;
              case "shortcutsDialog": setDialog("shortcuts"); break;
              default: break;
            }
          };
          let matched = false;
          for (const def of CONFIGURABLE_SHORTCUTS) {
            if (def.global || sc[def.id] === def.defaultCombo) continue;
            if (eventMatchesCombo(e, sc[def.id])) { e.preventDefault(); fire(def.id); matched = true; break; }
          }
          if (matched) return;
          for (const def of CONFIGURABLE_SHORTCUTS) {
            if (def.global || sc[def.id] === def.defaultCombo) continue;
            if (eventMatchesCombo(e, def.defaultCombo)) { e.preventDefault(); return; }
          }
        }
      }

      if (mod && !typing && !e.altKey && e.key.toLowerCase() === "x") {
        // One keystroke collapses the translation UI and clears every transient layer.
        // Typing keeps the native Cut behaviour.
        e.preventDefault();
        dismissTranslation();
        return;
      }
      if (mod && !typing && Number(viewerRef.current?.annotationEditorMode) === AnnotationEditorType.NONE
        && (e.key.toLowerCase() === "z" || e.key.toLowerCase() === "y")) {
        e.preventDefault();
        busRef.current?.dispatch("editingaction", { source: null, name: e.shiftKey || e.key.toLowerCase() === "y" ? "redo" : "undo" });
      } else if (mod && e.shiftKey && e.key.toLowerCase() === "t") {
        // M8: translate the current selection into the left panel. Ctrl+T alone is "new tab".
        if (selection && tool === "select") { e.preventDefault(); translateSelection(selection); }
      } else if (mod && e.key.toLowerCase() === "f") {
        e.preventDefault();
        setSearchOpen(true);
        requestAnimationFrame(() => document.getElementById("folio-search")?.focus());
      } else if (mod && e.key.toLowerCase() === "s") {
        e.preventDefault();
        download();
      } else if (mod && e.key.toLowerCase() === "p") {
        e.preventDefault();
        print();
      } else if (mod && (e.key === "=" || e.key === "+")) {
        e.preventDefault();
        zoom(1);
      } else if (mod && e.key === "-") {
        e.preventDefault();
        zoom(-1);
      } else if (mod && e.key === "0") {
        e.preventDefault();
        setScaleValue("auto");
      } else if (mod && e.key === "\\") {
        e.preventDefault();
        setSidebar((s) => !s);
      } else if (typing || mod || e.altKey) {
        return;
      } else if (!e.shiftKey && !e.defaultPrevented && /^Arrow(Up|Down|Left|Right)$/.test(e.key)) {
        // The reader starts with focus on the document body, where native scrolling does nothing.
        // Leave arrow keys to controls, text selections, and PDF annotations while editing.
        const viewer = viewerRef.current, container = containerRef.current;
        if (!viewer?.pdfDocument || !container || contentEditing || selection ||
          Number(viewer.annotationEditorMode) !== AnnotationEditorType.NONE ||
          (target !== document.body && target !== container && target !== innerRef.current) ||
          document.querySelector('[aria-modal="true"], [role="menu"]')) return;
        e.preventDefault();
        if (!wheelPaging && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
          container.scrollBy({ top: e.key === "ArrowDown" ? 48 : -48 });
        } else if (e.key === "ArrowDown" || e.key === "ArrowRight") viewer.nextPage();
        else viewer.previousPage();
      } else if (selection && tool === "select" && /^h$/i.test(e.key)) {
        e.preventDefault();
        void quickHighlight(highlightColor);
      } else if (selection && tool === "select" && /^n$/i.test(e.key)) {
        e.preventDefault();
        if (cardDock === "side") void noteSelection();
        else document.querySelector<HTMLInputElement>(".pop-note")?.focus();
      } else if (highlightMenu && (e.key === "Delete" || e.key === "Backspace")) {
        e.preventDefault();
        removeHighlight(highlightMenu.id);
      } else if (e.key === "Escape") {
        // Translation/collection cards own the topmost layer: dismiss them first (UX audit).
        if (wordLookup) dismissWord();
        else if (sentenceCard) setSentenceCard(null);
        else if (highlightMenu) setHighlightMenu(null);
        else if (noteBox) setNoteBox(null);
        else if (searchOpen) setSearchOpen(false);
        else if (contentRef.current?.deselect()) return;
        else if (Number(viewerRef.current?.annotationEditorMode) === AnnotationEditorType.STAMP) {
          viewerRef.current!.annotationEditorMode = { mode: AnnotationEditorType.NONE };
        }
        else if (contentEditing || tool !== "select") void leaveEditMode();
        else if (focus) toggleFocus();
      } else if (e.key === "f" || e.key === "F") {
        toggleFocus();
      } else if (e.key === "?") {
        setDialog("shortcuts");
      } else if (e.key === "2") {
        toggleSpread();
      } else if (e.key === "r" || e.key === "R") {
        rotate();
      } else {
        const t = TOOLS.find((t) => t.key.toLowerCase() === e.key.toLowerCase());
        if (t) {
          if (focus && t.id !== "select") void toggleFocus();
          chooseTool(t.id);
        }
        else if (e.key === "Home") goTo(1);
        else if (e.key === "End") goTo(numPages);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const menuCommandRef = useRef<(command: "print") => void>(() => {});
  menuCommandRef.current = (command) => {
    if (tabs.active !== tabKey || command !== "print" || !docRef.current) return;
    if (signing || dialog || pending || imageView || printCopy || document.querySelector('[aria-modal="true"]')) return;
    void print();
  };
  useEffect(() => window.folioDesktop?.onMenuCommand?.((command) => menuCommandRef.current(command)), []);

  // ── Drag & drop anywhere ────────────────────────────────────────────
  useEffect(() => {
    let depth = 0;
    let internal = false; // dragging text or images from inside Folio isn't an "open" gesture
    const hasFiles = (e: DragEvent) => {
      const types = e.dataTransfer?.types ?? [];
      return !internal && (types.includes("Files") || types.includes("text/uri-list") || types.includes("text/plain"));
    };
    const droppedUrl = (data: DataTransfer) => {
      const fromList = data.getData("text/uri-list").split(/\r?\n/).find((line) => line.trim() && !line.startsWith("#"));
      return parseWebUrl(fromList) ?? parseWebUrl(data.getData("text/plain"));
    };
    const start = () => (internal = true);
    const end = () => (internal = false);
    const enter = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth++;
      setDragging(!(e.dataTransfer?.types.includes("Files") && (e.target as Element)?.closest?.(".sidebar-organizer")));
    };
    const leave = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      if (--depth <= 0) {
        depth = 0;
        setDragging(false);
      }
    };
    const over = (e: DragEvent) => hasFiles(e) && e.preventDefault();
    const drop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth = 0;
      setDragging(false);
      if (e.dataTransfer?.files.length && (e.target as Element)?.closest?.(".sidebar-organizer")) return;
      const files = e.dataTransfer?.files;
      const url = !files?.length && e.dataTransfer ? droppedUrl(e.dataTransfer) : null;
      if (files?.length) openFiles(files);
      else if (url) openUrlDialog(url);
      else setError("Drop a PDF file or a link to a PDF.");
    };
    // Pasting a link (outside text fields) fills in Open from URL too.
    const paste = (e: ClipboardEvent) => {
      if (signing || (e.target as HTMLElement | null)?.closest?.("input, textarea, [contenteditable=true], .freeTextEditor")) return;
      const image = contentRef.current && Array.from(e.clipboardData?.files ?? []).find(file => /^image\/(png|jpeg)$/i.test(file.type));
      if (image) { e.preventDefault(); void insertImage(image); return; }
      const url = parseWebUrl(e.clipboardData?.getData("text/plain"));
      if (!url) return;
      e.preventDefault();
      openUrlDialog(url);
    };
    window.addEventListener("dragstart", start);
    window.addEventListener("dragend", end);
    window.addEventListener("paste", paste);
    window.addEventListener("dragenter", enter);
    window.addEventListener("dragleave", leave);
    window.addEventListener("dragover", over);
    window.addEventListener("drop", drop);
    return () => {
      window.removeEventListener("dragstart", start);
      window.removeEventListener("dragend", end);
      window.removeEventListener("paste", paste);
      window.removeEventListener("dragenter", enter);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("dragover", over);
      window.removeEventListener("drop", drop);
    };
  }, [openFiles, signing, insertImage]);

  const runFind = (query: string, opts: { again?: boolean; previous?: boolean; caseSensitive?: boolean; entireWord?: boolean }) =>
    busRef.current!.dispatch("find", {
      source: null,
      type: opts.again ? "again" : "",
      query,
      caseSensitive: !!opts.caseSensitive,
      entireWord: !!opts.entireWord,
      highlightAll: true,
      findPrevious: !!opts.previous,
      matchDiacritics: false,
    });

  const closeSearch = () => {
    setSearchOpen(false);
    busRef.current!.dispatch("findbarclose", { source: null });
  };

  return (
    <div
      className="app"
      data-focus={focus || undefined}
      data-sidebar={(sidebar && !!doc && !focus) || undefined}
      data-night={night || undefined}
      data-eraser={tool === "eraser" || undefined}
      data-translation={(cardDock === "side" && translationOpen && !!doc && !focus) || undefined}
      data-content-edit={contentEditing || undefined}
      data-tool={tool}
    >
      <header className="topbar" ref={headerRef}>
        <div className="topbar-left">
          <button className="brand" onClick={doc ? () => tabs.library() : undefined} title={doc ? "Back to library" : "DRPDF"}>
            <span className="brand-mark" />
            <span className="brand-name">DRPDF</span>
          </button>
          {doc && (
            <>
              <IconButton icon="sidebar" label={keys("Toggle sidebar (Ctrl+\\)")} active={sidebar} onClick={() => setSidebar(!sidebar)} />
              {!multipleTabs && <div className="doc-title" title={doc.name}>
                <span>{doc.name}</span>
                {unsaved && <span className="dirty-dot" role="img" aria-label="Unsaved changes" title="Unsaved changes" />}
              </div>}
            </>
          )}
        </div>

        <div className="topbar-center">
          {doc && (
            <div className="segmented" role="toolbar" aria-label="Tools">
              {TOOLS.map((t) => (
                <button
                  key={t.id}
                  className={!contentEditing && tool === t.id ? "on" : ""}
                  aria-label={tr(t.label)}
                  aria-pressed={!contentEditing && tool === t.id}
                  onClick={() => chooseTool(t.id)}
                  title={`${t.id === "highlight" ? tr("Automatically highlight selected text") : tr(t.label)} (${t.key})`}
                >
                  <Icon name={t.icon} size={16} />
                  <span>{tr(t.label)}</span>
                </button>
              ))}
              <button onClick={startSigning} aria-label={tr("Sign")} title={tr("Add a signature")}><Icon name="signature" size={16} /><span>{tr("Sign")}</span></button>
              <button className={contentEditing ? "on edit-mode-toggle" : "edit-mode-toggle"} aria-pressed={contentEditing}
                aria-label={contentEditing ? tr("Exit edit mode") : tr("Edit mode")} title={contentEditing ? tr("Exit edit mode") : tr("Edit existing text and images")}
                onClick={() => contentEditing ? leaveEditMode() : chooseTool("select", true)}>
                <Icon name={contentEditing ? "check" : "edit"} size={16} /><span>{contentEditing ? tr("Exit edit mode") : tr("Edit mode")}</span>
              </button>
              {contentEditing && <>
                <button data-insert-image="" aria-label="Insert image" title={keys("Insert a PNG or JPEG, or paste with Ctrl+V")}
                  onClick={() => imageFile.current?.click()}><Icon name="camera" size={16} /><span>Insert image</span></button>
                <input hidden ref={imageFile} type="file" accept="image/png,image/jpeg" aria-label="Image to insert" onChange={event => {
                  const file = event.target.files?.[0]; event.target.value = "";
                  if (file) void insertImage(file);
                }} />
              </>}
              {(doc.sourceId || editorDirty) && <button aria-label="Save copy" title="Save edited copy" onClick={download}><Icon name="download" size={16} /><span>Save copy</span></button>}
            </div>
          )}
        </div>

        <div className="topbar-right">
          {doc && (
            <>
              <div className="read-wrap" data-testid="pdf-read-group">
                <button
                  className={`icon-btn read-trigger ${pdfSpeech.readState !== "idle" || readOpen ? "on" : ""}`}
                  data-testid="pdf-read-toggle"
                  title={tr("Read aloud")} aria-label={tr("Read aloud")}
                  aria-expanded={readOpen}
                  onClick={() => setReadOpen((v) => !v)}>
                  <Icon name="volume" size={16} />
                </button>
                {readOpen && (
                  <div className="read-popover" role="toolbar" aria-label={tr("Read aloud")}
                    onMouseDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()}>
                    <div className="read-popover-head">
                      <span>{tr("Read aloud")}</span>
                      <button className="read-popover-close" data-testid="pdf-read-close"
                        title={tr("Close")} aria-label={tr("Close")} onClick={() => setReadOpen(false)}>×</button>
                    </div>
                    <div className="read-popover-actions">
                      <button data-testid="pdf-read-page" title={tr("Read current page")}
                        aria-label={tr("Read current page")}
                        className={pdfSpeech.readState !== "idle" ? "on" : ""}
                        onClick={() => { pdfSpeech.readPage(containerRef.current, pageRef.current); }}>
                        <Icon name="volume" size={14} /><span>{tr("Read page")}</span>
                      </button>
                      <button data-testid="pdf-read-selection" title={tr("Read selection")}
                        aria-label={tr("Read selection")}
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => { pdfSpeech.readSelection(containerRef.current); }}>
                        <Icon name="text" size={14} /><span>{tr("Read selection")}</span>
                      </button>
                      <button data-testid="pdf-read-pause" disabled={pdfSpeech.readState === "idle"}
                        title={pdfSpeech.readState === "paused" ? tr("Resume reading") : tr("Pause reading")}
                        aria-label={pdfSpeech.readState === "paused" ? tr("Resume reading") : tr("Pause reading")}
                        onClick={pdfSpeech.togglePause}>
                        <Icon name={pdfSpeech.readState === "paused" ? "volume" : "pause"} size={14} />
                        <span>{pdfSpeech.readState === "paused" ? tr("Resume reading") : tr("Pause reading")}</span>
                      </button>
                      <button data-testid="pdf-read-stop" disabled={pdfSpeech.readState === "idle"}
                        title={tr("Stop reading")} aria-label={tr("Stop reading")}
                        onClick={pdfSpeech.stop}>
                        <Icon name="stop" size={13} /><span>{tr("Stop reading")}</span>
                      </button>
                    </div>
                    <div className="read-popover-foot">
                      <label htmlFor="pdf-read-voice">{tr("Voice")}</label>
                      <select id="pdf-read-voice" data-testid="pdf-read-voice" aria-label={tr("Voice")}
                        value={pdfSpeech.voiceURI} onChange={(e) => pdfSpeech.setVoiceURI(e.target.value)}>
                        <option value="">{tr("Auto (best)")}</option>
                        {pdfSpeech.voices.map((v) => <option key={v.name} value={v.name}>{v.name}</option>)}
                      </select>
                    </div>
                    <div className="read-popover-foot">
                      <label htmlFor="pdf-read-rate">{tr("Reading speed")}</label>
                      <select id="pdf-read-rate" data-testid="pdf-read-rate" aria-label={tr("Reading speed")}
                        value={pdfSpeech.readRate} onChange={(e) => pdfSpeech.setReadRate(Number(e.target.value))}>
                        {[0.75, 1, 1.25, 1.5].map((rate) => <option key={rate} value={rate}>{rate}×</option>)}
                      </select>
                    </div>
                    <div className="read-popover-hint">{tr("Naturaler voice · still offline, no network.")}</div>
                  </div>
                )}
              </div>
              <button className={`due-pill ${dueCount > 0 ? "has-due" : ""}`}
                title={`今日待复习 ${dueCount} 张 · 已复习 ${reviewedToday} 张 · FSRS 间隔复习`}
                onClick={() => { setSidebar(true); setSidebarTab("review"); }}>
                今日复习 <b>{dueCount}</b>
              </button>
              <IconButton icon="sparkle" label="Ask AI" active={aiOpen} onClick={() => { setHistoryOpen(false); setAiOpen(!aiOpen); }} />
              <IconButton icon="search" label={keys("Search (Ctrl+F)")} active={searchOpen} onClick={() => (searchOpen ? closeSearch() : setSearchOpen(true))} />
            </>
          )}
          <IconButton
            icon="camera"
            label={keys(`${tr("Screenshot translation / screenshot OCR")} (Ctrl Shift S)`)}
            onClick={() => { void window.folioDesktop?.captureScreen(); }}
          />
          <MoreMenu
            items={[
              ...(doc
                ? ([
                    ...(navigation.back ? [{ kind: "action", icon: "chevronLeft", label: tr("Back"), shortcut: keys("Alt+←"), onSelect: () => navigationRef.current?.back() }] : []),
                    ...(navigation.forward ? [{ kind: "action", icon: "chevronRight", label: tr("Forward"), shortcut: keys("Alt+→"), onSelect: () => navigationRef.current?.forward() }] : []),
                    ...(navigation.back || navigation.forward ? [{ kind: "divider" }] : []),
                    { kind: "action", icon: "plus", label: tr("New tab"), shortcut: keys("Ctrl T"), onSelect: () => tabs.library() },
                    { kind: "action", icon: "close", label: tr("Close document"), shortcut: keys("Ctrl W"), onSelect: () => void tabs.close(tabKey) },
                    { kind: "divider" },
                    { kind: "action", icon: "download", label: tr("Save a copy"), shortcut: keys("Ctrl S"), onSelect: download },
                    { kind: "action", icon: "history", label: tr("Version history"), onSelect: () => { setAiOpen(false); setHistoryOpen(true); } },
                    { kind: "action", icon: "print", label: tr("Print"), shortcut: keys("Ctrl P"), onSelect: print },
                    { kind: "action", icon: "info", label: tr("Document info"), onSelect: () => setDialog("info") },
                    { kind: "action", icon: "search", label: tr("Recognize text"), onSelect: () => pageOcrRef.current?.retry() },
                    { kind: "divider" },
                    { kind: "toggle", icon: "moon", label: tr("PDF dark mode"), checked: night, onSelect: () => setNightTo(!night) },
                    { kind: "action", icon: "expand", label: tr("Focus mode"), shortcut: "F", onSelect: toggleFocus },
                  ] as MoreItem[])
                : []),
              ...(doc ? [] : ([{ kind: "action", icon: "edit", label: tr("Draft Studio"), onSelect: () => setView("drafts") }] as MoreItem[])),
              { kind: "action", icon: "camera", label: tr("Screenshot translation / screenshot OCR"), shortcut: keys("Ctrl Shift S"), onSelect: () => { void window.folioDesktop?.captureScreen(); } },
              { kind: "action", icon: "settings", label: tr("Settings"), shortcut: keys("Ctrl ,"), onSelect: () => setDialog("settings") },
              { kind: "action", icon: "keyboard", label: tr("Keyboard shortcuts"), shortcut: "?", onSelect: () => setDialog("shortcuts") },
              { kind: "action", icon: "info", label: tr("About DRPDF"), onSelect: () => setDialog("about") },
            ]}
          />
        </div>
      </header>
      {!focus && multipleTabs && <DocumentTabBar tabs={tabs} tabKey={tabKey} />}

      <div className="body" id="reader-panel" role={!focus && multipleTabs ? "tabpanel" : undefined}
        aria-labelledby={!focus && multipleTabs ? "selected-document-tab" : undefined}>
        {doc && (
          <Sidebar
            key={doc.pdf.loadingTask.docId}
            pdf={doc.pdf}
            page={page}
            rotation={rotation}
            onSelectPage={goTo}
            bookmarkedPages={markup.bookmarkedPages}
            onToggleBookmark={n => markupRef.current!.toggleBookmark(n)}
            draft={pageDraft}
            onDraft={setPageDraft}
            onImport={source => insertedPdfs.current.add(source)}
            onSaveDraft={download}
              onExportPages={exportPages}
            onOpenCopy={pageDraft?.copy ? () => {
              tabs.open([{ kind: "bytes", name: copyName, data: pageDraft.copy!, password: doc.password }]);
            } : undefined}
            onSelectDest={(dest) => linkRef.current!.goToDestination(dest as string)}
            tab={sidebarTab}
            onTab={setSidebarTab}
            noteCount={markup.marks.filter((m) => m.type === "highlight" || m.type === "underline").length}
            vocabCount={vocab.length}
            sentenceCount={sentences.length}
            dueCount={dueCount}
            review={
              <ReviewPanel
                words={vocab}
                loading={collectionLoading}
                onChange={() => void reloadCollections()}
                onReveal={revealWord}
              />
            }
            vocabulary={
              <VocabularyPanel
                words={vocab}
                loading={collectionLoading}
                onRemove={(id) => void removeWord(id).then(reloadCollections)}
                onReveal={revealWord}
                onExportCsv={exportVocabCsv}
                onExportAnki={exportAnki}
                onImportCsv={() => csvFile.current?.click()}
              />
            }
            sentences={
              <SentencesPanel
                sentences={sentences}
                loading={collectionLoading}
                onRemove={(id) => void removeSentence(id).then(reloadCollections)}
                onReveal={revealSentence}
                onExportCsv={exportSentencesCsv}
              />
            }
            notes={
              <NotesPanel
                key={notesGeneration}
                state={markup}
                onExport={exportNotes}
                persisted={persistRef.current}
                onReveal={(id) => markupRef.current!.reveal(id)}
                onNote={(id, note) => markupRef.current!.setNote(id, note)}
                onRemove={(id) => markupRef.current!.remove(id)}
                onDocNote={(note) => markupRef.current!.setDocNote(note)}
                onAsk={(mark: Mark) => askAbout(mark.text, mark.page + 1)}
              />
            }
          />
        )}
        {/* M10: stay mounted for the whole side-dock session. Unmounting or collapsing this
            column changed the stage width and reflowed the PDF on every click. */}
        {doc && !focus && cardDock === "side" && translationOpen && (
          <aside className="translation-panel" aria-label={tr("Translation panel")}>
            {wordLookup ? (
              <WordCard
                docked
                word={wordLookup.word}
                entry={wordLookup.entry}
                loading={wordLookup.loading}
                error={wordLookup.error}
                anchor={{ x: wordLookup.x, top: wordLookup.top, bottom: wordLookup.bottom }}
                stageWidth={stageWidth}
                onClose={dismissWord}
                onSave={wordLookup.entry ? () => saveWord(wordLookup.entry!) : undefined}
                saved={vocab.some(v => v.word === wordLookup.word.toLowerCase())}
                onSpeak={() => pdfSpeech.speakWord(wordLookup.entry?.word || wordLookup.word)}
              />
            ) : sentenceCard ? (
              <SentenceCard
                source={sentenceCard.source}
                result={sentenceCard.result}
                loading={sentenceCard.loading}
                aiTranslation={sentenceCard.aiTranslation}
                aiLoading={sentenceCard.aiLoading}
                aiError={sentenceCard.aiError}
                aiReady={sentenceCard.aiReady}
                onAiTranslate={() => void runAiTranslation(sentenceCard!.source)}
                onOpenAiSettings={() => setDialog("ai-settings")}
                structure={sentenceCard.structure}
                structureLoading={sentenceCard.structureLoading}
                structureError={sentenceCard.structureError}
                onAnalyze={() => void runAiStructure(sentenceCard!.source)}
                onClose={dismissTranslation}
                onSave={saveSentence}
              />
            ) : (
              <div className="translation-empty" role="status">
                <Icon name="book" size={22} />
                <strong>{tr("Sentence translation")}</strong>
                <p>{tr("Click a word or select a passage to translate it here.")}</p>
                <span>{tr("This panel stays open while you read.")}</span>
              </div>
            )}
          </aside>
        )}

        <main className="stage">
          <div ref={containerRef} className="viewer-container" tabIndex={-1}
            onInput={event => {
              // Form values live in the PDF until a copy is saved. Folio only auto-saves its own markup.
              if ((event.target as HTMLElement).closest(".annotationLayer :is(input, textarea, select)")) markDirty();
            }}>
            <div ref={innerRef} className="pdfViewer" />
          </div>
          {contentEditing && doc && <ContentEditor key={doc.pdf.loadingTask.docId} ref={contentRef} nextSelection={nextSelection} pdf={doc.pdf} viewer={viewerRef.current!} bus={busRef.current!}
            imageDraft={imageDraft} setImageDraft={setImageDraft} onDirty={setEditorDirty} snapshot={async () => {
              if (doc.password || await doc.pdf.getPermissions() || (await doc.pdf.getSignatures())?.length) throw new Error("Editing requires an unsigned, unencrypted PDF.");
              const copy = await currentBytes(doc, []);
              if (!copy || docRef.current !== doc) throw new Error("The document changed. Try again.");
              return copy.bytes;
            }} apply={async (bytes, change) => docRef.current === doc && !!await openBytes(doc.name, bytes, undefined, opening.current!.signal, undefined, { doc, change })} />}
          {doc && <div className="page-text-status" role="status">{textStatus}{textStatus?.startsWith("Text unavailable") && <button onClick={() => pageOcrRef.current?.retry()}>Try again</button>}</div>}

          {doc && searchOpen && (
            <>
              <SearchBar result={find} recognizing={ocrPhase === "running"} onFind={runFind} onClose={closeSearch} />
              <SearchResults pdf={doc.pdf} controller={findRef.current!} bus={busRef.current!} onSelect={goTo} />
            </>
          )}

          {doc && !contentEditing && PALETTE[tool] && (
            <div className="color-pill" role="toolbar" aria-label={tr("Annotation options")}>
              {tool === "ink" && (
                <select className="draw-tool" aria-label={tr("Drawing tool")} value={drawTool}
                  onChange={e => setDrawTool(e.target.value as typeof drawTool)}>
                  {["Pen", "Rectangle", "Oval", "Arrow"].map(name => <option key={name}>{tr(name)}</option>)}
                </select>
              )}
              {tool === "ink" && drawTool === "Pen" && (
                <select className="draw-tool" aria-label={tr("Pen width")} title={tr("Pen width")} defaultValue={markupRef.current?.penWidth ?? 1}
                  onChange={e => markupRef.current?.setPenWidth(Number(e.target.value))}>
                  <option value={1}>{tr("Thin")}</option>
                  <option value={3}>{tr("Medium")}</option>
                  <option value={6}>{tr("Thick")}</option>
                </select>
              )}
              <div className="color-options" role="radiogroup" aria-label={tr("Color")}>
                {PALETTE[tool]!.map((c) => (
                  <button
                    key={c.hex}
                    className={colors[tool] === c.hex ? "on" : ""}
                    style={{ "--swatch": c.hex } as React.CSSProperties}
                    onClick={() => chooseColor(c.hex)}
                    title={c.name}
                    role="radio"
                    aria-checked={colors[tool] === c.hex}
                  />
                ))}
              </div>
              <span className="divider" />
              <button className="pill-btn" onClick={() => busRef.current!.dispatch("editingaction", { source: null, name: "undo" })} title={keys(tr("Undo (Ctrl+Z)"))}>
                <Icon name="undo" size={16} />
              </button>
              <button className="pill-done" onClick={() => chooseTool("select")}>{tr("Done")}</button>
            </div>
          )}

          {doc && (
            <div className="pill" role="toolbar" aria-label={tr("Navigation")}>
              <button className="pill-btn" onClick={() => goTo(page - 1)} disabled={page <= 1} title={tr("Previous page")}>
                <Icon name="chevronUp" size={17} />
              </button>
              <form
                className="page-field"
                onSubmit={(e) => {
                  e.preventDefault();
                  const n = parseInt(pageInput, 10);
                  if (Number.isFinite(n)) goTo(n);
                  else setPageInput(String(page));
                  (document.activeElement as HTMLElement)?.blur();
                }}
              >
                <input
                  value={pageInput}
                  onChange={(e) => setPageInput(e.target.value.replace(/\D/g, ""))}
                  onFocus={(e) => e.target.select()}
                  onBlur={() => setPageInput(String(pageRef.current))}
                  style={{ width: `calc(${Math.max(2, String(numPages).length)}ch + 22px)` }}
                  aria-label={tr("Page number")}
                />
                <span className="page-total">{tr("of")} {numPages}</span>
              </form>
              <button className="pill-btn" onClick={() => goTo(page + 1)} disabled={page >= numPages} title={tr("Next page")}>
                <Icon name="chevronDown" size={17} />
              </button>
              <span className="divider" />
              <button className="pill-btn" onClick={() => zoom(-1)} title={keys("Zoom out (Ctrl −)")}>
                <Icon name="minus" size={17} />
              </button>
              <ZoomMenu scale={scale} onPick={setScaleValue} spread={spread} onToggleSpread={toggleSpread} />
              <button className="pill-btn" onClick={() => zoom(1)} title={keys("Zoom in (Ctrl +)")}>
                <Icon name="plus" size={17} />
              </button>
              <span className="divider wide-only" />
              <button className="pill-btn wide-only" onClick={rotate} title="Rotate (R)">
                <Icon name="rotate" size={17} />
              </button>
            </div>
          )}

          {/* M10: side-dock translates the selection straight into the left panel; the
              floating toolbar would reintroduce the "pop up then collapse" flicker. */}
          {selection && !noteBox && !highlightMenu && cardDock !== "side" && (
            <SelectionPopover
              key={`${selection.page}:${selection.top}:${selection.text.slice(0, 40)}`}
              info={selection}
              stageWidth={stageWidth}
              colors={HIGHLIGHTS}
              current={highlightColor}
              underlineColors={UNDERLINES}
              underlineCurrent={underlineColor}
              onHighlight={(hex, note) => void quickHighlight(hex, note)}
              onUnderline={(hex, note) => void quickUnderline(hex, note)}
              onTranslate={() => { translateSelection(selection); dismissSelection(); }}
              onAsk={() => { setPinned(null); askAbout(selection.text, selection.page); }}
              onPin={() => setPinned(selection)}
              onDismiss={dismissSelection}
            />
          )}
          {wordLookup && !sentenceCard && !noteBox && !highlightMenu && cardDock !== "side" && (
            <WordCard
              word={wordLookup.word}
              entry={wordLookup.entry}
              loading={wordLookup.loading}
              error={wordLookup.error}
              anchor={{ x: wordLookup.x, top: wordLookup.top, bottom: wordLookup.bottom }}
              stageWidth={stageWidth}
              onClose={dismissWord}
              onSave={wordLookup.entry ? () => saveWord(wordLookup.entry!) : undefined}
              saved={vocab.some(v => v.word === wordLookup.word.toLowerCase())}
              onSpeak={() => pdfSpeech.speakWord(wordLookup.entry?.word || wordLookup.word)}
            />
          )}
          {/* M11: float mode previously updated sentenceCard but rendered it only in the
              side column, so the floating "译" button looked dead. Show the same card over
              the page, anchored to the selection that produced it. */}
          {sentenceCard && doc && !focus && cardDock !== "side" && (
            <SentenceCard
              source={sentenceCard.source}
              result={sentenceCard.result}
              loading={sentenceCard.loading}
              aiTranslation={sentenceCard.aiTranslation}
              aiLoading={sentenceCard.aiLoading}
              aiError={sentenceCard.aiError}
              aiReady={sentenceCard.aiReady}
              onAiTranslate={() => void runAiTranslation(sentenceCard!.source)}
              onOpenAiSettings={() => setDialog("ai-settings")}
              structure={sentenceCard.structure}
              structureLoading={sentenceCard.structureLoading}
              structureError={sentenceCard.structureError}
              onAnalyze={() => void runAiStructure(sentenceCard!.source)}
              onClose={dismissTranslation}
              onSave={saveSentence}
              anchor={sentenceCard.anchor}
              stageWidth={stageWidth}
            />
          )}
          {imageMenu && (
            <ImageMenu
              x={imageMenu.x}
              y={imageMenu.y}
              stageWidth={stageWidth}
              href={imageMenu.target.href}
              onView={() => { setImageView(imageMenu.target); setImageMenu(null); }}
              onOpen={() => { window.open(imageMenu.target.href!, "_blank", "noopener"); setImageMenu(null); }}
            />
          )}
          {highlightMenu && menuMark && !noteBox && (
            <HighlightMenu
              rect={highlightMenu.rect}
              stageWidth={stageWidth}
              colors={HIGHLIGHTS}
              current={menuMark.color}
              hasNote={!!menuMark.note}
              onRecolor={(hex) => markupRef.current!.recolor(menuMark.id, hex)}
              onNote={() => {
                const r = highlightMenu.rect;
                setNoteBox({ markId: menuMark.id, anchor: { x: (r.left + r.right) / 2, top: r.top, bottom: r.bottom }, quote: menuMark.text, initial: menuMark.note });
                setHighlightMenu(null);
              }}
              onAsk={() => { askAbout(menuMark.text, menuMark.page + 1); setHighlightMenu(null); }}
              onRemove={() => removeHighlight(menuMark.id)}
            />
          )}
          {noteBox && (
            <NoteBox
              key={noteBox.markId}
              anchor={noteBox.anchor}
              stageWidth={stageWidth}
              quote={noteBox.quote}
              initial={noteBox.initial}
              onSave={(note) => markupRef.current!.setNote(noteBox.markId, note)}
              onClose={() => setNoteBox(null)}
            />
          )}

          {focus && (
            <button className="exit-focus" onClick={toggleFocus} title={tr("Exit focus mode")}>
              <kbd>Esc</kbd>{tr(" to exit focus mode")}
            </button>
          )}
        </main>

        {doc && historyOpen && !focus && <VersionHistoryPanel key={doc.sourceId ?? doc.id} id={doc.sourceId ?? doc.id}
          allowed={doc.historyAllowed} active={active}
          pending={changesForCopy(doc, dirty || markup.marks.some(mark => !keptOrganized || keptOrganized.has(mark.page)), organized)}
          canOpen={id => !tabs.all.some(t => t.contentId === id && t.dirty)}
          onOpen={(v, blob) => tabs.open([{ kind: "blob", name: v.name, blob }])}
          onDownload={(v, blob) => saveBlob(blob, v.name.replace(/\.pdf$/i, "") + ` (v${v.number}).pdf`)}
          onClose={() => setHistoryOpen(false)} />}
        {doc && aiOpen && !focus && (
          <AiPanel
            key={`${doc.sourceId ?? doc.id}:${doc.password ? 0 : chatGeneration}`}
            pdf={doc.pdf}
            docId={doc.sourceId ?? doc.id}
            persist={!doc.password}
            docName={doc.name}
            context={aiContext}
            onClearContext={() => setAiContext(null)}
            onGoToPage={goTo}
            onSettings={() => setDialog("ai-settings")}
            onClose={() => setAiOpen(false)}
          />
        )}
      </div>

      {!doc && view === "drafts" && <DraftStudio active={active} onBack={() => setView("reader")} />}
      {!doc && view === "reader" && <Welcome active={active} onPick={pickFile} onOpenUrl={() => openUrlDialog()} onOpenRecent={file => tabs.open([{ kind: "blob", name: file.name, blob: file.data, recentId: file.id }])}
        onSample={() => tabs.open([{ kind: "sample", name: "DRPDF sample.pdf" }])} onOpenDrafts={() => setView("drafts")} loading={loading} />}

      {loading && doc && <div className="loading-bar" />}


      {dragging && (
        <div className="drop-overlay">
          <div className="drop-card">
            <Icon name="upload" size={30} />
            <p>{tr("Drop a PDF or link to open")}</p>
          </div>
        </div>
      )}

      {pending && (
        <PasswordDialog
          name={pending.name}
          error={pending.error}
          onSubmit={(pw) => openBytes(pending.name, pending.data, pw)}
          onCancel={() => { setPending(null); tabs.failed(tabKey); }}
        />
      )}
      {dialog === "info" && doc && <InfoDialog key={doc.pdf.loadingTask.docId} pdf={doc.pdf} name={doc.name} size={doc.size} onClose={() => setDialog(null)} />}
      {printCopy && <PrintDialog pdf={printCopy.pdf} currentPage={printCopy.page} name={printCopy.name}
        onPrint={() => { printPdfBytes(printCopy.bytes); setPrintCopy(null); }} onClose={() => setPrintCopy(null)} />}
      {dialog === "shortcuts" && <ShortcutsDialog onClose={() => setDialog(null)} />}
      {dialog === "about" && <AboutDialog onClose={() => setDialog(null)} onOpenVersionHistory={() => setDialog("custom-changelog")} />}
      {(dialog === "settings" || dialog === "ai-settings") && <SettingsDialog initialSection={dialog === "ai-settings" ? "Ask AI" : "General"}
        theme={theme} onTheme={setThemeTo} bgTheme={bgTheme} onBgTheme={setBgThemeTo}
        cardDock={cardDock} onCardDock={setCardDockTo}
        night={night} onNight={setNightTo}
        scanLanguages={scanLanguages} onScanLanguages={next => {
          setScanLanguages(next);
          try { localStorage.setItem("folio:scan-language", next.join("+")); }
          catch { flash(tr("Scan languages changed, but couldn't save the preference.")); }
        }}
        wheelPaging={wheelPaging} onWheelPaging={(next) => {
          setWheelPaging(next);
          try { localStorage.setItem("folio:wheel-paging", next ? "1" : "0"); }
          catch { flash(tr("Page scrolling changed, but couldn't save the preference.")); }
        }}
        onOpenChangelog={() => setDialog("changelog")}
        onBackup={backupAll}
        onRestore={() => backupFile.current?.click()}
        onClose={() => setDialog(null)} />}
      {/* Closing goes back to Settings, where the version history is opened from. */}
      {dialog === "changelog" && <CustomChangelogDialog onClose={() => setDialog("settings")} />}
      {dialog === "custom-changelog" && <CustomChangelogDialog onClose={() => setDialog("about")} />}
      {dialog === "upgrade" && <ChangelogDialog upgradeNotes={upgradeNotes} onClose={() => setDialog(null)} />}
      {doc && imageView && <ImageViewer pdf={doc.pdf} target={imageView} onClose={() => setImageView(null)} />}
      {dialog === "url" && <OpenUrlDialog key={linkDraft} initial={linkDraft} onClose={() => setDialog(null)} onSubmit={(url) => { setDialog(null); tabs.open([{ kind: "url", name: new URL(url).hostname, url }]); }} />}
      {active && doc && !contentEditing && tool === "select" && !dialog && !signing && !imageView && !pending && viewerRef.current && busRef.current &&
        <SignatureFields key={doc.id} pdf={doc.pdf} viewer={viewerRef.current} bus={busRef.current}
          stampRects={stampRects} placing={!!pendingStamp} onSign={addSignature}
          onCapture={(pageNumber, field) => setSigning({ page: pageNumber, field })} />}
      {doc && signing && <SignatureDialog key={doc.id + ":" + signing.page} pdf={doc.pdf} pageNumber={signing.page}
        targets={signing.field ? [signing.field] : signatureTargets} onClose={() => setSigning(null)}
        onApprove={(image, rect, name) => addSignature(signing.page, image, rect, name)} />}
      {active && doc && !contentEditing && tool === "select" && !signing && !dialog && signatureTargets.length > 0 && !dismissedSignaturePages.includes(page) &&
        ((signatureTargets.length === 1 && signatureTargets[0].kind === "field") || signatureTargets.some(target => target.kind === "label")) &&
        <SignatureSuggestion key={doc.id + ":" + page + ":" + signatureTargets.length} targets={signatureTargets} page={page} placing={!!pendingStamp} onSign={(image, rect) => addSignature(page, image, rect)}
          onReview={startSigning} onDismiss={dismissSignatureSuggestion} />}

      {updateVersion && (
        <div className="update-card" role="status">
          <div>
            <strong>DRPDF {updateVersion} is ready</strong>
            <span>Restart to update. Installation on close follows your auto-update setting.</span>
          </div>
          <button
            className="btn primary"
            onClick={() => {
              window.folioDesktop?.installUpdate();
            }}
          >
            Restart
          </button>
          <button className="pill-btn" onClick={() => setUpdateVersion(null)} aria-label="Later" title="Later">
            <Icon name="close" size={15} />
          </button>
        </div>
      )}

      {/* M4: hidden file pickers for CSV import and JSON backup restore. */}
      <input hidden ref={csvFile} type="file" accept=".csv,text/csv" aria-label="Import vocabulary CSV" onChange={onCsvChosen} />
      <input hidden ref={backupFile} type="file" accept=".json,application/json" aria-label="Restore backup JSON" onChange={onBackupChosen} />
      {active && doc && backHint && !toast && !error && !dialog && !pending && !signing && !imageView && !printCopy &&
        <div role="status"><button type="button" ref={backHintButton} className="toast link-return" onBlur={() => setBackHint(null)}
          onClick={() => navigationRef.current?.back()}><Icon name="chevronLeft" size={15} />{backHint}</button></div>}
      {(toast || error) && (
        <div className={`toast ${error ? "error" : ""}`} onClick={() => setError(null)}>
          {error ?? toast}
        </div>
      )}
    </div>
  );
}

function IconButton({ icon, label, onClick, active }: { icon: IconName; label: string; onClick: () => void; active?: boolean }) {
  return (
    <button className={`icon-btn ${active ? "on" : ""}`} onClick={onClick} title={label} aria-label={label} aria-pressed={active}>
      <Icon name={icon} />
    </button>
  );
}

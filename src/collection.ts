// M2 collection storage: vocabulary (生词本) and sentences (句库).
//
// Kept in the same IndexedDB database as notes/recent so M2 adds no new dependency and stays
// fully offline. All reads/writes go through recent.ts's `tx` helper, which reuses one connection.
// Document id is Folio's content hash, so a collection entry stays linked to its source PDF.

import { openFolioDatabase, tx, VOCABULARY, SENTENCES } from "./recent";
import type { WordCardData, SentenceTranslation } from "./dictionary";

export interface VocabEntry {
  id: string;              // crypto.randomUUID
  word: string;            // lowercased lookup key, unique
  display: string;         // original surface form as looked up
  phonetic: string;
  pos: string;
  meaning: string;         // Chinese translation (first senses)
  definition: string;      // English definition, optional
  example: string;         // example sentence, if the dictionary provided one
  docId: string;           // source document content hash (may be "" for manual adds)
  docName: string;         // friendly file name for display
  page: number;            // 1-based page number (0 = unknown)
  context: string;         // the sentence the word was looked up in
  tags: string[];
  mastery: number;         // 0..5 legacy ease proxy; kept for backward compatibility
  reviewCount: number;     // total reviews (mirrors fsrsReps, kept for FR-18 display)
  nextReview: number | null; // epoch ms of next due date (FSRS card.due)
  // M3 FR-20: persisted FSRS-6 memory state (see fsrs.ts). All optional at read time
  // so M2 records without these fields are treated as new cards — no migration needed.
  fsrsState?: number;        // ts-fsrs State: 0 New, 1 Learning, 2 Review, 3 Relearning
  fsrsStability?: number;
  fsrsDifficulty?: number;
  fsrsElapsedDays?: number;
  fsrsScheduledDays?: number;
  fsrsReps?: number;
  fsrsLapses?: number;
  fsrsLearningSteps?: number;
  fsrsLastReview?: number | null; // epoch ms
  createdAt: number;
  updatedAt: number;
}

export interface SentenceEntry {
  id: string;
  sourceText: string;
  translation: string;
  docId: string;
  docName: string;
  page: number;            // 1-based
  bbox: number[] | null;   // [x, y, w, h] in PDF user space (unrotated), or null
  /** FR-15: id of the underline annotation created when saving, used for reveal-on-jump. */
  markId: string | null;
  words: string[];         // vocabulary words extracted from the sentence
  createdAt: number;
}

const newId = () => (globalThis.crypto?.randomUUID?.() ?? `id-${Date.now()}-${Math.random().toString(36).slice(2)}`);
const norm = (word: string) => word.trim().toLowerCase().replace(/[^a-z'-]/g, "");

// ── Vocabulary ────────────────────────────────────────────────────────

/** Add a word. Returns { entry, duplicate }: duplicates are NOT inserted twice. */
export async function addWord(
  data: WordCardData,
  source: { docId?: string; docName?: string; page?: number; context?: string },
): Promise<{ entry: VocabEntry; duplicate: boolean }> {
  const word = norm(data.word || data.entry);
  if (!word) throw new Error("Empty word");
  const db = await openFolioDatabase();
  const now = Date.now();

  return new Promise((resolve, reject) => {
    const transaction = db.transaction(VOCABULARY, "readwrite");
    const store = transaction.objectStore(VOCABULARY);
    const index = store.index("byWord");
    const found = index.get(word);

    found.onsuccess = () => {
      const existing = found.result as VocabEntry | undefined;
      if (existing) {
        // FR-17: a repeated word keeps one record but updates its source/context and meaning.
        const updated: VocabEntry = {
          ...existing,
          meaning: data.translation || existing.meaning,
          definition: data.definition || existing.definition,
          phonetic: data.phonetic || existing.phonetic,
          pos: data.pos || existing.pos,
          docId: source.docId || existing.docId,
          docName: source.docName || existing.docName,
          page: source.page || existing.page,
          context: source.context || existing.context,
          updatedAt: now,
        };
        store.put(updated);
        resolve({ entry: updated, duplicate: true });
        return;
      }
      const entry: VocabEntry = {
        id: newId(),
        word,
        display: data.word || word,
        phonetic: data.phonetic || "",
        pos: data.pos || "",
        meaning: data.translation || data.definition || "",
        definition: data.definition || "",
        example: "",
        docId: source.docId || "",
        docName: source.docName || "",
        page: source.page || 0,
        context: source.context || "",
        tags: [],
        mastery: 0,
        reviewCount: 0,
        nextReview: null,
        createdAt: now,
        updatedAt: now,
      };
      store.put(entry);
      resolve({ entry, duplicate: false });
    };
    found.onerror = () => reject(found.error);
    transaction.onabort = () => reject(transaction.error);
  });
}

export function listWords(): Promise<VocabEntry[]> {
  return tx("readonly", s => s.getAll() as IDBRequest<VocabEntry[]>, VOCABULARY)
    .then(rows => rows.sort((a, b) => b.createdAt - a.createdAt));
}

export function getWord(word: string): Promise<VocabEntry | null> {
  return tx("readonly", s => s.index("byWord").get(norm(word)) as IDBRequest<VocabEntry | undefined>, VOCABULARY)
    .then(row => row ?? null);
}

export function removeWord(id: string): Promise<void> {
  return tx("readwrite", s => s.delete(id) as IDBRequest<undefined>, VOCABULARY).then(() => undefined);
}

export function countWords(): Promise<number> {
  return tx("readonly", s => s.count(), VOCABULARY);
}

/** Update review metadata. M3 FSRS writes full card state here; reviewCount mirrors
 * fsrsReps so FR-18's count display stays accurate without a separate query. */
export type WordReviewPatch = Partial<Pick<VocabEntry,
  "mastery" | "reviewCount" | "nextReview" | "tags" | "example" |
  "fsrsState" | "fsrsStability" | "fsrsDifficulty" | "fsrsElapsedDays" |
  "fsrsScheduledDays" | "fsrsReps" | "fsrsLapses" | "fsrsLearningSteps" | "fsrsLastReview"
>>;

export async function updateWord(id: string, patch: WordReviewPatch): Promise<void> {
  const db = await openFolioDatabase();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(VOCABULARY, "readwrite");
    const store = transaction.objectStore(VOCABULARY);
    const get = store.get(id);
    get.onsuccess = () => {
      const row = get.result as VocabEntry | undefined;
      if (row) {
        const merged = { ...row, ...patch, updatedAt: Date.now() };
        if (patch.fsrsReps != null) merged.reviewCount = patch.fsrsReps;
        if (patch.fsrsState != null) merged.mastery = Math.min(5, Math.max(0, Math.round(patch.fsrsState / 0.6)));
        store.put(merged);
      }
    };
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error);
  });
}

// ── Sentences ─────────────────────────────────────────────────────────

export async function addSentence(
  data: SentenceTranslation,
  source: { docId?: string; docName?: string; page?: number; bbox?: number[] | null; markId?: string | null },
): Promise<SentenceEntry> {
  const entry: SentenceEntry = {
    id: newId(),
    sourceText: (data.text || "").trim(),
    translation: data.translation || "",
    docId: source.docId || "",
    docName: source.docName || "",
    page: source.page || 0,
    bbox: source.bbox ?? null,
    markId: source.markId ?? null,
    words: [...new Set((data.glosses || []).map(g => norm(g.word)).filter(Boolean))],
    createdAt: Date.now(),
  };
  await tx("readwrite", s => s.put(entry) as IDBRequest<IDBValidKey>, SENTENCES);
  return entry;
}

export function listSentences(): Promise<SentenceEntry[]> {
  return tx("readonly", s => s.getAll() as IDBRequest<SentenceEntry[]>, SENTENCES)
    .then(rows => rows.sort((a, b) => b.createdAt - a.createdAt));
}

export function getSentence(id: string): Promise<SentenceEntry | null> {
  return tx("readonly", s => s.get(id) as IDBRequest<SentenceEntry | undefined>, SENTENCES)
    .then(row => row ?? null);
}

export function removeSentence(id: string): Promise<void> {
  return tx("readwrite", s => s.delete(id) as IDBRequest<undefined>, SENTENCES).then(() => undefined);
}

export function countSentences(): Promise<number> {
  return tx("readonly", s => s.count(), SENTENCES);
}

/** Clear all collection data (used by Settings → clear stored data). */
export async function clearCollection(): Promise<void> {
  await Promise.all([
    tx("readwrite", s => s.clear() as IDBRequest<undefined>, VOCABULARY),
    tx("readwrite", s => s.clear() as IDBRequest<undefined>, SENTENCES),
  ]);
}

// ── M4: bulk writes for import / backup restore ────────────────────────

/** Insert complete entries in one transaction, preserving their fields (used by CSV import). */
export function putWords(entries: VocabEntry[]): Promise<void> {
  if (!entries.length) return Promise.resolve();
  return openFolioDatabase().then(db => new Promise<void>((resolve, reject) => {
    const transaction = db.transaction(VOCABULARY, "readwrite");
    const store = transaction.objectStore(VOCABULARY);
    for (const entry of entries) store.put(entry);
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error);
  }));
}

export function putSentences(entries: SentenceEntry[]): Promise<void> {
  if (!entries.length) return Promise.resolve();
  return openFolioDatabase().then(db => new Promise<void>((resolve, reject) => {
    const transaction = db.transaction(SENTENCES, "readwrite");
    const store = transaction.objectStore(SENTENCES);
    for (const entry of entries) store.put(entry);
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error);
  }));
}

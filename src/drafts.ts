// S7 Draft Studio storage (FR-42 ~ FR-49).
// Same IndexedDB database as the reader, but four dedicated stores so a draft and all of
// its derived data can be deleted atomically without touching PDFs or collections.

import { openFolioDatabase, tx, DRAFTS, DRAFT_IMAGES, DRAFT_CHECKS, DRAFT_SCORES } from "./recent";

export interface Draft {
  id: string;
  title: string;
  body: string;
  createdAt: number;
  updatedAt: number;
}

export interface DraftImage {
  id: string;
  draftId: string;
  sourceType: "local" | "url";
  /** Set for sourceType="url"; never downloaded into the local database. */
  url?: string;
  /** Set for sourceType="local"; stored as a Blob instead of inline base64. */
  blobRef?: Blob;
  mime?: string;
  caption: string;
  width: number;   // percent, 40..100
  height: number;  // natural pixel height, informational
  createdAt: number;
}

export type DraftCheckType = "structure" | "word" | "grammar" | "spelling" | "tense";

export interface DraftCheck {
  id: string;
  draftId: string;
  sentence: string;
  type: DraftCheckType;
  suggestion: string;
  createdAt: number;
}

export interface DraftScore {
  id: string;
  draftId: string;
  wordCount: number;
  sentenceCount: number;
  paragraphCount: number;
  structureScore: number;
  wordScore: number;
  grammarScore: number;
  lengthScore: number;
  totalScore: number;
  comment: string;
  createdAt: number;
}

const newId = () => (globalThis.crypto?.randomUUID?.() ?? `draft-${Date.now()}-${Math.random().toString(36).slice(2)}`);
const byNewest = <T extends { updatedAt?: number; createdAt?: number }>(a: T, b: T) => (b.updatedAt ?? b.createdAt ?? 0) - (a.updatedAt ?? a.createdAt ?? 0);

// ── Drafts ────────────────────────────────────────────────────────────

export async function listDrafts(): Promise<Draft[]> {
  const all = await tx("readonly", (s) => s.getAll() as IDBRequest<Draft[]>, DRAFTS);
  return all.sort(byNewest);
}

export async function getDraft(id: string): Promise<Draft | null> {
  return (await tx("readonly", (s) => s.get(id) as IDBRequest<Draft | undefined>, DRAFTS)) ?? null;
}

export async function createDraft(title = "Untitled draft", body = ""): Promise<Draft> {
  const now = Date.now();
  const draft: Draft = { id: newId(), title, body, createdAt: now, updatedAt: now };
  await tx("readwrite", (s) => s.put(draft), DRAFTS);
  return draft;
}

export async function updateDraft(draft: Draft): Promise<Draft> {
  const next = { ...draft, updatedAt: Date.now() };
  await tx("readwrite", (s) => s.put(next), DRAFTS);
  return next;
}

/** Remove one draft and every child row in a single transaction. */
export async function deleteDraft(id: string): Promise<void> {
  const db = await openFolioDatabase();
  await new Promise<void>((resolve, reject) => {
    const transaction = db.transaction([DRAFTS, DRAFT_IMAGES, DRAFT_CHECKS, DRAFT_SCORES], "readwrite");
    transaction.objectStore(DRAFTS).delete(id);
    for (const name of [DRAFT_IMAGES, DRAFT_CHECKS, DRAFT_SCORES]) {
      const store = transaction.objectStore(name);
      const request = store.index("byDraft").getAllKeys(IDBKeyRange.only(id));
      request.onsuccess = () => {
        for (const key of request.result) store.delete(key);
      };
    }
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error);
    transaction.onerror = () => reject(transaction.error);
  });
}

// ── Images (FR-44) ────────────────────────────────────────────────────

export async function listDraftImages(draftId: string): Promise<DraftImage[]> {
  const all = await tx("readonly", (s) => s.index("byDraft").getAll(IDBKeyRange.only(draftId)) as IDBRequest<DraftImage[]>, DRAFT_IMAGES);
  return all.sort((a, b) => a.createdAt - b.createdAt);
}

export async function addDraftImage(image: Omit<DraftImage, "id" | "createdAt">): Promise<DraftImage> {
  const full: DraftImage = { ...image, id: newId(), createdAt: Date.now() };
  await tx("readwrite", (s) => s.put(full), DRAFT_IMAGES);
  return full;
}

export async function updateDraftImage(image: DraftImage): Promise<void> {
  await tx("readwrite", (s) => s.put(image), DRAFT_IMAGES);
}

export async function deleteDraftImage(id: string): Promise<void> {
  await tx("readwrite", (s) => s.delete(id), DRAFT_IMAGES);
}

// ── AI checks / scores (FR-45, FR-46, FR-49) ──────────────────────────

export async function listDraftChecks(draftId: string): Promise<DraftCheck[]> {
  const all = await tx("readonly", (s) => s.index("byDraft").getAll(IDBKeyRange.only(draftId)) as IDBRequest<DraftCheck[]>, DRAFT_CHECKS);
  return all.sort((a, b) => a.createdAt - b.createdAt);
}

export async function saveDraftChecks(draftId: string, checks: Omit<DraftCheck, "id" | "draftId" | "createdAt">[]): Promise<DraftCheck[]> {
  const db = await openFolioDatabase();
  const now = Date.now();
  const rows: DraftCheck[] = checks.map((c, i) => ({ ...c, id: `${newId()}-${i}`, draftId, createdAt: now + i }));
  await new Promise<void>((resolve, reject) => {
    const transaction = db.transaction(DRAFT_CHECKS, "readwrite");
    const store = transaction.objectStore(DRAFT_CHECKS);
    const old = store.index("byDraft").getAllKeys(IDBKeyRange.only(draftId));
    old.onsuccess = () => {
      for (const key of old.result) store.delete(key);
      for (const row of rows) store.put(row);
    };
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error);
  });
  return rows;
}

export async function listDraftScores(draftId: string): Promise<DraftScore[]> {
  const all = await tx("readonly", (s) => s.index("byDraft").getAll(IDBKeyRange.only(draftId)) as IDBRequest<DraftScore[]>, DRAFT_SCORES);
  return all.sort((a, b) => b.createdAt - a.createdAt);
}

export async function saveDraftScore(score: Omit<DraftScore, "id" | "createdAt">): Promise<DraftScore> {
  const full: DraftScore = { ...score, id: newId(), createdAt: Date.now() };
  await tx("readwrite", (s) => s.put(full), DRAFT_SCORES);
  return full;
}

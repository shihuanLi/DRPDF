import { IDBFactory, IDBKeyRange } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

async function freshReview() {
  vi.resetModules();
  vi.stubGlobal("indexedDB", new IDBFactory());
  vi.stubGlobal("IDBKeyRange", IDBKeyRange);
  const storage = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => { storage.set(k, v); },
  });
  const collection = await import("./collection");
  const review = await import("./review");
  return { collection, review };
}

const card = (word: string) => ({
  word, entry: word, lemma: word, phonetic: "/t/", definition: "",
  translation: "n. 测试", pos: "n.", collins: "", oxford: "", tag: "", exchange: "",
  frequency: null, level: null, via: "direct" as const,
});
const NOW = new Date("2026-12-12T10:00:00.000Z");
const day = 86_400_000;

beforeEach(() => vi.unstubAllGlobals());
afterEach(() => vi.unstubAllGlobals());

describe("review engine (FR-20)", () => {
  it("a newly added word is in the due queue and counted as 今日待复习", async () => {
    const { collection, review } = await freshReview();
    await collection.addWord(card("register"), { docName: "manual.pdf", page: 3 });
    expect(await review.countDueWords(NOW.getTime())).toBe(1);
    const queue = await review.listDueWords(NOW.getTime());
    expect(queue.map(w => w.word)).toEqual(["register"]);
  });

  it("grading 不认识 (Again) keeps the word due shortly after — T-12 next-day still appears", async () => {
    const { collection, review } = await freshReview();
    const { entry } = await collection.addWord(card("buffer"), {});
    const session = new review.ReviewSession(await review.listDueWords(NOW.getTime()));
    const result = await session.rateCurrent("again", NOW);
    expect(result?.outcome.grade).toBe("again");
    expect(result?.entry.fsrsReps).toBe(1);
    expect(result?.entry.fsrsLastReview).toBe(NOW.getTime());
    // Learning step: due minutes later, so still due the next day.
    const nextDay = NOW.getTime() + day;
    expect((await review.listDueWords(nextDay)).some(w => w.id === entry.id)).toBe(true);
  });

  it("grading 认识 (Good) on a mature card pushes nextReview into the future and removes it from the queue", async () => {
    const { collection, review } = await freshReview();
    const { entry } = await collection.addWord(card("kernel"), {});
    // Make it a mature review card (stability 20d, last reviewed 30d ago) so Good yields a long interval.
    await collection.updateWord(entry.id, {
      fsrsState: 2, fsrsReps: 5, fsrsStability: 20, fsrsDifficulty: 5,
      fsrsLastReview: NOW.getTime() - 30 * day, nextReview: NOW.getTime(),
    });
    const mature = (await collection.getWord("kernel"))!;
    const result = await review.rateWord(mature, "good", NOW);
    expect(result.outcome.nextReview).toBeGreaterThan(NOW.getTime() + day);
    expect(result.entry.nextReview).toBe(result.outcome.nextReview);
    // Not due until its interval elapses, due again afterwards.
    const later = result.outcome.nextReview - 1000;
    expect((await review.listDueWords(later)).some(w => w.id === entry.id)).toBe(false);
    expect((await review.listDueWords(result.outcome.nextReview + 1)).some(w => w.id === entry.id)).toBe(true);
  });

  it("session tracks position, graded results and per-grade counts", async () => {
    const { collection, review } = await freshReview();
    await collection.addWord(card("alpha"), {});
    await collection.addWord(card("beta"), {});
    const session = new review.ReviewSession(await review.listDueWords(NOW.getTime()));
    expect(session.total).toBe(2);
    // Queue order among same-millisecond new words is stable but UUID-based; assert
    // session mechanics, not which word happens to be first.
    const firstWord = session.current?.word;
    expect(["alpha", "beta"]).toContain(firstWord);
    await session.rateCurrent("hard", NOW);
    expect(session.position).toBe(1);
    expect(session.current?.word).not.toBe(firstWord);
    await session.rateCurrent("good", NOW);
    expect(session.done).toBe(true);
    expect(session.counts).toEqual({ again: 0, hard: 1, good: 1 });
    expect(session.graded.map(g => g.grade)).toEqual(["hard", "good"]);
  });

  it("FSRS state survives a simulated reopen (fresh modules, same IndexedDB)", async () => {
    vi.resetModules();
    const db = new IDBFactory();
    vi.stubGlobal("indexedDB", db);
    vi.stubGlobal("IDBKeyRange", IDBKeyRange);
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => { store.set(k, v); },
    });
    const c1 = await import("./collection");
    const r1 = await import("./review");
    const { entry } = await c1.addWord(card("cache"), {});
    await r1.rateWord(entry, "hard", NOW);

    // Simulate reopen: reset modules but keep the same in-memory IDB (persisted data).
    vi.resetModules();
    const c2 = await import("./collection");
    const r2 = await import("./review");
    const reopened = await c2.getWord("cache");
    expect(reopened?.fsrsReps).toBe(1);
    expect(reopened?.fsrsLastReview).toBe(NOW.getTime());
    expect(await r2.countReviewedToday(NOW.getTime())).toBe(1);
  });

  it("countReviewedToday respects calendar-day boundaries", async () => {
    const { collection, review } = await freshReview();
    const { entry } = await collection.addWord(card("gamma"), {});
    await review.rateWord(entry, "good", NOW);
    expect(await review.countReviewedToday(NOW.getTime())).toBe(1);
    expect(await review.countReviewedToday(NOW.getTime() + day)).toBe(0);
  });
});

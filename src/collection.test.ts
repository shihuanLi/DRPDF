import { IDBFactory, IDBKeyRange } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Like ocrStore.test.ts: fresh IndexedDB and freshly imported modules per test, so the
// module-level DB connection in recent.ts cannot leak state between cases.
async function freshCollection() {
  vi.resetModules();
  vi.stubGlobal("indexedDB", new IDBFactory());
  vi.stubGlobal("IDBKeyRange", IDBKeyRange);
  const storage = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => { storage.set(key, value); },
  });
  return await import("./collection");
}

const card = (word: string, translation = "n. 测试释义") => ({
  word, entry: word, lemma: word, phonetic: "/test/", definition: "",
  translation, pos: "n.", collins: "", oxford: "", tag: "", exchange: "",
  frequency: null, level: null, via: "direct" as const,
});
const sentence = (text: string) => ({
  ok: true, text, translation: "测试译文", engine: "offline-gloss",
  glosses: [{ word: "firmware", meaning: "固件" }, { word: "register", meaning: "寄存器" }],
});

beforeEach(() => vi.unstubAllGlobals());
afterEach(() => vi.unstubAllGlobals());

describe("vocabulary collection", () => {
  it("adds a word with full FR-18 fields and reads it back", async () => {
    const c = await freshCollection();
    const { entry } = await c.addWord(card("register", "n. 寄存器"), {
      docId: "doc-1", docName: "manual.pdf", page: 7, context: "the status register",
    });
    expect(entry.word).toBe("register");
    expect(entry.meaning).toBe("n. 寄存器");
    expect(entry.page).toBe(7);
    expect(entry.context).toBe("the status register");
    expect(entry.mastery).toBe(0);
    expect(entry.reviewCount).toBe(0);
    expect(await c.countWords()).toBe(1);
    expect((await c.listWords())[0].word).toBe("register");
  });

  it("T-08: adding the same word twice keeps one record and updates source", async () => {
    const c = await freshCollection();
    await c.addWord(card("buffer"), { docId: "a", docName: "a.pdf", page: 1 });
    const second = await c.addWord(card("buffer", "n. 缓冲区"), { docId: "b", docName: "b.pdf", page: 9 });
    expect(second.duplicate).toBe(true);
    expect(await c.countWords()).toBe(1);
    const row = await c.getWord("BUFFER"); // case-insensitive lookup
    expect(row?.docId).toBe("b");
    expect(row?.page).toBe(9);
    expect(row?.meaning).toBe("n. 缓冲区");
  });

  it("removes a word", async () => {
    const c = await freshCollection();
    const { entry } = await c.addWord(card("clock"), {});
    await c.removeWord(entry.id);
    expect(await c.countWords()).toBe(0);
  });

  it("updates FSRS-reserved fields", async () => {
    const c = await freshCollection();
    const { entry } = await c.addWord(card("signal"), {});
    await c.updateWord(entry.id, { mastery: 3, reviewCount: 2, nextReview: 12345 });
    const row = await c.getWord("signal");
    expect(row?.mastery).toBe(3);
    expect(row?.nextReview).toBe(12345);
  });

  it("T-09: survives an app restart (same IndexedDB, fresh module instance)", async () => {
    // Simulate one persistent DB介质 across two app sessions: keep a single IDBFactory,
    // but reset modules so recent.ts opens a brand-new connection like a real restart.
    vi.resetModules();
    const factory = new IDBFactory();
    const storage = new Map<string, string>();
    vi.stubGlobal("indexedDB", factory);
    vi.stubGlobal("IDBKeyRange", IDBKeyRange);
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => { storage.set(k, v); },
    });

    const session1 = await import("./collection");
    await session1.addWord(card("register", "n. 寄存器"), { docId: "d1", docName: "a.pdf", page: 7 });

    // "restart": fresh module + fresh connection, but the SAME factory (data still on disk)
    vi.resetModules();
    vi.stubGlobal("indexedDB", factory);
    vi.stubGlobal("IDBKeyRange", IDBKeyRange);
    const session2 = await import("./collection");
    expect(await session2.countWords()).toBe(1);
    expect((await session2.getWord("register"))?.page).toBe(7);
  });
});

describe("sentence collection", () => {
  it("saves source, translation, source document and extracted words", async () => {
    const c = await freshCollection();
    const row = await c.addSentence(sentence("The firmware reads a register."), {
      docId: "doc-1", docName: "manual.pdf", page: 7, bbox: [10, 20, 300, 14], markId: "mark-42",
    });
    expect(row.sourceText).toBe("The firmware reads a register.");
    expect(row.translation).toBe("测试译文");
    expect(row.page).toBe(7);
    expect(row.bbox).toEqual([10, 20, 300, 14]);
    expect(row.markId).toBe("mark-42");
    expect((await c.getSentence(row.id))?.markId).toBe("mark-42");
    expect(new Set(row.words)).toEqual(new Set(["firmware", "register"]));
    expect((await c.listSentences())[0].id).toBe(row.id);
  });

  it("reads one sentence and removes it", async () => {
    const c = await freshCollection();
    const row = await c.addSentence(sentence("A test sentence."), {});
    expect((await c.getSentence(row.id))?.sourceText).toBe("A test sentence.");
    await c.removeSentence(row.id);
    expect(await c.getSentence(row.id)).toBeNull();
  });
});

describe("clearCollection", () => {
  it("empties both stores", async () => {
    const c = await freshCollection();
    await c.addWord(card("register"), {});
    await c.addSentence(sentence("A sentence."), {});
    await c.clearCollection();
    expect(await c.countWords()).toBe(0);
    expect(await c.countSentences()).toBe(0);
  });
});

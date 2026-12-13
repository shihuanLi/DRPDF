import { IDBFactory, IDBKeyRange } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

async function freshDrafts() {
  vi.resetModules();
  vi.stubGlobal("indexedDB", new IDBFactory());
  vi.stubGlobal("IDBKeyRange", IDBKeyRange);
  const storage = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => { storage.set(key, value); },
  });
  return await import("./drafts");
}

beforeEach(() => vi.unstubAllGlobals());
afterEach(() => vi.unstubAllGlobals());

describe("draft studio storage", () => {
  it("creates, updates and lists drafts newest first", async () => {
    const d = await freshDrafts();
    const first = await d.createDraft("First", "one");
    const second = await d.createDraft("Second", "two");
    await d.updateDraft({ ...first, title: "Renamed", body: "updated" });
    const all = await d.listDrafts();
    expect(all).toHaveLength(2);
    expect(all[0].id).toBe(first.id);
    expect(all[0].title).toBe("Renamed");
    expect((await d.getDraft(second.id))?.body).toBe("two");
  });

  it("stores URL images without downloading and deletes children with the draft", async () => {
    const d = await freshDrafts();
    const draft = await d.createDraft();
    const image = await d.addDraftImage({ draftId: draft.id, sourceType: "url", url: "https://example.com/x.png", caption: "x", width: 80, height: 100 });
    await d.saveDraftChecks(draft.id, [{ sentence: "He go.", type: "grammar", suggestion: "主谓一致" }]);
    await d.saveDraftScore({ draftId: draft.id, wordCount: 2, sentenceCount: 1, paragraphCount: 1, structureScore: 80, wordScore: 70, grammarScore: 60, lengthScore: 90, totalScore: 75, comment: "ok" });
    expect(await d.listDraftImages(draft.id)).toHaveLength(1);
    expect(await d.listDraftChecks(draft.id)).toHaveLength(1);
    expect(await d.listDraftScores(draft.id)).toHaveLength(1);
    expect((await d.listDraftImages(draft.id))[0].url).toBe("https://example.com/x.png");
    await d.deleteDraft(draft.id);
    expect(await d.getDraft(draft.id)).toBeNull();
    expect(await d.listDraftImages(draft.id)).toHaveLength(0);
    expect(await d.listDraftChecks(draft.id)).toHaveLength(0);
    expect(await d.listDraftScores(draft.id)).toHaveLength(0);
    expect(image.id).toBeTruthy();
  });

  it("replaces check rows instead of appending stale hints", async () => {
    const d = await freshDrafts();
    const draft = await d.createDraft();
    await d.saveDraftChecks(draft.id, [
      { sentence: "a", type: "structure", suggestion: "s1" },
      { sentence: "b", type: "grammar", suggestion: "s2" },
    ]);
    const next = await d.saveDraftChecks(draft.id, [{ sentence: "c", type: "word", suggestion: "s3" }]);
    const rows = await d.listDraftChecks(draft.id);
    expect(rows).toHaveLength(1);
    expect(rows[0].sentence).toBe("c");
    expect(next[0].id).toBe(rows[0].id);
  });
});

import { describe, expect, it } from "vitest";
import { enhanceGlossTranslation, PHRASE_TABLE, type GlossResult } from "./offlineTranslate";

const result = (over: Partial<GlossResult> = {}): GlossResult => ({
  text: "",
  glosses: [],
  translation: "",
  engine: "offline-gloss",
  ...over,
});

describe("PHRASE_TABLE", () => {
  it("covers the high-frequency phrases the enhancement relies on", () => {
    for (const key of ["look forward to", "in order to", "as well as", "take care of", "according to",
      "because of", "a lot of", "on the other hand", "make sure", "be able to"]) {
      expect(PHRASE_TABLE[key]).toBeTruthy();
    }
    expect(Object.keys(PHRASE_TABLE).length).toBeGreaterThanOrEqual(120);
  });
});

describe("enhanceGlossTranslation", () => {
  it("merges a matched phrase into one gloss instead of a word-by-word slash list", () => {
    const input = result({
      text: "I look forward to hearing from you",
      glosses: [
        { word: "i", meaning: "我" },
        { word: "look", meaning: "看" },
        { word: "forward", meaning: "向前" },
        { word: "to", meaning: "到" },
        { word: "hearing", meaning: "听到" },
        { word: "from", meaning: "从" },
        { word: "you", meaning: "你" },
      ],
      translation: "我 / 看 / 向前 / 到 / 听到 / 从 / 你",
    });
    const out = enhanceGlossTranslation(input);
    expect(out.translation).toContain("期待");
    expect(out.translation).not.toContain(" / ");
  });

  it("prefers the longest phrase over a shorter prefix", () => {
    const input = result({
      text: "we do it in order to win",
      glosses: [
        { word: "we", meaning: "我们" },
        { word: "do", meaning: "做" },
        { word: "it", meaning: "它" },
        { word: "in", meaning: "在" },
        { word: "order", meaning: "顺序" },
        { word: "to", meaning: "到" },
        { word: "win", meaning: "赢得" },
      ],
      translation: "我们 / 做 / 它 / 在 / 顺序 / 到 / 赢得",
    });
    const out = enhanceGlossTranslation(input);
    expect(out.translation).toContain("为了");
    expect(out.translation).not.toContain("按顺序");
  });

  it("reorders a yes/no question and appends a question mark", () => {
    const input = result({
      text: "Do you like it",
      glosses: [
        { word: "do", meaning: "v. 做" },
        { word: "you", meaning: "你" },
        { word: "like", meaning: "喜欢" },
        { word: "it", meaning: "它" },
      ],
      translation: "做 / 你 / 喜欢 / 它",
    });
    const out = enhanceGlossTranslation(input);
    expect(out.translation).toBe("你喜欢它吗？");
  });

  it("marks a passive surface form with 被", () => {
    const input = result({
      text: "The window was broken by Tom",
      glosses: [
        { word: "the", meaning: "这" },
        { word: "window", meaning: "窗户" },
        { word: "was", meaning: "是" },
        { word: "broken", meaning: "破损" },
        { word: "by", meaning: "被" },
        { word: "tom", meaning: "汤姆" },
      ],
      translation: "这 / 窗户 / 是 / 破损 / 被 / 汤姆",
    });
    const out = enhanceGlossTranslation(input);
    expect(out.translation.startsWith("被")).toBe(true);
  });

  it("converts a there-be sentence to a 有 construction", () => {
    const input = result({
      text: "There are many books",
      glosses: [
        { word: "there", meaning: "那里" },
        { word: "are", meaning: "是" },
        { word: "many", meaning: "许多" },
        { word: "books", meaning: "书" },
      ],
      translation: "那里 / 是 / 许多 / 书",
    });
    const out = enhanceGlossTranslation(input);
    expect(out.translation.startsWith("有")).toBe(true);
  });

  it("keeps the original translation when nothing matches", () => {
    const input = result({
      text: "The quick brown fox jumps",
      glosses: [
        { word: "the", meaning: "这" },
        { word: "quick", meaning: "快" },
        { word: "brown", meaning: "棕色" },
        { word: "fox", meaning: "狐狸" },
        { word: "jumps", meaning: "跳" },
      ],
      translation: "这 / 快 / 棕色 / 狐狸 / 跳",
    });
    const out = enhanceGlossTranslation(input);
    expect(out.translation).toBe(input.translation);
  });

  it("always suffixes the engine so callers can detect enhancement", () => {
    const matched = enhanceGlossTranslation(result({ text: "look forward to", translation: "看 / 向前 / 到" }));
    expect(matched.engine).toBe("offline-gloss+phrases");
    const unmatched = enhanceGlossTranslation(result({ text: "zzz", translation: "zzz" }));
    expect(unmatched.engine).toBe("offline-gloss+phrases");
  });

  it("never throws and returns the input untouched on a hostile value", () => {
    const hostile = {
      get text() { throw new Error("boom"); },
      glosses: [],
      translation: "原样",
      engine: "offline-gloss",
    } as unknown as GlossResult;
    expect(() => enhanceGlossTranslation(hostile)).not.toThrow();
    expect(enhanceGlossTranslation(hostile)).toBe(hostile);
  });
});

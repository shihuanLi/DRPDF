import { describe, expect, it } from "vitest";
import {
  buildReadPlanFromNodes,
  offsetToRange,
  pickEnglishVoice,
  scoreEnglishVoice,
  englishVoices,
  splitSentences,
  wordSpanInNode,
} from "./draftSpeech";

describe("draftSpeech pure helpers", () => {
  it("picks en-US over other English voices and ignores non-English voices", () => {
    expect(pickEnglishVoice([])).toBeNull();
    expect(pickEnglishVoice([{ lang: "zh-CN" }, { lang: "fr-FR" }])).toBeNull();
    expect(pickEnglishVoice([{ lang: "en-GB", name: "UK" }, { lang: "en-US", name: "US" }])?.name).toBe("US");
    expect(pickEnglishVoice([{ lang: "zh-CN" }, { lang: "en-AU", name: "AU" }])?.name).toBe("AU");
    expect(pickEnglishVoice([{ lang: "en_US" }])?.lang).toBe("en_US");
  });

  it("builds a read plan with exact per-node offsets and natural separators", () => {
    const plan = buildReadPlanFromNodes(["Hello world", "Next sentence."]);
    expect(plan.readText).toBe("Hello world Next sentence.");
    expect(plan.segments).toEqual([
      { nodeIndex: 0, start: 0, end: 11 },
      { nodeIndex: 1, start: 12, end: 26 },
    ]);
    for (const seg of plan.segments) {
      expect(plan.readText.slice(seg.start, seg.end)).toBe(["Hello world", "Next sentence."][seg.nodeIndex]);
    }
  });

  it("keeps offsets exact when nodes already contain whitespace or are empty", () => {
    const plan = buildReadPlanFromNodes(["Hello ", " world", "", "!"]);
    expect(plan.readText).toBe("Hello  world!");
    expect(plan.segments.map((s) => [s.start, s.end])).toEqual([[0, 6], [6, 12], [12, 12], [12, 13]]);
    expect(buildReadPlanFromNodes([])).toEqual({ readText: "", segments: [] });
  });

  it("maps boundary offsets to node-local ranges, including node edges and gaps", () => {
    const segments = [
      { nodeIndex: 0, start: 0, end: 5 },
      { nodeIndex: 1, start: 6, end: 11 },
    ];
    expect(offsetToRange(segments, 0, 3)).toEqual({ nodeIndex: 0, start: 0, end: 3 });
    expect(offsetToRange(segments, 4, 1)).toEqual({ nodeIndex: 0, start: 4, end: 5 });
    expect(offsetToRange(segments, 5, 1)).toEqual({ nodeIndex: 1, start: 0, end: 1 });
    expect(offsetToRange(segments, 6, 4)?.nodeIndex).toBe(1);
    expect(offsetToRange(segments, 20, 2)?.nodeIndex).toBe(1);
    expect(offsetToRange([], 0)).toBeNull();
  });

  it("expands a local offset to the surrounding word, or honors an exact reported length", () => {
    expect(wordSpanInNode("I like sleeping.", 2, 1)).toEqual({ start: 2, end: 6 });
    expect(wordSpanInNode("I like sleeping.", 7, 5)).toEqual({ start: 7, end: 12 });
    expect(wordSpanInNode("I like sleeping.", 7, 3)).toEqual({ start: 7, end: 10 });
    expect(wordSpanInNode("Hello, world!", 5, 0)).toEqual({ start: 5, end: 6 });
    expect(wordSpanInNode("", 0)).toBeNull();
  });

  it("prefers natural/warm English voices over robotic Microsoft Mark", () => {
    const voices = [
      { lang: "en-US", name: "Microsoft Mark - English (United States)", localService: true },
      { lang: "en-US", name: "Microsoft Zira - English (United States)", localService: true },
      { lang: "en-US", name: "Microsoft Aria Online (Natural) - English (United States)", localService: false },
      { lang: "zh-CN", name: "Microsoft Huihui", localService: true },
    ];
    expect(pickEnglishVoice(voices)?.name).toContain("Natural");
    expect(scoreEnglishVoice(voices[0])).toBeLessThan(scoreEnglishVoice(voices[1]));
    expect(pickEnglishVoice(voices.slice(0, 2))?.name).toContain("Zira");
    expect(englishVoices(voices).length).toBe(3);
    expect(englishVoices(voices).map((v) => v.name)[0]).toContain("Natural");
    expect(englishVoices(voices).map((v) => v.name).pop()).toContain("Mark");
  });

  it("splits a passage into sentence chunks with exact start offsets", () => {
    const text = "First sentence. Second sentence! Third one?";
    const chunks = splitSentences(text);
    expect(chunks.map((c) => c.text)).toEqual(["First sentence.", "Second sentence!", "Third one?"]);
    for (const c of chunks) expect(text.slice(c.start, c.start + c.text.length)).toBe(c.text);
    expect(splitSentences("A short word.").length).toBe(1);
    expect(splitSentences("   ")).toEqual([]);
  });
});

import { describe, it, expect } from "vitest";
import {
  encodeDelimited, parseDelimited, vocabularyCsv, parseVocabularyCsv,
  ankiTsv, sentencesCsv, backupJson, parseBackupJson, VOCAB_CSV_HEADER, denormalizeFormula,
} from "./exportData";
import type { VocabEntry, SentenceEntry } from "./collection";

function word(overrides: Partial<VocabEntry> = {}): VocabEntry {
  return {
    id: crypto.randomUUID(), word: "register", display: "register",
    phonetic: "ˈredʒɪstə", pos: "v.", meaning: "登记；注册", definition: "to record",
    example: "Please register here.", docId: "hash-1", docName: "manual.pdf", page: 3,
    context: "You must register before the event, then wait.", tags: ["GRE", "核心"],
    mastery: 2, reviewCount: 4, nextReview: Date.parse("2026-12-15T00:00:00Z"),
    fsrsState: 2, fsrsStability: 5.2, fsrsDifficulty: 6.1, fsrsReps: 4, fsrsLapses: 1,
    createdAt: Date.parse("2026-12-01T00:00:00Z"), updatedAt: Date.parse("2026-12-12T00:00:00Z"),
    ...overrides,
  };
}

function sentence(overrides: Partial<SentenceEntry> = {}): SentenceEntry {
  return {
    id: crypto.randomUUID(), sourceText: "You must register before the event.",
    translation: "你必须在活动前注册。", docId: "hash-1", docName: "manual.pdf", page: 3,
    bbox: [10, 20, 100, 12], markId: "mark-1", words: ["register", "event"],
    createdAt: Date.parse("2026-12-01T00:00:00Z"), ...overrides,
  };
}

describe("CSV / TSV codec", () => {
  it("round-trips fields containing commas, quotes, tabs and newlines", () => {
    const rows = [["a,b", 'say "hi"', "line1\nline2", "tab\there"], ["plain", "", "123", null]];
    const csv = encodeDelimited(rows, ",", false);
    expect(parseDelimited(csv, ",")).toEqual([
      ["a,b", 'say "hi"', "line1\nline2", "tab\there"],
      ["plain", "", "123", ""],
    ]);
  });

  it("strips a UTF-8 BOM and tolerates CRLF", () => {
    const text = "\uFEFFh1,h2\r\na,b\r\n";
    expect(parseDelimited(text)).toEqual([["h1", "h2"], ["a", "b"]]);
  });

  it("skips fully empty rows", () => {
    expect(parseDelimited("a,b\n\n,\nc,d\n")).toEqual([["a", "b"], ["c", "d"]]);
  });
});

describe("spreadsheet formula-injection guard", () => {
  it("prefixes a dangerous leading char with an apostrophe on export", () => {
    const csv = encodeDelimited([["=HYPERLINK(\"http://evil\")", "+cmd", "-cmd", "@SUM", "safe"]], ",", false, true);
    expect(csv).toContain("'=HYPERLINK");
    expect(csv).toContain("'+cmd");
    expect(csv).toContain("'-cmd");
    expect(csv).toContain("'@SUM");
    expect(csv).toContain(",safe");
  });

  it("does not prefix when sanitize is off (low-level codec unchanged)", () => {
    expect(encodeDelimited([["=cmd"]], ",", false, false)).toBe("=cmd\r\n");
  });

  it("neutralize/denormalize round-trips losslessly via full CSV path", () => {
    for (const raw of ["=cmd", "+cmd", "-cmd", "@cmd", "=1+1"]) {
      const csv = encodeDelimited([["word", raw]], ",", false, true);
      const parsed = parseDelimited(csv, ",");
      expect(denormalizeFormula(parsed[0][1])).toBe(raw);
    }
  });

  it("leaves real apostrophe-leading words intact on import", () => {
    // ECDICT genuinely contains words like 'hood / 'til — the guard must not strip their apostrophe.
    expect(denormalizeFormula("'hood")).toBe("'hood");
    expect(denormalizeFormula("'til")).toBe("'til");
    expect(denormalizeFormula("'")).toBe("'");
  });

  it("vocabulary CSV export neutralizes a malicious meaning and import restores it", () => {
    const malicious = word({ meaning: "=cmd|'/c calc'!A1", context: "@SUM(1+1)" });
    const csv = vocabularyCsv([malicious]);
    expect(csv).toContain("'=cmd|'/c calc'!A1");
    const result = parseVocabularyCsv(csv, []);
    expect(result.entries).toHaveLength(1);
    expect(result.entries[0].meaning).toBe("=cmd|'/c calc'!A1");
    expect(result.entries[0].context).toBe("@SUM(1+1)");
  });

  it("sentence and Anki exports also neutralize hostile cells", () => {
    expect(sentencesCsv([sentence({ sourceText: "=1+1" })])).toContain("'=1+1");
    expect(ankiTsv([word({ display: "+cmd", meaning: "普通释义" })])).toContain("'+cmd");
  });
});

describe("vocabulary CSV", () => {
  it("exports all FR-18 + FSRS fields with a stable header", () => {
    const csv = vocabularyCsv([word()]);
    const rows = parseDelimited(csv);
    expect(rows[0]).toEqual([...VOCAB_CSV_HEADER]);
    expect(rows).toHaveLength(2);
    const map = Object.fromEntries(rows[0].map((h, i) => [h, rows[1][i]]));
    expect(map.word).toBe("register");
    expect(map.meaning).toBe("登记；注册");
    expect(map.tags).toBe("GRE;核心");
    expect(map.fsrsStability).toBe("5.2");
    expect(map.docId).toBe("hash-1");
  });

  it("round-trips a word through export → import", () => {
    const original = word();
    const csv = vocabularyCsv([original]);
    const result = parseVocabularyCsv(csv, []);
    expect(result.entries).toHaveLength(1);
    expect(result.skipped).toBe(0);
    expect(result.duplicates).toBe(0);
    const back = result.entries[0];
    expect(back.word).toBe(original.word);
    expect(back.meaning).toBe(original.meaning);
    expect(back.fsrsStability).toBeCloseTo(original.fsrsStability!);
    expect(back.nextReview).toBe(original.nextReview);
    expect(back.tags).toEqual(original.tags);
  });

  it("detects duplicates against existing words and skips blank rows", () => {
    const csv = vocabularyCsv([word({ word: "register" }), word({ word: "kernel", display: "kernel" })]);
    const result = parseVocabularyCsv(csv, ["REGISTER"]);
    expect(result.entries.map(e => e.word)).toEqual(["kernel"]);
    expect(result.duplicates).toBe(1);
  });

  it("imports a minimal external word list with just a word column", () => {
    const result = parseVocabularyCsv("word\nhello\nworld\n", []);
    expect(result.entries.map(e => e.word)).toEqual(["hello", "world"]);
    expect(result.entries[0].display).toBe("hello");
    expect(result.entries[0].nextReview).toBeNull();
  });

  it("imports a headerless single-column list", () => {
    const result = parseVocabularyCsv("alpha\nbeta\n", []);
    expect(result.entries.map(e => e.word)).toEqual(["alpha", "beta"]);
  });
});

describe("Anki TSV", () => {
  it("produces Front<TAB>Back rows with BOM and no broken fields", () => {
    const tsv = ankiTsv([word({ context: "line1\nline2", example: 'say "hi"' })]);
    expect(tsv.charCodeAt(0)).toBe(0xFEFF);
    const rows = parseDelimited(tsv, "\t");
    expect(rows).toHaveLength(1);
    expect(rows[0][0]).toBe("register /ˈredʒɪstə/");
    expect(rows[0][1]).toContain("登记；注册");
    expect(rows[0][1]).toContain("(v.)");
    // embedded newline must stay inside the quoted field, not split into two notes
    expect(rows[0][2]).toContain("line1\nline2");
  });

  it("falls back to English definition when Chinese meaning is empty", () => {
    const rows = parseDelimited(ankiTsv([word({ meaning: "", definition: "to record" })]), "\t");
    expect(rows[0][1]).toContain("to record");
  });
});

describe("sentences CSV + JSON backup", () => {
  it("round-trips sentences with words list", () => {
    const rows = parseDelimited(sentencesCsv([sentence()]));
    expect(rows[0]).toEqual([...["sourceText", "translation", "docName", "page", "words", "createdAt"]]);
    expect(rows[1][4]).toBe("register;event");
  });

  it("backups and restores full data intact", () => {
    const json = backupJson([word()], [sentence()]);
    const restored = parseBackupJson(json);
    expect(restored.vocabulary[0].word).toBe("register");
    expect(restored.sentences[0].sourceText).toContain("register");
  });

  it("rejects invalid JSON and foreign bundles with a clear message", () => {
    expect(() => parseBackupJson("not json")).toThrow(/JSON/);
    expect(() => parseBackupJson('{"foo":1}')).toThrow(/vocabulary/);
  });
});

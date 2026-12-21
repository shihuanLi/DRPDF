import { describe, expect, it } from "vitest";
import {
  draftFileName, draftStats, draftToMarkdown, draftToText, parseCheckResponse, parseScoreResponse,
} from "./draftText";
import type { Draft, DraftImage } from "./drafts";

const draft: Draft = { id: "d1", title: "My essay", body: "Hello world. This is a draft!\n\nIt has two paragraphs.", createdAt: 1, updatedAt: 2 };

const image: DraftImage = {
  id: "img1", draftId: "d1", sourceType: "url", url: "https://example.com/a.png",
  caption: "diagram", width: 80, height: 200, createdAt: 3,
};

describe("draft text helpers", () => {
  it("counts words, sentences and paragraphs locally", () => {
    expect(draftStats(draft.body)).toEqual({ wordCount: 10, sentenceCount: 3, paragraphCount: 2 });
    expect(draftStats("can't stop — well-behaved code.").wordCount).toBe(4);
    expect(draftStats(`${draft.body}\n\n![x](draft-image:ab12)`)).toEqual({ wordCount: 10, sentenceCount: 3, paragraphCount: 2 });
  });

  it("creates safe export file names", () => {
    expect(draftFileName("A/B: essay?", "md")).toBe("A-B- essay.md");
  });

  it("keeps plain text readable and lists the image", () => {
    const text = draftToText(draft, [image]);
    expect(text).toContain("My essay");
    expect(text).toContain("1. diagram — https://example.com/a.png");
  });

  it("resolves inline image placeholders and avoids duplicate image sections", () => {
    const withPlaceholder = { ...draft, body: `${draft.body}\n\n![flow](draft-image:img1)` };
    const md = draftToMarkdown(withPlaceholder, [{ image, resolvedUrl: image.url! }]);
    expect(md).toContain("![flow](https://example.com/a.png)");
    expect(md).not.toContain("## Images");
  });

  it("appends images not referenced in the body", () => {
    const md = draftToMarkdown(draft, [{ image, resolvedUrl: image.url! }]);
    expect(md).toContain("## Images");
    expect(md).toContain("![diagram](https://example.com/a.png)");
  });

  it("parses JSON check hints and clamps unknown types to structure", () => {
    const rows = parseCheckResponse("```json\n[{\"sentence\":\"He go.\",\"type\":\"grammar\",\"suggestion\":\"主谓一致\"},{\"sentence\":\"Long\",\"type\":\"unknown\",\"suggestion\":\"拆分\"}]\n```");
    expect(rows).toHaveLength(2);
    expect(rows[0].type).toBe("grammar");
    expect(rows[1].type).toBe("structure");
  });

  it("keeps spelling and tense hints with the correct word form", () => {
    const rows = parseCheckResponse(JSON.stringify([
      { sentence: "I recieve your letter.", type: "spelling", suggestion: "拼写错误：recieve 应为 receive" },
      { sentence: "He go to school.", type: "tense", suggestion: "时态错误：go 应为 goes" },
    ]));
    expect(rows.map((r) => r.type)).toEqual(["spelling", "tense"]);
    expect(rows[0].suggestion).toContain("receive");
    expect(rows[1].suggestion).toContain("goes");
  });

  it("falls back to a readable hint when AI output is not JSON", () => {
    expect(parseCheckResponse("AI says: check tense.")[0].suggestion).toContain("check tense");
  });

  it("parses scores with clamped subscores and a computed total", () => {
    const score = parseScoreResponse('{"structureScore":120,"wordScore":80,"grammarScore":"70","lengthScore":90,"comment":"不错"}');
    expect(score.structureScore).toBe(100);
    expect(score.wordScore).toBe(80);
    expect(score.totalScore).toBe(85);
    expect(score.comment).toBe("不错");
  });
});

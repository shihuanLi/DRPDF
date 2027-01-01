import { describe, expect, it } from "vitest";
import { baselineOffset, dominantPaperColor, maskRectangle } from "./linePlacement";

describe("content editing overlay geometry and paper color", () => {
  it("places a CSS line box so its font baseline lands exactly on the PDF baseline", () => {
    const lineHeight = 30 * 1.15, ascent = 27, descent = 6;
    const offset = baselineOffset(lineHeight, ascent, descent);
    // Offset from input top to baseline is (lineHeight - (ascent + descent)) / 2 + ascent.
    expect(offset).toBeCloseTo((lineHeight - ascent - descent) / 2 + ascent, 8);
    expect(offset).toBeCloseTo(27.75, 8);
    // Remaining space below the baseline matches half-leading + descent.
    expect(lineHeight - offset).toBeCloseTo((lineHeight - ascent - descent) / 2 + descent, 8);
  });

  it("rejects invalid metric inputs safely", () => {
    expect(baselineOffset(0, 10, 2)).toBe(0);
    expect(baselineOffset(18, Number.NaN, 2)).toBe(0);
    expect(baselineOffset(18, -5, -2)).toBe(9);
  });

  it("expands the tight ink rectangle by a small even margin", () => {
    const box = { left: 10, top: 20, width: 60, height: 14 };
    expect(maskRectangle(box, 1)).toEqual({ left: 9, top: 19, width: 62, height: 16 });
    expect(maskRectangle(box, -3)).toEqual(box);
  });

  it("chooses the dominant paper color over glyph strokes or a dark accent bar at left-1", () => {
    const paper = [232, 242, 224] as const;
    const samples: [number, number, number][] = Array.from({ length: 120 }, () => [...paper]);
    // A minority of dark stroke pixels must not win (the old left-1 single-pixel sampler failed here).
    for (let i = 0; i < 18; i++) samples.push([38, 46, 64]);
    expect(dominantPaperColor(samples)).toBe("rgb(232 242 224)");
  });

  it("supports dark paper backgrounds and returns a safe fallback for no samples", () => {
    expect(dominantPaperColor([[25, 26, 28], [26, 26, 28], [240, 240, 240]])).toBe("rgb(26 26 28)");
    expect(dominantPaperColor([])).toBe("rgb(255 255 255)");
  });
});

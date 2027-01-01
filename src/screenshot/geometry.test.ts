import { describe, expect, it } from "vitest";
import { isSelectable, MIN_SELECTION, rectFromPoints, scaleRectToImage } from "./geometry";
import { joinOcrLines } from "./text";

describe("rectFromPoints", () => {
  it("normalizes a drag made in any direction", () => {
    expect(rectFromPoints({ x: 40, y: 60 }, { x: 10, y: 20 }))
      .toEqual({ x: 10, y: 20, width: 30, height: 40 });
  });

  it("rejects a click that is too small to be a selection", () => {
    expect(isSelectable(rectFromPoints({ x: 0, y: 0 }, { x: MIN_SELECTION - 1, y: MIN_SELECTION }))).toBe(false);
    expect(isSelectable(rectFromPoints({ x: 0, y: 0 }, { x: MIN_SELECTION, y: MIN_SELECTION }))).toBe(true);
  });
});

describe("scaleRectToImage", () => {
  it("maps CSS pixels to high-DPI screenshot pixels on both axes", () => {
    expect(scaleRectToImage(
      { x: 100, y: 50, width: 200, height: 100 },
      { width: 1000, height: 500 },
      { width: 2000, height: 1500 },
    )).toEqual({ x: 200, y: 150, width: 400, height: 300 });
  });

  it("clamps a selection that extends past the image edge", () => {
    expect(scaleRectToImage(
      { x: 900, y: 400, width: 200, height: 200 },
      { width: 1000, height: 500 },
      { width: 2000, height: 1000 },
    )).toEqual({ x: 1800, y: 800, width: 200, height: 200 });
  });

  it("never divides by zero for an empty viewport", () => {
    expect(scaleRectToImage(
      { x: 0, y: 0, width: 10, height: 10 },
      { width: 0, height: 0 },
      { width: 100, height: 100 },
    )).toEqual({ x: 0, y: 0, width: 100, height: 100 });
  });
});

describe("joinOcrLines", () => {
  it("flattens blocks, paragraphs and lines into newline-separated text", () => {
    expect(joinOcrLines([
      { paragraphs: [{ lines: [{ text: "Hello world" }, { text: "Second line" }] }] },
      { paragraphs: [{ lines: [{ text: "   " }, { text: " Third line " }] }] },
    ])).toBe("Hello world\nSecond line\nThird line");
  });

  it("returns an empty string when there are no blocks", () => {
    expect(joinOcrLines(undefined)).toBe("");
    expect(joinOcrLines([])).toBe("");
  });
});

import { describe, expect, it } from "vitest";
import { extractOcrLines, mapLineBboxToViewport, type OcrBlock } from "./text";

const blocks: OcrBlock[] = [
  {
    paragraphs: [
      {
        lines: [
          { text: "Hello world", bbox: { x0: 10, y0: 20, x1: 110, y1: 40 } },
          { text: "   ", bbox: { x0: 0, y0: 0, x1: 10, y1: 10 } },
          { text: "Second line", bbox: { x0: 12, y0: 44, x1: 92, y1: 62 } },
        ],
      },
    ],
  },
  {
    paragraphs: [
      {
        lines: [
          { text: "No bbox line" },
          { text: "Degenerate bbox", bbox: { x0: 5, y0: 5, x1: 5, y1: 20 } },
        ],
      },
    ],
  },
];

describe("extractOcrLines", () => {
  it("returns only non-blank lines with a usable bounding box", () => {
    expect(extractOcrLines(blocks)).toEqual([
      { text: "Hello world", bbox: { x0: 10, y0: 20, x1: 110, y1: 40 } },
      { text: "Second line", bbox: { x0: 12, y0: 44, x1: 92, y1: 62 } },
    ]);
  });

  it("returns an empty array for null or empty input", () => {
    expect(extractOcrLines(undefined)).toEqual([]);
    expect(extractOcrLines([])).toEqual([]);
  });
});

describe("mapLineBboxToViewport", () => {
  it("maps cropped-image coordinates back to viewport CSS coordinates at 1x", () => {
    const selection = { x: 100, y: 80, width: 400, height: 200 };
    const source = { x: 0, y: 0, width: 400, height: 200 };
    expect(mapLineBboxToViewport({ x0: 10, y0: 20, x1: 110, y1: 40 }, selection, source))
      .toEqual({ x: 110, y: 100, width: 100, height: 20 });
  });

  it("maps correctly under 2x high-DPI scaling (source is twice the selection)", () => {
    const selection = { x: 100, y: 80, width: 400, height: 200 };
    const source = { x: 0, y: 0, width: 800, height: 400 };
    expect(mapLineBboxToViewport({ x0: 20, y0: 40, x1: 220, y1: 80 }, selection, source))
      .toEqual({ x: 110, y: 100, width: 100, height: 20 });
  });

  it("handles independent horizontal and vertical scale factors", () => {
    const selection = { x: 50, y: 30, width: 300, height: 150 };
    const source = { x: 0, y: 0, width: 600, height: 300 };
    expect(mapLineBboxToViewport({ x0: 0, y0: 0, x1: 600, y1: 300 }, selection, source))
      .toEqual({ x: 50, y: 30, width: 300, height: 150 });
  });
});

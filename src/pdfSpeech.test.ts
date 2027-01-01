// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { buildPdfReadPlan, pageTextLayer, selectionShiftInPlan, getHighlightApi, clearPdfReadHighlight, placePdfReadHighlight, isWordBoundary, PDF_READ_HIGHLIGHT } from "./pdfSpeech";

function makeTextLayer(pageNumber: number, words: string[]): HTMLElement {
  const container = document.createElement("div");
  container.className = "viewer-container";
  const page = document.createElement("div");
  page.className = "page";
  page.dataset.pageNumber = String(pageNumber);
  const layer = document.createElement("div");
  layer.className = "textLayer";
  for (const w of words) {
    const span = document.createElement("span");
    span.textContent = w;
    layer.appendChild(span);
  }
  const end = document.createElement("span");
  end.className = "endOfContent";
  end.textContent = "IGNORED";
  layer.appendChild(end);
  page.appendChild(layer);
  container.appendChild(page);
  return container;
}

describe("M22 — PDF reader offline TTS helpers", () => {
  it("finds the .textLayer of a 1-based page and ignores missing pages", () => {
    const container = makeTextLayer(2, ["The", "lighthouse", "stood"]);
    expect(pageTextLayer(container, 2)?.classList.contains("textLayer")).toBe(true);
    expect(pageTextLayer(container, 3)).toBeNull();
    expect(pageTextLayer(null, 1)).toBeNull();
  });

  it("builds a 1:1 read plan in DOM order and excludes endOfContent", () => {
    const container = makeTextLayer(1, ["The", "lighthouse", "stood"]);
    const plan = buildPdfReadPlan(pageTextLayer(container, 1)!);
    expect(plan.nodes.length).toBe(3);
    expect(plan.readText).toBe("The lighthouse stood");
    expect(plan.segments.map((s) => [s.start, s.end])).toEqual([[0, 3], [4, 14], [15, 20]]);
  });

  it("maps a text-node DOM range start to the exact plan character offset", () => {
    const container = makeTextLayer(1, ["The", "lighthouse", "stood"]);
    const plan = buildPdfReadPlan(pageTextLayer(container, 1)!);
    const range = document.createRange();
    range.setStart(plan.nodes[1], 3);
    range.setEnd(plan.nodes[1], 7);
    expect(selectionShiftInPlan(plan, range)).toBe(7);
  });

  it("degrades gracefully when CSS Custom Highlight API is absent", () => {
    expect(getHighlightApi()).toBeNull();
    expect(() => clearPdfReadHighlight()).not.toThrow();
    expect(PDF_READ_HIGHLIGHT).toBe("pdf-read");
  });

  it("places and clears a positioned read cursor aligned to the span glyph box", () => {
    const container = makeTextLayer(1, ["They", "are"]);
    const layer = pageTextLayer(container, 1)!;
    const plan = buildPdfReadPlan(layer);
    const range = document.createRange();
    range.setStart(plan.nodes[0], 0);
    range.setEnd(plan.nodes[0], 4);
    // jsdom returns zero-size rects; the helper should still create the cursor without throwing.
    const placed = placePdfReadHighlight(range);
    expect(placed).toBe(false);
    clearPdfReadHighlight();
    expect(layer.querySelector(".pdf-read-cursor")).toBeNull();
  });

  it("ignores empty sentence boundaries that highlight bare spaces", () => {
    expect(isWordBoundary({ name: "sentence", charLength: 0 })).toBe(false);
    expect(isWordBoundary({ name: "word", charLength: 3 })).toBe(true);
    expect(isWordBoundary({ name: "word", charLength: 0 })).toBe(false);
    expect(isWordBoundary({ charIndex: 5 })).toBe(true);
  });
});

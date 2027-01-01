// M14/T04: pure helper for turning tesseract.js's block tree into plain text.
// M16/T02: line-level bbox extraction + mapping back into viewport CSS coordinates.

import type { Rect } from "./geometry";

/** Bounding box in the cropped image's own pixels, as reported by tesseract.js v7. */
export interface OcrBbox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** Minimal structural shape of a tesseract.js recognized line. */
export interface OcrLine {
  text: string;
  bbox?: OcrBbox;
}

export interface OcrParagraph {
  lines?: OcrLine[];
}

export interface OcrBlock {
  paragraphs?: OcrParagraph[];
}

/** A recognized line with its bounding box, ready for in-place overlay placement. */
export interface OcrLineWithBbox {
  text: string;
  bbox: OcrBbox;
}

function validBbox(bbox: OcrBbox | undefined): bbox is OcrBbox {
  return !!bbox
    && typeof bbox.x0 === "number" && typeof bbox.y0 === "number"
    && typeof bbox.x1 === "number" && typeof bbox.y1 === "number"
    && bbox.x1 > bbox.x0 && bbox.y1 > bbox.y0;
}

/**
 * Flatten block → paragraph → line into newline-separated plain text. Blank lines are dropped
 * so the result can go straight into the offline sentence translator.
 */
export function joinOcrLines(blocks: readonly OcrBlock[] | null | undefined): string {
  if (!blocks) return "";
  const lines: string[] = [];
  for (const block of blocks) {
    for (const paragraph of block?.paragraphs ?? []) {
      for (const line of paragraph?.lines ?? []) {
        const text = (line?.text ?? "").trim();
        if (text) lines.push(text);
      }
    }
  }
  return lines.join("\n");
}

/**
 * Flatten the tesseract block tree into positioned lines. Blank lines and lines without a
 * usable bounding box are dropped because they cannot be placed on the screen.
 */
export function extractOcrLines(blocks: readonly OcrBlock[] | null | undefined): OcrLineWithBbox[] {
  if (!blocks) return [];
  const lines: OcrLineWithBbox[] = [];
  for (const block of blocks) {
    for (const paragraph of block?.paragraphs ?? []) {
      for (const line of paragraph?.lines ?? []) {
        const text = (line?.text ?? "").trim();
        if (text && validBbox(line?.bbox)) lines.push({ text, bbox: line.bbox });
      }
    }
  }
  return lines;
}

/**
 * Map a line bbox (in cropped-image pixels) back to viewport CSS coordinates.
 * The cropped blob has dimensions `sourceRect.width × sourceRect.height` and is stretched to
 * `selectionRect.width × selectionRect.height` on screen, so the two axes scale independently.
 */
export function mapLineBboxToViewport(
  bbox: OcrBbox,
  selectionRect: Rect,
  sourceRect: Rect,
): Rect {
  const sx = selectionRect.width / Math.max(1, sourceRect.width);
  const sy = selectionRect.height / Math.max(1, sourceRect.height);
  return {
    x: selectionRect.x + bbox.x0 * sx,
    y: selectionRect.y + bbox.y0 * sy,
    width: Math.max(0, (bbox.x1 - bbox.x0) * sx),
    height: Math.max(0, (bbox.y1 - bbox.y0) * sy),
  };
}

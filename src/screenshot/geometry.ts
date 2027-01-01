// M14/T04: pure geometry helpers for mapping a screen selection onto the captured image.
// Kept DOM-free so the coordinate math can be unit-tested without a browser.

export interface Point {
  x: number;
  y: number;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** A drag shorter than this on both axes is a click, not a selection (CSS pixels). */
export const MIN_SELECTION = 8;

/** Normalize a drag between two points into a positive-size rectangle. */
export function rectFromPoints(start: Point, end: Point): Rect {
  return {
    x: Math.min(start.x, end.x),
    y: Math.min(start.y, end.y),
    width: Math.abs(end.x - start.x),
    height: Math.abs(end.y - start.y),
  };
}

/** Whether a drag is large enough to be worth sending to OCR. */
export function isSelectable(rect: Rect): boolean {
  return rect.width >= MIN_SELECTION && rect.height >= MIN_SELECTION;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(Math.max(min, max), value));
}

/**
 * Map a CSS-pixel selection onto raw screenshot pixels. The overlay stretches the captured
 * image to the viewport, so the horizontal and vertical scale factors can differ (e.g. a
 * 16:10 screen letterboxed into a 16:9 window). The result is always inside the image.
 */
export function scaleRectToImage(
  rect: Rect,
  viewport: { width: number; height: number },
  image: { width: number; height: number },
): Rect {
  const sx = image.width / Math.max(1, viewport.width);
  const sy = image.height / Math.max(1, viewport.height);
  const x = clamp(Math.round(rect.x * sx), 0, image.width);
  const y = clamp(Math.round(rect.y * sy), 0, image.height);
  return {
    x,
    y,
    width: clamp(Math.round(rect.width * sx), 0, image.width - x),
    height: clamp(Math.round(rect.height * sy), 0, image.height - y),
  };
}

/** Crop an image to a rect expressed in the image's own pixels. */
export async function cropToBlob(image: HTMLImageElement, rect: Rect): Promise<Blob> {
  if (rect.width < 1 || rect.height < 1) throw new Error("Empty selection");
  const canvas = document.createElement("canvas");
  canvas.width = rect.width;
  canvas.height = rect.height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Couldn't prepare the screenshot");
  context.drawImage(image, rect.x, rect.y, rect.width, rect.height, 0, 0, rect.width, rect.height);
  return await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error("Couldn't prepare the screenshot")), "image/png");
  });
}

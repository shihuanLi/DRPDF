import type { EditTarget } from "./contentEditor.worker";
import { isUnreadableText } from "./textDirection";

/** A redrawn line has its own width, so it keeps the middle of the line it replaces rather than its left edge. */
export function isCentered(target: EditTarget) {
  return !!target.centered || isUnreadableText(target.label);
}

/** The point on the line's baseline halfway across it, in unrotated PDF coordinates. */
export function lineMiddle({ box, style, fitted }: EditTarget): [number, number] {
  const [x, y] = style!.origin, [a, b] = style!.axis;
  if (fitted) return [x + a * fitted.width / 2, y + b * fitted.width / 2];
  const along = (((box[0] + box[2]) / 2 - x) * a + ((box[1] + box[3]) / 2 - y) * b) / (a * a + b * b);
  return [x + a * along, y + b * along];
}

/** Distance from the top of a CSS line box to the font's alphabetic baseline. */
export function baselineOffset(lineHeight: number, ascent: number, descent: number): number {
  if (![lineHeight, ascent, descent].every(Number.isFinite) || lineHeight <= 0) return 0;
  const clampedAscent = Math.max(0, ascent), clampedDescent = Math.max(0, descent);
  return (lineHeight - (clampedAscent + clampedDescent)) / 2 + clampedAscent;
}

export interface OverlayRect { left: number; top: number; width: number; height: number }

/** Slightly enlarge the tight glyph ink box to cover antialiased edge pixels without swallowing neighbors. */
export function maskRectangle(box: OverlayRect, padding: number): OverlayRect {
  const pad = Math.max(0, Number.isFinite(padding) ? padding : 0);
  return { left: box.left - pad, top: box.top - pad, width: Math.max(0, box.width + pad * 2), height: Math.max(0, box.height + pad * 2) };
}

/** The most common local canvas color is the paper/background; glyph strokes are the minority. */
export function dominantPaperColor(samples: readonly (readonly [number, number, number])[]): string {
  if (!samples.length) return "rgb(255 255 255)";
  const bins = new Map<string, { count: number; r: number; g: number; b: number }>();
  for (const [r, g, b] of samples) {
    const key = `${r >> 3},${g >> 3},${b >> 3}`;
    const bin = bins.get(key) || { count: 0, r: 0, g: 0, b: 0 };
    bin.count++; bin.r += r; bin.g += g; bin.b += b;
    bins.set(key, bin);
  }
  let best: { count: number; r: number; g: number; b: number } | undefined;
  for (const bin of bins.values()) if (!best || bin.count > best.count) best = bin;
  if (!best) return "rgb(255 255 255)";
  const rgb = [best.r / best.count, best.g / best.count, best.b / best.count].map(v => Math.round(v));
  return `rgb(${rgb.join(" ")})`;
}

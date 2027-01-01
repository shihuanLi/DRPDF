import type { EditTarget } from "./contentEditor.worker";
import { isArabicText, isUnreadableText } from "./textDirection";

/** A single horizontal line assembled from one or more consecutive `EditTarget` runs. */
export interface LineBox {
  /** First PDF object index covered by this line; the line spans [index..end]. */
  index: number;
  end: number;
  text: string;
  /** Unrotated PDF coordinates [left, bottom, right, top]. */
  box: [number, number, number, number];
  /** Baseline origin [x, y] and unit direction vector (usually [1, 0]). */
  origin: [number, number];
  axis: [number, number];
  fontSize: number;
  color: string;
  bold: boolean;
  italic: boolean;
  align: "left" | "center" | "right";
  styleKey: string;
}

/** A cluster of >= 2 same-style lines that share a paragraph box and can be reflowed in place. */
export interface ParagraphBlock {
  id: string;
  lines: LineBox[];
  /** Union of all line boxes = the available reflow rectangle. */
  box: [number, number, number, number];
  /** Contiguous PDF object interval [firstIndex..lastIndex]; must be free of images/forms/paths. */
  firstIndex: number;
  lastIndex: number;
  /** Median distance between adjacent baselines (sample.pdf ~17.6pt). */
  leading: number;
  leftMargin: number;
  rightMargin: number;
  align: "left" | "center" | "right";
  fontSize: number;
  color: string;
  bold: boolean;
  italic: boolean;
  /** Font hint passed to the WASM reflow layer (regular / bold / italic). */
  fontTag: string;
  lineCount: number;
}

/** One baseline placement for a wrapped line inside a `ParagraphBlock`. */
export interface ReflowLine {
  text: string;
  origin: [number, number];
  axis: [number, number];
  size: number;
}

/** Result of wrapping and volume-checking an edited paragraph against its original box. */
export interface ReflowPlan {
  lines: ReflowLine[];
  /** Adopted leading (may be compressed, but never below 0.75 * fontSize). */
  leading: number;
  fontMode: "original" | "standard" | "embedded-ttf";
  fitsInBlock: boolean;
  /** Human-readable reason when `fitsInBlock === false`. */
  reason?: string;
}

/** Extra facts from the PDFium object model that make clustering conservative. */
export interface ClusterOptions {
  /** PDFium object type per page object index (1=text, 2=path, 3=image, 5=form). */
  objectTypes?: readonly number[];
  /** Bounding boxes [l,b,r,t] of non-text vector/path objects, keyed by object index. */
  vectorBoxes?: readonly { index: number; box: readonly number[] }[];
}

export interface WrapOptions {
  /** Usable width of one line in PDF points. */
  width: number;
  /** Measures rendered width of a single line string in PDF points. */
  measure: (line: string) => number;
  /** Extra in-line margin kept free at the right edge (design: 0.04 * fontSize). */
  margin?: number;
}

const BASELINE_TOLERANCE = 0.25;
const WORD_GAP_EM = 0.16;
const LEADING_MIN_EM = 0.9;
const LEADING_MAX_EM = 2.2;
const MARGIN_TOLERANCE_EM = 0.4;
const SIZE_TOLERANCE = 0.05;
const BLOCK_HEIGHT_RATIO = 0.6;
// Real glyph ink height for this class of 11.5pt text is ~0.98 * fontSize, so 0.75 * fontSize
// would compress lines into each other. Enforce >= 1.0 * fontSize to guarantee zero overlap.
const MIN_LEADING_RATIO = 1.0;
const ASCENT_RATIO = 0.75;
const DESCENT_RATIO = 0.25;

function median(values: readonly number[]): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function unionBox(boxes: readonly (readonly number[])[]): [number, number, number, number] {
  return [
    Math.min(...boxes.map(b => b[0])),
    Math.min(...boxes.map(b => b[1])),
    Math.max(...boxes.map(b => b[2])),
    Math.max(...boxes.map(b => b[3])),
  ];
}

function normalizeAxis(axis: readonly number[] | undefined): [number, number] {
  const a = axis?.[0] ?? 1, b = axis?.[1] ?? 0;
  const length = Math.hypot(a, b);
  return length > 0 ? [a / length, b / length] : [1, 0];
}

function majority<T>(values: readonly T[]): T {
  const counts = new Map<T, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  let best = values[0], bestCount = -1;
  for (const [value, count] of counts) if (count > bestCount) { best = value; bestCount = count; }
  return best;
}

/** A visual font/size/color/flags signature that excludes baseline and per-glyph marked-content IDs. */
function styleKeyFor(target: EditTarget): string {
  if (target.styleKey) return target.styleKey;
  const s = target.style!;
  return [s.size.toFixed(1), s.color, s.flags, s.bold ? 1 : 0, s.flags & 64 ? 1 : 0, normalizeAxis(s.axis).join(",")].join("/");
}

/** Candidate filter from design §3.4 step 1. */
function isClusterCandidate(target: EditTarget): boolean {
  if (target.kind !== "text" || target.fitted || !target.style) return false;
  if (target.renderMode !== undefined && (target.renderMode < 0 || target.renderMode > 2)) return false;
  if (isUnreadableText(target.label) || isArabicText(target.label)) return false;
  const { axis, size, matrix } = target.style;
  if (!Number.isFinite(size) || size <= 0) return false;
  const [a, b] = axis;
  const d = matrix?.[3] ?? size;
  if (!(a > 0) || !(d > 0) || Math.abs(b) > 0.02 * Math.max(size, 1)) return false;
  return true;
}

/** Step 2: group same-baseline candidates into `LineBox` objects, sorted top-to-bottom. */
export function groupLines(targets: readonly EditTarget[]): LineBox[] {
  const candidates = targets.filter(isClusterCandidate).slice().sort((u, v) => {
    const yd = v.style!.origin[1] - u.style!.origin[1];
    return Math.abs(yd) > 0.01 ? yd : u.style!.origin[0] - v.style!.origin[0];
  });
  if (!candidates.length) return [];

  const buckets: EditTarget[][] = [];
  let current: EditTarget[] = [];
  let baseline = 0, refSize = 0;
  for (const target of candidates) {
    const y = target.style!.origin[1], size = target.style!.size;
    if (!current.length) {
      current = [target]; baseline = y; refSize = size; continue;
    }
    if (Math.abs(y - baseline) <= BASELINE_TOLERANCE * Math.max(refSize, size)) {
      current.push(target);
    } else {
      buckets.push(current);
      current = [target]; baseline = y; refSize = size;
    }
  }
  if (current.length) buckets.push(current);

  return buckets.map(bucket => {
    const ordered = bucket.slice().sort((u, v) => u.style!.origin[0] - v.style!.origin[0]);
    const fontSize = median(ordered.map(t => t.style!.size));
    const em = Math.max(fontSize, 1);
    let text = "";
    for (let i = 0; i < ordered.length; i++) {
      const part = ordered[i].label;
      if (i > 0) {
        const gap = ordered[i].box[0] - ordered[i - 1].box[2];
        if (gap > WORD_GAP_EM * em && !/\s$/.test(text) && !/^\s/.test(part)) text += " ";
      }
      text += part;
    }
    const first = ordered[0];
    const origin: [number, number] = [first.style!.origin[0], median(ordered.map(t => t.style!.origin[1]))];
    const sizeValues = ordered.map(t => t.style!.size);
    const consistentSize = Math.max(...sizeValues) - Math.min(...sizeValues) <= SIZE_TOLERANCE * fontSize;
    const align: "left" | "center" | "right" = ordered.some(t => t.centered) ? "center" : "left";
    return {
      index: Math.min(...ordered.map(t => t.index)),
      end: Math.max(...ordered.map(t => t.end)),
      text,
      box: unionBox(ordered.map(t => t.box)),
      origin,
      axis: normalizeAxis(first.style!.axis),
      fontSize: consistentSize ? fontSize : first.style!.size,
      color: majority(ordered.map(t => t.style!.color)),
      bold: majority(ordered.map(t => t.style!.bold)),
      italic: majority(ordered.map(t => !!(t.style!.flags & 64))),
      align,
      styleKey: majority(ordered.map(styleKeyFor)),
    };
  });
}

function boxIntersects(a: readonly number[], b: readonly number[]): boolean {
  return a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];
}

function isCrossWidthVector(box: readonly number[], band: readonly number[]): boolean {
  return box.length === 4 && boxIntersects(box, band) && (box[2] - box[0]) > 0.4 * (band[2] - band[0]);
}

/** Step 3: verify that no image, Form, shading or cross-width vector sits inside [first..last]. */
function cleanObjectInterval(lines: readonly LineBox[], first: number, last: number, options: ClusterOptions): boolean {
  const covered = new Set<number>();
  for (const line of lines) for (let i = line.index; i <= line.end; i++) covered.add(i);
  const band = unionBox(lines.map(l => l.box));
  const chartBand: [number, number, number, number] = [band[0], band[1] - 2, band[2], band[3] + 2];
  const paths = new Map<number, readonly number[]>();
  for (const entry of options.vectorBoxes ?? []) paths.set(entry.index, entry.box);
  for (let i = first; i <= last; i++) {
    const type = options.objectTypes?.[i];
    if (type === 3 || type === 4 || type === 5) return false;
    if (type === 2 && isCrossWidthVector(paths.get(i) ?? [], chartBand)) return false;
    if (options.objectTypes === undefined && !covered.has(i)) return false;
  }
  return true;
}

function cleanVectorBand(band: readonly number[], options: ClusterOptions): boolean {
  if (!options.vectorBoxes) return true;
  return !options.vectorBoxes.some(v => isCrossWidthVector(v.box, band));
}

function lineAligns(a: LineBox, b: LineBox, align: "left" | "center" | "right", tolerance: number): boolean {
  if (align === "center") return Math.abs((a.box[0] + a.box[2]) / 2 - (b.box[0] + b.box[2]) / 2) <= tolerance;
  if (align === "right") return Math.abs(a.box[2] - b.box[2]) <= tolerance;
  return Math.abs(a.box[0] - b.box[0]) <= tolerance;
}

function inferBlockAlign(lines: readonly LineBox[], fontSize: number): "left" | "center" | "right" {
  if (lines.some(l => l.align === "center")) return "center";
  const tolerance = MARGIN_TOLERANCE_EM * fontSize;
  const all = (pick: (l: LineBox) => number) => {
    const values = lines.map(pick);
    return Math.max(...values) - Math.min(...values) <= tolerance;
  };
  if (all(l => l.box[0])) return "left";
  if (all(l => l.box[2])) return "right";
  if (all(l => (l.box[0] + l.box[2]) / 2)) return "center";
  return "left";
}

function canJoin(group: readonly LineBox[], next: LineBox, options: ClusterOptions, maxHeight: number): boolean {
  const prev = group[group.length - 1];
  const anchor = group[0];
  const fontSize = median(group.map(l => l.fontSize).concat(next.fontSize));
  const leading = prev.origin[1] - next.origin[1];
  if (!(leading >= LEADING_MIN_EM * fontSize && leading <= LEADING_MAX_EM * fontSize)) return false;
  if (next.index <= prev.end) return false;
  if (next.styleKey !== prev.styleKey || next.styleKey !== anchor.styleKey) return false;
  if (Math.abs(next.fontSize - anchor.fontSize) > SIZE_TOLERANCE * anchor.fontSize) return false;
  if (next.color !== anchor.color || next.bold !== anchor.bold || next.italic !== anchor.italic) return false;
  const align = inferBlockAlign([...group, next], fontSize);
  const tolerance = MARGIN_TOLERANCE_EM * fontSize;
  if (!lineAligns(anchor, next, align, tolerance) || !lineAligns(prev, next, align, tolerance)) return false;
  const firstIndex = Math.min(...group.map(l => l.index), next.index);
  const lastIndex = Math.max(...group.map(l => l.end), next.end);
  if (!cleanObjectInterval([...group, next], firstIndex, lastIndex, options)) return false;
  const box = unionBox([...group, next].map(l => l.box));
  if (box[3] - box[1] > maxHeight) return false;
  if (!cleanVectorBand([box[0], box[1] - 2, box[2], box[3] + 2], options)) return false;
  return true;
}

/**
 * Cluster `pageView()` targets into reflowable paragraph blocks (design §3.4).
 * Lines that do not form a >= 2-line clean cluster are omitted and retain single-line behavior.
 */
export function clusterParagraphs(
  targets: readonly EditTarget[],
  mediaBox: readonly number[] = [0, 0, 612, 792],
  options: ClusterOptions = {},
): ParagraphBlock[] {
  const lines = groupLines(targets);
  const pageHeight = Math.abs(mediaBox[3] - mediaBox[1]);
  const maxHeight = BLOCK_HEIGHT_RATIO * pageHeight;
  const blocks: ParagraphBlock[] = [];

  let group: LineBox[] = [];
  const finalize = () => {
    if (group.length < 2) { group = []; return; }
    const firstIndex = Math.min(...group.map(l => l.index));
    const lastIndex = Math.max(...group.map(l => l.end));
    if (!cleanObjectInterval(group, firstIndex, lastIndex, options)) { group = []; return; }
    const box = unionBox(group.map(l => l.box));
    if (box[3] - box[1] > maxHeight || !cleanVectorBand([box[0], box[1] - 2, box[2], box[3] + 2], options)) {
      group = []; return;
    }
    const fontSize = median(group.map(l => l.fontSize));
    const leading = median(group.slice(1).map((l, i) => group[i].origin[1] - l.origin[1]));
    const anchor = group[0];
    blocks.push({
      id: `p-${firstIndex}`,
      lines: group,
      box,
      firstIndex,
      lastIndex,
      leading,
      leftMargin: Math.min(...group.map(l => l.box[0])),
      rightMargin: Math.max(...group.map(l => l.box[2])),
      align: inferBlockAlign(group, fontSize),
      fontSize,
      color: anchor.color,
      bold: anchor.bold,
      italic: anchor.italic,
      fontTag: `${anchor.bold ? "bold" : "regular"}${anchor.italic ? "-italic" : ""}`,
      lineCount: group.length,
    });
    group = [];
  };

  for (const line of lines) {
    if (!group.length) { group = [line]; continue; }
    if (canJoin(group, line, options, maxHeight)) group.push(line);
    else { finalize(); group = [line]; }
  }
  finalize();
  return blocks;
}

function graphemes(text: string): string[] {
  const segmenter = (Intl as unknown as { Segmenter?: new (locale?: string, opts?: { granularity: string }) => { segment: (s: string) => Iterable<{ segment: string }> } }).Segmenter;
  return segmenter
    ? Array.from(new segmenter("en", { granularity: "grapheme" }).segment(text), s => s.segment)
    : Array.from(text);
}

/**
 * Greedy word wrap by usable width, splitting overlong words by grapheme (design §3.5 step 1).
 * Empty logical lines are dropped so no empty text object is ever created (P5).
 */
export function wrapParagraph(text: string, options: WrapOptions): string[] {
  const margin = options.margin ?? 0;
  const limit = Math.max(1, options.width - margin);
  const fits = (s: string) => options.measure(s) <= limit;
  const result: string[] = [];

  for (const logical of text.split("\n")) {
    const words = logical.trim().split(/\s+/).filter(Boolean);
    if (!words.length) continue;
    let current = "";
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (fits(candidate)) { current = candidate; continue; }
      if (current) { result.push(current); current = ""; }
      if (fits(word)) { current = word; continue; }
      // Word alone exceeds the line: split by grapheme.
      let chunk = "";
      for (const glyph of graphemes(word)) {
        if (chunk && !fits(chunk + glyph)) { result.push(chunk); chunk = ""; }
        chunk += glyph;
      }
      current = chunk;
    }
    if (current) result.push(current);
  }
  return result;
}

/**
 * Compute baseline placements for a block, or reject when the edited text cannot fit
 * inside the original rectangle without compressing leading below 0.75 * fontSize.
 */
export function computeLinePlacements(
  block: ParagraphBlock,
  lines: readonly string[],
  lineWidths: readonly number[] = [],
): { lines: ReflowLine[]; leading: number; fitsInBlock: boolean; reason?: string } {
  const size = block.fontSize;
  const count = lines.length;
  const rejectReason = "这段改动放不进原段落范围，请缩短文本或改用写作/导出 Word 方式";
  if (!count) return { lines: [], leading: block.leading, fitsInBlock: false, reason: "Nothing to place." };
  const height = block.box[3] - block.box[1];
  const topLine = block.lines[0];
  const ascent = Math.min(0.95 * size, Math.max(ASCENT_RATIO * size, block.box[3] - topLine.origin[1]));
  const descent = DESCENT_RATIO * size;
  const firstBaseline = block.box[3] - ascent;
  const maxLeading = count > 1 ? (firstBaseline - block.box[1] - descent) / (count - 1) : Infinity;
  const leading = Math.min(block.leading, height / count, maxLeading);
  if (leading < MIN_LEADING_RATIO * size || firstBaseline > block.box[3] || firstBaseline - descent < block.box[1]
    || block.rightMargin - block.leftMargin <= 0) {
    return { lines: [], leading, fitsInBlock: false, reason: rejectReason };
  }

  const axis = topLine.axis ?? [1, 0];
  const placements: ReflowLine[] = lines.map((line, k) => {
    const y = firstBaseline - k * leading;
    const lineWidth = lineWidths[k] ?? 0;
    let x = block.leftMargin;
    if (block.align === "center") x = (block.leftMargin + block.rightMargin) / 2 - lineWidth / 2;
    else if (block.align === "right") x = block.rightMargin - lineWidth;
    return { text: line, origin: [x, y], axis: [...axis] as [number, number], size };
  });
  return { lines: placements, leading, fitsInBlock: true };
}

/** Build a complete reflow plan from edited text, using `measure` for line widths. */
export function buildReflowPlan(
  block: ParagraphBlock,
  text: string,
  measure: (line: string) => number,
): ReflowPlan {
  const size = block.fontSize;
  const margin = 0.04 * size;
  const wrapped = wrapParagraph(text, {
    width: block.rightMargin - block.leftMargin,
    measure,
    margin,
  });
  const widths = wrapped.map(measure);
  const placement = computeLinePlacements(block, wrapped, widths);
  return {
    lines: placement.lines,
    leading: placement.leading,
    fontMode: "standard",
    fitsInBlock: placement.fitsInBlock,
    reason: placement.reason,
  };
}

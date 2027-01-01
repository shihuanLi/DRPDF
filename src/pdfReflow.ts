import { StandardFontEmbedder } from "pdf-lib/es";
import type { WrappedPdfiumModule } from "@embedpdf/pdfium";
import { buildReflowPlan, type ParagraphBlock } from "./paragraphLayout";
import { isArabicText, unsupportedDirection, RIGHT_TO_LEFT_MESSAGE } from "./textDirection";

const CAPACITY_MESSAGE = "这段改动放不进原段落范围，请缩短文本或改用写作/导出 Word 方式";
const UNSUPPORTED_CHAR_MESSAGE = "暂不支持该字符，请用写作/导出 Word 方式";

/** Detect pdf-lib StandardFontEmbedder WinAnsi encoding errors without masking unrelated failures. */
function isEncodingError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /cannot encode|WinAnsi/i.test(message);
}

const embedderCache = new Map<string, StandardFontEmbedder>();

/**
 * Measure rendered line width using the exact Adobe AFM metrics of the standard font
 * we create with `FPDFText_LoadStandardFont`. DejaVuSans (design §3.5) is ~15% wider
 * than the original Helvetica-like font and falsely rejects text that fits; using the
 * render font's own metrics guarantees wrapped lines never overflow the block width.
 */
export function measureWithStandardFont(size: number, fontName: string): (line: string) => number {
  let embedder = embedderCache.get(fontName);
  if (!embedder) {
    embedder = StandardFontEmbedder.for(fontName as Parameters<typeof StandardFontEmbedder.for>[0]);
    embedderCache.set(fontName, embedder);
  }
  const cache = new Map<string, number>();
  return (line: string) => {
    const hit = cache.get(line);
    if (hit !== undefined) return hit;
    let width: number;
    try {
      width = embedder.widthOfTextAtSize(line, size);
    } catch (error) {
      if (isEncodingError(error)) throw new Error(UNSUPPORTED_CHAR_MESSAGE);
      throw error;
    }
    cache.set(line, width);
    return width;
  };
}

function buffer<T>(m: WrappedPdfiumModule, size: number, use: (ptr: number) => T): T {
  const ptr = m.pdfium.wasmExports.malloc(size);
  if (!ptr) throw new Error("There isn't enough memory to edit this PDF.");
  try { return use(ptr); } finally { m.pdfium.wasmExports.free(ptr); }
}

function parseColor(color: string): [number, number, number] {
  const numbers = color.match(/\d+/g)?.map(Number) ?? [];
  return [numbers[0] ?? 0, numbers[1] ?? 0, numbers[2] ?? 0];
}

/** Pick a standard 14 font with zero embedded-font overhead (design §3.7 step 2). */
function standardFontName(fontTag: string, flags: number): string {
  if (flags & 1) return "Courier";
  if (flags & 2) return "Times-Roman";
  if (/bold/.test(fontTag) && (flags & 2)) return "Times-Bold";
  return "Helvetica";
}

/** Read back the text of each PDF object after reflow to detect missing glyphs. */
function objectLabels(m: WrappedPdfiumModule, page: number): Map<number, string> {
  const chars = new Map<number, string>();
  const textPage = m.FPDFText_LoadPage(page);
  if (!textPage) return chars;
  try {
    const count = m.FPDFText_CountChars(textPage);
    for (let i = 0; i < count; i++) {
      if (m.FPDFText_IsGenerated(textPage, i)) continue;
      const object = m.FPDFText_GetTextObject(textPage, i);
      const code = m.FPDFText_IsHyphen(textPage, i) === 1 ? "-".charCodeAt(0) : m.FPDFText_GetUnicode(textPage, i);
      if (!object || code <= 0 || code > 0x10ffff) continue;
      chars.set(object, (chars.get(object) ?? "") + String.fromCodePoint(code));
    }
    return chars;
  } finally { m.FPDFText_ClosePage(textPage); }
}

export interface OverlapReport { overlaps: number; sample: string[]; charCount: number }

/**
 * Pairwise character-box overlap check over a whole page using `FPDFText_GetCharBox`
 * (writes doubles -> HEAPF64; design §1.3 P4/P8).
 */
export function verifyNoOverlap(m: WrappedPdfiumModule, page: number, tolerance = 0.1): OverlapReport {
  const textPage = m.FPDFText_LoadPage(page);
  if (!textPage) return { overlaps: 0, sample: [], charCount: 0 };
  const boxes: { left: number; bottom: number; right: number; top: number; code: number }[] = [];
  try {
    const count = m.FPDFText_CountChars(textPage);
    for (let i = 0; i < count; i++) {
      if (m.FPDFText_IsGenerated(textPage, i)) continue;
      const [l, r, b, t] = buffer(m, 40, ptr => {
        if (!m.FPDFText_GetCharBox(textPage, i, ptr, ptr + 8, ptr + 16, ptr + 24)) return [0, 0, 0, 0];
        const f = m.pdfium.HEAPF64;
        return [f[ptr / 8], f[ptr / 8 + 1], f[ptr / 8 + 2], f[ptr / 8 + 3]];
      });
      if (r - l <= tolerance || t - b <= tolerance) continue;
      boxes.push({ left: l, right: r, bottom: b, top: t, code: m.FPDFText_GetUnicode(textPage, i) });
    }
  } finally { m.FPDFText_ClosePage(textPage); }

  let overlaps = 0;
  const sample: string[] = [];
  for (let i = 0; i < boxes.length; i++) {
    const a = boxes[i];
    for (let j = i + 1; j < boxes.length; j++) {
      const b = boxes[j];
      if (a.left + tolerance < b.right && a.right - tolerance > b.left
        && a.bottom + tolerance < b.top && a.top - tolerance > b.bottom) {
        overlaps++;
        if (sample.length < 8) {
          sample.push(`${String.fromCodePoint(a.code)}@[${a.left.toFixed(1)},${a.bottom.toFixed(1)},${a.right.toFixed(1)},${a.top.toFixed(1)}]`
            + ` x ${String.fromCodePoint(b.code)}@[${b.left.toFixed(1)},${b.bottom.toFixed(1)},${b.right.toFixed(1)},${b.top.toFixed(1)}]`);
        }
      }
    }
  }
  return { overlaps, sample, charCount: boxes.length };
}

/**
 * Reflow an edited paragraph inside its original block rectangle (design §3.5).
 * Deletes all old objects in descending order, then inserts one text object per
 * wrapped line at the block's original stacking position, marks ActualText, and
 * regenerates the page content stream. Caller calls `save()` afterwards; any throw
 * leaves the source snapshot untouched.
 */
export async function reflowBlockInPdfium(
  m: WrappedPdfiumModule,
  doc: number,
  page: number,
  block: ParagraphBlock,
  text: string,
): Promise<void> {
  if (text.length > 32767) throw new Error(CAPACITY_MESSAGE);
  // Newlines are logical line separators here (wrapParagraph splits them), so do not use
  // isUnreadableText() on the whole multi-line string; only reject unsupported scripts.
  if (text && (unsupportedDirection(text) || isArabicText(text))) {
    throw new Error(UNSUPPORTED_CHAR_MESSAGE);
  }
  if (/[\u0000-\u0008\u000b-\u001f]/u.test(text)) throw new Error(UNSUPPORTED_CHAR_MESSAGE);
  if (unsupportedDirection(block.lines[0]?.text ?? "")) throw new Error(RIGHT_TO_LEFT_MESSAGE);

  const size = block.fontSize;
  const fontName = standardFontName(block.fontTag, 0);
  const measure = measureWithStandardFont(size, fontName);
  let plan;
  try {
    plan = buildReflowPlan(block, text, measure);
  } catch (error) {
    if (isEncodingError(error)) throw new Error(UNSUPPORTED_CHAR_MESSAGE);
    throw error;
  }
  if (!plan.fitsInBlock) throw new Error(plan.reason ?? CAPACITY_MESSAGE);

  const font = m.FPDFText_LoadStandardFont(doc, fontName);
  if (!font) throw new Error("Couldn't load an editing font.");
  const [red, green, blue] = parseColor(block.color);

  // Step 4a: remove old block objects in descending index order.
  for (let i = block.lastIndex; i >= block.firstIndex; i--) {
    const old = m.FPDFPage_GetObject(page, i);
    if (!old) throw new Error("Couldn't replace the full paragraph.");
    if (!m.FPDFPage_RemoveObject(page, old)) throw new Error("Couldn't replace the full paragraph.");
    m.FPDFPageObj_Destroy(old);
  }

  // Step 4b: insert new text objects in top-to-bottom line order.
  const inserted: number[] = [];
  try {
    for (let k = 0; k < plan.lines.length; k++) {
      const line = plan.lines[k];
      const obj = m.FPDFPageObj_CreateTextObj(doc, font, size);
      if (!obj) throw new Error("Couldn't create the edited text.");
      inserted.push(obj);
      const utf16 = (line.text.length + 1) * 2;
      buffer(m, utf16, ptr => {
        m.pdfium.stringToUTF16(line.text, ptr, utf16);
        if (!m.FPDFText_SetText(obj, ptr)) throw new Error("Couldn't set the edited text.");
      });
      if (!m.FPDFPageObj_SetFillColor(obj, red, green, blue, 255)) throw new Error("Couldn't set the text color.");
      const [ux, uy] = line.axis;
      buffer(m, 24, ptr => {
        m.pdfium.HEAPF32.set([ux, uy, -uy, ux, line.origin[0], line.origin[1]], ptr / 4);
        if (!m.FPDFPageObj_SetMatrix(obj, ptr)) throw new Error("Couldn't place the edited text.");
      });
      // ActualText blob with UTF-16BE BOM keeps search, accessibility and re-edit readable.
      const mark = m.FPDFPageObj_AddMark(obj, "Span");
      const logical = new Uint8Array(2 + line.text.length * 2);
      const view = new DataView(logical.buffer);
      view.setUint16(0, 0xfeff);
      for (let i = 0; i < line.text.length; i++) view.setUint16(2 + i * 2, line.text.charCodeAt(i));
      const tagged = mark && buffer(m, logical.length, ptr => {
        m.pdfium.HEAPU8.set(logical, ptr);
        return m.FPDFPageObjMark_SetBlobParam(doc, obj, mark, "ActualText", ptr, logical.length);
      });
      if (!tagged) throw new Error("Couldn't tag the edited text.");
      if (!m.FPDFPage_InsertObjectAtIndex(page, obj, block.firstIndex + k)) {
        throw new Error("Couldn't insert the edited text.");
      }
    }
  } catch (error) {
    for (const obj of inserted) {
      try { m.FPDFPage_RemoveObject(page, obj); } catch { /* ignore cleanup failure */ }
      m.FPDFPageObj_Destroy(obj);
    }
    throw error;
  }

  // Step 5: regenerate content and read back every line to catch missing glyphs.
  if (!m.FPDFPage_GenerateContent(page)) throw new Error("Couldn't write this page.");
  const labels = objectLabels(m, page);
  for (let k = 0; k < plan.lines.length; k++) {
    if (labels.get(inserted[k]) !== plan.lines[k].text) throw new Error(UNSUPPORTED_CHAR_MESSAGE);
  }
}

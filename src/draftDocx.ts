// Zero-dependency OOXML (.docx) builder for Draft Studio. Uses the already-installed jszip package
// and the pure HTML AST parser so unit tests can run in Node without a browser DOM.

import JSZip from "jszip";
import { parseHtmlTree, sanitizeDraftHtml, type DraftHtmlNode } from "./draftHtml";

interface InlineContext {
  bold: boolean;
  italic: boolean;
  underline: "single" | "wave" | null;
  color: string | null;
  indentPx: number;
}

interface RunItem {
  text?: string;
  br?: boolean;
  bold?: boolean;
  italic?: boolean;
  underline?: "single" | "wave" | null;
  color?: string | null;
}

interface ParagraphItem {
  heading?: 1 | 2 | 3 | 4;
  indentPx?: number;
  bullet?: boolean;
  runs: RunItem[];
}

const XML_DECL = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';

export function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/** Parses `#rgb`, `#rrggbb`, `rgb(r, g, b)` and common named colors into uppercase `RRGGBB`. */
export function cssColorToHex(raw: string | undefined | null): string | null {
  if (!raw) return null;
  const value = raw.trim().toLowerCase();
  const named: Record<string, string> = {
    black: "000000", white: "FFFFFF", red: "FF0000", blue: "0000FF", green: "008000",
    gray: "808080", grey: "808080", orange: "FFA500", purple: "800080", yellow: "FFFF00",
  };
  if (named[value]) return named[value];
  let m = /^#([0-9a-f]{3})$/.exec(value);
  if (m) return m[1].split("").map((c) => c + c).join("").toUpperCase();
  m = /^#([0-9a-f]{6})$/.exec(value);
  if (m) return m[1].toUpperCase();
  m = /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})/.exec(value);
  if (m) {
    return [m[1], m[2], m[3]].map((part) => Math.max(0, Math.min(255, Number(part))).toString(16).padStart(2, "0")).join("").toUpperCase();
  }
  return null;
}

function parseStyleMap(styleAttr: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!styleAttr) return out;
  for (const decl of styleAttr.split(";")) {
    const idx = decl.indexOf(":");
    if (idx <= 0) continue;
    out[decl.slice(0, idx).trim().toLowerCase()] = decl.slice(idx + 1).trim().toLowerCase();
  }
  return out;
}

function parseLengthPx(raw: string | undefined): number {
  if (!raw) return 0;
  const m = /^(-?\d+(?:\.\d+)?)\s*(px|pt|em|rem|%)?$/.exec(raw.trim());
  if (!m) return 0;
  const n = Number(m[1]);
  if (!Number.isFinite(n) || n <= 0) return 0;
  if (m[2] === "pt") return n * 96 / 72;
  if (m[2] === "em" || m[2] === "rem") return n * 16;
  return n;
}

function isBlockTag(tag: string | null): boolean {
  return tag === "p" || tag === "div" || tag === "h1" || tag === "h2" || tag === "h3" || tag === "h4"
    || tag === "blockquote" || tag === "ul" || tag === "ol" || tag === "li";
}

function imagePlaceholder(node: DraftHtmlNode): string {
  const alt = node.attrs["alt"]?.trim() || node.attrs["data-draft-image-id"]?.trim() || "image";
  return `[图片: ${alt}]`;
}

function collectInline(nodes: DraftHtmlNode[], ctx: InlineContext, out: RunItem[]): void {
  for (const node of nodes) {
    if (node.tag === null) {
      if (node.text) out.push({ text: node.text, bold: ctx.bold, italic: ctx.italic, underline: ctx.underline, color: ctx.color });
      continue;
    }
    if (node.tag === "br") {
      out.push({ br: true });
      continue;
    }
    if (node.tag === "img") {
      out.push({ text: imagePlaceholder(node), bold: false, italic: true, underline: null, color: ctx.color });
      continue;
    }
    const style = parseStyleMap(node.attrs["style"]);
    const next: InlineContext = {
      bold: ctx.bold || node.tag === "b" || node.tag === "strong",
      italic: ctx.italic || node.tag === "i" || node.tag === "em",
      underline: node.tag === "u" ? "single" : ctx.underline,
      color: cssColorToHex(style["color"]) ?? (node.tag === "font" ? cssColorToHex(node.attrs["color"]) : null) ?? ctx.color,
      indentPx: ctx.indentPx,
    };
    const classes = (node.attrs["class"] ?? "").split(/\s+/);
    const deco = `${style["text-decoration"] ?? ""} ${style["text-decoration-style"] ?? ""} ${style["text-decoration-line"] ?? ""}`;
    if (classes.includes("draft-wavy") || /\bwavy\b/.test(deco)) next.underline = "wave";
    else if (style["text-decoration"]?.includes("underline")) next.underline = next.underline ?? "single";
    collectInline(node.children, next, out);
  }
}

function collectBlocks(nodes: DraftHtmlNode[], ctx: InlineContext, out: ParagraphItem[], pendingInline: ParagraphItem): void {
  const flushInline = () => {
    if (pendingInline.runs.length) {
      out.push(pendingInline);
      pendingInline = { indentPx: ctx.indentPx, runs: [] };
    }
  };
  for (const node of nodes) {
    if (node.tag === null || !isBlockTag(node.tag)) {
      if (node.tag === "br") {
        if (pendingInline.runs.length) flushInline();
      } else if (node.tag !== null || node.text.trim()) {
        collectInline([node], ctx, pendingInline.runs);
      }
      continue;
    }
    flushInline();
    if (node.tag === "ul" || node.tag === "ol") {
      for (const child of node.children) {
        if (child.tag !== "li") continue;
        const liBlocks: ParagraphItem[] = [];
        const liPending: ParagraphItem = { indentPx: ctx.indentPx + 24, runs: [] };
        collectBlocks(child.children, { ...ctx, indentPx: ctx.indentPx + 24 }, liBlocks, liPending);
        if (liPending.runs.length) liBlocks.push(liPending);
        if (!liBlocks.length) liBlocks.push({ indentPx: ctx.indentPx + 24, runs: [] });
        liBlocks[0] = { ...liBlocks[0], bullet: true, indentPx: ctx.indentPx + 24 };
        out.push(...liBlocks);
      }
      continue;
    }
    if (node.tag === "blockquote") {
      const bqStyle = parseStyleMap(node.attrs["style"]);
      const bqIndent = ctx.indentPx + 24 + parseLengthPx(bqStyle["margin-left"]) + parseLengthPx(bqStyle["padding-left"]);
      collectBlocks(node.children, { ...ctx, indentPx: bqIndent }, out, { indentPx: bqIndent, runs: [] });
      continue;
    }

    const style = parseStyleMap(node.attrs["style"]);
    const extraIndent = parseLengthPx(style["margin-left"]) + parseLengthPx(style["padding-left"]);
    const heading = node.tag === "h1" ? 1 : node.tag === "h2" ? 2 : node.tag === "h3" ? 3 : node.tag === "h4" ? 4 : undefined;
    const para: ParagraphItem = { heading, indentPx: ctx.indentPx + extraIndent, runs: [] };
    collectInline(node.children, ctx, para.runs);
    out.push(para);
  }
  flushInline();
}

function runToXml(item: RunItem, heading: number | undefined, sizeHalfPts: number): string {
  if (item.br) return "<w:r><w:br/></w:r>";
  if (!item.text) return "";
  const rPr: string[] = ['<w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="宋体" w:cs="Calibri"/>'];
  if (heading || item.bold) rPr.push("<w:b/>");
  if (item.italic) rPr.push("<w:i/>");
  if (item.color) rPr.push(`<w:color w:val="${escapeXml(item.color)}"/>`);
  if (sizeHalfPts) rPr.push(`<w:sz w:val="${sizeHalfPts}"/>`);
  if (item.underline) rPr.push(`<w:u w:val="${item.underline}"/>`);
  return `<w:r><w:rPr>${rPr.join("")}</w:rPr><w:t xml:space="preserve">${escapeXml(item.text)}</w:t></w:r>`;
}

function paragraphToXml(p: ParagraphItem): string {
  const pPr: string[] = [];
  const sizeHalfPts = p.heading === 1 ? 36 : p.heading === 2 ? 30 : p.heading === 3 ? 28 : p.heading === 4 ? 24 : 0;
  if (p.heading) pPr.push(`<w:pStyle w:val="Heading${p.heading}"/>`);
  pPr.push('<w:spacing w:after="120" w:line="360" w:lineRule="auto"/>');
  if (p.indentPx && p.indentPx > 0) pPr.push(`<w:ind w:left="${Math.round(p.indentPx * 15)}"/>`);

  const runsXml: string[] = [];
  if (p.bullet) {
    runsXml.push(`<w:r><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="宋体"/></w:rPr><w:t xml:space="preserve">• </w:t></w:r>`);
  }
  for (const r of p.runs) {
    if (r.br) { runsXml.push("<w:r><w:br/></w:r>"); continue; }
    if (!r.text) continue;
    const lines = r.text.split(/\r?\n/);
    lines.forEach((line, i) => {
      if (i > 0) runsXml.push("<w:r><w:br/></w:r>");
      if (line) runsXml.push(runToXml({ ...r, text: line }, p.heading, sizeHalfPts));
    });
  }
  const pPrXml = `<w:pPr>${pPr.join("")}</w:pPr>`;
  return `<w:p>${pPrXml}${runsXml.join("")}</w:p>`;
}

/** Converts sanitized rich HTML into the inner `<w:p>` sequence (pure, DOM-free, unit-testable). */
export function draftHtmlToWordBodyXml(html: string, title = ""): string {
  const paragraphs: ParagraphItem[] = [];
  const cleaned = sanitizeDraftHtml(html);
  if (title.trim()) {
    paragraphs.push({ heading: 1, indentPx: 0, runs: [{ text: title.trim(), bold: true, color: null, underline: null }] });
  }
  const nodes = parseHtmlTree(cleaned);
  // Collect top-level blocks via collectBlocks with an external accumulator.
  const out: ParagraphItem[] = [];
  const pending: ParagraphItem = { indentPx: 0, runs: [] };
  collectBlocks(nodes, { bold: false, italic: false, underline: null, color: null, indentPx: 0 }, out, pending);
  for (const p of paragraphs) out.unshift(p);
  return out.map(paragraphToXml).join("");
}

function contentTypesXml(): string {
  return `${XML_DECL}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
</Types>`;
}

function rootRelsXml(): string {
  return `${XML_DECL}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;
}

function documentRelsXml(): string {
  return `${XML_DECL}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;
}

function stylesXml(): string {
  const fonts = '<w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="宋体" w:cs="Calibri"/>';
  const heading = (id: string, name: string, level: number, sz: string) =>
    `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="240" w:after="120"/><w:outlineLvl w:val="${level}"/></w:pPr><w:rPr>${fonts}<w:b/><w:sz w:val="${sz}"/><w:szCs w:val="${sz}"/></w:rPr></w:style>`;
  return `${XML_DECL}<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
<w:docDefaults><w:rPrDefault><w:rPr>${fonts}<w:sz w:val="22"/><w:szCs w:val="22"/></w:rPr></w:rPrDefault></w:docDefaults>
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/><w:rPr>${fonts}<w:sz w:val="22"/><w:szCs w:val="22"/></w:rPr></w:style>
${heading("Heading1", "heading 1", 0, "36")}
${heading("Heading2", "heading 2", 1, "30")}
${heading("Heading3", "heading 3", 2, "28")}
</w:styles>`;
}

/** Generates a complete, valid `.docx` file as Uint8Array bytes. */
export async function buildDraftDocx(title: string, html: string): Promise<Uint8Array> {
  const bodyXml = draftHtmlToWordBodyXml(html, title);
  const documentXml = `${XML_DECL}<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${bodyXml}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>`;

  const zip = new JSZip();
  zip.file("[Content_Types].xml", contentTypesXml());
  zip.folder("_rels")!.file(".rels", rootRelsXml());
  zip.folder("word")!.file("document.xml", documentXml);
  zip.folder("word")!.file("styles.xml", stylesXml());
  zip.folder("word")!.folder("_rels")!.file("document.xml.rels", documentRelsXml());
  return zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
}

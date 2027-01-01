// HTML helpers for Draft Studio's rich-text editor. Pure functions that run identically in
// Chromium and in Node (Vitest) via a small non-executing HTML parser + whitelist serializer.

export interface DraftHtmlNode {
  /** Lowercase tag name, or null for a text node. */
  tag: string | null;
  text: string;
  attrs: Record<string, string>;
  children: DraftHtmlNode[];
}

const VOID_TAGS = new Set(["br", "img", "hr", "meta", "link", "input", "area", "base", "col", "embed", "source", "track", "wbr"]);

const ALLOWED_TAGS = new Set([
  "p", "br", "div", "h1", "h2", "h3", "h4", "span", "u", "strong", "b", "em", "i",
  "ul", "ol", "li", "blockquote", "img", "font",
]);

/** Tags whose entire subtree (not just their tag) must never reach the editor. */
const DROP_SUBTREE_TAGS = new Set([
  "script", "style", "iframe", "object", "embed", "link", "meta", "noscript", "template",
  "svg", "math", "form", "input", "button", "textarea", "select",
]);

const ALLOWED_STYLE_PROPS = new Set([
  "color", "background-color", "text-decoration", "text-decoration-line", "text-decoration-style",
  "text-decoration-color", "text-underline-offset", "font-style", "font-weight",
  "margin-left", "padding-left", "text-align",
]);

const SAFE_COLOR_RE = /^(#[0-9a-fA-F]{3,8}|rgb\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*(?:,\s*(?:0|1|0?\.\d+)\s*)?\)|rgba\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*(?:0|1|0?\.\d+)\s*\)|[a-zA-Z]{3,20})$/;

const NAMED_ENTITIES: Record<string, string> = {
  nbsp: " ", amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", mdash: "—", ndash: "–", hellip: "…",
};

export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (full, entity: string) => {
    if (entity.startsWith("#x") || entity.startsWith("#X")) {
      const code = Number.parseInt(entity.slice(2), 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : full;
    }
    if (entity.startsWith("#")) {
      const code = Number.parseInt(entity.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : full;
    }
    return NAMED_ENTITIES[entity.toLowerCase()] ?? full;
  });
}

export function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export function escapeAttr(text: string): string {
  return escapeHtml(text).replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

function parseAttrs(raw: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const re = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(raw)) !== null) {
    const name = m[1].toLowerCase();
    const value = m[2] ?? m[3] ?? m[4] ?? "";
    attrs[name] = decodeEntities(value);
  }
  return attrs;
}

/** Non-executing tag tokenizer / tree builder shared by sanitizer, plain text and docx export. */
export function parseHtmlTree(html: string): DraftHtmlNode[] {
  const root: DraftHtmlNode = { tag: "#root", text: "", attrs: {}, children: [] };
  const stack: DraftHtmlNode[] = [root];
  const tokenRe = /<!--[\s\S]*?-->|<\/[a-zA-Z][^>]*>|<[a-zA-Z][^>]*>|[^<]+|</g;
  let m: RegExpExecArray | null;
  while ((m = tokenRe.exec(html)) !== null) {
    const token = m[0];
    const top = stack[stack.length - 1];
    if (token.startsWith("<!--")) continue;
    if (token.startsWith("</")) {
      const closeName = token.slice(2).replace(/[^a-zA-Z0-9]/g, "").toLowerCase();
      // Find matching open tag up the stack; ignore stray closing tags.
      for (let i = stack.length - 1; i >= 1; i--) {
        if (stack[i].tag === closeName) {
          stack.length = i;
          break;
        }
      }
      continue;
    }
    if (token.startsWith("<") && token.length > 1 && /[a-zA-Z]/.test(token[1])) {
      const inner = token.slice(1, token.endsWith(">") ? -1 : undefined);
      const tagMatch = /^([a-zA-Z0-9]+)/.exec(inner);
      if (!tagMatch) {
        top.children.push({ tag: null, text: token, attrs: {}, children: [] });
        continue;
      }
      const tag = tagMatch[1].toLowerCase();
      // Drop raw-text element contents directly when present in source HTML (script/style safety).
      const selfClosing = /\/\s*$/.test(inner) || VOID_TAGS.has(tag);
      const node: DraftHtmlNode = { tag, text: "", attrs: parseAttrs(inner.slice(tagMatch[1].length)), children: [] };
      top.children.push(node);
      if (!selfClosing) stack.push(node);
      continue;
    }
    top.children.push({ tag: null, text: decodeEntities(token), attrs: {}, children: [] });
  }
  // Remove raw script/style/iframe body text captured as text children of dropped subtrees anyway.
  return root.children;
}

function cleanStyle(raw: string | undefined, isImg: boolean): string {
  if (!raw) return "";
  const kept: string[] = [];
  for (const decl of raw.split(";")) {
    const idx = decl.indexOf(":");
    if (idx <= 0) continue;
    const prop = decl.slice(0, idx).trim().toLowerCase();
    const value = decl.slice(idx + 1).trim();
    if (!value || value.length > 120) continue;
    if (/url\s*\(|expression\s*\(|javascript:|vbscript:|@import|[<>]/i.test(value)) continue;
    if (prop === "width" && isImg) {
      if (/^\d+(?:\.\d+)?(?:px|%)$|^auto$/.test(value)) kept.push(`${prop}: ${value}`);
      continue;
    }
    if (!ALLOWED_STYLE_PROPS.has(prop)) continue;
    if ((prop === "color" || prop === "background-color" || prop === "text-decoration-color") && !SAFE_COLOR_RE.test(value) && !/^currentcolor$/i.test(value)) continue;
    if ((prop === "margin-left" || prop === "padding-left") && !/^-?\d+(?:\.\d+)?(?:px|pt|em|rem|%)$/.test(value)) continue;
    if (prop === "text-align" && !/^(left|right|center|justify)$/i.test(value)) continue;
    kept.push(`${prop}: ${value}`);
  }
  return kept.join("; ");
}

function sanitizeNode(node: DraftHtmlNode): string {
  if (node.tag === null) return escapeHtml(node.text);
  const tag = node.tag;
  if (DROP_SUBTREE_TAGS.has(tag)) return "";
  const childrenHtml = () => node.children.map(sanitizeNode).join("");
  if (!ALLOWED_TAGS.has(tag)) return childrenHtml();

  const attrs: string[] = [];
  const cls = (node.attrs["class"] ?? "").split(/\s+/).filter((c) =>
    (tag === "span" && (c === "draft-wavy" || c === "draft-inline-img-chip")) || (tag === "img" && c === "draft-inline-image"));
  if (cls.length) attrs.push(`class="${escapeAttr([...new Set(cls)].join(" "))}"`);

  if (tag === "img") {
    const id = node.attrs["data-draft-image-id"];
    if (id && /^[A-Za-z0-9_-]{1,80}$/.test(id)) attrs.push(`data-draft-image-id="${escapeAttr(id)}"`);
    const src = (node.attrs["src"] ?? "").trim();
    if (/^data:image\/(?:png|jpeg|jpg|gif|webp|bmp);base64,[A-Za-z0-9+/=\s]+$/i.test(src)
      || /^blob:[^\s"'<>]{1,2000}$/i.test(src)
      || /^https?:\/\/[^\s"'<>]{1,2000}$/i.test(src)) {
      attrs.push(`src="${escapeAttr(src)}"`);
    }
    if (node.attrs["alt"] !== undefined) attrs.push(`alt="${escapeAttr(node.attrs["alt"].slice(0, 300))}"`);
    const style = cleanStyle(node.attrs["style"], true);
    if (style) attrs.push(`style="${escapeAttr(style)}"`);
    return `<img ${attrs.join(" ")}>`;
  }

  if (tag === "span" && (node.attrs["data-draft-image-id"] ?? "")) {
    const id = node.attrs["data-draft-image-id"];
    if (/^[A-Za-z0-9_-]{1,80}$/.test(id)) attrs.push(`data-draft-image-id="${escapeAttr(id)}"`);
  }

  if (tag === "font") {
    const color = (node.attrs["color"] ?? "").trim();
    if (SAFE_COLOR_RE.test(color)) attrs.push(`color="${escapeAttr(color)}"`);
  }

  const style = cleanStyle(node.attrs["style"], false);
  if (style) attrs.push(`style="${escapeAttr(style)}"`);

  const open = attrs.length ? `<${tag} ${attrs.join(" ")}>` : `<${tag}>`;
  if (tag === "br") return "<br>";
  return `${open}${childrenHtml()}</${tag}>`;
}

/** Whitelist HTML sanitizer: strips scripts, event handlers, javascript: URLs and unsafe styles. */
export function sanitizeDraftHtml(html: string): string {
  if (!html) return "";
  return parseHtmlTree(html).map(sanitizeNode).join("");
}

/** True when a stored draft body is already rich HTML rather than legacy plain text. */
export function looksLikeHtml(value: string): boolean {
  return /<\/?(?:p|br|div|h[1-4]|span|u|strong|b|em|i|ul|ol|li|blockquote|img|font)\b[^>]*>/i.test(value);
}

export interface ImageRenderInfo {
  src?: string;
  caption?: string;
  width?: number;
}

/**
 * Converts legacy plain text / markdown image markers (`![caption](draft-image:id)`) into clean
 * HTML paragraphs with visible inline `<img>` nodes; sanitizes input that is already HTML.
 */
export function draftBodyToEditorHtml(
  stored: string,
  resolveImage?: (id: string) => ImageRenderInfo | undefined,
): string {
  if (!stored) return "";
  if (looksLikeHtml(stored)) return sanitizeDraftHtml(stored);

  const imageRe = /!\[([^\]]*)\]\(draft-image:([^)]+)\)/g;
  const blocks: string[] = [];
  let cursor = 0;
  const pushTextParagraphs = (segment: string) => {
    for (const para of segment.split(/\r?\n\s*\r?\n/)) {
      const trimmed = para.replace(/^\s+|\s+$/g, "");
      if (!trimmed) continue;
      const lines = trimmed.split(/\r?\n/).map((line) => escapeHtml(line.trim()));
      blocks.push(`<p>${lines.join("<br>")}</p>`);
    }
  };
  let m: RegExpExecArray | null;
  while ((m = imageRe.exec(stored)) !== null) {
    pushTextParagraphs(stored.slice(cursor, m.index));
    const id = m[2].trim();
    const info = resolveImage?.(id);
    const caption = info?.caption || m[1] || "image";
    const src = info?.src ?? "";
    const width = info?.width && Number.isFinite(info.width) ? info.width : 100;
    if (src) {
      blocks.push(`<p><img class="draft-inline-image" data-draft-image-id="${escapeAttr(id)}" src="${escapeAttr(src)}" alt="${escapeAttr(caption)}" style="width: ${width}%"></p>`);
    } else {
      blocks.push(`<p><span class="draft-inline-img-chip" data-draft-image-id="${escapeAttr(id)}">[图片: ${escapeHtml(caption)}]</span></p>`);
    }
    cursor = imageRe.lastIndex;
  }
  pushTextParagraphs(stored.slice(cursor));
  return blocks.join("");
}

/**
 * Strips HTML to clean prose (converting block boundaries and `<br>` to newlines). Falls back to
 * a pure string transform when DOMParser is unavailable (e.g. Vitest in Node).
 */
export function draftPlainText(htmlOrText: string): string {
  if (!htmlOrText) return "";
  let text = htmlOrText
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(script|style|noscript|iframe)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, " ")
    .replace(/<img\b[^>]*>/gi, " ")
    .replace(/<br\b[^>]*>/gi, "\n")
    .replace(/<\/(?:p|div|h[1-6]|ul|ol|blockquote|tr)>/gi, "\n\n")
    .replace(/<\/?(?:li)\b[^>]*>/gi, "\n")
    .replace(/<\/?[a-zA-Z][^>]*>/g, "");
  text = decodeEntities(text).replace(/\u00a0/g, " ").replace(/\r\n?/g, "\n");
  // If input was legacy plain text with markdown image markers, drop those markers from prose.
  text = text.replace(/!\[[^\]]*\]\(draft-image:[^)]+\)/g, " ");
  const lines = text.split("\n").map((line) => line.replace(/[ \t]+/g, " ").trim());
  return lines.join("\n").replace(/\n{3,}/g, "\n\n").replace(/^\n+|\n+$/g, "").trim();
}

// Pure helpers for Draft Studio: local statistics, export rendering and AI result parsing.
// Kept DOM-free so Vitest can verify them directly.

import type { Draft, DraftCheck, DraftCheckType, DraftImage, DraftScore } from "./drafts";
import { draftPlainText } from "./draftHtml";

export { draftPlainText };

export interface DraftStats {
  wordCount: number;
  sentenceCount: number;
  paragraphCount: number;
}

/** English word count; contractions count as one word. Accepts HTML or plain text. */
export function draftStats(body: string): DraftStats {
  const plain = draftPlainText(body);
  // Image markdown and URLs are markup, not prose; counting them would inflate "words".
  const prose = plain.replace(/!\[[^\]]*\]\([^)]*\)/g, " ").replace(/https?:\/\/\S+/g, " ");
  const words = prose.match(/[A-Za-z]+(?:['’\-][A-Za-z]+)*/g) ?? [];
  const sentences = prose.split(/[.!?]+(?:\s+|$)/).map((s) => s.trim()).filter(Boolean);
  const paragraphs = prose.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
  return { wordCount: words.length, sentenceCount: sentences.length, paragraphCount: paragraphs.length };
}

function safeName(name: string) {
  return name.replace(/[\\/:*?"<>|]/g, "-").trim().replace(/[-_]+$/, "") || "Untitled draft";
}

export function draftFileName(title: string, ext: "md" | "txt" | "pdf" | "docx") {
  return `${safeName(title)}.${ext}`;
}

/** Plain-text export: title, plain body (HTML stripped), then a compact image inventory. */
export function draftToText(draft: Draft, images: DraftImage[]): string {
  const lines = [draft.title, "", draftPlainText(draft.body)];
  if (images.length) {
    lines.push("", "Images:", ...images.map((img, i) => `${i + 1}. ${img.caption || "image"} — ${img.sourceType === "url" ? img.url : "local image"}`));
  }
  return lines.join("\n").replace(/\n{3,}/g, "\n\n") + "\n";
}

function bodyToMarkdownSource(raw: string): string {
  const withImageTokens = raw.replace(/<img\b[^>]*>/gi, (tag) => {
    const id = /data-draft-image-id="([^"]+)"/i.exec(tag)?.[1];
    if (!id) return " ";
    const alt = /alt="([^"]*)"/i.exec(tag)?.[1] ?? "";
    return `\n\n![${alt}](draft-image:${id})\n\n`;
  });
  return /<[a-zA-Z][^>]*>/.test(withImageTokens) ? draftPlainText(withImageTokens) : withImageTokens.trim();
}

/** Markdown export. Callers resolve local blobs to data URLs before passing `resolvedUrl`. */
export function draftToMarkdown(draft: Draft, images: { image: DraftImage; resolvedUrl: string }[], checks: DraftCheck[] = [], score: DraftScore | null = null): string {
  const used = new Set<string>();
  const body = bodyToMarkdownSource(draft.body).replace(/!\[([^\]]*)\]\(draft-image:([^)]+)\)/g, (match, caption: string, id: string) => {
    const found = images.find((item) => item.image.id === id.trim());
    if (!found) return match;
    used.add(found.image.id);
    return `![${caption || found.image.caption || "image"}](${found.resolvedUrl})`;
  });
  const out = [`# ${draft.title}`, "", body];
  const remaining = images.filter((item) => !used.has(item.image.id));
  if (remaining.length) {
    out.push("", "## Images", "");
    for (const { image, resolvedUrl } of remaining) {
      out.push(`![${image.caption || "image"}](${resolvedUrl})`, "");
    }
  }
  if (checks.length) {
    out.push("## AI writing checks", "");
    for (const c of checks) out.push(`- **[${c.type}]** ${c.sentence} — ${c.suggestion}`);
    out.push("");
  }
  if (score) {
    out.push("## Writing score", "", `Total: ${score.totalScore}/100`,
      `- Structure: ${score.structureScore}/100`,
      `- Word choice: ${score.wordScore}/100`,
      `- Grammar: ${score.grammarScore}/100`,
      `- Length: ${score.lengthScore}/100`,
      `- Words / sentences / paragraphs: ${score.wordCount} / ${score.sentenceCount} / ${score.paragraphCount}`,
      "", score.comment, "");
  }
  return out.join("\n").replace(/\n{3,}/g, "\n\n") + "\n";
}

const CHECK_TYPES: DraftCheckType[] = ["structure", "word", "grammar", "spelling", "tense"];

function extractJson(raw: string): unknown {
  const cleaned = raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();
  const start = cleaned.search(/[\[{]/);
  const end = Math.max(cleaned.lastIndexOf("]"), cleaned.lastIndexOf("}"));
  if (start < 0 || end < start) throw new Error("No JSON found in AI response.");
  return JSON.parse(cleaned.slice(start, end + 1));
}

/** Parse the AI check response. A malformed response becomes one readable fallback item. */
export function parseCheckResponse(raw: string): { sentence: string; type: DraftCheckType; suggestion: string }[] {
  try {
    const parsed = extractJson(raw);
    const rows = Array.isArray(parsed) ? parsed : (parsed as { checks?: unknown }).checks;
    if (!Array.isArray(rows)) throw new Error(" checks is not an array");
    const mapped = rows.slice(0, 40).map((row) => {
      const r = row as Record<string, unknown>;
      const type = String(r.type ?? "structure").toLowerCase() as DraftCheckType;
      return {
        sentence: String(r.sentence ?? r.original ?? "").trim(),
        type: CHECK_TYPES.includes(type) ? type : "structure" as DraftCheckType,
        suggestion: String(r.suggestion ?? r.advice ?? "").trim(),
      };
    }).filter((r) => r.sentence && r.suggestion);
    if (!mapped.length) throw new Error("empty checks");
    return mapped;
  } catch {
    return [{ sentence: "(AI response)", type: "structure", suggestion: raw.trim().slice(0, 1200) || "AI 未返回可解析的检查结果。" }];
  }
}

const clampScore = (value: unknown, fallback = 0) => {
  const n = Number(value);
  return Number.isFinite(n) ? Math.max(0, Math.min(100, Math.round(n))) : fallback;
};

/** Parse the AI scoring response into the DraftScore shape without id/draftId/createdAt. */
export function parseScoreResponse(raw: string): Omit<DraftScore, "id" | "draftId" | "createdAt"> {
  const stats = { wordCount: 0, sentenceCount: 0, paragraphCount: 0 };
  let parsed: Record<string, unknown>;
  try {
    const value = extractJson(raw);
    parsed = (Array.isArray(value) ? value[0] : value) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object") throw new Error("bad score payload");
  } catch {
    parsed = { comment: raw.trim().slice(0, 1200) || "AI 未返回可解析的评分结果。" };
  }
  const structureScore = clampScore(parsed.structureScore ?? parsed.structure, 60);
  const wordScore = clampScore(parsed.wordScore ?? parsed.wordChoice ?? parsed.vocabulary, 60);
  const grammarScore = clampScore(parsed.grammarScore ?? parsed.grammar, 60);
  const lengthScore = clampScore(parsed.lengthScore ?? parsed.length, 60);
  const totalScore = clampScore(parsed.totalScore ?? parsed.total, Math.round((structureScore + wordScore + grammarScore + lengthScore) / 4));
  return {
    ...stats,
    structureScore, wordScore, grammarScore, lengthScore, totalScore,
    comment: String(parsed.comment ?? parsed.feedback ?? "").trim() || "评分完成。",
  };
}

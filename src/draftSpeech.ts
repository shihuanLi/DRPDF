// Pure helpers for local offline TTS (speechSynthesis) and word-by-word read-along
// highlighting via the CSS Custom Highlight API. No DOM mutation of editor content.

export interface VoiceLike {
  lang: string;
  name?: string;
  default?: boolean;
  localService?: boolean;
}

export interface NodeOffset {
  nodeIndex: number;
  /** Start offset of this node's text inside the joined readText. */
  start: number;
  /** End offset (exclusive) of this node's text inside the joined readText. */
  end: number;
}

export interface ReadPlan {
  readText: string;
  segments: NodeOffset[];
}

export interface DomReadPlan extends ReadPlan {
  nodes: Text[];
}

const WORD_CHAR = /[A-Za-z0-9'’\-]/;

/** Ranks an English voice for naturalness. Windows SAPI ships several robotic voices
 *  (Microsoft Mark is the harshest); neural/natural voices and the warmer SAPI voices
 *  (Zira, David, Samantha, Google/OpenAI-style names) read with far better prosody. */
export function scoreEnglishVoice(voice: VoiceLike): number {
  const lang = (voice.lang || "").replace(/_/g, "-").toLowerCase();
  if (!lang.startsWith("en")) return -1;
  let score = lang === "en-us" ? 50 : 35;
  const name = (voice.name || "").toLowerCase();
  if (/natural|neural|online|enhanced|premium|studio|multilingual/.test(name)) score += 60;
  if (/samantha|karen|aria|jenny|guy|ava|sonia|zoe|google|apple|microsoft zira|microsoft david/.test(name)) score += 30;
  if (/microsoft mark|mark -|espeak|compact|robotic/.test(name)) score -= 40;
  if (voice.localService === false) score -= 8; // prefer fully offline voices on ties
  return score;
}

/** Prefer the most natural English voice available; null when none is installed. */
export function pickEnglishVoice(voices: readonly VoiceLike[]): VoiceLike | null {
  let best: VoiceLike | null = null;
  let bestScore = -1;
  for (const voice of voices) {
    const score = scoreEnglishVoice(voice);
    if (score > bestScore) { best = voice; bestScore = score; }
  }
  return best;
}

export function englishVoices(voices: readonly VoiceLike[]): VoiceLike[] {
  return voices
    .filter((v) => scoreEnglishVoice(v) >= 0)
    .sort((a, b) => scoreEnglishVoice(b) - scoreEnglishVoice(a));
}

/**
 * Builds a speakable string from ordered text-node strings plus the exact offset
 * range of each node inside it. A single space is inserted between adjacent nodes
 * only when both sides have text without existing whitespace, so word boundaries
 * across element boundaries stay natural while offsets remain 1:1 with the DOM.
 */
export function buildReadPlanFromNodes(texts: readonly string[]): ReadPlan {
  let readText = "";
  const segments: NodeOffset[] = [];
  for (let i = 0; i < texts.length; i++) {
    const text = texts[i] ?? "";
    if (!text) {
      segments.push({ nodeIndex: i, start: readText.length, end: readText.length });
      continue;
    }
    const prev = i > 0 ? (texts[i - 1] ?? "") : "";
    if (i > 0 && prev.trim() && !/\s$/.test(prev) && !/^\s/.test(text)) readText += " ";
    const start = readText.length;
    readText += text;
    segments.push({ nodeIndex: i, start, end: readText.length });
  }
  return { readText, segments };
}

/**
 * Maps a speech boundary charIndex/charLength to a single text node and its local
 * [start, end) offsets. Handles boundary positions at node edges and separator gaps.
 */
export function offsetToRange(map: readonly NodeOffset[], charIndex: number, charLength = 0): NodeOffset | null {
  if (!map.length || !Number.isFinite(charIndex)) return null;
  const index = Math.max(0, Math.floor(charIndex));
  let chosen: NodeOffset | null = null;
  for (const segment of map) {
    if (index >= segment.start && index < segment.end) { chosen = segment; break; }
  }
  if (!chosen) {
    // Gap (inserted separator) or exact end of a node: prefer the next node's start.
    for (const segment of map) {
      if (segment.start >= index && segment.end > segment.start) { chosen = segment; break; }
    }
  }
  if (!chosen) {
    // Beyond the last node: clamp to the last non-empty node's tail.
    for (let i = map.length - 1; i >= 0; i--) {
      if (map[i].end > map[i].start) { chosen = map[i]; break; }
    }
  }
  if (!chosen || chosen.end <= chosen.start) return null;
  const len = chosen.end - chosen.start;
  const localStart = Math.max(0, Math.min(len - 1, index - chosen.start));
  const localEnd = Math.min(len, localStart + Math.max(1, Math.round(charLength || 1)));
  return { nodeIndex: chosen.nodeIndex, start: localStart, end: localEnd };
}

/** Expands a local offset inside one text node to the surrounding word span. */
export function wordSpanInNode(text: string, offset: number, length = 0): { start: number; end: number } | null {
  if (!text) return null;
  const at = Math.max(0, Math.min(text.length - 1, Math.floor(offset)));
  const reported = Math.max(0, Math.round(length));
  let start = at;
  let end = Math.min(text.length, Math.max(at + 1, at + reported));
  if (reported <= 1) {
    // Engines that report no word length: infer the word around the boundary.
    if (WORD_CHAR.test(text[at])) {
      while (start > 0 && WORD_CHAR.test(text[start - 1])) start--;
      while (end < text.length && WORD_CHAR.test(text[end])) end++;
    } else if (reported === 0) {
      // Punctuation or whitespace: highlight that single character rather than jumping.
      end = at + 1;
    }
  }
  return { start, end };
}

export interface SentenceChunk {
  text: string;
  /** Start offset of this chunk inside the original string (for boundary alignment). */
  start: number;
}

/**
 * Splits a passage into sentence-sized chunks for natural TTS prosody. A single long
 * utterance makes SAPI voices read in a flat, word-by-word drone and can hit Chromium's
 * ~15s speech cutoff. Chunk offsets stay exact so onboundary charIndex still maps 1:1.
 */
export function splitSentences(text: string, maxLen = 220): SentenceChunk[] {
  const chunks: SentenceChunk[] = [];
  let start = 0;
  const n = text.length;
  while (start < n) {
    while (start < n && /\s/.test(text[start])) start++;
    if (start >= n) break;
    let end = Math.min(n, start + maxLen);
    // Cut at the first sentence terminator within maxLen (not a decimal like "5 V").
    const term = /[.!?。！？]+(?=\s|$)/g;
    term.lastIndex = start;
    const m = term.exec(text);
    if (m && m.index + m[0].length <= end) {
      end = m.index + m[0].length;
    } else if (end < n) {
      // No terminator within maxLen: break at the last space so words aren't split.
      const space = text.lastIndexOf(" ", end);
      if (space > start + maxLen * 0.4) end = space + 1;
    }
    while (end < n && /\s/.test(text[end])) end++;
    const piece = text.slice(start, end).trim();
    if (piece) chunks.push({ text: piece, start });
    start = end;
  }
  return chunks;
}

/** Walks an editor element's text nodes to produce the read plan used by speechSynthesis. */
export function buildReadPlan(root: HTMLElement): DomReadPlan {
  const nodes: Text[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (node) => (node.parentElement?.closest(".draft-inline-img-chip") ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  });
  let current = walker.nextNode();
  while (current) {
    nodes.push(current as Text);
    current = walker.nextNode();
  }
  const plan = buildReadPlanFromNodes(nodes.map((n) => n.nodeValue ?? ""));
  return { ...plan, nodes };
}

/** Builds a DOM Range for the word currently being spoken (or null if unmappable). */
export function createWordHighlightRange(plan: DomReadPlan, charIndex: number, charLength = 0): Range | null {
  const hit = offsetToRange(plan.segments, charIndex, charLength);
  if (!hit) return null;
  const node = plan.nodes[hit.nodeIndex];
  if (!node || !node.isConnected) return null;
  const span = wordSpanInNode(node.nodeValue ?? "", hit.start, hit.end - hit.start);
  if (!span) return null;
  const range = document.createRange();
  try {
    range.setStart(node, span.start);
    range.setEnd(node, span.end);
    return range;
  } catch {
    return null;
  }
}

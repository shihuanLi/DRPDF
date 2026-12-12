// M4 FR-16/21/31: export vocabulary, sentences and Anki decks to CSV/TSV,
// import vocabulary back from CSV, and back up/restore everything as JSON.
//
// Pure functions only — no DOM, no database, no Blob. This keeps the format
// logic independently testable and reusable by both the desktop UI and the
// standalone browser verification page.
//
// Anki uses a Tab-separated "Basic" note format: Front<TAB>Back. We emit
// UTF-8 BOM so Excel/Anki on Windows detect the encoding correctly, and we
// escape tabs/newlines/quotes so a single field never splits into two.

import type { VocabEntry, SentenceEntry } from "./collection";

// ── low-level CSV / TSV codec ────────────────────────────────────────────

// Spreadsheet formula-injection guard (OWASP). Word/meaning/context come from
// external PDFs and dictionaries, so an exported cell beginning with one of
// these characters would be executed as a formula when opened in Excel/WPS.
const FORMULA_PREFIXES = new Set(["=", "+", "-", "@", "\t", "\r"]);

/** Prefix a dangerous leading character with an apostrophe so sheets treat the cell as text. */
function neutralizeFormula(s: string): string {
  return s.length > 0 && FORMULA_PREFIXES.has(s[0]) ? "'" + s : s;
}

/** Undo neutralizeFormula on import so export → import round-trips losslessly.
 *  Only strips ' when followed by a dangerous char — leaves real words like 'hood intact. */
export function denormalizeFormula(s: string): string {
  return s.length > 1 && s[0] === "'" && FORMULA_PREFIXES.has(s[1]) ? s.slice(1) : s;
}

/** Escape one field for CSV (comma delimiter) or TSV (tab delimiter). */
function escapeField(value: unknown, delimiter: string, sanitize: boolean): string {
  let s = value == null ? "" : String(value);
  if (sanitize) s = neutralizeFormula(s);
  if (/[",\r\n]/.test(s) || (delimiter === "\t" && s.includes("\t"))) {
    return '"' + s.replace(/"/g, '""') + '"';
  }
  return s;
}

/** Serialize rows to CSV or TSV with UTF-8 BOM and CRLF line endings.
 *  `sanitize` enables the spreadsheet formula guard; exported collections set it true. */
export function encodeDelimited(rows: unknown[][], delimiter = ",", bom = true, sanitize = false): string {
  const body = rows.map(row => row.map(cell => escapeField(cell, delimiter, sanitize)).join(delimiter)).join("\r\n");
  return (bom ? "\uFEFF" : "") + body + "\r\n";
}

/**
 * Parse CSV/TSV into rows, handling quoted fields with embedded delimiter,
 * escaped double quotes ("") and newlines. Tolerates a UTF-8 BOM and a
 * trailing newline. Skips completely empty rows.
 */
export function parseDelimited(text: string, delimiter = ","): string[][] {
  const src = text.charCodeAt(0) === 0xFEFF ? text.slice(1) : text;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') { field += '"'; i += 2; continue; }
        quoted = false; i++; continue;
      }
      field += ch; i++; continue;
    }
    if (ch === '"' && field === "") { quoted = true; i++; continue; }
    if (ch === delimiter) { row.push(field); field = ""; i++; continue; }
    if (ch === "\r" || ch === "\n") {
      // swallow CRLF as one line break
      if (ch === "\r" && src[i + 1] === "\n") i++;
      row.push(field); field = "";
      if (row.some(c => c !== "")) rows.push(row);
      row = []; i++; continue;
    }
    field += ch; i++;
  }
  if (field !== "" || row.length) { row.push(field); if (row.some(c => c !== "")) rows.push(row); }
  return rows;
}

// ── vocabulary CSV ───────────────────────────────────────────────────────

export const VOCAB_CSV_HEADER = [
  "word", "display", "phonetic", "pos", "meaning", "definition", "example",
  "docId", "docName", "page", "context", "tags", "reviewCount", "nextReview",
  "fsrsState", "fsrsStability", "fsrsDifficulty", "fsrsReps", "fsrsLapses",
  "createdAt",
] as const;

function iso(ms: number | null | undefined): string {
  return ms == null ? "" : new Date(ms).toISOString();
}

function parseMs(value: string | undefined): number | null {
  if (!value) return null;
  const n = Number(value);
  if (Number.isFinite(n) && value.trim() === String(n)) return n;
  const t = Date.parse(value);
  return Number.isFinite(t) ? t : null;
}

function parseNum(value: string | undefined): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

/** All vocabulary fields as a CSV table (FR-18 fields + FSRS memory state). */
export function vocabularyCsv(words: VocabEntry[]): string {
  const rows: unknown[][] = [VOCAB_CSV_HEADER as unknown as string[]];
  for (const w of words) {
    rows.push([
      w.word, w.display, w.phonetic, w.pos, w.meaning, w.definition, w.example,
      w.docId, w.docName, w.page, w.context, (w.tags || []).join(";"), w.reviewCount, iso(w.nextReview),
      w.fsrsState ?? "", w.fsrsStability ?? "", w.fsrsDifficulty ?? "",
      w.fsrsReps ?? "", w.fsrsLapses ?? "", iso(w.createdAt),
    ]);
  }
  return encodeDelimited(rows, ",", true, true);
}

export interface ImportResult {
  entries: VocabEntry[]; // rows that were parsed into a valid word
  skipped: number;       // rows rejected (no word / malformed)
  duplicates: number;    // rows whose word already existed in `existing`
}

/**
 * Parse a vocabulary CSV (our own export or a minimal external word list with
 * just a `word` column). Returns entries ready to persist; callers decide how
 * to merge using the `duplicates` count.
 */
export function parseVocabularyCsv(text: string, existingWords: string[] = []): ImportResult {
  const rows = parseDelimited(text, ",");
  if (rows.length === 0) return { entries: [], skipped: 0, duplicates: 0 };
  const header = rows[0].map(h => h.trim().toLowerCase());
  const hasHeader = header.includes("word");
  const idx = (name: string) => header.indexOf(name.toLowerCase());
  const dataRows = hasHeader ? rows.slice(1) : rows;
  const seen = new Set(existingWords.map(w => w.toLowerCase()));
  const entries: VocabEntry[] = [];
  let skipped = 0, duplicates = 0;
  const now = Date.now();

  for (const r of dataRows) {
    const get = (i: number) => (i >= 0 ? denormalizeFormula((r[i] ?? "").trim()) : "");
    const word = hasHeader ? get(idx("word")) : (r[0] ?? "").trim();
    if (!word) { skipped++; continue; }
    const key = word.toLowerCase();
    if (seen.has(key)) { duplicates++; continue; }
    seen.add(key);
    const tagsRaw = hasHeader ? get(idx("tags")) : "";
    const created = parseMs(hasHeader ? get(idx("createdAt")) : "") ?? now;
    entries.push({
      id: crypto.randomUUID(),
      word: key,
      display: hasHeader ? (get(idx("display")) || word) : word,
      phonetic: hasHeader ? get(idx("phonetic")) : "",
      pos: hasHeader ? get(idx("pos")) : "",
      meaning: hasHeader ? get(idx("meaning")) : "",
      definition: hasHeader ? get(idx("definition")) : "",
      example: hasHeader ? get(idx("example")) : "",
      docId: hasHeader ? get(idx("docId")) : "",
      docName: hasHeader ? get(idx("docName")) : "",
      page: hasHeader ? parseNum(get(idx("page"))) : 0,
      context: hasHeader ? get(idx("context")) : "",
      tags: tagsRaw ? tagsRaw.split(";").map(t => t.trim()).filter(Boolean) : [],
      mastery: 0,
      reviewCount: hasHeader ? parseNum(get(idx("reviewCount"))) : 0,
      nextReview: hasHeader ? parseMs(get(idx("nextReview"))) : null,
      fsrsState: hasHeader && idx("fsrsState") >= 0 ? parseNum(get(idx("fsrsState"))) : undefined,
      fsrsStability: hasHeader && idx("fsrsStability") >= 0 ? parseNum(get(idx("fsrsStability"))) : undefined,
      fsrsDifficulty: hasHeader && idx("fsrsDifficulty") >= 0 ? parseNum(get(idx("fsrsDifficulty"))) : undefined,
      fsrsReps: hasHeader && idx("fsrsReps") >= 0 ? parseNum(get(idx("fsrsReps"))) : undefined,
      fsrsLapses: hasHeader && idx("fsrsLapses") >= 0 ? parseNum(get(idx("fsrsLapses"))) : undefined,
      createdAt: created,
      updatedAt: now,
    });
  }
  return { entries, skipped, duplicates };
}

// ── Anki deck (Basic note: Front / Back + optional extra fields) ─────────

/**
 * Anki "Basic" TSV: Front, Back, then optional phonetics/example/context.
 * Import into Anki with Fields separated by Tab; maps to Front/Back by default.
 */
export function ankiTsv(words: VocabEntry[]): string {
  const rows: string[][] = [];
  for (const w of words) {
    const front = w.phonetic ? `${w.display} /${w.phonetic}/` : w.display;
    const backParts = [w.meaning || w.definition || ""];
    if (w.pos) backParts.push(`(${w.pos})`);
    const back = backParts.filter(Boolean).join(" ");
    const extra = [w.example, w.context && `Context: ${w.context}`, w.docName && w.page ? `Source: ${w.docName} p.${w.page}` : ""].filter(Boolean).join("<br>");
    rows.push([front, back, extra]);
  }
  return encodeDelimited(rows, "\t", true, true);
}

// ── sentence CSV ─────────────────────────────────────────────────────────

const SENTENCE_HEADER = ["sourceText", "translation", "docName", "page", "words", "createdAt"] as const;

export function sentencesCsv(sentences: SentenceEntry[]): string {
  const rows: unknown[][] = [SENTENCE_HEADER as unknown as string[]];
  for (const s of sentences) {
    rows.push([s.sourceText, s.translation, s.docName, s.page, (s.words || []).join(";"), iso(s.createdAt)]);
  }
  return encodeDelimited(rows, ",", true, true);
}

// ── full JSON backup / restore ──────────────────────────────────────────

export interface BackupBundle {
  schemaVersion: 1;
  exportedAt: string;
  vocabulary: VocabEntry[];
  sentences: SentenceEntry[];
}

export function backupJson(vocabulary: VocabEntry[], sentences: SentenceEntry[]): string {
  const bundle: BackupBundle = {
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    vocabulary,
    sentences,
  };
  return JSON.stringify(bundle, null, 2) + "\n";
}

export interface RestoreResult {
  vocabulary: VocabEntry[];
  sentences: SentenceEntry[];
}

/** Parse a backup JSON. Throws a descriptive Error on invalid/foreign files. */
export function parseBackupJson(text: string): RestoreResult {
  let parsed: unknown;
  try { parsed = JSON.parse(text); }
  catch { throw new Error("不是有效的 JSON 文件"); }
  if (!parsed || typeof parsed !== "object") throw new Error("备份文件格式错误");
  const b = parsed as Partial<BackupBundle>;
  if (!Array.isArray(b.vocabulary) || !Array.isArray(b.sentences)) {
    throw new Error("缺少 vocabulary / sentences 字段");
  }
  return { vocabulary: b.vocabulary as VocabEntry[], sentences: b.sentences as SentenceEntry[] };
}

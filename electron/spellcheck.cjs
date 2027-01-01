// Offline English spellcheck service backed by the bundled ECDICT word list (`dict.json`).
// Builds a lowercase `Set<string>` once via 4 MB streaming chunks (~1.5s), then answers
// batch checks and edit-distance-1 suggestions purely from memory (never via linear searchWord).

const fs = require("node:fs");
const path = require("node:path");

const CHUNK_BYTES = 4 * 1024 * 1024;
const MAX_WORDS_PER_CALL = 2000;
const MAX_SUGGESTIONS = 5;

let wordSet = null;
let buildPromise = null;
let buildError = null;

function resolveDictPath() {
  const candidates = [
    path.join(__dirname, "..", "node_modules", "ecdict", "data", "dict.json"),
  ];
  try {
    candidates.push(path.join(path.dirname(require.resolve("ecdict/package.json")), "data", "dict.json"));
  } catch { /* package not resolvable via require.resolve */ }
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  throw new Error("ECDICT dict.json not found");
}

function extractWordsFromText(text, intoSet) {
  const re = /"word":\s*"((?:[^"\\]|\\.)*)"/g;
  let m;
  while ((m = re.exec(text)) !== null) {
    let w = m[1];
    if (w.includes("\\")) {
      try { w = JSON.parse(`"${w}"`); } catch { w = w.replace(/\\"/g, '"').replace(/\\\\/g, "\\"); }
    }
    const lower = w.toLowerCase();
    if (/^[a-z][a-z'-]{0,62}$/.test(lower)) intoSet.add(lower);
  }
  return re.lastIndex;
}

/** Extracts only complete matches whose closing quote is inside `data`; returns { leftover, count }. */
function processChunk(data, intoSet) {
  const re = /"word":\s*"((?:[^"\\]|\\.)*)"/g;
  let lastEnd = 0;
  let m;
  while ((m = re.exec(data)) !== null) {
    let w = m[1];
    if (w.includes("\\")) {
      try { w = JSON.parse(`"${w}"`); } catch { w = w.replace(/\\"/g, '"').replace(/\\\\/g, "\\"); }
    }
    const lower = w.toLowerCase();
    if (/^[a-z][a-z'-]{0,62}$/.test(lower)) intoSet.add(lower);
    lastEnd = re.lastIndex;
  }
  return { leftover: data.slice(lastEnd) };
}

function ensureIndex() {
  if (wordSet) return Promise.resolve(wordSet);
  if (buildError) return Promise.reject(new Error(buildError));
  if (buildPromise) return buildPromise;

  buildPromise = new Promise((resolve, reject) => {
    let file;
    try { file = resolveDictPath(); } catch (err) { reject(err); return; }
    const set = new Set();
    const stream = fs.createReadStream(file, { encoding: "utf8", highWaterMark: CHUNK_BYTES });
    let leftover = "";
    stream.on("data", (chunk) => {
      const combined = leftover + chunk;
      const result = processChunk(combined, set);
      // Safety cap: leftover normally only holds the tail after the last `"word"` match (<1 KB).
      leftover = result.leftover.length > 1024 * 1024 ? result.leftover.slice(-4096) : result.leftover;
    });
    stream.on("error", reject);
    stream.on("end", () => {
      extractWordsFromText(leftover, set);
      resolve(set);
    });
  }).then((set) => {
    wordSet = set;
    return set;
  }).catch((err) => {
    buildError = err instanceof Error ? err.message : String(err);
    throw err;
  });

  return buildPromise;
}

function isStemKnown(word, set) {
  if (word.length >= 4 && word.endsWith("ies") && set.has(`${word.slice(0, -3)}y`)) return true;
  if (word.length >= 3 && word.endsWith("s") && !word.endsWith("ss") && set.has(word.slice(0, -1))) return true;
  if (word.length >= 4 && word.endsWith("es") && set.has(word.slice(0, -2))) return true;
  if (word.length >= 4 && word.endsWith("ed")) {
    if (set.has(word.slice(0, -2)) || set.has(word.slice(0, -1))) return true;
  }
  if (word.length >= 5 && word.endsWith("ing")) {
    const stem = word.slice(0, -3);
    if (set.has(stem) || set.has(`${stem}e`)) return true;
  }
  return false;
}

/** True if token should be checked (false for very short tokens, digits, internal capitals). */
function shouldCheckToken(clean) {
  if (!clean || clean.length <= 2) return false;
  if (/\d/.test(clean)) return false;
  // Allow a single leading capital ("Hello"), skip camelCase / ALL-CAPS-with-letters like iPhone, NewYork, NASA.
  if (/[A-Z]/.test(clean.slice(1))) return false;
  return true;
}

function normalizeToken(raw) {
  return raw.trim().replace(/['’](?:s|t|re|ve|ll|d)$/i, "");
}

function checkSingleLower(lower, set) {
  if (set.has(lower)) return true;
  return isStemKnown(lower, set);
}

const ALPHABET = "abcdefghijklmnopqrstuvwxyz";

/** Edit-distance-1 candidates (deletes, swaps, replaces, inserts) filtered by the in-memory Set. */
function suggestionsFor(lower, set, limit = MAX_SUGGESTIONS) {
  if (!/^[a-z]+$/.test(lower)) return [];
  const found = new Set();
  const len = lower.length;
  for (let i = 0; i < len; i++) {
    const del = lower.slice(0, i) + lower.slice(i + 1);
    if (set.has(del)) found.add(del);
    if (i < len - 1) {
      const swap = lower.slice(0, i) + lower[i + 1] + lower[i] + lower.slice(i + 2);
      if (set.has(swap)) found.add(swap);
    }
    for (let c = 0; c < ALPHABET.length; c++) {
      const ch = ALPHABET[c];
      if (ch !== lower[i]) {
        const rep = lower.slice(0, i) + ch + lower.slice(i + 1);
        if (set.has(rep)) found.add(rep);
      }
      const ins = lower.slice(0, i) + ch + lower.slice(i);
      if (set.has(ins)) found.add(ins);
    }
  }
  if (len < 40) {
    for (let c = 0; c < ALPHABET.length; c++) {
      const ins = lower + ALPHABET[c];
      if (set.has(ins)) found.add(ins);
    }
  }
  found.delete(lower);
  const ranked = [...found].map((candidate) => {
    let score = 0;
    if (candidate[0] === lower[0]) score -= 20;
    score += Math.abs(candidate.length - len) * 3;
    if (lower.length > 3 && candidate.startsWith(lower.slice(0, 2))) score -= 5;
    score += Math.abs(candidate.charCodeAt(0) - lower.charCodeAt(0)) * 0.05;
    return { candidate, score };
  });
  ranked.sort((a, b) => a.score - b.score || a.candidate.localeCompare(b.candidate));
  return ranked.slice(0, limit).map((entry) => entry.candidate);
}

async function checkWords(rawWords) {
  const set = await ensureIndex();
  const list = Array.isArray(rawWords) ? rawWords : [];
  const seen = new Set();
  const unique = [];
  for (const item of list) {
    if (typeof item !== "string") continue;
    const trimmed = item.trim();
    if (!trimmed || trimmed.length > 64 || seen.has(trimmed)) continue;
    seen.add(trimmed);
    unique.push(trimmed);
    if (unique.length >= MAX_WORDS_PER_CALL) break;
  }

  const misspelled = {};
  for (const token of unique) {
    const clean = normalizeToken(token);
    if (!shouldCheckToken(clean)) continue;
    if (clean.includes("-")) {
      const parts = clean.split("-").map((p) => p.toLowerCase()).filter(Boolean);
      const badParts = parts.filter((p) => !checkSingleLower(p, set));
      if (badParts.length) misspelled[token.toLowerCase()] = suggestionsFor(badParts[0], set);
      continue;
    }
    const lower = clean.toLowerCase();
    if (checkSingleLower(lower, set)) continue;
    misspelled[lower] = suggestionsFor(lower, set);
  }
  return { ready: true, misspelled, error: null };
}

/** Registers IPC handlers through Folio's trusted-sender `handle` wrapper and warms the index. */
function register(handle) {
  handle("folio:spellcheck-words", async (_event, payload) => {
    try {
      return await checkWords(payload?.words ?? []);
    } catch (err) {
      return { ready: false, misspelled: {}, error: err instanceof Error ? err.message : String(err) };
    }
  });
  handle("folio:spellcheck-status", () => ({
    ready: !!wordSet,
    building: !!buildPromise && !wordSet && !buildError,
    error: buildError,
  }));
  // Warm the index shortly after startup so first typing never waits on disk I/O.
  const timer = setTimeout(() => { void ensureIndex().catch(() => {}); }, 400);
  if (typeof timer.unref === "function") timer.unref();
}

module.exports = { register, ensureIndex, checkWords, suggestionsFor };

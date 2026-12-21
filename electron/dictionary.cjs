// Offline English-Chinese dictionary, running in the main process so the 119 MB index never enters the renderer.
// The `ecdict` npm package loads its data once on first query and keeps it in this process's memory.
//
// This is the "read" side of FR-34 / FR-09. Future online engines plug in behind the same
// `lookup` / `translate` shape exposed on the preload bridge; the renderer never knows which engine answered.

const { isZh } = require("./locale.cjs");

let dict = null;
let loadError = null;

function load() {
  if (dict || loadError) return { dict, error: loadError };
  try {
    // Lazy require: a broken dictionary must not take down the whole reader at startup.
    const ecdict = require("ecdict");
    dict = ecdict;
  } catch (error) {
    loadError = error instanceof Error ? error.message : String(error);
  }
  return { dict, error: loadError };
}

/** Normalizes the raw ECDICT record into the shape the renderer's word card consumes. */
function toWordCard(entry, query) {
  if (!entry) return null;
  return {
    word: entry.word || query,
    entry: entry.entry || query,
    lemma: entry.lemma || entry.word || query,
    phonetic: entry.phonetic || "",
    definition: entry.definition || "",
    translation: entry.translation || "",
    pos: entry.pos || "",
    collins: entry.collins || "",
    oxford: entry.oxford || "",
    tag: entry.tag || "",
    exchange: entry.exchange || "",
    frequency: entry.frequency ?? null,
    level: entry.level ?? null,
  };
}

/** FR-05: single-word lookup, with lemma fallback (e.g. "embedded" -> "embed"). */
function lookup(query) {
  const { dict: d, error } = load();
  if (!d || typeof query !== "string" || !query.trim()) {
    return { ok: false, error: error || (isZh() ? "查询无效" : "Invalid query"), entry: null };
  }
  const word = query.trim();
  try {
    let entry = d.searchWord(word, { caseInsensitive: true });
    let via = "direct";
    if (!entry && d.findLemma) {
      const lemma = d.findLemma(word, true);
      if (lemma && lemma.word && lemma.word.toLowerCase() !== word.toLowerCase()) {
        entry = d.searchWord(lemma.word, { caseInsensitive: true });
        via = "lemma";
      }
    }
    const card = toWordCard(entry, word);
    // An entry with no Chinese translation is not a useful hit (e.g. junk queries can
    // still resolve to an empty shell record). Treat it as not found.
    const found = !!card && !!(card.translation || card.definition);
    if (card) card.via = via;
    return { ok: found, entry: found ? card : null, error: found ? null : (isZh() ? "未找到" : "Not found") };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err), entry: null };
  }
}

/**
 * FR-06: offline sentence translation placeholder.
 * There is no local neural translator in the bundle, so the renderer labels this result "offline".
 * Word-by-word glosses come from the dictionary; M4 can swap in a local model behind this same method.
 */
function translateSentence(text) {
  const { dict: d, error } = load();
  if (!d || typeof text !== "string" || !text.trim()) {
    return { ok: false, error: error || (isZh() ? "查询无效" : "Invalid query"), text: "", glosses: [], translation: "" };
  }
  const source = text.trim().slice(0, 4000);
  const tokens = source.split(/\s+/).filter(Boolean).slice(0, 120);
  const glosses = [];
  const seen = new Set();
  for (const token of tokens) {
    const clean = token.replace(/[^A-Za-z'-]/g, "").toLowerCase();
    if (clean.length < 2 || seen.has(clean)) continue;
    seen.add(clean);
    try {
      const entry = d.searchWord(clean, { caseInsensitive: true });
      // ECDICT stores line breaks as the two literal chars "\\n", not a real newline.
      // Splitting on a real newline leaves the entire multi-sense blob in one gloss.
      const raw = entry?.translation || entry?.definition || "";
      if (raw) {
        const firstLine = raw.split(/\\n|\n/)[0].replace(/^[a-z]+\.\s*/i, "").trim();
        if (firstLine) glosses.push({ word: clean, meaning: firstLine.slice(0, 60) });
      }
    } catch { /* one bad token never breaks the sentence */ }
  }
  return {
    ok: true,
    text: source,
    glosses,
    translation: glosses.map((g) => g.meaning).join(" / "),
    engine: "offline-gloss",
  };
}

/** Registers IPC handlers through Folio's trusted-sender `handle` wrapper. */
function register(handle) {
  handle("folio:dictionary-lookup", (_event, query) => lookup(query));
  handle("folio:dictionary-translate", (_event, text) => translateSentence(text));
  handle("folio:dictionary-status", () => {
    const { error } = load();
    return { ok: !error, error: error || null, engine: "ECDICT", entries: 770000 };
  });
}

module.exports = { register, lookup, translateSentence };

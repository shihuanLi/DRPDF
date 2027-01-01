// Translation adapters (FR-09 / FR-10 / FR-34).
//
// The renderer never talks to the dictionary package directly: every engine implements the same
// `TranslateAdapter` shape. Today the desktop engine calls the main process over the preload bridge;
// the browser edition falls back to a tiny built-in table so the verification page works offline.
// A future online engine only needs to implement this interface — no call site changes.

import { readSetting, writeSetting } from "./preferences";
import { enhanceGlossTranslation } from "./lib/offlineTranslate";

export interface WordCardData {
  word: string;
  entry: string;
  lemma: string;
  phonetic: string;
  definition: string;
  translation: string;
  pos: string;
  collins: string;
  oxford: string;
  tag: string;
  exchange: string;
  frequency: number | null;
  level: number | null;
  via?: "direct" | "lemma";
}

export interface SentenceTranslation {
  ok: boolean;
  text: string;
  glosses: { word: string; meaning: string }[];
  translation: string;
  engine?: string;
  error?: string;
}

export interface TranslateAdapter {
  readonly name: string;
  lookupWord(word: string): Promise<WordCardData | null>;
  translateSentence(text: string): Promise<SentenceTranslation>;
}

// ── Tiny browser fallback ─────────────────────────────────────────────────────────────────────
// Not a full dictionary: just enough common reading terms to exercise the UI when there is no
// Electron bridge. The desktop app never uses this table.
const BROWSER_WORDS: Record<string, [string, string]> = {
  register: ["ˈredʒɪstə", "n. 寄存器；记录；登记簿　vt. 记录，注册"],
  embedded: ["ɪmˈbedɪd", "adj. 嵌入式的；深植的（原形 embed）"],
  embed: ["ɪmˈbed", "vt. 使嵌入；使深留脑中"],
  firmware: ["ˈfɜːmweə", "n. [计] 固件"],
  buffer: ["ˈbʌfə", "n. 缓冲区；缓冲器　vt. 缓冲"],
  interrupt: ["ˌɪntəˈrʌpt", "n./vt. 中断；打断"],
  protocol: ["ˈprəʊtəkɒl", "n. 协议；规程；议定书"],
  registermap: ["ˈredʒɪstə mæp", "n. 寄存器映射表"],
  smoke: ["sməʊk", "n. 烟；烟雾　v. 冒烟；吸烟"],
  signal: ["ˈsɪɡnəl", "n. 信号；征兆　v. 发信号"],
  threshold: ["ˈθreʃhəʊld", "n. 阈值；门槛；界限"],
  volatile: ["ˈvɒlətaɪl", "adj. 易变的；挥发性的；（计算机）非持久的"],
  clock: ["klɒk", "n. 时钟；钟　v. 计时"],
  peripheral: ["pəˈrɪfərəl", "n. 外设　adj. 外围的；次要的"],
  memory: ["ˈmeməri", "n. 存储器；内存；记忆"],
  handler: ["ˈhændlə", "n. 处理程序；处理器"],
  context: ["ˈkɒntekst", "n. 上下文；语境；环境"],
  stack: ["stæk", "n. 栈；堆栈；堆叠"],
};

function browserLookup(word: string): WordCardData | null {
  const key = word.toLowerCase().replace(/[^a-z'-]/g, "");
  if (!key) return null;
  const hit = BROWSER_WORDS[key];
  if (!hit) return null;
  return {
    word: key,
    entry: key,
    lemma: key,
    phonetic: hit[0],
    definition: "",
    translation: hit[1],
    pos: "",
    collins: "",
    oxford: "",
    tag: "",
    exchange: "",
    frequency: null,
    level: null,
    via: "direct",
  };
}

// ── Desktop adapter ───────────────────────────────────────────────────────────────────────────
const desktopAdapter: TranslateAdapter = {
  name: "ECDICT (offline)",
  async lookupWord(word) {
    const bridge = window.folioDesktop?.dictionary;
    if (!bridge) return browserLookup(word);
    const result = await bridge.lookup(word);
    return result.ok ? result.entry : browserLookup(word);
  },
  async translateSentence(text) {
    const bridge = window.folioDesktop?.dictionary;
    if (!bridge) {
      const words = text.split(/\s+/).filter((w) => /[A-Za-z]/.test(w)).slice(0, 60);
      const glosses = words
        .map((w) => {
          const entry = browserLookup(w.replace(/[^A-Za-z'-]/g, ""));
          return entry ? { word: w, meaning: entry.translation.split(/[；;]/)[0].trim() } : null;
        })
        .filter((g): g is { word: string; meaning: string } => !!g);
      return { ok: true, text, glosses, translation: glosses.map((g) => g.meaning).join(" / "), engine: "browser-gloss" };
    }
    return bridge.translate(text);
  },
};

// ── Cached wrapper (FR-10) ────────────────────────────────────────────────────────────────────
const WORD_CACHE_KEY = "folio.reader.wordCache";
const SENTENCE_CACHE_KEY = "folio.reader.sentenceCache";
const CACHE_LIMIT = 500;
const USE_CACHE = readSetting("folio.reader.translationCache") !== "off";

function readCache<T>(key: string): Record<string, T> {
  if (!USE_CACHE) return {};
  try {
    const raw = readSetting(key);
    return raw ? (JSON.parse(raw) as Record<string, T>) : {};
  } catch {
    return {};
  }
}

function writeCache<T>(key: string, cache: Record<string, T>) {
  if (!USE_CACHE) return;
  const entries = Object.entries(cache);
  if (entries.length > CACHE_LIMIT) {
    // Keep the most recently inserted half. Insertion order is the recency signal here.
    cache = Object.fromEntries(entries.slice(entries.length - CACHE_LIMIT / 2));
  }
  writeSetting(key, JSON.stringify(cache));
}

let wordCache = readCache<WordCardData | null>(WORD_CACHE_KEY);
let sentenceCache = readCache<SentenceTranslation>(SENTENCE_CACHE_KEY);

/** The cached adapter — every call site goes through this single implementation. */
export const translator: TranslateAdapter = {
  name: desktopAdapter.name,
  async lookupWord(word) {
    const key = word.toLowerCase().trim();
    if (!key) return null;
    if (USE_CACHE && Object.prototype.hasOwnProperty.call(wordCache, key)) return wordCache[key];
    const result = await desktopAdapter.lookupWord(key);
    if (USE_CACHE) {
      wordCache[key] = result;
      writeCache(WORD_CACHE_KEY, wordCache);
    }
    return result;
  },
  async translateSentence(text) {
    const key = text.trim().slice(0, 2000);
    if (USE_CACHE && Object.prototype.hasOwnProperty.call(sentenceCache, key)) return sentenceCache[key];
    const result = await desktopAdapter.translateSentence(text);
    // M14/T03: enhance only the two offline gloss engines; online/AI engines pass through
    // unchanged. The enhanced result is cached under the same key so the next read is instant.
    const final = /^(browser-gloss|offline-gloss)$/.test(result.engine ?? "")
      ? { ...result, ...enhanceGlossTranslation({
          text: result.text,
          glosses: result.glosses,
          translation: result.translation,
          engine: result.engine ?? "",
        }) }
      : result;
    if (USE_CACHE) {
      sentenceCache[key] = final;
      writeCache(SENTENCE_CACHE_KEY, sentenceCache);
    }
    return final;
  },
};

/** Cached single-word lookup — the entry point used by the reader's click handler. */
export function lookupWord(word: string): Promise<WordCardData | null> {
  return translator.lookupWord(word);
}

/** Cached sentence gloss — the entry point used by the selection popover. */
export function translateSentence(text: string): Promise<SentenceTranslation> {
  return translator.translateSentence(text);
}

export function clearTranslationCache() {
  wordCache = {};
  sentenceCache = {};
  writeCache(WORD_CACHE_KEY, wordCache);
  writeCache(SENTENCE_CACHE_KEY, sentenceCache);
}

/** Exposed for the settings dialog / verification page. */
export function getDictionaryStatus() {
  return window.folioDesktop?.dictionary?.status() ??
    Promise.resolve({ ok: true, error: null, engine: "Browser fallback", entries: Object.keys(BROWSER_WORDS).length });
}

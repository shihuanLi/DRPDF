// M14 (T03): offline whole-sentence translation enhancement.
//
// Both offline engines (browser-gloss in the renderer, offline-gloss in Electron) return a
// SentenceTranslation whose `translation` is just the word-by-word glosses joined by " / ".
// That is accurate but reads like a word list. This module post-processes that result in the
// renderer only — it never touches the IPC, the Electron engines, or the adapter interface —
// so every offline engine benefits from one implementation and online/AI engines stay intact.
//
// The enhancement is deliberately conservative: phrases are matched on exact lowercase token
// sequences (longest first), a few common surface patterns get a light reorder, and if nothing
// matches the ORIGINAL translation is kept. Any exception returns the input untouched, so the
// result is never worse than what the engines already produced.

export interface Gloss { word: string; meaning: string }

export interface GlossResult {
  text: string;
  glosses: Gloss[];
  translation: string;
  engine: string;
}

/**
 * High-frequency English phrases mapped to a compact Chinese gloss.
 * Longer phrases are always tried before shorter ones so "in order to" wins over "in order".
 * Static data only — no AI, no network, safe to ship offline.
 */
export const PHRASE_TABLE: Record<string, string> = {
  // 5-word
  "on the other hand": "另一方面",
  "take advantage of": "利用",
  "in the meantime": "与此同时",
  "as a matter of fact": "事实上",
  "be on the lookout for": "留意",
  "make the most of": "充分利用",
  "have a good command of": "精通",
  "keep an eye on": "留意",
  "lose track of": "忘记",
  "play an important role in": "扮演重要角色",
  "get the hang of": "掌握窍门",
  // 4-word
  "in order to": "为了",
  "as well as": "以及",
  "take care of": "照顾",
  "according to": "根据",
  "because of": "因为",
  "a lot of": "许多",
  "make sure": "确保",
  "be able to": "能够",
  "look forward to": "期待",
  "in addition to": "除…之外",
  "on behalf of": "代表",
  "in charge of": "负责",
  "in front of": "在…前面",
  "in the face of": "面对",
  "in the course of": "在…过程中",
  "in the event of": "万一",
  "in light of": "鉴于",
  "in place of": "代替",
  "in praise of": "赞扬",
  "in return for": "作为回报",
  "in search of": "寻找",
  "in terms of": "就…而言",
  "in the wake of": "紧随…之后",
  "with regard to": "关于",
  "with respect to": "关于",
  "with the exception of": "除…之外",
  "on the basis of": "基于",
  "on the part of": "就…而言",
  "on the point of": "正要…的时候",
  "at the expense of": "以…为代价",
  "at the hands of": "由…所为",
  "at the top of": "在…顶端",
  "by means of": "通过",
  "by virtue of": "凭借",
  "by reason of": "由于",
  "for the sake of": "为了",
  "for fear of": "唯恐",
  "for the first time": "第一次",
  "from time to time": "不时",
  "from the point of view of": "从…角度看",
  "due to the fact that": "由于",
  "make use of": "利用",
  "make sense of": "理解",
  "take into account": "考虑到",
  "take part in": "参加",
  "take the place of": "代替",
  "pay attention to": "注意",
  "pay a visit to": "拜访",
  "put an end to": "结束",
  "get hold of": "抓住",
  "get rid of": "摆脱",
  "get along with": "与…相处",
  "get in touch with": "与…联系",
  "keep in mind": "牢记",
  "keep track of": "记录",
  "keep pace with": "跟上",
  "lose sight of": "忽视",
  "catch sight of": "看见",
  "come up with": "想出",
  "come up against": "遭遇",
  "break away from": "脱离",
  "look down upon": "轻视",
  "look up to": "尊敬",
  "run out of": "用完",
  "be aware of": "意识到",
  "be fond of": "喜欢",
  "be proud of": "为…自豪",
  "be tired of": "厌倦",
  "be capable of": "能够",
  "be short of": "缺乏",
  "be sure of": "确信",
  "be worthy of": "值得",
  "be engaged in": "从事",
  "be concerned with": "与…有关",
  "be exposed to": "暴露于",
  "be subject to": "受…支配",
  "be superior to": "优于",
  "be inferior to": "劣于",
  "be prior to": "在…之前",
  "be familiar with": "熟悉",
  "be different from": "不同于",
  "be similar to": "类似于",
  "be responsible for": "对…负责",
  "be interested in": "对…感兴趣",
  "be satisfied with": "对…满意",
  "be based on": "基于",
  "be dependent on": "依赖于",
  "be independent of": "独立于",
  "as far as": "就…而言",
  "as soon as": "一…就",
  "as long as": "只要",
  "as if": "好像",
  "as though": "好像",
  "as for": "至于",
  "as to": "至于",
  "even if": "即使",
  "even though": "即使",
  "no matter": "无论",
  "rather than": "而不是",
  "instead of": "而不是",
  "apart from": "除…之外",
  "except for": "除…之外",
  "other than": "除…之外",
  "along with": "与…一起",
  "together with": "与…一起",
  "close to": "接近",
  "next to": "紧靠",
  "far from": "远离",
  "due to": "由于",
  "owing to": "由于",
  "thanks to": "多亏",
  "prior to": "在…之前",
  "previous to": "在…之前",
  "up to": "直到",
  "such as": "例如",
  "for example": "例如",
  "for instance": "例如",
  "that is": "也就是说",
  "in fact": "事实上",
  "in general": "一般来说",
  "in particular": "尤其",
  "in common": "共同",
  "in detail": "详细地",
  "in advance": "提前",
  "in time": "及时",
  "on time": "准时",
  "at least": "至少",
  "at most": "至多",
  "at once": "立刻",
  "at present": "目前",
  "by accident": "偶然",
  "by chance": "偶然",
  "by the way": "顺便说",
  "on purpose": "故意",
  "of course": "当然",
  "after all": "毕竟",
  "above all": "首先",
  "first of all": "首先",
  "in short": "简言之",
  "in other words": "换句话说",
  "to be honest": "说实话",
  "believe it or not": "信不信由你",
  "be about to": "即将",
  "be worth doing": "值得做",
  "had better": "最好",
  "would rather": "宁愿",
  "so that": "以便",
  "in case": "万一",
  "even so": "即便如此",
  "ever since": "自从",
  "ever after": "从此以后",
  "all of a sudden": "突然",
  "once in a while": "偶尔",
  "little by little": "逐渐",
  "step by step": "逐步",
  "day by day": "日复一日",
  "one after another": "一个接一个",
  "again and again": "再三",
  "more or less": "或多或少",
  "sooner or later": "迟早",
  "up and down": "上上下下",
  "here and there": "到处",
  "now and then": "不时",
  "far and wide": "到处",
  "in all": "总共",
  "in vain": "徒劳",
  "in doubt": "有疑问",
  "in order": "按顺序",
  "in turn": "依次",
  "in place": "就位",
  "in force": "生效",
  "in effect": "实际上",
  "in private": "私下",
  "in public": "公开地",
  "in good health": "身体健康",
  "in high spirits": "兴高采烈",
  "in low spirits": "情绪低落",
  "on the whole": "总体上",
  "on average": "平均",
  "on duty": "值班",
  "on sale": "出售",
  "on fire": "着火",
  "on guard": "警惕",
  "out of order": "出故障",
  "out of date": "过时",
  "out of work": "失业",
  "out of control": "失控",
  "out of breath": "上气不接下气",
  "under control": "受控制",
  "under way": "进行中",
  "under no circumstances": "决不",
  "at a loss": "困惑",
  "at random": "随机",
  "at work": "在工作中",
  "at home": "在家",
  "at large": "整体上",
  "at stake": "处于危险中",
  "at a glance": "一眼",
  "at any rate": "无论如何",
  "at the cost of": "以…为代价",
  "be in charge": "负责",
  "be out of": "用完",
  "be over": "结束",
  "be up to": "由…决定",
  "break down": "出故障",
  "break out": "爆发",
  "break up": "分手；解散",
  "bring about": "带来",
  "bring up": "提出；抚养",
  "carry out": "执行",
  "carry on": "继续",
  "come across": "偶遇",
  "come true": "实现",
  "deal with": "处理",
  "depend on": "取决于",
  "figure out": "弄清楚",
  "find out": "查明",
  "focus on": "专注于",
  "give up": "放弃",
  "give in": "屈服",
  "go through": "经历",
  "go over": "复习",
  "grow up": "长大",
  "hand in": "上交",
  "hold on": "稍等；坚持",
  "look after": "照顾",
  "look for": "寻找",
  "look into": "调查",
  "look like": "看起来像",
  "look up": "查阅",
  "point out": "指出",
  "put off": "推迟",
  "put up with": "忍受",
  "refer to": "指的是；参考",
  "result in": "导致",
  "result from": "由…造成",
  "set up": "建立",
  "set out": "出发",
  "show up": "出现",
  "stand for": "代表",
  "think about": "考虑",
  "think of": "想起",
  "think over": "仔细考虑",
  "turn out": "结果是",
  "turn on": "打开",
  "turn off": "关掉",
  "turn up": "出现；调大",
  "turn down": "拒绝；调小",
  "work out": "解决；锻炼",
  "worry about": "担心",
  "wait for": "等待",
  "listen to": "听",
  "learn from": "向…学习",
  "speak of": "谈到",
  "believe in": "相信",
  "suffer from": "遭受",
  "recover from": "从…恢复",
  "benefit from": "受益于",
  "result from this": "由此产生",
  "consist of": "由…组成",
  "consist in": "在于",
  "take after": "长得像",
  "take down": "记下",
  "take off": "起飞；脱下",
  "take over": "接管",
  "take up": "开始从事",
  "make up": "编造；组成",
  "make out": "辨认出",
  "make a difference": "产生影响",
  "make progress": "取得进步",
  "make sure of": "确保",
  "get on": "进展；上车",
  "get off": "下车",
  "get over": "克服",
  "get up": "起床",
  "get back": "回来",
  "get in": "进入",
  "get through": "完成；接通",
  "keep away": "远离",
  "keep off": "避开",
  "keep up": "保持",
  "keep on": "继续",
  "hold back": "阻止",
  "hold up": "举起；耽搁",
  "look into it": "调查一下",
  "call for": "需要",
  "call off": "取消",
  "call on": "拜访",
  "call up": "打电话",
  "ask for": "请求",
  "apply for": "申请",
  "apply to": "适用于",
  "account for": "解释；占比",
  "allow for": "考虑到",
  "answer for": "对…负责",
  "long for": "渴望",
  "search for": "寻找",
  "prepare for": "为…做准备",
  "provide for": "供养",
  "stand by": "支持；待命",
  "stand out": "突出",
  "sit down": "坐下",
  "lie down": "躺下",
  "slow down": "放慢",
  "speed up": "加速",
  "calm down": "冷静",
  "cheer up": "振作",
  "settle down": "安定下来",
  "break into": "闯入",
  "burst into": "突然…起来",
  "knock at": "敲门",
  "stare at": "凝视",
  "glance at": "瞥一眼",
  "laugh at": "嘲笑",
  "smile at": "对…微笑",
  "aim at": "瞄准",
  "arrive at": "到达",
  "look at": "看",
  "get to": "到达",
  "come to": "来到；总计",
  "refer back": "回顾",
  "write down": "写下",
  "write about": "写关于",
  "read out": "读出",
  "point to": "指向",
  "lead to": "导致",
  "stick to": "坚持",
  "object to": "反对",
  "adapt to": "适应",
  "adjust to": "适应",
  "respond to": "回应",
  "react to": "对…作出反应",
  "contribute to": "有助于",
  "amount to": "总计",
  "add up to": "合计为",
  "live up to": "不辜负",
  "hold true": "适用",
  "come into being": "形成",
  "make ends meet": "维持生计",
};

/** Phrases sorted by token count (then length) so the longest match always wins. */
const SORTED_PHRASES = Object.keys(PHRASE_TABLE).sort((a, b) => {
  const tokensA = a.split(" ").length;
  const tokensB = b.split(" ").length;
  return tokensB - tokensA || b.length - a.length;
});

/** Split text into lowercase word tokens, keeping only alphabetic words (with apostrophes). */
function tokenize(text: string): string[] {
  return (text.toLowerCase().match(/[a-z]+(?:'[a-z]+)?/g) ?? []);
}

/** First Chinese sense of a gloss meaning, trimmed to a readable length. */
function shortMeaning(meaning: string): string {
  return meaning.split(/[；;\\/\n]/)[0].replace(/^[a-z]+\.\s*/i, "").trim().slice(0, 60);
}

/**
 * Enhance a gloss-based offline translation.
 *
 * Strategy (in order):
 *   1. Merge consecutive source tokens that form a known phrase into one Chinese gloss.
 *   2. Lightly reorder common question / passive / "there be" surface patterns.
 *   3. Fall back to the original translation when nothing improved.
 *
 * The `engine` is always suffixed with "+phrases" so callers can tell the result was enhanced,
 * while the adapter interface and cache key stay byte-for-byte identical.
 */
export function enhanceGlossTranslation(input: GlossResult): GlossResult {
  try {
    const text = typeof input.text === "string" ? input.text : "";
    const glosses = Array.isArray(input.glosses) ? input.glosses : [];
    const original = typeof input.translation === "string" ? input.translation : "";
    const tokens = tokenize(text);

    // Build a lookup from the glosses the engine already fetched (first sense wins).
    const meaning = new Map<string, string>();
    for (const g of glosses) {
      if (!g || typeof g.word !== "string" || typeof g.meaning !== "string") continue;
      const key = g.word.toLowerCase();
      if (!meaning.has(key)) {
        const short = shortMeaning(g.meaning);
        if (short) meaning.set(key, short);
      }
    }

    // Pass 1: greedily merge the longest phrase at each token position.
    const pieces: string[] = [];
    let index = 0;
    let phraseHits = 0;
    while (index < tokens.length) {
      let matched = false;
      for (const phrase of SORTED_PHRASES) {
        const words = phrase.split(" ");
        if (words.length > tokens.length - index) continue;
        let fits = true;
        for (let k = 0; k < words.length; k++) {
          if (tokens[index + k] !== words[k]) { fits = false; break; }
        }
        if (fits) {
          pieces.push(PHRASE_TABLE[phrase]);
          phraseHits++;
          index += words.length;
          matched = true;
          break;
        }
      }
      if (matched) continue;
      const short = meaning.get(tokens[index]);
      if (short) pieces.push(short);
      index++;
    }

    // Pass 2: light surface reordering on a few very common patterns. Result strings are
    // concatenated (not slash-joined), so a phrase hit reads as a compact phrase instead of
    // the engine's original word-by-word "a / b / c" list.
    const lower = text.toLowerCase();
    const isQuestion = /^(?:do|does|did|is|are|was|were|am|can|could|will|would|should)\b/.test(lower);
    const isThereBe = /^there\s+(?:is|are|was|were|be)\b/.test(lower);
    const isPassive = /\b(?:is|are|was|were|be|been)\s+\w+(?:ed|en)\b/.test(lower);
    const improved = phraseHits > 0 || isQuestion || isThereBe || isPassive;

    let translation = original;
    if (improved && pieces.length > 0) {
      if (isQuestion && pieces.length >= 2) {
        // "Do you like it" → "你喜欢它吗？" (drop the auxiliary gloss, append question mark).
        translation = pieces.slice(1).join("") + "吗？";
      } else if (isThereBe && pieces.length >= 2) {
        // "there be" → "有…" (drop the "there" gloss).
        translation = "有" + pieces.slice(1).join("");
      } else if (isPassive && pieces.length >= 2) {
        // Passive → "被…" (light surface marker before the merged glosses).
        translation = "被" + pieces.slice(1).join("");
      } else {
        translation = pieces.join("");
      }
    }

    // Nothing useful produced — keep exactly what the engine returned.
    if (!translation.trim()) translation = original;
    return { ...input, translation, engine: `${input.engine}+phrases` };
  } catch {
    // The enhancer must never make the result worse than the engine's own output.
    return input;
  }
}

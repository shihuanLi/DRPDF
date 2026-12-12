// M3 FR-20: review session engine. Sits on top of collection.ts (IndexedDB) and
// fsrs.ts (pure scheduling), so neither layer needs to know about the other.
//
// Queue rule (FR-20 / T-12): a word is due when its nextReview <= now, or it has
// never been reviewed (M2 entries and freshly added words are pulled in as new cards).
// After a grade, the full FSRS card state is written back and survives restarts.

import { listWords, updateWord, type VocabEntry, type WordReviewPatch } from "./collection";
import { isDue, scheduleReview, type ReviewGrade, type ReviewOutcome } from "./fsrs";

/** Sort a set of words for review: soonest-due first, never-reviewed last. */
function byDue(a: VocabEntry, b: VocabEntry): number {
  const ad = a.nextReview ?? Infinity;
  const bd = b.nextReview ?? Infinity;
  return ad - bd || b.createdAt - a.createdAt;
}

/** Synchronous queue builder for the UI, which already holds the words in memory. */
export function filterDueWords(words: VocabEntry[], now: number = Date.now()): VocabEntry[] {
  return words.filter(w => isDue(w, now)).sort(byDue);
}

/** All words eligible for review now, soonest-due first; never-reviewed last. */
export async function listDueWords(now: number = Date.now()): Promise<VocabEntry[]> {
  return filterDueWords(await listWords(), now);
}

/** FR-20 home counter: 今日待复习数 (T-12 checks this after grading "不认识"). */
export async function countDueWords(now: number = Date.now()): Promise<number> {
  const words = await listWords();
  return words.filter(w => isDue(w, now)).length;
}

/** Words reviewed at least once during the calendar day containing `now`. */
export async function countReviewedToday(now: number = Date.now()): Promise<number> {
  const words = await listWords();
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  const end = start.getTime() + 86_400_000;
  return words.filter(w => w.fsrsLastReview != null && w.fsrsLastReview >= start.getTime() && w.fsrsLastReview < end).length;
}

export interface RateResult {
  entry: VocabEntry;       // updated row read back from storage
  outcome: ReviewOutcome;  // scheduling details (interval, next due, ...)
}

/** Grade a word and persist the new FSRS state. Returns the updated entry so the
 * review UI can show the computed interval immediately. */
export async function rateWord(entry: VocabEntry, grade: ReviewGrade, now: Date = new Date()): Promise<RateResult> {
  const outcome = scheduleReview(entry, grade, now);
  const patch: WordReviewPatch = {
    nextReview: outcome.nextReview,
    fsrsState: outcome.fsrsState,
    fsrsStability: outcome.fsrsStability,
    fsrsDifficulty: outcome.fsrsDifficulty,
    fsrsElapsedDays: outcome.fsrsElapsedDays,
    fsrsScheduledDays: outcome.fsrsScheduledDays,
    fsrsReps: outcome.fsrsReps,
    fsrsLapses: outcome.fsrsLapses,
    fsrsLearningSteps: outcome.fsrsLearningSteps,
    fsrsLastReview: outcome.fsrsLastReview,
  };
  await updateWord(entry.id, patch);
  const words = await listWords();
  const updated = words.find(w => w.id === entry.id) ?? { ...entry, ...patch };
  return { entry: updated, outcome };
}

/** A lightweight in-memory session over a due queue: tracks position and results
 * without re-querying storage on every card. The UI drives `rateCurrent`. */
export class ReviewSession {
  readonly queue: VocabEntry[];
  readonly total: number;
  position = 0;
  readonly graded: { id: string; grade: ReviewGrade; intervalDays: number }[] = [];

  constructor(queue: VocabEntry[]) {
    this.queue = queue;
    this.total = queue.length;
  }

  get current(): VocabEntry | null {
    return this.queue[this.position] ?? null;
  }

  get done(): boolean {
    return this.position >= this.queue.length;
  }

  get counts(): Record<ReviewGrade, number> {
    return this.graded.reduce(
      (acc, r) => { acc[r.grade]++; return acc; },
      { again: 0, hard: 0, good: 0 } as Record<ReviewGrade, number>,
    );
  }

  async rateCurrent(grade: ReviewGrade, now: Date = new Date()): Promise<RateResult | null> {
    const card = this.current;
    if (!card) return null;
    const result = await rateWord(card, grade, now);
    this.graded.push({ id: card.id, grade, intervalDays: result.outcome.intervalDays });
    this.position++;
    return result;
  }
}

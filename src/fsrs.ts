// M3 FR-20: FSRS-6 spaced-repetition scheduling, backed by the official
// open-spaced-repetition `ts-fsrs` package (v5 line, Node >=20, FSRS-6.0).
//
// Design: all FSRS memory state is persisted on the VocabEntry as plain fields so a
// scheduled card survives app restarts and DB upgrades. This module is the only place
// that knows how to convert between our flat fields and ts-fsrs's `Card`. Keeping it
// pure (no IndexedDB) makes the scheduling math directly unit-testable.
//
// Three-grade input per FR-20: 不认识 / 模糊 / 认识 -> Again / Hard / Good.
// We deliberately don't expose Easy: the spec fixes three grades, and Good suffices
// to grow intervals (verified 2 -> 11 -> 46 -> 163 days on repeated Good).

import { fsrs, createEmptyCard, Rating, State } from "ts-fsrs";
import type { Card } from "ts-fsrs";
import type { VocabEntry } from "./collection";

export type ReviewGrade = "again" | "hard" | "good";

/** Human labels in the review UI (FR-20: three grades). */
export const GRADE_LABELS: Record<ReviewGrade, string> = {
  again: "不认识",
  hard: "模糊",
  good: "认识",
};

const GRADE_TO_RATING: Record<ReviewGrade, Rating> = {
  again: Rating.Again,
  hard: Rating.Hard,
  good: Rating.Good,
};

const RATING_TO_GRADE: Partial<Record<Rating, ReviewGrade>> = {
  [Rating.Again]: "again",
  [Rating.Hard]: "hard",
  [Rating.Good]: "good",
};

/** Flat FSRS fields we add to VocabEntry in M3. `null` fields mean "never reviewed". */
export interface FsrsFields {
  fsrsState: number;        // ts-fsrs State: 0 New, 1 Learning, 2 Review, 3 Relearning
  fsrsStability: number;
  fsrsDifficulty: number;
  fsrsElapsedDays: number;
  fsrsScheduledDays: number;
  fsrsReps: number;
  fsrsLapses: number;
  fsrsLearningSteps: number;
  fsrsLastReview: number | null; // epoch ms
}

/** Fields needed to create a brand-new entry with clean FSRS defaults. */
export function defaultFsrsFields(): FsrsFields {
  return {
    fsrsState: State.New,
    fsrsStability: 0,
    fsrsDifficulty: 0,
    fsrsElapsedDays: 0,
    fsrsScheduledDays: 0,
    fsrsReps: 0,
    fsrsLapses: 0,
    fsrsLearningSteps: 0,
    fsrsLastReview: null,
  };
}

/** True if the entry has never been reviewed (all default FSRS state). */
export function isNew(entry: Pick<VocabEntry, "fsrsReps" | "fsrsLastReview">): boolean {
  return !entry.fsrsLastReview && (entry.fsrsReps ?? 0) === 0;
}

/** Rebuild a ts-fsrs Card from persisted fields. Entries created in M2 have no FSRS
 * fields, so they are treated as new cards — no data loss, just a fresh schedule. */
export function toCard(entry: Partial<FsrsFields> & { nextReview?: number | null }, now: Date): Card {
  if (isNew({ fsrsReps: entry.fsrsReps ?? 0, fsrsLastReview: entry.fsrsLastReview ?? null })) {
    const card = createEmptyCard(now);
    if (entry.nextReview != null) card.due = new Date(entry.nextReview);
    return card;
  }
  return {
    due: new Date(entry.nextReview ?? now.getTime()),
    stability: entry.fsrsStability ?? 0,
    difficulty: entry.fsrsDifficulty ?? 0,
    elapsed_days: entry.fsrsElapsedDays ?? 0,
    scheduled_days: entry.fsrsScheduledDays ?? 0,
    reps: entry.fsrsReps ?? 0,
    lapses: entry.fsrsLapses ?? 0,
    learning_steps: entry.fsrsLearningSteps ?? 0,
    state: (entry.fsrsState ?? State.New) as State,
    last_review: entry.fsrsLastReview ? new Date(entry.fsrsLastReview) : undefined,
  };
}

/** Flatten a ts-fsrs Card back into persistable fields. */
export function fromCard(card: Card): FsrsFields & { nextReview: number } {
  return {
    fsrsState: card.state,
    fsrsStability: card.stability,
    fsrsDifficulty: card.difficulty,
    fsrsElapsedDays: card.elapsed_days,
    fsrsScheduledDays: card.scheduled_days,
    fsrsReps: card.reps,
    fsrsLapses: card.lapses,
    fsrsLearningSteps: card.learning_steps,
    fsrsLastReview: card.last_review ? card.last_review.getTime() : null,
    nextReview: card.due.getTime(),
  };
}

export interface ReviewOutcome extends FsrsFields {
  nextReview: number;      // epoch ms of next due date
  intervalDays: number;    // whole days until next review (0 = same day / learning step)
  grade: ReviewGrade;
}

/** Apply a grade to an entry and return the new FSRS state + next due date.
 * `now` is injectable so tests and "review as if it were tomorrow" stay deterministic. */
export function scheduleReview(entry: Partial<FsrsFields> & { nextReview?: number | null }, grade: ReviewGrade, now: Date = new Date()): ReviewOutcome {
  const card = toCard(entry, now);
  const scheduler = fsrs();
  const preview = scheduler.repeat(card, now) as unknown as Record<number, { card: Card }>;
  const next = preview[GRADE_TO_RATING[grade]].card;
  const flat = fromCard(next);
  return {
    ...flat,
    intervalDays: Math.max(0, Math.ceil((next.due.getTime() - now.getTime()) / 86_400_000)),
    grade,
  };
}

/** Preview all three grades without mutating anything — used by the review UI to
 * show "认识 → 2 天后再见" style hints before the user picks. */
export function previewGrades(entry: Partial<FsrsFields> & { nextReview?: number | null }, now: Date = new Date()): Record<ReviewGrade, { intervalDays: number; retrievability: number }> {
  const card = toCard(entry, now);
  const scheduler = fsrs();
  const records = scheduler.repeat(card, now) as unknown as Record<number, { card: Card }>;
  const out = {} as Record<ReviewGrade, { intervalDays: number; retrievability: number }>;
  // Retrievability of the card *before* review = chance of recalling it right now.
  const currentR = isNew({ fsrsReps: entry.fsrsReps ?? 0, fsrsLastReview: entry.fsrsLastReview ?? null })
    ? 0
    : scheduler.get_retrievability(card, now, false);
  for (const grade of Object.keys(GRADE_TO_RATING) as ReviewGrade[]) {
    const rec = records[GRADE_TO_RATING[grade]];
    out[grade] = {
      intervalDays: Math.max(0, Math.ceil((rec.card.due.getTime() - now.getTime()) / 86_400_000)),
      retrievability: currentR,
    };
  }
  return out;
}

/** FR-20 queue rule: due now, or never reviewed (M2 entries get pulled in as new cards). */
export function isDue(entry: { nextReview?: number | null; fsrsReps?: number; fsrsLastReview?: number | null }, now: number = Date.now()): boolean {
  if (entry.nextReview == null) return true;
  if (isNew({ fsrsReps: entry.fsrsReps ?? 0, fsrsLastReview: entry.fsrsLastReview ?? null })) return true;
  return entry.nextReview <= now;
}

/** Export the rating label used by ts-fsrs revlogs (keeps a single mapping source). */
export function gradeFromRating(rating: Rating): ReviewGrade | null {
  return RATING_TO_GRADE[rating] ?? null;
}

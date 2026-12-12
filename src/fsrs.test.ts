import { describe, expect, it } from "vitest";
import {
  defaultFsrsFields, fromCard, isDue, isNew, previewGrades,
  scheduleReview, toCard, GRADE_LABELS,
} from "./fsrs";

// Fixed clock so interval math is deterministic (FSRS-6 rounds to whole days).
const NOW = new Date("2026-12-12T10:00:00.000Z");
const day = 86_400_000;

describe("FSRS-6 scheduling (FR-20)", () => {
  it("uses the official ts-fsrs package (v5 line, FSRS-6.0)", async () => {
    const { FSRSVersion } = await import("ts-fsrs");
    expect(FSRSVersion).toContain("FSRS-6");
  });

  it("a brand-new word has clean defaults and is due immediately", () => {
    const fresh = defaultFsrsFields();
    expect(isNew(fresh)).toBe(true);
    expect(isDue({ ...fresh, nextReview: null }, NOW.getTime())).toBe(true);
    expect(GRADE_LABELS.again).toBe("不认识");
    expect(GRADE_LABELS.hard).toBe("模糊");
    expect(GRADE_LABELS.good).toBe("认识");
  });

  it("the three grades produce increasing difficulty (Again > Hard > Good)", () => {
    const base = defaultFsrsFields();
    const again = scheduleReview(base, "again", NOW);
    const hard = scheduleReview(base, "hard", NOW);
    const good = scheduleReview(base, "good", NOW);
    expect(again.fsrsDifficulty).toBeGreaterThan(hard.fsrsDifficulty);
    expect(hard.fsrsDifficulty).toBeGreaterThan(good.fsrsDifficulty);
    expect(again.fsrsLapses).toBeGreaterThanOrEqual(good.fsrsLapses);
    // Grading sets a last_review time and bumps reps.
    expect(good.fsrsReps).toBe(1);
    expect(good.fsrsLastReview).toBe(NOW.getTime());
  });

  it("repeated Good grows the interval monotonically", () => {
    let state = defaultFsrsFields() as ReturnType<typeof defaultFsrsFields> & { nextReview: number | null };
    state.nextReview = null;
    let now = NOW;
    const intervals: number[] = [];
    for (let i = 0; i < 5; i++) {
      const out = scheduleReview(state, "good", now);
      intervals.push(out.intervalDays);
      state = { ...out };
      now = new Date(out.nextReview);
    }
    // First Good is a 10-minute learning step (ceil -> 1 day); after graduation
    // intervals grow 2 -> 11 -> 46 -> 163 days under FSRS-6 defaults.
    expect(intervals.slice(1)).toEqual([2, 11, 46, 163]);
    for (let i = 1; i < intervals.length; i++) expect(intervals[i]).toBeGreaterThan(intervals[i - 1]);
  });

  it("Again schedules the card back sooner than Good", () => {
    // Start from a mature review card so both grades have a real interval.
    const mature = { ...defaultFsrsFields(), fsrsState: 2, fsrsReps: 3, fsrsStability: 20, fsrsDifficulty: 5,
      fsrsLastReview: NOW.getTime() - 10 * day, nextReview: NOW.getTime() };
    const again = scheduleReview(mature, "again", NOW);
    const good = scheduleReview(mature, "good", NOW);
    expect(again.nextReview).toBeLessThan(good.nextReview);
    expect(again.fsrsLapses).toBe(mature.fsrsLapses + 1);
  });

  it("toCard/fromCard round-trip preserves all persisted FSRS state", () => {
    const reviewed = scheduleReview(defaultFsrsFields(), "good", NOW);
    const restored = { ...reviewed, nextReview: reviewed.nextReview };
    const card = toCard(restored, NOW);
    const flat = fromCard(card);
    expect(flat.fsrsStability).toBeCloseTo(reviewed.fsrsStability, 4);
    expect(flat.fsrsDifficulty).toBeCloseTo(reviewed.fsrsDifficulty, 4);
    expect(flat.fsrsReps).toBe(reviewed.fsrsReps);
    expect(flat.nextReview).toBe(reviewed.nextReview);
  });

  it("M2 entries with no FSRS fields are treated as new cards (no migration loss)", () => {
    const legacy = { nextReview: null, mastery: 0, reviewCount: 0 } as any;
    expect(isNew(legacy)).toBe(true);
    const card = toCard(legacy, NOW);
    expect(card.reps).toBe(0);
    expect(card.stability).toBe(0);
  });

  it("isDue: due-now / future / never-reviewed", () => {
    expect(isDue({ nextReview: NOW.getTime() - 1, fsrsReps: 1, fsrsLastReview: NOW.getTime() - day }, NOW.getTime())).toBe(true);
    expect(isDue({ nextReview: NOW.getTime() + day, fsrsReps: 1, fsrsLastReview: NOW.getTime() }, NOW.getTime())).toBe(false);
    expect(isDue({ nextReview: null, fsrsReps: 0, fsrsLastReview: null }, NOW.getTime())).toBe(true);
  });

  it("previewGrades reports interval hints for all three grades", () => {
    const p = previewGrades(defaultFsrsFields(), NOW);
    expect(Object.keys(p).sort()).toEqual(["again", "good", "hard"]);
    for (const g of ["again", "hard", "good"] as const) {
      expect(p[g].intervalDays).toBeGreaterThanOrEqual(0);
      expect(p[g].retrievability).toBeGreaterThanOrEqual(0);
      expect(p[g].retrievability).toBeLessThanOrEqual(1);
    }
  });
});

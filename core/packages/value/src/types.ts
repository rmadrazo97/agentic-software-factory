// Shared shapes and the fixed constants of the judgement (docs/value §3). A constant marked
// "(ours)" has no source in the design and is this package's choice; the note documents each.

/** The three words (docs/value §3): `@asf/api` `VALUE_VERDICTS` holds the same, in the same order (contract.test.ts). */
export const WORDS = ['better', 'no better', 'cannot tell'] as const;
export type Word = (typeof WORDS)[number];

/** Heartbeat numbers with a true "before" (docs/value §2): 3 change fail rate, 4 review wait. */
export type JudgedNumber = 3 | 4;
export type Direction = 'down' | 'up';

/** Number 3 is computed with and without auto-merged changes; the worse reading is judged. */
export type Reading = 'all changes' | 'without auto-merged';

export const NUMBER_NAMES: Record<JudgedNumber, string> = {
  3: 'change fail rate',
  4: 'review wait',
};

/**
 * One week of the series: the script's weekly row, as committed in `baseline.csv` (pre-install)
 * and as the heartbeat's series mode produces it since install. Counts only, no person.
 */
export interface WeekRow {
  /** ISO week, `2026-W05`. */
  week: string;
  /** Merged changes (number 3's denominator). */
  merged: number;
  /** Of those, reverted or hotfixed, by onboarding's rule (number 3's numerator). */
  revertsHotfixes: number;
  /** Of `merged`, auto-merged (always 0 before install). */
  autoMerged: number;
  /** Of `revertsHotfixes`, changes that were auto-merged. */
  autoMergedRevertsHotfixes: number;
  /** Pull requests whose first human review fell in the week (number 4's count). */
  reviews: number;
  /** Median hours from ready to first human review, or null with no reviews. */
  reviewWaitMedianHours: number | null;
}

/** Weeks 1 to 4 are never judged (novelty, docs/value §3): judged weeks start at 5. */
export const FIRST_JUDGED_WEEK = 5;
/** Notes are written at weeks 12 and 24, then every 12. */
export const NOTE_EVERY_WEEKS = 12;
/** "Better" stands from week 24; before it a "better" is provisional. */
export const BETTER_STANDS_FROM_WEEK = 24;
/** Baseline minimum: 12 weeks with 10 events each (docs/value §3, ours there). */
export const MIN_BASELINE_WEEKS = 12;
export const MIN_EVENTS_PER_WEEK = 10;
/** One interval level everywhere. */
export const INTERVAL_LEVEL = 0.95;
/** d: the smallest change called "better" in 80% of 1,000 simulated series. */
export const POWER = 0.8;
export const SIMULATED_SERIES = 1000;
/** Bootstrap resamples behind each interval (ours). */
export const BOOTSTRAP_RESAMPLES = 2000;
/** A judging window with fewer qualifying weeks than this is "cannot tell" (ours: 6 of week 12's 8). */
export const MIN_JUDGED_WEEKS = 6;
/**
 * A fake install date leaves at least this share of the baseline's weeks before it, and never
 * fewer than a real baseline needs (ours): the placebo fits its trend on comparable history, not on
 * 12 weeks projected 24 ahead, which would make d a measure of extrapolation rather than of noise.
 */
export const PLACEBO_MIN_PRE_SHARE = 0.5;
/** Review wait floor before the log: one minute (ours), so a zero wait has a logarithm. */
export const REVIEW_WAIT_FLOOR_HOURS = 1 / 60;
/** Numbers 4 and 7 need three reviewers in the window (delivery). */
export const MIN_REVIEWERS = 3;

/** The wording every verdict carries (docs/value §3). */
export const SINCE_INSTALL = 'since install (factory, onboarding fixes, listed changes)';

/** Fixed reasons for a forced "cannot tell". */
export const REASONS = {
  noBaseline: 'no baseline agreed before install',
  criteriaChanged: 'criteria changed',
  shortBaseline: 'the baseline is short',
  dExceedsLevel: "d exceeds the number's whole baseline level",
  otherChange: 'an other change is dated inside the judged weeks',
  fewJudgedWeeks: 'too few judged weeks',
  underThreeReviewers: 'under three reviewers',
} as const;
export type Reason = (typeof REASONS)[keyof typeof REASONS];

/** A problem with an input file, with its 1-based line where there is one. */
export interface Finding {
  severity: 'error' | 'warning';
  line?: number;
  message: string;
}

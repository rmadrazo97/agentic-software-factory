// The value judgement's fixed parts (value §3; inv-76's table). The model that turns the series into
// an estimate and an interval, and the simulation that yields d, are spike VA-1's package (plan
// call 6): this file takes their outputs as plain numbers and applies the rule, unchanged.
// No run calls this: the service and the client's own CI do (inv-76).

import type { HeartbeatNumber, SeriesRow, Verdict } from './proposed-contract.js';
import { RULE_IDS } from './rules.js';

/** Baseline minimum (value §3, ours there): 12 weeks with 10 events each. */
export const BASELINE_MIN_WEEKS = 12;
export const BASELINE_MIN_EVENTS = 10;

/** Notes fall due at week 12, 24, then every 12 (plan 3.4); weeks 1 to 4 are never judged. */
export const FIRST_NOTE_WEEK = 12;
export const NOTE_EVERY_WEEKS = 12;
export const FIRST_JUDGED_WEEK = 5;
export const GOVERNING_WEEK = 24;

/** A 95% interval on the change since install, in the number's units. Lower is better for 3 and 4. */
export interface Interval {
  lo: number;
  hi: number;
}

export interface JudgeInput {
  /** The primary judged number (value §1: 3 or 4). */
  primary: 3 | 4;
  /** The primary's change since install (after minus before). */
  primaryInterval: Interval;
  /** Smallest detectable change, positive, in the primary's units (computed, never typed). */
  d: number;
  /** The primary's whole baseline level (d above it forces "cannot tell"). */
  baselineLevel: number;
  /** Number 3, the guard: its change since install, the worse of `all` and `no-auto` (see `worseOf`). */
  guardInterval: Interval;
  /** The guard's not-worse margin, in points. */
  guardMargin: number;
  /** Forcing facts (value §1, §3). */
  baselineAgreed: boolean;
  baselineShort: boolean;
  criteriaChanged: boolean;
  otherChangeInJudgedWeeks: boolean;
}

export type VerdictReason =
  | 'better'
  | 'rules out d'
  | 'worse'
  | 'interval too wide'
  | 'guard outside margin'
  | 'no baseline agreed before install'
  | 'criteria changed'
  | 'baseline short'
  | 'd exceeds baseline level'
  | 'other change in judged weeks';

export interface VerdictResult {
  word: Verdict;
  reason: VerdictReason;
}

function checkInterval(i: Interval, what: string): void {
  if (!Number.isFinite(i.lo) || !Number.isFinite(i.hi) || i.lo > i.hi) throw new RangeError(`bad ${what} interval`);
}

/**
 * Value §3's table:
 * - **Better**: the whole interval is on the good side of zero, and the guard's interval lies inside its margin.
 * - **No better**: the interval rules out an improvement of d, or lies wholly on the bad side ("worse").
 * - **Cannot tell**: anything else; forced by a short or unagreed baseline, d above the baseline
 *   level, an "other change" inside the judged weeks, or edited criteria.
 */
export function verdict(i: JudgeInput): VerdictResult {
  checkInterval(i.primaryInterval, 'primary');
  checkInterval(i.guardInterval, 'guard');
  if (!(Number.isFinite(i.d) && i.d > 0)) throw new RangeError('d must be a positive number');
  if (!(Number.isFinite(i.guardMargin) && i.guardMargin >= 0)) throw new RangeError('bad guard margin');
  if (!i.baselineAgreed) return { word: 'cannot tell', reason: 'no baseline agreed before install' };
  if (i.criteriaChanged) return { word: 'cannot tell', reason: 'criteria changed' };
  if (i.baselineShort) return { word: 'cannot tell', reason: 'baseline short' };
  if (i.d > i.baselineLevel) return { word: 'cannot tell', reason: 'd exceeds baseline level' };
  if (i.otherChangeInJudgedWeeks) return { word: 'cannot tell', reason: 'other change in judged weeks' };

  const { lo, hi } = i.primaryInterval;
  const guardOk = i.guardInterval.hi <= i.guardMargin;
  if (hi < 0 && guardOk) return { word: 'better', reason: 'better' };
  if (lo > 0) return { word: 'no better', reason: 'worse' };
  if (lo > -i.d) return { word: 'no better', reason: 'rules out d' };
  return { word: 'cannot tell', reason: hi < 0 ? 'guard outside margin' : 'interval too wide' };
}

/** The printed word: "no better: worse" when the interval lies wholly on the bad side (value §3). */
export function verdictText(r: VerdictResult): string {
  return r.reason === 'worse' ? 'no better: worse' : r.word;
}

/** Value §2: number 3 is computed with and without auto-merged changes, and the worse reading is judged. */
export function worseOf(a: Interval, b: Interval): Interval {
  if (a.hi !== b.hi) return a.hi > b.hi ? a : b;
  return a.lo >= b.lo ? a : b;
}

/** True when the committed baseline has under 12 weeks with 10 events each for the number, under today's rule. */
export function baselineShort(baseline: readonly SeriesRow[], app: string, n: HeartbeatNumber): boolean {
  const weeks = new Set(
    baseline
      .filter(
        (r) =>
          r.app === app &&
          r.n === n &&
          r.variant === 'all' &&
          r.rule === RULE_IDS[n] &&
          r.count >= BASELINE_MIN_EVENTS &&
          r.value !== null,
      )
      .map((r) => r.week),
  );
  return weeks.size < BASELINE_MIN_WEEKS;
}

export interface NoteSchedule {
  /** A `week-NN.md` falls due at this week index. */
  due: boolean;
  /** The judged week indexes (5 to the note's week). */
  judged: number[];
  /** Week 24 and later govern: early gains fade, and a surprise needs a replication. */
  governs: boolean;
}

/** Which weeks a note at `index` judges (index = weeks since week 0, the app's first run row). */
export function noteSchedule(index: number): NoteSchedule {
  if (!Number.isInteger(index)) throw new RangeError('week index must be an integer');
  const due = index >= FIRST_NOTE_WEEK && index % NOTE_EVERY_WEEKS === 0;
  if (!due) return { due: false, judged: [], governs: false };
  const judged = Array.from({ length: index - FIRST_JUDGED_WEEK + 1 }, (_, k) => FIRST_JUDGED_WEEK + k);
  return { due, judged, governs: index >= GOVERNING_WEEK };
}

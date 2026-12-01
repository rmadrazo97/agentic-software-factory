// The smallest detectable change, d (docs/value §3). Computed, never typed.
//
// Simulated: from the baseline's own trend and residuals, 1,000 series with no true change are
// built by the same circular block bootstrap the judge uses, each with the judged weeks of the
// horizon (weeks 5 to 12, or 5 to 24), and the judge's estimator is run on each. Under the model a
// true change g shifts every estimate by g and leaves the noise as it is, so the rule's lower bound
// is ĝ + q2.5(noise), and "better" in 80% of the 1,000 series needs g > −q2.5 − noise(201st smallest).
// That bound is d_sim. (With normal noise it is the familiar (1.96 + 0.84) standard errors.)
//
// Floor from fake install dates: the method is run on every fake week 0 inside the baseline that
// leaves half the baseline (at least 12 weeks) before it and 6 judged weeks after its weeks 1 to 4.
// If the largest change found there is bigger than d_sim, that is d.
//
// d depends only on the committed baseline and the criteria, so the service can print it at install
// and the judge recomputes the same value at every note. The horizon's judged weeks are taken as
// all present (weeks 5 to N): the weeks the client will name later cannot be known at install.

import { goodSign, levelChangeOf, type Point, pointValue } from './model.js';
import { rngFor } from './rng.js';
import { blockLength, circularBlockIndices, mean, olsLine, quantileSorted } from './stats.js';
import {
  type Direction,
  FIRST_JUDGED_WEEK,
  INTERVAL_LEVEL,
  type JudgedNumber,
  MIN_BASELINE_WEEKS,
  MIN_EVENTS_PER_WEEK,
  MIN_JUDGED_WEEKS,
  PLACEBO_MIN_PRE_SHARE,
  POWER,
  SIMULATED_SERIES,
  type WeekRow,
} from './types.js';
import { weekOrdinal } from './weeks.js';

export interface DResult {
  number: JudgedNumber;
  horizon: number;
  /** d in the model's units: a proportion (3) or ln hours (4), always as an improvement size. */
  d: number;
  simulated: number;
  /** The largest |change| at a fake install date, or null when the baseline allows none. */
  placebo: number | null;
  placeboDates: number;
  /** The baseline's mean level in the number's own units (a proportion, or hours for 4). */
  baselineLevel: number;
  baselineWeeks: number;
  baselineEvents: number;
}

export type DOutcome = DResult | { number: JudgedNumber; horizon: number; short: true; baselineWeeks: number };

/**
 * The baseline as the d computation sees it: qualifying, non-excluded rows, with t counted back
 * from the week after the baseline's last row (the install week). Pure function of the file.
 */
export function baselinePointsForD(
  baseline: readonly WeekRow[],
  number: JudgedNumber,
  excludedWeeks: ReadonlySet<string>,
): Point[] {
  if (baseline.length === 0) return [];
  const end = Math.max(...baseline.map((r) => weekOrdinal(r.week))) + 1;
  const out: Point[] = [];
  for (const row of baseline) {
    if (excludedWeeks.has(row.week)) continue;
    const v = pointValue(row, number);
    if (v) out.push({ t: weekOrdinal(row.week) - end, y: v.y, count: v.count, week: row.week });
  }
  return out.sort((a, b) => a.t - b.t);
}

/** Qualifying weeks: a baseline is short below 12 weeks with 10 events each. */
export function qualifyingWeeks(points: readonly Point[]): number {
  return points.filter((p) => p.count >= MIN_EVENTS_PER_WEEK).length;
}

function placebo(points: readonly Point[], horizon: number): { max: number | null; dates: number } {
  let max: number | null = null;
  let dates = 0;
  const first = points[0]?.t ?? 0;
  const last = points[points.length - 1]?.t ?? 0;
  const minPre = Math.max(MIN_BASELINE_WEEKS, Math.ceil(points.length * PLACEBO_MIN_PRE_SHARE));
  for (let t0 = first + 1; t0 <= last; t0 += 1) {
    const pre = points.filter((p) => p.t < t0);
    const post = points.filter((p) => p.t >= t0 + FIRST_JUDGED_WEEK && p.t <= t0 + horizon);
    if (pre.length < minPre || post.length < MIN_JUDGED_WEEKS) continue;
    dates += 1;
    const delta = levelChangeOf(
      pre.map((p) => p.t),
      pre.map((p) => p.y),
      post.map((p) => p.t),
      post.map((p) => p.y),
    );
    max = max === null ? Math.abs(delta) : Math.max(max, Math.abs(delta));
  }
  return { max, dates };
}

export function smallestDetectableChange(
  baseline: readonly WeekRow[],
  number: JudgedNumber,
  direction: Direction,
  horizon: number,
  excludedWeeks: ReadonlySet<string>,
  seed: number,
  series = SIMULATED_SERIES,
): DOutcome {
  const points = baselinePointsForD(baseline, number, excludedWeeks);
  const weeks = qualifyingWeeks(points);
  if (weeks < MIN_BASELINE_WEEKS) return { number, horizon, short: true, baselineWeeks: weeks };

  const bt = points.map((p) => p.t);
  const line = olsLine(
    bt,
    points.map((p) => p.y),
  );
  const at = (t: number) => line.intercept + line.slope * t;
  const residuals = points.map((p) => p.y - at(p.t));
  const jt: number[] = [];
  for (let t = FIRST_JUDGED_WEEK; t <= horizon; t += 1) jt.push(t);
  const nB = bt.length;
  const block = blockLength(nB + jt.length);
  const sign = goodSign(direction);
  const rng = rngFor(seed, `d:${number}:${horizon}`);
  const by = new Array<number>(nB);
  const jy = new Array<number>(jt.length);
  const noise: number[] = [];
  for (let s = 0; s < series; s += 1) {
    const idx = circularBlockIndices(nB, nB + jt.length, block, rng);
    // biome-ignore lint/style/noNonNullAssertion: indices are inside the residuals
    for (let i = 0; i < nB; i += 1) by[i] = at(bt[i]!) + residuals[idx[i]!]!;
    // biome-ignore lint/style/noNonNullAssertion: indices are inside the residuals
    for (let i = 0; i < jt.length; i += 1) jy[i] = at(jt[i]!) + residuals[idx[nB + i]!]!;
    noise.push(sign * levelChangeOf(bt, by, jt, jy));
  }
  noise.sort((a, b) => a - b);
  const q = quantileSorted(noise, (1 - INTERVAL_LEVEL) / 2);
  // biome-ignore lint/style/noNonNullAssertion: the index is inside the list
  const simulated = Math.max(0, -q - noise[Math.floor(series * (1 - POWER))]!);
  const p = placebo(points, horizon);
  const d = p.max === null ? simulated : Math.max(simulated, p.max);
  const levelValues = number === 3 ? points.map((pt) => pt.y) : points.map((pt) => Math.exp(pt.y));
  return {
    number,
    horizon,
    d,
    simulated,
    placebo: p.max,
    placeboDates: p.dates,
    baselineLevel: mean(levelValues),
    baselineWeeks: weeks,
    baselineEvents: points.reduce((a, pt) => a + pt.count, 0),
  };
}

/**
 * Forced "cannot tell" when d exceeds the number's whole baseline level: for number 3, a d in
 * points above the baseline's mean rate. For number 4 the check is made in hours, where a fall of
 * d on the log scale is 1 − e^(−d) of the level and can never exceed it, so it never forces.
 */
export function dExceedsLevel(r: DResult): boolean {
  return r.number === 3 ? r.d > r.baselineLevel : false;
}

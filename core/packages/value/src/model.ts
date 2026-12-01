// The judging model (docs/value §3): an interrupted time series, one model per number, fixed here.
//
// 1. Each qualifying week becomes one point: number 3 as a proportion (reverts and hotfixes ÷
//    merged), number 4 on the log scale (ln of the median wait in hours). A week qualifies with at
//    least 10 events, on both sides (delivery's same rule); excluded weeks are dropped on both sides.
// 2. A straight line (the pre-trend) is fitted to the baseline weeks by least squares and projected
//    into the judged weeks. The level change is the mean gap between the judged weeks and that
//    projection. A spreadsheet can check this estimate: LINEST, the projection, AVERAGE.
// 3. Its 95% interval comes from a circular block bootstrap of the residuals (baseline residuals
//    from the line, judged residuals from the projection plus the change), in time order, so runs
//    of correlated weeks stay together: the interval is robust to autocorrelation. Each resample
//    refits the line, so the trend's own uncertainty, which grows with distance, is in the interval.

import { type Rng, rngFor } from './rng.js';
import { blockLength, circularBlockIndices, type Line, mean, olsLine, quantileSorted } from './stats.js';
import {
  BOOTSTRAP_RESAMPLES,
  type Direction,
  FIRST_JUDGED_WEEK,
  INTERVAL_LEVEL,
  type JudgedNumber,
  MIN_EVENTS_PER_WEEK,
  REVIEW_WAIT_FLOOR_HOURS,
  type Reading,
  type WeekRow,
} from './types.js';
import { weekIndex } from './weeks.js';

export interface Point {
  /** Weeks since week 0. */
  t: number;
  /** The model's value: a proportion (number 3) or ln hours (number 4). */
  y: number;
  /** Events behind the value: merged changes (3) or reviews (4). */
  count: number;
  week: string;
}

/** The model's value for one week, or null when the week does not qualify. */
export function pointValue(
  row: WeekRow,
  number: JudgedNumber,
  reading: Reading = 'all changes',
): { y: number; count: number } | null {
  if (number === 3) {
    const withoutAuto = reading === 'without auto-merged';
    const n = withoutAuto ? row.merged - row.autoMerged : row.merged;
    const e = withoutAuto ? row.revertsHotfixes - row.autoMergedRevertsHotfixes : row.revertsHotfixes;
    if (n < MIN_EVENTS_PER_WEEK) return null;
    return { y: e / n, count: n };
  }
  if (row.reviews < MIN_EVENTS_PER_WEEK || row.reviewWaitMedianHours === null) return null;
  return { y: Math.log(Math.max(row.reviewWaitMedianHours, REVIEW_WAIT_FLOOR_HOURS)), count: row.reviews };
}

export interface SeriesInput {
  /** The pinned baseline: only weeks before week 0 are read from it. */
  baseline: readonly WeekRow[];
  /** The series since install: only weeks 5 to the judging week are read from it. */
  since: readonly WeekRow[];
  week0: string;
  judgingWeek: number;
  excludedWeeks: ReadonlySet<string>;
}

export interface Series {
  baseline: Point[];
  judged: Point[];
}

export function buildSeries(input: SeriesInput, number: JudgedNumber, reading: Reading = 'all changes'): Series {
  const take = (rows: readonly WeekRow[], keep: (t: number) => boolean): Point[] => {
    const out: Point[] = [];
    for (const row of rows) {
      if (input.excludedWeeks.has(row.week)) continue;
      const t = weekIndex(row.week, input.week0);
      if (!keep(t)) continue;
      const v = pointValue(row, number, reading);
      if (v) out.push({ t, y: v.y, count: v.count, week: row.week });
    }
    return out.sort((a, b) => a.t - b.t);
  };
  return {
    baseline: take(input.baseline, (t) => t < 0),
    judged: take(input.since, (t) => t >= FIRST_JUDGED_WEEK && t <= input.judgingWeek),
  };
}

export interface Fit {
  line: Line;
  /** The level change: mean of (judged value − projected value). */
  delta: number;
  baselineResiduals: number[];
  judgedResiduals: number[];
}

/** Needs at least three baseline points (a line and one residual) and one judged point. */
export function fitLevelChange(baseline: readonly Point[], judged: readonly Point[]): Fit {
  if (baseline.length < 3) throw new RangeError('fitLevelChange: needs three baseline weeks');
  if (judged.length < 1) throw new RangeError('fitLevelChange: needs one judged week');
  const line = olsLine(
    baseline.map((p) => p.t),
    baseline.map((p) => p.y),
  );
  const at = (t: number) => line.intercept + line.slope * t;
  const gaps = judged.map((p) => p.y - at(p.t));
  const delta = mean(gaps);
  return {
    line,
    delta,
    baselineResiduals: baseline.map((p) => p.y - at(p.t)),
    judgedResiduals: gaps.map((g) => g - delta),
  };
}

/** The level change of a synthetic series: the same estimator, no allocation beyond the line. */
export function levelChangeOf(
  bt: readonly number[],
  by: readonly number[],
  jt: readonly number[],
  jy: readonly number[],
) {
  const line = olsLine(bt, by);
  let s = 0;
  for (let i = 0; i < jt.length; i += 1) {
    // biome-ignore lint/style/noNonNullAssertion: same length by construction
    s += jy[i]! - (line.intercept + line.slope * jt[i]!);
  }
  return s / jt.length;
}

export interface Interval {
  lo: number;
  hi: number;
}

/** The percentile interval at `INTERVAL_LEVEL` from the circular block bootstrap of the residuals. */
export function bootstrapInterval(
  baseline: readonly Point[],
  judged: readonly Point[],
  fit: Fit,
  rng: Rng,
  resamples = BOOTSTRAP_RESAMPLES,
): Interval {
  const pool = [...fit.baselineResiduals, ...fit.judgedResiduals];
  const n = pool.length;
  const block = blockLength(n);
  const bt = baseline.map((p) => p.t);
  const jt = judged.map((p) => p.t);
  const at = (t: number) => fit.line.intercept + fit.line.slope * t;
  const by = new Array<number>(bt.length);
  const jy = new Array<number>(jt.length);
  const draws: number[] = [];
  for (let r = 0; r < resamples; r += 1) {
    const idx = circularBlockIndices(n, n, block, rng);
    // biome-ignore lint/style/noNonNullAssertion: indices are inside the pool
    for (let i = 0; i < bt.length; i += 1) by[i] = at(bt[i]!) + pool[idx[i]!]!;
    for (let i = 0; i < jt.length; i += 1) {
      // biome-ignore lint/style/noNonNullAssertion: indices are inside the pool
      jy[i] = at(jt[i]!) + fit.delta + pool[idx[bt.length + i]!]!;
    }
    draws.push(levelChangeOf(bt, by, jt, jy));
  }
  draws.sort((a, b) => a - b);
  const tail = (1 - INTERVAL_LEVEL) / 2;
  return { lo: quantileSorted(draws, tail), hi: quantileSorted(draws, 1 - tail) };
}

/** +1 when a rise is an improvement, −1 when a fall is. */
export function goodSign(direction: Direction): 1 | -1 {
  return direction === 'up' ? 1 : -1;
}

/** An estimate and interval turned so that positive is always an improvement. */
export function toGood(sign: 1 | -1, delta: number, interval: Interval): { g: number; lo: number; hi: number } {
  return sign === 1
    ? { g: delta, lo: interval.lo, hi: interval.hi }
    : { g: -delta, lo: -interval.hi, hi: -interval.lo };
}

export interface ModelResult {
  series: Series;
  fit: Fit;
  interval: Interval;
}

/** Fits and bootstraps one number and reading, with its own seeded stream. Null if too few points. */
export function runModel(series: Series, seed: number, label: string): ModelResult | null {
  if (series.baseline.length < 3 || series.judged.length < 1) return null;
  const fit = fitLevelChange(series.baseline, series.judged);
  const interval = bootstrapInterval(series.baseline, series.judged, fit, rngFor(seed, `interval:${label}`));
  return { series, fit, interval };
}

// The few statistical primitives the judging model needs, written out so a reader can check each
// against a spreadsheet. Why they are written here and not borrowed: see core/.build/notes/ahead-v08-value.md
// ("The statistics choice"). Each has a test against values from a reference implementation.

import { type Rng, randomIndex } from './rng.js';

export function sum(xs: readonly number[]): number {
  let s = 0;
  for (const x of xs) s += x;
  return s;
}

export function mean(xs: readonly number[]): number {
  if (xs.length === 0) throw new RangeError('mean of an empty list');
  return sum(xs) / xs.length;
}

export function median(xs: readonly number[]): number {
  if (xs.length === 0) throw new RangeError('median of an empty list');
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  // biome-ignore lint/style/noNonNullAssertion: indices are inside the sorted list
  return s.length % 2 === 1 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

/** Sample standard deviation (n - 1). */
export function sampleSd(xs: readonly number[]): number {
  if (xs.length < 2) throw new RangeError('sample standard deviation needs two values');
  const m = mean(xs);
  let ss = 0;
  for (const x of xs) ss += (x - m) ** 2;
  return Math.sqrt(ss / (xs.length - 1));
}

/**
 * Quantile of an ascending list, linear interpolation between order statistics: Hyndman and
 * Fan's type 7, the default of R's `quantile`, NumPy's `percentile` and spreadsheets' PERCENTILE.
 */
export function quantileSorted(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) throw new RangeError('quantile of an empty list');
  if (!(p >= 0 && p <= 1)) throw new RangeError(`quantile probability ${p} is outside [0, 1]`);
  const h = (sorted.length - 1) * p;
  const lo = Math.floor(h);
  const hi = Math.min(lo + 1, sorted.length - 1);
  // biome-ignore lint/style/noNonNullAssertion: lo and hi are inside the list
  return sorted[lo]! + (h - lo) * (sorted[hi]! - sorted[lo]!);
}

export interface Line {
  intercept: number;
  slope: number;
}

/** Ordinary least squares line y = intercept + slope * t (a spreadsheet's LINEST with one x). */
export function olsLine(ts: readonly number[], ys: readonly number[]): Line {
  if (ts.length !== ys.length) throw new RangeError('olsLine: lengths differ');
  if (ts.length < 2) throw new RangeError('olsLine: needs two points');
  const tm = mean(ts);
  const ym = mean(ys);
  let sxy = 0;
  let sxx = 0;
  for (let i = 0; i < ts.length; i += 1) {
    // biome-ignore lint/style/noNonNullAssertion: same length, checked above
    const dt = ts[i]! - tm;
    // biome-ignore lint/style/noNonNullAssertion: same length, checked above
    sxy += dt * (ys[i]! - ym);
    sxx += dt * dt;
  }
  if (sxx === 0) throw new RangeError('olsLine: every point has the same t');
  const slope = sxy / sxx;
  return { intercept: ym - slope * tm, slope };
}

/**
 * Block length for the circular block bootstrap: n^(1/3), rounded, at least 1. The n^(1/3) rate
 * is the MSE-optimal order for variance estimation (Hall, Horowitz and Jing 1995, Biometrika 82).
 */
export function blockLength(n: number): number {
  return Math.max(1, Math.round(Math.cbrt(n)));
}

/**
 * Indices of a circular block bootstrap resample (Politis and Romano 1992): blocks of `block`
 * consecutive positions of a source of length `n`, wrapping at the end, each block starting at a
 * uniform random position, concatenated until `length` indices are drawn. Keeping runs of
 * neighbouring weeks together keeps their autocorrelation in the resample, which a plain
 * bootstrap or a permutation would destroy.
 */
export function circularBlockIndices(n: number, length: number, block: number, rng: Rng): number[] {
  if (n < 1) throw new RangeError('circularBlockIndices: empty source');
  const out: number[] = [];
  while (out.length < length) {
    const start = randomIndex(rng, n);
    for (let j = 0; j < block && out.length < length; j += 1) out.push((start + j) % n);
  }
  return out;
}

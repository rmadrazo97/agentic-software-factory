import { describe, expect, it } from 'vitest';
import { baselinePointsForD, type DResult, dExceedsLevel, smallestDetectableChange } from './simulate.js';
import { sampleSd } from './stats.js';
import { synthetic } from './testing/synthetic.js';
import { POWER } from './types.js';

const none = new Set<string>();

function flat(baselineWeeks: number, seed: number, merged = 200, failRate = 0.1) {
  return synthetic({
    week0: '2026-W10',
    baselineWeeks,
    sinceWeeks: 0,
    merged,
    failRate,
    reviews: 20,
    waitHours: 8,
    waitNoiseSd: 0.3,
    seed,
  }).baseline;
}

describe('d: the smallest detectable change', () => {
  it('a baseline under 12 qualifying weeks is short: no d', () => {
    expect(smallestDetectableChange(flat(11, 1), 3, 'down', 24, none, 1)).toEqual({
      number: 3,
      horizon: 24,
      short: true,
      baselineWeeks: 11,
    });
    // Twelve weeks, but one under 10 merges: still short.
    const rows = flat(12, 1);
    rows[0] = { ...(rows[0] as (typeof rows)[0]), merged: 9, revertsHotfixes: 1 };
    expect('short' in smallestDetectableChange(rows, 3, 'down', 24, none, 1)).toBe(true);
    // An excluded week does not count either.
    expect(
      'short' in smallestDetectableChange(flat(12, 1), 3, 'down', 24, new Set([flat(12, 1)[0]?.week ?? '']), 1),
    ).toBe(true);
  });

  it('with independent noise, d is close to (1.96 + 0.84) standard errors of the estimate', () => {
    // Analytic standard error of the projected-trend estimator with weekly noise sigma:
    // sigma² (1/nJ + 1/nB + (mean tJ − mean tB)² / Sxx).
    const rows = flat(52, 11);
    const r = smallestDetectableChange(rows, 3, 'down', 24, none, 5) as DResult;
    const ys = baselinePointsForD(rows, 3, none).map((p) => p.y);
    const sigma = sampleSd(ys);
    const nB = 52;
    const nJ = 20;
    const tB = (-52 + -1) / 2;
    const tJ = (5 + 24) / 2;
    const sxx = (nB * (nB * nB - 1)) / 12;
    const se = sigma * Math.sqrt(1 / nJ + 1 / nB + (tJ - tB) ** 2 / sxx);
    expect(r.simulated / se).toBeGreaterThan(2.8 * 0.8);
    expect(r.simulated / se).toBeLessThan(2.8 * 1.25);
  });

  it('is the bound that 80% of the simulated series clear', () => {
    expect(POWER).toBe(0.8);
    const r = smallestDetectableChange(flat(30, 2), 4, 'down', 12, none, 3) as DResult;
    expect(r.d).toBeGreaterThan(0);
    expect(r.d).toBeGreaterThanOrEqual(r.simulated);
  });

  it('fake install dates: none in a 12-week baseline, several in a long one, and d is at least the largest', () => {
    const short = smallestDetectableChange(flat(12, 3), 3, 'down', 24, none, 1) as DResult;
    expect(short.placeboDates).toBe(0);
    expect(short.placebo).toBeNull();
    const long = smallestDetectableChange(flat(60, 3), 3, 'down', 24, none, 1) as DResult;
    expect(long.placeboDates).toBeGreaterThan(10);
    expect(long.d).toBe(Math.max(long.simulated, long.placebo ?? 0));
  });

  it('a step inside the baseline raises d through the fake install dates', () => {
    const rows = flat(60, 4).map((r, i) =>
      i >= 30 ? { ...r, revertsHotfixes: Math.max(0, r.revertsHotfixes - 15) } : r,
    );
    const r = smallestDetectableChange(rows, 3, 'down', 24, none, 1) as DResult;
    expect(r.placebo).not.toBeNull();
    expect(r.d).toBe(r.placebo);
    expect(r.d).toBeGreaterThan(r.simulated);
  });

  it('is deterministic for a seed', () => {
    const rows = flat(30, 5);
    expect(smallestDetectableChange(rows, 3, 'down', 24, none, 9)).toEqual(
      smallestDetectableChange(rows, 3, 'down', 24, none, 9),
    );
  });

  it('forces "cannot tell" when d exceeds the whole baseline level of number 3, never for number 4', () => {
    // 1% fail rate over 12 merges a week: the rate is noise.
    const tiny = flat(20, 6, 12, 0.01);
    const r3 = smallestDetectableChange(tiny, 3, 'down', 24, none, 1) as DResult;
    expect(r3.baselineLevel).toBeLessThan(0.05);
    expect(dExceedsLevel(r3)).toBe(true);
    const ok = smallestDetectableChange(flat(52, 6), 3, 'down', 24, none, 1) as DResult;
    expect(dExceedsLevel(ok)).toBe(false);
    const r4 = smallestDetectableChange(tiny, 4, 'down', 24, none, 1) as DResult;
    expect(dExceedsLevel(r4)).toBe(false);
  });
});

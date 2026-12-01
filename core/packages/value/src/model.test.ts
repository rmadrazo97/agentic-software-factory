import { describe, expect, it } from 'vitest';
import { bootstrapInterval, buildSeries, fitLevelChange, type Point, pointValue, runModel, toGood } from './model.js';
import { rngFor } from './rng.js';
import { mean } from './stats.js';
import { normal, synthetic } from './testing/synthetic.js';
import type { WeekRow } from './types.js';
import { weekFromOrdinal, weekOrdinal } from './weeks.js';

const row = (week: string, over: Partial<WeekRow> = {}): WeekRow => ({
  week,
  merged: 20,
  revertsHotfixes: 2,
  autoMerged: 0,
  autoMergedRevertsHotfixes: 0,
  reviews: 10,
  reviewWaitMedianHours: 4,
  ...over,
});

describe('one point per qualifying week', () => {
  it('number 3 is a proportion, in both readings', () => {
    const r = row('2026-W20', { merged: 30, revertsHotfixes: 6, autoMerged: 10, autoMergedRevertsHotfixes: 1 });
    expect(pointValue(r, 3)).toEqual({ y: 0.2, count: 30 });
    expect(pointValue(r, 3, 'without auto-merged')).toEqual({ y: 0.25, count: 20 });
  });

  it('number 4 is the log of the median wait, floored at one minute', () => {
    expect(pointValue(row('2026-W20', { reviewWaitMedianHours: Math.E }), 4)).toEqual({ y: 1, count: 10 });
    expect(pointValue(row('2026-W20', { reviewWaitMedianHours: 0 }), 4)?.y).toBeCloseTo(Math.log(1 / 60), 12);
  });

  it('a week under 10 events does not qualify, on either side', () => {
    expect(pointValue(row('2026-W20', { merged: 9, revertsHotfixes: 0 }), 3)).toBeNull();
    expect(pointValue(row('2026-W20', { merged: 15, autoMerged: 6 }), 3, 'without auto-merged')).toBeNull();
    expect(pointValue(row('2026-W20', { reviews: 9 }), 4)).toBeNull();
  });
});

describe('buildSeries', () => {
  const week0 = '2026-W10';
  const o0 = weekOrdinal(week0);
  const at = (t: number, over: Partial<WeekRow> = {}) => row(weekFromOrdinal(o0 + t), over);

  it('reads the baseline before week 0 only, and weeks 5 to N since install only', () => {
    const baseline = [at(-3), at(-2), at(-1), at(0), at(1)];
    const since = [at(-1), ...Array.from({ length: 16 }, (_, i) => at(i))];
    const s = buildSeries({ baseline, since, week0, judgingWeek: 12, excludedWeeks: new Set() }, 3);
    expect(s.baseline.map((p) => p.t)).toEqual([-3, -2, -1]);
    expect(s.judged.map((p) => p.t)).toEqual([5, 6, 7, 8, 9, 10, 11, 12]);
  });

  it('drops excluded weeks on both sides', () => {
    const baseline = [at(-3), at(-2), at(-1)];
    const since = Array.from({ length: 13 }, (_, i) => at(i));
    const excludedWeeks = new Set([weekFromOrdinal(o0 - 2), weekFromOrdinal(o0 + 7)]);
    const s = buildSeries({ baseline, since, week0, judgingWeek: 12, excludedWeeks }, 3);
    expect(s.baseline.map((p) => p.t)).toEqual([-3, -1]);
    expect(s.judged.map((p) => p.t)).toEqual([5, 6, 8, 9, 10, 11, 12]);
  });
});

const pts = (ts: number[], f: (t: number) => number): Point[] =>
  ts.map((t) => ({ t, y: f(t), count: 20, week: weekFromOrdinal(1000 + t) }));
const range = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => a + i);

describe('the level change against the projected pre-trend', () => {
  it('recovers an exact level change on a trending, noise-free series', () => {
    const line = (t: number) => 0.2 + 0.001 * t;
    const fit = fitLevelChange(
      pts(range(-20, -1), line),
      pts(range(5, 24), (t) => line(t) - 0.05),
    );
    expect(fit.delta).toBeCloseTo(-0.05, 12);
    expect(fit.line.slope).toBeCloseTo(0.001, 12);
    expect(Math.max(...fit.baselineResiduals.map(Math.abs))).toBeLessThan(1e-12);
  });

  it('a trend alone is not a change: a falling series that keeps falling has delta 0', () => {
    const fit = fitLevelChange(
      pts(range(-12, -1), (t) => 0.3 - 0.01 * t),
      pts(range(5, 12), (t) => 0.3 - 0.01 * t),
    );
    expect(fit.delta).toBeCloseTo(0, 12);
  });

  it('with no noise the interval collapses on the estimate', () => {
    const b = pts(range(-12, -1), () => 0.1);
    const j = pts(range(5, 12), () => 0.07);
    const fit = fitLevelChange(b, j);
    const i = bootstrapInterval(b, j, fit, rngFor(1, 'x'), 200);
    expect(i.lo).toBeCloseTo(-0.03, 12);
    expect(i.hi).toBeCloseTo(-0.03, 12);
  });

  it('the interval covers the true change about 95% of the time (seeded, 200 series)', () => {
    const rng = rngFor(42, 'coverage');
    let covered = 0;
    const trials = 200;
    for (let k = 0; k < trials; k += 1) {
      const b = pts(range(-26, -1), () => 0.1 + 0.02 * normal(rng));
      const j = pts(range(5, 24), () => 0.08 + 0.02 * normal(rng));
      const fit = fitLevelChange(b, j);
      const i = bootstrapInterval(b, j, fit, rngFor(k, 'boot'), 400);
      if (i.lo <= -0.02 && -0.02 <= i.hi) covered += 1;
    }
    // A residual bootstrap runs slightly narrow on small samples; it must still be close to 95%.
    expect(covered / trials).toBeGreaterThan(0.88);
    expect(covered / trials).toBeLessThanOrEqual(1);
  });

  it('is reproducible: same series and seed, same interval', () => {
    const s = synthetic({
      week0: '2026-W10',
      baselineWeeks: 20,
      sinceWeeks: 24,
      merged: 40,
      failRate: 0.1,
      reviews: 20,
      waitHours: 6,
      seed: 3,
    });
    const input = { ...s, week0: '2026-W10', judgingWeek: 24, excludedWeeks: new Set<string>() };
    const a = runModel(buildSeries(input, 3), 99, 'l');
    const b = runModel(buildSeries(input, 3), 99, 'l');
    expect(a?.interval).toEqual(b?.interval);
    // Residuals are centred on both sides, so the resampled series are centred too.
    expect(mean(a?.fit.judgedResiduals ?? [1])).toBeCloseTo(0, 12);
    expect(mean(a?.fit.baselineResiduals ?? [1])).toBeCloseTo(0, 12);
  });

  it('turns an interval so that positive is an improvement', () => {
    expect(toGood(-1, -0.03, { lo: -0.05, hi: -0.01 })).toEqual({ g: 0.03, lo: 0.01, hi: 0.05 });
    expect(toGood(1, 0.03, { lo: 0.01, hi: 0.05 })).toEqual({ g: 0.03, lo: 0.01, hi: 0.05 });
  });

  it('needs three baseline weeks and one judged week', () => {
    expect(runModel({ baseline: pts([-2, -1], () => 0), judged: pts([5], () => 0) }, 1, 'x')).toBeNull();
    expect(runModel({ baseline: pts([-3, -2, -1], () => 0), judged: [] }, 1, 'x')).toBeNull();
  });
});

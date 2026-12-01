import { describe, expect, it } from 'vitest';
import { judge } from './judge.js';
import { buildSeries, fitLevelChange } from './model.js';
import { dDisplay, renderDLine, verdictLine } from './render.js';
import { agreedFiles, synthetic } from './testing/synthetic.js';
import { SINCE_INSTALL, type WeekRow } from './types.js';
import { weekFromOrdinal, weekOrdinal } from './weeks.js';

describe('verdict lines (docs/value §6: never a figure without interval and count)', () => {
  const firstRunAt = '2026-03-04T10:00:00Z';
  const s = synthetic({
    week0: '2026-W10',
    baselineWeeks: 52,
    sinceWeeks: 24,
    merged: 200,
    failRate: 0.1,
    failChange: -0.05,
    reviews: 20,
    waitHours: 10,
    waitNoiseSd: 0.15,
    seed: 7,
  });
  const files = agreedFiles(s.baseline, {}, firstRunAt);

  it('every line carries the estimate, its interval, the counts, d and "since install"', () => {
    for (const week of [12, 24]) {
      const n = judge({ judgingWeek: week, firstRunAt, ...files, since: s.since });
      for (const v of n.verdicts) {
        const line = verdictLine({
          ...v,
          d: v.d ? dDisplay(v.number, v.d.d) : undefined,
          estimate: v.estimate ?? undefined,
        });
        expect(line).toMatch(/95% interval [-+]\d+\.\d\d to [-+]\d+\.\d\d/);
        expect(line).toMatch(/\d+ events in \d+ judged weeks against \d+ in \d+ baseline weeks/);
        expect(line).toContain(SINCE_INSTALL);
        expect(line).toMatch(/, d \d+\.\d\d points/);
        if (week === 12) expect(line).toContain('provisional: "better" stands from week 24');
      }
    }
  });

  it('a forced "cannot tell" names its reasons; "worse" is spelled out; number 4 is client-controlled', () => {
    const counts = { judgedWeeks: 0, judgedEvents: 0, baselineWeeks: 0, baselineEvents: 0 };
    expect(
      verdictLine({
        number: 3,
        word: 'cannot tell',
        worse: false,
        standing: 'binding',
        forced: ['the baseline is short'],
        counts,
      }),
    ).toBe(
      `number 3, change fail rate: cannot tell: the baseline is short. no estimate, 0 events in 0 judged weeks against 0 in 0 baseline weeks; ${SINCE_INSTALL}.`,
    );
    expect(
      verdictLine({
        number: 4,
        word: 'no better',
        worse: true,
        standing: 'binding',
        forced: [],
        counts,
        estimate: { value: 12.5, lo: 3, hi: 25, unit: '%' },
      }),
    ).toContain('number 4, review wait (client-controlled): no better: worse. +12.50 % (95% interval +3.00 to +25.00)');
  });

  it('d is shown as points for number 3 and as a share of the wait for number 4', () => {
    expect(dDisplay(3, 0.0412)).toBe('4.12 points');
    expect(dDisplay(4, Math.log(2))).toBe('50.0% (ln 0.693)');
    expect(renderDLine([{ number: 3, horizon: 12, short: true, baselineWeeks: 3 }])).toBe(
      'number 3: not computable (the baseline is short)',
    );
  });
});

describe('a spreadsheet can check the estimate (hand-check fixture)', () => {
  // Twelve baseline weeks and eight judged weeks of 50 merges each. Reference values from
  // numpy: s, i = polyfit(t_b, y_b, 1); mean(y_j - (i + s * t_j)).
  const week0 = '2026-W10';
  const o0 = weekOrdinal(week0);
  const row = (t: number, reverts: number): WeekRow => ({
    week: weekFromOrdinal(o0 + t),
    merged: 50,
    revertsHotfixes: reverts,
    autoMerged: 0,
    autoMergedRevertsHotfixes: 0,
    reviews: 0,
    reviewWaitMedianHours: null,
  });
  const baseline = [5, 6, 4, 5, 7, 5, 4, 6, 5, 4, 6, 5].map((r, i) => row(i - 12, r));
  const since = [0, 0, 0, 0, 0, 3, 4, 3, 2, 4, 3, 3, 4].map((r, i) => row(i, r));

  it('matches numpy to 12 places', () => {
    const series = buildSeries({ baseline, since, week0, judgingWeek: 12, excludedWeeks: new Set() }, 3);
    const fit = fitLevelChange(series.baseline, series.judged);
    expect(fit.line.slope).toBeCloseTo(-0.00027972027972028476, 12);
    expect(fit.line.intercept).toBeCloseTo(0.10151515151515145, 12);
    expect(fit.delta).toBeCloseTo(-0.03413752913752903, 12);
  });
});

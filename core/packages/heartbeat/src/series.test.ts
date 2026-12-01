import { describe, expect, it } from 'vitest';
import { RULE_IDS, RULES } from './rules.js';
import {
  beforeFrom,
  SERIES_CSV_HEADER,
  SeriesCsvError,
  series,
  seriesFromCsv,
  seriesToCsv,
  weeksDiffering,
} from './series.js';
import { fixtureText, loadFixtureInput } from './testing/fixtures.js';
import { windowEnding } from './time.js';

const input = loadFixtureInput();
const asOf = new Date('2026-12-16T00:00:00Z');

describe('series mode', () => {
  it('baseline mode emits only 3, 4 and 7, with 3 twice (all, no-auto)', () => {
    const rows = series(input, { from: '2026-W45', to: '2026-W50', asOf, phase: 'baseline' });
    expect(new Set(rows.map((r) => r.n))).toEqual(new Set([3, 4, 7]));
    const w50 = rows.filter((r) => r.app === 'web' && r.week === '2026-W50' && r.n === 3);
    expect(w50.map((r) => [r.variant, r.numerator, r.denominator])).toEqual([
      ['all', 3, 25], // baseline phase: no reopened items (the asymmetry only counts against us)
      ['no-auto', 3, 23],
    ]);
  });

  it('is the same rule as week mode: each row equals the rule over that week', () => {
    const rows = series(input, { from: '2026-W47', to: '2026-W50', asOf, phase: 'install' });
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) {
      if (r.variant !== 'all') continue;
      const raw = RULES[r.n]({ input, app: r.app, window: windowEnding(r.week, 1), asOf, phase: 'install' });
      expect(r.rule).toBe(RULE_IDS[r.n]);
      expect([r.value, r.count]).toEqual([raw.value, raw.count]);
    }
  });

  it('hides 4 and 7 in weeks with under three reviewers, and 1, 2, 8 where there are no inputs', () => {
    const rows = series(input, { from: '2026-W47', to: '2026-W50', asOf, phase: 'install' });
    // web W48 has four first reviews but all by... a, b, c, a: three reviewers, so 4 shows; 7 has no events
    expect(rows.some((r) => r.app === 'web' && r.week === '2026-W48' && r.n === 4)).toBe(true);
    expect(rows.some((r) => r.app === 'web' && r.week === '2026-W48' && r.n === 7)).toBe(false);
    expect(rows.some((r) => r.app === 'api' && [1, 2, 4, 7, 8].includes(r.n))).toBe(false);
  });

  it('pools a "before" by the same rule only', () => {
    const baseline = seriesFromCsv(fixtureText('baseline.csv'));
    expect(beforeFrom(baseline, 'web', 3)).toBe(10);
    expect(beforeFrom(baseline, 'web', 4)).toBe(6);
    expect(beforeFrom(baseline, 'web', 7)).toBe(2);
    expect(beforeFrom(baseline, 'web', 1)).toBeNull();
    expect(beforeFrom(baseline, 'api', 3)).toBeNull();
  });
});

describe('baseline.csv', () => {
  it('round-trips, sorted and deterministic', () => {
    const rows = series(input, { from: '2026-W45', to: '2026-W50', asOf, phase: 'install' });
    const csv = seriesToCsv(rows);
    expect(csv.startsWith(`${SERIES_CSV_HEADER}\n`)).toBe(true);
    expect(csv.endsWith('\n')).toBe(true);
    expect(seriesToCsv([...rows].reverse())).toBe(csv);
    expect(seriesToCsv(seriesFromCsv(csv))).toBe(csv);
  });

  it('parses the committed fixture', () => {
    const rows = seriesFromCsv(fixtureText('baseline.csv'));
    expect(rows).toHaveLength(13);
    expect(rows[3]).toEqual({
      week: '2026-W30',
      app: 'web',
      n: 4,
      variant: 'all',
      rule: 'review-wait.v1',
      value: 4,
      count: 12,
      numerator: null,
      denominator: null,
    });
  });

  it.each([
    ['a wrong header', 'week,app,n,variant,rule,value,count,numerator,denominator,person\n', 1],
    ['an extra cell (a name)', `${SERIES_CSV_HEADER}\n2026-W30,web,3,all,change-fail.v1,10,10,1,10,alice\n`, 2],
    ['a bad week', `${SERIES_CSV_HEADER}\n2026-W99,web,3,all,change-fail.v1,10,10,1,10\n`, 2],
    ['a bad number', `${SERIES_CSV_HEADER}\n2026-W30,web,9,all,change-fail.v1,10,10,1,10\n`, 2],
    ['text in a value', `${SERIES_CSV_HEADER}\n2026-W30,web,3,all,change-fail.v1,ten,10,1,10\n`, 2],
    ['a bad app', `${SERIES_CSV_HEADER}\n2026-W30,-web,3,all,change-fail.v1,10,10,1,10\n`, 2],
    ['a bad rule', `${SERIES_CSV_HEADER}\n2026-W30,web,3,all,Change Fail,10,10,1,10\n`, 2],
  ])('refuses %s', (_what, text, line) => {
    try {
      seriesFromCsv(text);
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(SeriesCsvError);
      expect((e as SeriesCsvError).line).toBe(line);
    }
  });

  it('counts the weeks a fresh recompute differs', () => {
    const rows = series(input, { from: '2026-W48', to: '2026-W50', asOf, phase: 'install' });
    expect(weeksDiffering(rows, rows)).toBe(0);
    const edited = rows.map((r) => (r.week === '2026-W49' && r.app === 'web' && r.n === 3 ? { ...r, count: 99 } : r));
    expect(weeksDiffering(rows, edited)).toBe(1);
    expect(weeksDiffering(rows, rows.slice(1))).toBe(1);
  });
});

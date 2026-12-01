// V8-5: `simulate` and `judgeNote` are thin calls to `@asf/value` over this script's committed
// series, and `renderNote` writes `week-NN.md`. inv-76's table on this script's own files: a
// synthetic series with a known change gives all three words, and the words are exactly those the
// value package gives on its own format (the bridge changes nothing).

import { VALUE_NOTE_PATH_RE, ValueNoteDataSchema } from '@asf/api';
import {
  computeDLine,
  parseCriteria,
  parseSeriesCsv,
  type Revision,
  renderSeriesCsv,
  judge as valueJudge,
  type WeekRow,
} from '@asf/value';
import { describe, expect, it } from 'vitest';
import { judgeNote, notePath, noteWords, renderNote } from './note.js';
import { RULE_IDS } from './rules.js';
import { SERIES_CSV_HEADER, seriesFromCsv, seriesToCsv } from './series.js';
import { baselineForValue, simulate, toWeekRows } from './simulate.js';
import { addWeeks } from './time.js';
import type { SeriesRow } from './types.js';

const APP = 'shop';
const firstRunAt = '2026-03-04T10:00:00Z';
const week0 = '2026-W10';

/** mulberry32: a seeded stream, so every test week is the same on every run. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/** This script's series rows for one week: number 3 (`all` and `no-auto`) and number 4. */
function weekRows(week: string, merged: number, failed: number, reviews: number, wait: number): SeriesRow[] {
  const base = { week, app: APP, variant: 'all' as const };
  return [
    {
      ...base,
      n: 3,
      rule: RULE_IDS[3],
      value: merged === 0 ? null : Math.round((10_000 * failed) / merged) / 100,
      count: merged,
      numerator: failed,
      denominator: merged,
    },
    {
      ...base,
      n: 3,
      variant: 'no-auto',
      rule: RULE_IDS[3],
      value: merged === 0 ? null : Math.round((10_000 * failed) / merged) / 100,
      count: merged,
      numerator: failed,
      denominator: merged,
    },
    { ...base, n: 4, rule: RULE_IDS[4], value: wait, count: reviews, numerator: null, denominator: null },
  ];
}

/** A year of history then 30 weeks since install: 200 merges a week, fail rate `p`, then `p + change`. */
function synthetic(change: number, seed = 7, baselineWeeks = 52): { baseline: SeriesRow[]; since: SeriesRow[] } {
  const r = rng(seed);
  const baseline: SeriesRow[] = [];
  const since: SeriesRow[] = [];
  for (let t = -baselineWeeks; t <= 30; t += 1) {
    const p = 0.1 + (t >= 1 ? change : 0);
    let failed = 0;
    for (let i = 0; i < 200; i += 1) if (r() < p) failed += 1;
    const wait = Math.round(10 * Math.exp(0.15 * (r() - 0.5)) * 100) / 100;
    (t < 0 ? baseline : since).push(...weekRows(addWeeks(week0, t), 200, failed, 20, wait));
  }
  return { baseline, since };
}

function criteriaText(dLine: string, judged = 'primary 3 down; guard 3 margin 2 points'): string {
  return [
    `# Value criteria: ${APP}`,
    'Outcome: Fewer broken releases',
    `Judged numbers: ${judged}`,
    `Smallest detectable change: ${dLine}`,
    'Excluded weeks: none',
    'Other changes:',
    'Terms:',
    '- If no better: The last month is credited and exit is free.',
    '- If cannot tell or no history: A credit only if an agreed plain fact fails.',
    'Plain facts:',
    '- exit checks done',
    'Constants:',
    '- fee: 1500 USD a month',
    '- seats: 5',
    '- hosts: 1',
    '- telemetry plan: free',
    '- hourly rate: 90 USD',
    '- reference monthly spend: 400 USD',
    '',
  ].join('\n');
}

/** Criteria and baseline merged a day before the first run, the d line from `simulate`. */
function files(baseline: SeriesRow[]): { criteria: Revision[]; baseline: Revision[] } {
  const parsed = parseCriteria(criteriaText('pending'));
  if (!parsed.ok) throw new Error('test criteria do not read');
  const dLine = simulate(baseline, APP, parsed.criteria.judged, parsed.criteria.excludedWeeks);
  const day = new Date(new Date(firstRunAt).getTime() - 86_400_000).toISOString();
  return {
    criteria: [{ mergedAt: day, author: 'commit 1a2b3c4', text: criteriaText(dLine) }],
    baseline: [{ mergedAt: day, author: 'commit 1a2b3c4', text: seriesToCsv(baseline) }],
  };
}

describe('toWeekRows: this script’s series as the value judgement’s weekly rows', () => {
  it('maps number 3 and 4 week by week, with auto-merged changes as all minus no-auto', () => {
    const rows = weekRows('2026-W01', 20, 3, 12, 7.5);
    const noAuto = rows[1] as SeriesRow;
    noAuto.numerator = 2;
    noAuto.denominator = 15;
    const out = toWeekRows([...rows, ...weekRows('2026-W02', 0, 0, 0, 0).slice(0, 2)], APP);
    expect(out).toEqual([
      {
        week: '2026-W01',
        merged: 20,
        revertsHotfixes: 3,
        autoMerged: 5,
        autoMergedRevertsHotfixes: 1,
        reviews: 12,
        reviewWaitMedianHours: 7.5,
      },
      {
        week: '2026-W02',
        merged: 0,
        revertsHotfixes: 0,
        autoMerged: 0,
        autoMergedRevertsHotfixes: 0,
        reviews: 0,
        reviewWaitMedianHours: null,
      },
    ]);
  });

  it('ignores another app, and rows computed by another rule (a rule change voids the file)', () => {
    const rows = weekRows('2026-W01', 20, 3, 12, 7.5).map((r) => ({ ...r, rule: `${r.rule}-old` }));
    const other = weekRows('2026-W01', 20, 3, 12, 7.5).map((r) => ({ ...r, app: 'api' }));
    expect(toWeekRows([...rows, ...other], APP)).toEqual([]);
  });

  it('a week where number 4 is hidden (under three reviewers) has no reviews and no median', () => {
    const out = toWeekRows(weekRows('2026-W01', 20, 3, 12, 7.5).slice(0, 2), APP);
    expect(out[0]).toMatchObject({ reviews: 0, reviewWaitMedianHours: null });
  });

  it('the mapped rows pass the value package’s own strict parser', () => {
    const { baseline } = synthetic(0);
    const parsed = parseSeriesCsv(baselineForValue(seriesToCsv(baseline), APP));
    expect(parsed.ok).toBe(true);
  });

  it('a file that is not this script’s series is passed on unchanged (then read as not agreed)', () => {
    expect(baselineForValue('week,merged\n', APP)).toBe('week,merged\n');
    expect(seriesFromCsv(`${SERIES_CSV_HEADER}\n`)).toEqual([]);
  });
});

describe('simulate: the d line, computed by the value package', () => {
  it('is the value package’s d line over the mapped rows', () => {
    const { baseline } = synthetic(0);
    const judged = {
      primary: { number: 3 as const, direction: 'down' as const },
      guard: { number: 3 as const, marginPoints: 2 },
    };
    expect(simulate(baseline, APP, judged)).toBe(computeDLine(toWeekRows(baseline, APP), judged, []));
    expect(simulate(baseline, APP, judged)).toMatch(
      /^number 3: [0-9.]+ points at week 12, [0-9.]+ points at week 24; number 4:/,
    );
  });

  it('a short baseline is "not computable"', () => {
    const { baseline } = synthetic(0, 7, 8);
    const judged = { primary: null, guard: { number: 3 as const, marginPoints: 2 } };
    expect(simulate(baseline, APP, judged)).toContain('number 3: not computable (the baseline is short)');
  });
});

describe('inv-76: the three words follow the table, on this script’s files', () => {
  const words = (change: number, week = 24) => {
    const s = synthetic(change);
    const note = judgeNote({
      app: APP,
      judgingWeek: week,
      firstRunAt,
      ...files(s.baseline),
      since: s.since,
      reviewersInWindow: 5,
    });
    return { note, v: note.verdicts.find((x) => x.number === 3) };
  };

  it('better: the fail rate halves', () => {
    const { note, v } = words(-0.05);
    expect(v).toMatchObject({ word: 'better', standing: 'binding', forced: [] });
    expect(note.governingWord).toBe('better');
  });

  it('no better: nothing changed', () => {
    expect(words(0).v).toMatchObject({ word: 'no better', worse: false, forced: [] });
  });

  it('no better: worse, when the fail rate rises', () => {
    expect(words(0.06).v).toMatchObject({ word: 'no better', worse: true });
  });

  it('cannot tell: a short baseline forces it, and a week-12 "better" is provisional', () => {
    const s = synthetic(-0.05, 7, 8);
    const short = judgeNote({ app: APP, judgingWeek: 12, firstRunAt, ...files(s.baseline), since: s.since });
    expect(short.verdicts[0]).toMatchObject({ word: 'cannot tell', forced: ['the baseline is short'] });
    expect(words(-0.05, 12).v).toMatchObject({ word: 'better', standing: 'provisional' });
  });

  it('an edit to the first three criteria lines voids it', () => {
    const s = synthetic(-0.05);
    const f = files(s.baseline);
    const pinned = f.criteria[0] as Revision;
    const edited = {
      mergedAt: '2026-04-20T00:00:00Z',
      author: 'commit 9f8e7d6',
      text: pinned.text.replace('margin 2', 'margin 4'),
    };
    const note = judgeNote({ app: APP, judgingWeek: 12, firstRunAt, ...f, criteria: [pinned, edited], since: s.since });
    expect(note.governingWord).toBe('cannot tell');
    expect(note.forced).toEqual(['criteria changed']);
  });

  it('the bridge changes nothing: the same note as the value package on its own format', () => {
    const s = synthetic(-0.05);
    const f = files(s.baseline);
    const ours = judgeNote({ app: APP, judgingWeek: 24, firstRunAt, ...f, since: s.since, reviewersInWindow: 5 });
    const theirs = valueJudge({
      judgingWeek: 24,
      firstRunAt,
      criteria: f.criteria,
      baseline: f.baseline.map((r) => ({ ...r, text: renderSeriesCsv(toWeekRows(seriesFromCsv(r.text), APP)) })),
      since: toWeekRows(s.since, APP) as WeekRow[],
      reviewersInWindow: 5,
    });
    expect(ours).toEqual(theirs);
  });
});

describe('the note file and its event', () => {
  it('week-NN.md, only at weeks 12, 24, then every 12', () => {
    expect(notePath(12)).toBe('.factory/value/week-12.md');
    expect(notePath(120)).toBe('.factory/value/week-120.md');
    expect(VALUE_NOTE_PATH_RE.test(notePath(36))).toBe(true);
    expect(() => notePath(18)).toThrow(RangeError);
    expect(() => notePath(0)).toThrow(RangeError);
  });

  it('the words fit the value.note event; the text names no person and says "since install"', () => {
    const s = synthetic(-0.05);
    const note = judgeNote({
      app: APP,
      judgingWeek: 24,
      firstRunAt,
      ...files(s.baseline),
      since: s.since,
      reviewersInWindow: 5,
    });
    const data = {
      app: APP,
      week: 24,
      path: notePath(24),
      prUrl: 'https://github.com/acme/control/pull/9',
      ...noteWords(note),
    };
    expect(ValueNoteDataSchema.parse(data)).toEqual(data);
    expect(data.words).toEqual([{ number: 3, word: 'better', standing: 'binding' }]);
    const text = renderNote(note, { app: APP, since: s.since });
    expect(text).toContain('# Value note, week 24: shop');
    expect(text).toContain('Governing word: better.');
    expect(text).toContain('since install (factory, onboarding fixes, listed changes)');
    expect(text).toContain('| 2026-W10 |');
    expect(text.endsWith('\n')).toBe(true);
    expect(() => renderNote(note, { app: 'Not An App!', since: [] })).toThrow(RangeError);
  });
});

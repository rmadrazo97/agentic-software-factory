import { describe, expect, it } from 'vitest';
import { computeSeries, parseSeriesCsv, renderSeriesCsv, SERIES_CSV_HEADER, seriesDrift } from './series.js';
import type { WeekRow } from './types.js';

describe('computeSeries: one rule on both sides', () => {
  it('counts changes by merge week and waits by first-review week, hand-counted', () => {
    const rows = computeSeries(
      [
        { mergedAt: '2026-01-05T09:00:00Z', revertedOrHotfixed: false, autoMerged: false }, // W02
        { mergedAt: '2026-01-06T09:00:00Z', revertedOrHotfixed: true, autoMerged: false }, // W02
        { mergedAt: '2026-01-07T09:00:00Z', revertedOrHotfixed: true, autoMerged: true }, // W02
        { mergedAt: '2026-01-14T09:00:00Z', revertedOrHotfixed: false, autoMerged: true }, // W03
        { mergedAt: '2025-12-01T09:00:00Z', revertedOrHotfixed: true, autoMerged: false }, // outside the range
      ],
      [
        { readyAt: '2026-01-05T08:00:00Z', firstReviewAt: '2026-01-05T10:00:00Z' }, // W02, 2 h
        { readyAt: '2026-01-04T10:00:00Z', firstReviewAt: '2026-01-06T10:00:00Z' }, // W02, 48 h
        { readyAt: '2026-01-06T10:00:00Z', firstReviewAt: '2026-01-06T10:30:00Z' }, // W02, 0.5 h
        { readyAt: '2026-01-14T10:00:00Z', firstReviewAt: '2026-01-14T09:00:00Z' }, // W03, clamped to 0
      ],
      '2026-W01',
      '2026-W04',
    );
    expect(rows.map((r) => r.week)).toEqual(['2026-W01', '2026-W02', '2026-W03', '2026-W04']);
    expect(rows[0]).toEqual({
      week: '2026-W01',
      merged: 0,
      revertsHotfixes: 0,
      autoMerged: 0,
      autoMergedRevertsHotfixes: 0,
      reviews: 0,
      reviewWaitMedianHours: null,
    });
    expect(rows[1]).toEqual({
      week: '2026-W02',
      merged: 3,
      revertsHotfixes: 2,
      autoMerged: 1,
      autoMergedRevertsHotfixes: 1,
      reviews: 3,
      reviewWaitMedianHours: 2,
    });
    expect(rows[2]).toMatchObject({ merged: 1, autoMerged: 1, reviews: 1, reviewWaitMedianHours: 0 });
  });
});

const rows: WeekRow[] = [
  {
    week: '2026-W01',
    merged: 12,
    revertsHotfixes: 1,
    autoMerged: 0,
    autoMergedRevertsHotfixes: 0,
    reviews: 11,
    reviewWaitMedianHours: 3.25,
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
];

describe('baseline.csv', () => {
  it('round-trips', () => {
    const text = renderSeriesCsv(rows);
    expect(text).toBe(`${SERIES_CSV_HEADER}\n2026-W01,12,1,0,0,11,3.25\n2026-W02,0,0,0,0,0,\n`);
    expect(parseSeriesCsv(text)).toEqual({ ok: true, rows });
    expect(parseSeriesCsv(text.replace(/\n/g, '\r\n'))).toEqual({ ok: true, rows });
  });

  it.each([
    ['a wrong header', 'week,merged\n', 1],
    ['weeks out of order', `${SERIES_CSV_HEADER}\n2026-W02,1,0,0,0,0,\n2026-W01,1,0,0,0,0,\n`, 3],
    ['a repeated week', `${SERIES_CSV_HEADER}\n2026-W02,1,0,0,0,0,\n2026-W02,1,0,0,0,0,\n`, 3],
    ['not an ISO week', `${SERIES_CSV_HEADER}\n2025-W53,1,0,0,0,0,\n`, 2],
    ['more reverts than merges', `${SERIES_CSV_HEADER}\n2026-W01,1,2,0,0,0,\n`, 2],
    ['more auto merges than merges', `${SERIES_CSV_HEADER}\n2026-W01,1,0,2,0,0,\n`, 2],
    ['a median with no reviews', `${SERIES_CSV_HEADER}\n2026-W01,1,0,0,0,0,2\n`, 2],
    ['no median with reviews', `${SERIES_CSV_HEADER}\n2026-W01,1,0,0,0,3,\n`, 2],
    ['a negative count', `${SERIES_CSV_HEADER}\n2026-W01,-1,0,0,0,0,\n`, 2],
    ['a fraction count', `${SERIES_CSV_HEADER}\n2026-W01,1.5,0,0,0,0,\n`, 2],
    ['a missing cell', `${SERIES_CSV_HEADER}\n2026-W01,1,0,0,0,0\n`, 2],
  ])('refuses %s', (_name, text, line) => {
    const r = parseSeriesCsv(text);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.findings[0]?.line).toBe(line);
  });

  it('counts the weeks a fresh recompute differs', () => {
    const changed = rows.map((r) => (r.week === '2026-W01' ? { ...r, revertsHotfixes: 2 } : r));
    expect(seriesDrift(rows, rows)).toEqual([]);
    expect(seriesDrift(rows, changed)).toEqual(['2026-W01']);
    const extra = [...rows, { ...(rows[1] as WeekRow), week: '2026-W03' }];
    expect(seriesDrift(rows, extra)).toEqual(['2026-W03']);
  });
});

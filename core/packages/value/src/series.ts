// The weekly series: computed from forge facts by one rule on both sides of install (delivery's
// like-for-like baseline), written to and read from `.factory/value/baseline.csv`, and compared
// with a fresh recompute (the note prints how many weeks differ, docs/value §1).

import { median } from './stats.js';
import type { Finding, WeekRow } from './types.js';
import { isIsoWeek, isoWeekOf, parseInstant, weekFromOrdinal, weekOrdinal } from './weeks.js';

/** One merged change, as onboarding's history aggregates classify it. No author. */
export interface ChangeFact {
  mergedAt: Date | string;
  /** Reverted or hotfixed later, by onboarding's rule. */
  revertedOrHotfixed: boolean;
  /** Merged by the factory without a person (never true before install). */
  autoMerged: boolean;
}

/** One pull request's wait: ready for review to first human review. No reviewer. */
export interface ReviewFact {
  readyAt: Date | string;
  firstReviewAt: Date | string;
}

function instant(at: Date | string): Date {
  const d = typeof at === 'string' ? parseInstant(at) : at;
  if (Number.isNaN(d.getTime())) throw new RangeError(`not a date: ${String(at)}`);
  return d;
}

/**
 * The weekly series over `[fromWeek, toWeek]`, every week present (empty weeks are zeros).
 * A change counts in the week it merged; a review wait counts in the week of the first review.
 */
export function computeSeries(
  changes: readonly ChangeFact[],
  reviews: readonly ReviewFact[],
  fromWeek: string,
  toWeek: string,
): WeekRow[] {
  const from = weekOrdinal(fromWeek);
  const to = weekOrdinal(toWeek);
  if (to < from) throw new RangeError(`computeSeries: ${toWeek} is before ${fromWeek}`);
  const rows = new Map<number, WeekRow>();
  const waits = new Map<number, number[]>();
  for (let o = from; o <= to; o += 1) {
    rows.set(o, {
      week: weekFromOrdinal(o),
      merged: 0,
      revertsHotfixes: 0,
      autoMerged: 0,
      autoMergedRevertsHotfixes: 0,
      reviews: 0,
      reviewWaitMedianHours: null,
    });
    waits.set(o, []);
  }
  for (const c of changes) {
    const row = rows.get(weekOrdinal(isoWeekOf(instant(c.mergedAt))));
    if (!row) continue;
    row.merged += 1;
    if (c.revertedOrHotfixed) row.revertsHotfixes += 1;
    if (c.autoMerged) row.autoMerged += 1;
    if (c.autoMerged && c.revertedOrHotfixed) row.autoMergedRevertsHotfixes += 1;
  }
  for (const r of reviews) {
    const ready = instant(r.readyAt).getTime();
    const first = instant(r.firstReviewAt);
    const list = waits.get(weekOrdinal(isoWeekOf(first)));
    if (!list) continue;
    list.push(Math.max(0, first.getTime() - ready) / 3_600_000);
  }
  for (const [o, row] of rows) {
    const list = waits.get(o) ?? [];
    row.reviews = list.length;
    row.reviewWaitMedianHours = list.length === 0 ? null : roundHours(median(list));
  }
  return [...rows.values()];
}

/** Hours are kept to four decimals (well under a second), so the CSV round-trips exactly. */
function roundHours(h: number): number {
  return Number(h.toFixed(4));
}

export const SERIES_CSV_HEADER =
  'week,merged,reverts_hotfixes,auto_merged,auto_merged_reverts_hotfixes,reviews,review_wait_median_hours';

export function renderSeriesCsv(rows: readonly WeekRow[]): string {
  const lines = [SERIES_CSV_HEADER];
  for (const r of rows) {
    lines.push(
      [
        r.week,
        r.merged,
        r.revertsHotfixes,
        r.autoMerged,
        r.autoMergedRevertsHotfixes,
        r.reviews,
        r.reviewWaitMedianHours === null ? '' : String(r.reviewWaitMedianHours),
      ].join(','),
    );
  }
  return `${lines.join('\n')}\n`;
}

export type ParsedSeries = { ok: true; rows: WeekRow[] } | { ok: false; findings: Finding[] };

const COUNT = /^(0|[1-9]\d{0,8})$/;
const HOURS = /^(0|[1-9]\d{0,6})(\.\d{1,6})?$/;

/**
 * Reads a committed series file. Strict: the exact header, weeks ascending without repeats,
 * non-negative integer counts that add up, and a median exactly when there are reviews.
 */
export function parseSeriesCsv(text: string): ParsedSeries {
  const findings: Finding[] = [];
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  while (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
  if (lines[0] !== SERIES_CSV_HEADER) {
    return {
      ok: false,
      findings: [{ severity: 'error', line: 1, message: `the header must read ${SERIES_CSV_HEADER}` }],
    };
  }
  const rows: WeekRow[] = [];
  let previous = Number.NEGATIVE_INFINITY;
  for (let i = 1; i < lines.length; i += 1) {
    const line = i + 1;
    const cells = (lines[i] ?? '').split(',');
    const err = (message: string) => findings.push({ severity: 'error', line, message });
    if (cells.length !== 7) {
      err(`expected 7 cells, found ${cells.length}`);
      continue;
    }
    const [week = '', ...rest] = cells;
    if (!isIsoWeek(week)) {
      err(`not an ISO week: ${week}`);
      continue;
    }
    const o = weekOrdinal(week);
    if (o <= previous) err(`week ${week} is not after the week before it`);
    previous = o;
    const counts = rest.slice(0, 5);
    if (!counts.every((c) => COUNT.test(c))) {
      err('counts must be non-negative integers');
      continue;
    }
    const [merged, revertsHotfixes, autoMerged, autoMergedRevertsHotfixes, reviews] = counts.map(Number) as [
      number,
      number,
      number,
      number,
      number,
    ];
    const hoursCell = rest[5] ?? '';
    if (revertsHotfixes > merged) err('reverts_hotfixes exceeds merged');
    if (autoMerged > merged) err('auto_merged exceeds merged');
    if (autoMergedRevertsHotfixes > autoMerged || autoMergedRevertsHotfixes > revertsHotfixes) {
      err('auto_merged_reverts_hotfixes exceeds auto_merged or reverts_hotfixes');
    }
    if (reviews === 0 && hoursCell !== '') err('a median wait with no reviews');
    if (reviews > 0 && !HOURS.test(hoursCell)) err('review_wait_median_hours must be a non-negative number');
    rows.push({
      week,
      merged,
      revertsHotfixes,
      autoMerged,
      autoMergedRevertsHotfixes,
      reviews,
      reviewWaitMedianHours: hoursCell === '' ? null : Number(hoursCell),
    });
  }
  return findings.length > 0 ? { ok: false, findings } : { ok: true, rows };
}

function sameRow(a: WeekRow, b: WeekRow): boolean {
  return (
    a.merged === b.merged &&
    a.revertsHotfixes === b.revertsHotfixes &&
    a.autoMerged === b.autoMerged &&
    a.autoMergedRevertsHotfixes === b.autoMergedRevertsHotfixes &&
    a.reviews === b.reviews &&
    a.reviewWaitMedianHours === b.reviewWaitMedianHours
  );
}

/**
 * Weeks where a fresh recompute differs from the committed series (forge history changes). The
 * committed series stays the evidence; the note prints this count.
 */
export function seriesDrift(committed: readonly WeekRow[], recomputed: readonly WeekRow[]): string[] {
  const a = new Map(committed.map((r) => [r.week, r]));
  const b = new Map(recomputed.map((r) => [r.week, r]));
  const weeks = [...new Set([...a.keys(), ...b.keys()])].sort((x, y) => weekOrdinal(x) - weekOrdinal(y));
  return weeks.filter((w) => {
    const x = a.get(w);
    const y = b.get(w);
    return !x || !y || !sameRow(x, y);
  });
}

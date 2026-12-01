// `simulate` (plan-v0.8 3.4, V8-5): d, the smallest detectable change, is spike VA-1's package
// (plan call 6), `@asf/value` (owner call option a). This file is the thin call to it, plus the one
// bridge both need: the committed `baseline.csv` is this script's series (`seriesToCsv`), and the
// value judgement reads its own weekly rows (`WeekRow`). `toWeekRows` maps one to the other by the
// same rules, so the verdict and the digest's "before" rest on the same committed file.
//
// Mapping, per week of one app, rows under today's `RULE_IDS` only (a rule change voids the file):
//   merged, reverts_hotfixes        number 3 `all`: denominator, numerator
//   auto_merged, auto_merged_...    number 3 `all` minus `no-auto` (denominator, numerator)
//   reviews, review_wait_median_h   number 4: count and value (a hidden week, under three reviewers: 0, empty)
// Reopened items are never in a `baseline` row (they exist only after install, value §2), and the
// install side's series is read with the same mapping, so the judged number 3 is like for like.

import { computeDLine, type JudgedNumbers, parseSeriesCsv, renderSeriesCsv, type WeekRow } from '@asf/value';
import { RULE_IDS } from './rules.js';
import { SeriesCsvError, seriesFromCsv } from './series.js';
import type { IsoWeek, SeriesRow } from './types.js';

export type { JudgedNumbers, WeekRow };

/** One app's series as the value judgement's weekly rows, in week order. */
export function toWeekRows(rows: readonly SeriesRow[], app: string): WeekRow[] {
  const byWeek = new Map<IsoWeek, WeekRow>();
  const week = (w: IsoWeek): WeekRow => {
    let r = byWeek.get(w);
    if (!r) {
      r = {
        week: w,
        merged: 0,
        revertsHotfixes: 0,
        autoMerged: 0,
        autoMergedRevertsHotfixes: 0,
        reviews: 0,
        reviewWaitMedianHours: null,
      };
      byWeek.set(w, r);
    }
    return r;
  };
  const noAuto = new Map<IsoWeek, SeriesRow>();
  for (const r of rows) {
    if (r.app !== app || r.rule !== RULE_IDS[r.n]) continue;
    if (r.n === 3 && r.variant === 'no-auto') noAuto.set(r.week, r);
  }
  for (const r of rows) {
    if (r.app !== app || r.rule !== RULE_IDS[r.n] || r.variant !== 'all') continue;
    if (r.n === 3) {
      const w = week(r.week);
      w.merged = r.denominator ?? 0;
      w.revertsHotfixes = Math.min(r.numerator ?? 0, w.merged);
      const na = noAuto.get(r.week);
      w.autoMerged = Math.max(0, w.merged - (na?.denominator ?? w.merged));
      w.autoMergedRevertsHotfixes = Math.min(
        w.autoMerged,
        w.revertsHotfixes,
        Math.max(0, w.revertsHotfixes - (na?.numerator ?? w.revertsHotfixes)),
      );
    } else if (r.n === 4) {
      const w = week(r.week);
      w.reviews = r.value === null ? 0 : r.count;
      w.reviewWaitMedianHours = w.reviews === 0 ? null : r.value;
    }
  }
  return [...byWeek.values()].sort((a, b) => (a.week < b.week ? -1 : a.week > b.week ? 1 : 0));
}

/**
 * A committed `baseline.csv` (this script's format) as the value package's text, for its pinning
 * and parsing. A file that is not this script's series is passed on unchanged: the value judgement
 * then reads it as not agreed ("cannot tell: no baseline agreed before install"), never as zeros.
 */
export function baselineForValue(text: string, app: string): string {
  try {
    return renderSeriesCsv(toWeekRows(seriesFromCsv(text), app));
  } catch (e) {
    if (e instanceof SeriesCsvError) return text;
    throw e;
  }
}

/**
 * `simulate`: the criteria's "Smallest detectable change" line from the baseline series, as the
 * value package computes it (simulated series and fake install dates, seeded). Computed, never
 * typed: the judge recomputes it from the pinned file and a different line voids the verdict.
 */
export function simulate(
  baseline: readonly SeriesRow[],
  app: string,
  judged: JudgedNumbers,
  excludedWeeks: readonly string[] = [],
  seed?: number,
): string {
  const rows = toWeekRows(baseline, app);
  // The value package's own parser checks the mapped rows (counts, order, medians).
  const parsed = parseSeriesCsv(renderSeriesCsv(rows));
  if (!parsed.ok) throw new RangeError('the baseline does not map to weekly rows');
  return computeDLine(parsed.rows, judged, excludedWeeks, seed);
}

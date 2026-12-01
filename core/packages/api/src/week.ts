// ISO weeks (plan-v0.4 §3.2): the digest's window. `YYYY-Www`, weeks start on Monday 00:00 UTC.
// Pure; doors, the service and the digest use the same functions, so they cannot disagree on
// which week a row falls in.
import { z } from 'zod';

/** `2026-W50`: a four-digit ISO week-numbering year, `-W`, a two-digit week (01 to 53). */
export const IsoWeekSchema = z.string().regex(/^[0-9]{4}-W(?:0[1-9]|[1-4][0-9]|5[0-3])$/);
export type IsoWeek = z.infer<typeof IsoWeekSchema>;

const DAY_MS = 24 * 60 * 60 * 1000;
const WEEK_MS = 7 * DAY_MS;

/** Monday 00:00 UTC of ISO week 1 of `year` (the week holding 4 January). */
function weekOneMonday(year: number): number {
  const jan4 = Date.UTC(year, 0, 4);
  const dow = (new Date(jan4).getUTCDay() + 6) % 7; // Monday = 0
  return jan4 - dow * DAY_MS;
}

/** ISO weeks in `year`: 53 when 1 January or (in a leap year) 2 January is a Thursday, else 52. */
export function isoWeeksInYear(year: number): 52 | 53 {
  return (weekOneMonday(year + 1) - weekOneMonday(year)) / WEEK_MS === 53 ? 53 : 52;
}

/** The ISO week a moment falls in (UTC). */
export function isoWeekOf(at: Date): IsoWeek {
  const t = at.getTime();
  let year = at.getUTCFullYear() + 1;
  while (weekOneMonday(year) > t) year -= 1;
  const week = Math.floor((t - weekOneMonday(year)) / WEEK_MS) + 1;
  return `${String(year).padStart(4, '0')}-W${String(week).padStart(2, '0')}`;
}

/**
 * The week's bounds: `start` (Monday 00:00 UTC, inclusive) and `end` (the next Monday, exclusive).
 * Null when `week` is malformed or names a week 53 its year does not have: the caller refuses
 * with rule `bad-week` (`V04_ACTION_ERRORS`).
 */
export function isoWeekRange(week: string): { start: Date; end: Date } | null {
  if (!IsoWeekSchema.safeParse(week).success) return null;
  const year = Number(week.slice(0, 4));
  const n = Number(week.slice(6));
  if (n > isoWeeksInYear(year)) return null;
  const start = weekOneMonday(year) + (n - 1) * WEEK_MS;
  return { start: new Date(start), end: new Date(start + WEEK_MS) };
}

/** The week `n` weeks before `week` (n ≥ 0). Throws on a week `isoWeekRange` refuses. */
export function isoWeekMinus(week: IsoWeek, n: number): IsoWeek {
  const r = isoWeekRange(week);
  if (r === null) throw new RangeError('not an ISO week');
  return isoWeekOf(new Date(r.start.getTime() - n * WEEK_MS));
}

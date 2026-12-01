// ISO 8601 weeks (Monday start, week 1 holds the year's first Thursday), in UTC. The series,
// the excluded weeks and week 0 are all named this way: `2026-W05`.

const DAY_MS = 86_400_000;
const WEEK_MS = 7 * DAY_MS;
/** A Monday: ordinal 0. */
const ORDINAL_EPOCH = Date.UTC(1969, 11, 29);
const ISO_WEEK = /^(\d{4})-W(\d{2})$/;

export function isIsoWeek(s: string): boolean {
  const m = ISO_WEEK.exec(s);
  if (!m) return false;
  const week = Number(m[2]);
  return week >= 1 && week <= weeksInIsoYear(Number(m[1]));
}

/** Monday 00:00 UTC of ISO week 1 of `year`. */
function week1Monday(year: number): number {
  const jan4 = Date.UTC(year, 0, 4);
  const dow = (new Date(jan4).getUTCDay() + 6) % 7; // Monday = 0
  return jan4 - dow * DAY_MS;
}

export function weeksInIsoYear(year: number): number {
  return Math.round((week1Monday(year + 1) - week1Monday(year)) / WEEK_MS);
}

/** Week ordinal: whole weeks since the Monday 1969-12-29. Consecutive weeks differ by one. */
export function weekOrdinal(week: string): number {
  const m = ISO_WEEK.exec(week);
  if (!m || !isIsoWeek(week)) throw new RangeError(`not an ISO week: ${JSON.stringify(week)}`);
  const monday = week1Monday(Number(m[1])) + (Number(m[2]) - 1) * WEEK_MS;
  return Math.round((monday - ORDINAL_EPOCH) / WEEK_MS);
}

export function weekFromOrdinal(ordinal: number): string {
  if (!Number.isInteger(ordinal)) throw new RangeError(`week ordinal ${ordinal} is not an integer`);
  return isoWeekOf(new Date(ORDINAL_EPOCH + ordinal * WEEK_MS));
}

/** The ISO week a moment falls in, in UTC. Accepts a Date or an ISO 8601 date or date-time. */
export function isoWeekOf(at: Date | string): string {
  const d = typeof at === 'string' ? parseInstant(at) : at;
  if (Number.isNaN(d.getTime())) throw new RangeError(`not a date: ${String(at)}`);
  const day = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  const dow = (new Date(day).getUTCDay() + 6) % 7;
  const thursday = new Date(day + (3 - dow) * DAY_MS);
  const year = thursday.getUTCFullYear();
  const week = Math.floor((thursday.getTime() - week1Monday(year)) / WEEK_MS) + 1;
  return `${year}-W${String(week).padStart(2, '0')}`;
}

/** Parses `YYYY-MM-DD` (as UTC midnight) or a full ISO 8601 date-time; anything else is invalid. */
export function parseInstant(s: string): Date {
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    const d = new Date(`${s}T00:00:00Z`);
    // Reject 2026-02-30 and the like, which Date would roll over.
    return d.toISOString().slice(0, 10) === s ? d : new Date(Number.NaN);
  }
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/.test(s)) return new Date(s);
  return new Date(Number.NaN);
}

/** Weeks since week 0: negative before install, 0 for the week of the app's first run row. */
export function weekIndex(week: string, week0: string): number {
  return weekOrdinal(week) - weekOrdinal(week0);
}

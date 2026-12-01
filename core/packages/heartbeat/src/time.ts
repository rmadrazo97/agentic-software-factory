// ISO weeks and windows, in UTC *(ours: one clock for every client; the digest names the week)*.
// A window is half-open: [start, end).

import type { IsoWeek } from './proposed-contract.js';

export const DAY_MS = 86_400_000;
export const WEEK_MS = 7 * DAY_MS;

export interface Window {
  start: Date;
  end: Date;
}

const WEEK_RE = /^(\d{4})-W(\d{2})$/;

function mondayOfWeek1(year: number): number {
  // ISO week 1 holds 4 January.
  const jan4 = Date.UTC(year, 0, 4);
  const dow = (new Date(jan4).getUTCDay() + 6) % 7; // Monday = 0
  return jan4 - dow * DAY_MS;
}

function weeksInYear(year: number): number {
  return Math.round((mondayOfWeek1(year + 1) - mondayOfWeek1(year)) / WEEK_MS);
}

/** True for a well-formed week that exists (`2026-W53` exists; `2025-W53` does not). */
export function isIsoWeek(week: string): week is IsoWeek {
  const m = WEEK_RE.exec(week);
  if (!m) return false;
  const year = Number(m[1]);
  const w = Number(m[2]);
  return w >= 1 && w <= weeksInYear(year);
}

/** The week's start (Monday 00:00 UTC). Throws on a malformed or non-existent week. */
export function weekStart(week: IsoWeek): Date {
  if (!isIsoWeek(week)) throw new RangeError(`not an ISO week: ${JSON.stringify(week)}`);
  const m = WEEK_RE.exec(week) as RegExpExecArray;
  return new Date(mondayOfWeek1(Number(m[1])) + (Number(m[2]) - 1) * WEEK_MS);
}

/** The ISO week holding `at`. */
export function isoWeekOf(at: Date): IsoWeek {
  const t = at.getTime();
  const dayStart = Math.floor(t / DAY_MS) * DAY_MS;
  const dow = (new Date(dayStart).getUTCDay() + 6) % 7;
  const thursday = dayStart + (3 - dow) * DAY_MS;
  const year = new Date(thursday).getUTCFullYear();
  const w = Math.floor((thursday - mondayOfWeek1(year)) / WEEK_MS) + 1;
  return `${year}-W${String(w).padStart(2, '0')}`;
}

export function addWeeks(week: IsoWeek, n: number): IsoWeek {
  return isoWeekOf(new Date(weekStart(week).getTime() + n * WEEK_MS));
}

/** The window of `weeks` whole weeks ending with `week` (inclusive). */
export function windowEnding(week: IsoWeek, weeks: number): Window {
  const end = weekStart(week).getTime() + WEEK_MS;
  return { start: new Date(end - weeks * WEEK_MS), end: new Date(end) };
}

export function inWindow(at: Date | null | undefined, w: Window): boolean {
  if (!at) return false;
  const t = at.getTime();
  return t >= w.start.getTime() && t < w.end.getTime();
}

/** Weeks from `from` to `to`, inclusive, in order. Refuses a reversed or over-long range. */
export function weekRange(from: IsoWeek, to: IsoWeek, maxWeeks = 520): IsoWeek[] {
  const a = weekStart(from).getTime();
  const b = weekStart(to).getTime();
  if (b < a) throw new RangeError('week range is reversed');
  const n = Math.round((b - a) / WEEK_MS) + 1;
  if (n > maxWeeks) throw new RangeError(`week range longer than ${maxWeeks} weeks`);
  return Array.from({ length: n }, (_, i) => addWeeks(from, i));
}

/**
 * The app's week index: 0 is the week of its first run row (value §3 "Week 0"), negative before.
 * Null when the app has no run row yet.
 */
export function weekIndex(week: IsoWeek, firstRunAt: Date | null): number | null {
  if (!firstRunAt) return null;
  const w0 = weekStart(isoWeekOf(firstRunAt)).getTime();
  return Math.round((weekStart(week).getTime() - w0) / WEEK_MS);
}

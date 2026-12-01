// The eight rules (delivery "The heartbeat"), one function each, over one app and one window.
// Week mode and series mode both call these and nothing else, so "before" and "after" are the
// same rule by construction (delivery "Like-for-like baseline").

import type { HeartbeatInput, HeartbeatNumber, RowUnit, SeriesVariant } from './proposed-contract.js';
import { EVENT_TRIGGERS } from './proposed-contract.js';
import { reviewMinutes } from './review-minutes.js';
import { DAY_MS, inWindow, type Window } from './time.js';

/** Delivery's labels, fixed. */
export const LABELS: Readonly<Record<HeartbeatNumber, string>> = {
  1: 'Changes released',
  2: 'Lead time, median',
  3: 'Change fail rate',
  4: 'Review wait, median',
  5: 'Merge rate',
  6: 'Model cost per accepted change',
  7: 'Review minutes per accepted change',
  8: 'Health-gate trips',
};

export const UNITS: Readonly<Record<HeartbeatNumber, RowUnit>> = {
  1: 'changes',
  2: 'hours',
  3: 'percent',
  4: 'hours',
  5: 'percent',
  6: 'usd',
  7: 'minutes',
  8: 'trips',
};

/**
 * Each rule's identity. A baseline row is a "before" only when its `rule` equals this; a change
 * to a rule's arithmetic must bump its ID, which voids every older baseline for that number.
 */
export const RULE_IDS: Readonly<Record<HeartbeatNumber, string>> = {
  1: 'released.v1',
  2: 'lead-time.v1',
  3: 'change-fail.v1',
  4: 'review-wait.v1',
  5: 'merge-rate.v1',
  6: 'cost-per-change.v1',
  7: 'review-minutes.v1',
  8: 'health-trips.v1',
};

/** Only these have inputs from before install (delivery "Like-for-like baseline"). */
export const BEFORE_NUMBERS: readonly HeartbeatNumber[] = [3, 4, 7];

/** Number 5: "merged within 30 days" [S-435]. */
export const MERGE_RATE_DAYS = 30;

/** `install` adds reopened items to number 3; `baseline` has none (the one asymmetry, against us). */
export type Phase = 'install' | 'baseline';

export interface RuleContext {
  input: HeartbeatInput;
  app: string;
  window: Window;
  /** "Now" for this computation: reverts and pending pull requests are read as of this instant. */
  asOf: Date;
  phase: Phase;
  /** Number 3 only (value §2 "Gaming"): `no-auto` leaves auto-merged changes out. */
  variant?: SeriesVariant;
}

export interface RawNumber {
  /** Null when the denominator is zero. */
  value: number | null;
  /** The events the number rests on. */
  count: number;
  totals: { numerator: number; denominator: number } | null;
  /** Distinct reviewers behind 4 and 7 (the three-reviewer rule); null for the others. */
  reviewers: number | null;
  /** Number 5: pull requests still inside their 30 days, left out of both sides. */
  pending: number;
}

const HOUR_MS = 3_600_000;

function round(x: number, places: number): number {
  const f = 10 ** places;
  return Math.round(x * f) / f;
}

/** The median; the mean of the middle two for an even count. Null for none. */
export function median(xs: readonly number[]): number | null {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? (s[mid] as number) : ((s[mid - 1] as number) + (s[mid] as number)) / 2;
}

function before(at: Date | null, limit: Date): boolean {
  return at !== null && at.getTime() <= limit.getTime();
}

/** Items completed in the window and not reopened since (number 1, and number 2's set). */
function releasedItems(c: RuleContext) {
  return c.input.items.filter(
    (i) =>
      i.app === c.app &&
      i.status === 'completed' &&
      inWindow(i.completedAt, c.window) &&
      !i.reopenedAt.some((r) => i.completedAt !== null && r.getTime() > i.completedAt.getTime()),
  );
}

/** 1. Work items completed in the window and not reopened. Item status through the tracker door. */
export function released(c: RuleContext): RawNumber {
  const n = releasedItems(c).length;
  return { value: n, count: n, totals: null, reviewers: null, pending: 0 };
}

/** 2. Median from `brief.accepted` (or run start on event-triggered lanes) to completion. */
export function leadTime(c: RuleContext): RawNumber {
  const hours: number[] = [];
  for (const item of releasedItems(c)) {
    const done = item.completedAt as Date;
    let start: number | null = null;
    for (const a of c.input.accepts) {
      if (a.key === item.key && a.at.getTime() <= done.getTime())
        start = Math.min(start ?? a.at.getTime(), a.at.getTime());
    }
    if (start === null) {
      for (const r of c.input.runs) {
        if (r.key === item.key && (EVENT_TRIGGERS as readonly string[]).includes(r.trigger)) {
          if (r.startedAt.getTime() <= done.getTime())
            start = Math.min(start ?? r.startedAt.getTime(), r.startedAt.getTime());
        }
      }
    }
    if (start !== null) hours.push((done.getTime() - start) / HOUR_MS);
  }
  const m = median(hours);
  return { value: m === null ? null : round(m, 2), count: hours.length, totals: null, reviewers: null, pending: 0 };
}

/**
 * 3. Merged changes reverted or hotfixed ÷ merged changes; after install, reopened items are
 * added to the numerator (an item already counted through its reverted change is not counted twice).
 */
export function changeFailRate(c: RuleContext): RawNumber {
  const merged = c.input.changes.filter(
    (ch) => ch.app === c.app && inWindow(ch.mergedAt, c.window) && !(c.variant === 'no-auto' && ch.autoMerged),
  );
  const failed = merged.filter((ch) => before(ch.revertedAt, c.asOf) || before(ch.hotfixedAt, c.asOf));
  let numerator = failed.length;
  if (c.phase === 'install') {
    const counted = new Set(failed.map((ch) => ch.key).filter((k): k is string => k !== null));
    for (const item of c.input.items) {
      if (item.app !== c.app || counted.has(item.key)) continue;
      if (item.reopenedAt.some((r) => inWindow(r, c.window) && r.getTime() <= c.asOf.getTime())) numerator += 1;
    }
  }
  const denominator = merged.length;
  return {
    value: denominator === 0 ? null : round((100 * numerator) / denominator, 2),
    count: denominator,
    totals: { numerator, denominator },
    reviewers: null,
    pending: 0,
  };
}

/** 4. Median from ready for review to the first human review, over first reviews in the window. */
export function reviewWait(c: RuleContext): RawNumber {
  const hours: number[] = [];
  const reviewers = new Set<string>();
  for (const p of c.input.pulls) {
    if (p.app !== c.app || !p.readyAt || !p.firstHumanReviewAt || !p.firstHumanReviewer) continue;
    if (!inWindow(p.firstHumanReviewAt, c.window)) continue;
    const wait = p.firstHumanReviewAt.getTime() - p.readyAt.getTime();
    if (wait < 0) continue; // reviewed while a draft: no wait to measure
    hours.push(wait / HOUR_MS);
    reviewers.add(p.firstHumanReviewer);
  }
  const m = median(hours);
  return {
    value: m === null ? null : round(m, 2),
    count: hours.length,
    totals: null,
    reviewers: reviewers.size,
    pending: 0,
  };
}

/**
 * 5. Factory pull requests that needed a person, merged within 30 days ÷ opened, over those opened
 * in the window. Auto-merged ones are excluded; ones still open inside their 30 days are pending.
 */
export function mergeRate(c: RuleContext): RawNumber {
  const limit = MERGE_RATE_DAYS * DAY_MS;
  let merged = 0;
  let decided = 0;
  let pending = 0;
  for (const p of c.input.pulls) {
    if (p.app !== c.app || !p.factory || p.autoMerged || !inWindow(p.openedAt, c.window)) continue;
    const mergedIn = p.mergedAt !== null && p.mergedAt.getTime() <= c.asOf.getTime();
    if (mergedIn && (p.mergedAt as Date).getTime() - p.openedAt.getTime() <= limit) {
      merged += 1;
      decided += 1;
    } else if (!mergedIn && !before(p.closedAt, c.asOf) && c.asOf.getTime() - p.openedAt.getTime() < limit) {
      pending += 1;
    } else {
      decided += 1;
    }
  }
  return {
    value: decided === 0 ? null : round((100 * merged) / decided, 2),
    count: decided,
    totals: { numerator: merged, denominator: decided },
    reviewers: null,
    pending,
  };
}

/**
 * Cost's "accepted change": a work-item key with a merged pull request in the window, not reverted
 * in the window. One key counts once.
 */
export function acceptedChanges(c: RuleContext): number {
  const keys = new Set<string>();
  for (const ch of c.input.changes) {
    if (ch.app !== c.app || ch.key === null || !inWindow(ch.mergedAt, c.window)) continue;
    if (ch.revertedAt !== null && ch.revertedAt.getTime() < c.window.end.getTime()) continue;
    keys.add(ch.key);
  }
  return keys.size;
}

/**
 * Number 7's denominator *(ours)*: merged changes not reverted in the window, one per key and one per
 * unkeyed pull request. Pre-install history has no keys, and 7 has a "before", so the rule that runs
 * on both sides cannot require a key (cost's definition, read for history that predates the tracker).
 */
export function mergedChangesKept(c: RuleContext): number {
  const seen = new Set<string>();
  for (const ch of c.input.changes) {
    if (ch.app !== c.app || !inWindow(ch.mergedAt, c.window)) continue;
    if (ch.revertedAt !== null && ch.revertedAt.getTime() < c.window.end.getTime()) continue;
    seen.add(ch.key !== null ? `k:${ch.key}` : `pr:${ch.prNumber}`);
  }
  return seen.size;
}

/** 6. Σ priced calls of every run of the app in the window (replays apart) ÷ accepted changes. */
export function costPerChange(c: RuleContext): RawNumber {
  let usd = 0;
  for (const r of c.input.runs) {
    if (r.app === c.app && r.trigger !== 'replay' && inWindow(r.startedAt, c.window)) usd += r.usd;
  }
  usd = round(usd, 2);
  const accepted = acceptedChanges(c);
  return {
    value: accepted === 0 ? null : round(usd / accepted, 2),
    count: accepted,
    totals: { numerator: usd, denominator: accepted },
    reviewers: null,
    pending: 0,
  };
}

/** 7. Σ review minutes on the app's pull requests ÷ merged changes kept (see `mergedChangesKept`). */
export function reviewMinutesPerChange(c: RuleContext): RawNumber {
  const rm = reviewMinutes(
    c.input.reviews.filter((r) => r.app === c.app),
    c.window,
  );
  const kept = mergedChangesKept(c);
  return {
    value: kept === 0 ? null : round(rm.minutes / kept, 2),
    count: kept,
    totals: { numerator: rm.minutes, denominator: kept },
    reviewers: rm.reviewers,
    pending: 0,
  };
}

/** 8. Failed `code-health` checks in the window. */
export function healthTrips(c: RuleContext): RawNumber {
  let checks = 0;
  let failed = 0;
  for (const h of c.input.health) {
    if (h.app !== c.app || !inWindow(h.at, c.window)) continue;
    checks += 1;
    if (!h.passed) failed += 1;
  }
  return {
    value: failed,
    count: checks,
    totals: { numerator: failed, denominator: checks },
    reviewers: null,
    pending: 0,
  };
}

export const RULES: Readonly<Record<HeartbeatNumber, (c: RuleContext) => RawNumber>> = {
  1: released,
  2: leadTime,
  3: changeFailRate,
  4: reviewWait,
  5: mergeRate,
  6: costPerChange,
  7: reviewMinutesPerChange,
  8: healthTrips,
};

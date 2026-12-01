// The weekly digest as one pure function (plan-v0.4 §3.2): run-log rows, revert commits and the
// lookups the gatherer made go in; a `DigestView` of fixed fields comes out. It reads no trace
// (decision 26), stores nothing, and takes no person: no requester, reviewer or actor is read or
// counted (invariant 31). Delivery's heartbeat rules, with the PoC inputs of §3.2:
//   1 changes released   items moved to `merged` in the window ("merged, not released")
//   2 lead time, median  first `brief.accepted` (else first `run.created`) to that move, in hours
//   3 change fail rate   factory merges reverted on the default branch in the window ÷ merges
//                        ("reverts only"; null when the mirror could not be read)
//   5 merge rate         factory pull requests opened in the window and merged within 30 days ÷
//                        opened (every PoC pull request needs a person: no auto-merge tier)
//   6 model cost         harness-reported `step.ended` cost of every step in the window, failed
//                        runs and run-less steps included, ÷ merged changes
//   8 health-gate trips  v0.5 (3.4 step 5): pull requests whose final head's `code-health` check
//                        failed (`digest-health.ts`); "not measured" with no such check
// Numbers 4 and 7 are never rows (one reviewer). Small counts: under `DIGEST_SMALL_COUNT` merged
// changes in the week the window is four weeks; under it there too, counts only.
// v0.5 below the block, over the same window: raised per agent (`@asf/raise`'s `raisedDigest`),
// the auto-merge report (`digest-automerge.ts`), and `unverified` from the agent items.
import {
  DIGEST_NEEDS_YOU_MAX,
  DIGEST_REFUSAL_CHECKS,
  DIGEST_SMALL_COUNT,
  type DigestView,
  DigestViewSchema,
  HEARTBEAT_NOTES,
  HEARTBEAT_NUMBERS,
  type HeartbeatNumber,
  type HeartbeatRow,
  type IsoWeek,
  isoWeekRange,
  type LogEventName,
  RING0_HEARTBEAT,
  type RaisedItemView,
  type RunLogEntry,
} from '@asf/api';
import { needsYouRaised, raisedDigest } from '@asf/raise';
import type { HealthReading } from './digest-health.js';
import type { RevertCommit } from './digest-reverts.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const WEEK_MS = 7 * DAY_MS;
const HOUR_MS = 60 * 60 * 1000;
/** Number 5: a pull request counts as merged when it merged within this long of opening. */
export const MERGE_RATE_DAYS = 30;
/** `limitFailures` is capped by its schema. */
export const LIMIT_FAILURES_MAX = 50;

/**
 * The run-log events the digest reads as rows; every other event is ignored. Refusals are not
 * among them (v0.4 review M1): anyone who reaches a door can cause one, so they are counted in
 * SQL (`store.digestRefusals`) and never read as rows.
 */
export const DIGEST_EVENTS = [
  'item.transition',
  'brief.accepted',
  'run.created',
  'run.transition',
  'publish.done',
  'merge.decision',
  'step.ended',
  // v0.5: number 8's session pull requests (one row per review attempt of the owner's own pull
  // request heads) and the auto-merge report (at most two per run head).
  'session.review',
  'automerge.report',
] as const satisfies readonly LogEventName[];

/** `DigestView.raised` holds at most this many agents. */
export const RAISED_AGENTS_MAX = 50;

/**
 * Number 8's mark for a pull request merged while `code-health` failed (code health §4: "a trip,
 * marked as such"). The view's notes are a fixed list; until it holds this note (request V5-9) the
 * trip is counted unmarked.
 */
export const MERGED_OVER_RED_NOTE = 'includes merges over red';
const KNOWN_NOTES: readonly string[] = HEARTBEAT_NOTES;
const mergedOverRedNote = (): HeartbeatRow['note'] =>
  KNOWN_NOTES.includes(MERGED_OVER_RED_NOTE) ? (MERGED_OVER_RED_NOTE as HeartbeatRow['note']) : undefined;

type Refusal = (typeof DIGEST_REFUSAL_CHECKS)[number];
type NeedsYouRow = DigestView['needsYou'][number];
type Window = DigestView['window'];

/** The week's bounds; throws on a week `isoWeekRange` refuses (the handler refuses those first). */
export function weekBounds(week: IsoWeek): { start: Date; end: Date } {
  const r = isoWeekRange(week);
  if (r === null) throw new RangeError('not an ISO week');
  return r;
}

/** Items moved to `merged` with `from <= at < to`: workItemId → the move's time (the first move). */
export function mergedItems(rows: readonly RunLogEntry[], from: Date, to: Date): Map<string, Date> {
  const out = new Map<string, Date>();
  for (const r of rows) {
    if (r.event !== 'item.transition' || r.data.to !== 'merged' || r.workItemId === null) continue;
    if (r.at < from || r.at >= to || out.has(r.workItemId)) continue;
    out.set(r.workItemId, r.at);
  }
  return out;
}

/**
 * The heartbeat window (delivery "Small counts"). `rows` must cover the four weeks before `end`.
 * `early`: the reported week is one of the first four after install.
 */
export function heartbeatWindow(week: IsoWeek, rows: readonly RunLogEntry[], early: boolean): Window & { from: Date } {
  const { start, end } = weekBounds(week);
  const inWeek = mergedItems(rows, start, end).size;
  const from4 = new Date(end.getTime() - 4 * WEEK_MS);
  const weeks = inWeek < DIGEST_SMALL_COUNT ? 4 : 1;
  const countsOnly = weeks === 4 && mergedItems(rows, from4, end).size < DIGEST_SMALL_COUNT;
  return {
    week,
    start: start.toISOString(),
    end: end.toISOString(),
    weeks,
    countsOnly,
    early,
    from: weeks === 4 ? from4 : start,
  };
}

export interface DigestInput {
  week: IsoWeek;
  /** From `heartbeatWindow`. */
  window: Window & { from: Date };
  /** `DIGEST_EVENTS` rows from four weeks before the week's end to `MERGE_RATE_DAYS` after it. */
  rows: readonly RunLogEntry[];
  /** Number 2's start per merged item in the window (first `brief.accepted`, else `run.created`). */
  leadStart: ReadonlyMap<string, Date>;
  /** Each run's first `publish.done` (the pull request's opening), for runs published in the window. */
  firstPublished: ReadonlyMap<string, Date>;
  /** Every factory merge SHA (`merge.decision` `mergeSha`) up to the window's end, lower case. */
  factoryMerges: ReadonlySet<string>;
  /** Revert commits in the heartbeat window; null when a mirror could not be read. */
  reverts: readonly RevertCommit[] | null;
  /** Number 6's note applies (route `seat`). */
  seat: boolean;
  /** "Needs you", already ordered: every row (key, app, kind, age) and the total waiting. */
  needsYou: { rows: readonly NeedsYouRow[]; total: number };
  /** Runs failed at a limit in the week, resolved to key, app and branch, oldest first. */
  limitFailures: DigestView['limitFailures'];
  /** The week's refusals per check, as `store.digestRefusals` counted them. */
  refusals: readonly { check: string; count: number }[];
  export: DigestView['export'];
  /** v0.5: number 8 for the window (`readHealth`); null reads "not measured". */
  health: HealthReading | null;
  /** v0.5: every agent item (`store.raisedItems`): codes, names and counts only. */
  raisedItems: readonly RaisedItemView[];
  /** v0.5: the window's auto-merge report (`autoMergeBlock`). */
  autoMerge: NonNullable<DigestView['autoMerge']>;
}

function median(xs: readonly number[]): number | null {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? (s[mid] as number) : ((s[mid - 1] as number) + (s[mid] as number)) / 2;
}

const round = (x: number, places: number): number => {
  const f = 10 ** places;
  return Math.round(x * f) / f;
};

function row(n: HeartbeatNumber, value: number | null, count: number, note?: HeartbeatRow['note']): HeartbeatRow {
  return { n, label: HEARTBEAT_NUMBERS[n].label, value, count, ...(note === undefined ? {} : { note }) };
}

/** The six ring-0 rows, in `RING0_HEARTBEAT` order. */
export function heartbeat(i: DigestInput): HeartbeatRow[] {
  const from = i.window.from;
  const to = new Date(i.window.end);
  const inWindow = (r: RunLogEntry): boolean => r.at >= from && r.at < to;
  const merged = mergedItems(i.rows, from, to);
  const merges = merged.size;

  // 2: lead time per merged item with a known start.
  const leads: number[] = [];
  for (const [itemId, at] of merged) {
    const s = i.leadStart.get(itemId);
    if (s !== undefined && s <= at) leads.push((at.getTime() - s.getTime()) / HOUR_MS);
  }

  // 3: distinct factory merges reverted by a commit in the window.
  let reverted: number | null = null;
  if (i.reverts !== null) {
    const shas = new Set<string>();
    for (const r of i.reverts) {
      const sha = r.reverted.toLowerCase();
      if (i.factoryMerges.has(sha) && r.at >= from && r.at < to) shas.add(sha);
    }
    reverted = shas.size;
  }

  // 5: pull requests opened in the window (a run's first publish), merged within 30 days.
  const mergedAt = new Map<string, Date>();
  for (const r of i.rows) {
    if (r.event !== 'merge.decision' || !r.data.merged || r.runId === null || mergedAt.has(r.runId)) continue;
    mergedAt.set(r.runId, r.at);
  }
  let opened = 0;
  let mergedSoon = 0;
  for (const [runId, at] of i.firstPublished) {
    if (at < from || at >= to) continue;
    opened += 1;
    const m = mergedAt.get(runId);
    if (m !== undefined && m >= at && m.getTime() - at.getTime() <= MERGE_RATE_DAYS * DAY_MS) mergedSoon += 1;
  }

  // 6: every step's harness-reported cost in the window, failed runs and run-less steps included.
  let cost = 0;
  for (const r of i.rows) {
    if (r.event === 'step.ended' && inWindow(r) && r.data.reportedCostUsd !== null) cost += r.data.reportedCostUsd;
  }

  const show = (v: number | null): number | null => (i.window.countsOnly ? null : v);
  const ratio = (num: number | null, den: number): number | null =>
    num === null || den === 0 ? null : round(Math.min(1, num / den), 3);
  const leadMedian = median(leads);
  const byN = new Map<HeartbeatNumber, HeartbeatRow>([
    [1, row(1, show(merges), merges, 'merged, not released')],
    [2, row(2, show(leadMedian === null ? null : round(leadMedian, 1)), leads.length, 'merged, not released')],
    [3, row(3, show(ratio(reverted, merges)), merges, 'reverts only')],
    [5, row(5, show(ratio(mergedSoon, opened)), opened)],
    [
      6,
      row(
        6,
        show(merges === 0 ? null : round(cost / merges, 2)),
        merges,
        i.seat ? 'harness-reported, at list price, not a bill' : undefined,
      ),
    ],
    [
      8,
      i.health === null
        ? row(8, null, 0, 'not measured')
        : row(8, show(i.health.trips), i.health.trips, i.health.mergedOverRed > 0 ? mergedOverRedNote() : undefined),
    ],
  ]);
  // Numbers 4 and 7 need three reviewers: ring 0 never builds them.
  return RING0_HEARTBEAT.flatMap((n) => byN.get(n) ?? []);
}

const KNOWN_REFUSALS: ReadonlySet<string> = new Set(DIGEST_REFUSAL_CHECKS);

/**
 * Refusals in the week, per check, most first (ties by check name), from the store's SQL counts
 * (review M1). A check the view does not know, or a count that is not a positive integer, is
 * dropped: the view is strict and fails closed.
 */
export function refusalCounts(counted: readonly { check: string; count: number }[]): DigestView['refusals'] {
  const counts = new Map<Refusal, number>();
  for (const { check, count } of counted) {
    if (!KNOWN_REFUSALS.has(check) || !Number.isSafeInteger(count) || count <= 0) continue;
    const c = check as Refusal;
    counts.set(c, (counts.get(c) ?? 0) + count);
  }
  return [...counts]
    .map(([check, count]) => ({ check, count }))
    .sort((a, b) => b.count - a.count || a.check.localeCompare(b.check));
}

/** Runs moved to `failed` with reason `limit` in `[start, end)`: their run IDs, oldest first. */
export function limitFailedRuns(rows: readonly RunLogEntry[], start: Date, end: Date): string[] {
  const out: string[] = [];
  for (const r of rows) {
    if (r.event !== 'run.transition' || r.data.to !== 'failed' || r.reason !== 'limit' || r.runId === null) continue;
    if (r.at < start || r.at >= end || out.includes(r.runId)) continue;
    out.push(r.runId);
  }
  return out;
}

/** The whole view, checked against the strict schema (a field out of shape fails closed). */
export function buildDigest(i: DigestInput): DigestView {
  weekBounds(i.week); // throws on a week `isoWeekRange` refuses
  const { from: _from, ...window } = i.window;
  const shown = i.needsYou.rows.slice(0, DIGEST_NEEDS_YOU_MAX);
  return DigestViewSchema.parse({
    window,
    heartbeat: heartbeat(i),
    needsYou: shown,
    needsYouMore: Math.max(0, i.needsYou.total - shown.length),
    limitFailures: i.limitFailures.slice(0, LIMIT_FAILURES_MAX),
    refusals: refusalCounts(i.refusals),
    // v0.5 (3.2): undecided public agent items whose evidence check said `unverified`: a count, never a row.
    unverified: needsYouRaised(i.raisedItems).unverified,
    export: i.export,
    raised: raisedBlock(i.raisedItems, i.window.from, new Date(i.window.end)),
    autoMerge: i.autoMerge,
  } satisfies DigestView);
}

/**
 * Raised per agent over the window (agent requests, "Owner controls"), by agent name; an agent
 * with nothing in the window and nothing undecided is left out. Agents are not persons: no
 * requester or acceptor is read.
 */
export function raisedBlock(items: readonly RaisedItemView[], from: Date, to: Date): NonNullable<DigestView['raised']> {
  return raisedDigest(items, { from, to })
    .filter(
      (r) =>
        r.raised + r.accepted + r.expired + r.undecided + Object.values(r.closed).reduce((a, b) => a + b, 0) > 0,
    )
    .slice(0, RAISED_AGENTS_MAX);
}

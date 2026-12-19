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
// V1 plan, item 9, the Results page (`results`): how often a person had to act per merged request,
// the hours from the request to its merge, and the part of them spent waiting for a person, worked
// out from each merged request's own log (`requestEffort`). The first and the last are null under
// three reviewers, as numbers 4 and 7: the gatherer passes that count, never who. The one actor read
// here tells the approver's own approvals from an outsider's; it is never counted or output.
// Dashboard PRD 8.1: raw counts and sums of the strict ISO week, per app (`dashboard`): how requests
// ended, the merged ones taken back since, step spend and steps, and failed runs. Each is a part on
// its own: one that throws or does not fit its schema is omitted (`omitted` names it), never guessed.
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
  type RaisedItemView,
  RING0_HEARTBEAT,
  type Run,
  type RunLogEntry,
  type WaitKind,
  type WorkItem,
} from '@asf/api';
import { MIN_REVIEWERS } from '@asf/heartbeat';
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
    // Dashboard PRD 8.1: the strict week's count, whatever the window (a raw count, so under `countsOnly` too).
    mergedInWeek: inWeek,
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
  /** `requestEffort` per merged item in the window whose log still holds the request; none under `countsOnly`. */
  efforts: readonly RequestEffort[];
  /** Distinct first reviewers of the window's merged requests, 0 at Solo or when unreadable: a count only. */
  reviewers: number;
  /** Solo (one owner, no `levels`) and the owner asks: they see the two numbers about people. */
  ownNumbers: boolean;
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
  /**
   * Dashboard PRD 8.1: the runs of the week's step ends and failed runs, by ID; null when they could
   * not be read (the parts that need them are omitted). A row whose run is not here is skipped.
   */
  runs: ReadonlyMap<string, DashboardRun> | null;
  /** The items of the week's ending moves and run-less steps, by ID; null when they could not be read. */
  items: ReadonlyMap<string, DashboardItem> | null;
  /** `takenBackBy(store.mergedUndos())`: each taken-back request's key to its undo's; null when unread. */
  undos: ReadonlyMap<string, string> | null;
  /** Told each dashboard part left out (the gatherer logs it); the view stays pure. */
  omitted?: (part: DashboardPart) => void;
}

/** What the dashboard parts read of a run: its app, the model configured at its start, its reason. */
export type DashboardRun = Pick<Run, 'app' | 'modelId' | 'reason'>;
/** What they read of an item: its app and key, and whether it is an agent's finding that expired. */
export type DashboardItem = Pick<WorkItem, 'app' | 'key' | 'origin' | 'raise'>;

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

// ---- V1 plan, item 9: the three numbers of the Results page ----

/** What one merged request took, from the request to its merge. */
export interface RequestEffort {
  /** How often a person had to act. */
  acts: number;
  totalMs: number;
  /** The part of `totalMs` in which the factory could do nothing until a person acted. */
  waitingMs: number;
}

/** The run waits only a person ends; on `ci` the factory waits for the checks. */
const PERSON_WAITS: Readonly<Record<WaitKind, boolean>> = {
  ci: false,
  review: true,
  answer: true,
  accept: true,
  level: true,
  blocked: true,
};

/**
 * One merged request, from its item's log (in log order) up to the merge at `mergedAt`; null when the
 * log does not hold the request (pruned). The request: the item's creation, or the raise that made an
 * agent's item (it has no `item.created`). An act: an answer, an accept (none by a standing rule), a
 * retry, a change request that started a fix (once, also when a crash lost the fix), a conflict or a
 * lost level handed to a person, and an approval with its merge. The service's own merge is none; a
 * merge made by hand leaves no approval row and is one. An approval that a later commit ended counts
 * again. Waiting: from a draft to its accept, from a failure to its retry, and while a run waits for a
 * person, less the steps that ran meanwhile (a re-triage, the review agent) and less a wait that ended
 * with no person (an accept by rule, the review agent's change request, the service's own merge).
 *
 * Known limits, as the log cannot tell: a level wait counts as a person's also when the forge only did
 * not answer (the row holds no reason); and before a merge made by hand an approval that a later commit
 * ended is not counted, as that merge names nobody to compare the approval's author with.
 */
export function requestEffort(log: readonly RunLogEntry[], mergedAt: Date): RequestEffort | null {
  const start = log.find((r) => r.event === 'item.created' || (r.event === 'raise.admitted' && !r.data.occurrence))?.at;
  if (start === undefined || start > mergedAt) return null;
  const byService = log.some((r) => r.event === 'merge.auto' && r.data.merged);
  // Only compared with each approval's author, as anyone may review: never counted, never output.
  const approver = log.find((r) => r.event === 'merge.decision' && r.data.merged)?.actor;
  const approvedHeads = new Set<string>();
  const changeRequests = new Set<number>(); // by review; a row that names none is its own
  let acts = 0;
  let waitingMs = 0;
  let at = start.getTime();
  let waits = false;
  let wait = 0; // the open wait so far
  let lastWait = 0; // what the last ended wait added
  let stepRuns = false;
  let drafted = false;
  const advance = (to: Date) => {
    const next = Math.max(at, to.getTime());
    if (waits && !stepRuns) wait += next - at;
    at = next;
  };
  const endWait = (byPerson = true) => {
    lastWait = byPerson ? wait : 0;
    waitingMs += lastWait;
    wait = 0;
    waits = false;
  };
  for (const r of log) {
    if (r.at > mergedAt) continue;
    advance(r.at);
    switch (r.event) {
      case 'step.started':
        stepRuns = true;
        break;
      case 'step.ended':
        stepRuns = false;
        break;
      case 'brief.drafted':
        if (r.runId !== null) break; // a `spec` step's draft: the run then waits on `accept`
        if (drafted) acts += 1; // drafted again: the requester answered the draft before
        endWait();
        drafted = true;
        waits = true;
        break;
      case 'brief.accepted': {
        const byPerson = r.data.via !== 'rule' && r.data.acceptorId !== null;
        if (byPerson) acts += 1;
        endWait(byPerson);
        break;
      }
      case 'run.answered':
      case 'verify.retry':
        acts += 1;
        endWait();
        break;
      case 'fix.started':
        if (r.data.cause !== 'review') break;
        // The move to `running` right before it, in the same transaction, ended the wait.
        if (r.data.by === 'agent') waitingMs -= lastWait;
        else changeRequests.add(r.data.reviewId ?? -r.id);
        break;
      case 'conflict.needs_you':
        acts += 1;
        waits = true;
        break;
      case 'checks.finished': // a conflict handed over while waiting on CI: the person pushed
        endWait();
        break;
      case 'merge.approval':
        approvedHeads.add(r.data.headSha);
        endWait();
        break;
      case 'review.received':
        if (r.data.state === 'approved' && r.actor === approver) approvedHeads.add(r.data.commitSha);
        break;
      case 'run.transition':
        stepRuns = false; // also when a crash lost the step's end
        if (r.data.to === 'done') break; // the merge: ended below
        if (r.data.to === 'waiting' && r.data.waitKind !== null && PERSON_WAITS[r.data.waitKind]) {
          if (r.data.waitKind === 'level') acts += 1;
          waits = true;
        } else endWait();
        break;
      case 'item.transition':
        if (r.data.to === 'failed' || r.data.to === 'cancelled') waits = true;
        else if (r.data.from === 'failed' || r.data.from === 'cancelled') {
          acts += 1; // only a person's `retry` moves it on
          endWait();
        }
        break;
    }
  }
  advance(mergedAt);
  endWait(!byService);
  acts += changeRequests.size;
  acts += byService ? approvedHeads.size : Math.max(1, approvedHeads.size);
  return { acts, totalMs: mergedAt.getTime() - start.getTime(), waitingMs };
}

/**
 * The three numbers over the window's merged requests: the mean number of acts, the median hours to
 * the merge, and the waiting as a part of all their time together. Null, never 0, when not known or
 * hidden: every one under `countsOnly`, or when a merged request's effort is not known (`merged` is the
 * only count shown, so a number never rests on fewer), and the two about people under three reviewers
 * (inv-74), except when a sole owner asks.
 */
export function results(
  i: Pick<DigestInput, 'efforts' | 'reviewers' | 'ownNumbers'>,
  merged: number,
  countsOnly: boolean,
): NonNullable<DigestView['results']> {
  const n = i.efforts.length;
  if (merged === 0 || n < merged || countsOnly) {
    return { merged, timesNeeded: null, hoursToLive: null, waitingShare: null };
  }
  const sum = (of: (e: RequestEffort) => number): number => i.efforts.reduce((a, e) => a + of(e), 0);
  const hours = median(i.efforts.map((e) => e.totalMs / HOUR_MS));
  const people = i.ownNumbers || i.reviewers >= MIN_REVIEWERS;
  const totalMs = sum((e) => e.totalMs);
  return {
    merged,
    timesNeeded: people ? round(sum((e) => e.acts) / n, 1) : null,
    hoursToLive: hours === null ? null : round(hours, 1),
    waitingShare: people && totalMs > 0 ? round(sum((e) => e.waitingMs) / totalMs, 3) : null,
  };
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

/**
 * The whole view, checked against the strict schema (a field out of shape fails closed). A dashboard
 * part that fails is left out and named to `i.omitted` (the gatherer logs it); the rest still answers.
 */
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
    results: results(i, mergedItems(i.rows, i.window.from, new Date(i.window.end)).size, i.window.countsOnly),
    ...dashboard(i),
  } satisfies DigestView);
}

// ---- Dashboard PRD 8.1: the strict week's raw counts and sums, per app ----

export const DASHBOARD_PARTS = ['ended', 'takenBack', 'spend', 'steps', 'failedRuns'] as const;
export type DashboardPart = (typeof DASHBOARD_PARTS)[number];
type DashboardFields = Pick<DigestView, DashboardPart>;

const MINUTE_MS = 60_000;
const ENDING_STATES: ReadonlySet<string> = new Set(['merged', 'cancelled', 'failed']);

const need = <T>(x: T | null, what: string): T => {
  if (x === null) throw new Error(`digest: ${what} not read`);
  return x;
};

/** Counts by a composite key, in first-seen order of the key. */
function tally<K>(): { add(key: string, of: K, n?: number): void; rows(): [K, number][] } {
  const m = new Map<string, [K, number]>();
  return {
    add(key, of, n = 1) {
      const hit = m.get(key);
      if (hit) hit[1] += n;
      else m.set(key, [of, n]);
    },
    rows: () => [...m.values()],
  };
}

const byText = (...xs: (string | null)[]) => xs.map((x) => x ?? '').join('\u0000');
/** In code-unit order (not the locale's, which may ignore the separators), so the order is fixed. */
const sortBy = <T>(xs: T[], key: (x: T) => string): T[] =>
  xs.sort((a, b) => {
    const [ka, kb] = [key(a), key(b)];
    return ka < kb ? -1 : ka > kb ? 1 : 0;
  });

/**
 * The five dashboard parts, each on its own: built from the strict week's rows (never the heartbeat's
 * window, never gated by `countsOnly`), then checked against its own schema field, so one that throws,
 * is out of shape or is over `DIGEST_DASHBOARD_ROWS_MAX` rows is omitted without failing the rest.
 */
export function dashboard(i: DigestInput): Partial<DashboardFields> {
  const { start, end } = weekBounds(i.week);
  const week = i.rows.filter((r) => r.at >= start && r.at < end);
  const builders: { [P in DashboardPart]: () => DashboardFields[P] } = {
    ended: () => endedPart(i, week),
    takenBack: () => takenBackPart(i, start, end),
    spend: () => spendPart(i, week),
    steps: () => stepsPart(i, week),
    failedRuns: () => failedRunsPart(i, week),
  };
  const out: Partial<DashboardFields> = {};
  for (const name of DASHBOARD_PARTS) {
    try {
      const checked = DigestViewSchema.shape[name].safeParse(builders[name]());
      if (!checked.success || checked.data === undefined) throw new Error('digest: part out of shape');
      Object.assign(out, { [name]: checked.data });
    } catch {
      i.omitted?.(name);
    }
  }
  return out;
}

/** A step's app: its run's, or (a run-less step: triage, a session review) its item's; null when not found. */
function stepApp(i: DigestInput, r: RunLogEntry): string | null {
  if (r.runId !== null) return need(i.runs, 'runs').get(r.runId)?.app ?? null;
  if (r.workItemId !== null) return need(i.items, 'items').get(r.workItemId)?.app ?? null;
  return null;
}

/**
 * One row per distinct item, classed by its last ending move of the week (by log order): `merged`,
 * else `expired` when that move's reason is `expired`, else the state it moved to. An agent's
 * finding that expired unaccepted (`raise.closeReason`) is not a request and is left out. Only that
 * one (PRD 8.1's words): a finding a person closed (`cancelled`, no reason) or whose triage failed
 * still counts here, an open question for the PRD's owner (the `raised` block counts it too).
 * A `failed → cancelled` move with no reason (the owner's `cancel` or `close` of a failed item) is
 * no new ending: the request already ended `failed`, and it stays counted so, in the week it failed,
 * once. Cancelling a failed item clears "needs you"; it never hides the failure from the Dashboard.
 */
function endedPart(i: DigestInput, week: readonly RunLogEntry[]): NonNullable<DigestView['ended']> {
  const items = need(i.items, 'items');
  const last = new Map<string, RunLogEntry>();
  for (const r of week) {
    if (r.event !== 'item.transition' || r.workItemId === null || !ENDING_STATES.has(r.data.to)) continue;
    if (r.data.from === 'failed' && r.data.to === 'cancelled' && r.reason !== 'expired') continue;
    const seen = last.get(r.workItemId);
    if (seen === undefined || r.id > seen.id) last.set(r.workItemId, r);
  }
  type State = NonNullable<DigestView['ended']>[number]['state'];
  const counts = tally<{ app: string; state: State }>();
  for (const [itemId, r] of last) {
    const item = items.get(itemId);
    if (item === undefined || r.event !== 'item.transition') continue;
    const state: State = r.data.to === 'merged' ? 'merged' : r.reason === 'expired' ? 'expired' : (r.data.to as State);
    if (state === 'expired' && item.origin === 'agent' && item.raise?.closeReason === 'expired') continue;
    counts.add(byText(item.app, state), { app: item.app, state });
  }
  return sortBy(
    counts.rows().map(([k, count]) => ({ ...k, count })),
    (x) => byText(x.app, x.state),
  );
}

/** The week's merged items taken back as of now, per app (`takenBackBy` skips a go-back without keys). */
function takenBackPart(i: DigestInput, start: Date, end: Date): NonNullable<DigestView['takenBack']> {
  const items = need(i.items, 'items');
  const undos = need(i.undos, 'undos');
  const counts = tally<string>();
  for (const itemId of mergedItems(i.rows, start, end).keys()) {
    const item = items.get(itemId);
    if (item !== undefined && undos.has(item.key)) counts.add(item.app, item.app);
  }
  return sortBy(
    counts.rows().map(([app, count]) => ({ app, count })),
    (x) => x.app,
  );
}

/** `step.ended` cost per app, the run's configured model (null: a run-less step) and step kind. */
function spendPart(i: DigestInput, week: readonly RunLogEntry[]): NonNullable<DigestView['spend']> {
  type Row = NonNullable<DigestView['spend']>[number];
  const sums = tally<Omit<Row, 'usd'>>();
  for (const r of week) {
    if (r.event !== 'step.ended' || r.data.reportedCostUsd === null) continue;
    const app = stepApp(i, r);
    if (app === null) continue;
    const model = r.runId === null ? null : (need(i.runs, 'runs').get(r.runId)?.modelId ?? null);
    sums.add(byText(app, model, r.data.kind), { app, model, stepKind: r.data.kind }, r.data.reportedCostUsd);
  }
  return sortBy(
    sums.rows().map(([k, usd]) => ({ ...k, usd: round(usd, 4) })),
    (x) => byText(x.app, x.model, x.stepKind),
  );
}

/**
 * Steps ended in the week per app and kind: `count` over every end state, the median minutes over
 * those that ended ok. Then one `app: null` row per kind from the same steps' raw values (medians
 * do not combine), so its count is the sum of the app rows.
 */
function stepsPart(i: DigestInput, week: readonly RunLogEntry[]): NonNullable<DigestView['steps']> {
  type Row = NonNullable<DigestView['steps']>[number];
  const groups = new Map<string, { app: string | null; kind: Row['kind']; count: number; okMs: number[] }>();
  const add = (app: string | null, kind: Row['kind'], ok: boolean, wallMs: number) => {
    const key = byText(app, kind);
    const g = groups.get(key) ?? { app, kind, count: 0, okMs: [] };
    g.count += 1;
    if (ok) g.okMs.push(wallMs);
    groups.set(key, g);
  };
  for (const r of week) {
    if (r.event !== 'step.ended') continue;
    const app = stepApp(i, r);
    if (app === null) continue;
    add(app, r.data.kind, r.data.state === 'ok', r.data.wallMs);
    add(null, r.data.kind, r.data.state === 'ok', r.data.wallMs);
  }
  return sortBy(
    [...groups.values()].map(({ app, kind, count, okMs }) => {
      const m = median(okMs);
      return { app, kind, count, medianMinutes: m === null ? null : round(m / MINUTE_MS, 2) };
    }),
    // The all-apps rows last.
    (x) => byText(x.app === null ? '\uffff' : x.app, x.kind),
  );
}

/**
 * Runs moved to `failed` in the week, once each (a retry is a new run, so it counts again); triage
 * failures (no run) and cancelled runs are not here. A failure with no reason (the row's, else the
 * run's) cannot be classed and is skipped, so `total` is the sum of `byReason` and a per-app total
 * agrees with the factory's.
 */
function failedRunsPart(i: DigestInput, week: readonly RunLogEntry[]): NonNullable<DigestView['failedRuns']> {
  const runs = need(i.runs, 'runs');
  type Row = NonNullable<DigestView['failedRuns']>['byReason'][number];
  const seen = new Set<string>();
  const counts = tally<Omit<Row, 'count'>>();
  let total = 0;
  for (const r of week) {
    if (r.event !== 'run.transition' || r.data.to !== 'failed' || r.runId === null || seen.has(r.runId)) continue;
    const run = runs.get(r.runId);
    const reason = r.reason ?? run?.reason ?? null;
    if (run === undefined || reason === null) continue;
    seen.add(r.runId);
    total += 1;
    counts.add(byText(run.app, reason), { app: run.app, reason });
  }
  return {
    total,
    byReason: sortBy(
      counts.rows().map(([k, count]) => ({ ...k, count })),
      (x) => byText(x.app, x.reason),
    ),
  };
}

/**
 * Raised per agent over the window (agent requests, "Owner controls"), by agent name; an agent
 * with nothing in the window and nothing undecided is left out. Agents are not persons: no
 * requester or acceptor is read.
 */
export function raisedBlock(items: readonly RaisedItemView[], from: Date, to: Date): NonNullable<DigestView['raised']> {
  return raisedDigest(items, { from, to })
    .filter(
      (r) => r.raised + r.accepted + r.expired + r.undecided + Object.values(r.closed).reduce((a, b) => a + b, 0) > 0,
    )
    .slice(0, RAISED_AGENTS_MAX);
}

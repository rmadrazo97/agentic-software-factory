// `Digests` (plan-v0.4 §3.2, V4-7): gathers the digest's inputs and hands them to the pure
// `buildDigest`. Sources: `store.digestRows` (the run log), the item and run tables (keys,
// branches, ages), `Forge.mirror` (reverts), `store.exportBacklog`, and the `needsYou` action
// through the invoker as the reader's door. Never traces (decision 26); nothing is stored.
// v0.5 (V5-9): number 8 from `Forge.checks` (`digest-health.ts`), raised per agent and `unverified`
// from `store.raisedItems`, and the auto-merge block from the `automerge.report` rows.
// Cadence (decision 51, Solo): weekly; the Slack door posts the week that just ended once.
// V1 plan, item 9: `results` from each merged request's own log, read to its end.
// v0.8 (V8-6): the heartbeat blocks, the no-owner line, the value note line, the host sessions and
// v0.7's month line (`digest-launch.ts`), each read on its own and left out when it cannot be read.
// Dashboard PRD 8.1: the runs and items of the week's rows (batched, `digest-reads.ts`) and the merged
// undos, read with the rest; a read that fails leaves out only the dashboard parts that need it.
// Review 2026-12-18: builds share one `needsYou` sweep per door (`NeedsYouShare`), so a burst of
// weekly digests (the dashboard reads 12 weeks) costs one sweep, not one each.
import {
  type ActionOutput,
  BranchNameSchema,
  DIGEST_NEEDS_YOU_MAX,
  type DigestView,
  DigestViewSchema,
  type EffectiveConfig,
  type IsoWeek,
  type NeedsYouRow,
  type Repo,
  type RunLogEntry,
  WorkItemKeySchema,
} from '@asf/api';
import type { Caller, Digests, ServiceContext } from '../context.js';
import { localModeViewOf } from '../local-mode.js';
import { takenBackBy } from '../undo/taken-back.js';
import { teamSize } from '../value/facts.js';
import { type AutoMergeRun, autoMergeBlock, autoMergeRuns, isLaterChange, revertedAfter } from './digest-automerge.js';
import {
  buildDigest,
  DIGEST_EVENTS,
  heartbeatWindow,
  LIMIT_FAILURES_MAX,
  limitFailedRuns,
  MERGE_RATE_DAYS,
  mergedItems,
  type RequestEffort,
  requestEffort,
  weekBounds,
} from './digest-build.js';
import { defenceDigest } from './digest-defence.js';
import { readHealth } from './digest-health.js';
import { launchDigest } from './digest-launch.js';
import { batchingStore, createForgeCache, type ForgeCache } from './digest-reads.js';
import { type RevertCommit, readReverts } from './digest-reverts.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const WEEK_MS = 7 * DAY_MS;
/**
 * One `digestRows` read; a full page means rows were cut, and the digest refuses to guess. Only
 * the heartbeat's events are read as rows (refusals are counted in SQL, review M1), and each of
 * them needs an accepted brief, a run or a merge: no caller outside the owner's work adds one.
 */
export const DIGEST_ROW_LIMIT = 50_000;
/** One `listLog` page per item or run: their first acceptance and first publish are near its start. */
const HISTORY_PAGE = 1000;

export type DigestContext = Pick<
  ServiceContext,
  'store' | 'forge' | 'factory' | 'clock' | 'config' | 'invoker' | 'log' | 'tracker' | 'budget'
> &
  Partial<Pick<ServiceContext, 'defence'>>;

export interface DigestOptions {
  /** v0.8's fields and the month line (`digest-launch.ts`); default on. Off: the v0.4 to v0.7 view only. */
  launch?: boolean;
  /** AU-12: the forge cache's window and concurrency (defaults in `digest-reads.ts`). */
  forge?: { ttlMs?: number; concurrency?: number };
  /** How long a finished `needsYou` sweep is reused, in ms (default `NEEDS_YOU_REUSE_MS`; 0: only while in flight). */
  needsYouReuseMs?: number;
}

/**
 * A finished `needsYou` sweep is reused for this long. Long enough for the dashboard's burst of
 * weekly digests. A build that joins a sweep in flight gets rows read since that sweep started, so
 * "Needs you" can be as old as one sweep plus this window, and can still list an item decided
 * during that time.
 */
export const NEEDS_YOU_REUSE_MS = 5_000;

type NeedsYouOutput = ActionOutput<'needsYou'>;
/** The `needsYou` sweep per door, shared by every build in this process (see `needsYouShare`). */
type NeedsYouShare = (door: Caller['door'], read: () => Promise<NeedsYouOutput>) => Promise<NeedsYouOutput>;

/**
 * One `needsYou` sweep per door at a time: a build that asks while one is in flight waits for it,
 * and one that asks within `reuseMs` of its end takes its answer. The window counts from the end
 * and is not extended by reuse. A failed sweep is never kept: the next build reads again.
 */
function needsYouShare(clock: DigestContext['clock'], reuseMs: number): NeedsYouShare {
  const inFlight = new Map<string, Promise<NeedsYouOutput>>();
  const done = new Map<string, { at: number; out: NeedsYouOutput }>();
  return (door, read) => {
    const now = clock.now().getTime();
    const kept = done.get(door);
    if (kept !== undefined && now - kept.at < reuseMs) return Promise.resolve(kept.out);
    const running = inFlight.get(door);
    if (running !== undefined) return running;
    const p = read().then(
      (out) => {
        inFlight.delete(door);
        done.set(door, { at: clock.now().getTime(), out });
        return out;
      },
      (e: unknown) => {
        inFlight.delete(door);
        throw e;
      },
    );
    inFlight.set(door, p);
    return p;
  };
}

export function createDigests(ctx: DigestContext, o: DigestOptions = {}): Digests {
  // AU-12 (#22): forge reads remembered across builds (`digest-reads.ts`).
  const forgeCache = createForgeCache(o.forge);
  const requests: MergedRequests = new Map();
  const needs = needsYouShare(ctx.clock, o.needsYouReuseMs ?? NEEDS_YOU_REUSE_MS);
  return {
    async build(week, reader) {
      // AU-12 (#22): this build's reads, batched and remembered; the three parts read at once.
      const c = readsFor(ctx, forgeCache);
      // Decision 80: local mode heads the digest (absent in cloud mode).
      const local = localModeViewOf(c.config);
      if (o.launch === false) {
        return { ...(await buildFor(c, week, reader, requests, needs)), ...(local ? { localMode: local } : {}) };
      }
      const { start, end } = weekBounds(week);
      const [base, launch, defence] = await Promise.all([
        buildFor(c, week, reader, requests, needs),
        launchDigest(c, week, start, end),
        // v0.8 agentic defence (VS-6): the watch's and the alerts' lines, each absent while off.
        defenceDigest(c, start, end),
      ]);
      return DigestViewSchema.parse({ ...base, ...(local ? { localMode: local } : {}), ...launch, ...defence });
    },
  };
}

/**
 * AU-12 (#22): the context one build reads through: the store batched and remembered for this
 * build, the forge and the tracker through the cache. A copy of the context's own properties
 * (getters copied as getters, so they stay lazy), never a proxy: a context may hold `store` as a
 * fixed property.
 */
function readsFor(ctx: DigestContext, forgeCache: ForgeCache): DigestContext {
  const descriptors = Object.getOwnPropertyDescriptors(ctx) as PropertyDescriptorMap;
  const fixed = (value: unknown): PropertyDescriptor => ({
    value,
    writable: false,
    enumerable: true,
    configurable: true,
  });
  descriptors.store = fixed(batchingStore(ctx.store));
  const now = ctx.clock.now();
  descriptors.forge = fixed(forgeCache.forBuild(ctx.forge, now));
  descriptors.tracker = {
    get: () => forgeCache.trackerForBuild(ctx.tracker, now),
    enumerable: true,
    configurable: true,
  };
  return Object.create(Object.getPrototypeOf(ctx), descriptors) as DigestContext;
}

async function rowsBetween(
  ctx: DigestContext,
  from: Date,
  to: Date,
  events: readonly RunLogEntry['event'][],
): Promise<RunLogEntry[]> {
  const rows = await ctx.store.digestRows({ from, to, events, limit: DIGEST_ROW_LIMIT });
  if (rows.length >= DIGEST_ROW_LIMIT) throw new Error('digest: too many run-log rows in the window');
  return rows;
}

async function buildFor(
  ctx: DigestContext,
  week: IsoWeek,
  reader: Caller,
  requests: MergedRequests,
  share: NeedsYouShare,
): Promise<DigestView> {
  const { start, end } = weekBounds(week);
  const now = ctx.clock.now();
  const from4 = new Date(end.getTime() - 4 * WEEK_MS);
  // AU-12 (#22): every read below that does not need another's answer is made at once.
  const [rows, early] = await Promise.all([
    rowsBetween(ctx, from4, new Date(end.getTime() + MERGE_RATE_DAYS * DAY_MS), DIGEST_EVENTS),
    isEarly(ctx, start),
  ]);
  const window = heartbeatWindow(week, rows, early);
  const hbFrom = window.from;
  const merged = mergedItems(rows, hbFrom, end);
  const published = new Set<string>();
  for (const r of rows) {
    if (r.event === 'publish.done' && r.runId !== null && r.at >= hbFrom && r.at < end) published.add(r.runId);
  }

  // Number 3: only when it is shown and has a denominator; the auto-merge block: only when a
  // `would` change merged (no forge read otherwise). Reverts are read up to the horizon "later"
  // is counted to (`MERGE_RATE_DAYS` after the window, as number 5); number 3 keeps its window.
  const config = ctx.factory.current();
  const horizon = new Date(end.getTime() + MERGE_RATE_DAYS * DAY_MS);
  const amRuns = autoMergeRuns(rows, hbFrom, end);
  const number3 = !window.countsOnly && merged.size > 0;
  const revertsRead: Promise<RevertCommit[] | null> =
    number3 || amRuns.some((r) => r.would && r.mergeSha !== null)
      ? revertsOrNull(ctx, config === null ? null : Object.values(config.apps).map((a) => a.repo), hbFrom, horizon)
      : Promise.resolve(null);

  // `results`: not read when the window shows counts only.
  const requestsRead = Promise.all(
    window.countsOnly ? [] : [...merged].map(([id, at]) => mergedRequest(ctx, requests, id, at)),
  );

  // Dashboard PRD 8.1: the strict week's runs and items, whatever the window (raw counts, so under
  // `countsOnly` too), and the undos only when something merged in the week.
  const lookups = dashboardLookups(rows, start, end);

  const [
    leadStart,
    mergedRequests,
    reviewers,
    firstPublished,
    factoryMerges,
    reverts,
    autoMergeChanged,
    backlog,
    needs,
    limits,
    refusals,
    health,
    raisedItems,
    dashRuns,
    dashItems,
    undos,
  ] = await Promise.all([
    // Number 2's start per merged item, and number 5's opening per run published in the window.
    leadStarts(ctx, [...merged.keys()]),
    requestsRead,
    requestsRead.then((all) => reviewersOf(ctx, config, all)),
    firstPublishes(ctx, [...published]),
    number3 ? factoryMergeShas(ctx, end) : Promise.resolve(new Set<string>()),
    revertsRead,
    revertsRead.then((rv) => laterChanged(ctx, amRuns, rv, horizon)),
    ctx.store.exportBacklog(),
    needsYou(ctx, reader, now, share),
    limitFailures(ctx, limitFailedRuns(rows, start, end)),
    ctx.store.digestRefusals({ from: start, to: end }),
    readHealth(ctx, config, rows, hbFrom, end),
    // A store that cannot list agent items fails the digest: `unverified` is never guessed as 0.
    ctx.store.raisedItems(),
    // Dashboard PRD 8.1: in this turn, so they join the batched reads above; each fails on its own.
    orNull(ctx, 'runs', () => byIds(lookups.runIds, (id) => ctx.store.getRun(id))),
    orNull(ctx, 'items', () => byIds(lookups.itemIds, (id) => ctx.store.getWorkItem(id))),
    orNull(ctx, 'undos', async () =>
      lookups.mergedInWeek ? takenBackBy(await ctx.store.mergedUndos()) : new Map<string, string>(),
    ),
  ]);
  return buildDigest({
    week,
    window,
    rows,
    leadStart,
    efforts: mergedRequests.flatMap((m) => m.effort ?? []),
    reviewers,
    ownNumbers: config !== null && teamSize(config) === 'solo' && isOwner(reader),
    firstPublished,
    factoryMerges,
    reverts,
    // `seat` is the only route (decision 47); with no applied config the label stays on (safer).
    seat: (config?.models.plan ?? 'seat') === 'seat',
    needsYou: needs,
    limitFailures: limits,
    refusals,
    export: {
      on: ctx.config.telemetry?.enabled === true,
      backlog: backlog.rows,
      oldestAgeSeconds:
        backlog.rows === 0 || backlog.oldestAt === null
          ? null
          : Math.max(0, Math.floor((now.getTime() - backlog.oldestAt.getTime()) / 1000)),
    },
    health,
    raisedItems,
    autoMerge: autoMergeBlock(amRuns, autoMergeChanged),
    runs: dashRuns,
    items: dashItems,
    undos,
    omitted: (part) => ctx.log.warn('observe.digest.part_unavailable', { part }),
  });
}

/**
 * Dashboard PRD 8.1: the IDs the dashboard parts look up, from the strict week's rows: the runs of
 * step ends and failed runs, the items of ending moves, merges and run-less steps.
 */
function dashboardLookups(
  rows: readonly RunLogEntry[],
  start: Date,
  end: Date,
): { runIds: string[]; itemIds: string[]; mergedInWeek: boolean } {
  const runIds = new Set<string>();
  const itemIds = new Set<string>();
  let mergedInWeek = false;
  for (const r of rows) {
    if (r.at < start || r.at >= end) continue;
    if (r.event === 'step.ended') {
      if (r.runId !== null) runIds.add(r.runId);
      else if (r.workItemId !== null) itemIds.add(r.workItemId);
    } else if (r.event === 'run.transition' && r.data.to === 'failed' && r.runId !== null) {
      runIds.add(r.runId);
    } else if (r.event === 'item.transition' && r.workItemId !== null) {
      if (r.data.to === 'merged' || r.data.to === 'cancelled' || r.data.to === 'failed') itemIds.add(r.workItemId);
      if (r.data.to === 'merged') mergedInWeek = true;
    }
  }
  return { runIds: [...runIds], itemIds: [...itemIds], mergedInWeek };
}

/** Each ID's record (batched by the build's store), the ones not found left out. */
async function byIds<V>(ids: readonly string[], read: (id: string) => Promise<V | null>): Promise<Map<string, V>> {
  const found = await Promise.all(ids.map(read));
  const out = new Map<string, V>();
  ids.forEach((id, k) => {
    const v = found[k];
    if (v !== null && v !== undefined) out.set(id, v);
  });
  return out;
}

/** A dashboard read that fails is logged and read as null: only the parts that need it are left out. */
async function orNull<T>(ctx: DigestContext, read: string, fn: () => Promise<T>): Promise<T | null> {
  try {
    return await fn();
  } catch {
    ctx.log.warn('observe.digest.part_unavailable', { read });
    return null;
  }
}

/** Number 2's start per item: its first `brief.accepted`, else its first `run.created`. */
async function leadStarts(ctx: DigestContext, itemIds: readonly string[]): Promise<Map<string, Date>> {
  const logs = await Promise.all(itemIds.map((id) => ctx.store.listLog({ workItemId: id, limit: HISTORY_PAGE })));
  const out = new Map<string, Date>();
  itemIds.forEach((itemId, i) => {
    const log = logs[i] ?? [];
    const s =
      log.find((r) => r.event === 'brief.accepted')?.at ?? log.find((r) => r.event === 'run.created')?.at ?? null;
    if (s !== null) out.set(itemId, s);
  });
  return out;
}

/** What `results` needs of one merged request: a few facts, never its log. */
interface MergedRequest {
  itemId: string;
  mergedAt: Date;
  /** Null: the log does not hold the request. */
  effort: RequestEffort | null;
  /** The pull request that merged. */
  prNumber: number | null;
}

/** Remembered across builds: a request's log up to its merge no longer changes, so it is read once. */
type MergedRequests = Map<string, Promise<MergedRequest>>;

function mergedRequest(ctx: DigestContext, known: MergedRequests, id: string, mergedAt: Date): Promise<MergedRequest> {
  const key = `${id}:${mergedAt.getTime()}`;
  const hit = known.get(key);
  if (hit) return hit;
  const read = readMergedRequest(ctx, id, mergedAt);
  known.set(key, read);
  read.catch(() => known.delete(key)); // a failed read is never remembered
  return read;
}

/**
 * The item's whole log. The first page is the one `leadStarts` reads (batched and remembered for the
 * build); a longer log pages on. A queued run adds a `run.claimed` row on every round of the worker:
 * those make the long logs, say nothing here and are dropped as they come.
 */
async function readMergedRequest(ctx: DigestContext, itemId: string, mergedAt: Date): Promise<MergedRequest> {
  const log: RunLogEntry[] = [];
  let afterId: number | undefined;
  for (;;) {
    const page = await ctx.store.listLog({
      workItemId: itemId,
      limit: HISTORY_PAGE,
      ...(afterId === undefined ? {} : { afterId }),
    });
    log.push(...page.filter((r) => r.event !== 'run.claimed'));
    afterId = page.at(-1)?.id;
    if (page.length < HISTORY_PAGE) break;
  }
  const published = log.findLast((r) => r.event === 'publish.done' && r.at <= mergedAt);
  const prNumber = published?.event === 'publish.done' ? published.data.prNumber : null;
  return { itemId, mergedAt, effort: requestEffort(log, mergedAt), prNumber };
}

/** Without `levels` only the owner holds `ship`; a call with no person is the single owner's. */
const isOwner = (reader: Caller): boolean => reader.person === undefined || reader.person.level === 'ship';

/**
 * `results`' three-reviewer rule (inv-74), as number 4 counts it: the distinct people who reviewed a
 * merged request's pull request first. Only the count leaves this function. 0 at Solo (not read: only the owner sees them there), with
 * no applied config, and when the forge cannot say. The heartbeat block reads the same review events, so
 * they are read once; only when that block cannot be built are they this function's own reads.
 */
async function reviewersOf(
  ctx: DigestContext,
  config: EffectiveConfig | null,
  requests: readonly MergedRequest[],
): Promise<number> {
  if (config === null || teamSize(config) === 'solo') return 0;
  try {
    const firsts = await Promise.all(
      requests.map(async ({ itemId, mergedAt, prNumber }) => {
        const app = (await ctx.store.getWorkItem(itemId))?.app;
        const repo = app === undefined ? undefined : config.apps[app]?.repo;
        if (repo === undefined || prNumber === null) return undefined;
        const events = await ctx.forge.reviewEvents(repo, prNumber);
        const reviews = events.filter((e) => e.kind === 'review' && e.at <= mergedAt);
        return reviews.sort((a, b) => a.at.getTime() - b.at.getTime())[0]?.userId;
      }),
    );
    return new Set(firsts.filter((u) => u !== undefined)).size;
  } catch {
    ctx.log.warn('observe.digest.reviewers-unavailable', { merged: requests.length });
    return 0;
  }
}

/** Number 5's opening per run: its first `publish.done`. */
async function firstPublishes(ctx: DigestContext, runIds: readonly string[]): Promise<Map<string, Date>> {
  const logs = await Promise.all(runIds.map((runId) => ctx.store.listLog({ runId, limit: HISTORY_PAGE })));
  const out = new Map<string, Date>();
  runIds.forEach((runId, i) => {
    const first = (logs[i] ?? []).find((r) => r.event === 'publish.done');
    if (first) out.set(runId, first.at);
  });
  return out;
}

/** Every factory merge SHA up to `end`, lower case. */
async function factoryMergeShas(ctx: DigestContext, end: Date): Promise<Set<string>> {
  return new Set(
    (await rowsBetween(ctx, new Date(0), end, ['merge.decision'])).flatMap((r) =>
      r.event === 'merge.decision' && r.data.merged && r.data.mergeSha !== null ? [r.data.mergeSha.toLowerCase()] : [],
    ),
  );
}

/**
 * The `would` runs that later changed: after their first `would` report and before `horizon`, the
 * run log holds a "changes requested" review or a fix step, or their merge was reverted. Read per
 * run (`listLog` after the report row), never as digest rows: anyone may review a pull request,
 * and the row limit is for the owner's work only (review M1). Without the mirror a revert is not
 * seen, so the count is then a lower bound.
 */
async function laterChanged(
  ctx: DigestContext,
  runs: readonly AutoMergeRun[],
  reverts: readonly RevertCommit[] | null,
  horizon: Date,
): Promise<Set<string>> {
  // AU-12: the runs are read at once. Each run's first page is read from its start (one batched
  // query for all of them) and cut after the report; a run with more rows pages on as before.
  const changed = await Promise.all(
    runs.map(async (run): Promise<boolean> => {
      if (!run.would || run.firstWould === null) return false;
      if (revertedAfter(run, reverts, horizon)) return true;
      const after = run.firstWould.id;
      const head = await ctx.store.listLog({ runId: run.runId, limit: HISTORY_PAGE });
      let page = head.filter((r) => r.id > after);
      let full = head.length >= HISTORY_PAGE;
      for (;;) {
        const inRange = page.filter((r) => r.at < horizon);
        if (inRange.some(isLaterChange)) return true;
        const last = (page.length > 0 ? page : head).at(-1);
        if (!full || last === undefined || inRange.length < page.length) return false;
        page = await ctx.store.listLog({ runId: run.runId, afterId: Math.max(last.id, after), limit: HISTORY_PAGE });
        full = page.length >= HISTORY_PAGE;
      }
    }),
  );
  return new Set(runs.filter((_, i) => changed[i]).map((r) => r.runId));
}

/**
 * The first four weeks after install read "early weeks": the reported week is early when the run
 * log holds no row from before the Monday three weeks earlier (the install week is week one).
 */
async function isEarly(ctx: DigestContext, start: Date): Promise<boolean> {
  const before = await ctx.store.digestRows({
    from: new Date(0),
    to: new Date(start.getTime() - 3 * WEEK_MS),
    limit: 1,
  });
  return before.length === 0;
}

async function revertsOrNull(
  ctx: DigestContext,
  repos: readonly Repo[] | null,
  from: Date,
  to: Date,
): Promise<RevertCommit[] | null> {
  if (repos === null) return null; // no applied config: the repos are unknown, so number 3 is too
  try {
    return await readReverts(ctx.forge, repos, from, to);
  } catch {
    ctx.log.warn('observe.digest.mirror-unavailable', { repos: repos.length });
    return null;
  }
}

/**
 * "Needs you" as the reader's door sees it (`needsYou`), cut to key, app, kind and age: never a
 * title. Rows keep the action's order; the total adds the briefs and raised items beyond the
 * action's own rows. Age: days
 * since the item's last state move (a `context-pr` row: since its wait began); a session row with no item key has no age source and reads 0.
 * The sweep is shared with the other builds of the door (`share`); the ages are this build's own.
 */
async function needsYou(
  ctx: DigestContext,
  reader: Caller,
  now: Date,
  share: NeedsYouShare,
): Promise<{ rows: DigestView['needsYou']; total: number }> {
  const out = await share(reader.door, () => ctx.invoker.call('needsYou', {}, { door: reader.door }));
  const briefRows = out.rows.filter((r) => r.kind === 'brief').length;
  const raisedRows = out.rows.filter((r) => r.kind === 'raised').length;
  // v0.5: checked raised items beyond the action's own rows count too (never unverified, pending or private).
  const total =
    out.rows.length + Math.max(0, out.briefsTotal - briefRows) + Math.max(0, (out.raisedTotal ?? 0) - raisedRows);
  const rows: DigestView['needsYou'] = await Promise.all(
    out.rows
      .slice(0, DIGEST_NEEDS_YOU_MAX)
      .map(async (r) => ({ key: keyOf(r), app: r.app, kind: r.kind, ageDays: await rowAgeDays(ctx, r, now) })),
  );
  return { rows, total };
}

function keyOf(r: NeedsYouRow): string | null {
  return r.key !== null && WorkItemKeySchema.safeParse(r.key).success ? r.key : null;
}

/**
 * A row's age. Context pull request split (3.7): a `context-pr` row is as old as its wait (`since`:
 * the open, or the loss), never its item's last move, which was the code merge.
 */
async function rowAgeDays(ctx: DigestContext, r: NeedsYouRow, now: Date): Promise<number> {
  if (r.kind === 'context-pr') return Math.max(0, Math.floor((now.getTime() - Date.parse(r.since)) / DAY_MS));
  return ageDays(ctx, keyOf(r), now);
}

async function ageDays(ctx: DigestContext, key: string | null, now: Date): Promise<number> {
  if (key === null) return 0;
  const item = await ctx.store.getWorkItemByKey(key);
  if (item === null) return 0;
  return Math.max(0, Math.floor((now.getTime() - item.updatedAt.getTime()) / DAY_MS));
}

/** Each limit-failed run as key, app and branch (null when the stored branch is not a valid name). */
async function limitFailures(ctx: DigestContext, runIds: readonly string[]): Promise<DigestView['limitFailures']> {
  // AU-12: read at once (batched), kept in the runs' order.
  const found = await Promise.all(
    runIds.slice(0, LIMIT_FAILURES_MAX).map(async (runId) => {
      const run = await ctx.store.getRun(runId);
      const item = run === null ? null : await ctx.store.getWorkItem(run.workItemId);
      return run === null || item === null ? null : { run, item };
    }),
  );
  const out: DigestView['limitFailures'] = [];
  for (const f of found) {
    if (f === null) continue;
    const branch = BranchNameSchema.safeParse(f.run.branch);
    out.push({ key: f.item.key, app: f.run.app, branch: branch.success ? branch.data : null });
  }
  return out;
}

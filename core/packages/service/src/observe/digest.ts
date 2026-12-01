// `Digests` (plan-v0.4 §3.2, V4-7): gathers the digest's inputs and hands them to the pure
// `buildDigest`. Sources: `store.digestRows` (the run log), the item and run tables (keys,
// branches, ages), `Forge.mirror` (reverts), `store.exportBacklog`, and the `needsYou` action
// through the invoker as the reader's door. Never traces (decision 26); nothing is stored.
// v0.5 (V5-9): number 8 from `Forge.checks` (`digest-health.ts`), raised per agent and `unverified`
// from `store.raisedItems`, and the auto-merge block from the `automerge.report` rows.
// Cadence (decision 51, Solo): weekly; the Slack door posts the week that just ended once.
// v0.8 (V8-6): the heartbeat blocks, the no-owner line, the value note line, the host sessions and
// v0.7's month line (`digest-launch.ts`), each read on its own and left out when it cannot be read.
import {
  BranchNameSchema,
  DIGEST_NEEDS_YOU_MAX,
  type DigestView,
  DigestViewSchema,
  type IsoWeek,
  type NeedsYouRow,
  type Repo,
  type RunLogEntry,
  WorkItemKeySchema,
} from '@asf/api';
import type { Caller, Digests, ServiceContext } from '../context.js';
import { localModeViewOf } from '../local-mode.js';
import { type AutoMergeRun, autoMergeBlock, autoMergeRuns, isLaterChange, revertedAfter } from './digest-automerge.js';
import {
  buildDigest,
  DIGEST_EVENTS,
  heartbeatWindow,
  LIMIT_FAILURES_MAX,
  limitFailedRuns,
  MERGE_RATE_DAYS,
  mergedItems,
  weekBounds,
} from './digest-build.js';
import { defenceDigest } from './digest-defence.js';
import { readHealth } from './digest-health.js';
import { launchDigest } from './digest-launch.js';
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
}

export function createDigests(ctx: DigestContext, o: DigestOptions = {}): Digests {
  return {
    async build(week, reader) {
      // Decision 80: local mode heads the digest (absent in cloud mode).
      const local = localModeViewOf(ctx.config);
      const view = { ...(await buildFor(ctx, week, reader)), ...(local ? { localMode: local } : {}) };
      if (o.launch === false) return view;
      const { start, end } = weekBounds(week);
      // v0.8 agentic defence (VS-6): the watch's and the alerts' lines, each absent while off.
      return DigestViewSchema.parse({
        ...view,
        ...(await launchDigest(ctx, week, start, end)),
        ...(await defenceDigest(ctx, start, end)),
      });
    },
  };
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

async function buildFor(ctx: DigestContext, week: IsoWeek, reader: Caller): Promise<DigestView> {
  const { start, end } = weekBounds(week);
  const now = ctx.clock.now();
  const from4 = new Date(end.getTime() - 4 * WEEK_MS);
  const rows = await rowsBetween(ctx, from4, new Date(end.getTime() + MERGE_RATE_DAYS * DAY_MS), DIGEST_EVENTS);
  const window = heartbeatWindow(week, rows, await isEarly(ctx, start));
  const hbFrom = window.from;
  const merged = mergedItems(rows, hbFrom, end);

  // Number 2's start per merged item, and number 5's opening per run published in the window.
  const leadStart = new Map<string, Date>();
  for (const itemId of merged.keys()) {
    const log = await ctx.store.listLog({ workItemId: itemId, limit: HISTORY_PAGE });
    const s =
      log.find((r) => r.event === 'brief.accepted')?.at ?? log.find((r) => r.event === 'run.created')?.at ?? null;
    if (s !== null) leadStart.set(itemId, s);
  }
  const firstPublished = new Map<string, Date>();
  const published = new Set<string>();
  for (const r of rows) {
    if (r.event === 'publish.done' && r.runId !== null && r.at >= hbFrom && r.at < end) published.add(r.runId);
  }
  for (const runId of published) {
    const first = (await ctx.store.listLog({ runId, limit: HISTORY_PAGE })).find((r) => r.event === 'publish.done');
    if (first) firstPublished.set(runId, first.at);
  }

  // Number 3: only when it is shown and has a denominator; the auto-merge block: only when a
  // `would` change merged (no forge read otherwise). Reverts are read up to the horizon "later"
  // is counted to (`MERGE_RATE_DAYS` after the window, as number 5); number 3 keeps its window.
  const config = ctx.factory.current();
  const horizon = new Date(end.getTime() + MERGE_RATE_DAYS * DAY_MS);
  const amRuns = autoMergeRuns(rows, hbFrom, end);
  const number3 = !window.countsOnly && merged.size > 0;
  let factoryMerges = new Set<string>();
  let reverts: RevertCommit[] | null = null;
  if (number3) {
    factoryMerges = new Set(
      (await rowsBetween(ctx, new Date(0), end, ['merge.decision'])).flatMap((r) =>
        r.event === 'merge.decision' && r.data.merged && r.data.mergeSha !== null
          ? [r.data.mergeSha.toLowerCase()]
          : [],
      ),
    );
  }
  if (number3 || amRuns.some((r) => r.would && r.mergeSha !== null)) {
    reverts = await revertsOrNull(
      ctx,
      config === null ? null : Object.values(config.apps).map((a) => a.repo),
      hbFrom,
      horizon,
    );
  }

  const backlog = await ctx.store.exportBacklog();
  return buildDigest({
    week,
    window,
    rows,
    leadStart,
    firstPublished,
    factoryMerges,
    reverts,
    // `seat` is the only route (decision 47); with no applied config the label stays on (safer).
    seat: (config?.models.plan ?? 'seat') === 'seat',
    needsYou: await needsYou(ctx, reader, now),
    limitFailures: await limitFailures(ctx, limitFailedRuns(rows, start, end)),
    refusals: await ctx.store.digestRefusals({ from: start, to: end }),
    export: {
      on: ctx.config.telemetry?.enabled === true,
      backlog: backlog.rows,
      oldestAgeSeconds:
        backlog.rows === 0 || backlog.oldestAt === null
          ? null
          : Math.max(0, Math.floor((now.getTime() - backlog.oldestAt.getTime()) / 1000)),
    },
    health: await readHealth(ctx, config, rows, hbFrom, end),
    // A store that cannot list agent items fails the digest: `unverified` is never guessed as 0.
    raisedItems: await ctx.store.raisedItems(),
    autoMerge: autoMergeBlock(amRuns, await laterChanged(ctx, amRuns, reverts, horizon)),
  });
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
  const out = new Set<string>();
  for (const run of runs) {
    if (!run.would || run.firstWould === null) continue;
    if (revertedAfter(run, reverts, horizon)) {
      out.add(run.runId);
      continue;
    }
    let afterId = run.firstWould.id;
    for (;;) {
      const page = await ctx.store.listLog({ runId: run.runId, afterId, limit: HISTORY_PAGE });
      const inRange = page.filter((r) => r.at < horizon);
      if (inRange.some(isLaterChange)) {
        out.add(run.runId);
        break;
      }
      const last = page.at(-1);
      if (page.length < HISTORY_PAGE || last === undefined || inRange.length < page.length) break;
      afterId = last.id;
    }
  }
  return out;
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
 * since the item's last state move; a session row with no item key has no age source and reads 0.
 */
async function needsYou(
  ctx: DigestContext,
  reader: Caller,
  now: Date,
): Promise<{ rows: DigestView['needsYou']; total: number }> {
  const out = await ctx.invoker.call('needsYou', {}, { door: reader.door });
  const briefRows = out.rows.filter((r) => r.kind === 'brief').length;
  const raisedRows = out.rows.filter((r) => r.kind === 'raised').length;
  // v0.5: checked raised items beyond the action's own rows count too (never unverified, pending or private).
  const total =
    out.rows.length + Math.max(0, out.briefsTotal - briefRows) + Math.max(0, (out.raisedTotal ?? 0) - raisedRows);
  const rows: DigestView['needsYou'] = [];
  for (const r of out.rows.slice(0, DIGEST_NEEDS_YOU_MAX)) {
    rows.push({ key: keyOf(r), app: r.app, kind: r.kind, ageDays: await ageDays(ctx, keyOf(r), now) });
  }
  return { rows, total };
}

function keyOf(r: NeedsYouRow): string | null {
  return r.key !== null && WorkItemKeySchema.safeParse(r.key).success ? r.key : null;
}

async function ageDays(ctx: DigestContext, key: string | null, now: Date): Promise<number> {
  if (key === null) return 0;
  const item = await ctx.store.getWorkItemByKey(key);
  if (item === null) return 0;
  return Math.max(0, Math.floor((now.getTime() - item.updatedAt.getTime()) / DAY_MS));
}

/** Each limit-failed run as key, app and branch (null when the stored branch is not a valid name). */
async function limitFailures(ctx: DigestContext, runIds: readonly string[]): Promise<DigestView['limitFailures']> {
  const out: DigestView['limitFailures'] = [];
  for (const runId of runIds.slice(0, LIMIT_FAILURES_MAX)) {
    const run = await ctx.store.getRun(runId);
    if (run === null) continue;
    const item = await ctx.store.getWorkItem(run.workItemId);
    if (item === null) continue;
    const branch = BranchNameSchema.safeParse(run.branch);
    out.push({ key: item.key, app: run.app, branch: branch.success ? branch.data : null });
  }
  return out;
}

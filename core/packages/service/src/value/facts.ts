// The heartbeat's facts (plan-v0.8 3.4): what `@asf/heartbeat`'s pure rules read, gathered from the
// run log, the forge and the tracker door. Shared by the digest's block (week mode) and the value
// pull requests (series mode). Fixed fields only: no title, no text, and no person: a reviewer is
// a local token (a salted hash of the forge ID, made fresh per gathering) used only to count the
// three-reviewer rule, never stored or output.
//
// Sources (ours where the plan is silent; each noted):
//   runs      `run.created` rows; dollars per run by its meter, never two sources for one run
//             (cost invariant 1; v0.7's budget line reads the same): usage → `runs.spend_usd`,
//             count → `runs.reported_usd` (harness-reported, capped), seat → `step.ended`'s
//             reported cost (harness-reported, "at list price, not a bill").
//   items     the tracker's facts for tracker items merged in the last `ITEM_LOOKBACK_WEEKS` (an
//             item completed later than that after its merge is missed: a floor).
//   accepts   each such item's first `brief.accepted` (number 2).
//   changes   first-parent commits on the app's default branch (`branch.ts`), factory or not; the
//             key from the factory's own `merge.decision` rows.
//   pulls     the factory's pull requests (the seam lists no other: number 4 reads only these),
//             opened at their first `publish.done`, with `Forge.reviewEvents`.
//   health    the final head's `code-health` check of each run that ended (v0.5's number 8 source).
// Anything unreadable fails closed for the numbers it feeds: the mirror throws (the caller shows no
// block); the tracker leaves 1 and 2 "no release data"; review events leave 4 and 7 hidden.
import { createHash, randomBytes } from 'node:crypto';
import { CURATOR_AGENT, type EffectiveConfig, type Repo, type Run, type RunLogEntry, type WorkItem } from '@asf/api';
import type {
  AppFacts,
  BriefAcceptFact,
  ChangeFact,
  HealthCheckFact,
  HeartbeatInput,
  HeartbeatItem,
  PullFact,
  ReviewEventFact,
  RunFact,
  TeamSize,
} from '@asf/heartbeat';
import type { ServiceContext } from '../context.js';
import { codeHealthOf } from '../observe/digest-health.js';
import { readBranchChanges } from './branch.js';

const DAY_MS = 86_400_000;
/** Tracker items merged this long before the range are still read for completion *(ours)*. */
export const ITEM_LOOKBACK_WEEKS = 12;
/** Number 5's 30 days, and the time a pull request opened before the range may still merge in it. */
const PULL_LOOKBACK_DAYS = 30;
/** One `digestRows` read; a full page means rows were cut, and the facts refuse to guess. */
export const FACT_ROW_LIMIT = 50_000;
const FACTS_BATCH = 50;
const HISTORY_PAGE = 1000;

export type FactsContext = Pick<ServiceContext, 'store' | 'forge' | 'tracker' | 'config' | 'log'>;

export interface FactsRequest {
  config: EffectiveConfig;
  /** The apps to gather, each with its repo. */
  apps: readonly { app: string; repo: Repo }[];
  /** The earliest instant a rule window starts. */
  from: Date;
  /** Reads are "as of" this instant (reverts, pending pull requests). */
  asOf: Date;
  /** `baseline`: pre-install history (no run rows are read; only 3, 4 and 7 have inputs). */
  phase: 'install' | 'baseline';
}

export interface Gathered {
  input: HeartbeatInput;
  /** Distinct reviewers with a first human review in `[from, to)`: value's three-reviewer rule. */
  reviewersBetween(from: Date, to: Date): number;
}

/** Delivery's size *(ours)*: one owner and no `levels` is Solo; a team with levels is a startup. */
export function teamSize(config: EffectiveConfig): TeamSize {
  const l = config.policy.levels;
  return l && l.ship.length + l.build.length + l.propose.length > 0 ? 'startup' : 'solo';
}

async function rowsBetween(
  ctx: FactsContext,
  from: Date,
  to: Date,
  events: readonly RunLogEntry['event'][],
): Promise<RunLogEntry[]> {
  const rows = await ctx.store.digestRows({ from, to, events, limit: FACT_ROW_LIMIT });
  if (rows.length >= FACT_ROW_LIMIT) throw new Error('heartbeat facts: too many run-log rows in the range');
  return rows;
}

/** The first run row of each app (week 0), onboarding runs left out; null for an app with none. */
export async function firstRunAt(
  ctx: Pick<ServiceContext, 'store'>,
  apps: readonly string[],
  asOf: Date,
): Promise<Map<string, Date | null>> {
  const out = new Map<string, Date | null>(apps.map((a) => [a, null]));
  const rows = await ctx.store.digestRows({
    from: new Date(0),
    to: asOf,
    events: ['run.created'],
    limit: FACT_ROW_LIMIT,
  });
  const items = new Map<string, WorkItem | null>();
  for (const r of rows) {
    if ([...out.values()].every((v) => v !== null)) break;
    if (r.runId === null) continue;
    const run = await ctx.store.getRun(r.runId);
    if (!run || !out.has(run.app) || out.get(run.app) !== null) continue;
    if (!items.has(run.workItemId)) items.set(run.workItemId, await ctx.store.getWorkItem(run.workItemId));
    if (items.get(run.workItemId)?.route === 'onboard') continue;
    out.set(run.app, r.at);
  }
  return out;
}

/** A run's dollars, from one source only (see the header). */
export function runUsd(run: Run, reportedSteps: number): number {
  if (run.meterMode === 'usage') return run.spendUsd ?? 0;
  if (run.meterMode === 'count') return run.reportedUsd ?? 0;
  return reportedSteps;
}

/** Gathers one range's facts. Throws when a mirror or the run log cannot be read. */
export async function gatherFacts(ctx: FactsContext, req: FactsRequest): Promise<Gathered> {
  const appNames = req.apps.map((a) => a.app);
  const known = new Set(appNames);
  const firsts = await firstRunAt(ctx, appNames, req.asOf);
  const rows =
    req.phase === 'baseline'
      ? []
      : await rowsBetween(ctx, new Date(req.from.getTime() - PULL_LOOKBACK_DAYS * DAY_MS), req.asOf, [
          'run.created',
          'publish.done',
          'merge.decision',
          'run.transition',
          'step.ended',
        ]);
  // AU-12 (#22): each run and item is read once, and the reads a loop needs are started together
  // before it walks (`preload`), so a store that batches answers them in one query.
  const runs = new Map<string, Run | null>();
  const runReads = new Map<string, Promise<Run | null>>();
  const runOf = (id: string): Promise<Run | null> => {
    let p = runReads.get(id);
    if (p === undefined) {
      p = ctx.store.getRun(id).then((r) => {
        runs.set(id, r);
        return r;
      });
      runReads.set(id, p);
    }
    return p;
  };
  const itemReads = new Map<string, Promise<WorkItem | null>>();
  const itemOf = (id: string): Promise<WorkItem | null> => {
    let p = itemReads.get(id);
    if (p === undefined) {
      p = ctx.store.getWorkItem(id);
      itemReads.set(id, p);
    }
    return p;
  };
  const preload = (runIds: readonly (string | null)[]) =>
    Promise.all(
      runIds.map(async (id) => {
        const run = id === null ? null : await runOf(id);
        if (run && known.has(run.app)) await itemOf(run.workItemId);
      }),
    );

  // Runs and their dollars.
  const stepUsd = new Map<string, number>();
  for (const r of rows) {
    if (r.event === 'step.ended' && r.runId !== null && r.data.reportedCostUsd !== null) {
      stepUsd.set(r.runId, (stepUsd.get(r.runId) ?? 0) + r.data.reportedCostUsd);
    }
  }
  const runFacts: RunFact[] = [];
  await preload(rows.filter((r) => r.event === 'run.created' && r.at >= req.from).map((r) => r.runId));
  for (const r of rows) {
    if (r.event !== 'run.created' || r.runId === null || r.at < req.from) continue;
    const run = await runOf(r.runId);
    if (!run || !known.has(run.app)) continue;
    const item = await itemOf(run.workItemId);
    runFacts.push({
      app: run.app,
      trigger: r.data.trigger,
      key: item?.key ?? null,
      startedAt: r.at,
      usd: runUsd(run, stepUsd.get(run.id) ?? 0),
    });
  }

  // Factory merges: SHA → key, and run → merge time.
  const mergeRows =
    req.phase === 'baseline'
      ? []
      : await rowsBetween(ctx, new Date(req.from.getTime() - ITEM_LOOKBACK_WEEKS * 7 * DAY_MS), req.asOf, [
          'merge.decision',
        ]);
  const keyOfSha = new Map<string, string>();
  const mergedRun = new Map<string, Date>();
  const mergedItems = new Map<string, WorkItem>();
  await preload(mergeRows.filter((r) => r.event === 'merge.decision' && r.data.merged).map((r) => r.runId));
  for (const r of mergeRows) {
    if (r.event !== 'merge.decision' || !r.data.merged || r.runId === null) continue;
    const run = await runOf(r.runId);
    if (!run || !known.has(run.app)) continue;
    const item = await itemOf(run.workItemId);
    if (!item) continue;
    if (!mergedRun.has(run.id)) mergedRun.set(run.id, r.at);
    if (r.data.mergeSha) keyOfSha.set(r.data.mergeSha.toLowerCase(), item.key);
    if (item.trackerId !== undefined && item.trackerId !== null) mergedItems.set(item.key, item);
  }

  // Items through the tracker door, and their first acceptance.
  const items: HeartbeatItem[] = [];
  let trackerReadable = true;
  const keys = [...mergedItems.keys()];
  for (let i = 0; i < keys.length && trackerReadable; i += FACTS_BATCH) {
    try {
      for (const f of await ctx.tracker.facts(keys.slice(i, i + FACTS_BATCH))) {
        const item = mergedItems.get(f.key);
        if (item) items.push({ ...f, app: item.app });
      }
    } catch {
      ctx.log.warn('heartbeat.tracker_unreadable', { items: keys.length });
      trackerReadable = false;
    }
  }
  if (!trackerReadable) items.length = 0;
  const accepts: BriefAcceptFact[] = [];
  const firstAccepts = await Promise.all(
    items.map(async (it) => {
      const item = it.status === 'completed' ? mergedItems.get(it.key) : undefined;
      if (!item) return undefined;
      return (await ctx.store.listLog({ workItemId: item.id, limit: HISTORY_PAGE })).find(
        (r) => r.event === 'brief.accepted',
      );
    }),
  );
  items.forEach((it, i) => {
    const first = firstAccepts[i];
    if (first) accepts.push({ key: it.key, at: first.at });
  });

  // Changes on each app's default branch (both phases: the same rule before and after install).
  const changes: ChangeFact[] = [];
  const branches = await Promise.all(
    req.apps.map(async ({ app, repo }) => ({
      app,
      commits: await readBranchChanges(ctx.forge, repo, req.from, req.asOf),
    })),
  );
  for (const { app, commits } of branches) {
    let unkeyed = 0;
    for (const c of commits) {
      unkeyed += c.prNumber === null ? 1 : 0;
      changes.push({
        app,
        prNumber: c.prNumber ?? -unkeyed,
        mergedAt: c.at,
        key: keyOfSha.get(c.sha) ?? null,
        // Report only while `AUTO_MERGE_MODE` stands: nothing merges without a person.
        autoMerged: false,
        revertedAt: c.revertedAt,
        hotfixedAt: null,
      });
    }
  }

  // The factory's pull requests opened in range, their reviews, and number 8's checks.
  const salt = randomBytes(16);
  const reviewer = (id: number) => createHash('sha256').update(salt).update(String(id)).digest('hex').slice(0, 16);
  const pulls: PullFact[] = [];
  const reviews: ReviewEventFact[] = [];
  let reviewsReadable = true;
  const ended = new Map<string, { at: Date; to: string }>();
  for (const r of rows) {
    if (r.event === 'run.transition' && r.runId !== null && ['done', 'failed', 'cancelled'].includes(r.data.to)) {
      ended.set(r.runId, { at: r.at, to: r.data.to });
    }
  }
  const opened = new Map<string, Date>();
  for (const r of rows) {
    if (r.event !== 'publish.done' || r.runId === null || opened.has(r.runId)) continue;
    opened.set(r.runId, r.at);
  }
  // AU-12 (#22): each pull request's first publish and review events are read at once, then walked
  // in order. Any unreadable review events hide them all, as before (one warning, the first).
  const openedReads = await Promise.all(
    [...opened].map(async ([runId, firstSeen]) => {
      const run = await runOf(runId);
      if (!run || !known.has(run.app) || run.prNumber === null) return null;
      const prNumber = run.prNumber;
      const repo = req.apps.find((a) => a.app === run.app)?.repo;
      if (!repo) return null;
      const [log, events] = await Promise.all([
        ctx.store.listLog({ runId, limit: HISTORY_PAGE }),
        ctx.forge.reviewEvents(repo, prNumber).then(
          (ev) => ({ ok: true as const, ev }),
          () => ({ ok: false as const }),
        ),
      ]);
      return { runId, firstSeen, run, prNumber, log, events };
    }),
  );
  for (const o of openedReads) {
    if (o === null) continue;
    const { runId, firstSeen, run, prNumber } = o;
    // The first publish may be older than the rows read: the earliest the run's own log holds.
    const first = o.log.find((r) => r.event === 'publish.done');
    const openedAt = first?.at ?? firstSeen;
    const mergedAt = mergedRun.get(runId) ?? null;
    const end = ended.get(runId);
    let firstReview: { at: Date; by: string } | null = null;
    if (reviewsReadable) {
      if (o.events.ok) {
        for (const e of o.events.ev) {
          const by = reviewer(e.userId);
          reviews.push({ app: run.app, prNumber, reviewer: by, at: e.at });
          if (e.kind === 'review' && (firstReview === null || e.at < firstReview.at)) firstReview = { at: e.at, by };
        }
      } else {
        ctx.log.warn('heartbeat.review_events_unreadable', { runId });
        reviewsReadable = false;
      }
    }
    pulls.push({
      app: run.app,
      prNumber,
      factory: true,
      openedAt,
      readyAt: openedAt,
      firstHumanReviewAt: firstReview?.at ?? null,
      firstHumanReviewer: firstReview?.by ?? null,
      mergedAt,
      closedAt: mergedAt === null && end && end.to !== 'done' ? end.at : null,
      autoMerged: false,
    });
  }
  if (!reviewsReadable) {
    reviews.length = 0;
    for (const p of pulls) {
      p.firstHumanReviewAt = null;
      p.firstHumanReviewer = null;
    }
  }

  const health: HealthCheckFact[] = [];
  const healthApps = new Set<string>();
  // AU-12 (#22): read at once, walked in order.
  const healthReads = await Promise.all(
    [...ended].map(async ([runId, end]) => {
      if (end.at < req.from) return null;
      const run = await runOf(runId);
      if (!run || !known.has(run.app) || run.prNumber === null || run.headSha === null) return null;
      // Context auto-merge: a curator run records its own pull request; it is not a change's run.
      if (run.agent === CURATOR_AGENT) return null;
      const repo = req.apps.find((a) => a.app === run.app)?.repo;
      if (!repo) return null;
      return ctx.forge.checks(repo, run.headSha).then(
        (checks) => ({ runId, run, end, ok: true as const, status: codeHealthOf(checks) }),
        () => ({ runId, run, end, ok: false as const, status: null }),
      );
    }),
  );
  for (const h of healthReads) {
    if (h === null) continue;
    if (!h.ok) {
      ctx.log.warn('heartbeat.checks_unreadable', { runId: h.runId });
      continue;
    }
    if (h.status === null) continue;
    healthApps.add(h.run.app);
    health.push({ app: h.run.app, at: h.end.at, passed: h.status !== 'failure' });
  }

  const route = req.config.models.plan === 'seat' ? 'seat' : 'key';
  const apps: AppFacts[] = appNames.map((app) => ({
    app,
    firstRunAt: firsts.get(app) ?? null,
    releaseStep: trackerReadable && items.some((i) => i.app === app && i.status === 'completed'),
    healthJob: healthApps.has(app),
    flatRate: route === 'seat',
    // Count mode is harness-reported too: any run of the app metered by count marks it.
    harnessReportedCost: route === 'seat' || [...runs.values()].some((r) => r?.app === app && r.meterMode === 'count'),
  }));

  return {
    input: { apps, items, runs: runFacts, accepts, changes, pulls, reviews, health },
    reviewersBetween(from, to) {
      const set = new Set<string>();
      for (const p of pulls) {
        if (p.firstHumanReviewAt && p.firstHumanReviewer && p.firstHumanReviewAt >= from && p.firstHumanReviewAt < to) {
          set.add(p.firstHumanReviewer);
        }
      }
      return set.size;
    },
  };
}

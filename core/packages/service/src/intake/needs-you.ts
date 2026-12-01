// `needsYou` (plan §10): briefs waiting (at most three rows), run pull requests by tier, failed
// runs with reason and branch, and the owner's own session rows with overlap. Read only.
// v0.2 §3.4: session rows carry the lane's slot and posted brief; `session-review` rows; the
// lane counts per app (`sessionLane`) for the launcher's print.
// Every string is masked and capped here; rows the service cannot build are reported as missing
// (`forgeUnavailable`), never as an empty list.
import {
  ACCEPTABLE_ROUTES,
  type ActionInput,
  type ActionOutput,
  ApiError,
  type NeedsYouRow,
  type Repo,
  type Run,
  type SessionLaneCount,
  TIER_REASONS,
  type TierReason,
} from '@asf/api';
import type { LaneReads, ServiceContext } from '../context.js';
import { laneReads } from '../session/lane.js';
import { branchUrl, displayLine, prUrl, repoOf } from './common.js';
import { briefCandidates, type LaneRows, laneRows, postedBriefs } from './lane-rows.js';
import { readSessionRows } from './session-rows.js';

/** At most this many `brief` rows; `briefsTotal` counts them all. */
export const MAX_BRIEF_ROWS = 3;

type Row<K extends NeedsYouRow['kind']> = Extract<NeedsYouRow, { kind: K }>;
const TIER_ORDER = { 'approve-merge': 0, 'full-review': 1 } as const;

export async function handleNeedsYou(
  ctx: ServiceContext,
  input: ActionInput<'needsYou'>,
): Promise<ActionOutput<'needsYou'>> {
  const config = ctx.factory.current();
  if (input.app !== undefined && config && !Object.hasOwn(config.apps, input.app)) {
    throw new ApiError('not-found', 'unknown app', 'unknown-app');
  }
  const app = input.app;
  const now = ctx.clock.now();
  let unavailable = config === null; // no applied config: the app list (and so session rows) is unknown

  const briefs = await briefRows(ctx, app, now);
  const runPrs = await runPrRows(ctx, app);
  const failed = await failedRunRows(ctx, app);
  unavailable ||= runPrs.missing || failed.missing;

  // Session rows: every configured app is read (the open count and the lane counts are across
  // apps); rows are filtered. An app whose forge reads or lane snapshot fail has no session rows
  // and no lane entry (missing, not empty: invariant 16).
  const session: Pick<LaneRows, 'prs' | 'reviews'> & { branches: Row<'session-branch'>[] } = {
    prs: [],
    reviews: [],
    branches: [],
  };
  const sessionLane: SessionLaneCount[] = [];
  let openSessionPrs = 0;
  // Review M3: each repository's pull requests and branches are read once for the whole answer,
  // and the rows and the lane snapshot are built from that one read.
  const reads = laneReads(ctx.forge);
  const seen = new Set<string>();
  for (const [name, { repo }] of Object.entries(config?.apps ?? {}).sort(([a], [b]) => a.localeCompare(b))) {
    const repoKey = `${repo.owner}/${repo.name}`.toLowerCase();
    if (seen.has(repoKey)) continue; // two apps on one repo: one set of rows, under the first name
    seen.add(repoKey);
    let read: Awaited<ReturnType<typeof readApp>>;
    try {
      read = await readApp(ctx, name, repo, reads);
    } catch {
      ctx.log.warn('intake.needs-you.forge-unavailable', { app: name });
      unavailable = true;
      continue;
    }
    const briefOf = await postedBriefs(ctx, repo, briefCandidates(read.rows, read.snapshot));
    const merged = laneRows({ app: name, repo, rows: read.rows, snapshot: read.snapshot, briefOf });
    openSessionPrs += read.rows.prs.length;
    sessionLane.push(merged.lane);
    if (app === undefined || app === name) {
      session.prs.push(...merged.prs);
      session.reviews.push(...merged.reviews);
      session.branches.push(...read.rows.branches);
    }
  }

  return {
    rows: [...briefs.rows, ...runPrs.rows, ...failed.rows, ...session.reviews, ...session.prs, ...session.branches],
    briefsTotal: briefs.total,
    openSessionPrs,
    sessionLane,
    forgeUnavailable: unavailable,
  };
}

/** One app's forge rows and lane snapshot, from one shared read. Throws when either cannot be read. */
async function readApp(ctx: ServiceContext, name: string, repo: Repo, reads: LaneReads) {
  const [rows, snapshot] = await Promise.all([
    readSessionRows(ctx.forge, name, repo, ctx.config.owner.id, reads),
    ctx.sessionLane.snapshot(name, reads),
  ]);
  return { rows, snapshot };
}

/** Drafts waiting for accept, soonest to expire first. */
async function briefRows(
  ctx: ServiceContext,
  app: string | undefined,
  now: Date,
): Promise<{ rows: Row<'brief'>[]; total: number }> {
  const items = await ctx.store.listWorkItems({ states: ['triaged'], ...(app ? { app } : {}), limit: 1000 });
  const all: Row<'brief'>[] = [];
  for (const item of items) {
    const b = await ctx.store.getLatestBrief(item.id);
    if (b?.status !== 'draft' || b.expiresAt.getTime() <= now.getTime()) continue;
    all.push({
      kind: 'brief',
      id: `brief:${item.key}:${b.version}`,
      key: item.key,
      app: item.app,
      title: displayLine(b.body.title),
      route: b.body.route,
      acceptable: ACCEPTABLE_ROUTES.includes(b.body.route),
      version: b.version,
      acceptanceCount: b.body.acceptance.length,
      questionCount: b.body.questions.length,
      expiresAt: b.expiresAt.toISOString(),
    });
  }
  all.sort((a, b) => a.expiresAt.localeCompare(b.expiresAt) || a.key.localeCompare(b.key));
  return { rows: all.slice(0, MAX_BRIEF_ROWS), total: all.length };
}

/** Live runs with a pull request and a chosen tier, approve-merge first. */
async function runPrRows(
  ctx: ServiceContext,
  app: string | undefined,
): Promise<{ rows: Row<'run-pr'>[]; missing: boolean }> {
  const runs = await ctx.store.listRuns({ states: ['running', 'waiting'], ...(app ? { app } : {}), limit: 1000 });
  const rows: Row<'run-pr'>[] = [];
  let missing = false;
  for (const run of runs) {
    if (run.prNumber === null || run.tier === null) continue;
    const repo = repoOf(ctx.factory.current(), run.app);
    const facts = await runFacts(ctx, run);
    if (!repo || !facts) {
      missing = true;
      continue;
    }
    rows.push({
      kind: 'run-pr',
      id: `run-pr:${run.id}:${run.tier}`,
      key: facts.key,
      app: run.app,
      runId: run.id,
      title: facts.title,
      prNumber: run.prNumber,
      prUrl: prUrl(repo, run.prNumber),
      tier: run.tier,
      tierReasons: await tierReasons(ctx, run.id),
      state: run.state,
      waitKind: run.waitKind,
    });
  }
  rows.sort((a, b) => TIER_ORDER[a.tier] - TIER_ORDER[b.tier] || a.key.localeCompare(b.key));
  return { rows, missing };
}

/**
 * Failed items: whose latest run failed (the reason, and the branch when it was pushed), and
 * whose triage failed (no run: the item's own reason).
 */
async function failedRunRows(
  ctx: ServiceContext,
  app: string | undefined,
): Promise<{ rows: (Row<'failed-run'> | Row<'failed-triage'>)[]; missing: boolean }> {
  const items = await ctx.store.listWorkItems({ states: ['failed'], ...(app ? { app } : {}), limit: 1000 });
  const rows: (Row<'failed-run'> | Row<'failed-triage'>)[] = [];
  let missing = false;
  for (const item of items) {
    const [run] = await ctx.store.listRuns({ workItemId: item.id, limit: 1 });
    if (!run) {
      // A failed triage: nothing ran past it, so the request itself needs the owner again.
      if (item.reason !== null) {
        rows.push({
          kind: 'failed-triage',
          id: `failed-triage:${item.key}`,
          key: item.key,
          app: item.app,
          reason: item.reason,
        });
      } else ctx.log.warn('intake.needs-you.no-reason', { key: item.key }); // the store refuses this
      continue;
    }
    if (run.state !== 'failed' || run.reason === null) continue;
    const repo = repoOf(ctx.factory.current(), run.app);
    const facts = await runFacts(ctx, run);
    if (!repo || !facts) {
      missing = true;
      continue;
    }
    const pushed = run.headSha !== null;
    rows.push({
      kind: 'failed-run',
      id: `failed-run:${run.id}`,
      key: item.key,
      app: run.app,
      runId: run.id,
      title: facts.title,
      reason: run.reason,
      branch: pushed ? run.branch : null,
      branchUrl: pushed ? branchUrl(repo, run.branch) : null,
      prNumber: run.prNumber,
      prUrl: run.prNumber !== null ? prUrl(repo, run.prNumber) : null,
    });
  }
  return { rows, missing };
}

async function runFacts(ctx: ServiceContext, run: Run): Promise<{ key: string; title: string } | null> {
  const [item, brief] = await Promise.all([ctx.store.getWorkItem(run.workItemId), ctx.store.getBrief(run.briefId)]);
  if (!item || !brief) return null;
  return { key: item.key, title: displayLine(brief.body.title) };
}

/** The reasons of the run's latest `tier.chosen` row (the run row keeps only the tier). */
async function tierReasons(ctx: ServiceContext, runId: string): Promise<TierReason[]> {
  let afterId: number | undefined;
  let reasons: TierReason[] = [];
  for (;;) {
    const page = await ctx.store.listLog({ runId, limit: 1000, ...(afterId !== undefined ? { afterId } : {}) });
    for (const e of page) {
      if (e.event === 'tier.chosen') reasons = e.data.reasons.filter((r) => TIER_REASONS.includes(r));
    }
    const last = page.at(-1);
    if (page.length < 1000 || !last) return reasons;
    afterId = last.id;
  }
}

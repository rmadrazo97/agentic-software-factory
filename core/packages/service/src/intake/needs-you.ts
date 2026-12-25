// `needsYou` (plan §10): briefs waiting (every one a row: issue #65), run pull requests by tier, failed
// runs with reason and branch, and the owner's own session rows with overlap. Read only.
// v0.2 §3.4: session rows carry the lane's slot and posted brief; `session-review` rows; the
// lane counts per app (`sessionLane`) for the launcher's print.
// v0.3 §3.1, §3.4: `question` rows for runs parked on `answer` (the key, the count and the expiry;
// never question text), `brief` rows also for a waiting run's changed-criteria version, and the
// control-repo pull request of an onboarding run on its `run-pr` and `failed-run` rows.
// v0.5 §5: `raised` rows (checked, undecided, public agent items; at most three) and the four
// raised counts; an agent item nobody accepted is in no `brief` row, and in a `failed-triage` row
// only when public and checked.
// V1 plan, item 4: a run's pull request is a row only once the factory handed it over (`hand-over.ts`),
// with `handOver` saying whether it is ready or needs a decision, and why; a failed run says why too.
// Inbox reads: `blocked` rows (a run a build or fix step stopped) and `level-wait` rows (a run whose
// person lost the level it needs), each with its expiry; question rows carry the item's title and
// raised rows their brief's title on the console only; rows that expire say when. The title of a
// question, blocked or level-wait row follows `status`'s rule (`mayShowBrief`): a private or
// unaccepted agent item's title only on the CLI and the console.
// A failed run whose pull request was merged all the same stays a row, with `prMerged` (`failed-pr-merged.ts`).
// Context pull request split (docs/context/context-pr-split.md 3.7, WP4): `context-pr` rows, a split
// run's notes that wait for a person, read from the store alone (`context/split-facts.ts`): no forge read.
// Every string is masked and capped here; rows the service cannot build are reported as missing
// (`forgeUnavailable`), never as an empty list.
import {
  type ActionInput,
  type ActionOutput,
  ApiError,
  defaultNoChangeNext,
  isAcceptableRoute,
  isNoChangeKind,
  type NeedsYouRow,
  type NoChangeNext,
  RAISED_EXPIRY_DAYS,
  type Repo,
  type Run,
  type SessionLaneCount,
  TIER_REASONS,
  type TierReason,
  type WorkItem,
} from '@asf/api';
import type { RaisedNeedsYou } from '@asf/raise';
// V1 plan, item 4
import { inBatches, readSplits, splitNeedsYou, splitWait } from '../context/split-facts.js';
import type { Caller, LaneReads, ServiceContext } from '../context.js';
import { ACCOUNTABLE_LEVEL } from '../people/levels.js';
import { failedText, handOverField, handOverOf } from '../review/hand-over.js';
import { openBlocker } from '../run/blocked.js';
import { mayShowBrief } from '../run/status.js';
import { laneReads } from '../session/lane.js';
import { takenBackBy } from '../undo/taken-back.js';
import { branchUrl, displayLine, prUrl, repoOf } from './common.js';
import { rolesOn } from './decision-role.js';
import { type FailedPr, failedPrsMerged } from './failed-pr-merged.js';
import { briefCandidates, type LaneRows, laneRows, postedBriefs } from './lane-rows.js';
import { parseParkedQuestions } from './parked.js';
import {
  GATED_HANDOVER_TITLE,
  isEventItem,
  isUnacceptedAgentItem,
  isUnacceptedGatedItem,
  mayShowRow,
  raisedNeedsYou,
} from './raised.js';
import { readSessionRows } from './session-rows.js';

type Row<K extends NeedsYouRow['kind']> = Extract<NeedsYouRow, { kind: K }>;
const DAY_MS = 24 * 60 * 60 * 1000;
const TIER_ORDER = { 'approve-merge': 0, 'full-review': 1 } as const;

export async function handleNeedsYou(
  ctx: ServiceContext,
  input: ActionInput<'needsYou'>,
  caller?: Pick<Caller, 'door'>,
): Promise<ActionOutput<'needsYou'>> {
  const config = ctx.factory.current();
  if (input.app !== undefined && config && !Object.hasOwn(config.apps, input.app)) {
    throw new ApiError('not-found', 'unknown app', 'unknown-app');
  }
  const app = input.app;
  const now = ctx.clock.now();
  let unavailable = config === null; // no applied config: the app list (and so session rows) is unknown

  // An unaccepted agent item's brief title only on the console, whose Inbox lists it (review F4,
  // inv-41: the CLI reads it on the accept screen); a blocked run's reason on the doors that show
  // open questions (never Slack).
  const door = caller?.door;
  // An agent item's title on a run's row: as `status` shows it (CLI and console only when private).
  const agentBriefs = door === 'cli' || door === 'console';
  const briefs = await briefRows(ctx, app, now);
  const raised = await raisedRows(ctx, app, door === 'console');
  unavailable ||= raised === null;
  const questions = await questionRows(ctx, app, now, agentBriefs);
  const runPrs = await runPrRows(ctx, app);
  const failed = await failedRunRows(ctx, app);
  const parked = await parkedRows(ctx, app, now, door !== undefined && door !== 'slack', agentBriefs, runPrs.rows);
  const contextPrs = await contextPrRows(ctx, app, now, agentBriefs);
  unavailable ||= questions.missing || runPrs.missing || failed.missing || parked.missing || contextPrs.missing;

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
  const apps = Object.entries(config?.apps ?? {})
    .sort(([a], [b]) => a.localeCompare(b))
    .filter(([, { repo }]) => {
      const repoKey = `${repo.owner}/${repo.name}`.toLowerCase();
      if (seen.has(repoKey)) return false; // two apps on one repo: one set of rows, under the first name
      seen.add(repoKey);
      return true;
    });
  // The apps are read at the same time, never from memory: one after another, three took 4 s.
  const answers = await Promise.all(
    apps.map(async ([name, { repo }]) => ({
      name,
      repo,
      read: await readApp(ctx, name, repo, reads).catch(() => null),
    })),
  );
  for (const { name, repo, read } of answers) {
    if (read === null) {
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
    rows: [
      ...briefs.rows,
      ...(raised?.rows ?? []),
      ...questions.rows,
      ...parked.rows,
      ...runPrs.rows,
      ...failed.rows,
      ...contextPrs.rows,
      ...session.reviews,
      ...session.prs,
      ...session.branches,
    ],
    briefsTotal: briefs.total,
    openSessionPrs,
    sessionLane,
    forgeUnavailable: unavailable,
    // Review fix C10 (plan 3.4): the provider check's lines reach the doors, not only the log.
    ...budgetLines(ctx),
    // Unreadable: the counts are absent (unknown), never zero; `forgeUnavailable` says rows are missing.
    ...(raised
      ? {
          raisedTotal: raised.checkedTotal,
          raisedUnverified: raised.unverified,
          raisedPending: raised.pending,
          raisedPrivate: raised.private,
        }
      : {}),
  };
}

/**
 * v0.5: the `raised` rows and counts, or null when the items could not be read (missing, not empty).
 * Each row says when the daily sweep closes it, and on the console its brief's title.
 */
async function raisedRows(
  ctx: ServiceContext,
  app: string | undefined,
  titles: boolean,
): Promise<RaisedNeedsYou | null> {
  try {
    const out = await raisedNeedsYou(ctx, app);
    const rows = await Promise.all(
      out.rows.map(async (r) => {
        const item = await ctx.store.getWorkItemByKey(r.key);
        if (!item) return r;
        const brief = titles ? await ctx.store.getLatestBrief(item.id) : null;
        const title = brief && !brief.redactedAt ? { title: displayLine(brief.body.title) } : {};
        const expiresAt = new Date(item.createdAt.getTime() + RAISED_EXPIRY_DAYS * DAY_MS).toISOString();
        return { ...r, ...title, expiresAt };
      }),
    );
    return { ...out, rows };
  } catch (e) {
    ctx.log.warn('intake.needs-you.raised-unreadable', { error: e instanceof Error ? e.name : 'unknown' });
    return null;
  }
}

/** One app's forge rows and lane snapshot, from one shared read. Throws when either cannot be read. */
async function readApp(ctx: ServiceContext, name: string, repo: Repo, reads: LaneReads) {
  const [rows, snapshot] = await Promise.all([
    readSessionRows(ctx.forge, name, repo, ctx.config.owner.id, reads, () => ctx.clock.now().getTime()),
    ctx.sessionLane.snapshot(name, reads),
  ]);
  return { rows, snapshot };
}

/**
 * Drafts waiting for accept, soonest to expire first: items in `triaged` (a first accept, an
 * onboarding estimate, a Program child) and runs waiting `(accept)` on a changed version (§3.1
 * step 6; the item stays `running`).
 */
async function briefRows(
  ctx: ServiceContext,
  app: string | undefined,
  now: Date,
): Promise<{ rows: Row<'brief'>[]; total: number }> {
  const items = await ctx.store.listWorkItems({ states: ['triaged'], ...(app ? { app } : {}), limit: 1000 });
  const waiting = await ctx.store.listRuns({
    states: ['waiting'],
    waitKind: 'accept',
    ...(app ? { app } : {}),
    limit: 1000,
  });
  for (const run of waiting) {
    const item = await ctx.store.getWorkItem(run.workItemId);
    if (item?.state === 'running') items.push(item);
  }
  const all: Row<'brief'>[] = [];
  for (const item of items) {
    // v0.5: an agent item nobody accepted is a `raised` row or a count, never its brief's title.
    if (isUnacceptedAgentItem(item)) continue;
    // v0.8 (3.6): nobody accepts an event item's brief, so it is no row here.
    if (isEventItem(item)) continue;
    const b = await ctx.store.getLatestBrief(item.id);
    if (b?.status !== 'draft' || b.expiresAt.getTime() <= now.getTime()) continue;
    all.push({
      kind: 'brief',
      id: `brief:${item.key}:${b.version}`,
      key: item.key,
      app: item.app,
      title: isUnacceptedGatedItem(item) ? GATED_HANDOVER_TITLE : displayLine(b.body.title),
      route: b.body.route,
      acceptable: isAcceptableRoute(b.body.route),
      version: b.version,
      acceptanceCount: b.body.acceptance.length,
      // The changed plan of a run that waits for its accept keeps the questions of the accepted one: not open.
      questionCount: item.state === 'triaged' ? b.body.questions.length : 0,
      ...(b.body.assumptions ? { assumptionCount: b.body.assumptions.length } : {}),
      expiresAt: b.expiresAt.toISOString(),
    });
  }
  all.sort((a, b) => a.expiresAt.localeCompare(b.expiresAt) || a.key.localeCompare(b.key));
  // Issue #65: every brief waiting is a row (a door that shows fewer, as the Slack digest's three,
  // caps them itself and says how many more); `briefsTotal` equals the rows.
  return { rows: all, total: all.length };
}

/**
 * Runs parked on `answer` (§3.1 step 2), soonest to expire first. The count comes from the parked
 * text, else from the run's `run.parked` row; a run with neither is missing, not dropped.
 */
async function questionRows(
  ctx: ServiceContext,
  app: string | undefined,
  now: Date,
  agentBriefs: boolean,
): Promise<{ rows: Row<'question'>[]; missing: boolean }> {
  const runs = await ctx.store.listRuns({
    states: ['waiting'],
    waitKind: 'answer',
    ...(app ? { app } : {}),
    limit: 1000,
  });
  const rows: Row<'question'>[] = [];
  let missing = false;
  for (const run of runs) {
    // Past its expiry the run module's sweep ends it; it no longer needs the owner.
    if (run.expiresAt !== null && run.expiresAt.getTime() <= now.getTime()) continue;
    const item = await ctx.store.getWorkItem(run.workItemId);
    const count = await parkedCount(ctx, run);
    const brief = await ctx.store.getBrief(run.briefId);
    if (!item || count === null || run.expiresAt === null) {
      ctx.log.warn('intake.needs-you.question-unreadable', { runId: run.id });
      missing = true;
      continue;
    }
    rows.push({
      kind: 'question',
      id: `question:${run.id}:${count}`,
      key: item.key,
      app: run.app,
      runId: run.id,
      ...(brief && !brief.redactedAt && mayShowBrief(item, agentBriefs)
        ? { title: displayLine(brief.body.title) }
        : {}),
      count,
      expiresAt: run.expiresAt.toISOString(),
    });
  }
  rows.sort((a, b) => a.expiresAt.localeCompare(b.expiresAt) || a.key.localeCompare(b.key));
  return { rows, missing };
}

/** How many questions a parked run holds: its question text, else its latest `run.parked` row. */
async function parkedCount(ctx: ServiceContext, run: Run): Promise<number | null> {
  const questions = parseParkedQuestions(run.questionTextId ? await ctx.store.getText(run.questionTextId) : null);
  if (questions) return questions.length;
  let afterId: number | undefined;
  let count: number | null = null;
  for (;;) {
    const page = await ctx.store.listLog({ runId: run.id, limit: 1000, ...(afterId !== undefined ? { afterId } : {}) });
    for (const e of page) if (e.event === 'run.parked') count = e.data.count;
    const last = page.at(-1);
    if (page.length < 1000 || !last) return count !== null && count >= 1 ? count : null;
    afterId = last.id;
  }
}

/**
 * Pull requests the factory is done with (`handOverOf`), approve-merge first. None while CI, verify,
 * the review agent or a fix still has the change.
 */
async function runPrRows(
  ctx: ServiceContext,
  app: string | undefined,
): Promise<{ rows: Row<'run-pr'>[]; missing: boolean }> {
  const runs = await ctx.store.listRuns({ states: ['waiting'], ...(app ? { app } : {}), limit: 1000 });
  const rows: Row<'run-pr'>[] = [];
  let missing = false;
  for (const run of runs) {
    if (run.prNumber === null) continue;
    const item = await ctx.store.getWorkItem(run.workItemId);
    if (!item) {
      missing = true;
      continue;
    }
    const why = await handOverOf(ctx, ctx.factory.current(), item, run);
    if (why === null) continue;
    // AU-12: a conflict handed to a person before any tier is listed for full review.
    const tier = run.tier ?? 'full-review';
    const facts = await runFacts(ctx, run);
    const repo = facts?.repo;
    if (!repo || !facts) {
      missing = true;
      continue;
    }
    rows.push({
      kind: 'run-pr',
      id: `run-pr:${run.id}:${tier}`,
      key: facts.key,
      app: run.app,
      runId: run.id,
      title: facts.title,
      prNumber: run.prNumber,
      prUrl: prUrl(repo, run.prNumber),
      tier,
      tierReasons: await tierReasons(ctx, run.id),
      state: run.state,
      waitKind: run.waitKind,
      ...controlPr(ctx, run),
      ...(why === 'conflict' ? { needs: 'conflict' as const } : {}), // AU-12
      handOver: handOverField(item, run, why),
      ...(run.expiresAt !== null ? { expiresAt: run.expiresAt.toISOString() } : {}),
    });
  }
  rows.sort((a, b) => TIER_ORDER[a.tier] - TIER_ORDER[b.tier] || a.key.localeCompare(b.key));
  return { rows, missing };
}

/**
 * Runs parked on the owner or on a person's level, soonest to expire first: `blocked` (a build or
 * fix step stopped; its kind, and its masked reason where `reason` is true) and `level-wait` (the
 * accountable person no longer holds the level the next step needs). A run already listed as a
 * pull request to decide is not listed again. A run past its expiry is the sweep's; a run whose
 * facts cannot be read is missing, not dropped. The title only where `mayShowBrief` allows it.
 */
async function parkedRows(
  ctx: ServiceContext,
  app: string | undefined,
  now: Date,
  reason: boolean,
  agentBriefs: boolean,
  prRows: readonly Row<'run-pr'>[],
): Promise<{ rows: (Row<'blocked'> | Row<'level-wait'>)[]; missing: boolean }> {
  const listed = new Set(prRows.map((r) => r.runId));
  const rows: (Row<'blocked'> | Row<'level-wait'>)[] = [];
  let missing = false;
  for (const waitKind of ['blocked', 'level'] as const) {
    const runs = await ctx.store.listRuns({ states: ['waiting'], waitKind, ...(app ? { app } : {}), limit: 1000 });
    for (const run of runs) {
      if (listed.has(run.id)) continue;
      if (run.expiresAt !== null && run.expiresAt.getTime() <= now.getTime()) continue;
      const facts = await runFacts(ctx, run);
      const blocker = waitKind === 'blocked' ? await openBlocker(ctx, run) : null;
      if (!facts || run.expiresAt === null || (waitKind === 'blocked' && blocker === null)) {
        ctx.log.warn('intake.needs-you.parked-unreadable', { runId: run.id });
        missing = true;
        continue;
      }
      const shown = mayShowBrief(facts.item, agentBriefs) ? { title: facts.title } : {};
      const base = { key: facts.key, app: run.app, runId: run.id, ...shown };
      const expiresAt = run.expiresAt.toISOString();
      if (blocker) {
        const why = { kind: blocker.kind, ...(reason ? { reason: blocker.reason } : {}) };
        rows.push({ kind: 'blocked', id: `blocked:${run.id}`, ...base, blocker: why, expiresAt });
      } else {
        rows.push({
          kind: 'level-wait',
          id: `level-wait:${run.id}`,
          ...base,
          // Decision 103: with roles on the run needs `triage`, which counts as Propose.
          levelNeeded: rolesOn(ctx) ? 'propose' : ACCOUNTABLE_LEVEL,
          expiresAt,
        });
      }
    }
  }
  rows.sort((a, b) => a.expiresAt.localeCompare(b.expiresAt) || a.key.localeCompare(b.key));
  return { rows, missing };
}

/**
 * Context pull request split (3.7): a split run's notes that wait for a person, oldest first. `open`:
 * its context pull request has been open longer than `CONTEXT_SPLIT_NEEDS_YOU_DAYS`; `lost`: its notes
 * could not be held (`splitNeedsYou` says when that row leaves). Store reads only: one indexed log
 * read, and none of the rest while no run was ever split. The title only where `mayShowBrief` allows
 * it; never a note's text or path.
 */
async function contextPrRows(
  ctx: ServiceContext,
  app: string | undefined,
  now: Date,
  agentBriefs: boolean,
): Promise<{ rows: Row<'context-pr'>[]; missing: boolean }> {
  // The rows alone first: only a run whose wait is past its time, or whose notes were lost, is read.
  const splits = [...(await readSplits(ctx.store, now)).values()].filter((s) => splitWait(s, now) !== null);
  if (splits.length === 0) return { rows: [], missing: false };
  const runs = await inBatches(
    splits.map((s) => s.runId),
    (ids) => ctx.store.getRuns(ids),
  );
  const byId = new Map(runs.filter((r) => app === undefined || r.app === app).map((r) => [r.id, r]));
  if (byId.size === 0) return { rows: [], missing: false };
  const gone = takenBackBy(await ctx.store.mergedUndos());
  const rows: Row<'context-pr'>[] = [];
  let missing = false;
  for (const split of splits) {
    const run = byId.get(split.runId);
    if (!run) continue;
    const facts = await runFacts(ctx, run);
    if (!facts) {
      ctx.log.warn('intake.needs-you.context-pr-unreadable', { runId: run.id });
      missing = true;
      continue;
    }
    const need = splitNeedsYou(split, facts.item, gone.has(facts.key), now);
    if (need === null) continue;
    const pr = need.state === 'open' ? (split.opened?.pr ?? null) : null;
    const shown = mayShowBrief(facts.item, agentBriefs) ? { title: facts.title } : {};
    rows.push({
      kind: 'context-pr',
      id: `context-pr:${run.id}:${need.state}`,
      key: facts.key,
      app: run.app,
      runId: run.id,
      ...shown,
      state: need.state,
      prNumber: pr,
      prUrl: pr !== null && facts.repo ? prUrl(facts.repo, pr) : null,
      codePrNumber: split.opened?.codePr ?? run.prNumber,
      since: need.since.toISOString(),
    });
  }
  // An open row with no link (its repo left the config) cannot be shown as the contract wants it.
  const shown = rows.filter((r) => r.state !== 'open' || r.prUrl !== null);
  if (shown.length < rows.length) missing = true;
  shown.sort((a, b) => a.since.localeCompare(b.since) || a.key.localeCompare(b.key));
  return { rows: shown, missing };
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
  // The failed runs that opened a pull request: whether it was merged all the same is read after.
  const asks: { row: Row<'failed-run'>; pr: FailedPr }[] = [];
  let missing = false;
  for (const item of items) {
    const [run] = await ctx.store.listRuns({ workItemId: item.id, limit: 1 });
    if (!run) {
      // A failed triage: nothing ran past it, so the request itself needs the owner again. An
      // agent item is shown so only when public and checked (inv-40); otherwise it is in no row.
      if (!mayShowRow(item)) continue;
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
    const facts = await runFacts(ctx, run);
    const repo = facts?.repo;
    if (!repo || !facts) {
      missing = true;
      continue;
    }
    const pushed = run.headSha !== null;
    const row: Row<'failed-run'> = {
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
      ...controlPr(ctx, run),
      ...(await failedRunNoChange(ctx, run)),
      handOver: { state: 'decision', reason: await failedText(ctx, item, run) },
    };
    rows.push(row);
    if (run.prNumber !== null) asks.push({ row, pr: { repo, branch: run.branch, prNumber: run.prNumber } });
  }
  const merged = await failedPrsMerged(
    ctx.forge,
    asks.map((a) => a.pr),
    ctx.clock.now().getTime(),
    ctx.log,
  );
  asks.forEach(({ row }, i) => {
    if (merged[i]) row.prMerged = true;
  });
  return { rows, missing };
}

/**
 * GH-105: a `failed-run` row's `noChange` for a run that failed `no-change` or
 * `blocked-prerequisite`: the reason (already masked on its `run.no_change` row) and the next
 * action. A run with no such row, or whose step gave no reason, reads as the reason missing. Any
 * other run: nothing (its row stays as before). GH-144: only the run's latest `run.no_change` row
 * is read, never the whole run log.
 */
export async function failedRunNoChange(
  ctx: Pick<ServiceContext, 'store'>,
  run: Pick<Run, 'id' | 'reason'>,
): Promise<{ noChange?: { reason: string | null; next: NoChangeNext } }> {
  if (!isNoChangeKind(run.reason)) return {};
  const row = await ctx.store.latestRunLog({ runId: run.id, event: 'run.no_change' });
  if (row?.event === 'run.no_change') return { noChange: { reason: row.data.reason, next: row.data.next } };
  return { noChange: { reason: null, next: defaultNoChangeNext(run.reason, false) } };
}

async function runFacts(
  ctx: ServiceContext,
  run: Run,
): Promise<{ key: string; title: string; repo: Repo | null; item: WorkItem } | null> {
  const [item, brief] = await Promise.all([ctx.store.getWorkItem(run.workItemId), ctx.store.getBrief(run.briefId)]);
  if (!item || !brief) return null;
  return { key: item.key, title: displayLine(brief.body.title), repo: await runRepo(ctx, run, item), item };
}

/**
 * The repo of a run's pull request: the configured app's, or (§3.4) an onboarding run's new repo,
 * not yet in `factory.yaml`, read back from its item's `onboardRepo` (v0.8 inv-70).
 */
async function runRepo(ctx: ServiceContext, run: Run, item: WorkItem): Promise<Repo | null> {
  const configured = repoOf(ctx.factory.current(), run.app);
  if (configured || item.route !== 'onboard') return configured;
  return item.onboardRepo ?? null;
}

/** §3.4: an onboarding run's control-repo pull request, in the control repo. */
function controlPr(ctx: ServiceContext, run: Run): { controlPr?: { number: number; url: string } } {
  if (run.controlPrNumber === null) return {};
  return { controlPr: { number: run.controlPrNumber, url: prUrl(ctx.config.controlRepo, run.controlPrNumber) } };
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

/** The budget's "Needs you" lines (at most eight); none when there are none or it cannot say. */
function budgetLines(ctx: ServiceContext): { budget?: string[] } {
  let lines: string[];
  try {
    lines = ctx.budget.needsYou?.(ctx.clock.now()) ?? [];
  } catch {
    return {};
  }
  const ok = lines.filter((l) => typeof l === 'string' && l.length > 0).map((l) => l.slice(0, 300));
  return ok.length > 0 ? { budget: ok.slice(0, 8) } : {};
}

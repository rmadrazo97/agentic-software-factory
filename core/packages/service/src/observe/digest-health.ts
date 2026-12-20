// Heartbeat number 8, health-gate trips (plan-v0.5 3.4 step 5; code health §4). A trip is one pull
// request whose latest `code-health` check on its final head concluded failed; re-runs and earlier
// heads add none. A pull request merged while failed (the bypass) is a trip and is counted apart.
// Source *(ours: the seam lists no other pull request)*: `Forge.checks` on the final head of each
// pull request the service holds a row for:
//   - a run's pull request, counted in the window of the run's last end (`done`, `failed` or
//     `cancelled`), at the run's stored head; merged when the run log holds its merge;
//   - a session pull request, counted in the window of its last `session.review` row, at that
//     row's head (the last head the service reviewed); its merge is not the service's to see.
// No pull request with a `code-health` check, no applied config, a forge that cannot be read, or
// more pull requests than one digest reads: "not measured" (degraded mode records no trip).
// Codes and counts only: no title, author or reviewer is read.
import {
  CODE_HEALTH_STATUS,
  CURATOR_AGENT,
  type EffectiveConfig,
  type Repo,
  type Run,
  type RunLogEntry,
} from '@asf/api';
import type { Forge, ForgeCheckStatus } from '@asf/seams';
import type { ServiceContext } from '../context.js';

/** Over this many pull requests in the window, number 8 reads "not measured" rather than guess. */
export const HEALTH_PRS_MAX = 200;

const RUN_ENDS: ReadonlySet<string> = new Set(['done', 'failed', 'cancelled']);

/** The pull requests number 8 reads, before their repo and head are resolved. */
export interface HealthCandidates {
  /** Runs whose last end in `rows` lies in the window, with whether the run log holds their merge. */
  runs: { runId: string; merged: boolean }[];
  /** Session pull requests whose last `session.review` row lies in the window, at that row's head. */
  sessions: { workItemId: string; prNumber: number; headSha: string }[];
}

/**
 * Picks number 8's pull requests from the digest rows (`rows` must run past the window's end, so a
 * later end or review moves the pull request to its own later window and nothing counts twice).
 */
export function healthCandidates(rows: readonly RunLogEntry[], from: Date, to: Date): HealthCandidates {
  const lastEnd = new Map<string, Date>();
  const merged = new Set<string>();
  const lastReview = new Map<string, { workItemId: string; prNumber: number; headSha: string; at: Date }>();
  for (const r of rows) {
    if (r.event === 'run.transition' && r.runId !== null && RUN_ENDS.has(r.data.to)) lastEnd.set(r.runId, r.at);
    else if (r.event === 'merge.decision' && r.runId !== null && r.data.merged) merged.add(r.runId);
    else if (r.event === 'session.review' && r.workItemId !== null) {
      lastReview.set(`${r.workItemId}#${r.data.prNumber}`, {
        workItemId: r.workItemId,
        prNumber: r.data.prNumber,
        headSha: r.data.headSha,
        at: r.at,
      });
    }
  }
  const inWindow = (at: Date): boolean => at >= from && at < to;
  return {
    runs: [...lastEnd].filter(([, at]) => inWindow(at)).map(([runId]) => ({ runId, merged: merged.has(runId) })),
    sessions: [...lastReview.values()]
      .filter((s) => inWindow(s.at))
      .map(({ workItemId, prNumber, headSha }) => ({ workItemId, prNumber, headSha })),
  };
}

/** Number 8's reading: null when no pull request in the window had a `code-health` check. */
export interface HealthReading {
  /** Pull requests whose final head had a `code-health` check. */
  measured: number;
  /** Of those, the check concluded failed. */
  trips: number;
  /** Of the trips, merged while failed (the bypass): marked. */
  mergedOverRed: number;
}

/** One pull request's final-head `code-health` status (null: no such check) and whether it merged. */
export interface HealthPr {
  merged: boolean;
  codeHealth: ForgeCheckStatus | null;
}

export function healthReading(prs: readonly HealthPr[]): HealthReading | null {
  let measured = 0;
  let trips = 0;
  let mergedOverRed = 0;
  for (const p of prs) {
    if (p.codeHealth === null) continue;
    measured += 1;
    if (p.codeHealth !== 'failure') continue;
    trips += 1;
    if (p.merged) mergedOverRed += 1;
  }
  return measured === 0 ? null : { measured, trips, mergedOverRed };
}

/** The latest `code-health` entry of `Forge.checks` (the seam merges check runs and statuses, latest per name). */
export function codeHealthOf(checks: readonly { name: string; status: ForgeCheckStatus }[]): ForgeCheckStatus | null {
  return checks.find((c) => c.name === CODE_HEALTH_STATUS)?.status ?? null;
}

export type HealthContext = Pick<ServiceContext, 'store' | 'log'> & { forge: Pick<Forge, 'checks'> };

/**
 * Reads number 8 for the window. Reads the forge only when the window holds a pull request; any
 * read that fails makes the number "not measured" (null), never a lower count.
 */
export async function readHealth(
  ctx: HealthContext,
  config: EffectiveConfig | null,
  rows: readonly RunLogEntry[],
  from: Date,
  to: Date,
): Promise<HealthReading | null> {
  const c = healthCandidates(rows, from, to);
  if (c.runs.length + c.sessions.length === 0) return null;
  if (config === null) return null; // the repos are unknown
  if (c.runs.length + c.sessions.length > HEALTH_PRS_MAX) {
    ctx.log.warn('observe.digest.health-too-many', { prs: c.runs.length + c.sessions.length });
    return null;
  }
  const repoOf = (app: string): Repo | null => config.apps[app]?.repo ?? null;
  // AU-12 (#22): the runs, items and checks are read at once (the store batches them, the digest's
  // forge limits and remembers them), kept in the candidates' order.
  type Target = { repo: Repo; head: string; merged: boolean };
  const fromRuns = await Promise.all(
    c.runs.map(async ({ runId, merged }): Promise<Target | null> => {
      const run: Run | null = await ctx.store.getRun(runId);
      if (run === null || !run.prNumber || !run.headSha) return null;
      // Context auto-merge: a curator run records its own pull request; it is not a change's run
      // (as in value/facts.ts), so its head is never counted as a never-merged PR.
      if (run.agent === CURATOR_AGENT) return null;
      const repo = repoOf(run.app);
      return repo === null ? null : { repo, head: run.headSha, merged };
    }),
  );
  const fromSessions = await Promise.all(
    c.sessions.map(async (s): Promise<Target | null> => {
      const item = await ctx.store.getWorkItem(s.workItemId);
      const repo = item === null ? null : repoOf(item.app);
      return repo === null ? null : { repo, head: s.headSha, merged: false };
    }),
  );
  const targets = [...fromRuns, ...fromSessions].filter((t): t is Target => t !== null);
  let prs: HealthPr[];
  try {
    prs = await Promise.all(
      targets.map(async (t) => ({
        merged: t.merged,
        codeHealth: codeHealthOf(await ctx.forge.checks(t.repo, t.head)),
      })),
    );
  } catch {
    ctx.log.warn('observe.digest.checks-unavailable', { prs: targets.length });
    return null;
  }
  return healthReading(prs);
}

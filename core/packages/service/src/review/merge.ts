// Merge by the App (plan §12 "Merge"; D12): only on an approval whose author is the configured
// owner and whose commit is the head, with checks green and the pull request mergeable. The
// forge's `merge` also takes the expected head, so a push in between refuses it. The run row is
// locked across the merge, so a kill or expiry either lands first (nothing is merged) or waits
// and finds the run done.
//
// v0.3, the merge hook: an onboarding pull request is never merged here (§3.4 step 5; the
// poller sends those runs to `onboarding.ts` and this refuses them too). A Program run's merge
// spawns its children (§3.2) through `Programs.spawn`, before the run is recorded `done`: the
// forge's merged state is the durable record, so a spawn that fails is retried on the next tick
// (the poller finds the pull request merged and calls `finishMerged`), and `spawn` is idempotent.
import {
  type LogEventData,
  maskLine,
  type Repo,
  type Run,
  StoreConflictError,
  type StoreQueries,
  type WorkItem,
} from '@asf/api';
import { ForgeError, type Pr } from '@asf/seams';
import type { ServiceContext } from '../context.js';
import { ProgramRefused } from '../program/index.js';
import { type Check, ciState } from './rules.js';
import { errorName, runRow, SERVICE } from './steps.js';

type MergeCheck = LogEventData<'merge.decision'>['check'];

export interface MergeRequest {
  run: Run;
  item: WorkItem;
  pr: Pr;
  repo: Repo;
  /** The repo's own CI checks on the head (without `factory/verify`). */
  checks: readonly Check[];
}

/**
 * Checks at merge: green, as §12 says: at least one check, all finished, none failed. A repo with
 * no CI at all is never merged by the service (no checks is never green); the owner merges it by
 * hand after full review, and the poller records that merge (`finishMerged`).
 */
export function checksAllowMerge(checks: readonly Check[]): boolean {
  return ciState(checks).kind === 'green';
}

/** The squash title: the masked brief title and the key (§12). */
export function mergeTitle(title: string, key: string): string {
  return `${maskLine(title, 200)} (${key})`;
}

/** Returns the decision taken; `merged` only when the forge merged and the run is done. */
export async function tryMerge(
  ctx: ServiceContext,
  m: MergeRequest,
  logOnce: (check: MergeCheck) => boolean,
): Promise<MergeCheck | 'waiting'> {
  const { run, pr } = m;
  const log = async (check: MergeCheck, mergeSha: string | null = null) => {
    if (check !== 'merged' && !logOnce(check)) return;
    await ctx.store.appendLog({
      ...runRow(run),
      event: 'merge.decision',
      data: { tier: run.tier ?? 'full-review', merged: check === 'merged', check, mergeSha },
      decision: check === 'merged' ? 'ok' : 'refused',
    });
  };
  if (!checksAllowMerge(m.checks)) {
    await log('checks-not-green');
    return 'checks-not-green';
  }
  if (pr.mergeable === null) return 'waiting'; // GitHub is still computing it
  if (pr.mergeable !== true) {
    await log('not-mergeable');
    return 'not-mergeable';
  }
  // Invariant 26: the service merges no onboarding pull request, whoever approved it.
  if (neverMerged(m.item)) return 'waiting';
  const brief = await ctx.store.getBrief(run.briefId);
  if (!brief) return 'waiting';
  const title = mergeTitle(brief.body.title, m.item.key);
  const hooked = hasMergeHook(m.item);
  type Outcome = { kind: 'merged'; sha: string } | { kind: 'ended' | 'head-mismatch' | 'not-mergeable' };
  const outcome = await ctx.store.tx(async (q): Promise<Outcome> => {
    // m1: a kill or expiry that landed while the facts were read is seen here; one that lands
    // now waits on this lock, then finds the run done.
    const cur = await q.lockRun(run.id);
    if (cur?.state !== 'waiting' || cur.waitKind !== 'review' || cur.headSha !== pr.headSha) return { kind: 'ended' };
    let sha: string;
    try {
      ({ sha } = await ctx.forge.merge(m.repo, pr.number, pr.headSha, title));
    } catch (err) {
      if (err instanceof ForgeError && (err.code === 'head-mismatch' || err.code === 'not-mergeable')) {
        return { kind: err.code };
      }
      throw err;
    }
    // A run with a merge hook is recorded after the hook, outside this lock (below).
    if (!hooked) await recordMerged(q, run, m.item, sha);
    return { kind: 'merged', sha };
  });
  if (outcome.kind === 'ended') return 'waiting';
  if (outcome.kind !== 'merged') {
    await log(outcome.kind);
    return outcome.kind;
  }
  if (!hooked) return 'merged';
  return (await finishMerged(ctx, run, m.item, outcome.sha)) ? 'merged' : 'waiting';
}

/** Invariant 26 (v0.3 §3.4): a pull request of an onboarding run is merged by a person only. */
export function neverMerged(item: Pick<WorkItem, 'route'>): boolean {
  return item.route === 'onboard';
}

/** Whether a merge of this item's run calls the merge hook first (v0.3 §3.2: a Program). */
export function hasMergeHook(item: Pick<WorkItem, 'route'>): boolean {
  return item.route === 'program';
}

/**
 * The merge hook: a Program run's children (`Programs.spawn`, idempotent per run), from the merged
 * spec files at `mergeSha`. False when it failed for now: the run is left waiting and the next
 * tick tries again. A permanent refusal (lifecycle review M4: no child can ever be made) is
 * recorded as `program.spawn_refused` and the merge is recorded as usual: never retried forever.
 */
async function runMergeHook(ctx: ServiceContext, run: Run, item: WorkItem, mergeSha: string | null): Promise<boolean> {
  if (!hasMergeHook(item)) return true;
  try {
    const { keys } = await ctx.programs.spawn(run.id, mergeSha);
    ctx.log.info('review.program_spawned', { runId: run.id, children: keys.length });
    return true;
  } catch (err) {
    if (err instanceof ProgramRefused && err.permanent && isSpawnRefusal(err.check)) {
      ctx.log.error('review.spawn_refused', { runId: run.id, check: err.check });
      await ctx.store.appendLog({
        ...runRow(run),
        event: 'program.spawn_refused',
        data: { check: err.check },
        decision: 'refused',
      });
      return true;
    }
    ctx.log.warn('review.spawn_failed', { runId: run.id, error: errorName(err) });
    return false;
  }
}

function isSpawnRefusal(check: string): check is LogEventData<'program.spawn_refused'>['check'] {
  return check === 'no-specs' || check === 'invalid-specs' || check === 'hidden-text';
}

/** The merge row, item through `in_review` if needed, run `done`, item `merged`. Inside a `tx`. */
export async function recordMerged(q: StoreQueries, run: Run, item: WorkItem, mergeSha: string | null): Promise<void> {
  await q.appendLog({
    ...runRow(run),
    event: 'merge.decision',
    data: { tier: run.tier ?? 'full-review', merged: true, check: 'merged', mergeSha },
    decision: 'ok',
  });
  // A PR merged by hand while the run still waited on CI: the item passes through review.
  if (item.state === 'running') await q.moveItem(item.id, { from: 'running', to: 'in_review', actor: SERVICE });
  await q.moveRun(run.id, {
    from: 'waiting',
    to: 'done',
    actor: SERVICE,
    item: { from: 'in_review', to: 'merged' },
  });
}

/**
 * A merged pull request: the merge hook first (v0.3), then run `done`, item `merged`, with the
 * merge row, in one transaction. False when the hook failed and nothing was recorded.
 */
export async function finishMerged(
  ctx: ServiceContext,
  run: Run,
  item: WorkItem,
  mergeSha: string | null,
): Promise<boolean> {
  if (!(await runMergeHook(ctx, run, item, mergeSha))) return false;
  try {
    await ctx.store.tx((q) => recordMerged(q, run, item, mergeSha));
  } catch (err) {
    if (!(err instanceof StoreConflictError)) throw err;
    // The run ended (a kill) before the forge's merge was recorded: say so, never silently.
    ctx.log.error('merge.record_failed', { runId: run.id, code: err.code });
  }
  return true;
}

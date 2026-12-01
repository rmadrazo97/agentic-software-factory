// Merge by the App (plan §12 "Merge"; D12): only on an approval whose author is the configured
// owner and whose commit is the head, with checks green and the pull request mergeable. The
// forge's `merge` also takes the expected head, so a push in between refuses it. The run row is
// locked across the merge, so a kill or expiry either lands first (nothing is merged) or waits
// and finds the run done.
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
import { type Check, ciState } from './rules.js';
import { runRow, SERVICE } from './steps.js';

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
  const brief = await ctx.store.getBrief(run.briefId);
  if (!brief) return 'waiting';
  const title = mergeTitle(brief.body.title, m.item.key);
  const outcome = await ctx.store.tx(async (q): Promise<'merged' | 'ended' | 'head-mismatch' | 'not-mergeable'> => {
    // m1: a kill or expiry that landed while the facts were read is seen here; one that lands
    // now waits on this lock, then finds the run done.
    const cur = await q.lockRun(run.id);
    if (cur?.state !== 'waiting' || cur.waitKind !== 'review' || cur.headSha !== pr.headSha) return 'ended';
    let sha: string;
    try {
      ({ sha } = await ctx.forge.merge(m.repo, pr.number, pr.headSha, title));
    } catch (err) {
      if (err instanceof ForgeError && (err.code === 'head-mismatch' || err.code === 'not-mergeable')) return err.code;
      throw err;
    }
    await recordMerged(q, run, m.item, sha);
    return 'merged';
  });
  if (outcome === 'ended') return 'waiting';
  if (outcome !== 'merged') await log(outcome);
  return outcome;
}

/** The merge row, item through `in_review` if needed, run `done`, item `merged`. Inside a `tx`. */
async function recordMerged(q: StoreQueries, run: Run, item: WorkItem, mergeSha: string | null): Promise<void> {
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

/** Run `done`, item `merged`, with the merge row, in one transaction. */
export async function finishMerged(
  ctx: ServiceContext,
  run: Run,
  item: WorkItem,
  mergeSha: string | null,
): Promise<void> {
  try {
    await ctx.store.tx((q) => recordMerged(q, run, item, mergeSha));
  } catch (err) {
    if (!(err instanceof StoreConflictError)) throw err;
    // The run ended (a kill) before the forge's merge was recorded: say so, never silently.
    ctx.log.error('merge.record_failed', { runId: run.id, code: err.code });
  }
}

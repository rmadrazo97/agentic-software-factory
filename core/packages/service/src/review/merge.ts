// Merge by the App (plan §12 "Merge"; D12): only on an approval whose author is the configured
// owner and whose commit is the head, with no CI check pending or failing and the pull request
// mergeable. The forge's `merge` also takes the expected head, so a push in between refuses it.
import { type LogEventData, maskLine, type Repo, type Run, StoreConflictError, type WorkItem } from '@asf/api';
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
 * Checks at merge: nothing pending and nothing failed. A repo with no CI at all may merge on the
 * owner's approval: the tier already gave it full review (`no-checks`), so a person decided.
 */
export function checksAllowMerge(checks: readonly Check[]): boolean {
  const s = ciState(checks).kind;
  return s === 'green' || s === 'none';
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
  let sha: string;
  try {
    ({ sha } = await ctx.forge.merge(m.repo, pr.number, pr.headSha, mergeTitle(brief.body.title, m.item.key)));
  } catch (err) {
    if (err instanceof ForgeError && (err.code === 'head-mismatch' || err.code === 'not-mergeable')) {
      await log(err.code);
      return err.code;
    }
    throw err;
  }
  await finishMerged(ctx, run, m.item, sha);
  return 'merged';
}

/** Run `done`, item `merged`, with the merge row, in one transaction. */
export async function finishMerged(
  ctx: ServiceContext,
  run: Run,
  item: WorkItem,
  mergeSha: string | null,
): Promise<void> {
  try {
    await ctx.store.tx(async (q) => {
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
    });
  } catch (err) {
    if (!(err instanceof StoreConflictError)) throw err;
  }
}

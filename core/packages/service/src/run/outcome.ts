// Ending a run (plan §12): one place that moves a run and its item to `failed`, tolerant of a
// kill that cancelled the run first. WP-14 may reuse these for fix and verify steps.
import {
  type Actor,
  canMoveItem,
  type PublishCheck,
  type Run,
  type RunFailCheck,
  type RunReason,
  StoreConflictError,
  TERMINAL_RUN_STATES,
} from '@asf/api';
import type { ServiceContext } from '../context.js';

/** The run reason for a publish refusal (§7). The PoC has no code for a bad tar or a moved head. */
export function publishRefusalReason(
  check: PublishCheck,
): Extract<RunReason, 'forbidden-path' | 'hidden-text' | 'harness' | 'checks'> {
  switch (check) {
    case 'forbidden-path':
    // v1.x MAP: a path outside every one of the run's app roots is a forbidden path for that run.
    case 'outside-app':
      return 'forbidden-path';
    case 'hidden-text':
      return 'hidden-text';
    case 'bad-tar':
    case 'too-large':
      // The step's output is unusable: the same as a bad harness output (§6).
      return 'harness';
    case 'head-moved':
    case 'secret-finding':
    case 'lockfile-check':
    // AU-12: a conflict fix that left conflict markers (a conflict fix never fails its run for it).
    case 'conflict-unresolved':
      return 'checks';
  }
}

/**
 * Fails the run (and its item, where the item may move) with `reason`. Returns null when the
 * run had already ended (a kill got there first): nothing is changed then. Issue #12: `check`, the
 * service check that failed it, rides on the `run.transition` row (`factory status <key>` says it).
 */
export async function failRun(
  ctx: Pick<ServiceContext, 'store'>,
  runId: string,
  reason: Exclude<RunReason, 'killed' | 'expired' | 'closed'>,
  o: { actor?: Actor; check?: RunFailCheck } = {},
): Promise<Run | null> {
  const actor = o.actor ?? 'service';
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const run = await ctx.store.getRun(runId);
    if (!run || TERMINAL_RUN_STATES.includes(run.state)) return null;
    const item = await ctx.store.getWorkItem(run.workItemId);
    try {
      return await ctx.store.moveRun(runId, {
        from: run.state,
        to: 'failed',
        reason,
        actor,
        ...(o.check !== undefined ? { check: o.check } : {}),
        ...(item && canMoveItem(item.state, 'failed') ? { item: { from: item.state, to: 'failed' } } : {}),
      });
    } catch (err) {
      if (!(err instanceof StoreConflictError && err.code === 'state')) throw err;
    }
  }
  return null;
}

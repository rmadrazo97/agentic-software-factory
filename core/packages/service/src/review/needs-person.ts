// Autonomy review fixes (S-M1): work a person must accept and merge. The owner's "request changes"
// past the fix budget hands the pull request over to a follow-up item (AU-3, source `review`) whose
// run starts from that pull request's head (AU-2's `follow-up-start.ts`): the code the owner asked to
// change is in it. A comment follow-up on an unmerged parent starts from the parent's head the same
// way. Such work is never accepted by a standing rule and never merged by the service (any
// auto-merge mode): a person accepts it, and the owner's approval of its head merges it.
//
// - `review` follow-up: the item's `item_follow_ups` link says `source: 'review'`.
// - Started from a head that is not the default branch: the run's `run.created` row says
//   `startFrom: 'session-head'` (a parent pull request's head, or a session pull request's).
// V1 plan, item 7: so does an undo, which is merged only once a person approved its pull request. Nor
// does an agent write code on it (`isUndoRun`: no checks, review or conflict fix).
// A fact that cannot be read counts as "needs a person" (fail closed).
import type { HandoverStart, ServiceContext } from '../context.js';
import { trackerUpdatesOf } from '../items/updates-port.js';

export type NeedsPersonWhy = 'review-follow-up' | 'session-head' | 'undo' | 'unreadable';

/** Whether the item is a follow-up made from a change request (AU-3's hand-over). Null: unreadable. */
export async function isReviewFollowUp(
  ctx: Pick<ServiceContext, 'store'>,
  workItemId: string,
): Promise<boolean | null> {
  const port = trackerUpdatesOf(ctx.store);
  if (!port) return false;
  try {
    return (await port.followUpOf(workItemId))?.source === 'review';
  } catch {
    return null;
  }
}

/** Whether a start builds on a head other than the default branch (a parent's or a session's). */
export function startsFromHead(start: Pick<HandoverStart, 'startFrom'>): boolean {
  return start.startFrom !== 'base';
}

/** Whether the run is an undo: its work is the service's own `undo` step. */
export async function isUndoRun(ctx: Pick<ServiceContext, 'store'>, runId: string): Promise<boolean> {
  return (await ctx.store.listSteps({ runId })).some((s) => s.kind === 'undo');
}

/**
 * Why the run's work needs a person to merge it, or null when nothing here stops the service.
 * Reads the item's follow-up link and the run's `run.created` row.
 */
export async function needsPersonToMerge(
  ctx: Pick<ServiceContext, 'store'>,
  run: { id: string; workItemId: string },
): Promise<NeedsPersonWhy | null> {
  const review = await isReviewFollowUp(ctx, run.workItemId);
  if (review === null) return 'unreadable';
  if (review) return 'review-follow-up';
  try {
    if (await isUndoRun(ctx, run.id)) return 'undo';
    const rows = await ctx.store.listLog({ runId: run.id, limit: 1000 });
    const created = rows.find((r) => r.event === 'run.created');
    // No row (a run from before the log was kept): unknown, so a person merges it.
    if (created?.event !== 'run.created') return 'unreadable';
    return created.data.startFrom === 'session-head' ? 'session-head' : null;
  } catch {
    return 'unreadable';
  }
}

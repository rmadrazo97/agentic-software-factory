// Draft expiry (plan §8, §12; runtime 8): a draft brief not accepted within
// `DRAFT_BRIEF_EXPIRY_DAYS` cancels its item with reason `expired`. The `brief.expired` row and
// the item move commit together.
import { StoreConflictError } from '@asf/api';
import type { ServiceContext } from '../context.js';

/** Expires every overdue draft. Returns the IDs of the briefs expired. */
export async function expireDrafts(ctx: ServiceContext): Promise<string[]> {
  const now = ctx.clock.now();
  const done: string[] = [];
  for (const brief of await ctx.store.listExpiredDrafts(now)) {
    try {
      await ctx.store.tx(async (q) => {
        await q.appendLog({
          event: 'brief.expired',
          data: { briefId: brief.id },
          workItemId: brief.workItemId,
          runId: null,
          stepId: null,
          decision: 'cancelled',
          reason: 'expired',
          actor: 'service',
        });
        await q.moveItem(brief.workItemId, { from: 'triaged', to: 'cancelled', reason: 'expired', actor: 'service' });
      });
      done.push(brief.id);
    } catch (e) {
      // Accepted (or cancelled) meanwhile: the store refused the move and the transaction wrote nothing.
      if (!(e instanceof StoreConflictError)) throw e;
      ctx.log.info('intake.expiry.skipped', { code: e.code });
    }
  }
  return done;
}

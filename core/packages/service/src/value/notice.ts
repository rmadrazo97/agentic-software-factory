// The no-owner notice (plan-v0.8 3.4, inv-75): one `owner.absent` row when the rule starts to hold
// and one `owner.returned` row when an owner's act lifts it; nothing in between, nothing per tick.
// The previous state is the newest of those rows, so a restart sends nothing twice. An unreadable
// reading sends nothing (the blocker still applies at every report: `gates/owner.ts`).
import type { OwnerStatus } from '@asf/api';
import { ownerNotice } from '@asf/heartbeat';
import type { ServiceContext } from '../context.js';
import { readOwnerStatus } from '../gates/owner.js';

export type NoticeDeps = Pick<ServiceContext, 'forge' | 'store' | 'config' | 'clock' | 'log'>;

/** The state the last notice recorded: absent after `owner.absent`, else present. */
export async function lastNotice(ctx: Pick<ServiceContext, 'store' | 'clock'>): Promise<OwnerStatus | null> {
  const rows = await ctx.store.digestRows({
    from: new Date(0),
    to: new Date(ctx.clock.now().getTime() + 60_000),
    events: ['owner.absent', 'owner.returned'],
    limit: 50_000,
  });
  const last = rows.at(-1);
  if (!last) return null;
  return last.event === 'owner.absent'
    ? { noOwner: true, reason: last.data.reason, lastActivityAt: null }
    : { noOwner: false, reason: null, lastActivityAt: null };
}

/** Writes the notice row when the rule's state changed. Returns what was sent. */
export async function sendOwnerNotice(ctx: NoticeDeps): Promise<'absent' | 'returned' | null> {
  const reading = await readOwnerStatus(ctx);
  if (!reading.readable) return null;
  const change = ownerNotice(await lastNotice(ctx), reading.status);
  if (change === 'absent' && reading.status.reason !== null) {
    await ctx.store.appendLog({
      event: 'owner.absent',
      data: { reason: reading.status.reason },
      workItemId: null,
      runId: null,
      stepId: null,
      decision: 'info',
      reason: null,
      actor: 'service',
    });
    ctx.log.warn('owner.absent', { reason: reading.status.reason });
    return 'absent';
  }
  if (change === 'returned') {
    await ctx.store.appendLog({
      event: 'owner.returned',
      data: {},
      workItemId: null,
      runId: null,
      stepId: null,
      decision: 'info',
      reason: null,
      actor: 'service',
    });
    ctx.log.info('owner.returned', {});
    return 'returned';
  }
  return null;
}

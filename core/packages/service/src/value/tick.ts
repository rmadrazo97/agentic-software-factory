// The value module's hourly work (plan-v0.8 3.4; V8-6), run from the review module's tick (no
// `value` module name exists: request V8-6 §3): the no-owner notice, the value pull requests and
// the tracker's "Merged" sweep. Each part runs on its own; one that fails is logged and retried at
// the next hour, and none of them can hold up the review poller.
import type { ServiceContext } from '../context.js';
import { reconcileMerged } from '../review/tracker-merged.js';
import { sendOwnerNotice } from './notice.js';
import { isForgeRefusal, openBaselinePr, openNotePr } from './prs.js';

/** How often the value work runs *(ours: a note is weekly at most; the notice can wait an hour)*. */
export const VALUE_TICK_MS = 60 * 60 * 1000;

export interface ValueMemory {
  lastRunMs: number | null;
}

export function newValueMemory(): ValueMemory {
  return { lastRunMs: null };
}

async function step(ctx: ServiceContext, name: string, fn: () => Promise<unknown>): Promise<void> {
  try {
    await fn();
  } catch (e) {
    ctx.log.warn('value.tick_failed', { part: name, refused: isForgeRefusal(e) });
  }
}

/** Runs the hourly parts when an hour has passed since the last run (the first tick runs them). */
export async function valueTick(ctx: ServiceContext, mem: ValueMemory, everyMs = VALUE_TICK_MS): Promise<boolean> {
  const now = ctx.clock.now().getTime();
  if (mem.lastRunMs !== null && now - mem.lastRunMs < everyMs && now >= mem.lastRunMs) return false;
  mem.lastRunMs = now;
  await step(ctx, 'owner-notice', () => sendOwnerNotice(ctx));
  await step(ctx, 'merged-sweep', () => reconcileMerged(ctx));
  await step(ctx, 'baseline-pr', () => openBaselinePr(ctx));
  await step(ctx, 'note-pr', () => openNotePr(ctx));
  return true;
}

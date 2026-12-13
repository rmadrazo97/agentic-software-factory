// V1 plan, items 1 and 8: what the worker's last try of each queued run ended in, shared by the worker
// (which holds the run) and `status` (which says why it waits). The log cannot say it: a refusal that
// repeats is logged once, and a hold with no reason to show writes no row.
//
// Kept in memory, one per service (keyed by its `Store`): a restart loses it together with the holds
// (`releaseClaims`), and the worker's first round after it fills it again.
import { START_REFUSED_HOLD_MS, type StartCheck } from '@asf/api';
import type { ServiceContext } from '../context.js';

export interface Refusal {
  check: StartCheck;
  rules: string[];
}

/**
 * How long past its hold a refusal still counts, so the reason stays while the run is tried again. The
 * next try may have to wait for the hold of a run ahead of it, and for a round of checks.
 */
export const REFUSAL_GRACE_MS = START_REFUSED_HOLD_MS + 10_000;

export class Refusals {
  private readonly holds = new Map<string, { until: number; refusal: Refusal | null }>();

  /** A try ended in a hold until `until`. `refusal` null: held, with no reason that can be shown. */
  hold(runId: string, until: Date, refusal: Refusal | null): void {
    this.holds.set(runId, { until: until.getTime(), refusal });
  }

  /** The run is held no more: it starts, or waits for the budget. */
  end(runId: string): void {
    this.holds.delete(runId);
  }

  /** Whether a claim that ends at `end` is the hold set here, and not a lease. */
  isHold(runId: string, end: Date): boolean {
    return this.holds.get(runId)?.until === end.getTime();
  }

  /** Why the run's last try was refused; null: no reason, or no try since the hold and its grace. */
  current(runId: string, now: Date): Refusal | null {
    const h = this.holds.get(runId);
    return h && h.until + REFUSAL_GRACE_MS > now.getTime() ? h.refusal : null;
  }

  /** Drops what no longer counts. */
  prune(now: Date): void {
    for (const [id, h] of this.holds) if (h.until + REFUSAL_GRACE_MS <= now.getTime()) this.holds.delete(id);
  }
}

const byStore = new WeakMap<object, Refusals>();

/** The service's refusals (one per `ctx.store`, so the worker and `status` share them). */
export function refusalsOf(ctx: Pick<ServiceContext, 'store'>): Refusals {
  let r = byStore.get(ctx.store);
  if (r === undefined) {
    r = new Refusals();
    byStore.set(ctx.store, r);
  }
  return r;
}

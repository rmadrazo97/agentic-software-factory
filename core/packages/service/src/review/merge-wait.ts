// What the poller last saw of an approved change's merge. `status` may not read the forge, and the log has
// no field for either fact, so they are kept in memory: after a restart the next poll says them again.
import type { Run } from '@asf/api';
import type { ServiceContext } from '../context.js';

type Ctx = { store: Pick<ServiceContext['store'], 'getRun'> };

export interface MergeWait {
  headSha: string;
  /** The merge waits only for a running check. */
  checking: boolean;
  /**
   * Why the last try was refused `not-mergeable`: the change conflicts, or GitHub's own rules. Null or
   * absent: it was not refused, or no longer is.
   */
  refusal?: 'conflict' | 'rules' | null;
}

const byStore = new WeakMap<object, Map<string, MergeWait>>();

/** One map per `ctx.store`, by run ID. */
function waitsOf(ctx: Ctx): Map<string, MergeWait> {
  const m = byStore.get(ctx.store) ?? new Map<string, MergeWait>();
  byStore.set(ctx.store, m);
  return m;
}

/** Adds to what is known of this head; a new head starts over. */
export function noteMergeWait(
  ctx: Ctx,
  run: Pick<Run, 'id'>,
  headSha: string,
  seen: Partial<Omit<MergeWait, 'headSha'>>,
): void {
  const was = waitsOf(ctx).get(run.id);
  waitsOf(ctx).set(run.id, { checking: false, ...(was?.headSha === headSha ? was : {}), headSha, ...seen });
}

export function mergeWaitOf(ctx: Ctx, run: Pick<Run, 'id' | 'headSha'>): MergeWait | null {
  const w = waitsOf(ctx).get(run.id);
  return w && w.headSha === run.headSha ? w : null;
}

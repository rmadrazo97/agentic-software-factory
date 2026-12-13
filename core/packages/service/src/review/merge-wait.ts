// What an approved change waits for, as the poller last saw it. `status` may not read the forge, and the
// wait writes no row (nothing is refused), so it is kept in memory: a restart only says less for one poll.
import type { Run } from '@asf/api';
import type { ServiceContext } from '../context.js';

const byStore = new WeakMap<object, Map<string, string>>();

/** Run ID to the head whose merge waits only for a running check (one map per `ctx.store`). */
function waitsOf(ctx: Pick<ServiceContext, 'store'>): Map<string, string> {
  const m = byStore.get(ctx.store) ?? new Map<string, string>();
  byStore.set(ctx.store, m);
  return m;
}

export function noteCheckWait(ctx: Pick<ServiceContext, 'store'>, run: Pick<Run, 'id'>, headSha: string | null): void {
  if (headSha === null) waitsOf(ctx).delete(run.id);
  else waitsOf(ctx).set(run.id, headSha);
}

export function waitsForCheck(ctx: Pick<ServiceContext, 'store'>, run: Pick<Run, 'id' | 'headSha'>): boolean {
  return run.headSha !== null && waitsOf(ctx).get(run.id) === run.headSha;
}

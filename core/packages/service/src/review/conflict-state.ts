// AU-12: what a run's log says about its conflict fixes (`conflict.ts`): steps used, and the head
// last handed to a person. Store reads only, so the needs-you answer can import it.
import type { Run, StoreQueries } from '@asf/api';

type Ctx = { store: Pick<StoreQueries, 'listLog'> };
type LatestCtx = { store: Pick<StoreQueries, 'latestRunLog'> };

/** What the run's log says about conflicts: steps used, and the head last handed to a person. */
export async function conflictState(ctx: Ctx, runId: string): Promise<{ used: number; handedHead: string | null }> {
  let used = 0;
  let handedHead: string | null = null;
  let afterId: number | undefined;
  for (;;) {
    const page = await ctx.store.listLog({ runId, ...(afterId !== undefined ? { afterId } : {}), limit: 1000 });
    for (const e of page) {
      if (e.event === 'fix.started' && e.data.cause === 'conflict') used += 1;
      else if (e.event === 'fix.lost' && e.data.cause === 'conflict') used = Math.max(0, used - 1);
      else if (e.event === 'conflict.needs_you') handedHead = e.data.headSha;
    }
    if (page.length < 1000) return { used, handedHead };
    afterId = page[page.length - 1]?.id;
  }
}

/**
 * Whether the run's pull request is handed to a person for a conflict on its current head. One row, not
 * the whole log: every `status` asks it for each waiting run.
 */
export async function conflictNeedsYou(ctx: LatestCtx, run: Run): Promise<boolean> {
  if (run.headSha === null) return false;
  const row = await ctx.store.latestRunLog({ runId: run.id, event: 'conflict.needs_you' });
  return row?.event === 'conflict.needs_you' && row.data.headSha === run.headSha;
}

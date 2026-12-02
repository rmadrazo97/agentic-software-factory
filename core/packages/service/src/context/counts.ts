// v1.x CUR, the counts half (plan-v1.x §4 "CUR"; context "The numbers"; CUR-1; wave 2 wiring). The
// per-path numbers the curator's step input may hold, gathered from what the service already keeps:
// - merged and rejected: the app's ended items whose pull request changed a context path (the
//   forge's file list of that pull request), with their review rounds (runs after the first);
// - failed checks: never read here *(ours: the check names of a failed run are not kept per path;
//   recorded open in the wave notes)*, so the count is zero;
// - commits behind: the staleness count (`stale.ts`).
// A private item (an agent raise marked private) is left out whole, before anything of it is read
// (CUR-1). Rows carry numbers and codes only; no title, text or name is read.
import type { ContextCountEvent, EffectiveConfig, Repo } from '@asf/api';
import type { ServiceContext } from '../context.js';
import { looksLikeContext } from './stale.js';

/** Ended items read per run at most (the newest first). */
export const CURATOR_MAX_ITEMS = 100;

export type CountsDeps = Pick<ServiceContext, 'store' | 'forge' | 'log'>;

/** The count events of one app's ended items (merged, rejected), numbers and paths only. */
export async function itemCountEvents(
  ctx: CountsDeps,
  config: Pick<EffectiveConfig, 'apps'>,
  app: string,
): Promise<ContextCountEvent[]> {
  const repo: Repo | undefined = Object.hasOwn(config.apps, app) ? config.apps[app]?.repo : undefined;
  if (!repo) return [];
  const items = (await ctx.store.listWorkItems({ states: ['merged', 'cancelled'], app, limit: CURATOR_MAX_ITEMS }))
    // CUR-1: a private item is never counted, nor read further.
    .filter((i) => i.raise?.private !== true)
    .slice(0, CURATOR_MAX_ITEMS);
  const out: ContextCountEvent[] = [];
  for (const item of items) {
    const runs = await ctx.store.listRuns({ workItemId: item.id });
    const withPr = runs.filter((r) => r.prNumber !== null);
    const last = withPr[withPr.length - 1];
    if (!last || last.prNumber === null) continue;
    let files: string[];
    try {
      files = (await ctx.forge.getPR(repo, last.prNumber)).files;
    } catch {
      ctx.log.warn('curator.pr_unreadable', { app });
      continue;
    }
    const rounds = Math.max(0, runs.length - 1);
    const kind = item.state === 'merged' ? 'merged' : 'rejected';
    for (const path of files.filter(looksLikeContext)) out.push({ path, kind, private: false, rounds });
  }
  return out;
}

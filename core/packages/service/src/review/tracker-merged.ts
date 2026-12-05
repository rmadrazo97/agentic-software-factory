// "Merged" at merge (plan-v0.8 3.2 "Statuses", inv-73): once a run's pull request is merged and
// recorded, the service marks the item "Merged" in the tracker and links the pull request. It
// never completes, closes or reopens an item: the release step does (3.3), from "Merged" only.
// Only tracker items are marked: an `ASF-n` item with no tracker ID has nothing to mark.
//
// The tracker call is outside the merge's transaction (the forge's merged state is the record). A
// call that fails is not retried in line: `reconcileMerged` (the review module's hourly sweep)
// finds recent merges whose tracker item still reads `open` and marks them again ('already' is
// an answer, not an error), so a tracker outage delays the label and loses nothing.
import type { Repo, WorkItem } from '@asf/api';
import { TrackerError } from '@asf/seams';
import type { ServiceContext } from '../context.js';
import { prUrl } from '../intake/common.js';
import { errorName } from './steps.js';

/** How far back the sweep looks for merges whose item is not marked yet *(ours)*. */
export const MERGED_SWEEP_DAYS = 14;
/** At most this many items per `facts` call *(ours: one page of the adapter's batch)*. */
const FACTS_BATCH = 50;
const DAY_MS = 86_400_000;

export type MarkMergedResult = 'set' | 'already' | 'closed' | 'not-tracked' | 'failed';

export type MergedDeps = Pick<ServiceContext, 'tracker' | 'log'> & {
  store?: Pick<ServiceContext['store'], 'itemRef'>;
  /** Whole-release review Q-L: `deploy.tracker.updates: detailed` adds the status diagram. */
  config?: Pick<ServiceContext['config'], 'deploy'>;
};

/**
 * The key the tracker knows the item by (correctness review 7): a mapped Ring 0 item keeps `ASF-n`
 * in the service and is `<prefix>-<n>` in the tracker (`ItemRef.trackerKey`); any other is its key.
 */
export async function trackerKeyOf(store: MergedDeps['store'], item: Pick<WorkItem, 'key'>): Promise<string> {
  if (!store) return item.key;
  try {
    return (await store.itemRef(item.key))?.trackerKey ?? item.key;
  } catch {
    return item.key;
  }
}

/** Marks one merged item "Merged" with its pull request's link. Never throws. */
export async function markMerged(
  ctx: MergedDeps,
  item: Pick<WorkItem, 'key' | 'trackerId'>,
  repo: Repo,
  prNumber: number,
): Promise<MarkMergedResult> {
  if (item.trackerId === undefined || item.trackerId === null) return 'not-tracked';
  try {
    const key = await trackerKeyOf(ctx.store, item);
    // Q-L: the fixed-shape status diagram, folded, in `detailed` only (the call is as before otherwise).
    const r =
      ctx.config?.deploy?.tracker?.updates === 'detailed'
        ? await ctx.tracker.setMerged(key, prUrl(repo, prNumber), { diagram: true })
        : await ctx.tracker.setMerged(key, prUrl(repo, prNumber));
    if (r === 'closed') ctx.log.info('tracker.merged_item_closed', { key: item.key });
    return r;
  } catch (err) {
    ctx.log.warn('tracker.set_merged_failed', {
      key: item.key,
      code: err instanceof TrackerError ? err.code : errorName(err),
    });
    return 'failed';
  }
}

/**
 * The retry sweep: every run merged in the last `MERGED_SWEEP_DAYS` (its `merge.decision` row
 * with `merged: true`) whose item is a tracker item that still reads `open` is marked again.
 * Returns how many were marked now. A tracker that cannot answer `facts` leaves the rest for the
 * next sweep.
 */
export async function reconcileMerged(
  ctx: Pick<ServiceContext, 'tracker' | 'log' | 'store' | 'clock' | 'factory'>,
): Promise<number> {
  const config = ctx.factory.current();
  if (!config) return 0;
  const now = ctx.clock.now();
  const rows = await ctx.store.digestRows({
    from: new Date(now.getTime() - MERGED_SWEEP_DAYS * DAY_MS),
    to: new Date(now.getTime() + 1),
    events: ['merge.decision'],
    limit: 5000,
  });
  const merged = new Map<string, { item: WorkItem; repo: Repo; prNumber: number }>();
  for (const r of rows) {
    if (r.event !== 'merge.decision' || !r.data.merged || r.runId === null) continue;
    const run = await ctx.store.getRun(r.runId);
    if (!run || run.prNumber === null) continue;
    const repo = config.apps[run.app]?.repo;
    const item = await ctx.store.getWorkItem(run.workItemId);
    if (!repo || !item || item.trackerId === undefined || item.trackerId === null) continue;
    // By the tracker's key: `facts` answers in it (a Ring 0 item's is not its `ASF-n` key).
    merged.set(await trackerKeyOf(ctx.store, item), { item, repo, prNumber: run.prNumber });
  }
  let marked = 0;
  const keys = [...merged.keys()];
  for (let i = 0; i < keys.length; i += FACTS_BATCH) {
    let facts: Awaited<ReturnType<ServiceContext['tracker']['facts']>>;
    try {
      facts = await ctx.tracker.facts(keys.slice(i, i + FACTS_BATCH));
    } catch (err) {
      ctx.log.warn('tracker.merged_sweep_unreadable', {
        code: err instanceof TrackerError ? err.code : errorName(err),
      });
      return marked;
    }
    for (const f of facts) {
      const m = merged.get(f.key);
      if (!m || f.status !== 'open') continue;
      if ((await markMerged(ctx, m.item, m.repo, m.prNumber)) === 'set') marked += 1;
    }
  }
  return marked;
}

// Inbox `history`: finished requests, the most recently finished first, a page at a time. Read only.
// `expired` is a request cancelled because nobody accepted it in time (reason `expired`), and
// `taken-back` a merged one whose change an undo took out again: both are read from the stored
// state, so a filter on them may scan more rows than it returns. The scan stops after
// `HISTORY_SCAN_MAX` rows; `next` then still says where to go on, so a page can hold fewer rows
// than `limit` while more exist. A full page always has a `next`, which may lead to an empty page.
import {
  type ActionInput,
  type ActionOutput,
  ApiError,
  HISTORY_LIMIT_DEFAULT,
  HISTORY_STATES,
  type HistoryRow,
  type HistoryState,
  type ItemState,
  type WorkItem,
} from '@asf/api';
import type { Caller, ServiceContext } from '../context.js';
import { takenBackBy } from '../undo/taken-back.js';
import { mayShowBrief, prUrl } from './status.js';

/** The most stored rows one page reads. */
export const HISTORY_SCAN_MAX = 1000;
const BATCH = 200;

/** The stored item state each history state is read from. */
const STORED: Readonly<Record<HistoryState, ItemState>> = {
  merged: 'merged',
  'taken-back': 'merged',
  cancelled: 'cancelled',
  expired: 'cancelled',
  failed: 'failed',
};

export async function history(
  ctx: ServiceContext,
  input: ActionInput<'history'>,
  caller: Pick<Caller, 'door'>,
): Promise<ActionOutput<'history'>> {
  const config = ctx.factory.current();
  if (input.app !== undefined && config && !Object.hasOwn(config.apps, input.app)) {
    throw new ApiError('not-found', 'unknown app', 'unknown-app');
  }
  const want = new Set<HistoryState>(input.states ?? HISTORY_STATES);
  const states = [...new Set([...want].map((s) => STORED[s]))];
  const limit = input.limit ?? HISTORY_LIMIT_DEFAULT;
  // As `status`: an agent item's brief title only on the CLI and the console (review F4).
  const agentBriefs = caller.door === 'cli' || caller.door === 'console';
  const gone = states.includes('merged') ? takenBackBy(await ctx.store.mergedUndos()) : new Map<string, string>();

  const picked: { item: WorkItem; state: HistoryState }[] = [];
  const page = async (next: string | null): Promise<ActionOutput<'history'>> => {
    // One query for the page's step costs, never one per row.
    const cost =
      picked.length > 0 ? await ctx.store.reportedCostByItem(picked.map((p) => p.item.id)) : new Map<string, number>();
    const items: HistoryRow[] = [];
    for (const { item, state } of picked) items.push(await row(ctx, item, state, gone, agentBriefs, cost));
    return { items, next };
  };
  let before = input.before;
  let scanned = 0;
  while (scanned < HISTORY_SCAN_MAX) {
    const batch = await ctx.store.listFinishedItems({
      states,
      ...(input.app !== undefined ? { app: input.app } : {}),
      ...(before !== undefined ? { before } : {}),
      limit: Math.min(BATCH, HISTORY_SCAN_MAX - scanned),
    });
    for (const { item, cursor } of batch) {
      scanned += 1;
      before = cursor;
      const state = stateOf(item, gone);
      if (!want.has(state)) continue;
      picked.push({ item, state });
      if (picked.length === limit) return page(cursor);
    }
    if (batch.length < BATCH) return page(null);
  }
  return page(before ?? null);
}

function stateOf(item: WorkItem, gone: ReadonlyMap<string, string>): HistoryState {
  if (item.state === 'merged') return gone.has(item.key) ? 'taken-back' : 'merged';
  if (item.state === 'cancelled') return item.reason === 'expired' ? 'expired' : 'cancelled';
  return 'failed';
}

async function row(
  ctx: ServiceContext,
  item: WorkItem,
  state: HistoryState,
  gone: ReadonlyMap<string, string>,
  agentBriefs: boolean,
  cost: ReadonlyMap<string, number>,
): Promise<HistoryRow> {
  const [run, latest, moved] = await Promise.all([
    ctx.store.listRuns({ workItemId: item.id, limit: 1 }).then((r) => r[0] ?? null),
    mayShowBrief(item, agentBriefs) ? ctx.store.getLatestBrief(item.id) : Promise.resolve(null),
    ctx.store.latestItemLog({ workItemId: item.id, event: 'item.transition' }),
  ]);
  // v0.4 §3.4 step 3: a redacted brief has no title.
  const brief = latest?.redactedAt ? null : latest;
  const repo = ctx.factory.current()?.apps[item.app]?.repo ?? null;
  const by = gone.get(item.key);
  return {
    key: item.key,
    app: item.app,
    title: brief?.body.title ?? null,
    state,
    reason: item.reason ?? run?.reason ?? null,
    actor: moved?.actor ?? null,
    at: item.updatedAt.toISOString(),
    prUrl: run?.prNumber && repo ? prUrl(repo, run.prNumber) : null,
    ...(state === 'taken-back' && by ? { takenBackBy: by } : {}),
    runId: run?.id ?? null,
    origin: item.origin ?? 'person',
    reportedCostUsd: cost.get(item.id) ?? null,
  };
}

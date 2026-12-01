// Agent-raised items in intake (plan-v0.5 3.1 step 5, 3.3; inv-38, 40, 41). An agent item is a
// `work_items` row with `origin = 'agent'` and no requester until a person accepts its brief on
// the CLI (the accepter becomes requester, once). Intake triages it only once its evidence check
// has set `evidence`; before accept it is shown only as a `raised` row (checked, undecided,
// public) or as a count, never by title or text: those are raised text, which is data.
import { type RaisedItemView, UNDECIDED_ITEM_STATES, type WorkItem } from '@asf/api';
import { needsYouRaised, type RaisedNeedsYou } from '@asf/raise';
import type { ServiceContext } from '../context.js';

/** An agent's item (an absent `origin` is a record from before v0.5: a person's). */
export function isAgentItem(item: Pick<WorkItem, 'origin'>): boolean {
  return item.origin === 'agent';
}

/**
 * An agent item no person has accepted yet: no requester. Such an item has no title anyone chose
 * to read, so no brief row, hand-over title or post carries its brief (inv-41).
 */
export function isUnacceptedAgentItem(item: Pick<WorkItem, 'origin' | 'requesterId'>): boolean {
  return isAgentItem(item) && item.requesterId === null;
}

/** v0.8 (3.2): an item the tracker holds (a door's `create`, the poll, an event, an exported item). */
export function isTrackerItem(item: Pick<WorkItem, 'trackerId'>): boolean {
  return typeof item.trackerId === 'string';
}

/** v0.8 (3.6): an `sre` event item, opened by the service from fixed fields. */
export function isEventItem(item: Pick<WorkItem, 'eventKind'>): boolean {
  return item.eventKind != null;
}

/** v0.8 (inv-71): the hand-over and row title of a gated item no member accepted yet (fixed service text). */
export const GATED_HANDOVER_TITLE = 'Filed by a non-member: read the brief on the CLI before you accept';

/**
 * v0.8 (inv-71): a gated item no member has accepted yet (no requester). Like an unaccepted agent
 * item, its brief title is a model's reading of a stranger's text: hand-overs show a fixed title.
 */
export function isUnacceptedGatedItem(item: Pick<WorkItem, 'gated' | 'requesterId'>): boolean {
  return item.gated === true && item.requesterId === null;
}

/**
 * Whether triage may run for this item (3.1 step 5; invariant 1). A person's item: only the
 * configured owner's. An agent item: only before accept, with its raise columns, and only once
 * the evidence check has set the label (`checked` or `unverified`); while it is NULL the item waits.
 */
export function mayTriage(
  item: Pick<WorkItem, 'origin' | 'requesterId' | 'raise' | 'trackerId' | 'eventKind'>,
  ownerId: number,
): boolean {
  // v0.8 (3.2, inv-71): a polled tracker item is triaged whoever filed it (a gated one gets triage
  // only); an event item has the service's own brief and is never triaged (3.6). A door's item
  // (V8-14: it names its requester's forge ID) keeps invariant 1: only the configured owner's.
  if (isTrackerItem(item)) {
    if (isEventItem(item)) return false;
    return item.requesterId === null || item.requesterId === ownerId;
  }
  if (!isAgentItem(item)) return item.requesterId === ownerId;
  return item.requesterId === null && item.raise != null && item.raise.evidence !== null;
}

/**
 * Whether the configured owner may accept this item's brief: their own item, or an agent item
 * (its raise columns present) that nobody has accepted yet or that they accepted before.
 */
export function mayAccept(
  item: Pick<WorkItem, 'origin' | 'requesterId' | 'raise' | 'trackerId' | 'eventKind'>,
  ownerId: number,
): boolean {
  // v0.8 (3.2, 3.6): nobody accepts an event item's brief; a tracker item's brief is accepted by a
  // member (the configured owner on this door), who becomes its requester once when it has none
  // (a gated item: this accept is what lets its run start, inv-71).
  if (isEventItem(item)) return false;
  if (isTrackerItem(item) && !isAgentItem(item)) return item.requesterId === null || item.requesterId === ownerId;
  if (!isAgentItem(item)) return item.requesterId === ownerId;
  if (item.raise == null) return false;
  return item.requesterId === null || item.requesterId === ownerId;
}

/**
 * Whether an unaccepted agent item may appear in a `needsYou` row at all (inv-40): public, with
 * checked evidence. Anything else is a count. A person's or an accepted item is not limited here.
 */
export function mayShowRow(item: Pick<WorkItem, 'origin' | 'requesterId' | 'raise'>): boolean {
  if (!isUnacceptedAgentItem(item)) return true;
  return item.raise != null && !item.raise.private && item.raise.evidence === 'checked';
}

/** The item as the raise module's renderers read it; null for a person's item or a broken row. */
export function raisedView(item: WorkItem): RaisedItemView | null {
  if (!isAgentItem(item) || item.raise == null) return null;
  const r = item.raise;
  return {
    itemId: item.id,
    key: item.key,
    app: item.app,
    raisedBy: r.raisedBy,
    raisedRunId: r.raisedRunId,
    private: r.private,
    state: item.state,
    evidence: r.evidence,
    occurrences: r.occurrences,
    createdAt: item.createdAt,
    closeReason: r.closeReason,
    closedAt: r.closedAt,
    accepted: item.requesterId !== null,
  };
}

/**
 * The `raised` rows and counts of `needsYou` (§5 `actions.ts`): undecided agent items of `app`
 * (all apps when absent; an unaccepted `failed` one included, review F1), read with the item list.
 * At most `NEEDS_YOU_RAISED_MAX` rows, most occurrences first; unverified, pending and private
 * items are counts only.
 */
export async function raisedNeedsYou(
  ctx: Pick<ServiceContext, 'store'>,
  app: string | undefined,
): Promise<RaisedNeedsYou> {
  // Review F1: `failed` too; `needsYouRaised` counts an unaccepted one (its triage failed) as undecided.
  const states = [...UNDECIDED_ITEM_STATES, 'failed' as const];
  const items = await ctx.store.listWorkItems({ states, ...(app ? { app } : {}), limit: 1000 });
  const views: RaisedItemView[] = [];
  for (const item of items) {
    const v = raisedView(item);
    if (v) views.push(v);
  }
  return needsYouRaised(views);
}

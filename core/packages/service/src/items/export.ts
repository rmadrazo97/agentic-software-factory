// Ring 0's migration into the tracker (plan-v0.8 3.2, owner call 8; `factory-admin tracker export`).
// One tracker issue per open item, then the mapping: the item's `work_items` row keeps its old key
// and gains the issue's tracker ID, so `ASF-n` stays readable (the adapter's `legacyKeys` takes the
// printed `old new` lines). Closed items are not exported: they stay as text-free rows.
//
// Rules: an item that already has a tracker ID is skipped, so a second run exports only what the
// first did not reach. An agent-raised item nobody accepted, and any private raised item, is never
// exported (its text is raised text: data no person chose to publish; inv-40, inv-41). The text that
// goes to the tracker is what the service stored and masked (the request text, else the brief); a
// fixed line otherwise. A failure stops the run at that item and says which keys moved.
// V8-14: the export runs before the `request_text_out` migration (which refuses until it has) and
// reads through `exportCandidates`, which works on the schema before and after it: before, the
// stored request text goes to the tracker; after, there is none and the brief or the fixed line goes.
import { type ExportCandidate, type ItemState, maskLine, STEP_LIMITS, type Store } from '@asf/api';
import type { Tracker } from '@asf/seams';
import { requestTitle } from '../intake/request.js';

/** Items the export moves: every state that is not closed (`merged`, `failed`, `cancelled`). */
export const EXPORT_STATES: readonly ItemState[] = ['created', 'triaged', 'queued', 'running', 'in_review'];

export type ExportStore = Pick<Store, 'exportCandidates' | 'getLatestBrief'>;

/**
 * Writes one mapping: the item `workItemId` (old key `legacyKey`) is the tracker item `key` with
 * `trackerId`. Set once (the database keeps `tracker_id` one-way). The store query is request
 * V8-4 §2; until it exists the command refuses before it creates anything.
 */
export type MapLegacyItem = (i: {
  workItemId: string;
  legacyKey: string;
  key: string;
  trackerId: string;
}) => Promise<void>;

export interface ExportReport {
  /** `old new` per item moved, in order. */
  moved: { legacyKey: string; key: string }[];
  /** Items left out: already in the tracker, or raised text nobody chose to publish. */
  skipped: { alreadyInTracker: number; raised: number };
  /** The item the run stopped at (its issue may exist without a mapping: `orphan`), if any. */
  stopped: { legacyKey: string; orphan: string | null } | null;
}

/** The fixed body of an item whose text is gone (expired or never stored). */
export const EXPORT_FIXED_BODY =
  'Exported from the factory. The request text had expired; the accepted brief is in the run log.';

async function itemText(store: ExportStore, item: ExportCandidate): Promise<{ title: string; body: string }> {
  const request = item.requestText;
  const brief = await store.getLatestBrief(item.workItemId);
  const fromBrief = brief && !brief.redactedAt ? brief.body : null;
  const title = fromBrief ? maskLine(fromBrief.title, STEP_LIMITS.title) : null;
  if (request !== null && request.trim() !== '') {
    return { title: title ?? requestTitle(request), body: request };
  }
  if (fromBrief) {
    const lines = [fromBrief.intent, '', ...fromBrief.acceptance.map((a, n) => `${n + 1}. ${a}`)];
    return { title: title ?? `Factory item ${item.key}`, body: lines.join('\n') };
  }
  return { title: `Factory item ${item.key}`, body: EXPORT_FIXED_BODY };
}

/** Exports every open Ring 0 item; idempotent across runs (see the file comment). */
export async function exportOpenItems(
  deps: { store: ExportStore; tracker: Pick<Tracker, 'create'> },
  mapItem: MapLegacyItem,
  o: { dryRun?: boolean } = {},
): Promise<ExportReport> {
  const report: ExportReport = { moved: [], skipped: { alreadyInTracker: 0, raised: 0 }, stopped: null };
  // Oldest first, so issue numbers follow the old order.
  const items = await deps.store.exportCandidates(EXPORT_STATES);
  for (const item of items) {
    if (typeof item.trackerId === 'string') {
      report.skipped.alreadyInTracker += 1;
      continue;
    }
    if (item.private || (item.origin === 'agent' && item.requesterId === null)) {
      report.skipped.raised += 1;
      continue;
    }
    if (o.dryRun) {
      report.moved.push({ legacyKey: item.key, key: '(dry run)' });
      continue;
    }
    let orphan: string | null = null;
    try {
      const { title, body } = await itemText(deps.store, item);
      const facts = await deps.tracker.create({ kind: 'request', app: item.app, title, body });
      orphan = facts.key;
      await mapItem({ workItemId: item.workItemId, legacyKey: item.key, key: facts.key, trackerId: facts.trackerId });
      report.moved.push({ legacyKey: item.key, key: facts.key });
    } catch {
      report.stopped = { legacyKey: item.key, orphan };
      return report;
    }
  }
  return report;
}

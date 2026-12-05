// AU-2 (docs/poc/plan-autonomy.md §3; proposed decision 87): the Postgres `TrackerUpdateStore` over
// `tracker_updates` (`20261209000000002_tracker_updates.sql`) and `item_follow_ups`
// (`…03_follow_ups.sql`). Claims only: the item, a kind and a short ref, or a comment's source and
// forge ID. No comment text is ever stored (inv-70). Both tables stay empty while AU-2 is off.
import {
  FOLLOW_UP_SOURCES,
  type FollowUpLink,
  type FollowUpSource,
  TRACKER_UPDATE_KINDS,
  type TrackerUpdateKind,
  type TrackerUpdateStore,
} from '@asf/api';
import type { Db } from './db.js';
import { StoreInputError } from './errors.js';
import { isUuid } from './items.js';

const REF_RE = /^[a-z0-9][a-z0-9:-]{0,63}$/;

function checkUpdate(i: { workItemId: string; kind: TrackerUpdateKind; ref: string }): void {
  if (!isUuid(i.workItemId)) throw new StoreInputError('tracker', 'not an item ID');
  if (!(TRACKER_UPDATE_KINDS as readonly string[]).includes(i.kind))
    throw new StoreInputError('tracker', 'update kind');
  if (typeof i.ref !== 'string' || !REF_RE.test(i.ref)) throw new StoreInputError('tracker', 'update ref');
}

function checkSource(source: FollowUpSource, sourceId: number): void {
  if (!(FOLLOW_UP_SOURCES as readonly string[]).includes(source)) throw new StoreInputError('tracker', 'source');
  if (!Number.isSafeInteger(sourceId) || sourceId <= 0) throw new StoreInputError('tracker', 'source ID');
}

type LinkRow = { source: string; source_id: string; parent_work_item_id: string; work_item_id: string | null };

function linkOf(r: LinkRow): FollowUpLink {
  return {
    source: r.source as FollowUpSource,
    sourceId: Number(r.source_id),
    parentWorkItemId: String(r.parent_work_item_id),
    workItemId: r.work_item_id === null ? null : String(r.work_item_id),
  };
}

export function trackerUpdateStore(db: Db): TrackerUpdateStore {
  return {
    async claimUpdate(i) {
      checkUpdate(i);
      const rows = await db.query<{ kind: string }>(
        `INSERT INTO tracker_updates (work_item_id, kind, ref, posted_at) VALUES ($1, $2, $3, $4)
         ON CONFLICT DO NOTHING RETURNING kind`,
        [i.workItemId, i.kind, i.ref, i.at],
      );
      return rows.length === 1;
    },
    async releaseUpdate(i) {
      checkUpdate(i);
      await db.query('DELETE FROM tracker_updates WHERE work_item_id = $1 AND kind = $2 AND ref = $3', [
        i.workItemId,
        i.kind,
        i.ref,
      ]);
    },
    // AU fixes S-L3
    async updateClaimedAt(i) {
      checkUpdate(i);
      const rows = await db.query<{ posted_at: Date }>(
        'SELECT posted_at FROM tracker_updates WHERE work_item_id = $1 AND kind = $2 AND ref = $3',
        [i.workItemId, i.kind, i.ref],
      );
      return rows[0] ? new Date(rows[0].posted_at) : null;
    },
    // Whole-release review Q-L
    async firstUpdateAt() {
      const rows = await db.query<{ at: Date | null }>(
        `SELECT min(posted_at) AS at FROM tracker_updates WHERE kind <> 'answer' AND ref NOT LIKE 'reply-%'`,
      );
      const at = rows[0]?.at;
      return at ? new Date(at) : null;
    },
    async claimFollowUp(i) {
      checkSource(i.source, i.sourceId);
      if (!isUuid(i.parentWorkItemId)) throw new StoreInputError('tracker', 'not an item ID');
      const rows = await db.query<{ source: string }>(
        `INSERT INTO item_follow_ups (source, source_id, parent_work_item_id, created_at) VALUES ($1, $2, $3, $4)
         ON CONFLICT DO NOTHING RETURNING source`,
        [i.source, i.sourceId, i.parentWorkItemId, i.at],
      );
      return rows.length === 1;
    },
    async setFollowUpItem(i) {
      checkSource(i.source, i.sourceId);
      if (!isUuid(i.workItemId)) throw new StoreInputError('tracker', 'not an item ID');
      const rows = await db.query<{ source: string }>(
        `UPDATE item_follow_ups SET work_item_id = $3 WHERE source = $1 AND source_id = $2 RETURNING source`,
        [i.source, i.sourceId, i.workItemId],
      );
      if (rows.length !== 1) throw new StoreInputError('tracker', 'no such follow-up claim');
    },
    async releaseFollowUp(i) {
      checkSource(i.source, i.sourceId);
      await db.query('DELETE FROM item_follow_ups WHERE source = $1 AND source_id = $2 AND work_item_id IS NULL', [
        i.source,
        i.sourceId,
      ]);
    },
    async followUpOf(workItemId) {
      if (!isUuid(workItemId)) return null;
      const rows = await db.query<LinkRow>(
        'SELECT source, source_id, parent_work_item_id, work_item_id FROM item_follow_ups WHERE work_item_id = $1',
        [workItemId],
      );
      return rows[0] ? linkOf(rows[0]) : null;
    },
    async followUpBySource(source, sourceId) {
      checkSource(source, sourceId);
      const rows = await db.query<LinkRow>(
        'SELECT source, source_id, parent_work_item_id, work_item_id FROM item_follow_ups WHERE source = $1 AND source_id = $2',
        [source, sourceId],
      );
      return rows[0] ? linkOf(rows[0]) : null;
    },
  };
}

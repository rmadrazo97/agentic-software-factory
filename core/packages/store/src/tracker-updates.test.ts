// AU-2 (plan-autonomy §3, §4.5, §4.6): the Postgres `TrackerUpdateStore`. A status comment is claimed
// once per item, kind and ref (a second claim is refused, a released one can be claimed again); one
// follow-up per comment or review, idempotent; the follow-up item is set once and a made follow-up is
// never given back or deleted; no text column exists. Needs Postgres (DATABASE_URL, or
// `scripts/dev-pg.sh run -- …`).
import type { TrackerUpdateStore } from '@asf/api';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openStore, type PgStore } from './store.js';
import { baseUrl, type TestDb, templateDatabase, withAdmin } from './testing/db.js';

let template: Awaited<ReturnType<typeof templateDatabase>> | undefined;
const AT = new Date('2026-12-05T10:00:00Z');

describe.skipIf(!baseUrl)('tracker update store: postgres only', () => {
  let db: TestDb;
  let store: PgStore;
  let t: TrackerUpdateStore;

  async function item(n: number): Promise<string> {
    const { ref } = await store.putItemRef({
      key: `GH-${n}`,
      trackerId: String(500 + n),
      app: 'web',
      gated: false,
      eventKind: null,
      requester: null,
      actor: 'service',
    });
    return ref.workItemId;
  }

  beforeEach(async () => {
    template ??= await templateDatabase('au2');
    db = await template.clone();
    store = await openStore({ databaseUrl: db.url, poolMax: 4 });
    t = store.trackerUpdates;
  });
  afterEach(async () => {
    await store.close();
    await db.drop();
  });
  afterAll(async () => template?.drop());

  it('both tables are empty on a fresh install and hold no text column (X-1, inv-70)', async () => {
    await withAdmin(db.url, async (c) => {
      for (const table of ['tracker_updates', 'item_follow_ups']) {
        expect((await c.query(`SELECT count(*)::int AS n FROM ${table}`)).rows[0]?.n).toBe(0);
        const cols = await c.query<{ column_name: string }>(
          'SELECT column_name FROM information_schema.columns WHERE table_name = $1',
          [table],
        );
        for (const { column_name } of cols.rows) expect(column_name).not.toMatch(/text|body|title|login/);
      }
    });
  });

  // Whole-release review Q-L: the status sweep's start mark.
  it('firstUpdateAt: the earliest status claim; answers and replies do not count; none: null', async () => {
    const t1 = t.firstUpdateAt?.bind(t);
    expect(t1).toBeDefined();
    if (!t1) return;
    expect(await t1()).toBeNull();
    const w = await item(9);
    const early = new Date(AT.getTime() - 3_600_000);
    await t.claimUpdate({ workItemId: w, kind: 'answer', ref: 'c-1', at: new Date(AT.getTime() - 7_200_000) });
    await t.claimUpdate({ workItemId: w, kind: 'needs-you', ref: 'reply-approve:aaaaaaaaaaaa', at: early });
    expect(await t1()).toBeNull();
    await t.claimUpdate({ workItemId: w, kind: 'pr-opened', ref: 'pr-1', at: AT });
    await t.claimUpdate({ workItemId: w, kind: 'picked-up', ref: 'v1', at: new Date(AT.getTime() + 60_000) });
    expect(await t1()).toEqual(AT);
  });

  it('a status comment is claimed once; a released claim can be claimed again', async () => {
    const w = await item(1);
    const u = { workItemId: w, kind: 'pr-opened' as const, ref: 'pr-7', at: AT };
    expect(await t.claimUpdate(u)).toBe(true);
    expect(await t.claimUpdate(u)).toBe(false);
    expect(await t.claimUpdate({ ...u, ref: 'pr-8' })).toBe(true);
    await t.releaseUpdate(u);
    expect(await t.claimUpdate(u)).toBe(true);
  });

  // AU fixes S-L3: a tracker accept binds to the time its draft's "picked up" comment was claimed.
  it('reads when a status comment was claimed; null when it was not (or was given back)', async () => {
    const w = await item(1);
    const u = { workItemId: w, kind: 'picked-up' as const, ref: 'v2' };
    expect(await t.updateClaimedAt(u)).toBeNull();
    expect(await t.claimUpdate({ ...u, at: AT })).toBe(true);
    expect((await t.updateClaimedAt(u))?.getTime()).toBe(AT.getTime());
    expect(await t.updateClaimedAt({ ...u, ref: 'v1' })).toBeNull();
    await t.releaseUpdate(u);
    expect(await t.updateClaimedAt(u)).toBeNull();
    await expect(t.updateClaimedAt({ ...u, ref: 'Has Space' })).rejects.toThrow();
  });

  it('refuses a malformed ref, kind or item ID before any write', async () => {
    const w = await item(1);
    await expect(t.claimUpdate({ workItemId: w, kind: 'accepted', ref: 'Has Space', at: AT })).rejects.toThrow();
    await expect(t.claimUpdate({ workItemId: w, kind: 'shipped' as never, ref: 'v1', at: AT })).rejects.toThrow();
    await expect(t.claimUpdate({ workItemId: 'GH-1', kind: 'accepted', ref: 'v1', at: AT })).rejects.toThrow();
  });

  it('one follow-up per comment, across claims; the item is set once and kept', async () => {
    const parent = await item(1);
    const child = await item(2);
    const other = await item(3);
    const c = { source: 'issue' as const, sourceId: 9_001, parentWorkItemId: parent, at: AT };
    expect(await t.claimFollowUp(c)).toBe(true);
    expect(await t.claimFollowUp(c)).toBe(false);
    // The same ID from another source is another comment.
    expect(await t.claimFollowUp({ ...c, source: 'pr' })).toBe(true);
    expect(await t.followUpBySource('issue', 9_001)).toEqual({
      source: 'issue',
      sourceId: 9_001,
      parentWorkItemId: parent,
      workItemId: null,
    });
    await t.setFollowUpItem({ source: 'issue', sourceId: 9_001, workItemId: child });
    expect(await t.followUpOf(child)).toMatchObject({ parentWorkItemId: parent, source: 'issue', sourceId: 9_001 });
    expect(await t.followUpOf(parent)).toBeNull();
    // Set once: another item is refused by the trigger; a made follow-up is never given back.
    await expect(t.setFollowUpItem({ source: 'issue', sourceId: 9_001, workItemId: other })).rejects.toThrow();
    await t.releaseFollowUp({ source: 'issue', sourceId: 9_001 });
    expect((await t.followUpBySource('issue', 9_001))?.workItemId).toBe(child);
    await expect(
      withAdmin(db.url, (cl) => cl.query("DELETE FROM item_follow_ups WHERE source = 'issue'")),
    ).rejects.toThrow(/kept/);
  });

  it('a claim with no item may be given back and claimed again', async () => {
    const parent = await item(1);
    const c = { source: 'review' as const, sourceId: 42, parentWorkItemId: parent, at: AT };
    expect(await t.claimFollowUp(c)).toBe(true);
    await t.releaseFollowUp(c);
    expect(await t.followUpBySource('review', 42)).toBeNull();
    expect(await t.claimFollowUp(c)).toBe(true);
  });

  it('a follow-up cannot be its own parent', async () => {
    const parent = await item(1);
    await t.claimFollowUp({ source: 'pr', sourceId: 5, parentWorkItemId: parent, at: AT });
    await expect(t.setFollowUpItem({ source: 'pr', sourceId: 5, workItemId: parent })).rejects.toThrow();
  });
});

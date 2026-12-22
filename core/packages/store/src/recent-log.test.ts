// SA-4: `recentLog` on Postgres: the newest rows by ID, a window bounded before the event filter,
// and the limit (security & access spec §5.1, §7).
import type { LogEntryInput, LogEventName, Store } from '@asf/api';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { baseUrl, freshDatabase, type TestDb } from './testing/db.js';

const PAUSED: LogEntryInput = {
  event: 'factory.paused',
  data: { killLive: false },
  workItemId: null,
  runId: null,
  stepId: null,
  decision: 'ok',
  reason: null,
  actor: 'owner:7@cli',
};
const RESUMED: LogEntryInput = { ...PAUSED, event: 'factory.resumed', data: {} };

describe.skipIf(!baseUrl)('recentLog', () => {
  let db: TestDb;
  let s: Store;
  /** In insert order: paused, resumed, paused, resumed, paused (the window test adds five more). */
  const ids: number[] = [];

  beforeAll(async () => {
    db = await freshDatabase('recentlog');
    s = await db.store();
    for (const e of [PAUSED, RESUMED, PAUSED, RESUMED, PAUSED]) ids.push(await s.appendLog(e));
  }, 60_000);

  afterAll(async () => {
    await db?.drop();
  });

  it('answers the matching rows newest first, by ID', async () => {
    const rows = await s.recentLog({ events: ['factory.paused'] });
    expect(rows.map((r) => r.id)).toEqual([ids[4], ids[2], ids[0]]);
    expect(rows[0]).toMatchObject({ ...PAUSED, id: ids[4] });
    expect(rows[0]?.at).toBeInstanceOf(Date);
    const both = await s.recentLog({ events: ['factory.resumed', 'factory.paused'] });
    expect(both.map((r) => r.id)).toEqual([...ids].reverse());
  });

  it('stops at the limit, keeping the newest', async () => {
    const rows = await s.recentLog({ events: ['factory.paused', 'factory.resumed'], limit: 2 });
    expect(rows.map((r) => r.id)).toEqual([ids[4], ids[3]]);
  });

  it('looks only at the newest `window` rows, before the filter', async () => {
    // The window holds the 3 newest rows: paused, resumed, paused (ids 2..4).
    expect((await s.recentLog({ events: ['factory.paused'], window: 3 })).map((r) => r.id)).toEqual([ids[4], ids[2]]);
    expect((await s.recentLog({ events: ['factory.resumed'], window: 1 })).map((r) => r.id)).toEqual([]);
    // Newer rows of another event push the matching ones out, even though the limit is not reached.
    for (let i = 0; i < 5; i++) await s.appendLog({ ...RESUMED, actor: 'service' });
    expect(await s.recentLog({ events: ['factory.paused'], window: 5, limit: 100 })).toEqual([]);
    expect((await s.recentLog({ events: ['factory.paused'], window: 6 })).map((r) => r.id)).toEqual([ids[4]]);
    // The default window covers the whole of this small log.
    expect((await s.recentLog({ events: ['factory.paused'] })).map((r) => r.id)).toEqual([ids[4], ids[2], ids[0]]);
  });

  it('clamps window and limit to at least one row', async () => {
    const newest = await s.appendLog({ ...RESUMED, actor: 'owner:8@cli' });
    const rows = await s.recentLog({ events: ['factory.resumed'], window: 0, limit: 0 });
    expect(rows.map((r) => r.id)).toEqual([newest]);
  });

  it('answers [] for no events and refuses an unknown event or a count that is not a number', async () => {
    expect(await s.recentLog({ events: [] })).toEqual([]);
    await expect(s.recentLog({ events: ['harness.said' as LogEventName] })).rejects.toMatchObject({
      name: 'StoreInputError',
      code: 'log-entry',
    });
    await expect(s.recentLog({ events: ['factory.paused'], limit: Number.NaN })).rejects.toMatchObject({
      name: 'StoreInputError',
    });
  });
});

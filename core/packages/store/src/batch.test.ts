// AU-12 (#22): the digest's batched reads answer as the one-ID reads would, for many IDs at once.
import type { Store } from '@asf/api';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BATCH_IDS_MAX } from './batch.js';
import { baseUrl, freshDatabase, queuedRun, type TestDb } from './testing/db.js';

describe.skipIf(!baseUrl)('batched reads (AU-12)', () => {
  let db: TestDb;
  let s: Store;
  beforeAll(async () => {
    db = await freshDatabase('batch');
    s = await db.store();
  });
  afterAll(async () => {
    await db?.drop();
  });

  it('getRuns and getWorkItems: the rows getRun and getWorkItem return; unknown and malformed IDs left out', async () => {
    const a = await queuedRun(s);
    const b = await queuedRun(s);
    const gone = '00000000-0000-4000-8000-000000000000';
    const runs = await s.getRuns([a.run.id, b.run.id, a.run.id, gone, 'not-a-uuid']);
    expect(runs.sort((x, y) => x.id.localeCompare(y.id))).toEqual(
      [await s.getRun(a.run.id), await s.getRun(b.run.id)].sort((x, y) => (x?.id ?? '').localeCompare(y?.id ?? '')),
    );
    const items = await s.getWorkItems([b.item.id, gone, 'x']);
    expect(items).toEqual([await s.getWorkItem(b.item.id)]);
    expect(await s.getRuns([])).toEqual([]);
    await expect(s.getRuns(Array.from({ length: BATCH_IDS_MAX + 1 }, () => gone))).rejects.toThrow();
  });

  it('listLogMany: each ID’s first rows as listLog returns them, ascending by id', async () => {
    const a = await queuedRun(s);
    const b = await queuedRun(s);
    for (const r of [a, b]) {
      for (let i = 0; i < 3; i += 1) {
        await s.appendLog({
          event: 'factory.resumed',
          data: {},
          workItemId: r.item.id,
          runId: r.run.id,
          stepId: null,
          decision: 'ok',
          reason: null,
          actor: 'service',
        });
      }
    }
    for (const limit of [2, 1000]) {
      const byItem = await s.listLogMany({ workItemIds: [a.item.id, b.item.id], limit });
      const one = [
        ...(await s.listLog({ workItemId: a.item.id, limit })),
        ...(await s.listLog({ workItemId: b.item.id, limit })),
      ].sort((x, y) => x.id - y.id);
      expect(byItem).toEqual(one);
      const byRun = await s.listLogMany({ runIds: [b.run.id, 'nope'], limit });
      expect(byRun).toEqual(await s.listLog({ runId: b.run.id, limit }));
    }
    await expect(s.listLogMany({})).rejects.toThrow(/exactly one/);
    await expect(s.listLogMany({ workItemIds: [], runIds: [] })).rejects.toThrow(/exactly one/);
  });
});

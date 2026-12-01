// `factory-admin tracker export` on the real store (V8-1's `mapLegacyItem`): a Ring 0 item keeps its
// `ASF-n` key and gains the issue's tracker ID; a rerun exports nothing; the poll then sees the new
// issue as the item it already holds (no second row).
import { FakeTracker } from '@asf/seams/fakes';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ADMIN_EXIT, type AdminDeps } from '../admin-command.js';
import {
  effectiveConfig,
  freshDatabase,
  hasDatabase,
  OWNER,
  RecordingLogger,
  type TestDb,
} from '../intake/testing/harness.js';
import { storeMapLegacyItem, trackerExportCommand } from './admin.js';
import { pollTrackerItems } from './poll.js';
import { TablePeople } from './testing/memory.js';

describe.skipIf(!hasDatabase)('tracker export on Postgres', () => {
  let db: TestDb;
  beforeAll(async () => {
    db = await freshDatabase('export');
  });
  afterAll(async () => db.drop());

  it('maps Ring 0 items once; the poll records no second row', async () => {
    const store = db.store;
    expect(storeMapLegacyItem(store)).not.toBeNull();
    // A Ring 0 item as the database holds it (`ASF-n`, no tracker ID). V8-14: no store method makes
    // one, and its request text is gone after the removal (the store's migration test exports
    // before it, with the text).
    const c = new pg.Client({ connectionString: db.url });
    await c.connect();
    const id = await c
      .query<{ id: string }>(`INSERT INTO work_items (app, requester_id) VALUES ('web', $1) RETURNING id`, [OWNER.id])
      .finally(() => c.end());
    const made = await store.getWorkItem(String(id.rows[0]?.id));
    if (!made) throw new Error('no item');
    const tracker = new FakeTracker();
    const deps = { store, tracker } as unknown as AdminDeps;
    // Correctness review 8: the export runs only while the factory is paused (no poll races it).
    await store.setPaused({ paused: true, reason: 'tracker-export', killLive: false, actor: 'service' });
    const r = await trackerExportCommand.run(['export'], deps);
    expect(r.code).toBe(ADMIN_EXIT.ok);
    expect(r.out.split('\n')[0]).toBe(`${made.key} GH-1`);
    const after = await store.getWorkItemByKey(made.key);
    expect(after?.trackerId).toBe('100001');
    expect((await store.itemRef('GH-1'))?.key).toBe(made.key);

    const again = await trackerExportCommand.run(['export'], deps);
    expect(again.out).toContain('exported 0; already in the tracker 1');
    expect(tracker.written.filter((w) => w.op === 'create')).toHaveLength(1);

    const report = await pollTrackerItems({
      tracker,
      store,
      people: new TablePeople(),
      log: new RecordingLogger(),
      factory: { current: () => effectiveConfig({ web: { owner: 'owner', name: 'web' } }) },
    } as unknown as Parameters<typeof pollTrackerItems>[0]);
    expect(report).toMatchObject({ seen: 1, recorded: 0, gated: 0 });
  });
});

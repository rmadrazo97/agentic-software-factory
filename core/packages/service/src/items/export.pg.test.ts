// `factory-admin tracker export` on the real store (V8-1's `mapLegacyItem`): a Ring 0 item keeps its
// `ASF-n` key and gains the issue's tracker ID; a rerun exports nothing; the poll then sees the new
// issue as the item it already holds (no second row).
import { FakeTracker } from '@asf/seams/fakes';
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
    const made = await store.createWorkItem({
      app: 'web',
      requesterId: OWNER.id,
      requesterLogin: OWNER.login,
      maskedRequestText: 'Add dark mode',
      textExpiresAt: new Date(Date.now() + 86_400_000),
      actor: 'service',
    });
    const tracker = new FakeTracker();
    const deps = { store, tracker } as unknown as AdminDeps;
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

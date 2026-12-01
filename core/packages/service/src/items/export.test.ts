// `factory-admin tracker export` (3.2, owner call 8): one issue per open item, the mapping, a rerun
// that exports only what is left, and raised text that never leaves. Output holds keys and counts.
import type { Brief, WorkItem } from '@asf/api';
import { FakeTracker } from '@asf/seams/fakes';
import { describe, expect, it } from 'vitest';
import { ADMIN_EXIT, type AdminDeps } from '../admin-command.js';
import { storeMapLegacyItem, trackerExportCommand } from './admin.js';
import { EXPORT_FIXED_BODY, exportOpenItems, type MapLegacyItem } from './export.js';
import { MemoryItems } from './testing/memory.js';

let n = 0;
function item(key: string, state: WorkItem['state'], extra: Partial<WorkItem> = {}): WorkItem {
  n += 1;
  return {
    id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
    key,
    app: 'web',
    requesterId: 1001,
    state,
    route: null,
    reason: null,
    parentId: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...extra,
  };
}

function setup() {
  const store = new MemoryItems();
  const tracker = new FakeTracker();
  const mapped: Parameters<MapLegacyItem>[0][] = [];
  const mapItem: MapLegacyItem = async (m) => {
    mapped.push(m);
    const it = store.items.find((w) => w.id === m.workItemId);
    if (it) it.trackerId = m.trackerId;
  };
  return { store, tracker, mapped, mapItem };
}

describe('exportOpenItems', () => {
  it('open items move oldest first with their stored text; closed and raised ones stay', async () => {
    const s = setup();
    s.store.items.push(
      item('ASF-1', 'created'),
      item('ASF-2', 'triaged'),
      item('ASF-3', 'merged'),
      item('ASF-4', 'failed'),
      item('ASF-5', 'created', { origin: 'agent', requesterId: null }),
      item('ASF-6', 'queued', { raise: { private: true } as WorkItem['raise'] }),
      item('ASF-7', 'running'),
    );
    const brief2 = {
      body: {
        route: 'brief',
        title: 'Fix the footer',
        intent: 'Footer overlaps.',
        acceptance: ['No overlap'],
        questions: [],
      },
    };
    s.store.briefs.set(s.store.items[1]?.id as string, brief2 as unknown as Brief);
    // Ring 0's stored request text (the export runs before V8-14's removal).
    s.store.requestTexts.set(s.store.items[0]?.id as string, 'Add a dark mode\nwith a toggle');
    const r = await exportOpenItems(s, s.mapItem);
    expect(r.moved).toEqual([
      { legacyKey: 'ASF-1', key: 'GH-1' },
      { legacyKey: 'ASF-2', key: 'GH-2' },
      { legacyKey: 'ASF-7', key: 'GH-3' },
    ]);
    expect(r.skipped).toEqual({ alreadyInTracker: 0, raised: 2 });
    expect(r.stopped).toBeNull();
    const texts = s.tracker.written.filter((w) => w.op === 'create').map((w) => w.text);
    expect(texts[0]).toBe('Add a dark mode\nAdd a dark mode\nwith a toggle');
    expect(texts[1]).toBe('Fix the footer\nFooter overlaps.\n\n1. No overlap');
    expect(texts[2]).toBe(`Factory item ASF-7\n${EXPORT_FIXED_BODY}`);
    expect(s.mapped.map((m) => m.legacyKey)).toEqual(['ASF-1', 'ASF-2', 'ASF-7']);
  });

  it('a rerun exports only what is left (idempotent)', async () => {
    const s = setup();
    s.store.items.push(item('ASF-1', 'created'), item('ASF-2', 'created'));
    await exportOpenItems(s, s.mapItem);
    const again = await exportOpenItems(s, s.mapItem);
    expect(again.moved).toEqual([]);
    expect(again.skipped.alreadyInTracker).toBe(2);
    expect(s.tracker.written.filter((w) => w.op === 'create')).toHaveLength(2);
  });

  it('a failed mapping stops the run and names the orphan issue', async () => {
    const s = setup();
    s.store.items.push(item('ASF-1', 'created'), item('ASF-2', 'created'));
    const r = await exportOpenItems(s, async () => {
      throw new Error('db down');
    });
    expect(r.moved).toEqual([]);
    expect(r.stopped).toEqual({ legacyKey: 'ASF-1', orphan: 'GH-1' });
    expect(s.tracker.written.filter((w) => w.op === 'create')).toHaveLength(1);
  });

  it('a dry run creates nothing', async () => {
    const s = setup();
    s.store.items.push(item('ASF-1', 'created'));
    const r = await exportOpenItems(s, s.mapItem, { dryRun: true });
    expect(r.moved).toEqual([{ legacyKey: 'ASF-1', key: '(dry run)' }]);
    expect(s.tracker.written).toEqual([]);
  });
});

describe('trackerExportCommand', () => {
  function deps(store: object, tracker: FakeTracker): AdminDeps {
    return { store, tracker } as unknown as AdminDeps;
  }

  it('refuses before creating anything while the store cannot write the mapping', async () => {
    const s = setup();
    s.store.items.push(item('ASF-1', 'created'));
    expect(storeMapLegacyItem(deps(s.store, s.tracker).store)).toBeNull();
    const r = await trackerExportCommand.run(['export'], deps(s.store, s.tracker));
    expect(r.code).toBe(ADMIN_EXIT.notBuilt);
    expect(s.tracker.written).toEqual([]);
    const dry = await trackerExportCommand.run(['export', '--dry-run'], deps(s.store, s.tracker));
    expect(dry.code).toBe(ADMIN_EXIT.ok);
    expect(dry.out).toContain('ASF-1 (dry run)');
  });

  it('with the store query: exports and prints `old new` lines and counts only', async () => {
    const s = setup();
    s.store.items.push(item('ASF-1', 'created'));
    s.store.requestTexts.set(s.store.items[0]?.id as string, 'secret-ish request words');
    const store = Object.assign(s.store, { mapLegacyItem: s.mapItem, getFactoryState: async () => ({ paused: true }) });
    const r = await trackerExportCommand.run(['export'], deps(store, s.tracker));
    expect(r.code).toBe(ADMIN_EXIT.ok);
    expect(r.out.split('\n')).toEqual(['ASF-1 GH-1', 'exported 1; already in the tracker 0; raised, not exported 0']);
    expect(r.out).not.toContain('request words');
  });

  it('correctness review 8: refuses unless the factory is paused (no poll can race the mapping)', async () => {
    const s = setup();
    s.store.items.push(item('ASF-1', 'created'));
    const store = Object.assign(s.store, {
      mapLegacyItem: s.mapItem,
      getFactoryState: async () => ({ paused: false }),
    });
    const r = await trackerExportCommand.run(['export'], deps(store, s.tracker));
    expect(r).toEqual({
      code: ADMIN_EXIT.usage,
      out: 'tracker export: pause the factory first (factory pause), then export, then factory resume',
    });
    expect(s.tracker.written).toEqual([]);
  });

  it('bad usage', async () => {
    const s = setup();
    for (const args of [[], ['import'], ['export', '--force'], ['export', '--dry-run', 'x']]) {
      expect((await trackerExportCommand.run(args, deps(s.store, s.tracker))).code).toBe(ADMIN_EXIT.usage);
    }
  });
});

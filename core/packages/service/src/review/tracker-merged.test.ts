// V8-6, plan-v0.8 3.2 "Statuses" (inv-73's service side): merge sets "Merged" with the pull
// request's link; the service never completes, closes or reopens an item; an `ASF-n` item has no
// tracker item to mark; a tracker outage loses nothing (the sweep marks it later).
import type { Repo, Run, RunLogEntry, WorkItem } from '@asf/api';
import { FakeTracker } from '@asf/seams/fakes';
import { describe, expect, it } from 'vitest';
import type { ServiceContext } from '../context.js';
import { markMerged, reconcileMerged } from './tracker-merged.js';

const REPO: Repo = { owner: 'acme', name: 'shop' };
const log = { info: () => {}, warn: () => {}, error: () => {} };

function filed(t: FakeTracker): string {
  return t.fileAs({ kind: 'person', forgeId: 7 }, { title: 'Add export', body: 'please' });
}

describe('markMerged', () => {
  it('marks a tracker item "Merged" with the pull request link, once', async () => {
    const t = new FakeTracker();
    const key = filed(t);
    expect(await markMerged({ tracker: t, log }, { key, trackerId: '1' }, REPO, 12)).toBe('set');
    expect((await t.facts([key]))[0]).toMatchObject({ status: 'merged', completedAt: null });
    expect(t.written.filter((w) => w.op === 'comment').map((w) => w.text)).toEqual([
      'Merged in pull request https://github.com/acme/shop/pull/12.',
    ]);
    expect(await markMerged({ tracker: t, log }, { key, trackerId: '1' }, REPO, 12)).toBe('already');
  });

  it('never completes or reopens: a completed item stays completed ("closed")', async () => {
    const t = new FakeTracker();
    const key = filed(t);
    t.complete(key);
    expect(await markMerged({ tracker: t, log }, { key, trackerId: '1' }, REPO, 12)).toBe('closed');
    expect((await t.facts([key]))[0]?.status).toBe('completed');
    expect(t.written.filter((w) => w.op !== 'create')).toEqual([]);
  });

  it('an ASF-n item with no tracker ID is not marked (no call)', async () => {
    const t = new FakeTracker();
    const before = t.written.length;
    expect(await markMerged({ tracker: t, log }, { key: 'ASF-3', trackerId: null }, REPO, 12)).toBe('not-tracked');
    expect(await markMerged({ tracker: t, log }, { key: 'ASF-3' }, REPO, 12)).toBe('not-tracked');
    expect(t.written.length).toBe(before);
  });

  it('a tracker that fails is "failed", never thrown (the merge stands)', async () => {
    const tracker = { setMerged: () => Promise.reject(new Error('down')) } as unknown as ServiceContext['tracker'];
    expect(await markMerged({ tracker, log }, { key: 'GH-1', trackerId: '1' }, REPO, 12)).toBe('failed');
  });
});

describe('reconcileMerged: the sweep after a tracker outage', () => {
  function world(t: FakeTracker, keys: string[]) {
    const items: WorkItem[] = keys.map(
      (key, i) => ({ id: `w${i}`, key, app: 'shop', trackerId: String(i + 1) }) as WorkItem,
    );
    items.push({ id: 'legacy', key: 'ASF-9', app: 'shop', trackerId: null } as unknown as WorkItem);
    const runs = items.map((it, i) => ({ id: `r${i}`, app: 'shop', workItemId: it.id, prNumber: 20 + i }) as Run);
    const rows = runs.map(
      (r, i) =>
        ({
          id: i + 1,
          at: new Date(),
          event: 'merge.decision',
          data: { tier: 'full-review', merged: true, check: 'merged', mergeSha: null },
          runId: r.id,
          workItemId: r.workItemId,
        }) as unknown as RunLogEntry,
    );
    return {
      tracker: t,
      log,
      clock: { now: () => new Date() },
      factory: { current: () => ({ apps: { shop: { repo: REPO } } }) },
      store: {
        digestRows: async () => rows,
        getRun: async (id: string) => runs.find((r) => r.id === id) ?? null,
        getWorkItem: async (id: string) => items.find((i) => i.id === id) ?? null,
      },
    } as unknown as Parameters<typeof reconcileMerged>[0];
  }

  it('marks merged items still open, leaves marked and completed ones, skips ASF-n items', async () => {
    const t = new FakeTracker();
    const [a, b, c] = [filed(t), filed(t), filed(t)] as [string, string, string];
    await t.setMerged(b, 'https://github.com/acme/shop/pull/21');
    t.complete(c);
    expect(await reconcileMerged(world(t, [a, b, c]))).toBe(1);
    const facts = await t.facts([a, b, c]);
    expect(facts.map((f) => f.status)).toEqual(['merged', 'merged', 'completed']);
    expect(await reconcileMerged(world(t, [a, b, c]))).toBe(0);
  });
});

// v1.x CUR-1 (wave 2 wiring): the curator's counts are numbers per context path, from the app's
// ended items' pull requests. A private item is left out whole, before its pull request is read; a
// non-context file is never counted; a forge fault skips the item (nothing guessed).
import type { Run, WorkItem } from '@asf/api';
import { describe, expect, it } from 'vitest';
import { itemCountEvents } from './counts.js';

const quiet = { info() {}, warn() {}, error() {} };

function item(n: number, state: WorkItem['state'], priv = false): WorkItem {
  return {
    id: `00000000-0000-4000-8000-00000000000${n}`,
    key: `GH-${n}`,
    app: 'my-app',
    requesterId: 1,
    state,
    route: null,
    reason: null,
    parentId: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...(priv ? { origin: 'agent' as const, raise: { private: true } as WorkItem['raise'] } : {}),
  };
}

describe('curator counts (CUR-1)', () => {
  it('merged and rejected per context path, rounds from extra runs; private items and other files never', async () => {
    const items = [item(1, 'merged'), item(2, 'cancelled'), item(3, 'merged', true), item(4, 'merged')];
    const prRead: number[] = [];
    const ctx = {
      store: {
        listWorkItems: async () => items,
        listRuns: async ({ workItemId }: { workItemId: string }) => {
          const n = Number(workItemId.slice(-1));
          const runs = [{ prNumber: n }, ...(n === 1 ? [{ prNumber: n }] : [])];
          return runs as unknown as Run[];
        },
      },
      forge: {
        getPR: async (_r: unknown, n: number) => {
          prRead.push(n);
          if (n === 4) throw new Error('forge down');
          return { files: n === 1 ? ['AGENTS.md', 'src/a.ts'] : ['services/api/context/db.md', 'context.md'] };
        },
      },
      log: quiet,
    } as never;
    const events = await itemCountEvents(
      ctx,
      { apps: { 'my-app': { repo: { owner: 'o', name: 'r' } } } } as never,
      'my-app',
    );
    expect(events).toEqual([
      { path: 'AGENTS.md', kind: 'merged', private: false, rounds: 1 },
      { path: 'services/api/context/db.md', kind: 'rejected', private: false, rounds: 0 },
    ]);
    // The private item's pull request was never read.
    expect(prRead).not.toContain(3);
    // Numbers, paths and codes only.
    for (const e of events) expect(Object.keys(e).sort()).toEqual(['kind', 'path', 'private', 'rounds']);
  });

  it('an app with no repo counts nothing', async () => {
    expect(await itemCountEvents({} as never, { apps: {} } as never, 'none')).toEqual([]);
  });
});

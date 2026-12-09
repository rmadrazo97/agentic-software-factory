// Issue #12: `failRun` passes the failing check to the store's move (the `run.transition` row's
// `check`), and passes none when the caller names none. A stub store: no database needed.
import type { Run, RunMove, Store, WorkItem } from '@asf/api';
import { describe, expect, it } from 'vitest';
import { failRun } from './outcome.js';

function stubStore(): { store: Store; moves: RunMove[] } {
  const moves: RunMove[] = [];
  const run = { id: 'r1', workItemId: 'i1', state: 'running' } as unknown as Run;
  const item = { id: 'i1', state: 'running' } as unknown as WorkItem;
  const store = {
    getRun: async () => run,
    getWorkItem: async () => item,
    moveRun: async (_id: string, m: RunMove) => {
      moves.push(m);
      return { ...run, state: m.to } as Run;
    },
  } as unknown as Store;
  return { store, moves };
}

describe('issue #12: failRun names the check', () => {
  it('passes the check with the reason', async () => {
    const { store, moves } = stubStore();
    await failRun({ store }, 'r1', 'harness', { check: 'no-change' });
    expect(moves).toHaveLength(1);
    expect(moves[0]).toMatchObject({ to: 'failed', reason: 'harness', check: 'no-change', actor: 'service' });
  });

  it('names none when the caller names none', async () => {
    const { store, moves } = stubStore();
    await failRun({ store }, 'r1', 'limit');
    expect(moves[0]).toMatchObject({ to: 'failed', reason: 'limit', actor: 'service' });
    expect(moves[0]).not.toHaveProperty('check');
  });
});

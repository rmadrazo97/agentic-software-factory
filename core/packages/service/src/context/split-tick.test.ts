// Context pull request split (docs/context/context-pr-split.md, WP4; criterion 2, inv-X-2): the tick
// loads the pass only when a run's split has not finished, and with nothing held it makes no forge
// call. A store and a forge that record every call; the pass module replaced by a spy.
import { contextRunBranch, type RunLogEntry } from '@asf/api';
import { describe, expect, it, vi } from 'vitest';
import { effectiveConfig } from '../review/testing/context.js';
import { contextSplitTick, newSplitTickMemory, SPLIT_PASS_EVERY_MS } from './split-tick.js';

const loaded = vi.hoisted(() => ({ count: 0, passes: 0 }));
vi.mock('./split-pass.js', () => {
  loaded.count += 1;
  return {
    newSplitPassMemory: () => ({ codePr: new Map(), handChecked: new Map(), moved: new Map(), closedOurs: new Map() }),
    contextSplitPass: async () => {
      loaded.passes += 1;
    },
  };
});

const RUN = '00000000-0000-4000-8000-000000000001';
const NOW = new Date('2026-12-22T10:00:00Z');

function world(rows: RunLogEntry[], on: boolean) {
  const forgeCalls: string[] = [];
  const forge = new Proxy(
    {},
    {
      get: (_t, p) => {
        forgeCalls.push(String(p));
        return async () => {
          throw new Error('no forge call expected');
        };
      },
    },
  );
  const base = effectiveConfig({ owner: 'acme', name: 'shop' }, 'a'.repeat(40));
  const config = { ...base, policy: { ...base.policy, ...(on ? { context: { autoMerge: true } } : {}) } };
  let now = NOW;
  const ctx = {
    store: { digestRows: async () => rows },
    forge,
    log: { info: () => undefined, warn: () => undefined, error: () => undefined },
    clock: { now: () => now },
    factory: { current: () => config },
  } as unknown as Parameters<typeof contextSplitTick>[0];
  return {
    ctx,
    forgeCalls,
    advance: (ms: number) => {
      now = new Date(now.getTime() + ms);
    },
  };
}

const heldRow = {
  id: 1,
  at: NOW,
  workItemId: null,
  runId: RUN,
  stepId: null,
  reason: null,
  actor: 'service',
  decision: 'info',
  event: 'context.held',
  data: { branch: contextRunBranch('ABC-1', RUN), headSha: 'a'.repeat(40), codeHeadSha: 'b'.repeat(40) },
} as RunLogEntry;

describe('the split tick (criterion 2, inv-X-2)', () => {
  it('off and never split, or on with nothing held: the pass is never loaded and no forge call is made', async () => {
    for (const on of [false, true]) {
      const w = world([], on);
      await contextSplitTick(w.ctx, newSplitTickMemory());
      expect(w.forgeCalls).toEqual([]);
    }
    expect(loaded.count).toBe(0);
  });

  it('a run with unfinished held notes loads the pass, even with the setting off, at most every 5 minutes', async () => {
    const w = world([heldRow], false);
    const mem = newSplitTickMemory();
    await contextSplitTick(w.ctx, mem);
    expect(loaded.count).toBe(1);
    expect(loaded.passes).toBe(1);
    w.advance(SPLIT_PASS_EVERY_MS - 1);
    await contextSplitTick(w.ctx, mem);
    expect(loaded.passes).toBe(1);
    w.advance(1);
    await contextSplitTick(w.ctx, mem);
    expect(loaded.passes).toBe(2);
  });
});

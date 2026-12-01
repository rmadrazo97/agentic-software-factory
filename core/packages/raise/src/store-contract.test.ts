// The store contract on the in-memory reference, and proof that the contract has teeth: a store
// that skips RAISE_LOCK and the unique backstops fails the concurrency cases.
import { describe, expect, it } from 'vitest';
import { raiseOnce, raiseStoreContract } from './contract/index.js';
import { MemoryRaiseStore } from './testing/memory-store.js';

let runSeq = 0;
function memEnv(store = new MemoryRaiseStore()) {
  return {
    store,
    async newRun() {
      runSeq += 1;
      return `aaaaaaaa-0000-4000-8000-${runSeq.toString(16).padStart(12, '0')}`;
    },
    async moveItem(key: string, state: Parameters<MemoryRaiseStore['moveItem']>[1], o?: { accepted?: boolean }) {
      store.moveItem(key, state, o);
    },
    async addPersonItem(app: string, now: Date) {
      return store.addPersonItem(app, now);
    },
    async events() {
      return store.log.map((r) => ({ event: r.event, data: r.data }));
    },
    async cleanup() {},
  };
}

raiseStoreContract('memory reference', async () => memEnv());

describe('the contract catches a store without RAISE_LOCK', () => {
  it('concurrent raises at the day cap: an unlocked store admits too many', async () => {
    const env = memEnv(new MemoryRaiseStore({ lock: false, backstops: false }));
    const runs = await Promise.all(Array.from({ length: 10 }, () => env.newRun()));
    const out = await Promise.all(
      runs.map((r, i) => raiseOnce(env.store, { runId: r, key: `k${i}`, caps: { perDay: 2, open: 100 } })),
    );
    expect(out.filter((o) => 'admitted' in o).length).toBeGreaterThan(2);
  });

  it('the unique backstops alone still stop a second admission from one run', async () => {
    const env = memEnv(new MemoryRaiseStore({ lock: false, backstops: true }));
    const r = await env.newRun();
    const out = await Promise.all(
      Array.from({ length: 5 }, (_, i) =>
        raiseOnce(env.store, { runId: r, key: `k${i}`, caps: { perDay: 9, open: 9 } }),
      ),
    );
    expect(out.filter((o) => 'admitted' in o)).toHaveLength(1);
  });
});

describe('one-way flags (the database trigger, mirrored)', () => {
  it('private never goes true to false', async () => {
    const env = memEnv();
    const a = await raiseOnce(env.store, { runId: await env.newRun(), key: 'k', private: true });
    const key = 'key' in a ? a.key : '';
    expect(() => env.store.setPrivate(key, false)).toThrow();
    expect(() => env.store.setPrivate(key, true)).not.toThrow();
  });
});

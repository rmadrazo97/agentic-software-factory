// AU-12 (#22): the digest's read layers change how often and when the store and forge are read,
// never what a read answers or how a failed read fails.
import type { ItemFacts } from '@asf/api';
import { describe, expect, it } from 'vitest';
import { batchingStore, createForgeCache, limiter } from './digest-reads.js';

const settle = () => new Promise((r) => setImmediate(r));

describe('digest forge cache (AU-12)', () => {
  function forge() {
    const calls: string[] = [];
    let fail = false;
    return {
      calls,
      fail: (v: boolean) => {
        fail = v;
      },
      f: {
        async mirror(r: { name: string }) {
          calls.push(`mirror:${r.name}`);
          return { gitDir: `/m/${r.name}` };
        },
        async defaultBranch(r: { name: string }) {
          calls.push(`defaultBranch:${r.name}`);
          return { name: 'main', sha: `sha-${calls.length}` };
        },
        async checks(_r: unknown, head: string) {
          calls.push(`checks:${head}`);
          if (fail) throw new Error('down');
          return [];
        },
        async push() {
          calls.push('push');
        },
      },
    };
  }

  it('remembers reads for the window (from the build’s start), never a failure, and passes other calls through', async () => {
    const g = forge();
    const cache = createForgeCache({ ttlMs: 1000 });
    const t0 = new Date('2026-12-05T10:00:00Z');
    const b1 = cache.forBuild(g.f, t0);
    await Promise.all([b1.checks({}, 'h1'), b1.checks({}, 'h1'), b1.checks({}, 'h2')]);
    expect(g.calls).toEqual(['checks:h1', 'checks:h2']);
    await cache.forBuild(g.f, new Date(t0.getTime() + 999)).checks({}, 'h1');
    expect(g.calls).toHaveLength(2);
    await cache.forBuild(g.f, new Date(t0.getTime() + 3000)).checks({}, 'h1');
    expect(g.calls).toHaveLength(3);
    // A failed read is not remembered: the next build reads again.
    g.fail(true);
    await expect(cache.forBuild(g.f, t0).checks({}, 'h3')).rejects.toThrow('down');
    g.fail(false);
    await cache.forBuild(g.f, t0).checks({}, 'h3');
    expect(g.calls.filter((c) => c === 'checks:h3')).toHaveLength(2);
    // Not a read: never remembered.
    await b1.push();
    await b1.push();
    expect(g.calls.filter((c) => c === 'push')).toHaveLength(2);
  });

  it('a late read is answered from memory once more; when the read behind it fails, the next build fails closed', async () => {
    const g = forge();
    const cache = createForgeCache({ ttlMs: 1000 });
    const at = (ms: number) => new Date(Date.parse('2026-12-05T10:00:00Z') + ms);
    await cache.forBuild(g.f, at(0)).checks({}, 'h1');
    g.fail(true);
    const late = cache.forBuild(g.f, at(1000));
    expect(await Promise.all([late.checks({}, 'h1'), late.checks({}, 'h1')])).toEqual([[], []]);
    await settle();
    expect(g.calls).toEqual(['checks:h1', 'checks:h1']); // one read behind it, for both
    await expect(cache.forBuild(g.f, at(1001)).checks({}, 'h1')).rejects.toThrow('down');
  });

  it('the tracker’s facts are remembered per item, in the order asked, and one failure fails the read', async () => {
    const asked: string[] = [];
    let down = '';
    const tracker = {
      keyPrefix: 'GH',
      async facts(keys: string[]): Promise<ItemFacts[]> {
        asked.push(...keys);
        if (keys.includes(down)) throw new Error('down');
        return keys.flatMap((key) => (key === 'GH-9' ? [] : [{ key } as ItemFacts]));
      },
    };
    const t = createForgeCache({ ttlMs: 1000 }).trackerForBuild(tracker, new Date(0));
    expect(t.keyPrefix).toBe('GH');
    expect((await t.facts(['GH-2', 'GH-9', 'GH-1'])).map((f) => f.key)).toEqual(['GH-2', 'GH-1']);
    // One more merged item reads only itself.
    expect((await t.facts(['GH-2', 'GH-9', 'GH-1', 'GH-3'])).map((f) => f.key)).toEqual(['GH-2', 'GH-1', 'GH-3']);
    expect(asked).toEqual(['GH-2', 'GH-9', 'GH-1', 'GH-3']);
    down = 'GH-4';
    await expect(t.facts(['GH-1', 'GH-4'])).rejects.toThrow('down');
    down = '';
    expect(await t.facts(['GH-1', 'GH-4'])).toHaveLength(2);
  });

  it('a mirror fetched again drops its repo’s remembered default branch (the head is never older than the mirror)', async () => {
    const g = forge();
    const cache = createForgeCache({ ttlMs: 1000 });
    const t0 = new Date('2026-12-05T10:00:00Z');
    const b1 = cache.forBuild(g.f, t0);
    await b1.mirror({ name: 'web' });
    const head1 = await b1.defaultBranch({ name: 'web' });
    const b2 = cache.forBuild(g.f, new Date(t0.getTime() + 2000));
    await b2.mirror({ name: 'web' });
    const head2 = await b2.defaultBranch({ name: 'web' });
    expect(head2.sha).not.toBe(head1.sha);
    expect(g.calls).toEqual(['mirror:web', 'defaultBranch:web', 'mirror:web', 'defaultBranch:web']);
  });

  it('limiter: at most n at once, the rest in order', async () => {
    const run = limiter(2);
    let now = 0;
    let max = 0;
    const order: number[] = [];
    await Promise.all(
      Array.from({ length: 7 }, (_, i) =>
        run(async () => {
          now += 1;
          max = Math.max(max, now);
          await settle();
          order.push(i);
          now -= 1;
        }),
      ),
    );
    expect(max).toBe(2);
    expect(order).toEqual([0, 1, 2, 3, 4, 5, 6]);
  });
});

describe('digest batching store (AU-12)', () => {
  const run = (id: string) => ({ id, workItemId: `w-${id}` });
  function store(o: { batched: boolean; fail?: boolean }) {
    const calls: string[] = [];
    const s = {
      async getRun(id: string) {
        calls.push(`getRun:${id}`);
        return id === 'gone' ? null : run(id);
      },
      async getWorkItem(id: string) {
        calls.push(`getWorkItem:${id}`);
        return null;
      },
      async listLog(f: { runId?: string; afterId?: number; limit?: number }) {
        calls.push(`listLog:${f.runId}:${f.afterId ?? ''}`);
        return [{ id: 1, runId: f.runId ?? null, workItemId: null }];
      },
      ...(o.batched
        ? {
            async getRuns(ids: string[]) {
              calls.push(`getRuns:${ids.join(',')}`);
              if (o.fail) throw new Error('db down');
              return ids.filter((i) => i !== 'gone').map(run);
            },
            async listLogMany(f: { runIds?: string[]; limit?: number }) {
              calls.push(`listLogMany:${f.runIds?.join(',')}:${f.limit}`);
              return (f.runIds ?? []).map((r, i) => ({ id: i + 1, runId: r, workItemId: null }));
            },
          }
        : {}),
      async other() {
        calls.push('other');
        return 7;
      },
    };
    return { calls, s };
  }

  it('reads asked for together are one query; each ID answers as its own read would; remembered for the build', async () => {
    const { calls, s } = store({ batched: true });
    const b = batchingStore(s as never) as unknown as typeof s;
    const [r1, r2, gone] = await Promise.all([b.getRun('a'), b.getRun('b'), b.getRun('gone')]);
    expect([r1, r2, gone]).toEqual([run('a'), run('b'), null]);
    expect(await b.getRun('a')).toEqual(run('a'));
    const logs = await Promise.all([b.listLog({ runId: 'a', limit: 10 }), b.listLog({ runId: 'b', limit: 10 })]);
    expect(logs.map((l) => l.map((r) => r.runId))).toEqual([['a'], ['b']]);
    // A page after an ID is not a first page: it passes through.
    await b.listLog({ runId: 'a', afterId: 5, limit: 10 });
    expect(await b.other()).toBe(7);
    expect(calls).toEqual(['getRuns:a,b,gone', 'listLogMany:a,b:10', 'listLog:a:5', 'other']);
  });

  it('a failed batch fails each read (never null) and is not remembered; a store without batches reads one by one', async () => {
    const failing = store({ batched: true, fail: true });
    const b = batchingStore(failing.s as never) as unknown as typeof failing.s;
    await expect(Promise.all([b.getRun('a'), b.getRun('b')])).rejects.toThrow('db down');
    await expect(b.getRun('a')).rejects.toThrow('db down');
    expect(failing.calls).toEqual(['getRuns:a,b', 'getRuns:a']);
    const plain = store({ batched: false });
    const p = batchingStore(plain.s as never) as unknown as typeof plain.s;
    await Promise.all([p.getRun('a'), p.getRun('b'), p.getRun('a')]);
    expect(plain.calls).toEqual(['getRun:a', 'getRun:b']);
  });
});

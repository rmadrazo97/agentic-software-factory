// The `sandbox-slot` advisory lock: one holder at a time, across processes (plan §8, §12).
import type { Store } from '@asf/api';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { baseUrl, freshDatabase, type TestDb, withAdmin } from './testing/db.js';

function deferred(): { promise: Promise<void>; resolve: () => void } {
  const out = { resolve: (): void => undefined, promise: Promise.resolve() };
  out.promise = new Promise<void>((r) => {
    out.resolve = r;
  });
  return out;
}

describe.skipIf(!baseUrl)('withSandboxSlot', () => {
  let db: TestDb;
  let a: Store;
  let b: Store;

  beforeAll(async () => {
    db = await freshDatabase('slot');
    // Two stores stand for two service processes.
    [a, b] = await Promise.all([db.store(), db.store()]);
  }, 60_000);

  afterAll(async () => {
    await db?.drop();
  });

  it('refuses at once without waiting while another holder has it', async () => {
    const release = deferred();
    const entered = deferred();
    const holder = a.withSandboxSlot(
      async () => {
        entered.resolve();
        await release.promise;
        return 'held';
      },
      { wait: true },
    );
    await entered.promise;
    expect(await b.withSandboxSlot(async () => 'second', { wait: false })).toEqual({ acquired: false });
    expect(await a.withSandboxSlot(async () => 'same process', { wait: false })).toEqual({ acquired: false });
    release.resolve();
    expect(await holder).toEqual({ acquired: true, value: 'held' });
    expect(await b.withSandboxSlot(async () => 'now', { wait: false })).toEqual({ acquired: true, value: 'now' });
  });

  it('never lets two holders overlap when both wait', async () => {
    let inside = 0;
    let maxInside = 0;
    const order: string[] = [];
    const body = (name: string) => async () => {
      inside += 1;
      maxInside = Math.max(maxInside, inside);
      order.push(`${name}+`);
      await new Promise((r) => setTimeout(r, 30));
      order.push(`${name}-`);
      inside -= 1;
      return name;
    };
    const results = await Promise.all([
      a.withSandboxSlot(body('a1'), { wait: true }),
      b.withSandboxSlot(body('b1'), { wait: true }),
      a.withSandboxSlot(body('a2'), { wait: true }),
      b.withSandboxSlot(body('b2'), { wait: true }),
    ]);
    expect(results.every((r) => r.acquired)).toBe(true);
    expect(maxInside).toBe(1);
    for (let i = 0; i < order.length; i += 2) expect(order[i]?.slice(0, -1)).toBe(order[i + 1]?.slice(0, -1));
  });

  it('releases the slot when the body throws', async () => {
    await expect(
      a.withSandboxSlot(
        async () => {
          throw new Error('step crashed');
        },
        { wait: true },
      ),
    ).rejects.toThrow('step crashed');
    expect(await b.withSandboxSlot(async () => 1, { wait: false })).toEqual({ acquired: true, value: 1 });
  });

  it('is released when its holder goes away', async () => {
    const c = await db.store();
    const entered = deferred();
    const never = deferred();
    const holder = c.withSandboxSlot(
      async () => {
        entered.resolve();
        await never.promise;
      },
      { wait: true },
    );
    await entered.promise;
    expect(await a.withSandboxSlot(async () => 0, { wait: false })).toEqual({ acquired: false });
    // Ending the holder's backend stands for a crashed service: the session lock goes with it.
    await withAdmin(db.url, (cl) =>
      cl.query(
        `SELECT pg_terminate_backend(pid) FROM pg_locks WHERE locktype = 'advisory' AND classid = $1 AND objid = 1`,
        [0x41534600],
      ),
    );
    const got = await a.withSandboxSlot(async () => 'after crash', { wait: true });
    expect(got).toEqual({ acquired: true, value: 'after crash' });
    never.resolve();
    await holder.catch(() => undefined);
  });
});

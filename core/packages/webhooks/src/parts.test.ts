// The small parts: body reader, ledger, sliding caps.
import { FakeClock } from '@asf/seams/fakes';
import { describe, expect, it } from 'vitest';
import { checkDeclaredLength, readCapped } from './body.js';
import { MemoryDeliveryLedger } from './ledger.js';
import { OncePerWindow, SlidingCap } from './rate.js';
import { TrackedBody } from './testing/harness.js';

describe('readCapped', () => {
  it('reads a body in chunks', async () => {
    const r = await readCapped(TrackedBody.of('hello world', 3), 100, 1000);
    expect(r.ok && r.body.toString()).toBe('hello world');
  });

  it('stops at the first chunk past the cap and closes the source', async () => {
    const src = TrackedBody.of(Buffer.alloc(10_000), 1000);
    expect(await readCapped(src, 2500, 1000)).toEqual({ ok: false, reason: 'too_large' });
    expect(src.pulled).toBe(3000);
    expect(src.returned).toBe(true);
  });

  it('copies chunks, so a source reusing its buffer cannot change what was read', async () => {
    const shared = Buffer.from('aaaa');
    async function* reuse() {
      yield shared;
      shared.fill('b');
      yield shared;
    }
    const r = await readCapped(reuse(), 100, 1000);
    expect(r.ok && r.body.toString()).toBe('aaaabbbb');
  });

  it('checks a declared length without reading', () => {
    expect(checkDeclaredLength(undefined, 10)).toBeNull();
    expect(checkDeclaredLength('10', 10)).toBeNull();
    expect(checkDeclaredLength('11', 10)).toEqual({ ok: false, reason: 'too_large' });
    expect(checkDeclaredLength('1,1', 10)).toEqual({ ok: false, reason: 'bad_headers' });
  });
});

describe('MemoryDeliveryLedger', () => {
  it('claims atomically: any key seen means nothing is recorded', async () => {
    const clock = new FakeClock();
    const l = new MemoryDeliveryLedger({ clock });
    const exp = new Date(clock.now().getTime() + 1000);
    expect(await l.claim('s', ['a', 'b'], exp)).toBe('new');
    expect(await l.claim('s', ['c', 'b'], exp)).toBe('seen');
    expect(await l.claim('s', ['c'], exp)).toBe('new');
    expect(await l.claim('t', ['a'], exp)).toBe('new');
  });

  it('forgets after expiry', async () => {
    const clock = new FakeClock();
    const l = new MemoryDeliveryLedger({ clock });
    await l.claim('s', ['a'], new Date(clock.now().getTime() + 1000));
    clock.advance(1000);
    expect(await l.claim('s', ['a'], new Date(clock.now().getTime() + 1000))).toBe('new');
  });

  it('when full, prunes expired rows; refuses rather than evicting a live one', async () => {
    const clock = new FakeClock();
    const l = new MemoryDeliveryLedger({ clock, maxEntries: 2 });
    const t = clock.now().getTime();
    await l.claim('s', ['a'], new Date(t + 10));
    await l.claim('s', ['b'], new Date(t + 1000));
    expect(await l.claim('s', ['c'], new Date(t + 1000))).toBe('full');
    clock.advance(10);
    expect(await l.claim('s', ['c'], new Date(t + 1000))).toBe('new');
    expect(l.size).toBe(2);
  });

  it('keeps sources apart even when a key contains the separator text', async () => {
    const l = new MemoryDeliveryLedger();
    const exp = new Date(Date.now() + 1000);
    expect(await l.claim('a', ['b:c'], exp)).toBe('new');
    expect(await l.claim('a:b', ['c'], exp)).toBe('new');
  });
});

describe('SlidingCap and OncePerWindow', () => {
  it('admits at most the limit in any window', () => {
    const c = new SlidingCap(1000);
    expect([0, 100, 200].map((t) => c.admit('k', 2, t))).toEqual([true, true, false]);
    expect(c.admit('k', 2, 1001)).toBe(true);
    expect(c.admit('k', 2, 1050)).toBe(false);
    expect(c.admit('other', 2, 1050)).toBe(true);
  });

  it('notices once per window', () => {
    const o = new OncePerWindow(1000);
    expect([0, 10, 999, 1000, 1500].map((t) => o.take('k', t))).toEqual([true, false, false, true, false]);
  });
});

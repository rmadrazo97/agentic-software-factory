// v0.4 review M1: `door.auth` refusals are coalesced per outcome, at most one row per window. The
// first refusal of a quiet window is written at once; the rest are summed into one row when the
// next window opens; nothing is lost on a failed write or at stop; one insert is in flight at most.
import type { LogEntryInput } from '@asf/api';
import { describe, expect, it } from 'vitest';
import type { ServiceLogger } from './context.js';
import { createDoorAuthLog } from './door-auth-log.js';

const quiet: ServiceLogger = { info() {}, warn() {}, error() {} };

function fakeStore(o: { fail?: () => boolean; hold?: Promise<void> } = {}) {
  const rows: { outcome: string; count: number }[] = [];
  let inFlight = 0;
  let maxInFlight = 0;
  return {
    rows,
    maxInFlight: () => maxInFlight,
    store: {
      async appendLog(e: LogEntryInput): Promise<number> {
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        try {
          await o.hold;
          if (o.fail?.()) throw new Error('db down');
          if (e.event !== 'door.auth') throw new Error('wrong event');
          expect(e).toMatchObject({ decision: 'refused', actor: 'service', workItemId: null, runId: null });
          rows.push({ outcome: e.data.outcome, count: e.data.count ?? 1 });
          return rows.length;
        } finally {
          inFlight -= 1;
        }
      },
    },
  };
}

const settle = () => new Promise((r) => setTimeout(r, 0));
const total = (rows: { count: number }[]) => rows.reduce((n, r) => n + r.count, 0);

describe('door.auth coalescing (review M1)', () => {
  it('writes the first refusal per outcome at once and the rest of the window as one counted row', async () => {
    const f = fakeStore();
    const d = createDoorAuthLog(f.store, quiet, { timer: false });
    for (let i = 0; i < 1000; i += 1) d.record(i % 2 === 0 ? 'bad-origin' : 'no-token');
    d.record('ok'); // operator log only
    await settle();
    // One row per outcome in this window, at once, each standing for one refusal (AU-12 #15: the
    // second too, although it was due while the first insert was in flight).
    expect(f.rows).toEqual([
      { outcome: 'bad-origin', count: 1 },
      { outcome: 'no-token', count: 1 },
    ]);
    const sum = (o: string) => f.rows.filter((r) => r.outcome === o).reduce((n, r) => n + r.count, 0);
    await d.flush();
    expect(f.rows.length).toBeLessThanOrEqual(4);
    expect([sum('bad-origin'), sum('no-token')]).toEqual([500, 500]);
    const rowsSoFar = f.rows.length;
    // The window that just opened was used by those rows: more refusals wait for the next one.
    d.record('bad-origin');
    await settle();
    expect(f.rows).toHaveLength(rowsSoFar);
    await d.flush();
    expect(f.rows[rowsSoFar]).toEqual({ outcome: 'bad-origin', count: 1 });
    // A quiet window: the next refusal is prompt again.
    await d.flush();
    d.record('bad-token');
    await settle();
    expect(f.rows[rowsSoFar + 1]).toEqual({ outcome: 'bad-token', count: 1 });
    await d.stop();
    expect(total(f.rows)).toBe(1002);
  });

  // AU-12 (#15): the race behind the flaky `main.test.ts` case. The first refusal of a second
  // outcome arrived while the first outcome's insert was in flight; refusals of that outcome
  // counted before the queue reached it were folded into its "first" row (count 2 or more).
  it('the first refusal per outcome is a row of one even while another insert is in flight (#15)', async () => {
    let release: () => void = () => undefined;
    const hold = new Promise<void>((r) => {
      release = r;
    });
    const f = fakeStore({ hold });
    const d = createDoorAuthLog(f.store, quiet, { timer: false });
    d.record('no-token'); // its insert is held
    for (let i = 0; i < 3; i += 1) {
      d.record('bad-origin');
      d.record('no-token');
    }
    await settle();
    expect(f.maxInFlight()).toBe(1);
    release();
    for (let i = 0; i < 5; i += 1) await settle();
    expect(f.rows).toEqual([
      { outcome: 'no-token', count: 1 },
      { outcome: 'bad-origin', count: 1 },
    ]);
    await d.stop();
    expect(f.rows.slice(2)).toEqual([
      { outcome: 'no-token', count: 3 },
      { outcome: 'bad-origin', count: 2 },
    ]);
    expect(f.maxInFlight()).toBe(1);
  });

  it('a failed write keeps its count for the next window', async () => {
    let down = true;
    const f = fakeStore({ fail: () => down });
    const errors: string[] = [];
    const d = createDoorAuthLog(f.store, { ...quiet, error: (e) => errors.push(e) }, { timer: false });
    d.record('not-owner');
    d.record('not-owner');
    await settle();
    expect(f.rows).toEqual([]);
    expect(errors).toEqual(['door.auth_log_failed']);
    down = false;
    await d.flush();
    expect(f.rows).toEqual([{ outcome: 'not-owner', count: 2 }]);
    await d.stop();
  });

  it('a hanging store holds one insert at most, and stop writes every count still held', async () => {
    let release: () => void = () => undefined;
    const hold = new Promise<void>((r) => {
      release = r;
    });
    const f = fakeStore({ hold });
    const d = createDoorAuthLog(f.store, quiet, { timer: false });
    for (let i = 0; i < 10_000; i += 1) d.record(i % 3 === 0 ? 'bad-token' : 'bad-origin');
    const flushing = d.flush();
    await settle();
    expect(f.maxInFlight()).toBe(1);
    release();
    await flushing;
    await d.stop();
    expect(f.maxInFlight()).toBe(1);
    expect(total(f.rows)).toBe(10_000);
    expect(f.rows.length).toBeLessThanOrEqual(4);
  });

  it('the window timer opens windows on its own', async () => {
    const f = fakeStore();
    const d = createDoorAuthLog(f.store, quiet, { windowMs: 20 });
    for (let i = 0; i < 5; i += 1) d.record('unavailable');
    for (let i = 0; i < 50 && f.rows.length < 2; i += 1) await new Promise((r) => setTimeout(r, 10));
    expect(f.rows).toEqual([
      { outcome: 'unavailable', count: 1 },
      { outcome: 'unavailable', count: 4 },
    ]);
    await d.stop();
  });
});

describe('Remote MCP door (spec 5.5): the public listener log', () => {
  it("rows as today; operator lines carry listener: 'public', at most one per outcome per window, ok included", async () => {
    const f = fakeStore();
    const lines: Record<string, unknown>[] = [];
    const log: ServiceLogger = { ...quiet, info: (event, fields) => void lines.push({ event, ...fields }) };
    const d = createDoorAuthLog(f.store, log, { timer: false, listener: 'public' });
    for (let i = 0; i < 300; i += 1) d.record(i % 3 === 0 ? 'bad-origin' : i % 3 === 1 ? 'no-token' : 'ok');
    await settle();
    // The rows keep their shape (no `listener` field: X-1's stored event is unchanged).
    expect(f.rows).toEqual([
      { outcome: 'bad-origin', count: 1 },
      { outcome: 'no-token', count: 1 },
    ]);
    const line = (outcome: string, count: number) => ({
      event: 'door.auth',
      door: 'mcp',
      listener: 'public',
      outcome,
      count,
    });
    expect(lines).toEqual([line('bad-origin', 1), line('no-token', 1), line('ok', 1)]);
    await d.flush();
    expect(lines.slice(3)).toEqual(
      expect.arrayContaining([line('ok', 99), line('bad-origin', 99), line('no-token', 99)]),
    );
    expect(lines).toHaveLength(6);
    // A quiet window: the next one is prompt again; stop writes what is held.
    await d.flush();
    d.record('ok');
    d.record('ok');
    await d.stop();
    expect(lines.slice(6)).toEqual([line('ok', 1), line('ok', 1)]);
    expect(total(f.rows)).toBe(200);
  });

  it("without the option: the loopback door's lines as before (one per ok, no refusal lines)", async () => {
    const f = fakeStore();
    const lines: Record<string, unknown>[] = [];
    const log: ServiceLogger = { ...quiet, info: (event, fields) => void lines.push({ event, ...fields }) };
    const d = createDoorAuthLog(f.store, log, { timer: false });
    d.record('ok');
    d.record('ok');
    d.record('no-token');
    await d.stop();
    expect(lines).toEqual([
      { event: 'door.auth', door: 'mcp', outcome: 'ok' },
      { event: 'door.auth', door: 'mcp', outcome: 'ok' },
    ]);
  });
});

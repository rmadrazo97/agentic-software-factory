// Plan-v0.4 3.1 step 2: the cursor's failure rules (ported with `export-cursor.ts` from the adapter's `cursor.ts`).

import { ExportFailed } from '@asf/seams';
import { describe, expect, it } from 'vitest';
import {
  applyTick,
  backoffMs,
  classifyFailure,
  EXPORT_BACKOFF_MAX_MS,
  EXPORT_TICK_MS,
  type ExportCursorState,
  flushOutcome,
  initialExportState,
  isDue,
  loggableStatus,
  type TickOutcome,
} from './export-cursor.js';

const now = new Date('2026-12-01T10:00:00Z');
const later = (ms: number) => new Date(now.getTime() + ms);

/** Drives a sequence of outcomes; returns the final state and every `export.failed` row. */
function drive(outcomes: TickOutcome[], start: ExportCursorState = initialExportState(0)) {
  let state = start;
  const log: { rows: number; status: number | string }[] = [];
  let t = now.getTime();
  for (const o of outcomes) {
    const r = applyTick(state, o, new Date(t));
    state = r.state;
    log.push(...r.log);
    t = Math.max(t + 1, state.notBefore);
  }
  return { state, log };
}

describe('classifyFailure', () => {
  it('retries what a later attempt can cure', () => {
    for (const s of [
      'network',
      'timeout',
      401,
      403,
      404,
      408,
      429,
      500,
      502,
      503,
      504,
      599,
      301,
      302,
      307,
      308,
    ] as const) {
      expect(classifyFailure(s), String(s)).toBe('retry');
    }
  });
  it('gives up on any other 4xx', () => {
    for (const s of [400, 405, 409, 410, 413, 415, 422, 499]) expect(classifyFailure(s), String(s)).toBe('lost');
  });
});

describe('backoff', () => {
  it('doubles from the tick and stops at 15 minutes', () => {
    expect(backoffMs(1)).toBe(EXPORT_TICK_MS);
    expect(backoffMs(2)).toBe(2 * EXPORT_TICK_MS);
    expect(backoffMs(5)).toBe(16 * EXPORT_TICK_MS);
    expect(backoffMs(6)).toBe(EXPORT_BACKOFF_MAX_MS);
    expect(backoffMs(1000)).toBe(EXPORT_BACKOFF_MAX_MS);
  });
});

describe('applyTick', () => {
  it('moves the cursor on success and waits one tick', () => {
    const r = applyTick(initialExportState(10), { kind: 'sent', upTo: 25, rows: 15, sent: 20, rejected: 0 }, now);
    expect(r.state.cursor).toBe(25);
    expect(r.state.notBefore).toBe(later(EXPORT_TICK_MS).getTime());
    expect(r.log).toEqual([]);
  });

  it('an empty batch follows the log (export off, or nothing new)', () => {
    const r = applyTick(initialExportState(10), { kind: 'empty', upTo: 40 }, now);
    expect(r.state.cursor).toBe(40);
    expect(r.log).toEqual([]);
  });

  it('never moves the cursor backwards', () => {
    expect(applyTick(initialExportState(50), { kind: 'empty', upTo: 40 }, now).state.cursor).toBe(50);
    expect(
      applyTick(initialExportState(50), { kind: 'sent', upTo: 3, rows: 1, sent: 1, rejected: 0 }, now).state.cursor,
    ).toBe(50);
  });

  it('a skipped tick (writer in flight) changes nothing but the next attempt', () => {
    const s = initialExportState(7);
    const r = applyTick(s, { kind: 'skipped' }, now);
    expect(r.state.cursor).toBe(7);
    expect(r.state.notBefore).toBe(later(EXPORT_TICK_MS).getTime());
    expect(r.log).toEqual([]);
  });

  it('a retryable failure moves nothing, backs off, and is logged once per streak', () => {
    const fail: TickOutcome = { kind: 'failed', upTo: 30, rows: 20, status: 503 };
    const { state, log } = drive([fail, fail, fail, fail, fail, fail, fail, fail]);
    expect(state.cursor).toBe(0);
    expect(state.failures).toBe(8);
    expect(log).toEqual([{ rows: 20, status: 503 }]);
    const r = applyTick(state, fail, now);
    expect(r.state.notBefore - now.getTime()).toBe(EXPORT_BACKOFF_MAX_MS);
  });

  it('a status change inside a streak is logged; the recovery is silent and resets the backoff', () => {
    const { state, log } = drive([
      { kind: 'failed', upTo: 30, rows: 20, status: 'network' },
      { kind: 'failed', upTo: 30, rows: 20, status: 'network' },
      { kind: 'failed', upTo: 31, rows: 21, status: 'timeout' },
      { kind: 'failed', upTo: 31, rows: 21, status: 429 },
      { kind: 'sent', upTo: 31, rows: 21, sent: 30, rejected: 0 },
    ]);
    expect(log).toEqual([
      { rows: 20, status: 'network' },
      { rows: 21, status: 'timeout' },
      { rows: 21, status: 429 },
    ]);
    expect(state).toMatchObject({ cursor: 31, failures: 0, streak: null });
  });

  it('a permanent 4xx counts the batch and moves the cursor: the run log is the record', () => {
    const r = applyTick(initialExportState(0), { kind: 'failed', upTo: 30, rows: 20, status: 400 }, now);
    expect(r.state.cursor).toBe(30);
    expect(r.log).toEqual([{ rows: 20, status: 400 }]);
    expect(r.state.notBefore).toBe(later(EXPORT_TICK_MS).getTime());
  });

  it('review m1: every loss writes its own row at once, so a restart mid-streak loses no count', () => {
    const losses: TickOutcome[] = [
      { kind: 'failed', upTo: 1, rows: 1, status: 413 },
      { kind: 'failed', upTo: 2, rows: 1, status: 413 },
      { kind: 'failed', upTo: 3, rows: 1, status: 413 },
    ];
    const { state, log } = drive([...losses, { kind: 'sent', upTo: 100, rows: 97, sent: 150, rejected: 0 }]);
    expect(state.cursor).toBe(100);
    expect(log).toEqual([
      { rows: 1, status: 413 },
      { rows: 1, status: 413 },
      { rows: 1, status: 413 },
    ]);
    // A restart after the second loss: a fresh state (the streak was memory only) still sums right,
    // because each tick's row was written before its cursor moved.
    const first = drive(losses.slice(0, 2));
    const after = drive(losses.slice(2), initialExportState(first.state.cursor));
    expect([...first.log, ...after.log].reduce((n, r) => n + r.rows, 0)).toBe(3);
  });

  it('spans rejected in a partial success are counted under status 200', () => {
    const { state, log } = drive([
      { kind: 'sent', upTo: 10, rows: 10, sent: 12, rejected: 3 },
      { kind: 'sent', upTo: 20, rows: 10, sent: 14, rejected: 1 },
      { kind: 'sent', upTo: 30, rows: 10, sent: 15, rejected: 0 },
    ]);
    expect(state.cursor).toBe(30);
    expect(log).toEqual([
      { rows: 3, status: 200 },
      { rows: 1, status: 200 },
    ]);
  });

  it('switching from a loss streak to a retry streak closes the loss first', () => {
    const { state, log } = drive([
      { kind: 'failed', upTo: 10, rows: 10, status: 400 },
      { kind: 'failed', upTo: 20, rows: 10, status: 400 },
      { kind: 'failed', upTo: 30, rows: 10, status: 503 },
    ]);
    expect(state.cursor).toBe(20);
    expect(log).toEqual([
      { rows: 10, status: 400 },
      { rows: 10, status: 400 },
      { rows: 10, status: 503 },
    ]);
  });

  it('isDue respects the backoff', () => {
    const r = applyTick(initialExportState(0), { kind: 'failed', upTo: 1, rows: 1, status: 503 }, now);
    expect(isDue(r.state, now)).toBe(false);
    expect(isDue(r.state, later(EXPORT_TICK_MS))).toBe(true);
  });
});

describe('flushOutcome', () => {
  it('maps a resolved flush to sent, ExportFailed to its status, anything else to network', async () => {
    const batch = { upTo: 9, rows: 4 };
    await expect(flushOutcome(async () => ({ sent: 5, rejected: 1 }), batch)).resolves.toEqual({
      kind: 'sent',
      upTo: 9,
      rows: 4,
      sent: 5,
      rejected: 1,
    });
    await expect(
      flushOutcome(async () => {
        throw new ExportFailed(429);
      }, batch),
    ).resolves.toEqual({ kind: 'failed', upTo: 9, rows: 4, status: 429 });
    await expect(
      flushOutcome(async () => {
        throw new Error('bug');
      }, batch),
    ).resolves.toMatchObject({ kind: 'failed', status: 'network' });
  });
});

describe('loggableStatus', () => {
  it('keeps what the export.failed row admits and maps the rest to network', () => {
    expect([200, 503, 100, 599, 'timeout', 'network'].map((s) => loggableStatus(s as 200))).toEqual([
      200,
      503,
      100,
      599,
      'timeout',
      'network',
    ]);
    expect([0, 99, 600, 7000, 503.5, Number.NaN].map(loggableStatus)).toEqual(Array(6).fill('network'));
  });
});

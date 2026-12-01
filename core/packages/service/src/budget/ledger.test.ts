// Decision 59: these tests prove v0.7's enforcing path, kept behind `BUDGET_ENFORCE` (`enforce: true`,
// `enforced()`); the default, record-only behaviour is `record-only.test.ts`.
// inv-58 (spend summed by the service from proxy records, priced once, stored; nothing a sandbox
// reports lowers it), inv-59's meter side (refused at the cap; overshoot at most four calls; fail
// closed) and inv-61 (no model call is free; no markup), on the ledger over the in-memory store.
import { parsePrices, toMicros } from '@asf/api';
import type { UsageRecord } from '@asf/seams';
import { describe, expect, it } from 'vitest';
import { MeterNotReady } from './ledger.js';
import { COMMIT_B, countRun, enforced, HELPER, keyConfig, MODEL, PRICES, T0, usageRun } from './testing/world.js';

const $ = (d: number) => toMicros(d);

function rec(runId: string | null, stepId: string, seq: number, over: Partial<UsageRecord> = {}): UsageRecord {
  return {
    runId,
    stepId,
    seq,
    model: MODEL,
    provider: null,
    status: 200,
    input: 1000,
    output: 500,
    cacheRead: 0,
    cacheWrite: 0,
    ...over,
  };
}

/** 1000 in × $3/M + 500 out × $15/M. */
const CALL = 10_500n;

async function admitOk(m: { admit(s: string): Promise<{ ok: boolean; seq?: number }> }, stepId: string) {
  const a = await m.admit(stepId);
  if (!a.ok || a.seq === undefined) throw new Error(`refused: ${JSON.stringify(a)}`);
  return a.seq;
}

describe('the ledger prices each record once and stores it (inv-58)', () => {
  it('stores a priced row and adds it to the run; a replayed record counts once', async () => {
    const w = enforced();
    w.store.addRun('r1', usageRun());
    const m = w.budget.meterFor({ runId: 'r1', stepId: 's1' });
    const seq = await admitOk(m, 's1');
    await m.record(rec('r1', 's1', seq));
    await m.record(rec('r1', 's1', seq));
    await m.record(rec('r1', 's1', seq, { input: 9_999_999 }));
    expect(w.store.calls).toHaveLength(1);
    expect(w.store.calls[0]).toMatchObject({ micros: CALL, priced: true, priceRef: `${'a'.repeat(40)}:${MODEL}` });
    expect(await w.store.spendOf({ runId: 'r1' })).toEqual({ calls: 1, micros: CALL });
  });

  it('ignores run and step IDs carried by a record: the meter stores its own', async () => {
    const w = enforced();
    w.store.addRun('r1', usageRun());
    w.store.addRun('victim', usageRun());
    const m = w.budget.meterFor({ runId: 'r1', stepId: 's1' });
    const seq = await admitOk(m, 's1');
    await m.record(rec('victim', 'other-step', seq));
    expect(w.store.calls[0]).toMatchObject({ runId: 'r1', stepId: 's1' });
    expect((await w.store.spendOf({ runId: 'victim' })).micros).toBe(0n);
    expect(w.log.lines.some((l) => l.event === 'budget.record_ids_ignored')).toBe(true);
  });

  it('a later price change moves no stored dollar; the next call is priced with the row in force', async () => {
    const w = enforced();
    w.store.addRun('r1', usageRun());
    const m = w.budget.meterFor({ runId: 'r1', stepId: 's1' });
    await m.record(rec('r1', 's1', await admitOk(m, 's1')));
    const doubled = { [MODEL]: { input: 6, output: 30, cacheRead: 0.6, cacheWrite: 7.5, maxCallUsd: 4 } };
    w.cfg.current = { ...keyConfig({ prices: doubled }), commit: COMMIT_B };
    await m.record(rec('r1', 's1', await admitOk(m, 's1')));
    expect(w.store.calls.map((c) => c.micros)).toEqual([CALL, 2n * CALL]);
    expect(w.store.calls[1]?.priceRef).toBe(`${COMMIT_B}:${MODEL}`);
    expect(w.store.rowsOf('r1')).toBe(3n * CALL);
  });

  it('a cut stream, a 2xx with no count, a call with no answer and an admitted call never recorded are each stored at maxCallUsd', async () => {
    const w = enforced();
    w.store.addRun('r1', usageRun(100));
    const m = w.budget.meterFor({ runId: 'r1', stepId: 's1' });
    await m.record(rec('r1', 's1', await admitOk(m, 's1'), { output: null })); // stream cut before its last usage event
    await m.record(
      rec('r1', 's1', await admitOk(m, 's1'), { input: null, output: null, cacheRead: null, cacheWrite: null }),
    );
    await m.record(rec('r1', 's1', await admitOk(m, 's1'), { status: 0, input: null, output: null }));
    await admitOk(m, 's1'); // admitted, never recorded
    await m.close('s1');
    expect(w.store.calls).toHaveLength(4);
    for (const c of w.store.calls) expect(c).toMatchObject({ micros: $(2), priced: false });
    expect(w.store.calls[3]).toMatchObject({ seq: 4, status: 0, model: null });
    expect((await w.store.spendOf({ runId: 'r1' })).micros).toBe($(8));
  });

  it('a real non-2xx answer with no usage is stored at $0 and still counts as a call', async () => {
    const w = enforced();
    w.store.addRun('r1', usageRun());
    const m = w.budget.meterFor({ runId: 'r1', stepId: 's1' });
    await m.record(rec('r1', 's1', await admitOk(m, 's1'), { status: 429, input: null, output: null }));
    expect(w.store.calls[0]).toMatchObject({ micros: 0n, priced: false });
    expect(await w.store.spendOf({ runId: 'r1' })).toEqual({ calls: 1, micros: 0n });
  });

  it('a record after close counts once: the close charge stands', async () => {
    const w = enforced();
    w.store.addRun('r1', usageRun());
    const m = w.budget.meterFor({ runId: 'r1', stepId: 's1' });
    const seq = await admitOk(m, 's1');
    await m.close('s1');
    await m.record(rec('r1', 's1', seq));
    expect(w.store.calls).toHaveLength(1);
    expect(w.store.calls[0]?.micros).toBe($(2));
    await expect(m.admit('s1')).rejects.toBeInstanceOf(MeterNotReady);
  });

  it('a record whose write fails leaves the call open, and close charges it', async () => {
    const w = enforced();
    w.store.addRun('r1', usageRun());
    const m = w.budget.meterFor({ runId: 'r1', stepId: 's1' });
    const seq = await admitOk(m, 's1');
    w.store.failAddCalls = 1;
    await expect(m.record(rec('r1', 's1', seq))).resolves.toBeUndefined(); // never throws
    expect(m.openCalls()).toBe(1);
    await m.close('s1');
    expect(w.store.calls[0]).toMatchObject({ seq, micros: $(2), priced: false });
  });

  it('a close write that fails is retried by sweep', async () => {
    const w = enforced();
    w.store.addRun('r1', usageRun());
    const m = w.budget.meterFor({ runId: 'r1', stepId: 's1' });
    await admitOk(m, 's1');
    w.store.failAddCalls = 1;
    await m.close('s1');
    expect(w.store.calls).toHaveLength(0);
    await w.budget.sweep(T0);
    expect(w.store.calls[0]).toMatchObject({ micros: $(2), priced: false });
  });

  it('count mode: call rows hold no dollars; reported dollars never enter spend_usd', async () => {
    const w = enforced({ usage: false });
    w.store.addRun('r1', countRun(80));
    const m = w.budget.meterFor({ runId: 'r1', stepId: 's1' });
    await m.record(rec('r1', 's1', await admitOk(m, 's1'), { model: null, input: null, output: null }));
    await w.budget.addReported({ runId: 'r1', stepId: 's1' }, 1.84);
    expect(w.store.calls[0]).toMatchObject({ micros: 0n, priced: false });
    expect(await w.store.spendOf({ runId: 'r1' })).toEqual({ calls: 1, micros: 0n });
    expect(w.store.runs.get('r1')?.reported.map((r) => r.micros)).toEqual([$(1.84)]);
  });

  it('a harness result claiming $0 changes no sum', async () => {
    const w = enforced({ usage: false });
    w.store.addRun('r1', countRun(80));
    await w.budget.addReported({ runId: 'r1', stepId: 's1' }, 0);
    await w.budget.addReported({ runId: 'r1', stepId: 's1' }, -5);
    expect(w.store.runs.get('r1')?.reported).toEqual([]);
  });

  it('a triage call (no run row) is keyed by its step and lands in the month', async () => {
    const w = enforced();
    await w.budget.refresh(T0);
    const m = w.budget.meterFor({ runId: null, stepId: 'triage-1' });
    await m.record(rec(null, 'triage-1', await admitOk(m, 'triage-1')));
    expect(w.store.calls[0]).toMatchObject({ runId: null, stepId: 'triage-1', micros: CALL });
    expect((await w.store.monthSpend(T0)).micros).toBe(CALL);
    expect(w.budget.view(T0)?.monthSpentUsd).toBe(0.0105);
  });

  it('property: over random records, replays and closes, the rows sum to the run row', async () => {
    let seed = 7;
    const rnd = (n: number) => {
      seed = (seed * 1103515245 + 12345) % 2 ** 31;
      return seed % n;
    };
    for (let round = 0; round < 25; round++) {
      const w = enforced();
      w.store.addRun('r', usageRun(1_000_000));
      for (let s = 0; s < 3; s++) {
        const stepId = `s${s}`;
        const m = w.budget.meterFor({ runId: 'r', stepId });
        const seqs: number[] = [];
        for (let i = 0; i < 1 + rnd(4); i++) seqs.push(await admitOk(m, stepId));
        for (const seq of seqs) {
          const kind = rnd(5);
          if (kind === 0) continue; // never recorded: close charges it
          const r = rec('r', stepId, seq, {
            model: rnd(2) ? MODEL : HELPER,
            status: kind === 1 ? 500 : 200,
            input: rnd(100_000),
            output: kind === 2 ? null : rnd(8_000),
            cacheRead: rnd(50_000),
            cacheWrite: rnd(10_000),
          });
          await m.record(r);
          if (rnd(3) === 0) await m.record(r); // a replay
        }
        await m.close(stepId);
        await m.close(stepId);
      }
      const run = await w.store.spendOf({ runId: 'r' });
      expect(w.store.rowsOf('r')).toBe(run.micros);
      expect(w.store.calls.filter((c) => c.runId === 'r')).toHaveLength(run.calls);
    }
  });
});

describe('no model call is free; no markup (inv-61)', () => {
  it('a helper model with no row is priced at the highest row, per component', async () => {
    const prices = {
      [MODEL]: PRICES[MODEL] as NonNullable<(typeof PRICES)[string]>,
      'claude-opus-5': { input: 15, output: 75, cacheRead: 1.5, cacheWrite: 18.75, maxCallUsd: 10 },
    };
    const w = enforced({ config: keyConfig({ prices }) });
    w.store.addRun('r1', usageRun());
    const m = w.budget.meterFor({ runId: 'r1', stepId: 's1' });
    await m.record(rec('r1', 's1', await admitOk(m, 's1'), { model: HELPER }));
    expect(w.store.calls[0]).toMatchObject({ micros: 5n * CALL, priced: true, priceRef: `${'a'.repeat(40)}:highest` });
  });

  it('no call with tokens is stored at $0', async () => {
    const w = enforced();
    w.store.addRun('r1', usageRun());
    const m = w.budget.meterFor({ runId: 'r1', stepId: 's1' });
    await m.record(rec('r1', 's1', await admitOk(m, 's1'), { input: 0, output: 0, cacheRead: 1 })); // $0.0000003, rounded up
    expect(w.store.calls[0]?.micros).toBe(1n);
  });

  it('usage mode admits nothing it cannot price', async () => {
    const w = enforced({ config: keyConfig({ prices: {} }) });
    w.store.addRun('r1', usageRun());
    const m = w.budget.meterFor({ runId: 'r1', stepId: 's1' });
    await expect(m.admit('s1')).rejects.toBeInstanceOf(MeterNotReady);
  });

  it('the price table refuses any fee, markup or multiplier key (decision 42)', () => {
    const row = { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75, maxCallUsd: 2 };
    expect(parsePrices({ [MODEL]: row }, 'anthropic').ok).toBe(true);
    for (const extra of ['markup', 'fee', 'multiplier', 'discount']) {
      expect(parsePrices({ [MODEL]: { ...row, [extra]: 1.1 } }, 'anthropic').ok).toBe(false);
    }
    expect(parsePrices({ [MODEL]: { ...row, input: 0 } }, 'anthropic').ok).toBe(false);
  });

  it('price() gives one record in dollars with the row in force', () => {
    const w = enforced();
    expect(w.budget.price(rec('r1', 's1', 1), T0)).toBe(0.0105);
    expect(w.budget.price(rec('r1', 's1', 1, { output: null }), T0)).toBe(2);
  });
});

describe('admit at the cap (inv-59, the meter side)', () => {
  it('usage mode: a looping harness is refused at maxBudgetUsd and the step is ended from outside', async () => {
    const ended: string[] = [];
    const w = enforced({ options: { onEnded: (e) => ended.push(`${e.stepId}:${e.reason}`) } });
    w.store.addRun('r1', usageRun(1));
    const m = w.budget.meterFor({ runId: 'r1', stepId: 's1' });
    let calls = 0;
    for (let i = 0; i < 1000; i++) {
      const a = await m.admit('s1');
      if (!a.ok) {
        expect(a.reason).toBe('run-cap');
        break;
      }
      calls++;
      await m.record(rec('r1', 's1', a.seq, { input: 100_000, output: 4_000 })); // $0.36 each
    }
    expect(calls).toBe(3);
    expect(ended).toEqual(['s1:run-cap']);
    // The harness keeps trying: still refused, logged once.
    expect(await m.admit('s1')).toEqual({ ok: false, reason: 'run-cap' });
    expect(w.store.log.filter((e) => e.event === 'model.refused')).toHaveLength(1);
    expect(w.store.log[0]).toMatchObject({ runId: 'r1', stepId: 's1', workItemId: 'item-r1', decision: 'refused' });
  });

  it('count mode: refused at 2 × maxTurns calls across the run, whatever the dollars', async () => {
    const w = enforced({ usage: false });
    w.store.addRun('r1', countRun(4));
    const m1 = w.budget.meterFor({ runId: 'r1', stepId: 's1' });
    for (let i = 0; i < 3; i++) await m1.record(rec('r1', 's1', await admitOk(m1, 's1'), { model: null }));
    await m1.close('s1');
    const m2 = w.budget.meterFor({ runId: 'r1', stepId: 's2' });
    await admitOk(m2, 's2');
    expect(await m2.admit('s2')).toEqual({ ok: false, reason: 'call-cap' });
    expect(w.budget.ended).toEqual([{ runId: 'r1', stepId: 's2', reason: 'call-cap' }]);
  });

  it('of six parallel calls four are admitted; overshoot is at most four calls', async () => {
    const w = enforced();
    w.store.addRun('r1', usageRun(1));
    const m = w.budget.meterFor({ runId: 'r1', stepId: 's1' });
    const answers = await Promise.all(Array.from({ length: 6 }, () => m.admit('s1')));
    expect(answers.filter((a) => a.ok)).toHaveLength(4);
    expect(answers.filter((a) => !a.ok).map((a) => (a.ok ? null : a.reason))).toEqual(['open-calls', 'open-calls']);
    expect(w.budget.ended).toEqual([]); // open-calls does not end the step
    // All four come back dear: the run is over its cap by at most those four.
    for (const a of answers) if (a.ok) await m.record(rec('r1', 's1', a.seq, { output: null }));
    expect(await m.admit('s1')).toEqual({ ok: false, reason: 'run-cap' });
    expect((await w.store.spendOf({ runId: 'r1' })).micros).toBe($(8));
  });

  it('a count-mode triage step is capped at 2 × triageTurns calls', async () => {
    const w = enforced({ usage: false });
    const m = w.budget.meterFor({ runId: null, stepId: 't1' });
    for (let i = 0; i < 4; i++) await m.record(rec(null, 't1', await admitOk(m, 't1'), { model: null }));
    expect(await m.admit('t1')).toEqual({ ok: false, reason: 'call-cap' });
  });

  it('a drift record ends the step and refuses further calls', async () => {
    const w = enforced();
    w.store.addRun('r1', usageRun());
    const m = w.budget.meterFor({ runId: 'r1', stepId: 's1' });
    await m.record(rec('r1', 's1', await admitOk(m, 's1'), { model: 'claude-other', drift: true }));
    expect(w.store.calls[0]).toMatchObject({ drift: true, priced: true });
    expect(w.budget.ended).toEqual([{ runId: 'r1', stepId: 's1', reason: 'drift' }]);
    expect(await m.admit('s1')).toEqual({ ok: false, reason: 'drift' });
  });

  it('fails closed: a run with no meter facts, an unknown run, another step', async () => {
    const w = enforced();
    w.store.addRun('seatish', null);
    await expect(w.budget.meterFor({ runId: 'seatish', stepId: 's1' }).admit('s1')).rejects.toBeInstanceOf(
      MeterNotReady,
    );
    await expect(w.budget.meterFor({ runId: 'nope', stepId: 's2' }).admit('s2')).rejects.toBeInstanceOf(MeterNotReady);
    w.store.addRun('r1', usageRun());
    await expect(w.budget.meterFor({ runId: 'r1', stepId: 's3' }).admit('s4')).rejects.toBeInstanceOf(MeterNotReady);
  });

  it('meterFor gives the step its one meter until it closes', async () => {
    const w = enforced();
    w.store.addRun('r1', usageRun());
    const a = w.budget.meterFor({ runId: 'r1', stepId: 's1' });
    expect(w.budget.meterFor({ runId: 'r1', stepId: 's1' })).toBe(a);
    await a.close('s1');
    expect(w.budget.meterFor({ runId: 'r1', stepId: 's1' })).not.toBe(a);
  });

  it('a full month never stops a running step: admit does not look at the month', async () => {
    const w = enforced();
    w.store.addRun('r0', usageRun(1_000));
    const filler = w.budget.meterFor({ runId: 'r0', stepId: 'f' });
    for (let i = 0; i < 4; i++) {
      await filler.record(rec('r0', 'f', await admitOk(filler, 'f'), { input: 30_000_000, output: 2_000_000 }));
    }
    await w.budget.refresh(T0);
    expect(w.budget.view(T0)?.monthSpentUsd).toBeGreaterThanOrEqual(300);
    w.store.addRun('r1', usageRun());
    const m = w.budget.meterFor({ runId: 'r1', stepId: 's1' });
    expect((await m.admit('s1')).ok).toBe(true);
  });
});

describe('v0.7 review fixes: no call closes for free across a restart (S4), names the store takes (S9)', () => {
  it('S4: every admit is written first; a failed write admits nothing (fail closed)', async () => {
    const w = enforced();
    w.store.addRun('r1', usageRun());
    const m = w.budget.meterFor({ runId: 'r1', stepId: 's1' });
    await admitOk(m, 's1');
    expect(w.store.admissions.map((a) => [a.stepId, a.seq, a.mode])).toEqual([['s1', 1, 'usage']]);
    w.store.failAdmits = 1;
    await expect(m.admit('s1')).rejects.toBeInstanceOf(MeterNotReady);
    expect(m.openCalls()).toBe(1);
  });

  it('S4: a call admitted by a process that died (no record, no close) is charged at maxCallUsd by the sweep, once', async () => {
    const w = enforced({ options: { admissionGraceMs: 0 } });
    w.store.addRun('r1', usageRun());
    const dead = w.budget.meterFor({ runId: 'r1', stepId: 's1' });
    w.store.runningSteps.add('s1');
    await admitOk(dead, 's1');
    await admitOk(dead, 's1');
    await dead.record(rec('r1', 's1', 1));
    // Still running: its own meter will close it; the sweep leaves it.
    w.clock.at = new Date(T0.getTime() + 1000);
    await w.budget.sweep(w.clock.now());
    expect(w.store.calls).toHaveLength(1);
    // The process died: the step is no longer running and nothing closed the meter.
    w.store.runningSteps.delete('s1');
    await w.budget.sweep(w.clock.now());
    await w.budget.sweep(w.clock.now());
    expect(w.store.calls.map((c) => [c.seq, c.micros, c.priced, c.status])).toEqual([
      [1, CALL, true, 200],
      [2, $(2), false, 0],
    ]);
    expect(w.store.runs.get('r1')?.spendMicros).toBe(CALL + $(2));
  });

  it('S9: a model or provider name the store would refuse is stored as null, never a failed write', async () => {
    const w = enforced();
    w.store.addRun('r1', usageRun());
    const m = w.budget.meterFor({ runId: 'r1', stepId: 's1' });
    await m.record(rec('r1', 's1', await admitOk(m, 's1'), { model: 'claude~x+1', provider: 'a@b' }));
    expect(w.store.calls[0]).toMatchObject({ model: null, provider: null, priced: true });
  });
});

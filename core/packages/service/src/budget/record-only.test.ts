// Decision 59 (Round 11): budgets are record-only. The default budget (`BUDGET_ENFORCE` false)
// records calls, tokens and dollars (dollars only where a price row is given) per run and per UTC
// month, and never stops, holds or refuses work: the caps and the 80%/100% rules warn and report
// (`budget.warning`, the notices), the provider-limit preflight is warnings and "Needs you" lines,
// and the sweep releases every held run. What is not a budget rule still refuses: drift ends the
// step, an admission that cannot be written refuses the call, a map that names no route starts nothing.
import { START_CLASSES, toMicros } from '@asf/api';
import type { UsageRecord } from '@asf/seams';
import { describe, expect, it } from 'vitest';
import type { RunFacts } from '../context.js';
import type { SentNotice } from './budget.js';
import { BUDGET_ENFORCE } from './enforce.js';
import { MeterNotReady } from './ledger.js';
import {
  ACCOUNT,
  countRun,
  deployConfig,
  HELPER,
  keyConfig,
  MODEL,
  T0,
  usageRun,
  type World,
  world,
} from './testing/world.js';

const $ = (d: number) => toMicros(d);

function rec(runId: string | null, stepId: string, seq: number, over: Partial<UsageRecord> = {}): UsageRecord {
  return {
    runId,
    stepId,
    seq,
    model: MODEL,
    provider: null,
    status: 200,
    input: 100_000,
    output: 4_000,
    cacheRead: 0,
    cacheWrite: 0,
    ...over,
  };
}

async function admitOk(m: { admit(s: string): Promise<{ ok: boolean; seq?: number }> }, stepId: string) {
  const a = await m.admit(stepId);
  if (!a.ok || a.seq === undefined) throw new Error(`refused: ${JSON.stringify(a)}`);
  return a.seq;
}

const warnings = (w: World) =>
  w.log.lines.filter((l) => l.event === 'budget.warning').map((l) => l.fields as Record<string, unknown>);

const facts = (over: Partial<RunFacts> = {}): RunFacts => ({
  route: 'anthropic-api',
  kind: 'run',
  startClass: 'background',
  modelId: MODEL,
  meterMode: 'usage',
  ...over,
});

/** Puts `usd` of spend in the month as one lost-count triage call (stored at `maxCallUsd`). */
async function spend(w: World, usd: number): Promise<void> {
  const stepId = `fill-${w.store.calls.length}`;
  w.cfg.current = keyConfig({
    prices: { [MODEL]: { input: 1, output: 1, cacheRead: 1, cacheWrite: 1, maxCallUsd: usd } },
  });
  const m = w.budget.meterFor({ runId: null, stepId });
  await m.record(rec(null, stepId, await admitOk(m, stepId), { input: null, output: null }));
  await m.close(stepId);
  w.cfg.current = keyConfig();
}

describe('decision 59: the budget is record-only by default', () => {
  it('BUDGET_ENFORCE is false', () => {
    expect(BUDGET_ENFORCE).toBe(false);
  });

  it('mayStart says yes at 100% for every class, with no price row, no month cap or a month not known', async () => {
    const w = world();
    await spend(w, 450);
    await w.budget.refresh(T0);
    for (const startClass of START_CLASSES) {
      expect(w.budget.mayStart(facts({ startClass }), T0)).toEqual({ ok: true });
      expect(w.budget.mayStart(facts({ startClass, kind: 'step' }), T0)).toEqual({ ok: true });
    }
    w.cfg.current = keyConfig({ prices: undefined, monthlyBudgetUsd: undefined });
    expect(w.budget.mayStart(facts(), T0)).toEqual({ ok: true });
    const fresh = world();
    expect(fresh.budget.mayStart(facts({ modelId: HELPER }), new Date('2027-01-01T00:00:01Z'))).toEqual({ ok: true });
  });
});

describe('decision 59: preflight warns; only a map that names no route refuses', () => {
  const cases: [string, Parameters<typeof world>[0], string[]][] = [
    [
      'count mode, limit above the month',
      { usage: false, deploy: deployConfig(false, { ...ACCOUNT, spendLimitUsd: 400 }) },
      ['provider-limit-mismatch'],
    ],
    [
      'usage mode, limit below the month',
      { deploy: deployConfig(true, { ...ACCOUNT, spendLimitUsd: 250 }) },
      ['provider-limit-mismatch'],
    ],
    ['the month above the tier', { deploy: deployConfig(true, { ...ACCOUNT, tierUsd: 200 }) }, ['budget-over-tier']],
    ['a shared key', { deploy: deployConfig(true, { ...ACCOUNT, dedicated: false }) }, ['provider-key-shared']],
    [
      'no account, month, prices or run cap',
      { config: keyConfig({ prices: undefined, monthlyBudgetUsd: undefined }, null), deploy: deployConfig(true, null) },
      ['budget-missing', 'prices-missing', 'run-budget-missing', 'provider-account-missing'],
    ],
  ];
  for (const [what, o, rules] of cases) {
    it(`${what}: no refusal; warnings ${rules.join(', ')}; "Needs you" lines`, () => {
      const w = world(o);
      expect(w.budget.preflight()).toEqual([]);
      expect(w.budget.warnings(T0).map((r) => r.rule)).toEqual(rules);
      expect(w.budget.needsYou(T0).filter((l) => l.endsWith('(recorded, not enforced)'))).toHaveLength(rules.length);
    });
  }

  it('a map that names no route still refuses (not a budget rule)', () => {
    const w = world({ config: keyConfig({ provider: 'openrouter', plan: 'seat' }) });
    expect(w.budget.preflight().map((r) => r.rule)).toEqual(['route-unknown']);
  });

  it('warnPreflight logs budget.warning once per rule set; again only when the set changes (start-up and every sweep)', async () => {
    const w = world({ deploy: deployConfig(true, { ...ACCOUNT, spendLimitUsd: 250 }) });
    expect(w.budget.warnPreflight(T0)).toEqual(['provider-limit-mismatch']);
    await w.budget.sweep(T0);
    expect(warnings(w)).toEqual([{ kind: 'preflight', rule: 'provider-limit-mismatch', enforced: false }]);
    w.deploy.deploy = deployConfig(true, { ...ACCOUNT, dedicated: false });
    await w.budget.sweep(T0);
    expect(warnings(w).map((x) => x.rule)).toEqual(['provider-limit-mismatch', 'provider-key-shared']);
  });
});

describe('decision 59: the meter records and reports; it refuses no cap', () => {
  it('usage mode: past maxBudgetUsd every call is admitted and stored; one run-cap warning; nothing ended', async () => {
    const w = world();
    w.store.addRun('r1', usageRun(1));
    const m = w.budget.meterFor({ runId: 'r1', stepId: 's1' });
    for (let i = 0; i < 8; i++) await m.record(rec('r1', 's1', await admitOk(m, 's1'))); // $0.36 each
    await m.close('s1');
    expect(await w.store.spendOf({ runId: 'r1' })).toEqual({ calls: 8, micros: $(0.36) * 8n });
    expect(w.budget.ended).toEqual([]);
    expect(w.store.log.filter((e) => e.event === 'model.refused')).toEqual([]);
    expect(warnings(w)).toEqual([{ kind: 'run-cap', runId: 'r1', stepId: 's1', cap: 1, enforced: false }]);
  });

  it('the last call over the cap is reported at close, with no later admit to see it', async () => {
    const w = world();
    w.store.addRun('r1', usageRun(0.5));
    const m = w.budget.meterFor({ runId: 'r1', stepId: 's1' });
    for (let i = 0; i < 2; i++) await m.record(rec('r1', 's1', await admitOk(m, 's1')));
    expect(warnings(w)).toEqual([]);
    await m.close('s1');
    expect(warnings(w).map((x) => x.kind)).toEqual(['run-cap']);
  });

  it('count mode: past 2 × maxTurns calls the run goes on; one call-cap warning', async () => {
    const w = world({ usage: false });
    w.store.addRun('r1', countRun(4));
    const m = w.budget.meterFor({ runId: 'r1', stepId: 's1' });
    for (let i = 0; i < 9; i++) await m.record(rec('r1', 's1', await admitOk(m, 's1'), { model: null, input: null }));
    expect((await w.store.spendOf({ runId: 'r1' })).calls).toBe(9);
    expect(w.budget.ended).toEqual([]);
    expect(warnings(w).map((x) => [x.kind, x.cap])).toEqual([['call-cap', 4]]);
  });

  it('six parallel calls are all admitted (no open-calls bound without a cap to bound)', async () => {
    const w = world();
    w.store.addRun('r1', usageRun(1));
    const m = w.budget.meterFor({ runId: 'r1', stepId: 's1' });
    const answers = await Promise.all(Array.from({ length: 6 }, () => m.admit('s1')));
    expect(answers.every((a) => a.ok)).toBe(true);
  });

  it('a run with no cap set is metered all the same', async () => {
    const w = world();
    w.store.addRun('r1', { meterMode: 'usage', startClass: 'background', budgetUsd: null, callCap: null });
    const m = w.budget.meterFor({ runId: 'r1', stepId: 's1' });
    await m.record(rec('r1', 's1', await admitOk(m, 's1')));
    expect(await w.store.spendOf({ runId: 'r1' })).toEqual({ calls: 1, micros: $(0.36) });
    expect(warnings(w)).toEqual([]);
  });

  it('security, not budget: drift still ends the step and refuses later calls', async () => {
    const w = world();
    w.store.addRun('r1', usageRun());
    const m = w.budget.meterFor({ runId: 'r1', stepId: 's1' });
    await m.record(rec('r1', 's1', await admitOk(m, 's1'), { drift: true }));
    expect(w.budget.ended).toEqual([{ runId: 'r1', stepId: 's1', reason: 'drift' }]);
    expect(await m.admit('s1')).toEqual({ ok: false, reason: 'drift' });
  });

  it('a call nobody can record never goes: a failed admission write still refuses', async () => {
    const w = world();
    w.store.addRun('r1', usageRun());
    const m = w.budget.meterFor({ runId: 'r1', stepId: 's1' });
    w.store.failAdmits = 1;
    await expect(m.admit('s1')).rejects.toBeInstanceOf(MeterNotReady);
  });
});

describe('decision 59: dollars only where a price row is given', () => {
  it('no price table: usage mode records the tokens and status at $0, unpriced; close and the sweep store $0 too', async () => {
    const w = world({ config: keyConfig({ prices: undefined }), options: { admissionGraceMs: 0 } });
    w.store.addRun('r1', usageRun());
    const m = w.budget.meterFor({ runId: 'r1', stepId: 's1' });
    await m.record(rec('r1', 's1', await admitOk(m, 's1')));
    await m.record(rec('r1', 's1', await admitOk(m, 's1'), { output: null })); // a lost count
    await admitOk(m, 's1'); // never recorded
    await m.close('s1');
    expect(w.store.calls.map((c) => [c.seq, c.input, c.micros, c.priced])).toEqual([
      [1, 100_000, 0n, false],
      [2, 100_000, 0n, false],
      [3, null, 0n, false],
    ]);
    // An admission a dead process left: charged by the sweep at $0, a call all the same.
    const dead = w.budget.meterFor({ runId: 'r1', stepId: 's2' });
    await admitOk(dead, 's2');
    w.clock.at = new Date(T0.getTime() + 1000);
    await w.budget.sweep(w.clock.now());
    expect(w.store.calls.filter((c) => c.stepId === 's2').map((c) => [c.micros, c.priced])).toEqual([[0n, false]]);
    expect(w.budget.price(rec('r1', 's1', 1), T0)).toBe(0);
  });

  it('a model with its own row is priced; a helper model with no row is recorded at $0, never at another row', async () => {
    const w = world();
    w.store.addRun('r1', usageRun());
    const m = w.budget.meterFor({ runId: 'r1', stepId: 's1' });
    await m.record(rec('r1', 's1', await admitOk(m, 's1')));
    await m.record(rec('r1', 's1', await admitOk(m, 's1'), { model: HELPER }));
    expect(w.store.calls.map((c) => [c.model, c.input, c.micros, c.priced])).toEqual([
      [MODEL, 100_000, $(0.36), true],
      [HELPER, 100_000, 0n, false],
    ]);
  });
});

describe('decision 59: the month reports at 80% and 100%; nothing is held', () => {
  it('the notices go out once each, logged as budget.warning, marked not enforced', async () => {
    const sent: SentNotice[] = [];
    const w = world({ options: { onNotice: (n) => void sent.push(n) } });
    await spend(w, 241);
    await w.budget.sweep(T0);
    await spend(w, 60);
    await w.budget.sweep(T0);
    expect(sent.map((n) => [n.kind, n.enforced])).toEqual([
      ['p80', false],
      ['day', false],
      ['p100', false],
    ]);
    // (The filling triage calls are over triage's own cap too: those are run-cap warnings.)
    expect(
      warnings(w)
        .map((x) => x.kind)
        .filter((k) => k !== 'run-cap'),
    ).toEqual(['p80', 'day', 'p100']);
  });

  it('the sweep releases a held run at 100% (a provider refusal held it), accepted work first', async () => {
    const w = world();
    await spend(w, 450);
    const order: string[] = [];
    const hold = w.store.setBudgetHold.bind(w.store);
    w.store.setBudgetHold = async (id, h) => {
      if (!h.held) order.push(id);
      return hold(id, h);
    };
    w.store.addRun('bg', null, { state: 'queued', budgetQueuedAt: T0, startClass: 'background' });
    w.store.addRun('pa', null, { state: 'queued', budgetQueuedAt: T0, startClass: 'person-accepted', acceptedAt: T0 });
    await w.budget.sweep(T0);
    expect(order).toEqual(['pa', 'bg']);
    expect(await w.store.budgetQueued()).toEqual([]);
  });
});

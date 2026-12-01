// Decision 59: these tests prove v0.7's enforcing path, kept behind `BUDGET_ENFORCE` (`enforce: true`,
// `enforced()`); the default, record-only behaviour is `record-only.test.ts`.
// inv-60 (from 80% only alert and person-accepted work starts; at 100% nothing starts), inv-61's
// start side (a tier with no price row starts nothing) and inv-68 (the caps and the provider limit
// agree, or nothing starts), on `createBudget` over the in-memory store and a fake clock.
import { BUDGET_QUEUE_DAYS, START_CLASSES, type StartClass, toMicros } from '@asf/api';
import { describe, expect, it } from 'vitest';
import type { RunFacts } from '../context.js';
import { meterModeFor } from '../run/key-route.js';
import { createBudget, type SentNotice } from './budget.js';
import { meterModeOf } from './facts.js';
import { ACCOUNT, deployConfig, enforced, keyConfig, MODEL, T0, type World } from './testing/world.js';

const DAY = 24 * 60 * 60 * 1000;

const facts = (startClass: StartClass, kind: 'run' | 'step' = 'run', over: Partial<RunFacts> = {}): RunFacts => ({
  route: 'anthropic-api',
  kind,
  startClass,
  modelId: MODEL,
  meterMode: 'usage',
  ...over,
});

/** Puts `usd` of spend in the month at the world's clock, as one triage call (priced 0.3 µ$ per cache-read token). */
async function spend(w: World, usd: number, stepId = `fill-${w.store.calls.length}`): Promise<void> {
  const m = w.budget.meterFor({ runId: null, stepId });
  w.cfg.current = keyConfig({
    prices: { [MODEL]: { input: 1, output: 1, cacheRead: 1, cacheWrite: 1, maxCallUsd: usd } },
  });
  const a = await m.admit(stepId);
  if (!a.ok) throw new Error('refused');
  await m.record({
    runId: null,
    stepId,
    seq: a.seq,
    model: MODEL,
    provider: null,
    status: 200,
    input: null, // a lost count: stored at maxCallUsd, exactly `usd`
    output: null,
    cacheRead: null,
    cacheWrite: null,
  });
  await m.close(stepId);
  w.cfg.current = keyConfig();
}

async function atPercent(pct: number): Promise<World> {
  const w = enforced();
  await spend(w, (300 * pct) / 100);
  await w.budget.refresh(T0);
  return w;
}

describe('mayStart over spend × class (inv-60)', () => {
  const table: [number, StartClass, boolean][] = [];
  for (const pct of [79.9, 80, 99.9, 100]) {
    for (const cls of START_CLASSES) {
      table.push([pct, cls, pct < 80 || (pct < 100 && cls !== 'background')]);
    }
  }
  it.each(table)('at %s%% a %s run start passes: %s', async (pct, cls, ok) => {
    const w = await atPercent(pct);
    expect(w.budget.mayStart(facts(cls), T0)).toEqual(ok ? { ok: true } : { ok: false, reason: 'budget' });
  });

  it('a step of a running run starts below 100% and not at it', async () => {
    expect((await atPercent(99.9)).budget.mayStart(facts('background', 'step'), T0)).toEqual({ ok: true });
    expect((await atPercent(100)).budget.mayStart(facts('person-accepted', 'step'), T0)).toEqual({
      ok: false,
      reason: 'budget',
    });
  });

  it('grows with calls this process stores, without a reload', async () => {
    const w = await atPercent(79);
    expect(w.budget.mayStart(facts('background'), T0)).toEqual({ ok: true });
    await spend(w, 3); // 80%
    expect(w.budget.mayStart(facts('background'), T0)).toEqual({ ok: false, reason: 'budget' });
  });

  it('count mode: the month is the harness-reported sum, grown at once (S3/C4), each step capped at calls × maxCallUsd', async () => {
    const w = enforced({ usage: false, config: keyConfig({ monthlyBudgetUsd: 5 }) });
    w.store.addRun('r1', { meterMode: 'count', startClass: 'background', budgetUsd: 6, callCap: 80 });
    await w.budget.refresh(T0);
    const m = w.budget.meterFor({ runId: 'r1', stepId: 's1' });
    for (let i = 0; i < 2; i += 1) {
      const a = await m.admit('s1');
      if (!a.ok) throw new Error('refused');
      await m.record({
        runId: 'r1',
        stepId: 's1',
        seq: a.seq,
        model: null,
        provider: null,
        status: 200,
        input: null,
        output: null,
        cacheRead: null,
        cacheWrite: null,
      });
    }
    await m.close('s1');
    // A forged $240 (or $1e9) claim counts at most 2 calls × $2.
    await w.budget.addReported({ runId: 'r1', stepId: 's1' }, 1e9);
    expect(w.store.stepReported.get('s1')?.micros).toBe(toMicros(4));
    expect(w.budget.mayStart(facts('background', 'run', { meterMode: 'count' }), T0)).toEqual({
      ok: false,
      reason: 'budget',
    });
    expect(w.budget.view(T0)).toMatchObject({ monthSpentUsd: 4, monthCounted: false, meterMode: 'count' });
    // Triage's report counts too, once per step; a step with no calls reports nothing.
    const t = w.budget.meterFor({ runId: null, stepId: 't1' });
    const a = await t.admit('t1');
    if (!a.ok) throw new Error('refused');
    await t.record({
      runId: null,
      stepId: 't1',
      seq: a.seq,
      model: null,
      provider: null,
      status: 200,
      input: null,
      output: null,
      cacheRead: null,
      cacheWrite: null,
    });
    await t.close('t1');
    await w.budget.addReported({ runId: null, stepId: 't1' }, 0.5);
    await w.budget.addReported({ runId: null, stepId: 't1' }, 0.5);
    await w.budget.addReported({ runId: null, stepId: 'no-calls' }, 3);
    expect(w.budget.view(T0)).toMatchObject({ monthSpentUsd: 4.5 });
    await w.budget.refresh(T0);
    expect(w.budget.view(T0)).toMatchObject({ monthSpentUsd: 4.5 });
  });

  it('fails closed until the month is known: never loaded, stale, or another UTC month', async () => {
    const w = enforced();
    // Review fix C3: an unknown month is its own, retryable answer, never read as 100%.
    expect(w.budget.mayStart(facts('alert'), T0)).toEqual({ ok: false, reason: 'month-unknown' });
    await new Promise((r) => setTimeout(r, 0)); // the refused start began a reload
    expect(w.store.monthReads).toBe(1);
    expect(w.budget.mayStart(facts('alert'), T0)).toEqual({ ok: true });
    const nextMonth = new Date('2027-01-01T00:00:01Z');
    expect(w.budget.mayStart(facts('alert'), nextMonth)).toEqual({ ok: false, reason: 'month-unknown' });

    const stale = enforced({ options: { snapshotMaxAgeMs: -1 } });
    await stale.budget.refresh(T0);
    expect(stale.budget.mayStart(facts('alert'), T0)).toEqual({ ok: false, reason: 'month-unknown' });
  });

  it('a tier with no price row starts nothing (inv-61); route seat is not metered', async () => {
    const w = await atPercent(0);
    expect(w.budget.mayStart(facts('alert', 'run', { modelId: 'claude-unpriced' }), T0)).toEqual({
      ok: false,
      reason: 'unpriced',
    });
    w.cfg.current = keyConfig({ prices: undefined });
    expect(w.budget.mayStart(facts('alert'), T0)).toEqual({ ok: false, reason: 'unpriced' });
    w.cfg.current = null;
    expect(w.budget.mayStart(facts('alert'), T0)).toEqual({ ok: false, reason: 'unpriced' });
    expect(w.budget.mayStart(facts('background', 'run', { route: 'seat' }), T0)).toEqual({ ok: true });
  });

  it('a run cannot set its class: the facts carry the service-derived class only', async () => {
    const w = await atPercent(85);
    // A run row's claim of person-accepted is not an input; RunFacts comes from startClassOf.
    const derived: StartClass = 'background';
    expect(w.budget.mayStart(facts(derived), T0)).toEqual({ ok: false, reason: 'budget' });
  });
});

describe('notices (inv-60)', () => {
  it('80% and 100% once per month, the day notice once per day, to every door', async () => {
    const sentTo: SentNotice[] = [];
    const w = enforced({ options: { onNotice: (n) => void sentTo.push(n) } });
    await spend(w, 241);
    await w.budget.sweep(T0);
    await w.budget.sweep(T0);
    expect(sentTo.map((n) => `${n.period} ${n.kind}`)).toEqual(['2026-12-01 p80', '2026-12-14 day']);
    await spend(w, 60);
    await w.budget.sweep(T0);
    expect(sentTo.map((n) => n.kind)).toEqual(['p80', 'day', 'p100']);
    expect(sentTo[2]).toMatchObject({ line: '.factory/models.yaml: monthlyBudgetUsd', monthlyBudgetUsd: 300 });
    expect(w.store.log.filter((e) => e.event === 'budget.notice')).toHaveLength(3);
  });

  it('one notice per month and kind when two services sweep at once', async () => {
    const w = enforced();
    await spend(w, 301);
    const sentTo: string[] = [];
    const other = createBudget(
      {
        store: w.store,
        factory: { current: () => w.cfg.current },
        config: w.deploy,
        log: w.log,
        clock: { now: () => T0 },
      },
      { enforce: true, onNotice: (n) => void sentTo.push(`b:${n.kind}`) },
    );
    const mine = createBudget(
      {
        store: w.store,
        factory: { current: () => w.cfg.current },
        config: w.deploy,
        log: w.log,
        clock: { now: () => T0 },
      },
      { enforce: true, onNotice: (n) => void sentTo.push(`a:${n.kind}`) },
    );
    await Promise.all([mine.sweep(T0), other.sweep(T0), mine.sweep(T0), other.sweep(T0)]);
    expect(sentTo.map((s) => s.slice(2)).sort()).toEqual(['day', 'p100', 'p80']);
  });

  it('no notice on seat', async () => {
    const w = enforced({ config: keyConfig({ plan: 'seat' }) });
    await w.budget.sweep(T0);
    expect(w.store.notices.size).toBe(0);
  });
});

describe('the budget queue: resume order and 14-day expiry (inv-60)', () => {
  function queue(w: World, id: string, startClass: StartClass, queuedAt: Date, acceptedAt: Date | null = null) {
    w.store.addRun(id, null, { state: 'queued', budgetQueuedAt: queuedAt, startClass, acceptedAt });
  }

  it('at 80% person-accepted and alert runs resume, background ones stay held', async () => {
    const w = await atPercent(85);
    queue(w, 'bg', 'background', T0);
    queue(w, 'pa', 'person-accepted', T0, T0);
    queue(w, 'al', 'alert', T0);
    await w.budget.sweep(T0);
    expect((await w.store.budgetQueued()).map((q) => q.runId)).toEqual(['bg']);
  });

  it('at 100% nothing resumes; a merged higher cap resumes accepted work first, by accept time', async () => {
    const w = await atPercent(100);
    const order: string[] = [];
    const hold = w.store.setBudgetHold.bind(w.store);
    w.store.setBudgetHold = async (id, h) => {
      if (!h.held) order.push(id);
      return hold(id, h);
    };
    queue(w, 'bg', 'background', new Date(T0.getTime() - 3 * DAY));
    queue(w, 'pa-late', 'person-accepted', new Date(T0.getTime() - 2 * DAY), new Date(T0.getTime() - 1 * DAY));
    queue(w, 'pa-early', 'person-accepted', new Date(T0.getTime() - 1 * DAY), new Date(T0.getTime() - 5 * DAY));
    await w.budget.sweep(T0);
    expect(order).toEqual([]);
    w.cfg.current = keyConfig({ monthlyBudgetUsd: 400 }); // 75%: under
    await w.budget.sweep(T0);
    expect(order).toEqual(['pa-early', 'pa-late', 'bg']);
  });

  it('a new month resumes held runs', async () => {
    const w = await atPercent(100);
    queue(w, 'bg', 'background', T0);
    await w.budget.sweep(T0);
    expect(await w.store.budgetQueued()).toHaveLength(1);
    await w.budget.sweep(new Date('2027-01-01T00:05:00Z'));
    expect(await w.store.budgetQueued()).toHaveLength(0);
  });

  it(`a run held ${BUDGET_QUEUE_DAYS} days is cancelled with reason budget`, async () => {
    const w = await atPercent(100);
    queue(w, 'old', 'background', T0);
    queue(w, 'new', 'background', new Date(T0.getTime() + 1 * DAY));
    await w.budget.sweep(new Date(T0.getTime() + BUDGET_QUEUE_DAYS * DAY - 1));
    expect(w.store.runs.get('old')?.state).toBe('queued');
    await w.budget.sweep(new Date(T0.getTime() + BUDGET_QUEUE_DAYS * DAY + 1));
    expect(w.store.runs.get('old')).toMatchObject({ state: 'cancelled', reason: 'budget' });
    expect(w.store.runs.get('new')?.state).toBe('queued');
  });
});

describe('preflight: the caps and the provider limit agree, or nothing starts (inv-68)', () => {
  const rules = (w: World) => w.budget.preflight().map((r) => r.rule);

  it('passes in count mode with the provider limit at the month, and in usage mode above it', () => {
    expect(rules(enforced({ usage: false }))).toEqual([]);
    expect(rules(enforced({ usage: true, deploy: deployConfig(true, { ...ACCOUNT, spendLimitUsd: 350 }) }))).toEqual(
      [],
    );
  });

  it.each([
    ['count', { spendLimitUsd: 350 }, ['provider-limit-mismatch']], // (bq)
    ['usage', { spendLimitUsd: 250 }, ['provider-limit-mismatch']],
    ['count', { tierUsd: 200, spendLimitUsd: 200 }, ['budget-over-tier']],
    ['usage', { tierUsd: 200 }, ['budget-over-tier']],
    ['count', { dedicated: false }, ['provider-key-shared']],
    ['usage', { dedicated: false }, ['provider-key-shared']],
  ] as const)('%s mode with %o refuses %o', (mode, over, want) => {
    const w = enforced({ deploy: deployConfig(mode === 'usage', { ...ACCOUNT, ...over }) });
    expect(rules(w)).toEqual(want);
  });

  it('a key route with no account, month, prices or run cap refuses each', () => {
    const w = enforced({ config: keyConfig({ monthlyBudgetUsd: undefined, prices: undefined }, null) });
    w.deploy.deploy = deployConfig(false, null);
    expect(rules(w)).toEqual(['budget-missing', 'prices-missing', 'run-budget-missing', 'provider-account-missing']);
  });

  it('checks nothing on seat; refuses a map that names no route', () => {
    expect(
      rules(enforced({ config: keyConfig({ plan: 'seat', prices: undefined }), deploy: deployConfig(false, null) })),
    ).toEqual([]);
    expect(rules(enforced({ config: keyConfig({ provider: 'openrouter', plan: 'seat' }) }))).toEqual(['route-unknown']);
  });

  it('a provider check older than 35 days is a "Needs you" line, not a refusal', () => {
    const w = enforced({ deploy: deployConfig(true, { ...ACCOUNT, checkedOn: '2026-11-10' }) });
    expect(rules(w)).toEqual([]);
    expect(w.budget.needsYou(T0)).toHaveLength(0);
    expect(w.budget.needsYou(new Date('2026-12-16T00:00:00Z'))).toHaveLength(1);
  });
});

describe('a run meter at start (inv-67) and the config view', () => {
  it('usage mode only where deployment config says T-1 passed for the provider (review fix C8: one helper)', () => {
    expect(meterModeOf(deployConfig(false), 'anthropic')).toBe('count');
    expect(meterModeOf(deployConfig(true), 'anthropic')).toBe('usage');
    expect(meterModeOf({ sandbox: null, proxy: null }, 'anthropic')).toBe('count');
    expect(meterModeFor).toBe(meterModeOf);
  });

  it('view: the month, the provider account and the price rows; null on seat', async () => {
    const w = await atPercent(50);
    expect(w.budget.view(T0)).toEqual({
      route: 'anthropic-api',
      meterMode: 'usage',
      monthlyBudgetUsd: 300,
      monthSpentUsd: 150,
      monthCounted: true,
      providerLimitUsd: 300,
      tierUsd: 500,
      checkedOn: '2026-12-01',
      prices: [{ model: MODEL, input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75, maxCallUsd: 2 }],
    });
    w.cfg.current = keyConfig({ plan: 'seat' });
    expect(w.budget.view(T0)).toBeNull();
    expect(toMicros(150)).toBe(150_000_000n);
  });
});

describe('v0.7 review fixes: notices and the month under concurrency', () => {
  it('C11: a notice whose delivery throws is recorded once and delivered on a later sweep', async () => {
    const sentTo: string[] = [];
    let fail = true;
    const w = enforced({
      options: {
        onNotice: (n) => {
          if (fail) throw new Error('slack down');
          sentTo.push(n.kind);
        },
      },
    });
    await spend(w, 241);
    await w.budget.sweep(T0);
    expect(sentTo).toEqual([]);
    expect(w.store.log.filter((e) => e.event === 'budget.notice')).toHaveLength(2);
    fail = false;
    await w.budget.sweep(T0);
    expect(sentTo.sort()).toEqual(['day', 'p80']);
    await w.budget.sweep(T0);
    expect(sentTo).toHaveLength(2);
  });

  it('C12: a call stored while a load is in flight is not lost when the older snapshot lands', async () => {
    const w = enforced();
    await w.budget.refresh(T0);
    let release: () => void = () => undefined;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const real = w.store.monthSpend.bind(w.store);
    w.store.monthSpend = async (at: Date) => {
      const snap = await real(at);
      await gate;
      return snap;
    };
    const loading = w.budget.refresh(T0);
    await spend(w, 250); // stored after the snapshot was read
    release();
    await loading;
    expect(w.budget.view(T0)).toMatchObject({ monthSpentUsd: 250 });
    expect(w.budget.mayStart(facts('background'), T0)).toEqual({ ok: false, reason: 'budget' });
  });

  it('C6: in count mode the day holds the reported dollars, so the day notice fires', async () => {
    const sentTo: string[] = [];
    const w = enforced({ usage: false, options: { onNotice: (n) => void sentTo.push(n.kind) } });
    w.store.addRun('r1', { meterMode: 'count', startClass: 'background', budgetUsd: 6, callCap: 80 });
    await w.budget.refresh(T0);
    const m = w.budget.meterFor({ runId: 'r1', stepId: 's1' });
    for (let i = 0; i < 20; i += 1) {
      const a = await m.admit('s1');
      if (!a.ok) throw new Error('refused');
      await m.record({
        runId: 'r1',
        stepId: 's1',
        seq: a.seq,
        model: null,
        provider: null,
        status: 200,
        input: null,
        output: null,
        cacheRead: null,
        cacheWrite: null,
      });
    }
    await m.close('s1');
    await w.budget.addReported({ runId: 'r1', stepId: 's1' }, 31);
    await w.budget.sweep(T0);
    expect(sentTo).toEqual(['day']);
  });
});

describe('v0.7 review fix W3: a hung month load gives up', () => {
  it('a load that never answers is given up after refreshTimeoutMs; the next load works and the late one is dropped', async () => {
    const w = enforced({ options: { refreshTimeoutMs: 20 } });
    const real = w.store.monthSpend.bind(w.store);
    let hang = true;
    w.store.monthSpend = async (at: Date) => {
      if (hang) await new Promise((r) => setTimeout(r, 200));
      return real(at);
    };
    await expect(w.budget.refresh(T0)).rejects.toMatchObject({ name: 'MonthLoadTimeout' });
    hang = false;
    await w.budget.refresh(T0);
    expect(w.budget.mayStart(facts('alert'), T0)).toEqual({ ok: true });
    await spend(w, 100);
    await new Promise((r) => setTimeout(r, 250)); // the hung load answers late
    expect(w.budget.view(T0)).toMatchObject({ monthSpentUsd: 100 });
  });
});

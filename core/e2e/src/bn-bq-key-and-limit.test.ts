// Scenarios (bn) and (bq), plan-v0.7 §9, 3.1, 3.4, inv-63, inv-68.
// (bn) A subscription-shaped token as the key: `factory credential check` refuses it, and nothing
//      starts (the lease refuses the form before any proxy or microVM exists). Forced past the shape
//      check (a key of the right form the provider does not accept), the fake API answers 401.
// (bq) As decision 59 (Round 11) changed it, budgets are record-only: count mode with the provider's
//      spend limit above the monthly figure is a warning (`budget.warning provider-limit-mismatch`
//      at service start, a "Needs you" line), and work still starts. With `plan: api` and no prices
//      or monthly figure at all, work runs and every call is recorded, without dollars.
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { ensureCliBuilt, factory } from './support/cli.js';
import { dropTemplates, hasDatabase } from './support/db.js';
import { ANTHROPIC_KEY, SUBSCRIPTION_TOKEN } from './support/key-route.js';
import { World } from './support/world.js';

/** Every 8-character window of `secret` (no output may hold a fragment of a key). */
function windows(secret: string): string[] {
  const out: string[] = [];
  for (let i = 0; i + 8 <= secret.length; i += 1) out.push(secret.slice(i, i + 8));
  return out;
}

describe.skipIf(!hasDatabase)('(bn), (bq) the key and the provider limit', () => {
  let w: World;
  beforeAll(ensureCliBuilt, 180_000);
  afterEach(async () => w?.close(), 30_000);
  afterAll(dropTemplates);

  it('(bn) a subscription token as the key: credential check refuses it; nothing starts; no fragment anywhere', async () => {
    w = await World.create('bn', { route: 'anthropic-api', keyText: SUBSCRIPTION_TOKEN });
    const check = await factory(w, ['credential', 'check', '--file', w.keyFile]);
    expect(check.code).toBe(1);
    expect(check.stdout).toContain('refused (key-form)');
    for (const piece of windows(SUBSCRIPTION_TOKEN.slice('sk-ant-oat01-'.length))) {
      expect(check.stdout + check.stderr).not.toContain(piece);
    }

    // The owner's request: its triage on the key route needs the key, which the lease refuses by form.
    const key = await w.request();
    // (The start-up health probe's own microVM, run `health`, carries no key and no model rule.)
    expect(w.sandbox.creates.filter((c) => c.runId !== 'health')).toEqual([]);
    expect(w.sandbox.execs).toEqual([]);
    expect(await w.proxy.list()).toEqual([]);
    expect(w.modelApi?.calls).toEqual([]);
    expect((await w.item(key)).item.state).not.toBe('triaged');
    const everything = JSON.stringify(await w.events()) + w.log.lines.join('\n');
    for (const piece of windows(SUBSCRIPTION_TOKEN.slice('sk-ant-oat01-'.length))) {
      expect(everything).not.toContain(piece);
    }
  }, 120_000);

  it('(bn) forced past the shape check, the provider answers 401: the key never works', async () => {
    // A key of the API-key form that is not the provider's (as a subscription token is not, KR-1).
    const notTheKey = ['sk', 'ant', 'api03', `e2eNotTheKey${'R'.repeat(40)}`].join('-');
    w = await World.create('bn_forced', { route: 'anthropic-api', keyText: notTheKey });
    const { key, runId } = await w.accepted();
    const answers = `${w.home}/model-answers.jsonl`;
    w.modelLoop({ max: 3, answersFile: answers });
    await w.tick();
    // The proxy injected the configured key; the fake API refused it; the harness stopped at once.
    const seen = w.modelApi?.messages() ?? [];
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ status: 401 });
    expect(seen[0]?.headers['x-api-key']).toBe(notTheKey);
    expect(seen[0]?.headers['x-api-key']).not.toBe(ANTHROPIC_KEY);
    const calls = await w.store.getRun(runId);
    expect(calls?.calls).toBe(1);
    // A 401 is a call that cost nothing (no usage, a real non-2xx) and is never retried elsewhere.
    expect(Number(calls?.spendUsd ?? 0)).toBe(0);
    // Plan 3.1, (bn) (review fix C2): the answer class `auth` stops the step and the run queues
    // (requeued, nothing published), never failed and never sent to another route.
    expect((await w.item(key)).run).toMatchObject({ id: runId, state: 'queued' });
    const deferred = (await w.events()).filter((e) => e.event === 'run.deferred');
    expect(deferred.map((e) => e.data)).toEqual([{ why: 'answer-auth' }]);
    expect(await w.branches()).not.toContain(`factory/${key}-${runId}`);
  }, 120_000);

  it('(bq) count mode, provider limit above the monthly figure: service start warns; work still starts', async () => {
    w = await World.create('bq', { route: 'anthropic-api', account: { spendLimitUsd: 400 } });
    expect(w.log.lines.some((l) => l.includes('budget.warning') && l.includes('provider-limit-mismatch'))).toBe(true);
    expect(w.log.lines.some((l) => l.includes('startup.budget_preflight'))).toBe(false);
    // Decision 59: nothing of ours stops it: the owner's request is triaged, accepted and runs.
    const { key, runId } = await w.accepted();
    w.modelLoop({ max: 2 });
    await w.tick();
    expect((await w.item(key)).run).toMatchObject({ id: runId, state: 'waiting' });
    expect((await w.events()).filter((e) => e.event === 'credential.issued').length).toBeGreaterThan(0);
    expect(w.log.lines.some((l) => l.includes('intake.triage.deferred'))).toBe(false);
  }, 120_000);

  it('(bq) plan: api with no prices and no monthly figure: work runs; calls and tokens recorded, no dollars', async () => {
    w = await World.create('bq_unpriced', { route: 'anthropic-api', usage: true, price: null, monthlyBudgetUsd: null });
    const { key, runId } = await w.accepted();
    w.modelLoop({ max: 3 }, 0);
    await w.tick();
    expect((await w.item(key)).run).toMatchObject({ id: runId, state: 'waiting' });
    expect(w.modelApi?.messages()).toHaveLength(3);
    const r = await w.store.getRun(runId);
    expect(r?.calls).toBe(3);
    expect(Number(r?.spendUsd ?? 0)).toBe(0);
    expect(w.log.lines.some((l) => l.includes('budget.warning') && l.includes('prices-missing'))).toBe(true);
    // The month is reported against no figure.
    expect((await w.client.config({})).budget).toMatchObject({ monthlyBudgetUsd: null, prices: [] });
  }, 120_000);
});

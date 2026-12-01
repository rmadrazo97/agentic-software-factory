// Scenario (bj), plan-v0.7 §9, as decision 59 (Round 11) changed it: budgets are record-only. A
// looping agent on a key route passes the run's cap and is NOT stopped: every call reaches the
// model, each is metered at the proxy and recorded by the service (calls; tokens and dollars in
// usage mode, priced from the row given), the cap is reported (`budget.warning`, the status line)
// and the run goes on to its pull request. Count mode: the cap is calls, `2 × maxTurns`. Usage mode:
// dollars, `maxBudgetUsd`. The provider's own spend limit is the hard stop ((bp) proves its 403).
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { dropTemplates, hasDatabase } from './support/db.js';
import { World } from './support/world.js';

/** What the run row says of its meter (status shows the same). */
async function meter(w: World, runId: string) {
  const r = await w.store.getRun(runId);
  return { calls: r?.calls, callCap: r?.callCap, spendUsd: r?.spendUsd, meterMode: r?.meterMode };
}

/** The `budget.warning` log lines of a kind. */
function warnings(w: World, kind: string): string[] {
  return w.log.lines.filter((l) => l.includes('budget.warning') && l.includes(`"${kind}"`));
}

describe.skipIf(!hasDatabase)('(bj) the run cap is reported, not enforced (decision 59)', () => {
  let w: World;
  afterEach(async () => w?.close(), 30_000);
  afterAll(dropTemplates);

  it('count mode, maxTurns 2: ten calls all reach the model and are recorded; call-cap reported; the run goes on', async () => {
    w = await World.create('bj_count', { route: 'anthropic-api', maxTurns: 2 });
    const { key, runId } = await w.accepted();
    w.modelLoop({ max: 10, keepTrying: true });
    await w.tick();

    const s = await w.item(key);
    // Not failed `limit`: the run published its pull request and waits for checks.
    expect(s.run).toMatchObject({ id: runId, state: 'waiting' });
    expect(s.run?.prNumber ?? null).not.toBeNull();
    // Every call reached the model with the key; each one is a recorded call.
    expect(w.modelApi?.messages()).toHaveLength(10);
    expect(await meter(w, runId)).toMatchObject({ calls: 10, callCap: 4, meterMode: 'count' });
    expect(Number((await w.store.getRun(runId))?.spendUsd ?? 0)).toBe(0); // count mode holds no dollars
    expect((await w.events()).filter((e) => e.event === 'model.refused')).toEqual([]);
    expect(warnings(w, 'call-cap')).toHaveLength(1);
    // The service ended nothing from outside: no step was capped.
    expect(w.log.lines.some((l) => l.includes('run.step_capped'))).toBe(false);
    expect(await w.branches()).toContain(`factory/${key}-${runId}`);
  }, 90_000);

  it('usage mode, maxBudgetUsd 1: past $1 the calls go on; each priced once from its record; run-cap reported', async () => {
    // 100 input tokens at $3000 per million: $0.30 a call; ten calls are $3.00, three times the cap.
    w = await World.create('bj_usage', {
      route: 'anthropic-api',
      usage: true,
      maxBudgetUsd: 1,
      price: { input: 3000, output: 0.5, cacheRead: 0.3, cacheWrite: 3.75, maxCallUsd: 2 },
    });
    const { key, runId } = await w.accepted();
    w.modelLoop({ max: 10, keepTrying: true }, 0);
    await w.tick();

    const s = await w.item(key);
    expect(s.run).toMatchObject({ id: runId, state: 'waiting' });
    expect(w.modelApi?.messages()).toHaveLength(10);
    const m = await meter(w, runId);
    expect(m).toMatchObject({ calls: 10, meterMode: 'usage' });
    // Every call priced once from the proxy's record: 100 in at $3000/M, 20 out at $0.50/M.
    expect(Number(m.spendUsd)).toBeCloseTo(10 * 0.30001, 5);
    expect((await w.events()).filter((e) => e.event === 'model.refused')).toEqual([]);
    expect(warnings(w, 'run-cap')).toHaveLength(1);
    // The status line reports it (the run's own figure, not the harness's).
    expect((await w.store.getRun(runId))?.reportedUsd ?? null).toBeNull();
  }, 90_000);

  it('after green checks: a fix step past the call cap goes on; the pull request takes its commit and waits for review', async () => {
    w = await World.create('bj_green', { route: 'anthropic-api', maxTurns: 2 });
    const { key, runId } = await w.accepted();
    await w.tick();
    await w.ci(key, 'success');
    await w.tick();
    expect((await w.item(key)).run).toMatchObject({ state: 'waiting', waitKind: 'review' });
    const before = (await w.pr(key)).headSha;

    // The owner asks for changes; the fix step calls the model past the call cap (the build used none).
    w.modelLoop({ max: 8, keepTrying: true });
    await w.review(key, 'changes_requested', 'Please also print a header row.');
    await w.tick();

    expect(w.modelApi?.messages()).toHaveLength(8);
    const pr = await w.pr(key);
    expect(pr.state).toBe('open');
    expect(pr.headSha).not.toBe(before);
    const s = await w.item(key);
    expect(s.run).toMatchObject({ id: runId, state: 'waiting', prNumber: pr.number });
    expect(s.run?.reason ?? null).toBeNull();
    expect((await w.events()).filter((e) => e.event === 'model.refused')).toEqual([]);
    expect(warnings(w, 'call-cap')).toHaveLength(1);
  }, 120_000);
});

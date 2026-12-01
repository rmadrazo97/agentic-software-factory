// Scenario (bj), plan-v0.7 §9, inv-59: a looping agent on a key route is refused at the run's cap at
// the proxy, and the service ends the step from outside (the fake keeps trying). Count mode (the
// default until spike T-1): the cap is calls, `2 × maxTurns`. Usage mode: dollars, `maxBudgetUsd`,
// priced by the service from the proxy's usage records. Before green checks the branch is pushed
// with what exists and the run fails `limit`; after green checks the pull request stays for review.
import { git } from '@asf/seams';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { dropTemplates, hasDatabase } from './support/db.js';
import type { ColocatedSandboxHost } from './support/key-route.js';
import { World } from './support/world.js';

/** What the run row says of its meter (status shows the same). */
async function meter(w: World, runId: string) {
  const r = await w.store.getRun(runId);
  return { calls: r?.calls, callCap: r?.callCap, spendUsd: r?.spendUsd, meterMode: r?.meterMode };
}

async function branchFiles(w: World, branch: string): Promise<string[]> {
  const head = (await w.forge.listBranches(w.repo)).find((b) => b.name === branch)?.sha as string;
  const files = await git(['ls-tree', '-r', '--name-only', head], { gitDir: w.forge.originDir(w.repo) });
  return files.stdout.split('\n');
}

describe.skipIf(!hasDatabase)('(bj) the run cap at the proxy', () => {
  let w: World;
  afterEach(async () => w?.close(), 30_000);
  afterAll(dropTemplates);

  it('count mode, maxTurns 2: refused at the fourth call, the step ended from outside, branch pushed, failed limit', async () => {
    w = await World.create('bj_count', { route: 'anthropic-api', maxTurns: 2 });
    const { key, runId } = await w.accepted();
    w.modelLoop({ max: 50, keepTrying: true });
    await w.tick();

    const s = await w.item(key);
    expect(s.run).toMatchObject({ id: runId, state: 'failed', reason: 'limit' });
    // 2 × maxTurns calls reached the model, each with the key; the fifth was refused at the proxy.
    expect(w.modelApi?.messages()).toHaveLength(4);
    expect(await meter(w, runId)).toMatchObject({ calls: 4, callCap: 4, meterMode: 'count' });
    // Count mode holds no dollars (cost 1: nothing from the sandbox lowers or makes the sum).
    expect(Number((await w.store.getRun(runId))?.spendUsd ?? 0)).toBe(0);
    const refused = (await w.events()).filter((e) => e.event === 'model.refused');
    expect(refused.map((e) => (e.data as { reason: string }).reason)).toContain('call-cap');
    // The step was ended by the service (the harness never gave up: review fix W6, the host's kill
    // is asserted), and what it wrote is pushed.
    expect((w.seatHost as ColocatedSandboxHost).kills.some((k) => k.runId === runId)).toBe(true);
    const branch = `factory/${key}-${runId}`;
    expect(await w.branches()).toContain(branch);
    expect(await branchFiles(w, branch)).toContain('FAKE_CLAUDE.md');
    expect(w.sandbox.of('verify')).toEqual([]);
    expect(await w.fakeSandbox.list()).toEqual([]);
    expect(await w.proxy.list()).toEqual([]);
  }, 90_000);

  it('usage mode, maxBudgetUsd 1: refused once the stored dollars reach the cap; failed limit, branch pushed', async () => {
    // 100 input tokens at $3000 per million: $0.30 a call. Four calls are admitted ($0.90 < $1 before
    // the fourth); once $1.20 is stored every call is refused (overshoot: at most the open calls).
    w = await World.create('bj_usage', {
      route: 'anthropic-api',
      usage: true,
      maxBudgetUsd: 1,
      price: { input: 3000, output: 0.5, cacheRead: 0.3, cacheWrite: 3.75, maxCallUsd: 2 },
    });
    const { key, runId } = await w.accepted();
    w.modelLoop({ max: 50, keepTrying: true }, 0);
    await w.tick();

    const s = await w.item(key);
    expect(s.run).toMatchObject({ id: runId, state: 'failed', reason: 'limit' });
    // A call is recorded as it ends, so the next admit may run before the last record is stored:
    // the cap is crossed by the fourth call, and overshoot past it is bounded by the open calls (4).
    const n = w.modelApi?.messages().length ?? 0;
    expect(n).toBeGreaterThanOrEqual(4);
    expect(n).toBeLessThanOrEqual(4 + 4);
    const m = await meter(w, runId);
    expect(m).toMatchObject({ calls: n, meterMode: 'usage' });
    // Every call priced once from the proxy's record: 100 in at $3000/M, 20 out at $0.50/M.
    expect(Number(m.spendUsd)).toBeCloseTo(n * 0.30001, 5);
    const refused = (await w.events()).filter((e) => e.event === 'model.refused');
    expect(refused.map((e) => (e.data as { reason: string }).reason)).toContain('run-cap');
    expect(await w.branches()).toContain(`factory/${key}-${runId}`);
    // The harness's own figure ($0 here) changed nothing: the sum is the proxy's records, priced once.
    expect((await w.store.getRun(runId))?.reportedUsd ?? null).toBeNull();
  }, 90_000);

  it('after green checks: a fix step capped at the proxy keeps the pull request for full review', async () => {
    w = await World.create('bj_green', { route: 'anthropic-api', maxTurns: 2 });
    const { key, runId } = await w.accepted();
    await w.tick();
    await w.ci(key, 'success');
    await w.tick();
    expect((await w.item(key)).run).toMatchObject({ state: 'waiting', waitKind: 'review' });
    const before = (await w.pr(key)).headSha;

    // The owner asks for changes; the fix step loops on the model past the call cap (the build used none).
    w.modelLoop({ max: 50, keepTrying: true });
    await w.review(key, 'changes_requested', 'Please also print a header row.');
    await w.tick();

    expect(w.modelApi?.messages()).toHaveLength(4);
    const pr = await w.pr(key);
    expect(pr.state).toBe('open');
    // What the fix step wrote was pushed onto the pull request (publish what exists, plan 3.2).
    expect(pr.headSha).not.toBe(before);
    const s = await w.item(key);
    // Review fix W6: a limit after green checks is v0.1 §12's: the run ends `limit`, its pull
    // request stays open for a person's full review (no tier, never auto-merged).
    expect(s.run).toMatchObject({ id: runId, state: 'failed', reason: 'limit', prNumber: pr.number, tier: null });
    expect(s.run?.wouldAutoMerge).toBe(false);
    const refused = (await w.events()).filter((e) => e.event === 'model.refused');
    expect(refused.map((e) => (e.data as { reason: string }).reason)).toContain('call-cap');
  }, 120_000);
});

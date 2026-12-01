// Scenarios (bo) and (bp), plan-v0.7 §9, inv-64, inv-65.
// (bo) After V7-11 (the owner-gated removal of route `seat`, wave E): a model map with `plan: seat`
//      fails `validate` and a service started on it exits non-zero. Skipped until V7-11 lands.
// (bp) Route `openrouter` (usage mode; on only with spikes OR-1 and T-1 passed and every console line
//      safe): a `provider` fallback list and the cache header never reach the fake; an answer from
//      another provider ends the step as `drift` and publishes nothing; a 403 is never retried.
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { dropTemplates, hasDatabase } from './support/db.js';
import type { ColocatedSandboxHost } from './support/key-route.js';
import { OPENROUTER_MODEL } from './support/repo.js';
import { World } from './support/world.js';

describe.skipIf(!hasDatabase)('(bo), (bp) routes', () => {
  let w: World;
  afterEach(async () => w?.close(), 30_000);
  afterAll(dropTemplates);

  it.skip('(bo) after V7-11, plan: seat fails validate and a service started on it exits non-zero (owner-gated: V7-11 runs after the real key-route run, wave E)', () => {});

  it('(bp) a provider fallback list and the cache header never reach OpenRouter; the pin is the route’s', async () => {
    w = await World.create('bp_pin', { route: 'openrouter' });
    const host = () => w.seatHost as ColocatedSandboxHost;
    const { key, runId } = await w.accepted();
    w.modelLoop({ max: 1 });
    let out = '';
    w.sandbox.duringNext('build-or-fix', async () => {
      const body = JSON.stringify({
        model: OPENROUTER_MODEL,
        max_tokens: 8,
        messages: [],
        provider: { order: ['someone-else', 'anthropic'], allow_fallbacks: true },
        models: ['openrouter/auto'],
      });
      const r = await host().agentRuns(runId, [
        '/bin/sh',
        '-c',
        `/usr/bin/curl -sS -o /dev/null -w '%{http_code}' --max-time 10 --proxy "\${HTTPS_PROXY:?}" --cacert "$NODE_EXTRA_CA_CERTS" -X POST https://openrouter.ai/api/v1/messages -H 'content-type: application/json' -H 'X-OpenRouter-Cache: true' -H "authorization: Bearer $ANTHROPIC_AUTH_TOKEN" -d '${body}'`,
      ]);
      out = r.stdout.trim();
    });
    await w.tick();
    expect(out).toBe('200');
    const seen = w.modelApi?.messages() ?? [];
    expect(seen).toHaveLength(2);
    for (const c of seen) {
      // The route's own pin replaces whatever the sandbox sent: one upstream, no fallbacks.
      expect(c.body?.provider).toMatchObject({ only: ['anthropic'], order: ['anthropic'], allow_fallbacks: false });
      expect(c.body?.models).toBeUndefined();
      expect(c.headers['x-openrouter-cache']).toBeUndefined();
      expect(c.headers.authorization).toMatch(/^Bearer sk-or-v1-/);
    }
    expect((await w.item(key)).run).toMatchObject({ id: runId, state: 'waiting' });
  }, 120_000);

  it('(bp) an answer from another provider ends the step as drift: nothing published, the run fails', async () => {
    w = await World.create('bp_drift', { route: 'openrouter' });
    const { key, runId } = await w.accepted();
    w.modelApi?.answer({ provider: 'SomeOtherUpstream' });
    w.modelLoop({ max: 5, keepTrying: true });
    await w.tick();
    expect(w.modelApi?.messages()[0]?.status).toBe(200);
    const s = await w.item(key);
    expect(s.run).toMatchObject({ id: runId, state: 'failed' });
    expect(s.run?.prNumber ?? null).toBeNull();
    expect(await w.branches()).not.toContain(`factory/${key}-${runId}`);
    const refused = (await w.events()).filter((e) => e.event === 'model.refused');
    expect(refused.map((e) => (e.data as { reason: string }).reason)).toContain('drift');
    // The request carried the route's pin; the answer named another upstream, so it is drift.
    expect(w.modelApi?.messages()[0]?.body?.provider).toMatchObject({ only: ['anthropic'] });
  }, 120_000);

  it('(bp) a 403 from OpenRouter queues the run as budget: a call at $0, never retried elsewhere', async () => {
    w = await World.create('bp_403', { route: 'openrouter' });
    const { key, runId } = await w.accepted();
    w.modelApi?.answer({ status: 403 });
    w.modelLoop({ max: 3 });
    await w.tick();
    const seen = w.modelApi?.messages() ?? [];
    expect(seen).toHaveLength(1);
    expect(seen[0]?.status).toBe(403);
    const r = await w.store.getRun(runId);
    expect(r?.calls).toBe(1);
    expect(Number(r?.spendUsd ?? 0)).toBe(0);
    // Plan 3.1, (bp) (review fix C2): the run waits in the budget queue, nothing published. Decision 59:
    // this is the provider's own spend limit, the hard stop; it still stops the step and requeues.
    expect(r).toMatchObject({ state: 'queued' });
    expect(r?.budgetQueuedAt ?? null).not.toBeNull();
    const deferred = (await w.events()).filter((e) => e.event === 'run.deferred');
    expect(deferred.map((e) => e.data)).toEqual([{ why: 'answer-budget' }]);
    expect(await w.branches()).not.toContain(`factory/${key}-${runId}`);
  }, 120_000);
});

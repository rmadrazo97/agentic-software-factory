// v0.8 agentic defence scenario (cp), plan-v0.8-security §6 (ch); inv-90, inv-91 (SEC-2): a
// token-auth alert in the client tool's body starts exactly one `alert` run: one `scan` step, no
// credential, model-only egress, nothing published. Benign: one digest count and no raise.
// Key route only (decision 69: alert runs never use `seat`).
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { dropTemplates, hasDatabase } from './support/db.js';
import { ALERT_WORLD, alertBody, spyProxy } from './support/defence.js';
import { World } from './support/world.js';

describe.skipIf(!hasDatabase)('(cp) a benign log alert', () => {
  let w: World;
  afterEach(async () => w?.close());
  afterAll(dropTemplates);

  it('one run, no credential, model-only egress; benign is one digest count and no raise', async () => {
    w = await World.create('cp', ALERT_WORLD);
    const plans = spyProxy(w);
    w.script('edit', { scan: { verdict: 'benign', raiseKey: null } } as never);
    expect(await w.postAlert(alertBody({ alert_id: 'a-cp-1' }))).toBe(202);

    const runs = await w.store.listRuns({ limit: 10 });
    const alertRuns = runs.filter((r) => r.trigger === 'alert');
    expect(alertRuns).toHaveLength(1);
    const run = alertRuns[0];
    expect(run).toMatchObject({ agent: 'security:log-triage', startClass: 'security', state: 'queued' });

    await w.tick();
    const after = await w.store.getRun(run?.id ?? '');
    expect(after?.state).toBe('done');
    const steps = await w.store.listSteps({ runId: run?.id ?? '' });
    expect(steps.map((s) => s.kind)).toEqual(['scan']);

    // inv-90: the step's proxy reaches the model (and the door) only; no credential but the model key.
    const mine = plans.filter((p) => p.runId === run?.id);
    expect(mine).toHaveLength(1);
    expect(mine[0]?.plan.sandbox).toEqual({ mirrors: [], tunnels: [], open: false, inject: [] });
    expect(mine[0]?.plan.seat).toBeNull();
    expect(mine[0]?.plan.model).toBeTruthy();
    expect(mine[0]?.secretNames.every((n) => n === mine[0]?.plan.model?.secretRef)).toBe(true);

    // Nothing published, no branch, no item; one benign count in the digest.
    expect(after?.prNumber ?? null).toBeNull();
    const events = await w.events();
    expect(events.filter((e) => e.event === 'raise.admitted')).toHaveLength(0);
    expect(events.find((e) => e.event === 'alert.triaged')?.data).toEqual({ verdict: 'benign' });
    const digest = await w.client.digest({});
    expect(digest.alerts).toMatchObject({ alerts: 1, benign: 1, raised: 0 });
  }, 120_000);
});

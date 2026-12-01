// v0.4 scenario (ao), plan-v0.4 §9 and invariant 32: the collector is down for a whole run, then
// returns. The run merges in the same ticks as with no export at all; health and the digest show
// the backlog; one `export.failed` row marks the streak; once the endpoint answers, the refill
// arrives in log order with the very span IDs the failed posts carried (a replay is the same span).
import { traceIdFor } from '@asf/api';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { dropTemplates, hasDatabase } from './support/db.js';
import { allowListProblems, drainExport, OtlpCollector, otelEnv } from './support/otlp.js';
import { World } from './support/world.js';

const MINUTE = 60_000;

describe.skipIf(!hasDatabase)('(ao) export outage', () => {
  let w: World;
  let collector: OtlpCollector | null = null;
  afterEach(async () => {
    await w?.close();
    await collector?.close();
    collector = null;
  });
  afterAll(dropTemplates);

  it('a run merges on time while the collector is down; the backlog shows; the refill is the same spans', async () => {
    collector = await OtlpCollector.start();
    collector.replyAlways({ kind: 'status', status: 503 });
    w = await World.create('ao', { otelEnv: otelEnv(collector) });

    // The whole run with an export tick after every loop tick: none of them fails or slows a step.
    const exportTick = async () => {
      const t0 = Date.now();
      const r = await w.svc.ctx.exporter.tick();
      expect(Date.now() - t0).toBeLessThan(5_000);
      return r;
    };
    const { key, runId } = await w.accepted();
    await exportTick();
    await w.tick();
    await exportTick();
    await w.ci(key, 'success');
    await w.tick();
    await exportTick();
    await w.review(key, 'approved');
    await w.tick();
    expect((await w.item(key)).item.state).toBe('merged');
    // The streak waits out its backoff (15 minutes at most); a tick inside it posts nothing.
    w.clock.advance(16 * MINUTE);
    const last = await exportTick();
    expect(last.sent).toBe(0);
    expect(last.backlog).toBeGreaterThan(0);
    const failedPosts = collector.requests.length;
    expect(failedPosts).toBeGreaterThan(0);
    const before = await exportTick();
    expect(collector.requests.length).toBe(failedPosts);
    expect(before.backlog).toBe(last.backlog);

    // Health and the digest show the backlog and its age; the run log holds one row for the streak.
    const s = await w.client.status({});
    if (s.kind !== 'factory') throw new Error('status answered without the factory');
    expect(s.health.export).toMatchObject({ on: true, backlog: last.backlog });
    expect(s.health.export?.oldestAgeSeconds).toBeGreaterThanOrEqual(0);
    const digest = await w.client.digest({});
    expect(digest.export).toMatchObject({ on: true, backlog: last.backlog });
    const failed = (await w.events()).filter((e) => e.event === 'export.failed');
    expect(failed).toHaveLength(1);
    expect(failed[0]?.data).toMatchObject({ status: 503 });

    // The endpoint returns: the refill, in log order, with the span IDs the failed posts carried.
    const refused = collector.requests.flatMap((r) => r.spans.map((sp) => sp.spanId));
    collector.replyAlways({ kind: 'ok' });
    w.clock.advance(16 * MINUTE);
    expect(await drainExport(w)).toMatchObject({ backlog: 0 });
    const refill = collector.requests.slice(failedPosts).flatMap((r) => r.spans);
    expect(allowListProblems(collector)).toEqual([]);
    const refillIds = new Set(refill.map((sp) => sp.spanId));
    for (const id of refused) expect(refillIds.has(id)).toBe(true);
    const run = refill.filter((sp) => sp.traceId === traceIdFor(runId) && sp.name !== 'factory');
    const order = run.map((sp) => sp.name);
    // Log order: the acceptance, then the run's root (both written by `accept`), ..., `run.end`.
    expect(order.slice(0, 2)).toEqual(['brief.accepted', expect.stringMatching(/^development\//)]);
    expect(order.at(-1)).toBe('run.end');
    expect(order.indexOf('step/build')).toBeLessThan(order.indexOf('step/verify'));
    expect(order.indexOf('step/verify')).toBeLessThan(order.indexOf('merge.decision'));
    // Recovered: the health line is clear again.
    const after = await w.client.status({});
    if (after.kind !== 'factory') throw new Error('status answered without the factory');
    expect(after.health.export).toEqual({ on: true, backlog: 0, oldestAgeSeconds: null });
  }, 120_000);
});

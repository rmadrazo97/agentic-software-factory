// V6-1 acceptance (plan-v0.6 §5, §6, §8): the sandbox and egress queries on Postgres. A step's
// sandbox, proxy and adapter are recorded once on a running step and read back as the reaper's
// owned set; the denial reader's upsert adds counts, logs one `egress.denied` per pair new to the
// run and keeps both under concurrent batches; the digest counts by first-seen window; denials are
// pruned with the text sweep; a run row carries what was delivered, its containment (set once) and
// the widened fail reasons. Needs Postgres (DATABASE_URL, or
// `scripts/dev-pg.sh run -- pnpm --filter @asf/store test`).
import { briefSha256, type Run, type Store, StoreConflictError } from '@asf/api';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { StoreInputError } from './errors.js';
import { ACTOR, BRIEF, baseUrl, createItem, DAY, freshDatabase, newRun, type TestDb, withAdmin } from './testing/db.js';

describe.skipIf(!baseUrl)('sandbox and egress queries', () => {
  let db: TestDb;
  let s: Store;
  let others: Store[] = [];

  beforeAll(async () => {
    db = await freshDatabase('sandbox');
    s = await db.store();
    others = await Promise.all([db.store(), db.store(), db.store()]);
  }, 60_000);

  afterAll(async () => {
    await db?.drop();
  });

  async function admin<T>(sql: string, params: unknown[] = []): Promise<T[]> {
    return withAdmin(db.url, async (c) => (await c.query(sql, params)).rows as T[]);
  }

  /** A queued run as v0.6 creates it: delivered `vm` and `package-mirrors`. */
  async function vmRun(): Promise<Run> {
    const item = await createItem(s);
    const brief = await s.insertDraftBrief({
      workItemId: item.id,
      body: BRIEF,
      sha256: briefSha256(BRIEF),
      expiresAt: new Date(Date.now() + 14 * DAY),
      actor: 'service',
    });
    const { run } = await s.acceptBrief({
      briefId: brief.id,
      version: brief.version,
      sha256: brief.sha256,
      acceptedBy: 4242,
      at: new Date(),
      run: { ...newRun(item), isolationDelivered: 'vm', egressDelivered: 'package-mirrors' },
      actor: ACTOR,
    });
    return run;
  }

  async function runningStep(): Promise<{ run: Run; stepId: string }> {
    const run = await vmRun();
    await s.moveRun(run.id, {
      from: 'queued',
      to: 'running',
      actor: 'service',
      item: { from: 'queued', to: 'running' },
    });
    const step = await s.startStep({
      runId: run.id,
      workItemId: run.workItemId,
      kind: 'build',
      mcpTokenHash: null,
      actor: 'service',
    });
    return { run, stepId: step.id };
  }

  /** One step runs at a time (`run_steps_one_running_per_slot`, slot 1): each case ends the step it started. */
  async function endStep(stepId: string): Promise<void> {
    await s.finishStep(
      stepId,
      {
        state: 'ok',
        exitCode: 0,
        timedOut: false,
        turns: 1,
        reportedCostUsd: null,
        permissionDenials: 0,
        errorCode: null,
        wallMs: 10,
      },
      'service',
    );
  }

  async function deniedEvents(runId: string) {
    return (await s.listLog({ runId })).filter((e) => e.event === 'egress.denied');
  }

  describe('a run row', () => {
    it('carries the delivered isolation and egress, containment and the denied count', async () => {
      const run = await vmRun();
      expect(run).toMatchObject({ isolationDelivered: 'vm', egressDelivered: 'package-mirrors', egressDenied: 0 });
      expect(run.containment ?? null).toBeNull();
      const patched = await s.updateRun(run.id, { containment: 'candidate-a' });
      expect(patched.containment).toBe('candidate-a');
      // The same value again is no change; another one is refused (set once).
      await expect(s.updateRun(run.id, { containment: 'candidate-a' })).resolves.toMatchObject({
        containment: 'candidate-a',
      });
      await expect(s.updateRun(run.id, { containment: 'in-sandbox' })).rejects.toMatchObject({ code: '23514' });
      expect((await s.getRun(run.id))?.containment).toBe('candidate-a');
    });

    it.each(['isolation-unavailable', 'proxy-lost'] as const)(
      'fails with the new reason %s, run and item',
      async (reason) => {
        const run = await vmRun();
        const failed = await s.moveRun(run.id, {
          from: 'queued',
          to: 'failed',
          reason,
          actor: 'service',
          item: { from: 'queued', to: 'failed' },
        });
        expect(failed).toMatchObject({ state: 'failed', reason });
        expect((await s.getWorkItem(run.workItemId))?.reason).toBe(reason);
      },
    );
  });

  describe('setStepSandbox and liveSteps', () => {
    it('records a running step’s sandbox once; liveSteps lists it', async () => {
      const { run, stepId } = await runningStep();
      await s.setStepSandbox(stepId, { sandboxId: 'sbx-01', proxyId: 'prx.01_a', adapter: 'e2b' });
      expect(await s.getStep(stepId)).toMatchObject({ sandboxId: 'sbx-01', proxyId: 'prx.01_a', adapter: 'e2b' });
      const live = (await s.liveSteps()).find((l) => l.stepId === stepId);
      expect(live).toMatchObject({
        runId: run.id,
        workItemId: run.workItemId,
        sandboxId: 'sbx-01',
        proxyId: 'prx.01_a',
        adapter: 'e2b',
      });
      expect(live?.startedAt).toBeInstanceOf(Date);

      const again = s.setStepSandbox(stepId, { sandboxId: 'sbx-02', proxyId: 'prx-02', adapter: 'e2b' });
      await expect(again).rejects.toBeInstanceOf(StoreConflictError);
      await expect(again).rejects.toMatchObject({ code: 'state' });
      expect((await s.getStep(stepId))?.sandboxId).toBe('sbx-01');
      await endStep(stepId);
    });

    it('lists a running step with no sandbox yet; takes a null proxy; drops ended steps', async () => {
      const { stepId } = await runningStep();
      let live = await s.liveSteps();
      expect(live).toHaveLength(1);
      expect(live[0]).toMatchObject({ stepId, sandboxId: null, proxyId: null, adapter: null });

      await s.setStepSandbox(stepId, { sandboxId: 'sbx-a', proxyId: null, adapter: 'fake' });
      live = await s.liveSteps();
      expect(live[0]).toMatchObject({ stepId, sandboxId: 'sbx-a', proxyId: null, adapter: 'fake' });

      await endStep(stepId);
      expect(await s.liveSteps()).toEqual([]);
      // An ended step takes no sandbox.
      await expect(s.setStepSandbox(stepId, { sandboxId: 'x', proxyId: null, adapter: 'e2b' })).rejects.toMatchObject({
        code: 'state',
      });
    });

    it('refuses malformed IDs before the database, and an unknown step', async () => {
      const { stepId } = await runningStep();
      for (const bad of [
        { sandboxId: '', proxyId: null, adapter: 'e2b' },
        { sandboxId: '../etc', proxyId: null, adapter: 'e2b' },
        { sandboxId: 'a'.repeat(129), proxyId: null, adapter: 'e2b' },
        { sandboxId: 'sbx', proxyId: 'p x', adapter: 'e2b' },
        { sandboxId: 'sbx', proxyId: null, adapter: 'E2B' },
        { sandboxId: 'sbx', proxyId: null, adapter: '' },
      ]) {
        const p = s.setStepSandbox(stepId, bad);
        await expect(p).rejects.toBeInstanceOf(StoreInputError);
        await expect(p).rejects.toMatchObject({ code: 'sandbox' });
      }
      expect((await s.getStep(stepId))?.sandboxId ?? null).toBeNull();
      await endStep(stepId);
      await expect(
        s.setStepSandbox('00000000-0000-4000-8000-000000000000', { sandboxId: 'sbx', proxyId: null, adapter: 'e2b' }),
      ).rejects.toMatchObject({ code: 'not-found' });
      await expect(s.setStepSandbox('nope', { sandboxId: 'sbx', proxyId: null, adapter: 'e2b' })).rejects.toMatchObject(
        {
          code: 'not-found',
        },
      );
    });
  });

  describe('addDenials', () => {
    it('upserts counts, adds to the run, logs each pair once', async () => {
      const run = await vmRun();
      const first = await s.addDenials(
        run.id,
        [
          { host: 'evil.example', port: 443, internal: false, count: 2 },
          { host: '169.254.169.254', port: 80, internal: true, count: 1 },
        ],
        'service',
      );
      expect(first).toEqual({ added: 2 });
      const second = await s.addDenials(
        run.id,
        [
          { host: 'evil.example', port: 443, internal: false, count: 5 },
          { host: 'evil.example', port: 22, internal: false, count: 1 },
        ],
        'service',
      );
      expect(second).toEqual({ added: 1 });

      const rows = await admin<{ host: string; port: number; internal: boolean; count: number }>(
        'SELECT host, port, internal, count FROM egress_denials WHERE run_id = $1 ORDER BY host, port',
        [run.id],
      );
      expect(rows).toEqual([
        { host: '169.254.169.254', port: 80, internal: true, count: 1 },
        { host: 'evil.example', port: 22, internal: false, count: 1 },
        { host: 'evil.example', port: 443, internal: false, count: 7 },
      ]);
      expect((await s.getRun(run.id))?.egressDenied).toBe(9);

      const events = await deniedEvents(run.id);
      expect(events.map((e) => e.data)).toEqual([
        { host: '169.254.169.254', port: 80, internal: true },
        { host: 'evil.example', port: 443, internal: false },
        { host: 'evil.example', port: 22, internal: false },
      ]);
      for (const e of events) {
        expect(e).toMatchObject({ decision: 'refused', reason: null, runId: run.id, workItemId: run.workItemId });
      }
    });

    it('folds a pair repeated in one batch (internal if either says so)', async () => {
      const run = await vmRun();
      const r = await s.addDenials(
        run.id,
        [
          { host: 'db.internal', port: 5432, internal: false, count: 1 },
          { host: 'db.internal', port: 5432, internal: true, count: 3 },
        ],
        'service',
      );
      expect(r).toEqual({ added: 1 });
      expect(await admin('SELECT internal, count FROM egress_denials WHERE run_id = $1', [run.id])).toEqual([
        { internal: true, count: 4 },
      ]);
      expect((await deniedEvents(run.id)).map((e) => e.data)).toEqual([
        { host: 'db.internal', port: 5432, internal: true },
      ]);
    });

    it('an empty batch writes nothing; an unknown run is not found', async () => {
      const run = await vmRun();
      expect(await s.addDenials(run.id, [], 'service')).toEqual({ added: 0 });
      expect((await s.getRun(run.id))?.egressDenied).toBe(0);
      await expect(
        s.addDenials(
          '00000000-0000-4000-8000-000000000000',
          [{ host: 'a.example', port: 1, internal: false, count: 1 }],
          'service',
        ),
      ).rejects.toMatchObject({ code: 'not-found' });
    });

    it('refuses an unmasked host or a bad count and writes nothing (no host in the message)', async () => {
      const run = await vmRun();
      const good = { host: 'ok.example', port: 443, internal: false, count: 1 };
      const hostile = 'Bearer-sk-ant-secret.example/path';
      for (const bad of [
        { ...good, host: hostile },
        { ...good, host: 'UPPER.example' },
        { ...good, host: '::1' },
        { ...good, host: `${'a'.repeat(63)}.${'b'.repeat(63)}.${'c'.repeat(63)}.${'d'.repeat(63)}` },
        { ...good, port: 70000 },
        { ...good, port: 1.5 },
        { ...good, count: 0 },
        { ...good, count: -3 },
        { ...good, count: 2.5 },
      ]) {
        const p = s.addDenials(run.id, [good, bad], 'service');
        await expect(p).rejects.toBeInstanceOf(StoreInputError);
        await expect(p).rejects.toMatchObject({ code: 'denial' });
        const err = await p.catch((e: Error) => e);
        expect((err as Error).message).not.toContain('secret');
      }
      expect(await admin('SELECT 1 FROM egress_denials WHERE run_id = $1', [run.id])).toEqual([]);
      expect(await deniedEvents(run.id)).toEqual([]);
      expect((await s.getRun(run.id))?.egressDenied).toBe(0);
    });

    it('rolls back with the caller’s transaction', async () => {
      const run = await vmRun();
      await expect(
        s.tx(async (q) => {
          await q.addDenials(run.id, [{ host: 'x.example', port: 443, internal: false, count: 1 }], 'service');
          throw new Error('boom');
        }),
      ).rejects.toThrow('boom');
      expect(await admin('SELECT 1 FROM egress_denials WHERE run_id = $1', [run.id])).toEqual([]);
      expect(await deniedEvents(run.id)).toEqual([]);
    });

    it('under concurrent batches from four pools: no lost count, one log row per pair', async () => {
      const run = await vmRun();
      const pairs = Array.from({ length: 6 }, (_, i) => ({ host: `h${i}.example`, port: 443 + (i % 2) }));
      const stores = [s, ...others];
      const batches = 32;
      const results = await Promise.all(
        Array.from({ length: batches }, (_, b) => {
          // Every batch names every pair, in a different order, with a different count.
          const rows = pairs
            .map((p, i) => ({ ...p, internal: false, count: 1 + ((b + i) % 3) }))
            .sort((x, y) => ((x.host.charCodeAt(1) * 7 + b) % 6) - ((y.host.charCodeAt(1) * 7 + b) % 6));
          return (stores[b % stores.length] as Store).addDenials(run.id, rows, 'service');
        }),
      );
      expect(results.reduce((n, r) => n + r.added, 0)).toBe(pairs.length);

      let expectedTotal = 0;
      const expected = new Map<string, number>();
      for (let b = 0; b < batches; b++) {
        pairs.forEach((p, i) => {
          const c = 1 + ((b + i) % 3);
          expected.set(p.host, (expected.get(p.host) ?? 0) + c);
          expectedTotal += c;
        });
      }
      const rows = await admin<{ host: string; count: number }>(
        'SELECT host, count FROM egress_denials WHERE run_id = $1 ORDER BY host',
        [run.id],
      );
      expect(Object.fromEntries(rows.map((r) => [r.host, r.count]))).toEqual(Object.fromEntries(expected));
      expect((await s.getRun(run.id))?.egressDenied).toBe(expectedTotal);
      const events = await deniedEvents(run.id);
      expect(events).toHaveLength(pairs.length);
      expect(new Set(events.map((e) => (e.data as { host: string }).host)).size).toBe(pairs.length);
    }, 60_000);

    it('saturates a flood at the column maximum instead of failing the batch', async () => {
      const run = await vmRun();
      const big = 2_000_000_000;
      await s.addDenials(run.id, [{ host: 'flood.example', port: 443, internal: false, count: big }], 'service');
      await s.addDenials(run.id, [{ host: 'flood.example', port: 443, internal: false, count: big }], 'service');
      expect(await admin('SELECT count FROM egress_denials WHERE run_id = $1', [run.id])).toEqual([
        { count: 2_147_483_647 },
      ]);
      expect((await s.getRun(run.id))?.egressDenied).toBe(2_147_483_647);
    });
  });

  describe('deniedDigestRows and the prune', () => {
    it('counts the denials first seen in [from, to): total, internal, runs; never a host', async () => {
      const from = new Date('2030-01-06T00:00:00Z');
      const to = new Date('2030-01-13T00:00:00Z');
      const a = await vmRun();
      const b = await vmRun();
      await s.addDenials(a.id, [{ host: 'w1.example', port: 443, internal: false, count: 4 }], 'service');
      await s.addDenials(a.id, [{ host: 'svc.internal', port: 8080, internal: true, count: 2 }], 'service');
      await s.addDenials(b.id, [{ host: 'w2.example', port: 443, internal: false, count: 1 }], 'service');
      await s.addDenials(b.id, [{ host: 'late.example', port: 443, internal: false, count: 9 }], 'service');
      await admin(
        `UPDATE egress_denials SET first_at = CASE host
           WHEN 'w1.example' THEN $1::timestamptz WHEN 'svc.internal' THEN $2::timestamptz
           WHEN 'w2.example' THEN $3::timestamptz ELSE $4::timestamptz END
         WHERE run_id = ANY($5::uuid[])`,
        [from, new Date('2030-01-08T12:00:00Z'), new Date('2030-01-12T23:59:59Z'), to, [a.id, b.id]],
      );
      const digest = await s.deniedDigestRows({ from, to });
      expect(digest).toEqual({ total: 7, internal: 2, runs: 2 });
      expect(Object.keys(digest).sort()).toEqual(['internal', 'runs', 'total']);
      expect(
        await s.deniedDigestRows({ from: new Date('2031-01-01T00:00:00Z'), to: new Date('2031-02-01T00:00:00Z') }),
      ).toEqual({
        total: 0,
        internal: 0,
        runs: 0,
      });
      await expect(s.deniedDigestRows({ from: new Date('nope'), to })).rejects.toMatchObject({ code: 'denial' });
    });

    it('the text sweep prunes denials first seen over 30 days ago by the database clock; the run keeps its total', async () => {
      const run = await vmRun();
      await s.addDenials(
        run.id,
        [
          { host: 'old.example', port: 443, internal: false, count: 3 },
          { host: 'new.example', port: 443, internal: false, count: 1 },
        ],
        'service',
      );
      await admin(
        `UPDATE egress_denials SET first_at = now() - interval '31 days' WHERE run_id = $1 AND host = 'old.example'`,
        [run.id],
      );
      // The caller's clock does not matter for denials: a past `now` prunes the old one all the same.
      const texts = await s.deleteExpiredTexts(new Date(0));
      expect(typeof texts).toBe('number');
      expect(await admin('SELECT host FROM egress_denials WHERE run_id = $1', [run.id])).toEqual([
        { host: 'new.example' },
      ]);
      expect((await s.getRun(run.id))?.egressDenied).toBe(4);
      // A caller clock far ahead keeps a fresh denial.
      await s.deleteExpiredTexts(new Date(Date.now() + 365 * DAY));
      expect(await admin('SELECT host FROM egress_denials WHERE run_id = $1', [run.id])).toEqual([
        { host: 'new.example' },
      ]);
    });

    it('the sweep still counts only run_text rows', async () => {
      const at = new Date(Date.now() + 2 * DAY);
      await s.putText('report', 'gone soon', new Date(Date.now() + DAY));
      const run = await vmRun();
      await s.addDenials(run.id, [{ host: 'x.example', port: 1, internal: false, count: 1 }], 'service');
      await admin(`UPDATE egress_denials SET first_at = now() - interval '40 days' WHERE run_id = $1`, [run.id]);
      const due = await admin<{ n: number }>('SELECT count(*)::int AS n FROM run_text WHERE expires_at <= $1', [at]);
      expect(due[0]?.n).toBeGreaterThan(0);
      expect(await s.deleteExpiredTexts(at)).toBe(due[0]?.n);
      expect(await admin('SELECT 1 FROM egress_denials WHERE run_id = $1', [run.id])).toEqual([]);
    });
  });
});

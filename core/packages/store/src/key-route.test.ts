// V7-1 acceptance (plan-v0.7 §5, §6, §8): the key-route queries on Postgres. A run's meter facts
// are set once; `addCall` inserts one row per call and adds it to the run's sums in one transaction,
// with no lost update under concurrent writers and a replayed record counted once; the rows always
// sum to the run row (inv-58); the insert-only and step-run triggers hold; the month and the day are
// UTC calendar periods, triage included; a notice is sent once under concurrency (inv-60); the
// budget queue holds, lists, resumes and expires runs; a lease is issued, renewed and ended once,
// names and hosts only. Needs Postgres (DATABASE_URL, or
// `scripts/dev-pg.sh run -- pnpm --filter @asf/store test`).
import { readFileSync } from 'node:fs';
import {
  briefSha256,
  MODEL_CALL_MODEL_RE,
  MODEL_CALL_PROVIDER_RE,
  type NewModelCall,
  type NewRun,
  type Run,
  type StartClass,
  type Store,
  StoreConflictError,
  type WorkItem,
} from '@asf/api';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { StoreInputError } from './errors.js';
import { MAX_COLUMN_MICROS, microsToUsd, usdToMicros, utcPeriods } from './key-route.js';
import {
  ACTOR,
  BRIEF,
  baseUrl,
  createItem,
  DAY,
  freshDatabase,
  newRun,
  queuedRun,
  SHA,
  type TestDb,
  withAdmin,
} from './testing/db.js';

const REF = `${SHA}:claude-sonnet-5-5`;

describe('micro-dollar text', () => {
  it('round-trips exactly through the numeric(12,6) text', () => {
    for (const m of [0n, 1n, 999_999n, 1_000_000n, 1_234_567n, MAX_COLUMN_MICROS]) {
      expect(usdToMicros(microsToUsd(m))).toBe(m);
    }
    expect(microsToUsd(1_840_000n)).toBe('1.840000');
    expect(usdToMicros('212')).toBe(212_000_000n);
    expect(usdToMicros('0.5')).toBe(500_000n);
    expect(usdToMicros('3.0000019')).toBe(3_000_001n);
  });

  it('cuts the month and the day at UTC midnight', () => {
    // 00:30 at UTC+2 on 1 December is still 30 November in UTC.
    const p = utcPeriods(new Date('2026-12-01T00:30:00+02:00'));
    expect(p.monthFrom.toISOString()).toBe('2026-11-01T00:00:00.000Z');
    expect(p.monthTo.toISOString()).toBe('2026-12-01T00:00:00.000Z');
    expect(p.dayFrom.toISOString()).toBe('2026-11-30T00:00:00.000Z');
    expect(p.dayTo.toISOString()).toBe('2026-12-01T00:00:00.000Z');
    const dec = utcPeriods(new Date('2026-12-31T23:59:59.999Z'));
    expect(dec.monthTo.toISOString()).toBe('2027-01-01T00:00:00.000Z');
    expect(dec.dayTo.toISOString()).toBe('2027-01-01T00:00:00.000Z');
  });
});

describe.skipIf(!baseUrl)('key-route queries', () => {
  let db: TestDb;
  let s: Store;
  let others: Store[] = [];

  beforeAll(async () => {
    db = await freshDatabase('keyroute');
    s = await db.store();
    others = await Promise.all([db.store(), db.store(), db.store()]);
  }, 60_000);

  afterAll(async () => {
    await db?.drop();
  });

  async function admin<T>(sql: string, params: unknown[] = []): Promise<T[]> {
    return withAdmin(db.url, async (c) => (await c.query(sql, params)).rows as T[]);
  }

  async function codeOf(p: Promise<unknown>): Promise<string | undefined> {
    try {
      await p;
    } catch (e) {
      return (e as { code?: string }).code;
    }
    throw new Error('expected a refusal');
  }

  function keyRun(item: WorkItem, startClass: StartClass): Omit<NewRun, 'briefId' | 'trigger'> {
    return {
      ...newRun(item),
      startClass,
      route: 'anthropic-api',
      spendNote: null,
      isolationDelivered: 'vm',
      egressDelivered: 'none',
    };
  }

  /**
   * A queued run on route `anthropic-api`, accepted by the owner. v0.8 agentic defence (VS-3): the
   * class is written at insert, so a case that needs another one asks for it here.
   */
  async function queuedKeyRun(startClass: StartClass = 'person-accepted'): Promise<{ item: WorkItem; run: Run }> {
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
      run: keyRun(item, startClass),
      actor: ACTOR,
    });
    return { item, run };
  }

  async function startedStep(run: Run): Promise<string> {
    const step = await s.startStep({
      runId: run.id,
      workItemId: run.workItemId,
      kind: 'build',
      mcpTokenHash: null,
      actor: 'service',
    });
    return step.id;
  }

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

  /** A running key-route run in usage mode with one ended build step (calls may still be recorded). */
  async function meteredRun(budgetUsd = 6): Promise<{ run: Run; stepId: string }> {
    const { run } = await queuedKeyRun();
    await s.setRunMeter(run.id, { meterMode: 'usage', startClass: 'person-accepted', budgetUsd, callCap: null });
    await s.moveRun(run.id, {
      from: 'queued',
      to: 'running',
      actor: 'service',
      item: { from: 'queued', to: 'running' },
    });
    const stepId = await startedStep(run);
    await endStep(stepId);
    return { run, stepId };
  }

  async function triageStep(): Promise<string> {
    const item = await createItem(s);
    const step = await s.startStep({
      runId: null,
      workItemId: item.id,
      kind: 'triage',
      mcpTokenHash: null,
      actor: 'service',
    });
    await endStep(step.id);
    return step.id;
  }

  function call(over: Partial<NewModelCall> & Pick<NewModelCall, 'runId' | 'stepId' | 'seq'>): NewModelCall {
    return {
      model: 'claude-sonnet-5-5',
      provider: null,
      status: 200,
      input: 1000,
      output: 200,
      cacheRead: 0,
      cacheWrite: 0,
      micros: 6_000n,
      priced: true,
      priceRef: REF,
      drift: false,
      ...over,
    };
  }

  async function sumRows(runId: string): Promise<{ n: number; micros: bigint }> {
    const rows = await admin<{ n: number; usd: string }>(
      'SELECT count(*)::int AS n, coalesce(sum(usd), 0) AS usd FROM model_calls WHERE run_id = $1',
      [runId],
    );
    return { n: rows[0]?.n ?? 0, micros: usdToMicros(rows[0]?.usd ?? '0') };
  }

  describe('a run row', () => {
    it('keeps the spend note on seat only, and reads the meter columns', async () => {
      const seat = await queuedRun(s);
      expect(seat.run).toMatchObject({ route: 'seat', spendNote: 'seat, uncounted', meterMode: null, spendUsd: 0 });
      const { run } = await queuedKeyRun();
      expect(run).toMatchObject({
        route: 'anthropic-api',
        spendNote: null,
        meterMode: null,
        startClass: 'person-accepted',
        budgetUsd: null,
        callCap: null,
        spendUsd: 0,
        calls: 0,
        reportedUsd: null,
        budgetQueuedAt: null,
      });
    });
  });

  describe('setRunMeter', () => {
    it('fixes the meter facts once; the same again is a no-op, another is refused (inv-67)', async () => {
      const { run } = await queuedKeyRun('security');
      const m = { meterMode: 'usage', startClass: 'security', budgetUsd: 1.25, callCap: null } as const;
      await s.setRunMeter(run.id, m);
      await s.setRunMeter(run.id, m);
      expect(await s.getRun(run.id)).toMatchObject({ meterMode: 'usage', startClass: 'security', budgetUsd: 1.25 });
      for (const other of [
        { ...m, budgetUsd: 2 },
        { ...m, startClass: 'background' as const },
        { meterMode: 'count' as const, startClass: 'security' as const, budgetUsd: 1.25, callCap: 40 },
      ]) {
        await expect(s.setRunMeter(run.id, other)).rejects.toMatchObject({ code: 'state' });
      }
      expect((await s.getRun(run.id))?.budgetUsd).toBe(1.25);
    });

    it('sets count mode with its call cap', async () => {
      const { run } = await queuedKeyRun('background');
      await s.setRunMeter(run.id, { meterMode: 'count', startClass: 'background', budgetUsd: 6, callCap: 40 });
      expect(await s.getRun(run.id)).toMatchObject({ meterMode: 'count', callCap: 40, budgetUsd: 6 });
    });

    it('refuses a seat run, a missing run and malformed facts', async () => {
      const seat = await queuedRun(s);
      const ok = { meterMode: 'usage', startClass: 'alert', budgetUsd: 1, callCap: null } as const;
      await expect(s.setRunMeter(seat.run.id, ok)).rejects.toMatchObject({ code: 'state' });
      await expect(s.setRunMeter('00000000-0000-4000-8000-000000000000', ok)).rejects.toBeInstanceOf(
        StoreConflictError,
      );
      const { run } = await queuedKeyRun();
      for (const bad of [
        { ...ok, meterMode: 'free' },
        { ...ok, startClass: 'self' },
        { ...ok, budgetUsd: 0 },
        { ...ok, budgetUsd: -1 },
        { ...ok, budgetUsd: 1e6 },
        { ...ok, budgetUsd: null },
        { meterMode: 'count', startClass: 'alert', budgetUsd: null, callCap: null },
        { meterMode: 'count', startClass: 'alert', budgetUsd: null, callCap: 0 },
        { meterMode: 'count', startClass: 'alert', budgetUsd: null, callCap: 1.5 },
      ]) {
        await expect(s.setRunMeter(run.id, bad as never)).rejects.toBeInstanceOf(StoreInputError);
      }
      expect((await s.getRun(run.id))?.meterMode).toBeNull();
    });
  });

  describe('addCall', () => {
    it('inserts the call and adds it to the run in one transaction; a replay counts once (inv-58)', async () => {
      const { run, stepId } = await meteredRun();
      expect(await s.addCall(call({ runId: run.id, stepId, seq: 1, micros: 1_840_000n }))).toEqual({ added: true });
      expect(await s.addCall(call({ runId: run.id, stepId, seq: 1, micros: 9_000_000n }))).toEqual({ added: false });
      expect(await s.addCall(call({ runId: run.id, stepId, seq: 2, micros: 1n }))).toEqual({ added: true });
      expect(await s.getRun(run.id)).toMatchObject({ spendUsd: 1.840001, calls: 2 });
      expect(await s.spendOf({ runId: run.id })).toEqual({ calls: 2, micros: 1_840_001n });
      expect(await s.spendOf({ stepId })).toEqual({ calls: 2, micros: 1_840_001n });
      expect(await sumRows(run.id)).toEqual({ n: 2, micros: 1_840_001n });
    });

    it("modelCallsOf: the step's rows by seq, exact micros, the stored fields only (request V7-9 §2)", async () => {
      const { run, stepId } = await meteredRun();
      await s.addCall(call({ runId: run.id, stepId, seq: 2, micros: 1n, priced: false, input: null, output: null }));
      await s.addCall(call({ runId: run.id, stepId, seq: 1, micros: 1_234_567n, cacheWrite: 7 }));
      const rows = await s.modelCallsOf(stepId);
      expect(rows.map((r) => r.seq)).toEqual([1, 2]);
      expect(rows[0]).toEqual({
        ...call({ runId: run.id, stepId, seq: 1, micros: 1_234_567n, cacheWrite: 7 }),
        at: expect.any(Date),
      });
      expect(rows[1]).toMatchObject({ micros: 1n, priced: false, input: null, output: null });
      expect(await s.modelCallsOf('not-a-uuid')).toEqual([]);
      expect(await s.modelCallsOf('00000000-0000-4000-8000-000000000000')).toEqual([]);
    });

    it('adds every call of concurrent writers: no lost update, rows sum to the run row', async () => {
      const { run, stepId } = await meteredRun(1000);
      const stores = [s, ...others];
      const calls = Array.from({ length: 64 }, (_, i) =>
        call({ runId: run.id, stepId, seq: i + 1, micros: BigInt(1 + ((i * 7919) % 50_000)) }),
      );
      // Each call sent twice, from different connections at once: the replay counts once.
      const results = await Promise.all(
        [...calls, ...calls].map((c, i) => (stores[i % stores.length] as Store).addCall(c)),
      );
      expect(results.filter((r) => r.added)).toHaveLength(64);
      const want = calls.reduce((a, c) => a + c.micros, 0n);
      expect(await s.spendOf({ runId: run.id })).toEqual({ calls: 64, micros: want });
      expect(await sumRows(run.id)).toEqual({ n: 64, micros: want });
    });

    it('property: over random calls and replays the rows always sum to the run row', async () => {
      let seed = 7;
      const rand = (n: number) => {
        seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
        return seed % n;
      };
      for (let round = 0; round < 4; round += 1) {
        const { run, stepId } = await meteredRun(1000);
        const sent = Array.from({ length: 12 + rand(12) }, () =>
          call({
            runId: run.id,
            stepId,
            seq: 1 + rand(10),
            micros: BigInt(rand(3_000_000)),
            priced: false,
            status: [200, 429, 500, 0][rand(4)] as number,
          }),
        );
        await Promise.all(sent.map((c, i) => (i % 2 === 0 ? s : (others[0] as Store)).addCall(c)));
        const run2 = await s.getRun(run.id);
        const rows = await sumRows(run.id);
        expect(run2?.calls).toBe(rows.n);
        expect(await s.spendOf({ runId: run.id })).toEqual({ calls: rows.n, micros: rows.micros });
        expect(rows.n).toBe(new Set(sent.map((c) => c.seq)).size);
      }
    });

    it('stores unpriced calls at their dollars and a non-2xx at $0, each one call', async () => {
      const { run, stepId } = await meteredRun();
      await s.addCall(
        call({ runId: run.id, stepId, seq: 1, priced: false, input: null, output: null, micros: 750_000n }),
      );
      await s.addCall(
        call({ runId: run.id, stepId, seq: 2, priced: false, status: 529, input: null, output: null, micros: 0n }),
      );
      await s.addCall(call({ runId: run.id, stepId, seq: 3, drift: true, provider: 'Example Cloud' }));
      expect(await s.spendOf({ runId: run.id })).toEqual({ calls: 3, micros: 756_000n });
      const rows = await admin<{ seq: number; priced: boolean; drift: boolean; provider: string | null }>(
        'SELECT seq, priced, drift, provider FROM model_calls WHERE step_id = $1 ORDER BY seq',
        [stepId],
      );
      expect(rows.map((r) => [r.priced, r.drift, r.provider])).toEqual([
        [false, false, null],
        [false, false, null],
        [true, true, 'Example Cloud'],
      ]);
    });

    it('keys triage calls by step with no run, and they land in the month', async () => {
      const stepId = await triageStep();
      const before = await s.monthSpend(new Date());
      await s.addCall(call({ runId: null, stepId, seq: 1, micros: 2_500_000n }));
      await s.addCall(call({ runId: null, stepId, seq: 2, micros: 500_000n }));
      expect(await s.spendOf({ stepId })).toEqual({ calls: 2, micros: 3_000_000n });
      const after = await s.monthSpend(new Date());
      expect(after.micros - before.micros).toBe(3_000_000n);
      expect(after.dayMicros - before.dayMicros).toBe(3_000_000n);
    });

    it('refuses a call charged to another run, a seat run, and a missing step', async () => {
      const a = await meteredRun();
      const b = await meteredRun();
      await expect(s.addCall(call({ runId: b.run.id, stepId: a.stepId, seq: 1 }))).rejects.toMatchObject({
        code: 'call',
      });
      await expect(s.addCall(call({ runId: null, stepId: a.stepId, seq: 1 }))).rejects.toMatchObject({ code: 'call' });
      const triage = await triageStep();
      await expect(s.addCall(call({ runId: a.run.id, stepId: triage, seq: 1 }))).rejects.toMatchObject({
        code: 'call',
      });
      await expect(
        s.addCall(call({ runId: null, stepId: '00000000-0000-4000-8000-000000000000', seq: 1 })),
      ).rejects.toMatchObject({ code: 'not-found' });

      const seat = await queuedRun(s);
      await s.moveRun(seat.run.id, {
        from: 'queued',
        to: 'running',
        actor: 'service',
        item: { from: 'queued', to: 'running' },
      });
      const seatStep = await startedStep(seat.run);
      await endStep(seatStep);
      await expect(s.addCall(call({ runId: seat.run.id, stepId: seatStep, seq: 1 }))).rejects.toMatchObject({
        code: 'state',
      });
      expect(await sumRows(seat.run.id)).toEqual({ n: 0, micros: 0n });
      expect(await s.spendOf({ runId: a.run.id })).toEqual({ calls: 0, micros: 0n });
    });

    it('refuses malformed calls before any write, and a priced call with tokens at $0 (inv-61)', async () => {
      const { run, stepId } = await meteredRun();
      const ok = call({ runId: run.id, stepId, seq: 1 });
      for (const bad of [
        { ...ok, seq: 0 },
        { ...ok, seq: 1.5 },
        { ...ok, status: 600 },
        { ...ok, input: -1 },
        { ...ok, micros: -1n },
        { ...ok, micros: 5 },
        { ...ok, micros: MAX_COLUMN_MICROS + 1n },
        { ...ok, model: 'bad model; drop' },
        { ...ok, provider: '-x' },
        { ...ok, priceRef: 'nope' },
        { ...ok, priced: 'yes' },
        { ...ok, drift: null },
        { ...ok, stepId: 'not-a-uuid' },
        { ...ok, micros: 0n },
        { ...ok, cacheRead: null },
      ]) {
        await expect(s.addCall(bad as never)).rejects.toBeInstanceOf(StoreInputError);
      }
      // A priced call with no tokens may be $0.
      await s.addCall({ ...ok, input: 0, output: 0, micros: 0n });
      expect(await s.spendOf({ runId: run.id })).toEqual({ calls: 1, micros: 0n });
    });

    it('both triggers hold: model_calls is insert-only, and a run sum never shrinks', async () => {
      const { run, stepId } = await meteredRun();
      await s.addCall(call({ runId: run.id, stepId, seq: 1, micros: 1_000_000n }));
      expect(await codeOf(admin('UPDATE model_calls SET usd = 0 WHERE step_id = $1', [stepId]))).toBe('42501');
      expect(await codeOf(admin('DELETE FROM model_calls WHERE step_id = $1', [stepId]))).toBe('42501');
      expect(await codeOf(admin('UPDATE runs SET spend_usd = 0 WHERE id = $1', [run.id]))).toBe('23514');
      expect(await codeOf(admin('UPDATE runs SET calls = 0 WHERE id = $1', [run.id]))).toBe('23514');
      // The service role holds no UPDATE or DELETE on the table at all.
      const grants = await admin<{ privilege_type: string }>(
        `SELECT privilege_type FROM information_schema.role_table_grants
          WHERE table_name = 'model_calls' AND grantee = 'asf_service' ORDER BY privilege_type`,
      );
      expect(grants.map((g) => g.privilege_type)).toEqual(['INSERT', 'SELECT']);
      expect(await s.spendOf({ runId: run.id })).toEqual({ calls: 1, micros: 1_000_000n });
    });
  });

  describe('spendOf and addReportedUsd', () => {
    it('throws for a missing run or step (the meter then fails closed)', async () => {
      const none = '00000000-0000-4000-8000-000000000000';
      await expect(s.spendOf({ runId: none })).rejects.toMatchObject({ code: 'not-found' });
      await expect(s.spendOf({ stepId: none })).rejects.toMatchObject({ code: 'not-found' });
      await expect(s.spendOf({ runId: 'x' })).rejects.toMatchObject({ code: 'not-found' });
    });

    it('keeps reported dollars apart from spend, count mode only, concurrent adds kept', async () => {
      const { run } = await queuedKeyRun();
      await s.setRunMeter(run.id, { meterMode: 'count', startClass: 'person-accepted', budgetUsd: 6, callCap: 40 });
      await s.moveRun(run.id, {
        from: 'queued',
        to: 'running',
        actor: 'service',
        item: { from: 'queued', to: 'running' },
      });
      const stepId = await startedStep(run);
      await endStep(stepId);
      await s.addCall(
        call({
          runId: run.id,
          stepId,
          seq: 1,
          priced: false,
          model: null,
          input: null,
          output: null,
          cacheRead: null,
          cacheWrite: null,
          micros: 0n,
        }),
      );
      const stores = [s, ...others];
      await Promise.all(Array.from({ length: 20 }, (_, i) => (stores[i % 4] as Store).addReportedUsd(run.id, 50_000n)));
      expect(await s.getRun(run.id)).toMatchObject({ reportedUsd: 1, spendUsd: 0, calls: 1 });
      expect(await s.spendOf({ runId: run.id })).toEqual({ calls: 1, micros: 0n });
      const usage = await meteredRun();
      await expect(s.addReportedUsd(usage.run.id, 1n)).rejects.toMatchObject({ code: 'state' });
      await expect(s.addReportedUsd(run.id, -1n)).rejects.toBeInstanceOf(StoreInputError);
    });
  });

  describe('monthSpend', () => {
    /** A call row at a set time, as the admin (the store stamps `now()`). */
    async function callAt(stepId: string, runId: string | null, seq: number, at: string, usd: string): Promise<void> {
      await admin(
        `INSERT INTO model_calls (run_id, step_id, seq, model, status, input, output, cache_read, cache_write, usd, priced, price_ref, at)
         VALUES ($1, $2, $3, 'claude-sonnet-5-5', 200, 10, 10, 0, 0, $4::numeric, true, $5, $6::timestamptz)`,
        [runId, stepId, seq, usd, REF, at],
      );
    }

    it('sums the UTC calendar month and day, the boundary on UTC midnight, triage included', async () => {
      const { run, stepId } = await meteredRun();
      const triage = await triageStep();
      await callAt(stepId, run.id, 101, '2031-01-31T23:59:59.999Z', '1.000000');
      await callAt(stepId, run.id, 102, '2031-02-01T00:00:00Z', '2.000000');
      await callAt(triage, null, 103, '2031-02-01T01:00:00+02:00', '4.000000'); // 31 Jan, 23:00 UTC
      await callAt(triage, null, 104, '2031-02-28T23:59:59Z', '8.000000');
      await callAt(stepId, run.id, 105, '2031-03-01T00:00:00Z', '16.000000');

      expect(await s.monthSpend(new Date('2031-01-15T00:00:00Z'))).toMatchObject({ micros: 5_000_000n, dayMicros: 0n });
      expect(await s.monthSpend(new Date('2031-01-31T12:00:00Z'))).toMatchObject({
        micros: 5_000_000n,
        dayMicros: 5_000_000n,
      });
      // 1 February at 01:00 in UTC+2 is still 31 January in UTC.
      expect(await s.monthSpend(new Date('2031-02-01T01:00:00+02:00'))).toMatchObject({
        micros: 5_000_000n,
        dayMicros: 5_000_000n,
      });
      expect(await s.monthSpend(new Date('2031-02-01T00:00:00Z'))).toMatchObject({
        micros: 10_000_000n,
        dayMicros: 2_000_000n,
      });
      expect(await s.monthSpend(new Date('2031-03-01T00:00:00Z'))).toMatchObject({
        micros: 16_000_000n,
        dayMicros: 16_000_000n,
        reportedMicros: 0n,
      });
      await expect(s.monthSpend(new Date('nope'))).rejects.toBeInstanceOf(StoreInputError);
    });
  });

  describe('putNotice', () => {
    it('sends each notice once under concurrency, with one log row (inv-60)', async () => {
      const stores = [s, ...others];
      const sent = await Promise.all(
        Array.from({ length: 12 }, (_, i) =>
          (stores[i % 4] as Store).putNotice({ period: '2031-05-01', kind: 'p80', actor: 'service' }),
        ),
      );
      expect(sent.filter(Boolean)).toHaveLength(1);
      expect(await s.putNotice({ period: '2031-05-01', kind: 'p100', actor: 'service' })).toBe(true);
      expect(await s.putNotice({ period: '2031-05-17', kind: 'day', actor: 'service' })).toBe(true);
      expect(await s.putNotice({ period: '2031-05-17', kind: 'day', actor: 'service' })).toBe(false);
      expect(await s.putNotice({ period: '2031-05-18', kind: 'day', actor: 'service' })).toBe(true);
      const logged = (await s.listLog({ limit: 1000 })).filter((e) => e.event === 'budget.notice');
      expect(logged.map((e) => [e.data, e.decision])).toEqual([
        [{ kind: 'p80' }, 'info'],
        [{ kind: 'p100' }, 'info'],
        [{ kind: 'day' }, 'info'],
        [{ kind: 'day' }, 'info'],
      ]);
    });

    it('noticesOf: the notices of one UTC month, by period and kind (request V7-8 §2)', async () => {
      await s.putNotice({ period: '2032-07-01', kind: 'p100', actor: 'service' });
      await s.putNotice({ period: '2032-07-01', kind: 'p80', actor: 'service' });
      await s.putNotice({ period: '2032-07-31', kind: 'day', actor: 'service' });
      await s.putNotice({ period: '2032-08-01', kind: 'p80', actor: 'service' });
      await s.putNotice({ period: '2032-06-30', kind: 'day', actor: 'service' });
      expect(await s.noticesOf('2032-07')).toEqual([
        { period: '2032-07-01', kind: 'p100' },
        { period: '2032-07-01', kind: 'p80' },
        { period: '2032-07-31', kind: 'day' },
      ]);
      expect(await s.noticesOf('2032-09')).toEqual([]);
      for (const bad of ['2032-13', '2032-7', '2032-07-01', '', 7]) {
        await expect(s.noticesOf(bad as never)).rejects.toBeInstanceOf(StoreInputError);
      }
    });

    it('refuses a month notice not keyed by the first day, and malformed periods', async () => {
      for (const bad of [
        { period: '2031-05-02', kind: 'p80' },
        { period: '2031-02-30', kind: 'day' },
        { period: '2031-5-1', kind: 'day' },
        { period: '2031-05-01', kind: 'p50' },
      ]) {
        await expect(s.putNotice({ ...bad, actor: 'service' } as never)).rejects.toBeInstanceOf(StoreInputError);
      }
    });
  });

  describe('the budget queue', () => {
    /** Claims until the queue is empty; returns the claimed run IDs. */
    async function drain(): Promise<string[]> {
      const ids: string[] = [];
      for (;;) {
        const r = await s.claimNextRun({ workerId: 'w-1', now: new Date(), leaseMs: 60 * 60 * 1000 });
        if (!r) return ids;
        ids.push(r.id);
      }
    }

    it('holds a queued run out of the claim, lists it, and resumes it', async () => {
      await drain();
      const held = await queuedKeyRun('background');
      const behind = await queuedKeyRun();
      await s.setBudgetHold(held.run.id, { held: true, startClass: 'background', actor: 'service' });
      // Holding again keeps the first time and writes no second row.
      const first = (await s.getRun(held.run.id))?.budgetQueuedAt;
      await s.setBudgetHold(held.run.id, { held: true, startClass: 'background', actor: 'service' });
      expect((await s.getRun(held.run.id))?.budgetQueuedAt).toEqual(first);
      const events = (await s.listLog({ runId: held.run.id })).filter((e) => e.event === 'run.budget_queued');
      expect(events.map((e) => [e.data, e.decision])).toEqual([[{ startClass: 'background' }, 'refused']]);

      expect(await drain()).toEqual([behind.run.id]);
      const queue = await s.budgetQueued();
      expect(queue).toEqual([
        {
          runId: held.run.id,
          workItemId: held.item.id,
          startClass: 'background',
          acceptedAt: expect.any(Date),
          queuedAt: first,
        },
      ]);
      // The class is the service's, set once: another one is refused.
      await expect(
        s.setBudgetHold(held.run.id, { held: true, startClass: 'alert', actor: 'service' }),
      ).rejects.toMatchObject({ code: 'state' });

      await s.setBudgetHold(held.run.id, { held: false, startClass: 'background', actor: 'service' });
      expect(await s.budgetQueued()).toEqual([]);
      expect(await drain()).toEqual([held.run.id]);
      // Its start fixes the meter with the same class; another class is refused.
      await expect(
        s.setRunMeter(held.run.id, { meterMode: 'usage', startClass: 'alert', budgetUsd: 1, callCap: null }),
      ).rejects.toMatchObject({ code: 'state' });
      await s.setRunMeter(held.run.id, { meterMode: 'usage', startClass: 'background', budgetUsd: 1, callCap: null });
    });

    it('leaves the queue on any move out of queued, and refuses to hold a run that is not queued', async () => {
      const held = await queuedKeyRun();
      await s.setBudgetHold(held.run.id, { held: true, startClass: 'person-accepted', actor: 'service' });
      const moved = await s.moveRun(held.run.id, {
        from: 'queued',
        to: 'cancelled',
        reason: 'killed',
        actor: ACTOR,
        item: { from: 'queued', to: 'cancelled' },
      });
      expect(moved).toMatchObject({ state: 'cancelled', budgetQueuedAt: null });
      await expect(
        s.setBudgetHold(held.run.id, { held: true, startClass: 'person-accepted', actor: 'service' }),
      ).rejects.toMatchObject({ code: 'state' });
      expect(await s.budgetQueued()).toEqual([]);
    });

    it('cancels runs held longer than the cut-off with reason budget, run and item', async () => {
      const old = await queuedKeyRun('background');
      const young = await queuedKeyRun('security');
      await s.setBudgetHold(old.run.id, { held: true, startClass: 'background', actor: 'service' });
      await s.setBudgetHold(young.run.id, { held: true, startClass: 'security', actor: 'service' });
      await admin(`UPDATE runs SET budget_queued_at = now() - interval '15 days' WHERE id = $1`, [old.run.id]);
      const cutoff = new Date(Date.now() - 14 * DAY);
      const stores = [s, ...others];
      const results = await Promise.all(
        stores.map((st) => st.expireBudgetQueued({ olderThan: cutoff, actor: 'service' })),
      );
      expect(results.flat()).toEqual([old.run.id]);
      expect(await s.getRun(old.run.id)).toMatchObject({ state: 'cancelled', reason: 'budget', budgetQueuedAt: null });
      expect(await s.getWorkItem(old.item.id)).toMatchObject({ state: 'cancelled', reason: 'budget' });
      const moves = (await s.listLog({ runId: old.run.id })).filter((e) => e.event === 'run.transition');
      expect(moves.at(-1)).toMatchObject({ data: { from: 'queued', to: 'cancelled' }, reason: 'budget' });
      expect((await s.budgetQueued()).map((q) => q.runId)).toEqual([young.run.id]);
      await s.setBudgetHold(young.run.id, { held: false, startClass: 'security', actor: 'service' });
    });
  });

  describe('credential leases', () => {
    it('issues, renews and ends a lease once, logging names and hosts only', async () => {
      const { run } = await queuedKeyRun();
      await s.moveRun(run.id, {
        from: 'queued',
        to: 'running',
        actor: 'service',
        item: { from: 'queued', to: 'running' },
      });
      const stepId = await startedStep(run);
      const l = { runId: run.id, stepId, name: 'model-key', host: 'api.anthropic.com' };
      const first = await s.issueLease(l);
      expect(first).toMatchObject({ ...l, endedAt: null });
      const second = await s.issueLease(l);
      expect(second.id).not.toBe(first.id);
      const stores = [s, ...others];
      const ended = await Promise.all(stores.map((st) => st.endLeases(stepId)));
      expect(ended.reduce((a, n) => a + n, 0)).toBe(1);
      expect(await s.endLeases(stepId)).toBe(0);
      const rows = await admin<{ id: string; ended_at: Date | null }>(
        'SELECT id, ended_at FROM credential_leases WHERE step_id = $1 ORDER BY issued_at, id',
        [stepId],
      );
      expect(rows).toHaveLength(2);
      expect(rows.every((r) => r.ended_at !== null)).toBe(true);
      const log = (await s.listLog({ runId: run.id })).filter((e) => e.event.startsWith('credential.'));
      expect(log.map((e) => [e.event, e.data, e.stepId])).toEqual([
        ['credential.issued', { name: 'model-key', host: 'api.anthropic.com' }, stepId],
        ['credential.ended', { name: 'model-key', host: 'api.anthropic.com' }, stepId],
        ['credential.issued', { name: 'model-key', host: 'api.anthropic.com' }, stepId],
        ['credential.ended', { name: 'model-key', host: 'api.anthropic.com' }, stepId],
      ]);
      // An ended step gets no lease.
      await endStep(stepId);
      await expect(s.issueLease(l)).rejects.toMatchObject({ code: 'state' });
    });

    it('refuses a lease for another run, a bad name or host, and a missing step', async () => {
      const a = await meteredRun();
      const stepId = await triageStep();
      await expect(
        s.issueLease({ runId: a.run.id, stepId, name: 'model-key', host: 'api.anthropic.com' }),
      ).rejects.toMatchObject({ code: 'lease' });
      for (const bad of [
        { name: 'Model_Key', host: 'api.anthropic.com' },
        { name: 'model-key', host: 'API.anthropic.com' },
        { name: 'model-key', host: 'api.anthropic.com:443' },
        { name: 'model-key', host: 'https://openrouter.ai' },
      ]) {
        await expect(s.issueLease({ runId: null, stepId, ...bad })).rejects.toBeInstanceOf(StoreInputError);
      }
      await expect(
        s.issueLease({
          runId: null,
          stepId: '00000000-0000-4000-8000-000000000000',
          name: 'model-key',
          host: 'openrouter.ai',
        }),
      ).rejects.toMatchObject({ code: 'not-found' });
      expect(await s.endLeases('not-a-uuid')).toBe(0);
    });

    it('issues a run-less lease for a running triage step', async () => {
      const item = await createItem(s);
      const step = await s.startStep({
        runId: null,
        workItemId: item.id,
        kind: 'triage',
        mcpTokenHash: null,
        actor: 'service',
      });
      const lease = await s.issueLease({ runId: null, stepId: step.id, name: 'model-key', host: 'openrouter.ai' });
      expect(lease).toMatchObject({ runId: null, stepId: step.id, endedAt: null });
      expect(await s.endLeases(step.id)).toBe(1);
      await endStep(step.id);
      const log = (await s.listLog({ workItemId: item.id })).filter((e) => e.event.startsWith('credential.'));
      expect(log.map((e) => [e.event, e.runId])).toEqual([
        ['credential.issued', null],
        ['credential.ended', null],
      ]);
    });
  });

  describe('v0.7 review fixes', () => {
    it('S3/C4/C6: a step reports once, a count-mode run grows with it, triage counts, the month and the day sum by date', async () => {
      const { run } = await queuedKeyRun();
      await s.setRunMeter(run.id, { meterMode: 'count', startClass: 'person-accepted', budgetUsd: 6, callCap: 40 });
      await s.moveRun(run.id, {
        from: 'queued',
        to: 'running',
        actor: 'service',
        item: { from: 'queued', to: 'running' },
      });
      const stepId = await startedStep(run);
      await endStep(stepId);
      const triage = await triageStep();
      const far = new Date('2031-03-15T12:00:00Z');
      const before = await s.monthSpend(far);
      expect(await s.setStepReported(stepId, 400_000n, far)).toEqual({ added: true });
      expect(await s.setStepReported(stepId, 999_000n, far)).toEqual({ added: false });
      expect(await s.setStepReported(triage, 100_000n, new Date('2031-03-02T00:00:00Z'))).toEqual({ added: true });
      expect(await s.getRun(run.id)).toMatchObject({ reportedUsd: 0.4, spendUsd: 0 });
      const after = await s.monthSpend(far);
      expect(after.reportedMicros - before.reportedMicros).toBe(500_000n);
      expect(after.dayMicros - before.dayMicros).toBe(400_000n);
      expect(after.micros).toBe(before.micros);
      expect((await s.monthSpend(new Date('2031-04-01T00:00:00Z'))).reportedMicros).toBe(0n);
      // Set once, even by the admin.
      expect(await codeOf(admin('UPDATE run_steps SET reported_usd = 0 WHERE id = $1', [stepId]))).toBe('23514');
      await expect(s.setStepReported(stepId, -1n, far)).rejects.toBeInstanceOf(StoreInputError);
    });

    it('S4: admissions are insert-only; one never recorded on an ended step is listed, a recorded one is not', async () => {
      const { run, stepId } = await meteredRun();
      await s.admitCall({ stepId, seq: 1, runId: run.id, mode: 'usage' });
      await s.admitCall({ stepId, seq: 1, runId: run.id, mode: 'usage' });
      await s.admitCall({ stepId, seq: 2, runId: run.id, mode: 'usage' });
      await s.addCall(call({ runId: run.id, stepId, seq: 1 }));
      const later = new Date(Date.now() + 60_000);
      const open = (await s.unclosedAdmissions({ olderThan: later, limit: 100 })).filter((a) => a.stepId === stepId);
      expect(open).toEqual([{ stepId, seq: 2, runId: run.id, mode: 'usage' }]);
      expect((await s.unclosedAdmissions({ olderThan: new Date(0), limit: 100 })).length).toBe(0);
      expect(await codeOf(admin('DELETE FROM admitted_calls WHERE step_id = $1', [stepId]))).toBe('23514');
      await expect(s.admitCall({ stepId, seq: 0, runId: run.id, mode: 'usage' })).rejects.toBeInstanceOf(
        StoreInputError,
      );
      // A running step's admissions are its meter's own.
      const live = await queuedKeyRun();
      await s.setRunMeter(live.run.id, { meterMode: 'count', startClass: 'person-accepted', budgetUsd: 6, callCap: 4 });
      await s.moveRun(live.run.id, {
        from: 'queued',
        to: 'running',
        actor: 'service',
        item: { from: 'queued', to: 'running' },
      });
      const liveStep = await startedStep(live.run);
      await s.admitCall({ stepId: liveStep, seq: 1, runId: live.run.id, mode: 'count' });
      expect((await s.unclosedAdmissions({ olderThan: later, limit: 100 })).some((a) => a.stepId === liveStep)).toBe(
        false,
      );
      await endStep(liveStep);
    });

    it('S9: the api name patterns are the migration CHECKs', async () => {
      const text = readFileSync(new URL('../migrations/20261206000000000_key_route.sql', import.meta.url), 'utf8');
      expect(text).toContain(`model ~ '${MODEL_CALL_MODEL_RE.source}'`);
      expect(text).toContain(`provider ~ '${MODEL_CALL_PROVIDER_RE.source}'`);
    });

    it('C1: a resumed person-accepted run is claimed before an older background one; a re-hold keeps its first time', async () => {
      for (;;) {
        if (!(await s.claimNextRun({ workerId: 'w-c1', now: new Date(), leaseMs: 3_600_000 }))) break;
      }
      const background = await queuedKeyRun('background');
      const accepted = await queuedKeyRun();
      await s.setBudgetHold(background.run.id, { held: true, startClass: 'background', actor: 'service' });
      await s.setBudgetHold(accepted.run.id, { held: true, startClass: 'person-accepted', actor: 'service' });
      const first = (await s.getRun(background.run.id))?.budgetQueuedAt;
      await s.setBudgetHold(background.run.id, { held: false, startClass: 'background', actor: 'service' });
      await s.setBudgetHold(accepted.run.id, { held: false, startClass: 'person-accepted', actor: 'service' });
      const claim = () => s.claimNextRun({ workerId: 'w-c1', now: new Date(), leaseMs: 3_600_000 });
      expect((await claim())?.id).toBe(accepted.run.id);
      expect((await claim())?.id).toBe(background.run.id);
      await s.releaseClaim(background.run.id, 'w-c1');
      await new Promise((r) => setTimeout(r, 20));
      await s.setBudgetHold(background.run.id, { held: true, startClass: 'background', actor: 'service' });
      expect((await s.getRun(background.run.id))?.budgetQueuedAt).toEqual(first);
    });
  });
});

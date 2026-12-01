// Lifecycle review fixes in the store (core/.build/review/lifecycle.md): the pause-guarded start
// move (M1), the lane-wide open-PR count (M3), orphaned step recovery (M5), wall-clock
// accounting at step end and in recovery (m6), the CI-wait deadline (m3), own-claim release (m8)
// and the run lock used around a merge (m1).
import { type Store, StoreConflictError } from '@asf/api';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { baseUrl, freshDatabase, queuedRun, type TestDb, withAdmin } from './testing/db.js';

async function conflict(p: Promise<unknown>): Promise<StoreConflictError> {
  try {
    await p;
  } catch (e) {
    if (e instanceof StoreConflictError) return e;
    throw e;
  }
  throw new Error('expected a StoreConflictError');
}

describe.skipIf(!baseUrl)('lifecycle fixes', () => {
  let db: TestDb;
  let s: Store;

  beforeAll(async () => {
    db = await freshDatabase('recov');
    s = await db.store();
  }, 60_000);

  afterAll(async () => {
    await db?.drop();
  });

  async function runningRun(app = 'my-app') {
    const r = await queuedRun(s, app);
    await s.moveRun(r.run.id, {
      from: 'queued',
      to: 'running',
      actor: 'service',
      item: { from: 'queued', to: 'running' },
    });
    return r;
  }

  it('M1: a pause-guarded start move is refused while paused and writes nothing', async () => {
    const { item, run } = await queuedRun(s);
    await s.setPaused({ paused: true, reason: 'owner', killLive: false, actor: 'service' });
    const before = await s.listLog({ runId: run.id });
    const move = { from: 'queued', to: 'running', actor: 'service', unlessPaused: true } as const;
    expect((await conflict(s.moveRun(run.id, { ...move, item: { from: 'queued', to: 'running' } }))).code).toBe(
      'state',
    );
    expect(await s.getRun(run.id)).toMatchObject({ state: 'queued' });
    expect((await s.getWorkItem(item.id))?.state).toBe('queued');
    expect(await s.listLog({ runId: run.id })).toEqual(before);
    await s.setPaused({ paused: false, reason: null, killLive: false, actor: 'service' });
    expect(await s.moveRun(run.id, { ...move, item: { from: 'queued', to: 'running' } })).toMatchObject({
      state: 'running',
    });
    await s.moveRun(run.id, { from: 'running', to: 'failed', reason: 'sandbox', actor: 'service' });
  });

  it('m3: every wait needs a deadline (store and schema)', async () => {
    const { run } = await runningRun();
    expect(
      (await conflict(s.moveRun(run.id, { from: 'running', to: 'waiting', waitKind: 'ci', actor: 'service' }))).code,
    ).toBe('state');
    await expect(
      withAdmin(db.url, (c) =>
        c.query(`UPDATE runs SET state = 'waiting', wait_kind = 'ci', expires_at = NULL WHERE id = $1`, [run.id]),
      ),
    ).rejects.toThrow();
    await s.moveRun(run.id, { from: 'running', to: 'failed', reason: 'sandbox', actor: 'service' });
  });

  it('M3: counts open run PRs over the whole lane, not per app', async () => {
    const before = await s.countOpenRunPrs('development');
    const a = await runningRun('my-app');
    const b = await runningRun('other-app');
    await s.updateRun(a.run.id, { prNumber: 11, headSha: 'b'.repeat(40) });
    await s.updateRun(b.run.id, { prNumber: 12, headSha: 'b'.repeat(40) });
    expect(await s.countOpenRunPrs('development')).toBe(before + 2);
    expect(await s.countOpenRunPrs('attended')).toBe(0);
    for (const r of [a, b])
      await s.moveRun(r.run.id, { from: 'running', to: 'failed', reason: 'checks', actor: 'service' });
    expect(await s.countOpenRunPrs('development')).toBe(before);
  });

  it('M5/m6: failOrphanStep ends a running step failed and adds its wall time to the run', async () => {
    const { item, run } = await runningRun();
    const step = await s.startStep({
      runId: run.id,
      workItemId: item.id,
      kind: 'build',
      mcpTokenHash: null,
      actor: 'service',
    });
    await withAdmin(db.url, (c) =>
      c.query(`UPDATE run_steps SET started_at = now() - interval '90 seconds' WHERE id = $1`, [step.id]),
    );
    // v0.3 fix round (M1): charged to its last heartbeat only; seen running until now.
    await s.touchStep(step.id);
    const ended = await s.failOrphanStep(step.id, 'service');
    expect(ended).toMatchObject({ id: step.id, state: 'failed' });
    expect(await s.getRunningStep()).toBeNull();
    const after = await s.getRun(run.id);
    expect(after?.wallMs).toBeGreaterThanOrEqual(90_000);
    expect(after?.state).toBe('running');
    expect(await s.failOrphanStep(step.id, 'service')).toBeNull();
    expect(await s.failOrphanStep('nope', 'service')).toBeNull();
    const ev = (await s.listLog({ runId: run.id })).at(-1);
    expect(ev).toMatchObject({ event: 'step.ended', data: { state: 'failed' } });
    await s.moveRun(run.id, { from: 'running', to: 'failed', reason: 'sandbox', actor: 'service' });
  });

  it('M1 (v0.3 fix round): a lost step is charged to its last heartbeat, never the downtime, and at most capMs', async () => {
    const { item, run } = await runningRun();
    const step = await s.startStep({
      runId: run.id,
      workItemId: item.id,
      kind: 'build',
      mcpTokenHash: null,
      actor: 'service',
    });
    // Started ten hours ago, last seen three minutes after it started: then the service died.
    await withAdmin(db.url, (c) =>
      c.query(
        `UPDATE run_steps SET started_at = now() - interval '10 hours',
           seen_at = now() - interval '10 hours' + interval '3 minutes' WHERE id = $1`,
        [step.id],
      ),
    );
    expect((await s.getStep(step.id))?.seenAt).toBeInstanceOf(Date);
    await s.failOrphanStep(step.id, 'service');
    const after = await s.getRun(run.id);
    expect(after?.wallMs).toBeGreaterThanOrEqual(180_000);
    expect(after?.wallMs).toBeLessThan(181_000);

    // Capped: seen for two minutes, at most one minute left.
    const second = await s.startStep({
      runId: run.id,
      workItemId: item.id,
      kind: 'build',
      mcpTokenHash: null,
      actor: 'service',
    });
    await withAdmin(db.url, (c) =>
      c.query(`UPDATE run_steps SET started_at = now() - interval '2 minutes', seen_at = now() WHERE id = $1`, [
        second.id,
      ]),
    );
    await s.failOrphanStep(second.id, 'service', 60_000);
    expect((await s.getRun(run.id))?.wallMs).toBe((after?.wallMs ?? 0) + 60_000);
    await expect(s.failOrphanStep(second.id, 'service', -1)).rejects.toThrow();
    // A heartbeat on an ended step changes nothing.
    await s.touchStep(second.id);
    expect((await s.getStep(second.id))?.state).toBe('failed');
    await s.moveRun(run.id, { from: 'running', to: 'failed', reason: 'sandbox', actor: 'service' });
  });

  it('m6: finishStep adds wall time and turns to the run in the same transaction', async () => {
    const { item, run } = await runningRun();
    const end = {
      state: 'ok',
      exitCode: 0,
      timedOut: false,
      turns: 4,
      reportedCostUsd: null,
      permissionDenials: 0,
      errorCode: null,
      wallMs: 2500,
    } as const;
    const step = await s.startStep({
      runId: run.id,
      workItemId: item.id,
      kind: 'build',
      mcpTokenHash: null,
      actor: 'service',
    });
    await s.finishStep(step.id, end, 'service');
    expect(await s.getRun(run.id)).toMatchObject({ wallMs: 2500, turns: 4 });
    // A refused end (step not running) adds nothing.
    await expect(s.finishStep(step.id, end, 'service')).rejects.toMatchObject({ code: 'state' });
    expect(await s.getRun(run.id)).toMatchObject({ wallMs: 2500, turns: 4 });
    await s.moveRun(run.id, { from: 'running', to: 'failed', reason: 'sandbox', actor: 'service' });
  });

  it('m6: restart recovery adds the interrupted step’s wall time to its run', async () => {
    const { item, run } = await runningRun();
    const step = await s.startStep({
      runId: run.id,
      workItemId: item.id,
      kind: 'build',
      mcpTokenHash: null,
      actor: 'service',
    });
    await withAdmin(db.url, (c) =>
      c.query(`UPDATE run_steps SET started_at = now() - interval '2 minutes' WHERE id = $1`, [step.id]),
    );
    await s.touchStep(step.id);
    await s.failInterrupted('service');
    const after = await s.getRun(run.id);
    expect(after).toMatchObject({ state: 'failed', reason: 'interrupted' });
    expect(after?.wallMs).toBeGreaterThanOrEqual(120_000);
  });

  it('m8: releaseClaims frees this worker’s claims on queued runs only', async () => {
    const mine = await queuedRun(s);
    const now = new Date();
    let claimed = await s.claimNextRun({ workerId: 'w-restart', now, leaseMs: 5 * 60_000 });
    while (claimed && claimed.id !== mine.run.id) {
      await s.moveRun(claimed.id, { from: 'queued', to: 'cancelled', reason: 'killed', actor: 'service' });
      claimed = await s.claimNextRun({ workerId: 'w-restart', now, leaseMs: 5 * 60_000 });
    }
    expect(claimed?.id).toBe(mine.run.id);
    expect(await s.claimNextRun({ workerId: 'w-other', now, leaseMs: 60_000 })).toBeNull();
    expect(await s.releaseClaims('w-other')).toBe(0);
    expect(await s.releaseClaims('w-restart')).toBe(1);
    expect((await s.claimNextRun({ workerId: 'w-restart', now, leaseMs: 60_000 }))?.id).toBe(mine.run.id);
    await expect(s.releaseClaims('bad id!')).rejects.toMatchObject({ code: 'worker-id' });
    await s.moveRun(mine.run.id, { from: 'queued', to: 'cancelled', reason: 'killed', actor: 'service' });
  });

  it('m1: lockRun holds the run row until the transaction ends, so a kill waits for it', async () => {
    const { run } = await runningRun();
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => {
      release = r;
    });
    let locked: () => void = () => {};
    const isLocked = new Promise<void>((r) => {
      locked = r;
    });
    const holder = s.tx(async (q) => {
      expect((await q.lockRun(run.id))?.state).toBe('running');
      locked();
      await gate;
      await q.moveRun(run.id, { from: 'running', to: 'failed', reason: 'checks', actor: 'service' });
    });
    await isLocked;
    let killDone = false;
    const kill = s
      .moveRun(run.id, { from: 'running', to: 'cancelled', reason: 'killed', actor: 'service' })
      .catch((e: unknown) => e)
      .finally(() => {
        killDone = true;
      });
    await new Promise((r) => setTimeout(r, 200));
    expect(killDone).toBe(false);
    release();
    await holder;
    expect(await kill).toBeInstanceOf(StoreConflictError);
    expect((await s.getRun(run.id))?.state).toBe('failed');
    expect(await s.lockRun('not-a-uuid')).toBeNull();
  });
});

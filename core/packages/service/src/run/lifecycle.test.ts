// Regression tests for the lifecycle review (core/.build/review/lifecycle.md, probes P1–P6):
// a pause or `kill --all` during the start checks stops the build (M1); a stale model refuses
// only its own run (M2); `maxOpenPRs` is per app and counts its live runs only (M3, as V1 Q1 changed it);
// recovery survives a VM that does not answer (M4); a failed step end does not wedge the queue
// (M5); and no publish after a kill (m1), own claims released at start (m8).
import { START_REFUSED_HOLD_MS } from '@asf/api';
import type { PgStore } from '@asf/store';
import { afterEach, describe, expect, it } from 'vitest';
import { PackRefused } from '../context.js';
import { refusalsOf } from './refusals.js';
import { DAY, hasDatabase, makeWorld, queuedRun, type World } from './testing/env.js';

let w: World | undefined;
afterEach(async () => {
  await w?.close();
  w = undefined;
});

/** The lane's `maxOpenPRs`, with a second app `other-app` on the same repo. */
function laneOf(world: World, maxOpenPRs: number): void {
  const cfg = world.applied.config as NonNullable<typeof world.applied.config>;
  world.applied.config = {
    ...cfg,
    lane: { ...cfg.lane, maxOpenPRs },
    apps: { ...cfg.apps, 'other-app': { repo: world.repo } },
    policy: { ...cfg.policy, apps: { ...cfg.policy.apps, 'other-app': { triggers: ['request'] } } },
  };
}

async function toOtherApp(world: World, q: { item: { id: string }; run: { id: string } }): Promise<void> {
  await world.db.admin("UPDATE work_items SET app = 'other-app' WHERE id = $1", [q.item.id]);
  await world.db.admin("UPDATE runs SET app = 'other-app' WHERE id = $1", [q.run.id]);
}

async function refusals(world: World, runId: string) {
  return (await world.store.listLog({ runId, limit: 1000 }))
    .filter((e) => e.event === 'run.start_refused')
    .map((e) => e.data);
}

describe.skipIf(!hasDatabase)('M1: pause and kill --all during the start checks (inv-16)', () => {
  it('P3: a pause while the CI check runs leaves the run queued with no step', async () => {
    w = await makeWorld('m1_pause');
    const world = w;
    const a = await queuedRun(w);
    const orig = w.gates.ciCheck.bind(w.gates);
    w.gates.ciCheck = async (app: string) => {
      await world.http.call('pause', {});
      return orig(app);
    };
    await w.run.worker.tick();
    expect((await w.store.getFactoryState()).paused).toBe(true);
    expect(await w.store.listSteps({ runId: a.run.id })).toEqual([]);
    expect(await w.store.getRun(a.run.id)).toMatchObject({ state: 'queued', claimedBy: null });
    expect(w.publisher.published).toEqual([]);

    w.gates.ciCheck = orig;
    await w.http.call('resume', {});
    await w.run.worker.tick();
    expect(await w.store.getRun(a.run.id)).toMatchObject({ state: 'waiting', waitKind: 'ci' });
  }, 60_000);

  it('P4: kill --all while the CI check runs starts no build step', async () => {
    w = await makeWorld('m1_killall');
    const world = w;
    const a = await queuedRun(w);
    const orig = w.gates.ciCheck.bind(w.gates);
    w.gates.ciCheck = async (app: string) => {
      await world.http.call('kill', { all: true });
      return orig(app);
    };
    await w.run.worker.tick();
    expect(await w.store.listSteps({ runId: a.run.id })).toEqual([]);
    expect((await w.store.getRun(a.run.id))?.state).toBe('queued');
    expect(w.publisher.published).toEqual([]);
  }, 60_000);

  it('a pause after the run turned `running`, before its step began, runs nothing', async () => {
    w = await makeWorld('m1_late_pause');
    const world = w;
    const a = await queuedRun(w);
    const slot = w.store.withSandboxSlot.bind(w.store);
    (w.store as { withSandboxSlot: typeof slot }).withSandboxSlot = async (fn, opts) => {
      await world.http.call('pause', {});
      return slot(fn, opts);
    };
    await w.run.worker.tick();
    expect(await w.store.listSteps({ runId: a.run.id })).toEqual([]);
    expect(await w.store.getRun(a.run.id)).toMatchObject({ state: 'failed', reason: 'interrupted' });
    expect(w.publisher.published).toEqual([]);
  }, 60_000);

  it('kill --all after the run turned `running`, before its step registered, cancels it', async () => {
    w = await makeWorld('m1_late_kill');
    const world = w;
    const a = await queuedRun(w);
    let answer: unknown = null;
    const runStep = w.run.steps.runStep.bind(w.run.steps);
    w.run.steps.runStep = async (i) => {
      answer = await world.http.call('kill', { all: true });
      return runStep(i);
    };
    await w.run.worker.tick();
    expect(answer).toMatchObject({ paused: true, cancelled: [{ runId: a.run.id }] });
    expect(await w.store.listSteps({ runId: a.run.id })).toEqual([]);
    expect(await w.store.getRun(a.run.id)).toMatchObject({ state: 'cancelled', reason: 'killed' });
    expect(w.publisher.published).toEqual([]);
  }, 60_000);
});

describe.skipIf(!hasDatabase)('M2: a stale model refuses only its own run', () => {
  it('P1: the run with a model ID no longer allowed fails `preflight`; the next run starts', async () => {
    w = await makeWorld('m2');
    const a = await queuedRun(w);
    const b = await queuedRun(w);
    await w.db.admin("UPDATE runs SET model_id = 'claude-model-old' WHERE id = $1", [a.run.id]);
    await w.run.worker.tick();
    expect(await w.store.getRun(a.run.id)).toMatchObject({ state: 'failed', reason: 'preflight' });
    expect(await refusals(w, a.run.id)).toEqual([{ check: 'model-not-allowed', rules: ['model-id-mismatch'] }]);
    expect(await w.store.getRun(b.run.id)).toMatchObject({ state: 'waiting', waitKind: 'ci' });
  }, 60_000);

  it('a tier removed from the ceilings fails its run and leaves the rest of the queue moving', async () => {
    w = await makeWorld('m2_tier');
    const a = await queuedRun(w);
    await w.db.admin("UPDATE runs SET model_tier = 'tier/coding-old' WHERE id = $1", [a.run.id]);
    const b = await queuedRun(w);
    await w.run.worker.tick();
    expect(await w.store.getRun(a.run.id)).toMatchObject({ state: 'failed', reason: 'preflight' });
    expect((await w.store.getRun(b.run.id))?.state).toBe('waiting');
  }, 60_000);
});

describe.skipIf(!hasDatabase)('M3: maxOpenPRs per app (inv-08)', () => {
  async function liveRun(world: World, wait: 'ci' | 'answer' | null): Promise<string> {
    const { run } = await queuedRun(world);
    await world.store.moveRun(run.id, {
      from: 'queued',
      to: 'running',
      actor: 'service',
      item: { from: 'queued', to: 'running' },
    });
    if (wait)
      await world.store.moveRun(run.id, {
        from: 'running',
        to: 'waiting',
        waitKind: wait,
        expiresAt: new Date(Date.now() + DAY),
        actor: 'service',
      });
    return run.id;
  }

  it('P2: an app at its limit keeps its own next run queued; another app’s run starts on the same round', async () => {
    w = await makeWorld('m3_apps');
    laneOf(w, 1);
    const a = await queuedRun(w);
    await w.run.worker.tick();
    expect((await w.store.getRun(a.run.id))?.state).toBe('waiting');
    const next = await queuedRun(w);
    const b = await queuedRun(w);
    await toOtherApp(w, b);
    await w.run.worker.tick();
    expect(await w.store.getRun(next.run.id)).toMatchObject({ state: 'queued', prNumber: null });
    expect(await refusals(w, next.run.id)).toEqual([{ check: 'lane-full', rules: ['lane-full'] }]);
    expect(await w.store.getRun(b.run.id)).toMatchObject({ state: 'waiting', waitKind: 'ci' });
    expect(await refusals(w, b.run.id)).toEqual([]);
  }, 60_000);

  it('a PR an ended run (or the curator) left open holds no slot, and the limit reads no forge', async () => {
    w = await makeWorld('m3_left_open');
    laneOf(w, 1);
    for (const branch of ['factory/ASF-90-old', 'factory/context-review/cur-0123456789abcdef']) {
      await w.forge.pushAs(w.repo, branch, { authorId: w.forge.appId, files: { 'x.txt': `${branch}\n` } });
      await w.forge.openOrUpdatePR(w.repo, { branch, title: 'old', body: 'old' });
    }
    const failed = await liveRun(w, null);
    await w.store.updateRun(failed, { prNumber: 1 });
    await w.store.moveRun(failed, {
      from: 'running',
      to: 'failed',
      reason: 'checks',
      actor: 'service',
      item: { from: 'running', to: 'failed' },
    });
    let reads = 0;
    w.forge.listOpenPRs = async () => {
      reads += 1;
      throw new Error('quota used up');
    };
    const a = await queuedRun(w);
    await w.run.worker.tick();
    expect(await refusals(w, a.run.id)).toEqual([]);
    expect((await w.store.getRun(a.run.id))?.state).toBe('waiting');
    expect(reads).toBe(0);
  }, 60_000);

  it('a live run counts before it has a PR; one parked on a person, and a maintenance run, do not', async () => {
    w = await makeWorld('m3_live');
    laneOf(w, 1);
    await liveRun(w, 'answer');
    const maintenance = await liveRun(w, 'ci');
    await w.db.admin("UPDATE runs SET lane = 'maintenance' WHERE id = $1", [maintenance]);
    const a = await queuedRun(w);
    await w.run.worker.tick();
    expect((await w.store.getRun(a.run.id))?.state).toBe('waiting');
    await w.db.admin('UPDATE runs SET pr_number = NULL WHERE id = $1', [a.run.id]);
    const b = await queuedRun(w);
    await w.run.worker.tick();
    expect((await w.store.getRun(b.run.id))?.state).toBe('queued');
    expect(await refusals(w, b.run.id)).toEqual([{ check: 'lane-full', rules: ['lane-full'] }]);
  }, 60_000);
});

describe.skipIf(!hasDatabase)('V1 Q1: a refused run is held before it is tried again', () => {
  const claims = async (world: World, runId: string) =>
    (await world.store.listLog({ runId, limit: 1000 })).filter((e) => e.event === 'run.claimed').length;

  it('is claimed once per 30 seconds, and a restart clears the hold', async () => {
    w = await makeWorld('hold');
    w.gates.ci = 'throw';
    const { run } = await queuedRun(w);
    for (let n = 0; n < 3; n += 1) await w.run.worker.tick();
    expect(await claims(w, run.id)).toBe(1);
    w.clock.advance(START_REFUSED_HOLD_MS - 1);
    await w.run.worker.tick();
    expect(await claims(w, run.id)).toBe(1);
    w.clock.advance(1);
    await w.run.worker.tick();
    expect(await claims(w, run.id)).toBe(2);

    w.gates.ci = { passed: true, treeSha: 'e'.repeat(40), failures: [] };
    await w.run.worker.tick();
    expect(await w.store.getRun(run.id)).toMatchObject({ state: 'queued', claimedBy: w.config.workerId });
    await w.run.module.start?.(w.ctx);
    expect(await w.store.getRun(run.id)).toMatchObject({ state: 'queued', claimedBy: null });
    await w.run.worker.tick();
    expect(await w.store.getRun(run.id)).toMatchObject({ state: 'waiting', waitKind: 'ci' });
  }, 60_000);

  it('runs refused in one round come back together, in queue order', async () => {
    w = await makeWorld('hold_order');
    w.gates.ci = 'throw';
    const a = await queuedRun(w);
    const b = await queuedRun(w);
    await w.run.worker.tick();
    const [ra, rb] = [await w.store.getRun(a.run.id), await w.store.getRun(b.run.id)];
    expect(ra?.expiresAt?.getTime()).toBe(w.clock.now().getTime() + START_REFUSED_HOLD_MS);
    expect(rb?.expiresAt).toEqual(ra?.expiresAt);
    w.gates.ci = { passed: true, treeSha: 'e'.repeat(40), failures: [] };
    w.clock.advance(START_REFUSED_HOLD_MS);
    await w.run.worker.tick();
    expect((await w.store.getRun(a.run.id))?.state).toBe('waiting');
    expect((await w.store.getRun(b.run.id))?.state).toBe('queued');
  }, 60_000);

  const LOOP_MS = 2000;
  const stateOf = async (world: World, q: { run: { id: string } }) => (await world.store.getRun(q.run.id))?.state;

  /** A queued run of class `cls`. The class is written once, at insert: the trigger is set aside here. */
  async function classed(world: World, cls: 'security' | 'background') {
    const q = await queuedRun(world);
    await world.db.admin('ALTER TABLE runs DISABLE TRIGGER USER');
    await world.db.admin('UPDATE runs SET start_class = $2 WHERE id = $1', [q.run.id, cls]);
    await world.db.admin('ALTER TABLE runs ENABLE TRIGGER USER');
    return q;
  }

  async function closeRun(world: World, q: { run: { id: string } }): Promise<void> {
    await world.store.moveRun(q.run.id, {
      from: 'waiting',
      to: 'cancelled',
      reason: 'closed',
      actor: 'service',
      item: { from: ['queued', 'running', 'in_review'], to: 'cancelled' },
    });
  }

  /** The app at its limit of 1: the run that holds the slot. */
  async function fullApp(world: World) {
    laneOf(world, 1);
    const live = await queuedRun(world);
    await world.run.worker.tick();
    expect(await stateOf(world, live)).toBe('waiting');
    return live;
  }

  async function ticks(world: World, ms: number): Promise<void> {
    for (let t = 0; t < ms; t += LOOP_MS) {
      world.clock.advance(LOOP_MS);
      await world.run.worker.tick();
    }
  }

  it.each(['ordinary', 'security'])(
    'after a refusal for every run alike, the first run (%s) starts first',
    async (cls) => {
      w = await makeWorld(`hold_all_${cls}`);
      const ordinary = await queuedRun(w);
      const second = cls === 'security' ? await classed(w, 'security') : await queuedRun(w);
      const [first, behind] = cls === 'security' ? [second, ordinary] : [ordinary, second];
      w.packSource.next = new PackRefused('hash');
      await w.run.worker.tick();
      w.packSource.next = null;
      await ticks(w, START_REFUSED_HOLD_MS - LOOP_MS);
      expect([await claims(w, first.run.id), await claims(w, behind.run.id)]).toEqual([1, 0]);
      await ticks(w, LOOP_MS);
      expect([await stateOf(w, first), await stateOf(w, behind)]).toEqual(['waiting', 'queued']);
    },
    60_000,
  );

  it('app blocks that cannot be read hold the queue; once read, the first run starts first', async () => {
    w = await makeWorld('hold_blocks');
    const first = await queuedRun(w);
    const second = await queuedRun(w);
    const appKilled = w.run.control.appKilled;
    w.run.control.appKilled = async () => {
      throw new Error('log unreadable');
    };
    await w.run.worker.tick();
    w.run.control.appKilled = appKilled;
    await ticks(w, LOOP_MS);
    expect([await claims(w, first.run.id), await claims(w, second.run.id)]).toEqual([1, 0]);
    await ticks(w, START_REFUSED_HOLD_MS - LOOP_MS);
    expect([await stateOf(w, first), await stateOf(w, second)]).toEqual(['waiting', 'queued']);
  }, 60_000);

  /** A queued run with no item, of `trigger`. The trigger is written once, at insert, as the class is. */
  async function itemlessRun(world: World, trigger: 'alert' | 'schedule'): Promise<string> {
    const made = await (world.store as PgStore).triggers.insertAlertRun({
      source: 'shop-logs',
      deliveryId: 'a-1',
      app: 'my-app',
      rule: 'login-failures',
      fields: { app: 'my-app', rule: 'login-failures', severity: 'high', count: 4, window: 300, alert_id: 'a-1' },
      caps: { perRuleHour: 2, perHour: 6, perDay: 24 },
      run: {
        app: 'my-app',
        lane: 'maintenance',
        agent: 'security:log-triage',
        route: 'anthropic-api',
        spendNote: null,
        isolationDelivered: 'vm',
        egressDelivered: 'none',
        harnessType: 'claude-code',
        harnessVersion: '2.1.3',
        modelTier: 'tier/coding-mid',
        modelId: 'claude-sonnet-4-5',
        factoryCommit: 'a'.repeat(40),
        appCommit: 'b'.repeat(40),
      },
      actor: 'service',
    });
    if (typeof made === 'string') throw new Error(made);
    if (trigger === 'schedule') {
      await world.db.admin('ALTER TABLE runs DISABLE TRIGGER USER');
      await world.db.admin("UPDATE runs SET trigger = 'schedule', start_class = 'background' WHERE id = $1", [
        made.runId,
      ]);
      await world.db.admin('ALTER TABLE runs ENABLE TRIGGER USER');
    }
    return made.runId;
  }

  it.each([
    ['alert', 'month-unknown'],
    ['alert', 'unpriced'],
    ['schedule', 'month-unknown'],
  ] as const)(
    'a run with no item (%s) the budget refuses (%s) is held, and stops no other run',
    async (trigger, reason) => {
      w = await makeWorld(`hold_${trigger}_${reason.slice(0, 5)}`);
      laneOf(w, 2);
      // Refuses the run with no item only: the others are on the seat.
      w.ctx.budget.mayStart = (f) => (f.route === 'seat' ? { ok: true } : { ok: false, reason });
      const runId = await itemlessRun(w, trigger);
      const first = await classed(w, 'background');
      await toOtherApp(w, first);
      await w.run.worker.tick();
      const expiresAt = (await w.store.getRun(runId))?.expiresAt;
      expect(expiresAt?.getTime()).toBe(w.clock.now().getTime() + START_REFUSED_HOLD_MS);
      // In the same round, and while it is held: another app's run, and one of its own app.
      expect(await stateOf(w, first)).toBe('waiting');
      const other = await classed(w, 'background');
      await toOtherApp(w, other);
      const own = await classed(w, 'background');
      await ticks(w, 2 * LOOP_MS);
      expect([await stateOf(w, other), await stateOf(w, own)]).toEqual(['waiting', 'waiting']);
      expect(await claims(w, runId)).toBe(1);
    },
    60_000,
  );

  it('the end of a lease is not a hold: a security run a failed round left claimed stops no other run', async () => {
    w = await makeWorld('hold_lease_end');
    const left = await classed(w, 'security');
    const leaseMs = 5 * 60_000;
    await w.store.claimNextRun({ workerId: w.config.workerId, now: w.clock.now(), leaseMs });
    w.clock.advance(leaseMs - START_REFUSED_HOLD_MS / 2);
    const next = await queuedRun(w);
    await w.run.worker.tick();
    expect([await stateOf(w, left), await stateOf(w, next)]).toEqual(['queued', 'waiting']);
  }, 60_000);

  it('a run that waits behind its app’s limit says so, once', async () => {
    w = await makeWorld('hold_why');
    await fullApp(w);
    await queuedRun(w);
    await w.run.worker.tick();
    const behind = await queuedRun(w);
    await ticks(w, LOOP_MS);
    const row = { check: 'lane-full', rules: ['lane-full'] };
    expect(await refusals(w, behind.run.id)).toEqual([row]);
    await ticks(w, 3 * START_REFUSED_HOLD_MS);
    expect(await claims(w, behind.run.id)).toBeGreaterThan(2);
    expect(await refusals(w, behind.run.id)).toEqual([row]);
  }, 60_000);

  it('a run that waits behind one refused for its own reason does not take that reason', async () => {
    w = await makeWorld('hold_why_own');
    w.ctx.budget.mayStart = () => ({ ok: false, reason: 'unpriced' });
    await queuedRun(w);
    await w.run.worker.tick();
    const behind = await queuedRun(w);
    await ticks(w, LOOP_MS);
    expect(await claims(w, behind.run.id)).toBe(1);
    expect(await refusals(w, behind.run.id)).toEqual([]);
  }, 60_000);

  it('a reason ends with the try that does not confirm it, and is not passed on to a later run', async () => {
    w = await makeWorld('hold_why_ended');
    const world = w;
    const why = (q: { run: { id: string } }) => refusalsOf(world.ctx).current(q.run.id, world.clock.now());
    const live = await fullApp(w);
    const first = await queuedRun(w);
    await w.run.worker.tick();
    const second = await queuedRun(w);
    await ticks(w, LOOP_MS);
    for (const q of [first, second]) expect(why(q)).toEqual({ check: 'lane-full', rules: ['lane-full'] });

    // The limit frees; now the budget has no answer, which is no refusal a person can read.
    await closeRun(w, live);
    w.ctx.budget.mayStart = () => ({ ok: false, reason: 'month-unknown' });
    await ticks(w, START_REFUSED_HOLD_MS);
    for (const q of [first, second]) expect(why(q)).toBeNull();
    const later = await queuedRun(w);
    await ticks(w, LOOP_MS);
    expect(await claims(w, later.run.id)).toBe(1);
    expect(why(later)).toBeNull();
    expect(await refusals(w, later.run.id)).toEqual([]);
  }, 60_000);

  it('a refusal for every run alike stops the queue no longer than its run is held: that run killed, the next starts', async () => {
    w = await makeWorld('hold_all_killed');
    const first = await queuedRun(w);
    const second = await queuedRun(w);
    w.packSource.next = new PackRefused('hash');
    await w.run.worker.tick();
    w.packSource.next = null;
    await w.run.control.kill(first.run.id, 'killed', 'service');
    await w.run.worker.tick();
    expect([await stateOf(w, first), await stateOf(w, second)]).toEqual(['cancelled', 'waiting']);
  }, 60_000);

  it('a newer run of the app does not take a freed slot from the held one; another app’s run starts meanwhile', async () => {
    w = await makeWorld('hold_app');
    const live = await fullApp(w);
    const older = await queuedRun(w);
    await w.run.worker.tick();
    await closeRun(w, live);
    const newer = await queuedRun(w);
    const other = await queuedRun(w);
    await toOtherApp(w, other);
    await ticks(w, LOOP_MS);
    expect([await stateOf(w, older), await stateOf(w, newer)]).toEqual(['queued', 'queued']);
    expect(await stateOf(w, other)).toBe('waiting');
    await ticks(w, START_REFUSED_HOLD_MS - LOOP_MS);
    expect([await stateOf(w, older), await stateOf(w, newer)]).toEqual(['waiting', 'queued']);
  }, 60_000);

  it('a run that waited with its app is tried at the end of the hold, also when the first is refused again', async () => {
    w = await makeWorld('hold_tried');
    // Refuses every run but one of class `background`.
    w.ctx.budget.mayStart = (f) => (f.startClass === 'background' ? { ok: true } : { ok: false, reason: 'unpriced' });
    const stuck = await queuedRun(w);
    await w.run.worker.tick();
    const behind = await classed(w, 'background');
    await ticks(w, LOOP_MS);
    expect(await stateOf(w, behind)).toBe('queued');
    await ticks(w, START_REFUSED_HOLD_MS - LOOP_MS);
    expect([await stateOf(w, stuck), await stateOf(w, behind)]).toEqual(['queued', 'waiting']);
    expect(await claims(w, stuck.run.id)).toBe(2);
  }, 60_000);

  it('a run behind more refused runs of its app than one round claims is tried on the next round', async () => {
    w = await makeWorld('hold_cut', { module: { worker: { maxClaimsPerTick: 2 } } });
    w.ctx.budget.mayStart = (f) => (f.startClass === 'background' ? { ok: true } : { ok: false, reason: 'unpriced' });
    for (let n = 0; n < 3; n += 1) await queuedRun(w);
    const behind = await classed(w, 'background');
    await ticks(w, 2 * LOOP_MS);
    expect(await stateOf(w, behind)).toBe('waiting');
  }, 60_000);

  it('inv-85: a held security run gets the freed slot before ordinary runs, older, newer or of another app', async () => {
    w = await makeWorld('hold_fast');
    const live = await fullApp(w);
    const older = await queuedRun(w);
    await w.run.worker.tick();
    await ticks(w, 10_000);
    const security = await classed(w, 'security');
    // One round past the first hold end: the security run has just been refused (again).
    await ticks(w, START_REFUSED_HOLD_MS + LOOP_MS);
    await closeRun(w, live);
    const newer = await queuedRun(w);
    const other = await queuedRun(w);
    await toOtherApp(w, other);
    const rest = [older, newer, other];
    for (let n = 0; n < 30 && (await stateOf(w, security)) === 'queued'; n += 1) {
      for (const q of rest) expect(await stateOf(w, q)).toBe('queued');
      await ticks(w, LOOP_MS);
    }
    expect(await stateOf(w, security)).toBe('waiting');
    for (const q of rest) expect(await stateOf(w, q)).toBe('queued');
  }, 60_000);

  it('inv-85: a security run that comes while a run of its app is held is checked at once, and starts first', async () => {
    w = await makeWorld('hold_fast_new');
    const live = await fullApp(w);
    const older = await queuedRun(w);
    await w.run.worker.tick();
    await ticks(w, LOOP_MS);
    await closeRun(w, live);
    const security = await classed(w, 'security');
    const other = await queuedRun(w);
    await toOtherApp(w, other);
    await ticks(w, LOOP_MS);
    expect(await stateOf(w, security)).toBe('waiting');
    for (const q of [older, other]) expect(await stateOf(w, q)).toBe('queued');
  }, 60_000);

  it('a security run refused while an ordinary run of its app is held is held itself, and the queue waits', async () => {
    w = await makeWorld('hold_fast_refused');
    const live = await fullApp(w);
    const older = await queuedRun(w);
    await w.run.worker.tick();
    const security = await classed(w, 'security');
    await ticks(w, LOOP_MS);
    expect(await refusals(w, security.run.id)).toEqual([{ check: 'lane-full', rules: ['lane-full'] }]);
    await closeRun(w, live);
    const other = await queuedRun(w);
    await toOtherApp(w, other);
    await ticks(w, START_REFUSED_HOLD_MS - LOOP_MS);
    expect(await claims(w, security.run.id)).toBe(1);
    for (const q of [older, security, other]) expect(await stateOf(w, q)).toBe('queued');
    await ticks(w, LOOP_MS);
    expect(await stateOf(w, security)).toBe('waiting');
    for (const q of [older, other]) expect(await stateOf(w, q)).toBe('queued');
  }, 60_000);

  it('a held security run and more queued runs than one round claims do not starve another app', async () => {
    w = await makeWorld('hold_fast_many', { module: { worker: { maxClaimsPerTick: 2 } } });
    await fullApp(w);
    const security = await classed(w, 'security');
    for (let n = 0; n < 3; n += 1) await queuedRun(w);
    const other = await queuedRun(w);
    await toOtherApp(w, other);
    await ticks(w, 3 * LOOP_MS);
    expect([await stateOf(w, security), await stateOf(w, other)]).toEqual(['queued', 'waiting']);
    expect(await claims(w, security.run.id)).toBe(1);
  }, 60_000);

  it('a round that fails leaves its run claimed, which holds neither its app nor the queue', async () => {
    w = await makeWorld('hold_lease');
    const broken = await classed(w, 'security');
    const next = await queuedRun(w);
    const getBrief = w.store.getBrief.bind(w.store);
    w.store.getBrief = async (id) => {
      if (id === broken.run.briefId) throw new Error('unreadable');
      return getBrief(id);
    };
    await w.run.worker.tick();
    expect(await stateOf(w, next)).toBe('queued');
    await ticks(w, LOOP_MS);
    expect([await stateOf(w, broken), await stateOf(w, next)]).toEqual(['queued', 'waiting']);
  }, 60_000);

  it('a security run of an app at its limit does not keep another app’s run from starting', async () => {
    w = await makeWorld('hold_fast_other');
    await fullApp(w);
    const security = await classed(w, 'security');
    await w.run.worker.tick();
    const other = await queuedRun(w);
    await toOtherApp(w, other);
    await ticks(w, START_REFUSED_HOLD_MS);
    expect([await stateOf(w, security), await stateOf(w, other)]).toEqual(['queued', 'waiting']);
    expect(await claims(w, security.run.id)).toBe(2);
  }, 60_000);
});

describe.skipIf(!hasDatabase)('M4 and m8: restart recovery', () => {
  it('P5: a VM that does not answer: start succeeds, own claims are released; running runs are left to the crash sweep (v0.3 §3.3)', async () => {
    w = await makeWorld('m4');
    const live = await queuedRun(w);
    await w.store.moveRun(live.run.id, {
      from: 'queued',
      to: 'running',
      actor: 'service',
      item: { from: 'queued', to: 'running' },
    });
    const claimed = await queuedRun(w);
    await w.store.claimNextRun({ workerId: w.config.workerId, now: new Date(), leaseMs: 5 * 60_000 });
    expect((await w.store.getRun(claimed.run.id))?.claimedBy).toBe(w.config.workerId);
    w.sandbox.list = async () => {
      throw new Error('vm down');
    };
    await expect(w.run.module.start?.(w.ctx)).resolves.toBeUndefined();
    // No start-up `interrupted` marking any more: `Recovery.sweep` requeues or fails it.
    expect(await w.store.getRun(live.run.id)).toMatchObject({ state: 'running', reason: null });
    expect(await w.store.getRun(claimed.run.id)).toMatchObject({ state: 'queued', claimedBy: null });
    expect(w.log.lines.map((l) => l.event)).toContain('run.recover_list_failed');
  }, 60_000);
});

describe.skipIf(!hasDatabase)('M5: a failed step end does not wedge the queue', () => {
  it('a transient finishStep failure is retried: the step ends and the run goes on', async () => {
    w = await makeWorld('m5_retry', { module: { executor: { backstopGraceMs: 3000, finishRetryMs: [5, 5] } } });
    const a = await queuedRun(w);
    const orig = w.store.finishStep;
    let failures = 1;
    (w.store as { finishStep: typeof orig }).finishStep = async (...args) => {
      if (failures-- > 0) throw new Error('connection reset');
      return orig(...args);
    };
    await w.run.worker.tick();
    expect(await w.store.getRunningStep()).toBeNull();
    expect((await w.store.listSteps({ runId: a.run.id })).map((s) => s.state)).toEqual(['ok']);
    expect(await w.store.getRun(a.run.id)).toMatchObject({ state: 'waiting', turns: 3 });
    expect(w.log.lines.map((l) => l.event)).not.toContain('run.finish_step_failed');
  }, 60_000);

  it('P6: a step end that keeps failing leaves an orphan the next tick ends; the next run starts', async () => {
    w = await makeWorld('m5_orphan', { module: { executor: { backstopGraceMs: 3000, finishRetryMs: [1, 1] } } });
    const a = await queuedRun(w);
    const orig = w.store.finishStep;
    let failures = 3;
    (w.store as { finishStep: typeof orig }).finishStep = async (...args) => {
      if (failures-- > 0) throw new Error('connection reset');
      return orig(...args);
    };
    await w.run.worker.tick();
    expect((await w.store.getRunningStep())?.runId).toBe(a.run.id);
    expect(w.log.lines.map((l) => l.event)).toContain('run.finish_step_failed');

    const b = await queuedRun(w);
    await w.run.worker.tick();
    expect(await w.store.getRunningStep()).toBeNull();
    expect(w.log.lines.filter((l) => l.level === 'error').map((l) => l.event)).toContain('run.orphan_step_failed');
    expect((await w.store.listSteps({ runId: a.run.id })).map((s) => s.state)).toEqual(['failed']);
    expect(await w.store.getRun(b.run.id)).toMatchObject({ state: 'waiting', waitKind: 'ci' });
  }, 60_000);
});

describe.skipIf(!hasDatabase)('m1: no publish after a kill', () => {
  it('a kill that lands after the build step ended pushes nothing', async () => {
    w = await makeWorld('m1_publish');
    const world = w;
    const a = await queuedRun(w);
    const orig = w.store.finishStep;
    (w.store as { finishStep: typeof orig }).finishStep = async (...args) => {
      const step = await orig(...args);
      // The owner's kill lands between the step's end and the publish.
      await world.store.moveRun(a.run.id, {
        from: 'running',
        to: 'cancelled',
        reason: 'killed',
        actor: 'service',
        item: { from: 'running', to: 'cancelled' },
      });
      return step;
    };
    await w.run.worker.tick();
    expect(w.publisher.published).toEqual([]);
    expect(await w.store.getRun(a.run.id)).toMatchObject({ state: 'cancelled', reason: 'killed' });
  }, 60_000);
});

describe.skipIf(!hasDatabase)('isolation review 5 (worker side): a kill during the publish', () => {
  it('aborts the publish and waits for it; after the kill returns nothing more is pushed or opened', async () => {
    w = await makeWorld('kill_publish');
    const world = w;
    const a = await queuedRun(w);
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => {
      release = r;
    });
    let entered: () => void = () => {};
    const inPublish = new Promise<void>((r) => {
      entered = r;
    });
    let seen: AbortSignal | undefined;
    let pushedAfterKill = false;
    let killReturned = false;
    const orig = w.publisher.publishStep.bind(w.publisher);
    w.publisher.publishStep = async (runId, stepId, worktree, extras) => {
      seen = extras?.signal;
      entered();
      await gate; // the push is "on the wire" while the kill lands
      // As the real publisher does before each outside effect.
      if (extras?.signal?.aborted) throw Object.assign(new Error('publish failed: run-ended'), { code: 'run-ended' });
      pushedAfterKill = killReturned;
      return orig(runId, stepId, worktree, extras);
    };
    const tick = w.run.worker.tick();
    await inPublish;
    expect(seen?.aborted).toBe(false);
    const kill = world.run.control.kill(a.run.id, 'killed', 'service').then(() => {
      killReturned = true;
    });
    // The kill marks the held publish at once, then waits for it to end before it cancels the run.
    await new Promise((r) => setTimeout(r, 200));
    expect(seen?.aborted).toBe(true);
    expect(killReturned).toBe(false);
    expect(await world.store.getRun(a.run.id)).toMatchObject({ state: 'running' });
    release();
    await kill;
    await tick;
    expect(pushedAfterKill).toBe(false);
    expect(world.publisher.published).toEqual([]);
    expect(await world.store.getRun(a.run.id)).toMatchObject({ state: 'cancelled', reason: 'killed', prNumber: null });
    // An aborted publish is the kill's doing, not an error, and the run is not failed over it.
    expect(world.log.lines.filter((l) => l.level === 'error').map((l) => l.event)).not.toContain('run.publish_error');
  }, 60_000);
});

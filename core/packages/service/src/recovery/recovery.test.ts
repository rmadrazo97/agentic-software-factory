// inv-23 (plan-v0.3 §3.3, §7): a crash loses no pushed work and repeats no side effect. The
// decision table, then the sweep on an in-memory store, forge and sandbox.
import { CURATOR_AGENT, MAX_ATTEMPTS, StoreConflictError } from '@asf/api';
import { describe, expect, it } from 'vitest';
import { NotWired, type ServiceContext } from '../context.js';
import { decideRequeue } from './decide.js';
import { recoveryModule } from './module.js';
import { parseCommit } from './own-commit.js';
import { createRecovery, type LiveCheck } from './sweep.js';
import { APP_REPO, SHA_A, SHA_B, sweepEnv, T0 } from './testing/memory.js';

const nothingLive: LiveCheck = () => false;
const MIN = 60_000;

describe('inv-23: the requeue decision', () => {
  // attempts so far, the stored head, the forge head now → the decision
  const table: [number, string | null, string | null, ReturnType<typeof decideRequeue>][] = [
    [0, null, null, { kind: 'requeue', fromSha: null }],
    [0, SHA_A, SHA_A, { kind: 'requeue', fromSha: SHA_A }],
    [1, SHA_A, SHA_A, { kind: 'requeue', fromSha: SHA_A }],
    [2, null, null, { kind: 'requeue', fromSha: null }],
    [2, SHA_A, SHA_A, { kind: 'requeue', fromSha: SHA_A }],
    [3, SHA_A, SHA_A, { kind: 'fail', why: 'attempts' }],
    [3, null, null, { kind: 'fail', why: 'attempts' }],
    [4, SHA_A, SHA_A, { kind: 'fail', why: 'attempts' }],
    [-1, SHA_A, SHA_A, { kind: 'fail', why: 'attempts' }],
    [0, SHA_A, SHA_B, { kind: 'fail', why: 'moved' }],
    [0, SHA_A, null, { kind: 'fail', why: 'moved' }],
    [0, null, SHA_B, { kind: 'fail', why: 'moved' }],
    [2, SHA_A, SHA_B, { kind: 'fail', why: 'moved' }],
    [3, SHA_A, SHA_B, { kind: 'fail', why: 'attempts' }],
  ];
  it.each(table)('attempts %i, stored %s, forge %s', (attempts, stored, forge, want) => {
    expect(decideRequeue({ attempts, stored, forge })).toEqual(want);
  });

  it('L1: adopts the run’s own commit on top of its head; anything else still fails closed', () => {
    expect(decideRequeue({ attempts: 0, stored: SHA_A, forge: SHA_B, ownOnTop: true })).toEqual({
      kind: 'requeue',
      fromSha: SHA_A,
      adoptSha: SHA_B,
    });
    expect(decideRequeue({ attempts: 1, stored: null, forge: SHA_B, ownOnTop: true })).toEqual({
      kind: 'requeue',
      fromSha: null,
      adoptSha: SHA_B,
    });
    expect(decideRequeue({ attempts: 0, stored: SHA_A, forge: null, ownOnTop: true })).toEqual({
      kind: 'fail',
      why: 'moved',
    });
    expect(decideRequeue({ attempts: 3, stored: SHA_A, forge: SHA_B, ownOnTop: true })).toEqual({
      kind: 'fail',
      why: 'attempts',
    });
    expect(decideRequeue({ attempts: 0, stored: SHA_A, forge: SHA_B, ownOnTop: false })).toEqual({
      kind: 'fail',
      why: 'moved',
    });
  });

  it('L1: a commit is the run’s own only with its `Run:` trailer in the last paragraph', () => {
    const raw = (trailer: string, parents: string[]) =>
      [
        `tree ${'e'.repeat(40)}`,
        ...parents.map((p) => `parent ${p}`),
        'author a <a@b> 1 +0000',
        '',
        'ASF-1: x',
        '',
        'Body.',
        '',
        'Refs: ASF-1',
        trailer,
        '',
      ].join('\n');
    expect(parseCommit(raw('Run: r1', [SHA_A]), 'r1')).toEqual({ parents: [SHA_A], namesRun: true });
    expect(parseCommit(raw('Run: r2', [SHA_A]), 'r1').namesRun).toBe(false);
    expect(parseCommit(raw('Run: r1', [SHA_A, SHA_B]), 'r1').parents).toHaveLength(2);
    const inBody = [
      `tree ${'e'.repeat(40)}`,
      `parent ${SHA_A}`,
      '',
      'ASF-1: x',
      '',
      'Run: r1',
      '',
      'Refs: ASF-1',
      '',
    ].join('\n');
    expect(parseCommit(inBody, 'r1').namesRun).toBe(false);
  });

  it('allows exactly three requeues', () => {
    expect(MAX_ATTEMPTS).toBe(3);
    const ok = [0, 1, 2, 3, 4].filter(
      (a) => decideRequeue({ attempts: a, stored: null, forge: null }).kind === 'requeue',
    );
    expect(ok).toEqual([0, 1, 2]);
  });
});

describe('inv-23: the crash sweep', () => {
  it('requeues a run whose branch is where it left it, ending the stale step killed and its sandbox', async () => {
    const env = sweepEnv();
    env.store.addRun({ id: 'r1', headSha: SHA_A, wallMs: 5 * MIN });
    // Last seen running 10 minutes after it started (its heartbeat), when the service died.
    env.store.addStep({
      id: 's1',
      runId: 'r1',
      workItemId: 'item-r1',
      startedAt: T0,
      seenAt: new Date(T0.getTime() + 10 * MIN),
    });
    env.forge.set(APP_REPO, 'factory/r1', SHA_A);
    env.sandbox.handles.push({ id: 'h1', runId: 'r1', stepId: 's1' }, { id: 'h2', runId: 'other', stepId: 'x' });

    const r = await createRecovery(env.ctx, nothingLive).sweep();

    expect(r).toEqual({ requeued: 1, failed: 0 });
    const run = env.store.runs.get('r1');
    expect(run).toMatchObject({ state: 'queued', attempts: 1 });
    expect(env.store.items.get('item-r1')?.state).toBe('queued');
    expect(env.store.requeues).toEqual([{ runId: 'r1', fromSha: SHA_A, stepCapMs: 55 * MIN }]);
    expect(env.store.steps.get('s1')?.state).toBe('killed');
    // The lost step keeps its time: 10 minutes to its last heartbeat, under its cap.
    expect(run?.wallMs).toBe(15 * MIN);
    expect(env.sandbox.destroyed).toEqual(['h1']);
  });

  it('requeues a run that pushed nothing when no branch exists', async () => {
    const env = sweepEnv();
    env.store.addRun({ id: 'r1' });
    env.store.addStep({ id: 's1', runId: 'r1', workItemId: 'item-r1' });
    expect(await createRecovery(env.ctx, nothingLive).sweep()).toEqual({ requeued: 1, failed: 0 });
    expect(env.store.requeues[0]?.fromSha).toBeNull();
  });

  it('context auto-merge: a curator run never adopts a commit on top of its recorded head (fails closed)', async () => {
    // A crash after the curator recorded its published head: a commit someone pushed on top (even
    // one naming the run) must never become that head. Other runs still look for their own commit.
    const sweepOf = async (agent: string, trigger: string) => {
      const env = sweepEnv();
      let mirrorReads = 0;
      (env.forge as unknown as { mirror: () => Promise<never> }).mirror = async () => {
        mirrorReads += 1;
        throw new Error('no mirror here');
      };
      env.store.addRun({ id: 'r1', headSha: SHA_A, agent, trigger } as never);
      env.store.addStep({ id: 's1', runId: 'r1', workItemId: 'item-r1' });
      env.forge.set(APP_REPO, 'factory/r1', SHA_B);
      const r = await createRecovery(env.ctx, nothingLive).sweep();
      return { r, mirrorReads, run: env.store.runs.get('r1') };
    };
    const curator = await sweepOf(CURATOR_AGENT, 'schedule');
    expect(curator.mirrorReads).toBe(0);
    expect(curator.r).toEqual({ requeued: 0, failed: 1 });
    expect(curator.run?.headSha).toBe(SHA_A);
    const other = await sweepOf('core:implementer', 'request');
    expect(other.mirrorReads).toBe(1);
  });

  it('requeues a run whose crash came between steps (no running step)', async () => {
    const env = sweepEnv();
    env.store.addRun({ id: 'r1', headSha: SHA_A });
    env.store.addStep({ id: 's1', runId: 'r1', workItemId: 'item-r1', state: 'ok' });
    env.forge.set(APP_REPO, 'factory/r1', SHA_A);
    expect(await createRecovery(env.ctx, nothingLive).sweep()).toEqual({ requeued: 1, failed: 0 });
    expect(env.store.ended).toEqual([]);
  });

  it('caps the lost step at its own limit', async () => {
    const env = sweepEnv();
    env.now.at = new Date(T0.getTime() + 10 * 60 * MIN);
    env.store.addRun({ id: 'r1', wallMs: 20 * MIN });
    // Seen running for 50 minutes: more than the 40 left of the run's limit.
    env.store.addStep({
      id: 's1',
      runId: 'r1',
      workItemId: 'item-r1',
      startedAt: T0,
      seenAt: new Date(T0.getTime() + 50 * MIN),
    });
    await createRecovery(env.ctx, nothingLive).sweep();
    expect(env.store.ended[0]?.end.wallMs).toBe(40 * MIN);
    expect(env.store.runs.get('r1')?.wallMs).toBe(60 * MIN);
  });

  it('M1: charges a lost step up to its last heartbeat, never the downtime after the crash', async () => {
    const env = sweepEnv();
    env.now.at = new Date(T0.getTime() + 10 * 60 * MIN); // the service was down ten hours
    env.store.addRun({ id: 'r1', wallMs: 5 * MIN });
    env.store.addStep({
      id: 's1',
      runId: 'r1',
      workItemId: 'item-r1',
      startedAt: T0,
      seenAt: new Date(T0.getTime() + 3 * MIN),
    });
    expect(await createRecovery(env.ctx, nothingLive).sweep()).toEqual({ requeued: 1, failed: 0 });
    expect(env.store.runs.get('r1')).toMatchObject({ state: 'queued', wallMs: 8 * MIN });
    // No heartbeat at all (lost in its first minute): nothing is charged.
    const env2 = sweepEnv();
    env2.now.at = env.now.at;
    env2.store.addRun({ id: 'r2', wallMs: 5 * MIN });
    env2.store.addStep({ id: 's2', runId: 'r2', workItemId: 'item-r2', startedAt: T0 });
    await createRecovery(env2.ctx, nothingLive).sweep();
    expect(env2.store.runs.get('r2')?.wallMs).toBe(5 * MIN);
  });

  it('three crashes requeue, the fourth fails interrupted without reading the forge', async () => {
    const env = sweepEnv();
    const recovery = createRecovery(env.ctx, nothingLive);
    env.store.addRun({ id: 'r1', headSha: SHA_A });
    env.forge.set(APP_REPO, 'factory/r1', SHA_A);
    for (let crash = 1; crash <= 3; crash += 1) {
      env.store.addStep({ id: `s${crash}`, runId: 'r1', workItemId: 'item-r1' });
      expect(await recovery.sweep()).toEqual({ requeued: 1, failed: 0 });
      expect(env.store.runs.get('r1')?.attempts).toBe(crash);
      // The worker claims it again and the crash repeats.
      const run = env.store.runs.get('r1');
      if (run) env.store.runs.set('r1', { ...run, state: 'running' });
      const item = env.store.items.get('item-r1');
      if (item) env.store.items.set('item-r1', { ...item, state: 'running' });
    }
    const reads = env.forge.reads;
    env.store.addStep({ id: 's4', runId: 'r1', workItemId: 'item-r1' });
    expect(await recovery.sweep()).toEqual({ requeued: 0, failed: 1 });
    expect(env.store.runs.get('r1')).toMatchObject({ state: 'failed', reason: 'interrupted', attempts: 3 });
    expect(env.store.items.get('item-r1')?.state).toBe('failed');
    expect(env.store.steps.get('s4')?.state).toBe('killed');
    expect(env.forge.reads).toBe(reads);
  });

  // A branch moved by hand fails at once, whatever attempts are left.
  const moved: [string, string | null, string | null][] = [
    ['another commit on the branch', SHA_A, SHA_B],
    ['the branch deleted', SHA_A, null],
    ['a branch the run never pushed', null, SHA_B],
  ];
  it.each(moved)('fails closed on %s', async (_name, stored, forge) => {
    const env = sweepEnv();
    env.store.addRun({ id: 'r1', headSha: stored });
    env.store.addStep({ id: 's1', runId: 'r1', workItemId: 'item-r1' });
    if (forge) env.forge.set(APP_REPO, 'factory/r1', forge);
    expect(await createRecovery(env.ctx, nothingLive).sweep()).toEqual({ requeued: 0, failed: 1 });
    expect(env.store.runs.get('r1')).toMatchObject({ state: 'failed', reason: 'interrupted', attempts: 0 });
    expect(env.store.steps.get('s1')?.state).toBe('killed');
    expect(env.store.requeues).toEqual([]);
  });

  it('never touches a run or step live in this process', async () => {
    const env = sweepEnv();
    env.store.addRun({ id: 'r1' });
    env.store.addStep({ id: 's1', runId: 'r1', workItemId: 'item-r1' });
    env.store.addRun({ id: 'r2' });
    env.store.addStep({ id: 's2', runId: 'r2', workItemId: 'item-r2' });
    env.sandbox.handles.push({ id: 'h1', runId: 'r1', stepId: 's1' }, { id: 'h2', runId: 'r2', stepId: 's2' });
    const live: LiveCheck = (i) => i.runId === 'r1' || i.stepId === 's2';
    expect(await createRecovery(env.ctx, live).sweep()).toEqual({ requeued: 0, failed: 0 });
    expect(env.store.runs.get('r1')?.state).toBe('running');
    expect(env.store.runs.get('r2')?.state).toBe('running');
    expect(env.store.ended).toEqual([]);
    expect(env.sandbox.destroyed).toEqual([]);
  });

  it('leaves waiting, queued and ended runs alone', async () => {
    const env = sweepEnv();
    env.store.addRun({ id: 'w', state: 'waiting', waitKind: 'answer' });
    env.store.addRun({ id: 'q', state: 'queued' });
    env.store.addRun({ id: 'f', state: 'failed', reason: 'harness' });
    expect(await createRecovery(env.ctx, nothingLive).sweep()).toEqual({ requeued: 0, failed: 0 });
    expect([...env.store.runs.values()].map((r) => r.state)).toEqual(['waiting', 'queued', 'failed']);
  });

  describe('missing data: no requeue (invariant 16)', () => {
    it('a sandbox that does not answer leaves the run and its step as they are', async () => {
      const env = sweepEnv();
      env.store.addRun({ id: 'r1' });
      env.store.addStep({ id: 's1', runId: 'r1', workItemId: 'item-r1' });
      env.sandbox.down = true;
      expect(await createRecovery(env.ctx, nothingLive).sweep()).toEqual({ requeued: 0, failed: 0 });
      expect(env.store.runs.get('r1')?.state).toBe('running');
      expect(env.store.steps.get('s1')?.state).toBe('running');
      expect(env.forge.reads).toBe(0);
    });

    it('an unreadable forge ends the step (capped) and requeues on a later sweep', async () => {
      const env = sweepEnv();
      const recovery = createRecovery(env.ctx, nothingLive);
      env.store.addRun({ id: 'r1', headSha: SHA_A });
      env.store.addStep({ id: 's1', runId: 'r1', workItemId: 'item-r1', seenAt: new Date(T0.getTime() + 10 * MIN) });
      env.forge.set(APP_REPO, 'factory/r1', SHA_A);
      env.forge.down = true;
      expect(await recovery.sweep()).toEqual({ requeued: 0, failed: 0 });
      expect(env.store.runs.get('r1')?.state).toBe('running');
      expect(env.store.steps.get('s1')?.state).toBe('killed');
      await recovery.sweep();
      expect(env.logs.filter((l) => l.event === 'recovery.waiting')).toHaveLength(1);

      env.forge.down = false;
      expect(await recovery.sweep()).toEqual({ requeued: 1, failed: 0 });
      expect(env.store.runs.get('r1')?.state).toBe('queued');
      expect(env.store.runs.get('r1')?.wallMs).toBe(10 * MIN);
    });

    it('no applied configuration leaves the run running, unread', async () => {
      const env = sweepEnv();
      env.config.current = null;
      env.store.addRun({ id: 'r1' });
      env.store.addStep({ id: 's1', runId: 'r1', workItemId: 'item-r1' });
      expect(await createRecovery(env.ctx, nothingLive).sweep()).toEqual({ requeued: 0, failed: 0 });
      expect(env.store.runs.get('r1')?.state).toBe('running');
      expect(env.store.steps.get('s1')?.state).toBe('running');
      expect(env.forge.reads).toBe(0);
    });

    it('an app gone from the configuration fails closed', async () => {
      const env = sweepEnv();
      env.store.addRun({ id: 'r1', app: 'gone' });
      env.store.addStep({ id: 's1', runId: 'r1', workItemId: 'item-r1' });
      expect(await createRecovery(env.ctx, nothingLive).sweep()).toEqual({ requeued: 0, failed: 1 });
      expect(env.store.runs.get('r1')).toMatchObject({ state: 'failed', reason: 'interrupted' });
    });
  });

  it('reads an onboarding run’s repo from its item, not the configuration', async () => {
    const env = sweepEnv();
    env.store.addRun(
      { id: 'r1', app: 'shop', headSha: SHA_A },
      { route: 'onboard', onboardRepo: { owner: 'owner', name: 'shop' } },
    );
    env.forge.set({ owner: 'owner', name: 'shop' }, 'factory/r1', SHA_A);
    expect(await createRecovery(env.ctx, nothingLive).sweep()).toEqual({ requeued: 1, failed: 0 });

    const gone = sweepEnv();
    gone.store.addRun({ id: 'r2', app: 'shop' }, { route: 'onboard', onboardRepo: null });
    expect(await createRecovery(gone.ctx, nothingLive).sweep()).toEqual({ requeued: 0, failed: 1 });
  });

  describe('the store has the last word', () => {
    const cases: [string, StoreConflictError, string][] = [
      ['attempts used up meanwhile', new StoreConflictError('attempts', 'x'), 'failed'],
      ['the stored head changed meanwhile', new StoreConflictError('sha', 'x'), 'failed'],
      ['a kill got there first', new StoreConflictError('state', 'x'), 'running'],
    ];
    it.each(cases)('%s', async (_name, err, state) => {
      const env = sweepEnv();
      env.store.addRun({ id: 'r1' });
      env.store.requeueError = err;
      const r = await createRecovery(env.ctx, nothingLive).sweep();
      expect(r.requeued).toBe(0);
      expect(env.store.runs.get('r1')?.state).toBe(state);
    });

    it('any other store error stops the sweep', async () => {
      const env = sweepEnv();
      env.store.addRun({ id: 'r1' });
      env.store.requeueError = new Error('connection lost');
      await expect(createRecovery(env.ctx, nothingLive).sweep()).rejects.toThrow('connection lost');
    });
  });

  describe('run-less steps (as v0.2)', () => {
    it('fails a stale session-review verify step and a stale triage step, after their sandboxes', async () => {
      const env = sweepEnv();
      const recovery = createRecovery(env.ctx, nothingLive);
      env.store.addStep({ id: 'v1', kind: 'verify', runId: null, commitSha: SHA_A });
      env.sandbox.handles.push({ id: 'hv', runId: 'session-item', stepId: 'v1' });
      await recovery.sweep();
      expect(env.store.orphansFailed).toEqual(['v1']);
      expect(env.sandbox.destroyed).toEqual(['hv']);

      env.store.addStep({ id: 't1', kind: 'triage', runId: null });
      await recovery.sweep();
      expect(env.store.orphansFailed).toEqual(['v1', 't1']);
    });

    it('leaves a live run-less step and one whose sandbox will not go', async () => {
      const env = sweepEnv();
      env.store.addStep({ id: 'v1', kind: 'verify', runId: null });
      await createRecovery(env.ctx, (i) => i.stepId === 'v1').sweep();
      expect(env.store.orphansFailed).toEqual([]);
      env.sandbox.down = true;
      await createRecovery(env.ctx, nothingLive).sweep();
      expect(env.store.orphansFailed).toEqual([]);
    });

    it('M1: a run step lost while its run waits on CI (verify) is charged to its heartbeat, capped at what is left', async () => {
      const env = sweepEnv(); // limit 60 minutes
      env.now.at = new Date(T0.getTime() + 10 * 60 * MIN);
      env.store.addRun({ id: 'r1', state: 'waiting', waitKind: 'ci', wallMs: 25 * MIN });
      env.store.addStep({ id: 'v1', kind: 'verify', runId: 'r1', workItemId: 'item-r1', startedAt: T0 });
      await createRecovery(env.ctx, nothingLive).sweep();
      expect(env.store.orphansFailed).toEqual(['v1']);
      expect(env.store.orphanCaps).toEqual([35 * MIN]);
    });

    it('fails a running step whose run has ended', async () => {
      const env = sweepEnv();
      env.store.addRun({ id: 'r1', state: 'cancelled', reason: 'killed' });
      env.store.addStep({ id: 's1', runId: 'r1', workItemId: 'item-r1' });
      await createRecovery(env.ctx, nothingLive).sweep();
      expect(env.store.orphansFailed).toEqual(['s1']);
    });
  });
});

describe('the recovery module', () => {
  function ctxWith(sweep: () => Promise<{ requeued: number; failed: number }>) {
    const logs: string[] = [];
    const c = {
      recovery: { sweep },
      log: { info: () => undefined, warn: (e: string) => logs.push(e), error: () => undefined },
    } as unknown as ServiceContext;
    return { c, logs };
  }

  it('sweeps at start-up and on each tick, and holds no action', async () => {
    let calls = 0;
    const { c, logs } = ctxWith(async () => {
      calls += 1;
      return { requeued: 1, failed: 0 };
    });
    expect(recoveryModule.name).toBe('recovery');
    await recoveryModule.start?.(c);
    await recoveryModule.tick?.(c);
    expect(calls).toBe(2);
    expect(logs).toEqual(['recovery.swept', 'recovery.swept']);
  });

  it('refuses the start when the sweep cannot run', async () => {
    const { c } = ctxWith(() => Promise.reject(new NotWired('recovery')));
    await expect(recoveryModule.start?.(c)).rejects.toThrow(NotWired);
  });
});

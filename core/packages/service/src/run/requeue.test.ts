// Fix round (core/.build/review/v0.3-lifecycle.md): the review's probes as regression tests, on
// the seams fakes and the real store (dev-pg). A run queued again after a crash picks up where
// it was (H1), is charged no downtime (M1), keeps its answered questions (M2), finishes an
// onboarding it had started (M3, L4), and records the pack each step ran with (V3-15).
import {
  briefSha256,
  type DraftBrief,
  generateRunToken,
  hashRunToken,
  type OnboardReport,
  type RunLogEntry,
  type Store,
} from '@asf/api';
import { FAKE_CLAUDE_AGENTS_MD, FAKE_CLAUDE_CRITERION, onboardBehaviour, writeSpecBehaviour } from '@asf/seams/fakes';
import { afterEach, describe, expect, it } from 'vitest';
import type { RunStepRequest } from '../context.js';
import { createRecovery } from '../recovery/sweep.js';
import { DAY, hasDatabase, LOCK, makeWorld, OWNER, OWNER_ACTOR, queuedRun, type World } from './testing/env.js';

let w: World | undefined;
afterEach(async () => {
  await w?.close();
  w = undefined;
});

const SPEC_BRIEF: DraftBrief = {
  route: 'spec',
  title: 'Design the export format',
  intent: 'Settle the export format first.',
  acceptance: [FAKE_CLAUDE_CRITERION],
  questions: [],
};
const PROGRAM_BRIEF: DraftBrief = { ...SPEC_BRIEF, route: 'program', title: 'Split the export work' };

function recordSteps(world: World): RunStepRequest[] {
  const seen: RunStepRequest[] = [];
  const real = world.run.steps.runStep.bind(world.run.steps);
  world.run.steps.runStep = (i) => {
    if (i.workItemId !== null) seen.push(i);
    return real(i);
  };
  return seen;
}

async function events(store: Store, runId: string, event: string): Promise<RunLogEntry[]> {
  return (await store.listLog({ runId, limit: 1000 })).filter((e) => e.event === event);
}

async function storedReports(world: World, runId: string) {
  return (await world.store.listStepReports(runId)).map((r) => ({ kind: r.kind, ...JSON.parse(r.body) }));
}

/** The sweep's requeue (its forge-side head check is the sweep's own test). */
async function requeue(world: World, runId: string): Promise<void> {
  const cur = await world.store.getRun(runId);
  await world.store.requeueRun({
    runId,
    fromSha: cur?.headSha ?? null,
    stepCapMs: 60_000,
    now: new Date(),
    actor: 'service',
  });
}

/** The review module's fix start (`startFix`), then a crash: the run `running`, its fix step lost. */
async function crashMidFix(world: World, runId: string, workItemId: string, reviewId?: number): Promise<void> {
  await world.store.tx(async (q) => {
    await q.moveRun(runId, { from: 'waiting', to: 'running', actor: 'service' });
    await q.updateRun(runId, { fixSteps: 1, tier: null });
    await q.appendLog({
      event: 'fix.started',
      data: { cause: reviewId === undefined ? 'checks' : 'review', fixSteps: 1, ...(reviewId ? { reviewId } : {}) },
      workItemId,
      runId,
      stepId: null,
      decision: 'ok',
      reason: null,
      actor: 'service',
    });
  });
  await world.store.startStep({
    runId,
    workItemId,
    kind: 'fix',
    mcpTokenHash: hashRunToken(generateRunToken()),
    actor: 'service',
  });
}

describe.skipIf(!hasDatabase)('H1: a requeued run picks up at the step it lost', () => {
  it('a fix lost to a crash is not redone as a build: back to CI, the fix uncounted, its review reopened', async () => {
    w = await makeWorld('rq_fix');
    const { item, run } = await queuedRun(w, { ...SPEC_BRIEF, route: 'brief' });
    await w.run.worker.tick();
    const waiting = await w.store.getRun(run.id);
    expect(waiting).toMatchObject({ state: 'waiting', waitKind: 'ci', prNumber: 1 });
    await crashMidFix(w, run.id, item.id, 41);
    await requeue(w, run.id);
    const steps = recordSteps(w);
    await w.run.worker.tick();

    expect(steps).toEqual([]);
    expect(await w.store.getRun(run.id)).toMatchObject({
      state: 'waiting',
      waitKind: 'ci',
      fixSteps: 0,
      attempts: 1,
      headSha: waiting?.headSha,
    });
    expect((await events(w.store, run.id, 'fix.lost')).map((e) => e.data)).toEqual([{ fixSteps: 0, reviewId: 41 }]);
    expect((await w.store.listSteps({ runId: run.id })).map((s) => `${s.kind}:${s.state}`)).toEqual([
      'build:ok',
      'fix:killed',
    ]);
    // The build left its report for the next fix; the lost fix left none.
    expect(await storedReports(w, run.id)).toEqual([
      { kind: 'build', outcome: 'published', summary: expect.any(String), testsRun: expect.any(Array) },
    ]);
  });

  it('a Program run’s lost fix does not run its spec step again', async () => {
    w = await makeWorld('rq_pfix');
    const { item, run } = await queuedRun(w, PROGRAM_BRIEF);
    w.harness.setScript({ behaviour: writeSpecBehaviour(2), key: item.key });
    await w.run.worker.tick();
    expect(await w.store.getRun(run.id)).toMatchObject({ state: 'waiting', waitKind: 'ci' });
    await crashMidFix(w, run.id, item.id);
    await requeue(w, run.id);
    const steps = recordSteps(w);
    await w.run.worker.tick();
    expect(steps).toEqual([]);
    expect(await w.store.getRun(run.id)).toMatchObject({ state: 'waiting', waitKind: 'ci', fixSteps: 0 });
    expect((await events(w.store, run.id, 'fix.lost')).map((e) => e.data)).toEqual([{ fixSteps: 0 }]);
  });

  it('a fix that published before the crash goes straight to CI, counted', async () => {
    w = await makeWorld('rq_fixpub');
    const { item, run } = await queuedRun(w);
    await w.run.worker.tick();
    await crashMidFix(w, run.id, item.id);
    const fix = (await w.store.listSteps({ runId: run.id })).at(-1);
    const pushed = 'e'.repeat(40);
    await w.store.updateRun(run.id, { headSha: pushed });
    await w.store.setStepCommit(fix?.id as string, pushed);
    await requeue(w, run.id);
    const steps = recordSteps(w);
    await w.run.worker.tick();
    expect(steps).toEqual([]);
    expect(await w.store.getRun(run.id)).toMatchObject({
      state: 'waiting',
      waitKind: 'ci',
      fixSteps: 1,
      headSha: pushed,
    });
    expect(await events(w.store, run.id, 'fix.lost')).toEqual([]);
  });

  it('a build published just before the crash goes straight to CI (no redo, no `harness` failure)', async () => {
    w = await makeWorld('rq_build');
    const { run } = await queuedRun(w);
    const real = w.publisher.publishStep.bind(w.publisher);
    w.publisher.publishStep = async (...a) => {
      const r = await real(...a);
      await requeue(w as World, run.id); // the crash, between the publish and `toCi`
      return r;
    };
    await w.run.worker.tick();
    expect(await w.store.getRun(run.id)).toMatchObject({ state: 'queued', attempts: 1 });
    w.publisher.publishStep = real;
    w.publisher.next = 'unchanged';
    const steps = recordSteps(w);
    await w.run.worker.tick();
    expect(steps).toEqual([]);
    expect(await w.store.getRun(run.id)).toMatchObject({ state: 'waiting', waitKind: 'ci', attempts: 1 });
  });

  it('a build lost mid-step is redone, and a redo that adds nothing to the open pull request is fine', async () => {
    w = await makeWorld('rq_buildredo');
    const { item, run } = await queuedRun(w, SPEC_BRIEF);
    // The spec step writes `specs/<key>/` (v0.8: a tracker key, not the fake's default `ASF-1`).
    w.harness.setScript({ behaviour: 'edit', key: item.key });
    // The spec is published; the build step is lost to a crash.
    const real = w.run.steps.runStep.bind(w.run.steps);
    w.run.steps.runStep = async (i) => {
      if (i.kind !== 'build') return real(i);
      await w?.store.startStep({
        runId: run.id,
        workItemId: item.id,
        kind: 'build',
        mcpTokenHash: null,
        actor: 'service',
      });
      await requeue(w as World, run.id);
      return {
        stepId: 'gone',
        result: { ok: false, turns: 0, permissionDenials: 0 },
        timedOut: false,
        killed: true,
        wallMs: 0,
      };
    };
    await w.run.worker.tick();
    expect(await w.store.getRun(run.id)).toMatchObject({ state: 'queued', attempts: 1 });
    w.run.steps.runStep = real;
    w.publisher.next = 'unchanged';
    await w.run.worker.tick();
    expect(await w.store.getRun(run.id)).toMatchObject({ state: 'waiting', waitKind: 'ci' });
    expect((await w.store.listSteps({ runId: run.id })).map((s) => `${s.kind}:${s.state}`)).toEqual([
      'spec:ok',
      'build:killed',
      'build:ok',
    ]);
    // The lost try left no report, so the redo's is the one a fix is told of.
    expect(await storedReports(w, run.id)).toMatchObject([{ kind: 'build', outcome: 'unchanged' }]);
  });

  it('a build leaves its own report, masked; one whose work was refused leaves none', async () => {
    w = await makeWorld('rq_report');
    const token = `ghp_${'c'.repeat(36)}`;
    const real = w.run.steps.runStep.bind(w.run.steps);
    w.run.steps.runStep = async (i) => {
      const r = await real(i);
      const structured = { summary: `Used ${token}.`, testsRun: [{ command: `T=1 cli ${token}`, passed: false }] };
      return { ...r, result: { ...r.result, structured } };
    };
    const kept = await queuedRun(w);
    await w.run.worker.tick();
    expect(await storedReports(w, kept.run.id)).toEqual([
      {
        kind: 'build',
        outcome: 'published',
        summary: 'Used [github-token].',
        testsRun: [{ command: 'T=1 cli [github-token]', passed: false }],
      },
    ]);

    w.publisher.next = { refused: 'forbidden-path' };
    const refused = await queuedRun(w);
    await w.run.worker.tick();
    expect(await w.store.getRun(refused.run.id)).toMatchObject({ state: 'failed', reason: 'forbidden-path' });
    expect(await storedReports(w, refused.run.id)).toEqual([]);
  });
});

describe.skipIf(!hasDatabase)('M1: no downtime is charged to the run limit', () => {
  it('the worker leaves the sweep’s stale step alone while the sandbox is down; the requeue charges to the last heartbeat', async () => {
    w = await makeWorld('rq_reap');
    const { item, run } = await queuedRun(w);
    await w.store.moveRun(run.id, {
      from: 'queued',
      to: 'running',
      actor: 'service',
      item: { from: 'queued', to: 'running' },
    });
    const step = await w.store.startStep({
      runId: run.id,
      workItemId: item.id,
      kind: 'build',
      mcpTokenHash: hashRunToken(generateRunToken()),
      actor: 'service',
    });
    // Started ten hours ago, seen running for its first two minutes: then the service died.
    await w.db.admin(
      `UPDATE run_steps SET started_at = now() - interval '10 hours',
         seen_at = now() - interval '10 hours' + interval '2 minutes' WHERE id = $1`,
      [step.id],
    );
    const realList = w.sandbox.list.bind(w.sandbox);
    w.sandbox.list = async () => {
      throw new Error('vm down');
    };
    const world = w;
    const rec = createRecovery(() => world.ctx, world.run.isLive);
    expect(await rec.sweep()).toEqual({ requeued: 0, failed: 0 });
    await w.run.worker.tick(); // the run module's tick, same loop iteration
    expect((await w.store.getStep(step.id))?.state).toBe('running');
    expect((await w.store.getRun(run.id))?.wallMs).toBe(0);

    w.sandbox.list = realList;
    expect(await rec.sweep()).toEqual({ requeued: 1, failed: 0 });
    const queued = await w.store.getRun(run.id);
    expect(queued?.wallMs).toBeGreaterThanOrEqual(120_000);
    expect(queued?.wallMs).toBeLessThan(121_000);
    await w.run.worker.tick();
    expect(await w.store.getRun(run.id)).toMatchObject({ state: 'waiting', waitKind: 'ci', attempts: 1 });
  });

  it('a verify step lost while the run waits on CI is charged to its heartbeat, and the run goes on', async () => {
    w = await makeWorld('rq_verify');
    const { item, run } = await queuedRun(w);
    await w.run.worker.tick();
    const before = await w.store.getRun(run.id);
    expect(before).toMatchObject({ state: 'waiting', waitKind: 'ci' });
    const step = await w.store.startStep({
      runId: run.id,
      workItemId: item.id,
      kind: 'verify',
      mcpTokenHash: hashRunToken(generateRunToken()),
      actor: 'service',
    });
    await w.db.admin(
      `UPDATE run_steps SET started_at = now() - interval '10 hours',
         seen_at = now() - interval '10 hours' + interval '1 minute' WHERE id = $1`,
      [step.id],
    );
    const world = w;
    await createRecovery(() => world.ctx, world.run.isLive).sweep();
    const after = await w.store.getRun(run.id);
    expect((await w.store.getStep(step.id))?.state).toBe('failed');
    const added = (after?.wallMs ?? 0) - (before?.wallMs ?? 0);
    expect(added).toBeGreaterThanOrEqual(60_000);
    expect(added).toBeLessThan(61_000);
  });

  it('the executor stamps a running step seen (its heartbeat)', async () => {
    w = await makeWorld('rq_beat', { module: { executor: { backstopGraceMs: 3000, heartbeatMs: 50 } } });
    const { run } = await queuedRun(w);
    let seen: Date | null | undefined;
    const real = w.sandbox.exec.bind(w.sandbox);
    w.sandbox.exec = async (h, req) => {
      await new Promise((r) => setTimeout(r, 300));
      seen = (await w?.store.getRunningStep())?.seenAt;
      return real(h, req);
    };
    await w.run.worker.tick();
    expect(seen).toBeInstanceOf(Date);
    expect(await w.store.getRun(run.id)).toMatchObject({ state: 'waiting' });
  });
});

describe.skipIf(!hasDatabase)('M2: answers near the deadline', () => {
  it('a run answered on day 13.9 and queued past day 14 still has its questions', async () => {
    w = await makeWorld('rq_qexp');
    const { item, run } = await queuedRun(w, SPEC_BRIEF);
    w.harness.setScript({ behaviour: 'ask-questions', key: item.key });
    await w.run.worker.tick();
    expect(await w.store.getRun(run.id)).toMatchObject({ state: 'waiting', waitKind: 'answer' });
    await w.store.answerRun({
      runId: run.id,
      maskedAnswersJson: JSON.stringify([1, 2, 3].map((n) => ({ n, question: `Question ${n}?`, answer: 'yes' }))),
      count: 3,
      textExpiresAt: new Date(Date.now() + 30 * DAY),
      actor: OWNER_ACTOR,
    });
    // The hourly text sweep, a minute past the park's 14 days, while the run waits in the queue.
    await w.store.deleteExpiredTexts(new Date(Date.now() + 14 * DAY + 60_000));
    w.harness.setScript({ behaviour: 'edit', key: item.key });
    const steps = recordSteps(w);
    await w.run.worker.tick();
    expect(steps[0]).toMatchObject({ kind: 'spec', input: { answers: expect.any(Array) } });
    expect(await w.store.getRun(run.id)).toMatchObject({ state: 'waiting', waitKind: 'ci' });
  });
});

describe.skipIf(!hasDatabase)('M3, L4: onboarding redone after a crash', () => {
  async function onboardRun(world: World, files: Record<string, string> = { 'README.md': '# shop\n' }) {
    const repo = { owner: OWNER.login, name: 'shop' };
    await world.forge.addRepo(repo, files);
    const body = {
      route: 'onboard' as const,
      title: 'Onboard shop',
      intent: 'Onboard shop.',
      acceptance: ['Two pull requests'],
      questions: [],
    };
    const { item, brief } = await world.store.createOnboardItem({
      app: 'shop',
      repo,
      requesterId: OWNER.id,
      brief: body,
      sha256: briefSha256(body),
      expiresAt: new Date(Date.now() + 14 * DAY),
      actor: OWNER_ACTOR,
    });
    const head = await world.forge.defaultBranch(repo);
    const { run } = await world.store.acceptBrief({
      briefId: brief.id,
      version: brief.version,
      sha256: brief.sha256,
      acceptedBy: OWNER.id,
      at: new Date(),
      run: {
        workItemId: item.id,
        app: 'shop',
        lane: 'development',
        agent: 'core:implementer',
        route: 'seat',
        spendNote: 'seat, uncounted',
        isolationDelivered: 'poc-vm',
        egressDelivered: 'open',
        harnessType: 'claude-code',
        harnessVersion: '2.1.332',
        modelTier: 'tier/coding-mid',
        modelId: 'claude-model-mid',
        factoryCommit: 'c'.repeat(40),
        appCommit: head.sha,
        branch: `factory/${item.key}-pending`,
        startClass: 'person-accepted',
      },
      actor: OWNER_ACTOR,
    });
    await world.store.updateRun(run.id, { branch: `factory/${item.key}-${run.id}` });
    return { item, run };
  }

  it('requeued after its app pull request opened: straight to CI, one control call', async () => {
    w = await makeWorld('rq_onb');
    const { item, run } = await onboardRun(w);
    w.harness.setScript({ behaviour: onboardBehaviour(2), key: item.key });
    const realPublish = w.publisher.publishStep.bind(w.publisher);
    let crashed = false;
    w.publisher.publishStep = async (...a) => {
      const r = await realPublish(...a);
      if (!crashed) {
        crashed = true;
        await requeue(w as World, run.id);
      }
      return r;
    };
    await w.run.worker.tick();
    expect(await w.store.getRun(run.id)).toMatchObject({ state: 'queued', attempts: 1 });
    w.publisher.next = 'unchanged';
    await w.run.worker.tick();
    expect(await w.store.getRun(run.id)).toMatchObject({ state: 'waiting', waitKind: 'ci', attempts: 1 });
    expect(w.controlPublisher.calls).toHaveLength(1);
  });

  it('lost during its app publish: the redo renders the control pull request from the stored report', async () => {
    w = await makeWorld('rq_onb_report');
    const { item, run } = await onboardRun(w);
    w.harness.setScript({ behaviour: onboardBehaviour(2), key: item.key });
    const realPublish = w.publisher.publishStep.bind(w.publisher);
    let crashed = false;
    w.publisher.publishStep = async (...a) => {
      if (!crashed) {
        crashed = true;
        await requeue(w as World, run.id); // the crash, after the control push
        throw new Error('the service died');
      }
      return realPublish(...a);
    };
    await w.run.worker.tick();
    expect(await w.store.getRun(run.id)).toMatchObject({ state: 'queued', attempts: 1 });
    const stored = (await w.store.getRun(run.id))?.onboardReportTextId;
    expect(stored).toEqual(expect.any(String));
    // The redone agent reports another level: the control pull request must not change.
    w.harness.setScript({ behaviour: onboardBehaviour(1), key: item.key });
    await w.run.worker.tick();
    expect(await w.store.getRun(run.id)).toMatchObject({ state: 'waiting', waitKind: 'ci' });
    const reports = w.controlPublisher.calls.map((c) => c.report as OnboardReport);
    expect(reports).toHaveLength(2);
    expect(reports[1]).toEqual(reports[0]);
    expect(reports[0]?.level).toBe(2);
  });

  it('L4: a repo that already has the expected AGENTS.md opens no pull request at all', async () => {
    w = await makeWorld('rq_onb_same');
    const files = { 'README.md': '# shop\n', 'AGENTS.md': FAKE_CLAUDE_AGENTS_MD };
    const { item, run } = await onboardRun(w, files);
    w.publisher.trees.set(run.appCommit, files);
    w.harness.setScript({ behaviour: onboardBehaviour(1), key: item.key });
    await w.run.worker.tick();
    expect(await w.store.getRun(run.id)).toMatchObject({ state: 'failed', reason: 'harness' });
    expect(w.controlPublisher.calls).toHaveLength(0);
    expect(w.publisher.published).toHaveLength(0);
  });
});

describe.skipIf(!hasDatabase)('V3-15: the pack a run step runs with', () => {
  it('is the locked one, kit and stdin, whatever the caller passed; step.started names its commit', async () => {
    w = await makeWorld('rq_pack');
    const { run } = await queuedRun(w);
    const realLoad = w.packSource.load.bind(w.packSource);
    w.packSource.load = async (l) => {
      const p = await realLoad(l);
      return { ...p, stdin: { ...p.stdin, build: 'LOCKED-BUILD-STDIN' } };
    };
    await w.run.worker.tick();
    // The harness's `--version` exec has no stdin; the step's own has the locked pack's.
    expect(w.sandbox.execLog.flatMap((x) => (x.req.stdin === undefined ? [] : [x.req.stdin]))).toEqual([
      'LOCKED-BUILD-STDIN',
    ]);
    const started = await events(w.store, run.id, 'step.started');
    expect(started.map((e) => e.data)).toEqual([{ kind: 'build', seq: expect.any(Number), pack: LOCK.commit }]);
  });

  it('L2: a detached worker holds its run live from before the move, so the sweep never requeues it', async () => {
    w = await makeWorld('rq_detach', { module: { worker: { detach: true } } });
    const { run } = await queuedRun(w);
    const world = w;
    const rec = createRecovery(() => world.ctx, world.run.isLive);
    let swept: { requeued: number; failed: number } | null = null;
    const realMove = w.store.moveRun.bind(w.store);
    w.store.moveRun = async (id, m) => {
      const moved = await realMove(id, m);
      // A sweep right after the worker's `queued → running`, before its first step.
      if (m.from === 'queued' && m.to === 'running' && swept === null) swept = await rec.sweep();
      return moved;
    };
    await w.run.worker.tick();
    await w.run.worker.whenIdle();
    expect(swept).toEqual({ requeued: 0, failed: 0 });
    expect(await w.store.getRun(run.id)).toMatchObject({ state: 'waiting', attempts: 0 });
  });
});

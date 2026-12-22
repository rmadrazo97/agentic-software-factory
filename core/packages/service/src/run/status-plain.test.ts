// V1 plan, item 8 (S2): `status` fills the sentence, who acts next and the percentage from stored rows,
// the same in the list and for one request, and lists the last merged requests. Every answer goes
// through the `status` action's output schema (`RecordingHttp`).
import {
  briefSha256,
  contextRunBranch,
  type DraftBrief,
  type LogEntryInput,
  type Run,
  START_REFUSED_HOLD_MS,
  STATUS_MERGED_MAX,
  type StartCheck,
  type WorkItem,
} from '@asf/api';
import { afterEach, describe, expect, it } from 'vitest';
import { QUESTION_ROUNDS_BACKSTOP } from '../intake/triage.js';
import { doorItem } from '../items/testing/door-item.js';
import { REFUSAL_GRACE_MS, refusalsOf } from './refusals.js';
import type { FactoryStatus, ItemStatus } from './status.js';
import {
  BRIEF,
  caller,
  DAY,
  DEPLOY,
  hasDatabase,
  makeWorld,
  OWNER,
  OWNER_ACTOR,
  queuedRun,
  SHA_C,
  type World,
} from './testing/env.js';

let w: World | undefined;
afterEach(async () => {
  await w?.close();
  w = undefined;
});

type Job = { item: WorkItem; run: Run };

const factory = async (world: World, door: 'cli' | 'slack' = 'cli') =>
  (await world.http.call('status', {}, caller(door))) as FactoryStatus;

/** The two fields of one request, checked to be the same in the list and at every door. */
async function plainOf(world: World, key: string) {
  const one = (await world.http.call('status', { key })) as ItemStatus;
  const fields = { plain: one.item.plain, progress: one.item.progress };
  if (!['failed', 'cancelled', 'merged'].includes(one.item.state)) {
    for (const door of ['cli', 'slack'] as const) {
      const row = (await factory(world, door)).items.find((i) => i.key === key);
      expect({ plain: row?.plain, progress: row?.progress }, door).toEqual(fields);
    }
  }
  return fields;
}

const log = (
  world: World,
  { item, run }: Job,
  e: Pick<LogEntryInput, 'event' | 'data'>,
  stepId: string | null = null,
) =>
  world.store.appendLog({
    ...e,
    workItemId: item.id,
    runId: run.id,
    stepId,
    decision: 'info',
    reason: null,
    actor: 'service',
  } as LogEntryInput);

const running = (world: World, { run }: Job) =>
  world.store.moveRun(run.id, {
    from: 'queued',
    to: 'running',
    actor: 'service',
    item: { from: 'queued', to: 'running' },
  });

const step = (world: World, { item, run }: Job, kind: 'build' | 'fix') =>
  world.store.startStep({ runId: run.id, workItemId: item.id, kind, mcpTokenHash: null, actor: 'service' });

const endStep = (world: World, id: string) =>
  world.store.finishStep(
    id,
    {
      state: 'ok',
      exitCode: 0,
      timedOut: false,
      turns: 1,
      reportedCostUsd: null,
      permissionDenials: 0,
      errorCode: null,
      wallMs: 1,
    },
    'service',
  );

async function draft(world: World, body: DraftBrief): Promise<WorkItem> {
  const item = await doorItem(world.store, { app: 'my-app', requesterId: OWNER.id, actor: OWNER_ACTOR });
  await redraft(world, item, body);
  return item;
}

const redraft = (world: World, item: WorkItem, body: DraftBrief) =>
  world.store.insertDraftBrief({
    workItemId: item.id,
    body,
    sha256: briefSha256(body),
    expiresAt: new Date(Date.now() + DAY),
    actor: 'service',
  });

const fail = (world: World, { run }: Job, o: { reason: 'checks' | 'harness' | 'interrupted'; check?: 'no-report' }) =>
  world.store.moveRun(run.id, {
    from: 'running',
    to: 'failed',
    ...o,
    actor: 'service',
    item: { from: 'running', to: 'failed' },
  });

const waiting = (world: World, { run }: Job, waitKind: 'ci' | 'review') =>
  world.store.moveRun(run.id, {
    from: 'running',
    to: 'waiting',
    waitKind,
    expiresAt: new Date(Date.now() + DAY),
    actor: 'service',
    ...(waitKind === 'review' ? { item: { from: 'running', to: 'in_review' } } : {}),
  });

describe.skipIf(!hasDatabase)('status: the sentence and the percentage', () => {
  const FREE = { text: 'Waiting for a free machine', who: 'factory' };
  /** The worker's last try of the run: refused for `check`, or (null) held with no reason to show. */
  const refuse = (world: World, { run }: Job, check: StartCheck | null, rules: string[] = check ? [check] : []) => {
    const now = world.clock.now().getTime();
    const why = check ? { check, rules } : null;
    refusalsOf(world.ctx).hold(run.id, new Date(now + START_REFUSED_HOLD_MS), why);
  };

  it('a queued request says what its last try was refused for, with the limit it is about', async () => {
    w = await makeWorld('plq');
    const cfg = w.applied.config as NonNullable<typeof w.applied.config>;
    const app = cfg.apps['my-app'] as NonNullable<(typeof cfg.apps)[string]>;
    w.applied.config = { ...cfg, apps: { 'my-app': { ...app, maxParallelRuns: 10 } } };
    const job = await queuedRun(w);
    expect(await plainOf(w, job.item.key)).toEqual({ plain: FREE, progress: { percent: 33, step: 'build' } });

    refuse(w, job, 'app-busy', ['app-parallel-runs']);
    expect(await plainOf(w, job.item.key)).toEqual({
      plain: { text: 'Waiting: this app already has 10 changes in progress', who: 'factory' },
      progress: { percent: 33, step: 'build' },
    });
    for (const [check, rules, text] of [
      ['lane-full', ['lane-full'], 'Waiting: this app already has 2 changes in progress'],
      ['lane-full', ['lane-unreadable'], 'Waiting: this app already has as many changes in progress as it may have'],
      ['lock', ['no-lock'], "Waiting: the factory's instructions for its agents could not be loaded"],
    ] as const) {
      refuse(w, job, check, [...rules]);
      expect((await plainOf(w, job.item.key)).plain?.text).toBe(text);
    }

    // Paused: the worker claims nothing, so no machine is what it waits for.
    await w.store.setPaused({ paused: true, reason: 'owner', killLive: false, actor: 'service' });
    expect((await plainOf(w, job.item.key)).plain).toEqual({ text: 'Waiting: the factory is paused', who: 'owner' });
  });

  it('the reason stays until the next try ends otherwise, or there is no next try', async () => {
    w = await makeWorld('plc');
    const world = w;
    const job = await queuedRun(w);
    const text = async () => (await plainOf(world, job.item.key)).plain?.text;
    const why = "Waiting: the factory's instructions for its agents could not be loaded";
    const claim = () => world.store.claimNextRun({ workerId: 'worker-1', leaseMs: 5 * 60_000, now: world.clock.now() });
    refuse(w, job, 'lock');
    w.clock.advance(START_REFUSED_HOLD_MS + 2000);
    expect(await text(), 'hold over').toBe(why);
    await claim();
    expect(await text(), 'checked again').toBe(why);
    refuse(w, job, null);
    expect(await text(), 'held for no such reason').toBe(FREE.text);

    refuse(w, job, 'lock');
    w.clock.advance(START_REFUSED_HOLD_MS + REFUSAL_GRACE_MS);
    await claim();
    expect(await text(), 'a claim confirms nothing').toBe(FREE.text);
  });

  it('a refusal in the log alone is no reason: it may have ended', async () => {
    w = await makeWorld('pll');
    const job = await queuedRun(w);
    await log(w, job, { event: 'run.start_refused', data: { check: 'lock', rules: ['lock'] } });
    await w.store.claimNextRun({ workerId: 'worker-1', leaseMs: START_REFUSED_HOLD_MS, now: w.clock.now() });
    expect((await plainOf(w, job.item.key)).plain).toEqual(FREE);
  });

  const ACCEPT = {
    plain: { text: 'Waiting for the owner to accept the plan', who: 'owner' },
    progress: { percent: 16, step: 'plan' },
  };
  const asking = { ...BRIEF, questions: ['Which columns?'] };

  it('a draft waits for the person who asked only while the factory reads their answers', async () => {
    const repo = { owner: 'example-owner', name: 'requests' };
    const tracker = { adapter: 'github-issues', repo, label: 'factory', keyPrefix: 'GH', updates: 'brief' } as const;
    w = await makeWorld('pld', { config: { deploy: { ...DEPLOY, tracker } } });
    const asks = await draft(w, asking);
    const ready = await draft(w, BRIEF);
    expect((await plainOf(w, asks.key)).plain).toEqual({
      text: 'Waiting for the person who asked to answer its questions',
      who: 'requester',
    });
    expect(await plainOf(w, ready.key)).toEqual(ACCEPT);

    // A non-member's request: nothing is asked on its issue, and a member's accept comes first.
    const { ref } = await w.store.putItemRef({
      key: 'GH-9001',
      trackerId: 'test-gated',
      app: 'my-app',
      gated: true,
      eventKind: null,
      requester: null,
      actor: 'service',
    });
    await redraft(w, { ...asks, id: ref.workItemId }, asking);
    expect(await plainOf(w, 'GH-9001')).toEqual(ACCEPT);

    // How many questions: the list and one request name the same command with it.
    const counts = (await factory(w)).items.map((i) => [i.key, i.questionCount]);
    expect(Object.fromEntries(counts)).toEqual({ [asks.key]: 1, [ready.key]: 0, 'GH-9001': 1 });

    // After the last round of answers the factory asks no more: only the owner's accept moves it.
    for (let n = 1; n < QUESTION_ROUNDS_BACKSTOP; n += 1) await redraft(w, asks, asking);
    expect((await plainOf(w, asks.key)).plain?.who).toBe('requester');
    await redraft(w, asks, asking);
    expect(await plainOf(w, asks.key)).toEqual(ACCEPT);
  });

  it('a draft with open questions waits for the owner where the factory reads no answers', async () => {
    w = await makeWorld('plo');
    expect(await plainOf(w, (await draft(w, asking)).key)).toEqual(ACCEPT);
  });

  it('build, tests, then a fix that takes it back to Build and says why', async () => {
    w = await makeWorld('plb');
    const job = await queuedRun(w);
    await running(w, job);
    const build = await step(w, job, 'build');
    expect(await plainOf(w, job.item.key)).toEqual({
      plain: { text: 'Building the change', who: 'factory' },
      progress: { percent: 33, step: 'build' },
    });
    await endStep(w, build.id);
    await w.store.updateRun(job.run.id, { prNumber: 4, headSha: SHA_C });
    await waiting(w, job, 'ci');
    expect(await plainOf(w, job.item.key)).toEqual({
      plain: { text: 'Testing the change', who: 'factory' },
      progress: { percent: 50, step: 'check' },
    });
    await w.store.moveRun(job.run.id, { from: 'waiting', to: 'running', actor: 'service' });
    await log(w, job, { event: 'fix.started', data: { cause: 'review', fixSteps: 1 } });
    await log(w, job, { event: 'fix.started', data: { cause: 'checks', fixSteps: 2 } });
    await step(w, job, 'fix');
    expect(await plainOf(w, job.item.key)).toEqual({
      plain: { text: 'Fixing the change: the tests failed', who: 'factory' },
      progress: { percent: 33, step: 'build', back: 'Back to Build: the tests failed' },
    });
  });

  it('a run that waits on review says what the hand-over decided for its head, and not before', async () => {
    w = await makeWorld('plr');
    const cfg = w.applied.config as NonNullable<typeof w.applied.config>;
    w.applied.config = { ...cfg, policy: { ...cfg.policy, reviewAgent: { fixOn: ['high'] } } };
    const job = await queuedRun(w);
    await running(w, job);
    await w.store.updateRun(job.run.id, { prNumber: 4, headSha: SHA_C });
    await waiting(w, job, 'review');
    await log(w, job, {
      event: 'verify.done',
      data: { verdict: 'pass', allMet: true, diffTruncated: false, statusSet: 'success', open: [] },
    });
    const checking = {
      plain: { text: 'Checking that the change does what was asked', who: 'factory' },
      progress: { percent: 50, step: 'check' },
    };
    expect(await plainOf(w, job.item.key)).toEqual(checking);
    // Paused: nothing checks it, and the owner is still not asked to review.
    const pause = (paused: boolean) =>
      (w as World).store.setPaused({ paused, reason: paused ? 'owner' : null, killLive: false, actor: 'service' });
    await pause(true);
    expect(await plainOf(w, job.item.key)).toEqual({
      ...checking,
      plain: { text: 'Paused: this goes on when the factory is started again', who: 'factory' },
    });
    await pause(false);
    const agent = { verdict: 'approve', high: 0, medium: 0, low: 0, fix: false, posted: true } as const;
    await log(w, job, { event: 'review.agent', data: { ...agent, headSha: SHA_C } });
    expect(await plainOf(w, job.item.key)).toEqual({
      plain: { text: 'Ready. Waiting for the owner to approve.', who: 'owner' },
      progress: { percent: 66, step: 'ready' },
    });
    // No applied config: it cannot say whether a review agent is still to come, so never "ready".
    w.applied.config = null;
    expect(await plainOf(w, job.item.key)).toEqual(checking);
  });

  it.each([
    ['the check on its end', { reason: 'harness', check: 'no-report' }, [], 'the agent ended without saying'],
    ['a refused publish of its last step', { reason: 'checks' }, ['refused'], 'a secret was found in the change'],
    ['red tests with no fix left', { reason: 'checks' }, ['red'], 'the tests still fail after the last fix'],
    ['changes asked for after green tests', { reason: 'checks' }, ['green'], 'more changes were asked for'],
    ['changes asked for in an app with no tests', { reason: 'checks' }, ['none'], 'more changes were asked for'],
    // A refused conflict fix ends nothing: the run went on and its tests ended it.
    ['not a refused conflict fix', { reason: 'checks' }, ['conflict', 'refused', 'red'], 'the tests still fail'],
    // A later fix that never got its step: the older refusal did not end the run.
    [
      'not a refusal from before the last fix',
      { reason: 'interrupted' },
      ['conflict', 'refused', 'fix'],
      'interrupted',
    ],
    ["a fix's own refusal", { reason: 'checks' }, ['fix', 'refused'], 'a secret was found in the change'],
    ['nothing more exact', { reason: 'checks' }, [], 'a check did not pass'],
  ] as const)('a failed run names %s', async (_label, end, rows, text) => {
    w = await makeWorld('plf');
    const job = await queuedRun(w);
    await running(w, job);
    const last = await step(w, job, 'fix');
    for (const row of rows) {
      if (row === 'conflict') {
        await log(w, job, { event: 'fix.started', data: { cause: 'conflict', fixSteps: 0, conflictSteps: 1 } });
      } else if (row === 'fix') {
        await log(w, job, { event: 'fix.started', data: { cause: 'checks', fixSteps: 1 } });
      } else if (row === 'refused') {
        await log(w, job, { event: 'publish.refused', data: { check: 'secret-finding', paths: 1 } }, last.id);
      } else {
        const data = { headSha: SHA_C, green: row === 'green', failed: row === 'red' ? 1 : 0, pending: 0 };
        await log(w, job, { event: 'checks.finished', data });
      }
    }
    await endStep(w, last.id);
    await fail(w, job, end);
    const { plain, progress } = await plainOf(w, job.item.key);
    expect(plain?.text).toContain(text);
    expect(plain?.who).toBe('owner');
    expect(progress).toMatchObject({ percent: 33, step: 'build' });
  });

  it('lists the last 20 merged requests, the newest merge first, at 100%', async () => {
    w = await makeWorld('plm');
    const jobs: Job[] = [];
    for (let i = 0; i <= STATUS_MERGED_MAX; i += 1) jobs.push(await queuedRun(w));
    const open = await queuedRun(w);
    // Merged in the opposite order of their making: the first made is the newest merge.
    for (const job of [...jobs].reverse()) {
      await running(w, job);
      await waiting(w, job, 'review');
      await w.store.moveRun(job.run.id, {
        from: 'waiting',
        to: 'done',
        actor: 'service',
        item: { from: 'in_review', to: 'merged' },
      });
    }
    const s = await factory(w);
    expect(s.items.map((i) => i.key)).toEqual([open.item.key]);
    expect(s.merged?.map((i) => i.key)).toEqual(jobs.slice(0, STATUS_MERGED_MAX).map((j) => j.item.key));
    for (const row of s.merged ?? []) {
      expect(row).toMatchObject({
        state: 'merged',
        plain: { text: 'Merged', who: 'nobody' },
        progress: { percent: 100, step: 'live' },
      });
    }
  });
});

describe.skipIf(!hasDatabase)('status: what the plan knew and what is remembered', () => {
  const one = async (world: World, key: string) => (await world.http.call('status', { key })) as ItemStatus;
  const ANSWERS = [
    { n: 1, question: 'Which currency?', answer: 'Euros.', remember: 'Amounts are in euros.' },
    { n: 2, question: 'Which day?', answer: 'Monday.', remember: true },
  ];
  const store = (world: World, { run }: Job, answers: unknown) =>
    world.db.admin(
      `WITH a AS (INSERT INTO run_text (kind, body, expires_at) VALUES ('answer', $2, now() + interval '30 days') RETURNING id)
       UPDATE runs SET answer_text_id = (SELECT id FROM a) WHERE id = $1`,
      [run.id, JSON.stringify(answers)],
    );
  const published = (world: World, job: Job, remember?: { kept: number; lost: number }) =>
    log(world, job, {
      event: 'publish.done',
      data: { commit: SHA_C, changedPaths: 2, prNumber: 7, ...(remember ? { remember } : {}) },
    });

  it('knew: the newest planning step’s own notes, as counts; nothing of an older plan’s', async () => {
    w = await makeWorld('knw');
    const { store } = w;
    const job = await queuedRun(w);
    // As triage writes them: on the planning step, with no run.
    const planned = async (data?: object) => {
      const step = await store.startStep({
        runId: null,
        workItemId: job.item.id,
        kind: 'triage',
        mcpTokenHash: null,
        actor: 'service',
      });
      const end = { state: 'ok', exitCode: 0, timedOut: false, turns: 1, reportedCostUsd: null } as const;
      await store.finishStep(step.id, { ...end, permissionDenials: 0, errorCode: null, wallMs: 1 }, 'service');
      if (data === undefined) return;
      const on = { workItemId: job.item.id, runId: null, stepId: step.id };
      const row = { event: 'notes.given', data, ...on, decision: 'info', reason: null, actor: 'service' };
      await store.appendLog(row as LogEntryInput);
    };
    const says = async () => (await one(w as World, job.item.key)).knew;
    expect(await one(w, job.item.key)).not.toHaveProperty('knew');
    const given = { commit: 'a'.repeat(40), given: 3, recent: 2, characters: 90 };
    await planned({ ...given, given: 9 });
    expect(await says()).toEqual({ commit: given.commit, notes: 9, recent: 2 });
    await planned({ ...given, leftOut: { 'no-room': 1 } });
    expect(await says()).toEqual({ commit: given.commit, notes: 3, recent: 2, leftOut: { 'no-room': 1 } });
    // An app with no notes: said as none, not left unsaid.
    await planned({ commit: 'b'.repeat(40), given: 0, recent: 0, characters: 0 });
    expect(await says()).toEqual({ commit: 'b'.repeat(40), notes: 0, recent: 0 });
    // Planned again with a row that says why it got none (withheld, unreadable, no place): it knew nothing,
    // and the row is among the item's events for the CLI to say why.
    await planned({ ...given, summarised: 2 });
    expect(await says()).toEqual({ commit: given.commit, notes: 3, recent: 2 });
    await planned({ off: 'withheld' });
    const status = await one(w, job.item.key);
    expect(status).not.toHaveProperty('knew');
    expect(status.events.filter((e) => e.event === 'notes.given').at(-1)?.data).toEqual({ off: 'withheld' });
    // Planned again with no row at all (an older service): as before.
    await planned();
    expect(await one(w, job.item.key)).not.toHaveProperty('knew');
  });

  it('remembers: when merged, then what the newest publish could keep, then what came of the change', async () => {
    w = await makeWorld('rem');
    const job = await queuedRun(w);
    expect(await one(w, job.item.key)).not.toHaveProperty('remembers');
    await store(w, job, ANSWERS);
    const says = async () => (await one(w as World, job.item.key)).remembers;
    expect(await says()).toEqual({ count: 2, state: 'when-merged' });
    expect(JSON.stringify(await one(w, job.item.key))).not.toContain('Amounts');
    await published(w, job, { kept: 2, lost: 0 });
    expect(await says()).toEqual({ count: 2, state: 'when-merged' });
    await published(w, job, { kept: 1, lost: 1 });
    expect(await says()).toEqual({ count: 1, state: 'not-merged' });
    await published(w, job, { kept: 2, lost: 0 });
    await running(w, job);
    await fail(w, job, { reason: 'checks' });
    expect(await says()).toEqual({ count: 2, state: 'not-merged' });
  });

  it('remembers: kept once merged, whatever a later publish could not read; not when no publish held it', async () => {
    w = await makeWorld('rek');
    const held = { kept: 2, lost: 0 };
    for (const [publishes, state] of [
      [[held], 'remembered'],
      [[held, undefined], 'remembered'],
      [[undefined], 'not-merged'],
    ] as const) {
      const job = await queuedRun(w);
      await store(w, job, ANSWERS);
      for (const remember of publishes) await published(w, job, remember);
      await running(w, job);
      await waiting(w, job, 'review');
      await w.store.moveRun(job.run.id, {
        from: 'waiting',
        to: 'done',
        actor: 'service',
        item: { from: 'in_review', to: 'merged' },
      });
      expect((await one(w, job.item.key)).remembers).toEqual({ count: 2, state });
    }
  });

  it('remembers, context pull request split (3.8, criterion 22): waiting, then remembered or not-merged', async () => {
    w = await makeWorld('rsp');
    const merged = async () => {
      const job = await queuedRun(w as World);
      await store(w as World, job, ANSWERS);
      await published(w as World, job, { kept: 2, lost: 0 });
      return job;
    };
    const held = (job: Job) =>
      log(w as World, job, {
        event: 'context.held',
        data: {
          branch: contextRunBranch(job.item.key, job.run.id),
          headSha: 'a'.repeat(40),
          codeHeadSha: 'b'.repeat(40),
        },
      });
    const done = async (job: Job) => {
      await running(w as World, job);
      await waiting(w as World, job, 'review');
      await (w as World).store.moveRun(job.run.id, {
        from: 'waiting',
        to: 'done',
        actor: 'service',
        item: { from: 'in_review', to: 'merged' },
      });
    };
    const says = async (job: Job) => (await one(w as World, job.item.key)).remembers;

    // Held, before the code merges: today's rule. Merged: the notes wait. A person merges them: remembered.
    const a = await merged();
    await held(a);
    expect(await says(a)).toEqual({ count: 2, state: 'when-merged' });
    await done(a);
    expect(await says(a)).toEqual({ count: 2, state: 'waiting' });
    await log(w, a, { event: 'context.split_ended', data: { reason: 'merged-by-person' } });
    expect(await says(a)).toEqual({ count: 2, state: 'remembered' });

    // Merged, then the notes were lost: not-merged.
    const b = await merged();
    await held(b);
    await done(b);
    await log(w, b, { event: 'context.held_lost', data: { reason: 'push-failed' } });
    expect(await says(b)).toEqual({ count: 2, state: 'not-merged' });

    // A run never split is unchanged: remembered once merged.
    const c = await merged();
    await done(c);
    expect(await says(c)).toEqual({ count: 2, state: 'remembered' });
  });

  it('notesPutBack: the count of the newest step that changed the factory’s own notes', async () => {
    w = await makeWorld('npb');
    const job = await queuedRun(w);
    expect(await one(w, job.item.key)).not.toHaveProperty('notesPutBack');
    for (const paths of [3, 1]) await log(w, job, { event: 'publish.notes_put_back', data: { paths } });
    expect((await one(w, job.item.key)).notesPutBack).toBe(1);
  });

  it('remembers: nothing is claimed for answers that ask for none, or that cannot be read', async () => {
    w = await makeWorld('ren');
    const job = await queuedRun(w);
    await store(w, job, [{ n: 1, question: 'Which?', answer: 'This.' }]);
    expect(await one(w, job.item.key)).not.toHaveProperty('remembers');
    await store(w, job, { not: 'answers' });
    expect(await one(w, job.item.key)).not.toHaveProperty('remembers');
  });
});

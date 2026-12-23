// V1 plan, item 4 (R3): "Ready for you", once. `handOverOf` on stored rows, then the whole path on the
// real store, the poller and the fakes: no door says anything before CI, verify and the review agent
// are done with the head, one head gives one message, and a restart none.
import type { EffectiveConfig, Run, RunLogEntry, WorkItem } from '@asf/api';
import { ForgeError, systemClock } from '@asf/seams';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Caller } from '../context.js';
import { handleNeedsYou } from '../intake/needs-you.js';
import { postTrackerUpdates } from '../items/updates.js';
import { retry } from '../run/actions.js';
import { type FactoryHealth, type ItemStatus, status } from '../run/status.js';
import { reviewedByAgent } from './agent.js';
import { failedText, handOverField, handOverOf } from './hand-over.js';
import { noteMergeWait } from './merge-wait.js';
import { newPollerMemory, type PollerMemory, pollReviews } from './poller.js';
import {
  effectiveConfig,
  type Harness,
  makeHarness,
  onboardingRun,
  reviewBrief,
  STEP_REPORT,
  waitingRun,
} from './testing/context.js';
import { baseUrl, freshDatabase, type TestDb } from './testing/db.js';

const HEAD = 'a'.repeat(40);
const RUN = {
  id: 'r1',
  state: 'waiting',
  waitKind: 'review',
  headSha: HEAD,
  prNumber: 7,
  verifyIncomplete: null,
  reason: null,
} as unknown as Run;
const ITEM = { state: 'in_review', route: 'direct', reason: null } as const;
const CONFIG = (agent = true, policy: Partial<EffectiveConfig['policy']> = {}) =>
  ({ policy: { ...(agent ? { reviewAgent: { fixOn: ['high'] } } : {}), ...policy } }) as unknown as EffectiveConfig;

const OWNER_ID = '00000000-0000-4000-8000-000000000001';
type Row = [event: string, data: Record<string, unknown>];
const store = (rows: readonly Row[], now: Partial<Run> = {}) => {
  const log = rows.map(([event, data], i) => ({
    id: i + 1,
    event,
    data,
    actor: `person:${OWNER_ID}`,
  })) as unknown as RunLogEntry[];
  return {
    listLog: async () => log,
    getRun: async () => ({ ...RUN, ...now }) as Run,
    forgeIdOf: async () => 1,
    latestRunLog: async (f: { event: string }) => log.findLast((e) => e.event === f.event) ?? null,
  };
};
const verify = (over: Record<string, unknown> = {}): Row => [
  'verify.done',
  { verdict: 'pass', allMet: true, diffTruncated: false, statusSet: 'success', open: [], ...over },
];
const agent = (verdict: string | null, over: Record<string, unknown> = {}): Row => [
  'review.agent',
  { headSha: HEAD, verdict, high: 0, medium: 0, low: 0, fix: false, ...over },
];
const FIX: Row = ['fix.started', { cause: 'review', fixSteps: 1, by: 'agent' }];
const LOST: Row = ['fix.lost', { fixSteps: 0, cause: 'review' }];
const tests = (headSha = HEAD): Row => ['checks.finished', { headSha, green: true, failed: 0, pending: 0 }];
const approval = (commitSha = HEAD): Row => [
  'review.received',
  { reviewId: 1, state: 'approved', commitSha, onHead: commitSha === HEAD },
];
const WITHDRAWN: Row = ['review.received', { reviewId: 1, state: 'commented', commitSha: HEAD, onHead: true }];
const refused = (check: string): Row => ['merge.decision', { merged: false, check, mergeSha: null }];

const CLASH = { refusal: 'conflict' } as const;
const RULES = { refusal: 'rules' } as const;

describe('handOverOf: checking, ready or a decision, from stored rows', () => {
  const at = (
    rows: readonly Row[],
    o: {
      run?: Partial<Run>;
      route?: WorkItem['route'];
      config?: EffectiveConfig | null;
      now?: Partial<Run>;
      owner?: number;
      /** What the poller last saw of a merge refused `not-mergeable`; null: it only waits now. */
      refusal?: 'conflict' | 'rules' | null;
    } = {},
  ) => {
    const ctx = { store: store(rows, { ...o.run, ...o.now }) as never, config: { owner: { id: o.owner ?? 1 } } };
    if (o.refusal !== undefined) noteMergeWait(ctx, RUN, HEAD, { refusal: o.refusal });
    return handOverOf(ctx, o.config === undefined ? CONFIG() : o.config, { route: o.route ?? 'direct' }, {
      ...RUN,
      ...o.run,
    } as Run);
  };

  it.each<[string, Row[], Parameters<typeof at>[1]]>([
    ['the run waits on its tests', [verify()], { run: { waitKind: 'ci' } }],
    ['the run works', [verify()], { run: { state: 'running', waitKind: null } }],
    ['the review agent has not ended', [verify()], {}],
    ['it was tried once with no verdict', [verify(), agent(null)], {}],
    ['it reviewed another head', [verify(), agent('approve', { headSha: 'b'.repeat(40) })], {}],
    ['open promises, and the agent may still start their fix', [verify({ open: [2], allMet: false })], {}],
    ['the fix it started was lost: it looks again', [verify(), agent('request-changes', { fix: true }), FIX, LOST], {}],
    [
      'a retried verify left a promise open: it looks again',
      [verify(), agent('approve'), ['verify.retry', { headSha: HEAD }], verify({ open: [1], allMet: false })],
      {},
    ],
    ['the merge met a push: the next poll takes it up', [tests(), verify(), refused('head-mismatch')], {}],
    [
      'a merge of an earlier head was refused',
      [tests('b'.repeat(40)), verify(), refused('not-mergeable'), FIX, tests(), verify()],
      {},
    ],
    ['the owner approved it and a check still runs: the merge follows', [verify(), agent('approve'), approval()], {}],
    [
      'a refused merge whose approval is gone, after a restart: the review agent goes on',
      [tests(), verify(), refused('not-mergeable')],
      {},
    ],
    [
      'the merge GitHub refused before now waits for a check',
      [tests(), verify(), approval(), refused('not-mergeable')],
      { refusal: null },
    ],
    ['a fix started while the rows were read', [verify(), agent('approve')], { now: { state: 'running' } }],
    ['no applied config: the agent may be on', [verify(), agent('approve')], { config: null }],
  ])('still checking: %s', async (_label, rows, o) => {
    expect(await at(rows, o)).toBeNull();
  });

  it.each<[string, string, Row[], Parameters<typeof at>[1]]>([
    ['ready', 'every check passed and the agent approved', [verify(), agent('approve')], {}],
    ['ready', 'somebody else approved it', [verify(), agent('approve'), approval()], { owner: 2 }],
    ['ready', 'the approval is of an earlier head', [verify(), agent('approve'), approval('b'.repeat(40))], {}],
    ['ready', 'no review agent is on', [verify()], { config: CONFIG(false) }],
    ['ready', 'a program has no review agent', [verify()], { route: 'program' }],
    ['ready', 'an onboarding has no verify either', [], { route: 'onboard' }],
    [
      'open-promise',
      'a promise is open',
      [verify({ open: [2], allMet: false, verdict: 'concerns' }), agent('approve')],
      {},
    ],
    [
      'open-promise',
      'a row from before the numbers',
      [verify({ open: undefined, allMet: false }), agent('approve')],
      {},
    ],
    ['risk', 'verify names a risk', [verify({ verdict: 'concerns', statusSet: 'failure' }), agent('approve')], {}],
    ['review-changes', 'the agent asks for changes', [verify(), agent('request-changes', { low: 1 })], {}],
    [
      'review-changes',
      'a second look never takes the request back',
      [verify(), agent('request-changes', { fix: true }), FIX, LOST, agent('approve')],
      {},
    ],
    ['review-failed', 'the agent gave up', [verify(), agent(null), agent(null)], {}],
    ['check-unfinished', 'verify did not finish', [agent('approve')], { run: { verifyIncomplete: 'max-turns' } }],
    [
      'check-unfinished',
      'the diff was cut',
      [verify({ diffTruncated: true, statusSet: 'failure' }), agent('approve')],
      {},
    ],
    ['check-unfinished', 'no verify row says it passed', [agent('approve')], {}],
    // The owner approved before the agent ran: the poller merges instead, so the agent never ends.
    [
      'conflict',
      'an early approval whose merge clashes',
      [tests(), verify(), approval(), refused('not-mergeable')],
      CLASH,
    ],
    [
      'merge-refused',
      'a merge that a rule of the repo stops',
      [tests(), verify(), approval(), refused('not-mergeable')],
      RULES,
    ],
    [
      'merge-refused',
      'an approved merge refused before a restart: it still waits for the owner',
      [tests(), verify(), approval(), refused('not-mergeable')],
      {},
    ],
    [
      'ready',
      'a refusal nobody can explain any more, with no approval left',
      [tests(), verify(), agent('approve'), refused('not-mergeable')],
      {},
    ],
    [
      'ready',
      'one GitHub refused while conflicts are fixed, whose approval was then taken back',
      [tests(), verify(), agent('approve'), approval(), refused('not-mergeable'), WITHDRAWN],
      { config: CONFIG(true, { fixSteps: 2 }), ...RULES },
    ],
    [
      'conflict',
      'one that clashes, whose approval was then taken back',
      [tests(), verify(), agent('approve'), approval(), refused('not-mergeable'), WITHDRAWN],
      CLASH,
    ],
    [
      'risk',
      'the same on a head with a risk',
      [tests(), verify({ verdict: 'concerns' }), agent('approve'), refused('not-mergeable')],
      {},
    ],
    ['check-unfinished', 'one whose tests turned red', [tests(), verify(), refused('checks-not-green')], {}],
    [
      'merge-refused',
      'one GitHub refuses while conflicts are fixed (so it is not a conflict)',
      [tests(), verify(), approval(), refused('not-mergeable')],
      { config: CONFIG(true, { fixSteps: 2 }), ...RULES },
    ],
    [
      'conflict',
      'an approval after the agent',
      [tests(), verify(), agent('approve'), approval(), refused('not-mergeable')],
      CLASH,
    ],
    [
      'check-unfinished',
      'one after the agent whose tests turned red',
      [tests(), verify(), agent('approve'), refused('checks-not-green')],
      {},
    ],
    [
      'conflict',
      'an approval whose merge clashes, no review agent',
      [tests(), verify(), approval(), refused('not-mergeable')],
      { config: CONFIG(false), ...CLASH },
    ],
    [
      'check-unfinished',
      'one whose tests turned red, no review agent',
      [tests(), verify(), refused('checks-not-green')],
      { config: CONFIG(false) },
    ],
    [
      'conflict',
      'one refused before a retried verify (the poller logs a refusal once per head)',
      [tests(), approval(), refused('not-mergeable'), ['verify.retry', { headSha: HEAD }], tests(), verify()],
      CLASH,
    ],
    [
      'conflict',
      'a conflict no fix solved, while the run waits on its tests',
      [['conflict.needs_you', { headSha: HEAD }]],
      { run: { waitKind: 'ci', tier: null } },
    ],
  ])('%s: %s', async (why, _label, rows, o) => {
    expect(await at(rows, o)).toBe(why);
  });

  it('the review agent is done here exactly when the poller says so', async () => {
    const logs: Row[][] = [
      [verify(), agent(null)],
      [verify(), agent(null), agent(null)],
      [verify(), agent('request-changes'), FIX, LOST],
      [verify(), agent('request-changes'), FIX, LOST, agent('approve')],
      [verify(), agent('approve'), ['fix.started', { cause: 'checks', fixSteps: 1 }], LOST],
      [verify(), agent('approve'), ['verify.retry', {}], verify({ open: [1], allMet: false })],
      [verify(), agent('approve'), ['verify.retry', {}], verify({ open: [1], allMet: false, diffTruncated: true })],
      [verify(), agent('approve'), ['verify.retry', {}], verify()],
    ];
    for (const rows of logs) {
      const done = await reviewedByAgent({ store: store(rows) as never }, 'r1', HEAD);
      expect((await at(rows)) !== null, JSON.stringify(rows)).toBe(done);
    }
  });

  it('a door gets the state and the sentence `status` says; a program is its plan files', () => {
    expect(handOverField(ITEM, RUN, 'ready')).toEqual({
      state: 'ready',
      reason: 'Ready. Waiting for the owner to approve.',
    });
    expect(handOverField({ ...ITEM, route: 'program' }, RUN, 'ready').reason).toMatch(/^The plan files are ready/);
    expect(handOverField(ITEM, { ...RUN, waitKind: 'ci' } as Run, 'conflict')).toEqual({
      state: 'decision',
      reason: "Needs the owner's decision: the change clashes with newer work and could not be fixed",
    });
  });

  it('a failed run names the red tests only when no fix started after them', async () => {
    const item = { state: 'failed', route: 'direct', reason: 'checks' } as const;
    const run = { ...RUN, state: 'failed', waitKind: null, reason: 'checks' } as Run;
    const red: Row = ['checks.finished', { headSha: HEAD, green: false, failed: 1, pending: 0 }];
    const text = (rows: Row[]) => failedText({ store: store(rows) as never }, item, run);
    expect(await text([FIX, red])).toContain('the tests still fail after the last fix');
    expect(await text([red, FIX])).toContain('a check did not pass');
    expect(await text([])).toContain('a check did not pass');
  });
});

const d = baseUrl ? describe : describe.skip;

d('the hand-over through the poller, needsYou and both comments', () => {
  let db: TestDb;
  let h: Harness;
  let mem: PollerMemory;
  /** The comments on the requests' issues, by key. */
  let onIssue: [key: string, text: string][];
  const APPROVE = { verdict: 'approve', summary: 'Good.', findings: [] };

  beforeAll(async () => {
    db = await freshDatabase('hand_over');
  });
  afterAll(async () => {
    await db?.drop();
  });
  beforeEach(async () => {
    h = await makeHarness(db.store);
    mem = newPollerMemory();
    onIssue = [];
    const comment = async (key: string, text: string) => void onIssue.push([key, text]);
    // Log rows carry the database clock: the sweep reads them in real time.
    Object.assign(h.ctx, { clock: systemClock, tracker: { keyPrefix: 'GH', comment } });
    Object.assign(h.ctx.config, { deploy: { tracker: { updates: 'brief', repo: h.repo, keyPrefix: 'GH' } } });
    setPolicy({ reviewAgent: { fixOn: ['high'] }, fixSteps: 2 });
  });
  afterEach(async () => {
    for (const r of await db.store.listRuns({ states: ['waiting', 'running', 'queued'] })) {
      await h.control.kill(r.id, 'killed', 'service').catch(() => undefined);
    }
    await h.forge.cleanup();
  });

  const tick = () => pollReviews(h.ctx, mem, { noChecksGraceMs: 60_000 });
  const says = (n: number) => h.forge.comments(h.repo, n).filter((c) => c.includes('factory-stamp: hand-over'));
  const asked = (key: string) => onIssue.filter(([k, t]) => k === key && /ready|decision/i.test(t)).map(([, t]) => t);
  const rowOf = async (key: string) =>
    (await handleNeedsYou(h.ctx, {})).rows.find((r) => r.kind === 'run-pr' && r.key === key);
  /** The sentence and the percentage of `status`, which may not read the forge. */
  const statusOf = async (key: string) => {
    const forge = new Proxy({}, { get: (_t, p) => expect.unreachable(`status read the forge: ${String(p)}`) });
    const ctx = { ...h.ctx, forge } as typeof h.ctx;
    const s = (await status(ctx, { key }, async () => ({}) as FactoryHealth, { door: 'cli' })) as ItemStatus;
    return [s.item.progress?.percent, s.item.plain?.text];
  };
  const setPolicy = (policy: Partial<EffectiveConfig['policy']>) => {
    h.config.current = effectiveConfig(h.repo, (h.config.current as EffectiveConfig).commit, policy);
  };
  /** The first line of each hand-over, on the pull request and on the issue. */
  const said = (key: string, n: number) => [says(n), asked(key)].map((l) => l.map((c) => c.split('\n')[0]));
  const green = async (runId: string) =>
    h.forge.setCheck(h.repo, (await db.store.getRun(runId))?.headSha as string, 'ci/test', 'success');

  it('open promises: one fix, then "Ready for you" once on the new head; a restart says nothing again', async () => {
    const { run, item, pr } = await waitingRun(h);
    await postTrackerUpdates(h.ctx);
    const quiet = async (label: string) => {
      expect(await postTrackerUpdates(h.ctx), label).toEqual({ posted: 0, failed: 0 });
      expect(await rowOf(item.key), label).toBeUndefined();
      expect(says(pr.number), label).toEqual([]);
    };
    await quiet('the pull request opened');
    await green(run.id);
    h.steps.push({ result: { structured: reviewBrief('concerns', 'no') } });
    await tick();
    expect((await db.store.getRun(run.id))?.waitKind).toBe('review');
    await quiet('verify ended, the review agent has not');
    // The agent approves; the open promises still get their one fix.
    h.steps.push({ result: { structured: APPROVE } }, { edit: true, result: { structured: STEP_REPORT } });
    await tick();
    expect((await db.store.getRun(run.id))?.waitKind).toBe('ci');
    await quiet('the fix ended, its tests run');
    await green(run.id);
    h.steps.push({ result: { structured: reviewBrief('pass') } }, { result: { structured: APPROVE } });
    await tick();
    await quiet('verify passed, the agent looks at the new head');
    await tick();
    expect(await rowOf(item.key)).toMatchObject({
      handOver: { state: 'ready', reason: 'Ready. Waiting for the owner to approve.' },
    });
    await postTrackerUpdates(h.ctx);
    expect(says(pr.number)).toHaveLength(1);
    expect(says(pr.number)[0]).toMatch(/^Ready for you: approve it on GitHub\.\n\nfactory-stamp: hand-over/);
    expect(asked(item.key)).toHaveLength(1);
    expect(asked(item.key)[0]).toContain(`/pull/${pr.number}`);
    // A restart: new memory, the claims stay.
    mem = newPollerMemory();
    await tick();
    expect(await postTrackerUpdates({ ...h.ctx })).toEqual({ posted: 0, failed: 0 });
    expect(says(pr.number)).toHaveLength(1);
  });

  /** A run whose head verify passed and the agent approved. */
  async function ready(o: Parameters<typeof waitingRun>[1] = {}) {
    const w = await waitingRun(h, o);
    await postTrackerUpdates(h.ctx);
    await green(w.run.id);
    h.steps.push({ result: { structured: reviewBrief('pass') } }, { result: { structured: APPROVE } });
    await tick();
    await tick();
    return w;
  }

  it('the owner asks for changes: the next head gets its own single message', async () => {
    const { run, item, pr } = await ready();
    await postTrackerUpdates(h.ctx);
    expect(says(pr.number)).toHaveLength(1);
    const before = (await db.store.getRun(run.id))?.headSha as string;
    h.forge.addReview(h.repo, pr.number, {
      authorId: h.forge.owner.id,
      state: 'changes_requested',
      commitSha: before,
      body: 'Make the button blue.',
    });
    h.steps.push({ edit: true, result: { structured: STEP_REPORT } });
    await tick();
    expect(await rowOf(item.key)).toBeUndefined();
    expect((await postTrackerUpdates(h.ctx)).posted).toBe(0);
    await green(run.id);
    // This time a promise stays open, and the run's round of fixes is still free: it is used once.
    h.steps.push(
      { result: { structured: reviewBrief('concerns', 'no') } },
      { result: { structured: APPROVE } },
      { edit: true, result: { structured: STEP_REPORT } },
    );
    await tick();
    await tick();
    await green(run.id);
    h.steps.push({ result: { structured: reviewBrief('concerns', 'no') } }, { result: { structured: APPROVE } });
    await tick();
    await tick();
    expect(await rowOf(item.key)).toMatchObject({
      handOver: {
        state: 'decision',
        reason: "Needs the owner's decision: part of what was asked is not shown to work",
      },
    });
    await postTrackerUpdates(h.ctx);
    await postTrackerUpdates(h.ctx);
    expect(says(pr.number).map((c) => c.split('\n')[0])).toEqual([
      'Ready for you: approve it on GitHub.',
      'Needs your decision: part of what was asked is not shown to work.',
    ]);
    expect(asked(item.key)).toHaveLength(2);
  });

  it('ready, then a conflict no fix solves on the same head: the new answer is said, once', async () => {
    const { run, item, pr } = await ready();
    await postTrackerUpdates(h.ctx);
    const head = (await db.store.getRun(run.id))?.headSha;
    h.forge.setMergeable(h.repo, pr.number, false);
    h.publisher.next = 'refuse-conflict';
    h.steps.push({ edit: true, result: { structured: STEP_REPORT } });
    await tick();
    expect((await db.store.getRun(run.id))?.headSha).toBe(head);
    const row = await rowOf(item.key);
    expect(row).toMatchObject({ needs: 'conflict', handOver: { state: 'decision' } });
    expect(await statusOf(item.key)).toEqual([50, row?.kind === 'run-pr' && row.handOver?.reason]);
    await postTrackerUpdates(h.ctx);
    await postTrackerUpdates(h.ctx);
    const both = [
      'Ready for you: approve it on GitHub.',
      'Needs your decision: the change clashes with newer work and could not be fixed.',
    ];
    expect(said(item.key, pr.number)).toEqual([both, both]);
  });

  it.each([
    ['not-mergeable', 'the change clashes with newer work and could not be fixed'],
    ['checks-not-green', 'the check could not be finished'],
  ])('ready, approved, and the merge is refused (%s): every door says why, once', async (check, why) => {
    setPolicy({ reviewAgent: { fixOn: ['high'] } });
    const { run, item, pr } = await ready();
    await postTrackerUpdates(h.ctx);
    const headSha = (await db.store.getRun(run.id))?.headSha as string;
    h.forge.addReview(h.repo, pr.number, {
      authorId: h.forge.owner.id,
      state: 'approved',
      commitSha: headSha,
      body: '',
    });
    if (check === 'not-mergeable') h.forge.setMergeable(h.repo, pr.number, false);
    else h.forge.setCheck(h.repo, headSha, 'ci/test', 'failure');
    for (let i = 0; i < 2; i++) await tick();
    const reason = `Needs the owner's decision: ${why}`;
    expect(await rowOf(item.key)).toMatchObject({ handOver: { state: 'decision', reason } });
    expect(await statusOf(item.key)).toEqual([50, reason]);
    for (let i = 0; i < 3; i++) await postTrackerUpdates(h.ctx);
    const both = ['Ready for you: approve it on GitHub.', `Needs your decision: ${why}.`];
    expect(said(item.key, pr.number)).toEqual([both, both]);
  });

  it('a restart after a refused merge: the row stays, and nobody is told anything again', async () => {
    setPolicy({ reviewAgent: { fixOn: ['high'] } });
    const { run, item, pr } = await ready();
    await postTrackerUpdates(h.ctx);
    const commitSha = (await db.store.getRun(run.id))?.headSha as string;
    h.forge.addReview(h.repo, pr.number, { authorId: h.forge.owner.id, state: 'approved', commitSha, body: '' });
    h.forge.setMergeable(h.repo, pr.number, false);
    await tick();
    await postTrackerUpdates(h.ctx);
    const before = await rowOf(item.key);
    expect(before).toMatchObject({ needs: 'conflict', handOver: { state: 'decision' } });
    // A new check that runs does not solve the conflict.
    h.forge.setCheck(h.repo, commitSha, 'ci/late', 'pending');
    await tick();
    expect(await rowOf(item.key)).toEqual(before);
    h.forge.setCheck(h.repo, commitSha, 'ci/late', 'success');
    await tick();
    const told = said(item.key, pr.number);
    // What the poller saw of the merge is kept per store object: a new one knows nothing, as after a restart.
    h.ctx = { ...h.ctx, store: Object.create(h.ctx.store) };
    mem = newPollerMemory();
    const after = await rowOf(item.key);
    // Slack posts "Cleared" and "Needs you" for another ID or state.
    expect(after).toMatchObject({ id: before?.id, handOver: { state: 'decision' } });
    expect((await statusOf(item.key))[1]).toBe(after?.kind === 'run-pr' && after.handOver?.reason);
    expect(await postTrackerUpdates(h.ctx)).toEqual({ posted: 0, failed: 0 });
    await tick();
    await postTrackerUpdates(h.ctx);
    expect(await rowOf(item.key)).toEqual(before);
    expect(said(item.key, pr.number)).toEqual(told);
  });

  it.each([2, undefined])(
    'a rule of the repo stops the approved merge (fixSteps: %s): it is no conflict',
    async (fixSteps) => {
      setPolicy({ reviewAgent: { fixOn: ['high'] }, ...(fixSteps ? { fixSteps } : {}) });
      const { run, item, pr } = await ready();
      await postTrackerUpdates(h.ctx);
      const commitSha = (await db.store.getRun(run.id))?.headSha as string;
      h.forge.addReview(h.repo, pr.number, { authorId: h.forge.owner.id, state: 'approved', commitSha, body: '' });
      const merge = h.forge.merge.bind(h.forge);
      h.forge.merge = () => Promise.reject(new ForgeError('not-mergeable', 'a rule of the repo'));
      await tick();
      const why = 'GitHub did not allow the merge. Open the change there to see why, or merge it yourself';
      expect(await statusOf(item.key)).toEqual([50, `Needs the owner's decision: ${why}`]);
      for (let i = 0; i < 2; i++) await postTrackerUpdates(h.ctx);
      expect(said(item.key, pr.number)[0]).toEqual([
        'Ready for you: approve it on GitHub.',
        `Needs your decision: ${why}.`,
      ]);
      // A new check runs: the merge only waits for it, and the owner has nothing to do.
      h.forge.setCheck(h.repo, commitSha, 'ci/late', 'pending');
      await tick();
      expect(await statusOf(item.key)).toEqual([66, 'Approved. It merges when the last check is green.']);
      expect(await rowOf(item.key)).toBeUndefined();
      h.forge.setCheck(h.repo, commitSha, 'ci/late', 'success');
      await tick();
      expect(await statusOf(item.key)).toEqual([50, `Needs the owner's decision: ${why}`]);
      // The rule is met: the same approval merges it.
      h.forge.merge = merge;
      await tick();
      expect((await db.store.getRun(run.id))?.state).toBe('done');
    },
  );

  it('approved while a check still runs: nobody is asked, and it merges by itself once that is green', async () => {
    const { run, item, pr } = await ready();
    await postTrackerUpdates(h.ctx);
    const commitSha = (await db.store.getRun(run.id))?.headSha as string;
    h.forge.setCheck(h.repo, commitSha, 'ci/late', 'pending');
    h.forge.addReview(h.repo, pr.number, { authorId: h.forge.owner.id, state: 'approved', commitSha, body: '' });
    for (let i = 0; i < 2; i++) await tick();
    // One check failed already: no merge is promised.
    h.forge.setCheck(h.repo, commitSha, 'ci/red', 'failure');
    await tick();
    expect(await statusOf(item.key)).toEqual([66, 'Approved. Waiting for the merge.']);
    h.forge.setCheck(h.repo, commitSha, 'ci/red', 'success');
    // A restart keeps the approval.
    mem = newPollerMemory();
    await tick();
    expect(await statusOf(item.key)).toEqual([66, 'Approved. It merges when the last check is green.']);
    expect(await rowOf(item.key)).toBeUndefined();
    await postTrackerUpdates(h.ctx);
    const one = ['Ready for you: approve it on GitHub.'];
    expect(said(item.key, pr.number)).toEqual([one, one]);
    h.forge.setCheck(h.repo, commitSha, 'ci/late', 'success');
    await tick();
    expect((await db.store.getRun(run.id))?.state).toBe('done');
    const merges = (await db.store.listLog({ runId: run.id })).filter((e) => e.event === 'merge.decision');
    expect(merges.map((e) => (e.data as { check: string }).check)).toEqual(['merged']);
  });

  it('approved while GitHub still works out whether it can merge: it says no more than that', async () => {
    const { run, item, pr } = await ready();
    const commitSha = (await db.store.getRun(run.id))?.headSha as string;
    h.forge.setMergeable(h.repo, pr.number, null);
    h.forge.addReview(h.repo, pr.number, { authorId: h.forge.owner.id, state: 'approved', commitSha, body: '' });
    await tick();
    expect(await statusOf(item.key)).toEqual([66, 'Approved. Waiting for the merge.']);
    // The poller merges an approved change while the factory is paused, so it is not said to stand still.
    await h.control.pause();
    expect(await statusOf(item.key)).toEqual([66, 'Approved. Waiting for the merge.']);
  });

  describe('an approval that is dismissed while its merge waits for a check', () => {
    const READY = [66, 'Ready. Waiting for the owner to approve.'];
    const MERGING = [66, 'Approved. It merges when the last check is green.'];
    const YOU = 'Ready for you: approve it on GitHub.';
    /** GitHub keeps the review and its ID; the forge reads it as `dismissed`, the log as `commented`. */
    let dismiss: (id: number) => void;
    const approved = async () => {
      const r = await ready();
      await postTrackerUpdates(h.ctx);
      const commitSha = (await db.store.getRun(r.run.id))?.headSha as string;
      dismiss = (id) => h.forge.dismissReview(h.repo, r.pr.number, id);
      const ids = new Set<number>();
      const approve = (authorId = h.forge.owner.id) => {
        const { id } = h.forge.addReview(h.repo, r.pr.number, { authorId, state: 'approved', commitSha, body: '' });
        ids.add(id);
        return id;
      };
      h.forge.setCheck(h.repo, commitSha, 'ci/late', 'pending');
      const states = async () =>
        (await db.store.listLog({ runId: r.run.id })).flatMap((e) =>
          e.event === 'review.received' && ids.has(e.data.reviewId) ? [`${e.data.reviewId}:${e.data.state}`] : [],
        );
      const passes = () => h.forge.setCheck(h.repo, commitSha, 'ci/late', 'success');
      return { ...r, approve, states, passes };
    };

    it.each([false, true])(
      'the owner is asked again, once, and a new approval merges it (restarts: %s)',
      async (restarts) => {
        const { run, item, pr, approve, states, passes } = await approved();
        const poll = async () => {
          if (restarts) mem = newPollerMemory();
          await tick();
          await postTrackerUpdates(h.ctx);
        };
        const first = approve();
        await poll();
        expect(await statusOf(item.key)).toEqual(MERGING);
        dismiss(first);
        for (let i = 0; i < 3; i++) await poll();
        expect(await states()).toEqual([`${first}:approved`, `${first}:commented`]);
        expect(await statusOf(item.key)).toEqual(READY);
        expect(await rowOf(item.key)).toMatchObject({ handOver: { state: 'ready' } });
        expect(said(item.key, pr.number)).toEqual([
          [YOU, YOU],
          [YOU, YOU],
        ]);
        passes();
        for (let i = 0; i < 2; i++) await poll();
        expect(await statusOf(item.key)).toEqual(READY);
        expect((await db.store.getRun(run.id))?.state).toBe('waiting');
        approve();
        await poll();
        expect((await db.store.getRun(run.id))?.state).toBe('done');
        expect(said(item.key, pr.number)[0]).toEqual([YOU, YOU]);
      },
    );

    it.each([2, undefined])(
      'GitHub refused its merge first (fixSteps: %s): the owner is asked to approve, as before it',
      async (fixSteps) => {
        setPolicy({ reviewAgent: { fixOn: ['high'] }, ...(fixSteps ? { fixSteps } : {}) });
        const { item, approve, passes } = await approved();
        passes();
        h.forge.merge = () => Promise.reject(new ForgeError('not-mergeable', 'a rule of the repo'));
        const first = approve();
        await tick();
        expect((await statusOf(item.key))[0]).toBe(50);
        dismiss(first);
        for (let i = 0; i < 2; i++) await tick();
        expect(await statusOf(item.key)).toEqual(READY);
        expect(await rowOf(item.key)).toMatchObject({ handOver: { state: 'ready' } });
      },
    );

    it('two approvers: another person’s dismissed approval changes nothing', async () => {
      const { run, item, pr, approve, states, passes } = await approved();
      const mine = approve();
      const other = approve(777);
      await tick();
      dismiss(other);
      for (let i = 0; i < 2; i++) await tick();
      expect(await states()).toEqual([`${mine}:approved`, `${other}:approved`, `${other}:commented`]);
      await postTrackerUpdates(h.ctx);
      expect(await statusOf(item.key)).toEqual(MERGING);
      expect(said(item.key, pr.number)).toEqual([[YOU], [YOU]]);
      passes();
      await tick();
      expect((await db.store.getRun(run.id))?.state).toBe('done');
    });

    it('two approvers: with only the other person’s approval left, the owner is asked', async () => {
      const { run, item, approve, passes } = await approved();
      const mine = approve();
      approve(777);
      await tick();
      dismiss(mine);
      passes();
      for (let i = 0; i < 2; i++) await tick();
      expect(await statusOf(item.key)).toEqual(READY);
      expect((await db.store.getRun(run.id))?.state).toBe('waiting');
    });

    it('the owner’s earlier approval of the same head does not count again', async () => {
      const { run, item, pr, approve, states, passes } = await approved();
      const first = approve();
      const second = approve();
      await tick();
      expect(await statusOf(item.key)).toEqual(MERGING);
      dismiss(second);
      for (let i = 0; i < 2; i++) {
        await tick();
        await postTrackerUpdates(h.ctx);
      }
      // Asked again once, not once for each approval.
      expect(said(item.key, pr.number)).toEqual([
        [YOU, YOU],
        [YOU, YOU],
      ]);
      // Both are recorded, once, as no longer standing.
      expect((await states()).slice(2)).toEqual([`${first}:commented`, `${second}:commented`]);
      expect(await statusOf(item.key)).toEqual(READY);
      expect(await rowOf(item.key)).toMatchObject({ handOver: { state: 'ready' } });
      passes();
      for (let i = 0; i < 2; i++) await tick();
      expect((await db.store.getRun(run.id))?.state).toBe('waiting');
      approve();
      await tick();
      expect((await db.store.getRun(run.id))?.state).toBe('done');
    });

    it('an approval first read after a later review was dismissed never reads as approved', async () => {
      const { item, approve, states } = await approved();
      const first = approve();
      const second = approve();
      dismiss(second);
      await tick();
      expect(await states()).toEqual([`${first}:commented`, `${second}:commented`]);
      expect(await statusOf(item.key)).toEqual(READY);
    });

    it('a request for changes made and dismissed between two polls ends the owner’s approval too', async () => {
      const { run, item, pr, approve, states, passes } = await approved();
      const first = approve();
      await tick();
      expect(await statusOf(item.key)).toEqual(MERGING);
      const by = { authorId: h.forge.owner.id, commitSha: run.headSha as string };
      const asked = h.forge.addReview(h.repo, pr.number, { ...by, state: 'changes_requested', body: 'wait' });
      dismiss(asked.id);
      await tick();
      expect(await states()).toEqual([`${first}:approved`, `${first}:commented`]);
      expect(await statusOf(item.key)).toEqual(READY);
      passes();
      for (let i = 0; i < 2; i++) await tick();
      expect((await db.store.getRun(run.id))?.state).toBe('waiting');
      expect(await db.store.listLog({ runId: run.id })).not.toContainEqual(
        expect.objectContaining({ event: 'fix.started' }),
      );
    });
  });

  it('a conflict handed over stays one when verify ran while GitHub still worked out whether it can merge', async () => {
    const { run, item, pr } = await waitingRun(h);
    h.forge.setMergeable(h.repo, pr.number, false);
    h.publisher.next = 'refuse-conflict';
    h.steps.push({ edit: true, result: { structured: STEP_REPORT } });
    await tick();
    // Handed over while the run still waits on its tests.
    expect((await db.store.getRun(run.id))?.waitKind).toBe('ci');
    const clash = "Needs the owner's decision: the change clashes with newer work and could not be fixed";
    expect(await statusOf(item.key)).toEqual([50, clash]);
    await green(run.id);
    h.forge.setMergeable(h.repo, pr.number, null);
    h.steps.push({ result: { structured: reviewBrief('pass') } });
    await tick();
    h.forge.setMergeable(h.repo, pr.number, false);
    await tick();
    const log = (await db.store.listLog({ runId: run.id })).map((e) => e.event);
    // The poller hands a head over once, and the review agent never looks at one that clashes.
    expect(log.filter((e) => /^(conflict\.needs_you|verify\.done|review\.agent)$/.test(e))).toEqual([
      'conflict.needs_you',
      'verify.done',
    ]);
    expect(await rowOf(item.key)).toMatchObject({ needs: 'conflict', handOver: { state: 'decision' } });
  });

  it('verify did not finish, the owner retries it and it passes on the same head: "Ready" is said', async () => {
    const { run, item, pr } = await waitingRun(h);
    await postTrackerUpdates(h.ctx);
    await green(run.id);
    h.steps.push({ result: { ok: false, errorCode: 'max-turns' } }, { result: { structured: APPROVE } });
    await tick();
    await tick();
    await postTrackerUpdates(h.ctx);
    const owner = { ...h.forge.owner };
    await retry(h.ctx, { key: item.key }, { door: 'cli', owner, actor: `owner:${owner.id}@cli` } as Caller);
    expect(await rowOf(item.key)).toBeUndefined();
    h.steps.push({ result: { structured: reviewBrief('pass') } });
    await tick();
    await tick();
    await postTrackerUpdates(h.ctx);
    await postTrackerUpdates(h.ctx);
    const both = ['Needs your decision: the check could not be finished.', 'Ready for you: approve it on GitHub.'];
    expect(said(item.key, pr.number)).toEqual([both, both]);
  });

  /** The owner approves while the tests still run, so the review agent never looks at the head. */
  async function approvedEarly() {
    const w = await waitingRun(h);
    await postTrackerUpdates(h.ctx);
    h.forge.addReview(h.repo, w.pr.number, {
      authorId: h.forge.owner.id,
      state: 'approved',
      commitSha: w.run.headSha as string,
      body: '',
    });
    await green(w.run.id);
    h.steps.push({ result: { structured: reviewBrief('pass') } });
    return w;
  }

  it('an early approval whose merge clashes (conflict fixes off) is a row and one message', async () => {
    setPolicy({ reviewAgent: { fixOn: ['high'] } });
    const { item, pr } = await approvedEarly();
    h.forge.setMergeable(h.repo, pr.number, false);
    for (let i = 0; i < 3; i++) await tick();
    expect(await rowOf(item.key)).toMatchObject({ needs: 'conflict', handOver: { state: 'decision' } });
    await postTrackerUpdates(h.ctx);
    await postTrackerUpdates(h.ctx);
    const one = ['Needs your decision: the change clashes with newer work and could not be fixed.'];
    expect(said(item.key, pr.number)).toEqual([one, one]);
  });

  it('an early approval and a test that turns red after verify is a row and one message', async () => {
    const { run, item, pr } = await approvedEarly();
    // GitHub still works out whether it can merge when verify ends, so the first try waits.
    h.forge.setMergeable(h.repo, pr.number, null);
    await tick();
    h.forge.setCheck(h.repo, run.headSha as string, 'ci/test', 'failure');
    h.forge.setMergeable(h.repo, pr.number, true);
    await tick();
    await tick();
    expect(await rowOf(item.key)).toMatchObject({ handOver: { state: 'decision' } });
    await postTrackerUpdates(h.ctx);
    await postTrackerUpdates(h.ctx);
    const one = ['Needs your decision: the check could not be finished.'];
    expect(said(item.key, pr.number)).toEqual([one, one]);
  });

  it('a gated item: nothing on its issue, one message on the pull request', async () => {
    const { item, pr } = await ready();
    await db.sql(`UPDATE work_items SET gated = true WHERE id = '${item.id}'`);
    expect(await postTrackerUpdates(h.ctx)).toEqual({ posted: 1, failed: 0 });
    expect(await postTrackerUpdates(h.ctx)).toEqual({ posted: 0, failed: 0 });
    expect(said(item.key, pr.number)).toEqual([['Ready for you: approve it on GitHub.'], []]);
  });

  it('a pull request comment that fails is tried again by the next sweep, and the issue hears once', async () => {
    const { item, pr } = await ready();
    const comment = h.forge.comment.bind(h.forge);
    h.forge.comment = () => Promise.reject(new Error('down'));
    expect(await postTrackerUpdates(h.ctx)).toEqual({ posted: 1, failed: 1 });
    expect(says(pr.number)).toEqual([]);
    h.forge.comment = comment;
    expect(await postTrackerUpdates(h.ctx)).toEqual({ posted: 1, failed: 0 });
    expect(says(pr.number)).toHaveLength(1);
    expect(asked(item.key)).toHaveLength(1);
  });

  it('a program: its plan files are ready to read, without waiting for a review agent', async () => {
    const { run, item, pr } = await waitingRun(h, {
      route: 'program',
      files: { 'specs/GH-1/requirements.md': '# Plan\n' },
    });
    await green(run.id);
    h.steps.push({ result: { structured: reviewBrief('pass') } });
    await tick();
    expect(await rowOf(item.key)).toMatchObject({
      handOver: { state: 'ready', reason: 'The plan files are ready. Waiting for the owner to approve.' },
    });
    await postTrackerUpdates(h.ctx);
    expect(says(pr.number)[0]).toMatch(/^The plan files are ready to read\./);
  });

  it('an onboarding works as before: a row as soon as both pull requests wait for the owner', async () => {
    const { item } = await onboardingRun(h, (runId, n) =>
      db.sql(`UPDATE runs SET control_pr_number = ${Number(n)} WHERE id = '${runId}'`),
    );
    await tick();
    expect(await rowOf(item.key)).toMatchObject({
      tier: 'full-review',
      handOver: { state: 'ready', reason: 'Ready. Waiting for the owner to merge the setup.' },
    });
    // As before: it has no issue (it is asked for on the CLI), so there is nowhere to comment.
    expect(item.trackerId ?? null).toBeNull();
    await postTrackerUpdates(h.ctx);
    expect(asked(item.key)).toEqual([]);
  });

  it('red tests with no fix left: the failed row says so, and it is a decision', async () => {
    setPolicy({ fixSteps: 0 });
    const { run, item } = await waitingRun(h);
    h.forge.setCheck(h.repo, run.headSha as string, 'ci/test', 'failure');
    await tick();
    const row = (await handleNeedsYou(h.ctx, {})).rows.find((r) => r.kind === 'failed-run' && r.key === item.key);
    expect(row).toMatchObject({
      reason: 'checks',
      handOver: {
        state: 'decision',
        reason:
          "Needs the owner's decision: the tests still fail after the last fix. Approving its change on GitHub does nothing.",
      },
    });
    await postTrackerUpdates(h.ctx);
    expect(asked(item.key)).toEqual([expect.stringMatching(/^Needs your decision: the tests still fail/)]);
  });
});

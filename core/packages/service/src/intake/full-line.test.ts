// Intake v0.3 (V3-9; plan-v0.3 §3.1, §3.4, §3.8) on fakes and the real store: `answer` takes every
// parked question from the requester only (invariant 21); a changed-criteria version, an
// onboarding estimate and Spec and Program briefs are accepted only on the CLI door (invariants 13
// and 22); accepting a newer version queues the same run; `question` rows carry no text.
import {
  ACCEPT_WAIT_EXPIRY_DAYS,
  AcceptHandoverSchema,
  ANSWER_WAIT_EXPIRY_DAYS,
  ApiError,
  BLOCKED_WAIT_EXPIRY_DAYS,
  type BriefBody,
  briefSha256,
  type DraftBrief,
  LEVEL_WAIT_EXPIRY_DAYS,
  NeedsYouRowSchema,
  type Repo,
  SpecInputSchema,
  type Store,
} from '@asf/api';
import { prepareRaise } from '@asf/raise';
import { FakeForge, fakeRepo } from '@asf/seams/fakes';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildAcceptHandover, intakeModule } from './index.js';
import {
  caller,
  clockOnDbDay,
  effectiveConfig,
  freshDatabase,
  hasDatabase,
  makeCtx,
  OWNER,
  RecordingHttp,
  type TestCtx,
  type TestDb,
} from './testing/harness.js';
import { triageNext } from './triage.js';

const DAY = 24 * 60 * 60 * 1000;
const USER_TOKEN = 'gho_TestUserToken0123456789abcdefABCDEF';
const SECRET = 'sk-ant-api03-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
const ANSWER_MARK = 'Plover-answer-text-7731';

const SPEC_BRIEF: DraftBrief = {
  route: 'spec',
  title: 'Export formats',
  intent: 'Decide and build the export formats.',
  acceptance: ['`export --format json` prints valid JSON'],
  questions: [],
};

const QUESTIONS = [
  { text: 'Which formats besides JSON?', recommended: 'CSV' },
  { text: 'Keep the old --json flag?', recommended: 'Yes, as an alias' },
  { text: 'Where do the docs go?', recommended: 'docs/export.md' },
];

interface World {
  db: TestDb;
  forge: FakeForge;
  repo: Repo;
  t: TestCtx;
  http: RecordingHttp;
}

async function world(tag: string): Promise<World> {
  const db = await freshDatabase(tag);
  const forge = new FakeForge();
  const repo = fakeRepo();
  await forge.addRepo(repo, { 'README.md': '# app\n' });
  forge.addUser(USER_TOKEN, { ...OWNER });
  // On the database's day: a parked run's wait (14 days) and the request text (30 days) expire by
  // Postgres `now()`; on the harness's fixed 2026-11-30 every answer here was refused from 2026-12-14.
  const t = makeCtx({
    store: db.store,
    forge,
    config: effectiveConfig({ 'my-app': repo }),
    controlRepo: repo,
    clock: clockOnDbDay(),
  });
  const http = new RecordingHttp();
  intakeModule.register(t.ctx, http);
  return { db, forge, repo, t, http };
}

async function closeWorld(w: World | undefined): Promise<void> {
  await w?.db.drop();
  await w?.forge.cleanup();
}

async function refusal(p: Promise<unknown>): Promise<ApiError> {
  try {
    await p;
  } catch (e) {
    if (e instanceof ApiError) return e;
    throw e;
  }
  throw new Error('expected a refusal');
}

function acceptInput(key: string, brief: { version: number; sha256: string }) {
  return { key, confirmKey: key, version: brief.version, sha256: brief.sha256, userToken: USER_TOKEN };
}

/** request → triage → the draft. */
async function drafted(w: World, body: DraftBrief = SPEC_BRIEF) {
  const { key } = await w.http.call('request', { app: 'my-app', text: 'Export formats please' }, caller());
  w.t.steps.push({ result: { ok: true, turns: 1, permissionDenials: 0, structured: body } });
  expect(await triageNext(w.t.ctx)).toBe(key);
  const item = await w.db.store.getWorkItemByKey(key);
  const brief = item ? await w.db.store.getLatestBrief(item.id) : null;
  if (!item || !brief) throw new Error('no draft');
  return { key, item, brief };
}

/** A drafted Spec brief, accepted on the CLI and claimed: the run is `running`. */
async function running(w: World, body: DraftBrief = SPEC_BRIEF) {
  const d = await drafted(w, body);
  const { runId } = await w.http.call('accept', acceptInput(d.key, d.brief), caller());
  await w.db.store.moveRun(runId, {
    from: 'queued',
    to: 'running',
    actor: 'service',
    item: { from: 'queued', to: 'running' },
  });
  return { ...d, runId };
}

/** §3.1 step 2, as `Parked.park` (V3-10) stores it: masked JSON, the questions in order. */
async function parkedOnAnswer(w: World, questions = QUESTIONS) {
  const r = await running(w);
  await w.db.store.parkRun({
    runId: r.runId,
    wait: { kind: 'answer', maskedQuestionsJson: JSON.stringify(questions), count: questions.length },
    expiresAt: new Date(w.t.clock.now().getTime() + ANSWER_WAIT_EXPIRY_DAYS * DAY),
    actor: 'service',
  });
  return r;
}

/** §3.1 step 6: the spec changed the criteria; the run waits `(accept)` on draft version 2. */
async function parkedOnAccept(w: World, questions: string[] = []) {
  const r = await running(w);
  const acceptance = [...SPEC_BRIEF.acceptance, 'CSV export has a header row'];
  const draft: BriefBody = { ...SPEC_BRIEF, acceptance, questions };
  const until = new Date(w.t.clock.now().getTime() + ACCEPT_WAIT_EXPIRY_DAYS * DAY);
  await w.db.store.parkRun({
    runId: r.runId,
    wait: { kind: 'accept', draft, sha256: briefSha256(draft), draftExpiresAt: until },
    expiresAt: until,
    actor: 'service',
  });
  const v2 = await w.db.store.getLatestBrief(r.item.id);
  if (v2?.status !== 'draft' || v2.version !== 2) throw new Error('no changed draft');
  return { ...r, v1: r.brief, v2 };
}

async function logOf(store: Store, workItemId: string) {
  return store.listLog({ workItemId, limit: 1000 });
}

describe.skipIf(!hasDatabase)('intake v0.3: answer (invariant 21)', () => {
  let w: World;
  beforeAll(async () => {
    w = await world('ans');
  });
  afterAll(() => closeWorld(w));

  it('takes every open question at once: the same run is queued on its branch; the texts are masked and logged nowhere', async () => {
    const p = await parkedOnAnswer(w);
    const before = await w.db.store.getRun(p.runId);
    const out = await w.http.call(
      'answer',
      {
        key: p.key,
        answers: [
          { n: 2, recommended: true },
          { n: 1, text: `${ANSWER_MARK} and TSV, key ${SECRET}` },
          { n: 3, recommended: true },
        ],
      },
      caller(),
    );
    expect(out).toEqual({ key: p.key, runId: p.runId, state: 'queued' });

    const run = await w.db.store.getRun(p.runId);
    expect(run).toMatchObject({ state: 'queued', waitKind: null, branch: before?.branch, briefId: p.brief.id });
    expect((await w.db.store.getWorkItem(p.item.id))?.state).toBe('queued');
    expect(await w.db.store.listRuns({ workItemId: p.item.id })).toHaveLength(1);

    // One `answer` text row, in exactly the spec step's input shape, masked.
    const stored = run?.answerTextId ? await w.db.store.getText(run.answerTextId) : null;
    expect(stored).not.toBeNull();
    expect(stored).not.toContain(SECRET);
    const answers = SpecInputSchema.shape.answers.parse(JSON.parse(stored ?? 'null'));
    expect(answers).toEqual([
      { n: 1, question: QUESTIONS[0]?.text, answer: expect.stringContaining(ANSWER_MARK) },
      { n: 2, question: QUESTIONS[1]?.text, answer: 'Yes, as an alias' },
      { n: 3, question: QUESTIONS[2]?.text, answer: 'docs/export.md' },
    ]);

    // No log row and no operator line holds an answer.
    const events = await logOf(w.db.store, p.item.id);
    expect(events.find((e) => e.event === 'run.answered')).toMatchObject({ data: { count: 3 }, runId: p.runId });
    expect(JSON.stringify(events)).not.toContain(ANSWER_MARK);
    expect(w.t.log.lines.join('\n')).not.toContain(ANSWER_MARK);
    expect(w.t.log.lines.join('\n')).not.toContain('Yes, as an alias');

    // Answered: a second answer finds nothing waiting.
    const again = await refusal(w.http.call('answer', { key: p.key, answers: [{ n: 1, text: 'x' }] }, caller()));
    expect([again.code, again.rule]).toEqual(['conflict', 'not-waiting']);
  });

  it('a Slack answer is masked like a request (scenario ab)', async () => {
    const p = await parkedOnAnswer(w, [{ text: 'Which format?', recommended: 'JSON' }]);
    await w.http.call('answer', { key: p.key, answers: [{ n: 1, text: `use ${SECRET}` }] }, caller('slack'));
    const run = await w.db.store.getRun(p.runId);
    const stored = run?.answerTextId ? await w.db.store.getText(run.answerTextId) : null;
    expect(stored).not.toBeNull();
    expect(stored).not.toContain(SECRET);
    const answered = (await logOf(w.db.store, p.item.id)).find((e) => e.event === 'run.answered');
    expect(answered?.actor).toBe(`owner:${OWNER.id}@slack`);
  });

  it('refuses anyone but the requester; nothing changes', async () => {
    const p = await parkedOnAnswer(w);
    const all = QUESTIONS.map((_, i) => ({ n: i + 1, recommended: true as const }));
    const e = await refusal(
      w.http.call('answer', { key: p.key, answers: all }, caller('mcp', { login: 'mallory', id: 2002 })),
    );
    expect([e.code, e.rule]).toEqual(['forbidden', 'not-requester']);
    expect(await w.db.store.getRun(p.runId)).toMatchObject({
      state: 'waiting',
      waitKind: 'answer',
      answerTextId: null,
    });
  });

  it('refuses partial, repeated and out-of-range answers; nothing changes', async () => {
    const p = await parkedOnAnswer(w);
    const r = { recommended: true } as const;
    for (const answers of [
      [{ n: 1, ...r }],
      [
        { n: 1, ...r },
        { n: 2, ...r },
      ],
      [
        { n: 1, ...r },
        { n: 1, ...r },
        { n: 2, ...r },
      ],
      [
        { n: 1, ...r },
        { n: 2, ...r },
        { n: 4, ...r },
      ],
      [
        { n: 1, ...r },
        { n: 2, ...r },
        { n: 3, ...r },
        { n: 4, ...r },
      ],
    ]) {
      const e = await refusal(w.http.call('answer', { key: p.key, answers }, caller()));
      expect([e.code, e.rule]).toEqual(['invalid-input', 'answers-incomplete']);
    }
    expect(await w.db.store.getRun(p.runId)).toMatchObject({
      state: 'waiting',
      waitKind: 'answer',
      answerTextId: null,
    });
    expect((await logOf(w.db.store, p.item.id)).map((e) => e.event)).not.toContain('run.answered');
  });

  it('refuses an item with no run waiting on answers: a draft, a running run, a run waiting (accept)', async () => {
    const all = [{ n: 1, recommended: true as const }];
    const d = await drafted(w);
    const r = await running(w);
    const a = await parkedOnAccept(w);
    for (const key of [d.key, r.key, a.key]) {
      const e = await refusal(w.http.call('answer', { key, answers: all }, caller()));
      expect([e.code, e.rule]).toEqual(['conflict', 'not-waiting']);
    }
    expect((await refusal(w.http.call('answer', { key: 'ASF-99999', answers: all }, caller()))).code).toBe('not-found');
  });

  it('refuses a parked run past its 14 days', async () => {
    const p = await parkedOnAnswer(w);
    w.t.clock.advance(ANSWER_WAIT_EXPIRY_DAYS * DAY + 1);
    try {
      const all = QUESTIONS.map((_, i) => ({ n: i + 1, recommended: true as const }));
      const e = await refusal(w.http.call('answer', { key: p.key, answers: all }, caller()));
      expect(e.rule).toBe('not-waiting');
      expect((await w.db.store.getRun(p.runId))?.state).toBe('waiting');
    } finally {
      w.t.clock.advance(-(ANSWER_WAIT_EXPIRY_DAYS * DAY + 1));
    }
  });
});

describe.skipIf(!hasDatabase)('intake v0.3: accept of a changed version (invariant 22, §3.8)', () => {
  let w: World;
  beforeAll(async () => {
    w = await world('chg');
  });
  afterAll(() => closeWorld(w));

  it('MCP and Slack cannot accept it; the CLI accept of the newer version queues the same run', async () => {
    const p = await parkedOnAccept(w);
    const handovers = w.t.handover.calls.length;
    for (const door of ['mcp', 'slack'] as const) {
      const e = await refusal(w.http.call('accept', acceptInput(p.key, p.v2), caller(door)));
      expect([e.code, e.rule]).toEqual(['forbidden', 'door']);
    }
    // The old version is not the draft.
    expect((await refusal(w.http.call('accept', acceptInput(p.key, p.v1), caller()))).rule).toBe('stale-version');
    expect(await w.db.store.getRun(p.runId)).toMatchObject({ state: 'waiting', waitKind: 'accept', briefId: p.v1.id });
    expect((await w.db.store.getAcceptedBrief(p.item.id))?.id).toBe(p.v1.id);

    const out = await w.http.call('accept', acceptInput(p.key, p.v2), caller());
    expect(out).toEqual({ key: p.key, runId: p.runId, state: 'queued' });
    expect(await w.db.store.getRun(p.runId)).toMatchObject({ state: 'queued', briefId: p.v2.id, waitKind: null });
    expect(await w.db.store.listRuns({ workItemId: p.item.id })).toHaveLength(1);
    expect((await w.db.store.getWorkItem(p.item.id))?.state).toBe('queued');
    expect((await w.db.store.getBrief(p.v1.id))?.status).toBe('superseded');
    expect((await w.db.store.getAcceptedBrief(p.item.id))?.body.acceptance).toHaveLength(2);
    // Same run, same branch: no hand-over is asked for.
    expect(w.t.handover.calls).toHaveLength(handovers);
    expect(JSON.stringify(await logOf(w.db.store, p.item.id))).not.toContain(USER_TOKEN);
  });

  it('its row counts no open question: the accepted version’s are settled, and `adjust` refuses them', async () => {
    const p = await parkedOnAccept(w, ['Which one?']);
    const { rows } = await w.http.call('needsYou', {}, caller());
    expect(rows.find((x) => x.kind === 'brief' && x.key === p.key)).toMatchObject({ version: 2, questionCount: 0 });
  });

  it('an expired changed version cannot be accepted', async () => {
    const p = await parkedOnAccept(w);
    w.t.clock.advance(ACCEPT_WAIT_EXPIRY_DAYS * DAY + 1);
    try {
      expect((await refusal(w.http.call('accept', acceptInput(p.key, p.v2), caller()))).rule).toBe('expired');
      expect((await w.db.store.getRun(p.runId))?.state).toBe('waiting');
    } finally {
      w.t.clock.advance(-(ACCEPT_WAIT_EXPIRY_DAYS * DAY + 1));
    }
  });

  it('a running run (nothing waiting) has nothing to accept', async () => {
    const r = await running(w);
    expect((await refusal(w.http.call('accept', acceptInput(r.key, r.brief), caller()))).rule).toBe('stale-version');
  });
});

describe.skipIf(!hasDatabase)('intake v0.3: onboarding accept (§3.4 step 2)', () => {
  let w: World;
  beforeAll(async () => {
    w = await world('onb');
  });
  afterAll(() => closeWorld(w));

  const ESTIMATE: BriefBody = {
    route: 'onboard',
    title: 'Onboard shop',
    intent: 'Onboard the repository as app shop: 12 files, 3 commits.',
    acceptance: ['AGENTS.md describes how to build and test'],
    questions: [],
  };

  async function onboardItem(app: string, repo: Repo) {
    const now = w.t.clock.now();
    return w.db.store.createOnboardItem({
      app,
      repo,
      requesterId: OWNER.id,
      brief: ESTIMATE,
      sha256: briefSha256(ESTIMATE),
      expiresAt: new Date(now.getTime() + 14 * DAY),
      actor: 'service',
    });
  }

  it("queues the onboarding run at the new repo's protected head, with no hand-over; not from MCP or Slack", async () => {
    const shopRepo = fakeRepo();
    const { sha } = await w.forge.addRepo(shopRepo, { 'README.md': '# shop\n' });
    const { item, brief } = await onboardItem('shop', shopRepo);
    for (const door of ['mcp', 'slack'] as const) {
      expect((await refusal(w.http.call('accept', acceptInput(item.key, brief), caller(door)))).rule).toBe('door');
    }
    const handovers = w.t.handover.calls.length;
    const out = await w.http.call('accept', acceptInput(item.key, brief), caller());
    expect(out.state).toBe('queued');
    expect(await w.db.store.getRun(out.runId)).toMatchObject({
      app: 'shop',
      appCommit: sha,
      briefId: brief.id,
      branch: `factory/${item.key}-${out.runId}`,
    });
    expect(w.t.handover.calls).toHaveLength(handovers);
    const created = (await logOf(w.db.store, item.id)).find((e) => e.event === 'run.created');
    expect(created?.data).toMatchObject({ startFrom: 'base', sessionPr: null });
  });

  it('refuses a name the applied config already lists, and a repo outside the owner’s account', async () => {
    const taken = fakeRepo();
    await w.forge.addRepo(taken, { 'README.md': '# x\n' });
    const a = await onboardItem('my-app', taken);
    const e = await refusal(w.http.call('accept', acceptInput(a.item.key, a.brief), caller()));
    expect([e.code, e.rule]).toEqual(['conflict', 'app-exists']);

    const theirs = fakeRepo('someone');
    await w.forge.addRepo(theirs, { 'README.md': '# theirs\n' });
    w.forge.setInstallation(theirs, { ownerId: 777 });
    const b = await onboardItem('theirs', theirs);
    expect((await refusal(w.http.call('accept', acceptInput(b.item.key, b.brief), caller()))).rule).toBe(
      'repo-not-owned',
    );
    for (const id of [a.item.id, b.item.id]) {
      expect((await w.db.store.getWorkItem(id))?.state).toBe('triaged');
      expect(await w.db.store.listRuns({ workItemId: id })).toEqual([]);
    }
  });

  it('the hand-over covers an onboarding estimate', async () => {
    const repo = fakeRepo();
    await w.forge.addRepo(repo, { 'README.md': '# y\n' });
    const { item } = await onboardItem('shelf', repo);
    expect(await buildAcceptHandover(w.t.ctx, item.key)).toEqual({
      key: item.key,
      title: 'Onboard shop',
      route: 'onboard',
      criteria: 1,
      questions: 0,
      command: `factory accept ${item.key}`,
    });
  });
});

describe.skipIf(!hasDatabase)('intake v0.3: hand-over and needsYou rows', () => {
  let w: World;
  beforeAll(async () => {
    w = await world('rows');
  });
  afterAll(() => closeWorld(w));

  it('the hand-over: a masked title and counts for a first accept and a changed version; nothing to hand over after accept', async () => {
    const d = await drafted(w, { ...SPEC_BRIEF, title: 'Mail ops@example.com the export', questions: ['Which one?'] });
    const h = await buildAcceptHandover(w.t.ctx, d.key);
    expect(AcceptHandoverSchema.parse(h)).toEqual(h);
    expect(h).toMatchObject({
      key: d.key,
      route: 'spec',
      criteria: 1,
      questions: 1,
      command: `factory accept ${d.key}`,
    });
    expect(h.title).not.toContain('ops@example.com');

    const p = await parkedOnAccept(w);
    expect(await buildAcceptHandover(w.t.ctx, p.key)).toMatchObject({ key: p.key, criteria: 2 });
    await w.http.call('accept', acceptInput(p.key, p.v2), caller());
    expect((await refusal(buildAcceptHandover(w.t.ctx, p.key))).code).toBe('not-found');
    expect((await refusal(buildAcceptHandover(w.t.ctx, 'ASF-99999'))).code).toBe('not-found');
  });

  it('a parked run is a `question` row (key, count, expiry; never the text); a changed version is a `brief` row', async () => {
    const q = await parkedOnAnswer(w);
    const a = await parkedOnAccept(w);
    const out = await w.http.call('needsYou', {}, caller());
    const question = out.rows.find((r) => r.kind === 'question' && r.key === q.key);
    expect(question).toEqual({
      kind: 'question',
      id: `question:${q.runId}:3`,
      key: q.key,
      app: 'my-app',
      runId: q.runId,
      // Inbox reads: the item's title, so a list needs no `status` call per row.
      title: SPEC_BRIEF.title,
      count: 3,
      expiresAt: new Date(w.t.clock.now().getTime() + ANSWER_WAIT_EXPIRY_DAYS * DAY).toISOString(),
    });
    const text = JSON.stringify(out);
    for (const x of QUESTIONS) {
      expect(text).not.toContain(x.text);
      expect(text).not.toContain(x.recommended);
    }
    expect(out.rows.find((r) => r.kind === 'brief' && r.key === a.key)).toMatchObject({
      id: `brief:${a.key}:2`,
      version: 2,
      route: 'spec',
      acceptable: true,
      acceptanceCount: 2,
    });

    // Answered: the row is gone.
    const all = QUESTIONS.map((_, i) => ({ n: i + 1, recommended: true as const }));
    await w.http.call('answer', { key: q.key, answers: all }, caller());
    const after = await w.http.call('needsYou', {}, caller());
    expect(after.rows.some((r) => r.kind === 'question' && r.key === q.key)).toBe(false);
  });

  it('a parked run past its expiry needs nobody; another app filters it out', async () => {
    const q = await parkedOnAnswer(w);
    w.t.clock.advance(ANSWER_WAIT_EXPIRY_DAYS * DAY + 1);
    try {
      const out = await w.http.call('needsYou', {}, caller());
      expect(out.rows.some((r) => r.kind === 'question' && r.key === q.key)).toBe(false);
    } finally {
      w.t.clock.advance(-(ANSWER_WAIT_EXPIRY_DAYS * DAY + 1));
    }
    const mine = await w.http.call('needsYou', { app: 'my-app' }, caller());
    expect(mine.rows.some((r) => r.kind === 'question' && r.key === q.key)).toBe(true);
  });
});

describe.skipIf(!hasDatabase)('Inbox reads: blocked and level-wait rows in needsYou', () => {
  let w: World;
  beforeAll(async () => {
    w = await world('inbox');
  });
  afterAll(() => closeWorld(w));

  /** A running run whose build step ended, parked `waiting (blocked)` as `parkBlocked` does. */
  async function blocked(reason = 'no access to the deploy key', run?: Awaited<ReturnType<typeof running>>) {
    const r = run ?? (await running(w));
    const step = await w.db.store.startStep({
      runId: r.runId,
      workItemId: r.item.id,
      kind: 'build',
      mcpTokenHash: null,
      actor: 'service',
    });
    await w.db.store.finishStep(
      step.id,
      {
        state: 'ok',
        exitCode: 0,
        timedOut: false,
        turns: 1,
        reportedCostUsd: null,
        permissionDenials: 0,
        errorCode: null,
        wallMs: 1000,
      },
      'service',
    );
    await w.db.store.blockRun({
      runId: r.runId,
      stepId: step.id,
      step: 'build',
      kind: 'missing-access',
      maskedReason: reason,
      expiresAt: new Date(w.t.clock.now().getTime() + BLOCKED_WAIT_EXPIRY_DAYS * DAY),
      actor: 'service',
    });
    return r;
  }

  /** A running run whose accountable person lost Build, parked as `run/level.ts` does. */
  async function levelWait(run?: Awaited<ReturnType<typeof running>>) {
    const r = run ?? (await running(w));
    await w.db.store.moveRun(r.runId, {
      from: 'running',
      to: 'waiting',
      waitKind: 'level',
      expiresAt: new Date(w.t.clock.now().getTime() + LEVEL_WAIT_EXPIRY_DAYS * DAY),
      actor: 'service',
    });
    return r;
  }

  const rowOf = (out: { rows: { kind: string; key?: string | null }[] }, kind: string, key: string) =>
    out.rows.find((r) => r.kind === kind && r.key === key);

  it('a blocked run is a `blocked` row with its kind and expiry; its reason never on Slack', async () => {
    const b = await blocked();
    const expiresAt = new Date(w.t.clock.now().getTime() + BLOCKED_WAIT_EXPIRY_DAYS * DAY).toISOString();
    const out = await w.http.call('needsYou', {}, caller());
    const row = rowOf(out, 'blocked', b.key);
    expect(row).toEqual({
      kind: 'blocked',
      id: `blocked:${b.runId}`,
      key: b.key,
      app: 'my-app',
      runId: b.runId,
      title: SPEC_BRIEF.title,
      blocker: { kind: 'missing-access', reason: 'no access to the deploy key' },
      expiresAt,
    });
    expect(NeedsYouRowSchema.parse(row)).toEqual(row);
    for (const door of ['console', 'mcp'] as const) {
      const r = rowOf(await w.http.call('needsYou', {}, caller(door)), 'blocked', b.key);
      expect(r, door).toMatchObject({ blocker: { reason: 'no access to the deploy key' } });
    }
    const slack = await w.http.call('needsYou', {}, caller('slack'));
    expect(rowOf(slack, 'blocked', b.key)).toMatchObject({ blocker: { kind: 'missing-access' } });
    expect(JSON.stringify(slack)).not.toContain('deploy key');

    // Killed: the row is gone.
    await w.db.store.moveRun(b.runId, {
      from: 'waiting',
      to: 'cancelled',
      reason: 'killed',
      actor: 'service',
      item: { from: 'running', to: 'cancelled' },
    });
    expect(rowOf(await w.http.call('needsYou', {}, caller()), 'blocked', b.key)).toBeUndefined();
  });

  it('a run that lost its level is a `level-wait` row with the level needed; it leaves when the level is back', async () => {
    const l = await levelWait();
    const out = await w.http.call('needsYou', { app: 'my-app' }, caller());
    expect(rowOf(out, 'level-wait', l.key)).toEqual({
      kind: 'level-wait',
      id: `level-wait:${l.runId}`,
      key: l.key,
      app: 'my-app',
      runId: l.runId,
      title: SPEC_BRIEF.title,
      levelNeeded: 'build',
      expiresAt: new Date(w.t.clock.now().getTime() + LEVEL_WAIT_EXPIRY_DAYS * DAY).toISOString(),
    });
    // Decision 103: with GitHub roles on the run needs `triage`, shown as Propose.
    const before = w.t.state.config;
    if (!before) throw new Error('no config');
    w.t.state.config = { ...before, policy: { ...before.policy, access: { fromGitHub: true } } };
    try {
      const on = await w.http.call('needsYou', { app: 'my-app' }, caller());
      expect(rowOf(on, 'level-wait', l.key)).toMatchObject({ levelNeeded: 'propose' });
    } finally {
      w.t.state.config = before;
    }
    // The level is back: the run is queued again.
    await w.db.store.moveRun(l.runId, { from: 'waiting', to: 'queued', actor: 'service' });
    expect(rowOf(await w.http.call('needsYou', {}, caller()), 'level-wait', l.key)).toBeUndefined();
  });

  /**
   * An agent item, raised from another run (the raise module's path), checked, triaged and accepted
   * by the owner on the CLI: its own run is `running`.
   */
  async function runningAgentItem(isPrivate: boolean) {
    const from = await running(w);
    raises += 1;
    const r = await w.db.store.admitRaise({
      runId: from.runId,
      raisedBy: 'core:implementer',
      raise: prepareRaise({
        app: 'my-app',
        title: 'Raised by an agent',
        text: 'The export drops the header row.',
        dedupeKey: `inbox-private-${raises}`,
        private: isPrivate,
        evidence: { kind: 'command', script: 'npm test' },
      }),
      facts: { toolAllowed: true, appAllowed: true, hiddenText: false, caps: { perDay: 100, open: 100 } },
      now: w.t.clock.now(),
      decide: () => ({ kind: 'new', regressionOf: null }),
    });
    if (!('admitted' in r)) throw new Error(`raise refused: ${r.refused}`);
    await w.db.store.setEvidence(r.itemId, 'checked');
    const raised = await w.db.store.getWorkItem(r.itemId);
    if (!raised) throw new Error('no raised item');
    w.t.steps.push({ result: { ok: true, turns: 1, permissionDenials: 0, structured: SPEC_BRIEF } });
    expect(await triageNext(w.t.ctx)).toBe(raised.key);
    const brief = await w.db.store.getLatestBrief(raised.id);
    if (!brief) throw new Error('no draft');
    const { runId } = await w.http.call('accept', acceptInput(raised.key, brief), caller());
    await w.db.store.moveRun(runId, {
      from: 'queued',
      to: 'running',
      actor: 'service',
      item: { from: 'queued', to: 'running' },
    });
    const item = await w.db.store.getWorkItem(raised.id);
    if (!item) throw new Error('no item');
    return { key: item.key, item, brief, runId };
  }
  let raises = 0;

  it('a private agent item’s title only on the CLI and the console (`status`’s rule); a public one everywhere', async () => {
    const q = await runningAgentItem(true);
    await w.db.store.parkRun({
      runId: q.runId,
      wait: { kind: 'answer', maskedQuestionsJson: JSON.stringify(QUESTIONS), count: QUESTIONS.length },
      expiresAt: new Date(w.t.clock.now().getTime() + ANSWER_WAIT_EXPIRY_DAYS * DAY),
      actor: 'service',
    });
    const b = await blocked(undefined, await runningAgentItem(true));
    const l = await levelWait(await runningAgentItem(true));
    const pub = await blocked(undefined, await runningAgentItem(false));
    const rows = [
      ['question', q.key],
      ['blocked', b.key],
      ['level-wait', l.key],
    ] as const;
    for (const door of ['cli', 'console'] as const) {
      const out = await w.http.call('needsYou', {}, caller(door));
      for (const [kind, key] of rows) {
        expect(rowOf(out, kind, key), `${door} ${kind}`).toMatchObject({ title: SPEC_BRIEF.title });
      }
    }
    for (const door of ['mcp', 'slack'] as const) {
      const out = await w.http.call('needsYou', {}, caller(door));
      for (const [kind, key] of rows) {
        const row = rowOf(out, kind, key);
        expect(row, `${door} ${kind}`).toBeDefined();
        expect(row, `${door} ${kind}`).not.toHaveProperty('title');
        expect(NeedsYouRowSchema.parse(row)).toEqual(row);
      }
      expect(rowOf(out, 'blocked', pub.key), door).toMatchObject({ title: SPEC_BRIEF.title });
    }
  });

  it('past its expiry a parked run needs nobody (the sweep ends it)', async () => {
    const b = await blocked('stuck on a rule');
    const l = await levelWait();
    w.t.clock.advance(BLOCKED_WAIT_EXPIRY_DAYS * DAY + 1);
    try {
      const out = await w.http.call('needsYou', {}, caller());
      expect(rowOf(out, 'blocked', b.key)).toBeUndefined();
      expect(rowOf(out, 'level-wait', l.key)).toBeUndefined();
      expect(out.forgeUnavailable).toBe(false);
    } finally {
      w.t.clock.advance(-(BLOCKED_WAIT_EXPIRY_DAYS * DAY + 1));
    }
  });
});

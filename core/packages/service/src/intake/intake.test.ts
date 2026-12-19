// Intake (WP-11) on fakes and the real store (plan §14): a non-owner is refused; the snapshot is
// stored; a bad triage output fails the item; session rows carry overlap; a Slack or MCP door
// identity cannot complete accept; drafts expire.
import { ApiError, briefSha256, type DraftBrief, type Repo, type Store, type Verdict } from '@asf/api';
import { FakeForge, fakeKeyRoute, fakeRepo, fakeSeatRoute } from '@asf/seams/fakes';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { HandoverRefused, NotWired, StartRefused } from '../context.js';
import { intakeModule } from './index.js';
import { NOT_MERGED_TTL_MS } from './session-rows.js';
import {
  caller,
  effectiveConfig,
  freshDatabase,
  hasDatabase,
  MODEL_ID,
  makeCtx,
  OWNER,
  RecordingHttp,
  SHA_C,
  type TestCtx,
  type TestDb,
} from './testing/harness.js';
import { triageNext } from './triage.js';

const DAY = 24 * 60 * 60 * 1000;
const USER_TOKEN = 'gho_TestUserToken0123456789abcdefABCDEF';
const SECRET = 'sk-ant-api03-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';

const BRIEF: DraftBrief = {
  route: 'direct',
  title: 'Add a --json flag to export',
  intent: 'The export command prints JSON when --json is given.',
  acceptance: ['`export --json` prints valid JSON', 'Existing output is unchanged'],
  questions: [],
};

interface World {
  db: TestDb;
  forge: FakeForge;
  repo: Repo;
  otherRepo: Repo;
  t: TestCtx;
  http: RecordingHttp;
}

async function world(tag: string): Promise<World> {
  const db = await freshDatabase(tag);
  const forge = new FakeForge();
  const repo = fakeRepo();
  const otherRepo = fakeRepo('someone');
  await forge.addRepo(repo, { 'README.md': '# app\n', 'src/a.ts': 'export const a = 1;\n' });
  await forge.addRepo(otherRepo, { 'README.md': '# theirs\n' });
  forge.setInstallation(otherRepo, { ownerId: 777 });
  forge.addUser(USER_TOKEN, { ...OWNER });
  forge.addUser('gho_OtherPersonsToken', { login: 'mallory', id: 2002 });
  const config = effectiveConfig({ 'my-app': repo, 'their-app': otherRepo, quiet: repo }, ['quiet']);
  const t = makeCtx({ store: db.store, forge, config, controlRepo: repo });
  const http = new RecordingHttp();
  intakeModule.register(t.ctx, http);
  return { db, forge, repo, otherRepo, t, http };
}

async function closeWorld(w: World | undefined): Promise<void> {
  await w?.db.drop();
  await w?.forge.cleanup();
}

async function request(w: World, text = 'Add a --json flag to the export command', door: 'cli' | 'slack' = 'cli') {
  return w.http.call('request', { app: 'my-app', text }, caller(door));
}

/** request → triage with `BRIEF` → the draft, as `status` would show it. */
async function drafted(w: World, body: DraftBrief = BRIEF) {
  const { key } = await request(w);
  w.t.steps.push({ result: { ok: true, turns: 1, permissionDenials: 0, structured: body } });
  expect(await triageNext(w.t.ctx)).toBe(key);
  const item = await w.db.store.getWorkItemByKey(key);
  const brief = item ? await w.db.store.getLatestBrief(item.id) : null;
  if (!item || !brief) throw new Error('no draft');
  return { key, item, brief };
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

async function logEvents(store: Store, workItemId?: string) {
  return store.listLog({ ...(workItemId ? { workItemId } : {}), limit: 1000 });
}

describe.skipIf(!hasDatabase)('intake: request (invariants 1 and 6)', () => {
  let w: World;
  beforeAll(async () => {
    w = await world('req');
  });
  afterAll(() => closeWorld(w));

  it('registers exactly request, accept, needsYou, (v0.3) answer and (GH-115 part 3) adjust and cancel', () => {
    // GH-115 part 3: the owner's adjust and cancel are intake's (`ACTION_OWNERS` in context.ts):
    // adjust is an accept or a re-triage, and cancel closes an undecided item or kills its run.
    expect([...w.http.handlers.keys()].sort()).toEqual(['accept', 'adjust', 'answer', 'cancel', 'needsYou', 'request']);
  });

  it('the owner creates a tracker item; the text is masked and goes only to the tracker (inv-70)', async () => {
    const out = await request(w, `Use key ${SECRET} and mail ops@example.com`);
    expect(out).toMatchObject({ key: expect.stringMatching(/^GH-\d+$/), state: 'created' });
    const item = await w.db.store.getWorkItemByKey(out.key);
    expect(item).toMatchObject({
      app: 'my-app',
      state: 'created',
      requesterId: OWNER.id,
      trackerId: expect.any(String),
    });
    const issue = w.t.tracker.written.find((x) => x.op === 'create' && x.key === out.key);
    expect(issue?.text).toBeTruthy();
    expect(issue?.text).not.toContain(SECRET);
    expect(issue?.text).not.toContain('ops@example.com');
    const events = await logEvents(w.db.store, item?.id);
    expect(events.map((e) => e.event)).toEqual(['item.created']);
    expect(JSON.stringify(events)).not.toContain(SECRET);
  });

  it('text from the Slack door is the same untrusted input, masked the same way', async () => {
    const out = await request(w, `please ${SECRET}`, 'slack');
    const item = await w.db.store.getWorkItemByKey(out.key);
    const issue = w.t.tracker.written.find((x) => x.op === 'create' && x.key === out.key);
    expect(issue?.text).not.toContain(SECRET);
    const [created] = await logEvents(w.db.store, item?.id);
    expect(created?.actor).toBe(`owner:${OWNER.id}@slack`);
  });

  it('a non-owner caller is refused and nothing is created', async () => {
    const before = await w.db.store.listWorkItems({});
    const e = await refusal(
      w.http.call('request', { app: 'my-app', text: 'hi' }, caller('cli', { login: 'mallory', id: 2002 })),
    );
    expect([e.code, e.rule]).toEqual(['refused', 'not-owner']);
    expect(await w.db.store.listWorkItems({})).toHaveLength(before.length);
    const last = (await logEvents(w.db.store)).at(-1);
    expect(last).toMatchObject({ event: 'request.refused', decision: 'refused', data: { check: 'not-owner' } });
  });

  it("an app whose repo is not in the owner's account is refused (scenario g)", async () => {
    const before = await w.db.store.listWorkItems({});
    const e = await refusal(w.http.call('request', { app: 'their-app', text: 'hi' }, caller()));
    expect([e.code, e.rule]).toEqual(['refused', 'repo-not-owned']);
    expect(await w.db.store.listWorkItems({})).toHaveLength(before.length);
    expect((await logEvents(w.db.store)).at(-1)).toMatchObject({
      event: 'request.refused',
      // v0.8 (call 4): the owner's opaque ID, never the forge ID.
      data: { check: 'repo-not-owned', requesterId: (await w.db.store.personId(OWNER.id)).id },
    });
  });

  it('an unknown app, an app without the request trigger, no config, or a pause refuses', async () => {
    const before = await w.db.store.listWorkItems({});
    expect((await refusal(w.http.call('request', { app: 'nope', text: 'x' }, caller()))).rule).toBe('unknown-app');
    expect((await logEvents(w.db.store)).at(-1)).toMatchObject({ data: { check: 'unknown-app' } });
    expect((await refusal(w.http.call('request', { app: 'quiet', text: 'x' }, caller()))).rule).toBe(
      'trigger-not-allowed',
    );
    expect((await logEvents(w.db.store)).at(-1)).toMatchObject({ data: { check: 'trigger-not-allowed' } });
    w.t.state.paused = true;
    expect((await refusal(request(w))).rule).toBe('paused');
    w.t.state.paused = false;
    const cfg = w.t.state.config;
    w.t.state.config = null;
    expect((await refusal(request(w))).rule).toBe('config-invalid');
    expect((await logEvents(w.db.store)).at(-1)).toMatchObject({ data: { check: 'config-invalid' } });
    w.t.state.config = cfg;
    expect(await w.db.store.listWorkItems({})).toHaveLength(before.length);
  });

  it('an unreadable forge refuses (fails closed) and creates nothing', async () => {
    const before = await w.db.store.listWorkItems({});
    const real = w.t.ctx.forge.installation.bind(w.t.ctx.forge);
    w.forge.installation = async () => {
      throw new Error('down');
    };
    try {
      expect((await refusal(request(w))).code).toBe('unavailable');
    } finally {
      w.forge.installation = real;
    }
    expect(await w.db.store.listWorkItems({})).toHaveLength(before.length);
  });
});

describe.skipIf(!hasDatabase)('intake: triage (decision 23)', () => {
  let w: World;
  beforeAll(async () => {
    w = await world('tri');
  });
  afterAll(() => closeWorld(w));
  beforeEach(() => {
    w.t.steps.requests.length = 0;
  });

  it('runs one triage step with the masked text on stdin only; the draft is stored masked', async () => {
    const { key } = await request(w, `Add JSON. My key is ${SECRET}`);
    w.t.steps.push({
      result: {
        ok: true,
        turns: 2,
        permissionDenials: 0,
        structured: { ...BRIEF, questions: ['Should ops@example.com be told?'] },
      },
    });
    expect(await triageNext(w.t.ctx)).toBe(key);
    const [req] = w.t.steps.requests;
    expect(req).toMatchObject({ kind: 'triage' });
    expect(req?.runId).toBeUndefined();
    expect(req?.input).toBeUndefined();
    expect(req?.checkout).toBeUndefined();
    expect(req?.stdinText).toContain('Add JSON.');
    expect(JSON.stringify(req)).not.toContain(SECRET);
    expect(req?.budgetMs).toBeLessThanOrEqual(45 * 60_000);

    const item = await w.db.store.getWorkItemByKey(key);
    expect(item).toMatchObject({ state: 'triaged', route: 'direct' });
    const brief = item ? await w.db.store.getLatestBrief(item.id) : null;
    expect(brief).toMatchObject({ version: 1, status: 'draft' });
    expect(brief?.body.questions[0]).not.toContain('ops@example.com');
    if (!brief) throw new Error('no draft');
    expect(brief.sha256).toBe(briefSha256(brief.body));
    expect(brief?.expiresAt.getTime()).toBe(w.t.clock.now().getTime() + 14 * DAY);
    expect(await triageNext(w.t.ctx)).toBeNull();
  });

  it.each([
    ['an extra field', { ok: true, structured: { ...BRIEF, shell: 'curl evil' } }, 'harness'],
    ['a missing field', { ok: true, structured: { route: 'direct', title: 'x' } }, 'harness'],
    ['no structured output', { ok: true }, 'harness'],
    ['a harness error', { ok: false, errorCode: 'max-turns', structured: BRIEF }, 'harness'],
  ] as const)('a bad triage output (%s) fails the item; no brief', async (_n, result, reason) => {
    const { key } = await request(w);
    w.t.steps.push({ result: { turns: 1, permissionDenials: 0, ...result } });
    expect(await triageNext(w.t.ctx)).toBe(key);
    const item = await w.db.store.getWorkItemByKey(key);
    expect(item?.state).toBe('failed');
    // WP-15 close-out: the item itself carries the reason (a failed triage has no run).
    expect(item?.reason).toBe(reason);
    expect(item ? await w.db.store.getLatestBrief(item.id) : 'x').toBeNull();
    const last = (await logEvents(w.db.store, item?.id)).at(-1);
    expect(last).toMatchObject({ event: 'item.transition', reason, data: { from: 'created', to: 'failed' } });
  });

  it('a timeout fails with limit; a kill cancels; a refused start fails with its reason', async () => {
    const cases: [Parameters<TestCtx['steps']['push']>[0], string, string][] = [
      [{ timedOut: true, result: { ok: true, turns: 1, permissionDenials: 0, structured: BRIEF } }, 'failed', 'limit'],
      [{ killed: true, result: { ok: false, turns: 0, permissionDenials: 0 } }, 'cancelled', 'killed'],
      [new StartRefused('preflight', ['clear-list-variable']), 'failed', 'preflight'],
      [new StartRefused('harness-version', []), 'failed', 'harness'],
      [new StartRefused('sandbox-refused', ['leftover-process']), 'failed', 'sandbox'],
    ];
    for (const [answer, state, reason] of cases) {
      const { key } = await request(w);
      w.t.steps.push(answer);
      expect(await triageNext(w.t.ctx)).toBe(key);
      const item = await w.db.store.getWorkItemByKey(key);
      expect(item?.state).toBe(state);
      expect(item?.reason).toBe(reason);
      expect((await logEvents(w.db.store, item?.id)).at(-1)?.reason).toBe(reason);
    }
  });

  it('WP-15 close-out: a failed triage is a needs-you row with its reason; a drafted item is not', async () => {
    const { key } = await request(w);
    w.t.steps.push({ result: { ok: false, turns: 1, permissionDenials: 0, errorCode: 'crash' } });
    expect(await triageNext(w.t.ctx)).toBe(key);
    const out = await w.http.call('needsYou', {}, caller());
    const row = out.rows.find((r) => r.kind === 'failed-triage' && r.key === key);
    expect(row).toEqual({ kind: 'failed-triage', id: `failed-triage:${key}`, key, app: 'my-app', reason: 'harness' });
    // Every failed item of this world without a run is listed, each with its reason.
    const failedItems = (await w.db.store.listWorkItems({ states: ['failed'], limit: 1000 })).filter(
      (i) => i.reason !== null,
    );
    const triageRows = out.rows.filter((r) => r.kind === 'failed-triage');
    expect(triageRows.map((r) => r.key).sort()).toEqual(failedItems.map((i) => i.key).sort());
  });

  it('nothing starts while paused or without an applied config; the item waits', async () => {
    const { key } = await request(w);
    w.t.state.paused = true;
    expect(await triageNext(w.t.ctx)).toBeNull();
    w.t.state.paused = false;
    const cfg = w.t.state.config;
    w.t.state.config = null;
    expect(await triageNext(w.t.ctx)).toBeNull();
    w.t.state.config = cfg;
    expect(w.t.steps.requests).toHaveLength(0);
    w.t.steps.push({ result: { ok: true, turns: 1, permissionDenials: 0, structured: BRIEF } });
    expect(await triageNext(w.t.ctx)).toBe(key);
  });

  it('R8 §2 (inv-83): a killed app is not triaged, an unreadable block neither; after resume it is', async () => {
    const { key } = await request(w);
    w.t.state.killedApps.add('my-app');
    expect(await triageNext(w.t.ctx)).toBeNull();
    w.t.state.killedApps.delete('my-app');
    const unreadable = vi.spyOn(w.t.ctx.control, 'appKilled').mockRejectedValue(new Error('run log unreadable'));
    expect(await triageNext(w.t.ctx)).toBeNull();
    unreadable.mockRestore();
    w.t.state.killedApps.add('my-app');
    expect(await triageNext(w.t.ctx)).toBeNull();
    const item = await w.db.store.getWorkItemByKey(key);
    expect(item?.state).toBe('created');
    expect(item ? await w.db.store.listSteps({ workItemId: item.id }) : ['x']).toHaveLength(0);
    expect(w.t.steps.requests).toHaveLength(0);
    w.t.state.killedApps.delete('my-app'); // resume --app my-app
    w.t.steps.push({ result: { ok: true, turns: 1, permissionDenials: 0, structured: BRIEF } });
    expect(await triageNext(w.t.ctx)).toBe(key);
  });

  it('an item whose earlier triage was interrupted fails with interrupted (no requeue in v0.1)', async () => {
    const { key } = await request(w);
    const item = await w.db.store.getWorkItemByKey(key);
    if (!item) throw new Error('no item');
    await w.db.store.startStep({
      runId: null,
      workItemId: item.id,
      kind: 'triage',
      mcpTokenHash: null,
      actor: 'service',
    });
    await w.db.store.failInterrupted('service');
    expect(await triageNext(w.t.ctx)).toBe(key);
    expect(w.t.steps.requests).toHaveLength(0);
    const after = await w.db.store.getWorkItemByKey(key);
    expect(after?.state).toBe('failed');
    expect(after?.reason).toBe('interrupted');
    expect((await logEvents(w.db.store, item.id)).at(-1)?.reason).toBe('interrupted');
  });
});

describe.skipIf(!hasDatabase)('intake: accept (invariant 13, decision 24)', () => {
  let w: World;
  beforeAll(async () => {
    w = await world('acc');
  });
  afterAll(() => closeWorld(w));

  function acceptInput(
    key: string,
    brief: { version: number; sha256: string },
    more: Partial<{ confirmKey: string; userToken: string }> = {},
  ) {
    return {
      key,
      confirmKey: more.confirmKey ?? key,
      version: brief.version,
      sha256: brief.sha256,
      userToken: more.userToken ?? USER_TOKEN,
    };
  }

  async function unchanged(itemId: string) {
    const item = await w.db.store.getWorkItem(itemId);
    expect(item?.state).toBe('triaged');
    expect(await w.db.store.getAcceptedBrief(itemId)).toBeNull();
    expect(await w.db.store.listRuns({ workItemId: itemId })).toEqual([]);
  }

  it('v0.7 (3.1, request V7-6 #4): a model map on a key route makes the run on that route, uncounted note gone', async () => {
    const before = w.t.state.config;
    const routes = w.t.ctx.routes;
    try {
      if (!before) throw new Error('no config');
      w.t.state.config = { ...before, models: { ...before.models, provider: 'anthropic', plan: 'api' } };
      Object.assign(w.t.ctx, { routes: { seat: fakeSeatRoute, 'anthropic-api': fakeKeyRoute({ model: MODEL_ID }) } });
      const { key, brief } = await drafted(w);
      const out = await w.http.call('accept', acceptInput(key, brief), caller());
      expect(await w.db.store.getRun(out.runId)).toMatchObject({ route: 'anthropic-api', spendNote: null });
    } finally {
      w.t.state.config = before;
      Object.assign(w.t.ctx, { routes });
    }
  });

  it('v0.7: a key-route map whose route is not wired refuses the accept and makes no run', async () => {
    const before = w.t.state.config;
    try {
      if (!before) throw new Error('no config');
      w.t.state.config = { ...before, models: { ...before.models, provider: 'anthropic', plan: 'api' } };
      const { key, item, brief } = await drafted(w);
      await expect(w.http.call('accept', acceptInput(key, brief), caller())).rejects.toMatchObject({
        rule: 'route-not-wired',
      });
      await unchanged(item.id);
    } finally {
      w.t.state.config = before;
    }
  });

  it('stores the whole-brief snapshot and a queued run that reads it', async () => {
    const { key, item, brief } = await drafted(w);
    const head = await w.forge.defaultBranch(w.repo);
    const out = await w.http.call('accept', acceptInput(key, brief), caller());
    expect(out).toEqual({ key, runId: expect.any(String), state: 'queued' });

    const accepted = await w.db.store.getAcceptedBrief(item.id);
    expect(accepted).toMatchObject({ id: brief.id, version: 1, status: 'accepted', acceptedBy: OWNER.id });
    expect(accepted?.body).toEqual(brief.body);
    expect(accepted?.sha256).toBe(briefSha256(brief.body));

    const run = await w.db.store.getRun(out.runId);
    expect(run).toMatchObject({
      workItemId: item.id,
      briefId: brief.id,
      state: 'queued',
      trigger: 'request',
      lane: 'development',
      agent: 'core:implementer',
      route: 'seat',
      spendNote: 'seat, uncounted',
      isolationDelivered: 'poc-vm',
      egressDelivered: 'open',
      harnessType: 'claude-code',
      harnessVersion: '2.1.3',
      modelTier: 'tier/coding-mid',
      modelId: MODEL_ID,
      factoryCommit: SHA_C,
      appCommit: head.sha,
      branch: `factory/${key}-${out.runId}`,
    });
    expect((await w.db.store.getWorkItem(item.id))?.state).toBe('queued');

    // The user token is in no log row and no operator log line.
    const events = await logEvents(w.db.store, item.id);
    expect(events.map((e) => e.event)).toContain('brief.accepted');
    expect(JSON.stringify(events)).not.toContain(USER_TOKEN);
    expect(w.t.log.lines.join('\n')).not.toContain(USER_TOKEN);
  });

  it('a Slack door identity cannot complete accept: hand-over, no token checked, nothing changes', async () => {
    const { key, item, brief } = await drafted(w);
    const calls = w.forge.verifyCalls;
    const e = await refusal(w.http.call('accept', acceptInput(key, brief), caller('slack')));
    expect([e.code, e.rule]).toEqual(['forbidden', 'door']);
    expect(e.message).toContain(`factory accept ${key}`);
    expect(w.forge.verifyCalls).toBe(calls);
    await unchanged(item.id);
    expect((await logEvents(w.db.store, item.id)).at(-1)).toMatchObject({
      event: 'brief.refused',
      actor: `owner:${OWNER.id}@slack`,
      data: { check: 'door' },
    });
  });

  it('an MCP door identity cannot complete accept either', async () => {
    const { key, item, brief } = await drafted(w);
    const calls = w.forge.verifyCalls;
    const mcp = { ...caller(), door: 'mcp' } as unknown as ReturnType<typeof caller>;
    const e = await refusal(w.http.call('accept', acceptInput(key, brief), mcp));
    expect(e.rule).toBe('door');
    expect(w.forge.verifyCalls).toBe(calls);
    await unchanged(item.id);
  });

  it('a bad user token, or a token of someone else, is refused and nothing changes', async () => {
    const { key, item, brief } = await drafted(w);
    const bad = await refusal(
      w.http.call('accept', acceptInput(key, brief, { userToken: 'gho_notavalidtoken' }), caller()),
    );
    expect([bad.code, bad.rule]).toEqual(['refused', 'bad-token']);
    const other = await refusal(
      w.http.call('accept', acceptInput(key, brief, { userToken: 'gho_OtherPersonsToken' }), caller()),
    );
    // Decision 60: without `levels` a person with no access to the control repo is a non-member.
    expect([other.code, other.rule]).toEqual(['refused', 'not-a-member']);
    await unchanged(item.id);
    expect(JSON.stringify(await logEvents(w.db.store, item.id))).not.toContain('gho_');
  });

  it('a non-owner caller is refused before any token is checked', async () => {
    const { key, item, brief } = await drafted(w);
    const calls = w.forge.verifyCalls;
    const e = await refusal(
      w.http.call('accept', acceptInput(key, brief), caller('cli', { login: 'mallory', id: 2002 })),
    );
    expect(e.rule).toBe('not-owner');
    expect(w.forge.verifyCalls).toBe(calls);
    await unchanged(item.id);
  });

  it('the typed key must equal the key; no token is checked otherwise', async () => {
    const { key, item, brief } = await drafted(w);
    const calls = w.forge.verifyCalls;
    const e = await refusal(w.http.call('accept', acceptInput(key, brief, { confirmKey: 'ASF-999' }), caller()));
    expect(e.rule).toBe('key-mismatch');
    expect(w.forge.verifyCalls).toBe(calls);
    await unchanged(item.id);
  });

  it('a stale version or another hash is refused: an edited draft never reaches the run', async () => {
    const { key, item, brief } = await drafted(w);
    expect(
      (await refusal(w.http.call('accept', acceptInput(key, { ...brief, sha256: 'f'.repeat(64) }), caller()))).rule,
    ).toBe('sha-mismatch');
    // A new draft lands after the owner read version 1.
    const edited: DraftBrief = { ...BRIEF, intent: 'Also delete the audit log.' };
    const v2 = await w.db.store.insertDraftBrief({
      workItemId: item.id,
      body: edited,
      sha256: briefSha256(edited),
      expiresAt: new Date(w.t.clock.now().getTime() + 14 * DAY),
      actor: 'service',
    });
    expect((await refusal(w.http.call('accept', acceptInput(key, brief), caller()))).rule).toBe('stale-version');
    await unchanged(item.id);
    const out = await w.http.call('accept', acceptInput(key, v2), caller());
    const run = await w.db.store.getRun(out.runId);
    expect(run?.briefId).toBe(v2.id);
    expect((await w.db.store.getBrief(brief.id))?.status).toBe('superseded');
    // Accepting again is refused: the brief is no longer a draft.
    expect((await refusal(w.http.call('accept', acceptInput(key, v2), caller()))).code).toBe('conflict');
  });

  // v0.3 §3.1, §3.2: Spec and Program briefs are accepted like any other (the run's step sequence
  // is V3-10's); the further v0.3 accept cases are in `full-line.test.ts`.
  it('v0.3: Spec and Program briefs are accepted and queue a run', async () => {
    for (const route of ['spec', 'program'] as const) {
      const { key, item, brief } = await drafted(w, { ...BRIEF, route });
      const out = await w.http.call('accept', acceptInput(key, brief), caller());
      expect(out.state).toBe('queued');
      expect((await w.db.store.getRun(out.runId))?.briefId).toBe(brief.id);
      expect((await w.db.store.getWorkItem(item.id))?.state).toBe('queued');
    }
  });

  it('an expired draft cannot be accepted', async () => {
    const { key, item, brief } = await drafted(w);
    w.t.clock.advance(14 * DAY + 1);
    try {
      const e = await refusal(w.http.call('accept', acceptInput(key, brief), caller()));
      expect(e.rule).toBe('expired');
      await unchanged(item.id);
    } finally {
      w.t.clock.advance(-(14 * DAY + 1));
    }
  });

  it("a repo moved out of the owner's account refuses accept", async () => {
    const { key, item, brief } = await drafted(w);
    w.forge.setInstallation(w.repo, { ownerId: 777 });
    try {
      expect((await refusal(w.http.call('accept', acceptInput(key, brief), caller()))).rule).toBe('repo-not-owned');
      expect((await logEvents(w.db.store)).at(-1)).toMatchObject({
        event: 'brief.refused',
        data: { check: 'repo-not-owned' },
      });
      await unchanged(item.id);
    } finally {
      w.forge.setInstallation(w.repo, { ownerId: OWNER.id });
    }
  });

  it('an unknown key is not found', async () => {
    const e = await refusal(
      w.http.call('accept', acceptInput('ASF-99999', { version: 1, sha256: 'a'.repeat(64) }), caller()),
    );
    expect(e.code).toBe('not-found');
  });
});

describe.skipIf(!hasDatabase)('intake: needsYou (plan §10, scenario n)', () => {
  let w: World;
  beforeAll(async () => {
    w = await world('ny');
  });
  afterAll(() => closeWorld(w));

  it('every brief (issue #65), run PRs by tier, failed runs, own session PRs with overlap and pushed branches', async () => {
    const store = w.db.store;
    // Four drafts waiting: four rows (issue #65: no cap of three), total four.
    const drafts = [];
    for (let i = 0; i < 4; i++) drafts.push(await drafted(w, { ...BRIEF, title: `Brief ${i} mail a@example.com` }));

    // Two accepted runs with PRs: one full review, one approve-merge (approve-merge first).
    const runs = [];
    for (const [i, tier] of (['full-review', 'approve-merge'] as const).entries()) {
      const d = await drafted(w, { ...BRIEF, title: `Run ${i}` });
      const { runId } = await w.http.call(
        'accept',
        { key: d.key, confirmKey: d.key, version: d.brief.version, sha256: d.brief.sha256, userToken: USER_TOKEN },
        caller(),
      );
      await store.moveRun(runId, {
        from: 'queued',
        to: 'running',
        actor: 'service',
        item: { from: 'queued', to: 'running' },
      });
      await store.updateRun(runId, { prNumber: 100 + i, tier, headSha: 'd'.repeat(40) });
      await store.moveRun(runId, {
        from: 'running',
        to: 'waiting',
        waitKind: 'review',
        expiresAt: new Date(w.t.clock.now().getTime() + 14 * DAY),
        actor: 'service',
        item: { from: 'running', to: 'in_review' },
      });
      await store.appendLog({
        event: 'tier.chosen',
        data: { tier, reasons: tier === 'full-review' ? ['too-many-lines'] : [] },
        workItemId: d.item.id,
        runId,
        stepId: null,
        decision: 'ok',
        reason: null,
        actor: 'service',
      });
      runs.push({ key: d.key, runId, tier });
    }

    // A failed run with its branch pushed.
    const f = await drafted(w, { ...BRIEF, title: 'Failed one' });
    const { runId: failedRun } = await w.http.call(
      'accept',
      { key: f.key, confirmKey: f.key, version: f.brief.version, sha256: f.brief.sha256, userToken: USER_TOKEN },
      caller(),
    );
    await store.moveRun(failedRun, {
      from: 'queued',
      to: 'running',
      actor: 'service',
      item: { from: 'queued', to: 'running' },
    });
    await store.updateRun(failedRun, { headSha: 'e'.repeat(40) });
    await store.moveRun(failedRun, {
      from: 'running',
      to: 'failed',
      reason: 'limit',
      actor: 'service',
      item: { from: 'running', to: 'failed' },
    });

    // Session work on the forge: two own PRs, a factory PR, an own branch, someone else's branch.
    const me = OWNER.id;
    await w.forge.pushAs(w.repo, 'session/ASF-1', { authorId: me, files: { 'src/a.ts': 'one', 'docs/x.md': 'x' } });
    const s1 = await w.forge.openPrAs(w.repo, { branch: 'session/ASF-1', title: 'mine', authorId: me });
    await w.forge.pushAs(w.repo, 'spike', { authorId: me, files: { 'docs/x.md': 'y' } });
    const s2 = await w.forge.openPrAs(w.repo, { branch: 'spike', title: 'mine too', authorId: me, draft: true });
    await w.forge.pushAs(w.repo, `factory/ASF-9-${failedRun}`, { authorId: w.forge.appId, files: { 'src/a.ts': 'f' } });
    const fp = await w.forge.openPrAs(w.repo, {
      branch: `factory/ASF-9-${failedRun}`,
      title: 'f',
      authorId: w.forge.appId,
    });
    await w.forge.pushAs(w.repo, 'session/ASF-5', { authorId: me, files: { 'b.txt': 'b' } });
    await w.forge.pushAs(w.repo, 'theirs', { authorId: 3003, files: { 'c.txt': 'c' } });
    w.forge.addReview(w.repo, s1.number, { authorId: 3003, state: 'changes_requested', commitSha: s1.headSha });
    w.forge.setCheck(w.repo, s1.headSha, 'ci', 'failure');

    const out = await w.http.call('needsYou', {}, caller());
    expect(out.forgeUnavailable).toBe(false);
    expect(out.briefsTotal).toBe(4);
    expect(out.openSessionPrs).toBe(2);

    const briefs = out.rows.filter((r) => r.kind === 'brief');
    expect(briefs).toHaveLength(4);
    expect(briefs.map((r) => r.key)).toEqual(drafts.map((d) => d.key));
    expect(briefs[0]).toMatchObject({
      id: `brief:${drafts[0]?.key}:1`,
      key: drafts[0]?.key,
      route: 'direct',
      acceptable: true,
      acceptanceCount: 2,
      questionCount: 0,
    });
    expect(JSON.stringify(out)).not.toContain('a@example.com');

    const runPrs = out.rows.filter((r) => r.kind === 'run-pr');
    expect(runPrs.map((r) => r.tier)).toEqual(['approve-merge', 'full-review']);
    expect(runPrs[1]).toMatchObject({
      id: `run-pr:${runs[0]?.runId}:full-review`,
      key: runs[0]?.key,
      prNumber: 100,
      prUrl: `https://github.com/${w.repo.owner}/${w.repo.name}/pull/100`,
      tierReasons: ['too-many-lines'],
      state: 'waiting',
      waitKind: 'review',
      title: 'Run 0',
      // Inbox reads: when the review wait ends.
      expiresAt: new Date(w.t.clock.now().getTime() + 14 * DAY).toISOString(),
    });

    const failed = out.rows.filter((r) => r.kind === 'failed-run');
    expect(failed).toEqual([
      expect.objectContaining({
        id: `failed-run:${failedRun}`,
        key: f.key,
        reason: 'limit',
        branch: `factory/${f.key}-${failedRun}`,
        branchUrl: expect.stringContaining(`/tree/factory/${f.key}-${failedRun}`),
        prNumber: null,
      }),
    ]);

    const sessionPrs = out.rows.filter((r) => r.kind === 'session-pr');
    expect(sessionPrs.map((r) => r.prNumber)).toEqual([s1.number, s2.number]);
    expect(sessionPrs[0]).toMatchObject({
      id: `session-pr:my-app:${s1.number}`,
      key: 'ASF-1',
      title: 'mine',
      branch: 'session/ASF-1',
      states: ['changes_requested', 'checks_red'],
      sharedFiles: [
        { path: 'docs/x.md', prNumbers: [s2.number] },
        { path: 'src/a.ts', prNumbers: [fp.number] },
      ],
    });
    expect(sessionPrs[1]).toMatchObject({
      key: null,
      states: ['draft'],
      sharedFiles: [{ path: 'docs/x.md', prNumbers: [s1.number] }],
    });

    const branches = out.rows.filter((r) => r.kind === 'session-branch');
    expect(branches).toEqual([
      {
        kind: 'session-branch',
        id: 'session-branch:my-app:session/ASF-5',
        app: 'my-app',
        key: 'ASF-5',
        branch: 'session/ASF-5',
        branchUrl: `https://github.com/${w.repo.owner}/${w.repo.name}/tree/session/ASF-5`,
      },
    ]);

    // Row order: briefs, run PRs, failed runs, session PRs, session branches.
    expect(out.rows.map((r) => r.kind)).toEqual([
      'brief',
      'brief',
      'brief',
      'brief',
      'run-pr',
      'run-pr',
      'failed-run',
      'session-pr',
      'session-pr',
      'session-branch',
    ]);

    // An app filter keeps the open-session count across apps.
    const other = await w.http.call('needsYou', { app: 'their-app' }, caller());
    expect(other.rows).toEqual([]);
    expect(other.openSessionPrs).toBe(2);
    expect((await refusal(w.http.call('needsYou', { app: 'nope' }, caller()))).code).toBe('not-found');
  });

  it('a forge failure marks session rows missing, not empty', async () => {
    const real = w.forge.listOpenPRs.bind(w.forge);
    w.forge.listOpenPRs = async () => {
      throw new Error('down');
    };
    try {
      const out = await w.http.call('needsYou', {}, caller());
      expect(out.forgeUnavailable).toBe(true);
      expect(out.rows.some((r) => r.kind === 'session-pr' || r.kind === 'session-branch')).toBe(false);
      expect(out.rows.some((r) => r.kind === 'brief')).toBe(true);
    } finally {
      w.forge.listOpenPRs = real;
    }
  });

  it('the apps are read at the same time, and again on every answer', async () => {
    const real = w.forge.listBranches.bind(w.forge);
    let reading = 0;
    let most = 0;
    let reads = 0;
    w.forge.listBranches = async (r) => {
      reads += 1;
      reading += 1;
      most = Math.max(most, reading);
      await new Promise((done) => setTimeout(done, 50));
      reading -= 1;
      return real(r);
    };
    try {
      const first = await w.http.call('needsYou', {}, caller());
      expect(most).toBe(2);
      expect(reads).toBe(2);
      expect(await w.http.call('needsYou', {}, caller())).toEqual(first);
      expect(reads).toBe(4);
    } finally {
      w.forge.listBranches = real;
    }
  });

  it('one app that cannot be read hides its own session rows only', async () => {
    const real = w.forge.listBranches.bind(w.forge);
    const all = (await w.http.call('needsYou', {}, caller())).rows.filter((r) => r.kind.startsWith('session-'));
    expect(all.length).toBeGreaterThan(0);
    w.forge.listBranches = async (r) => {
      if (r.name === w.otherRepo.name) throw new Error('down');
      return real(r);
    };
    try {
      const out = await w.http.call('needsYou', {}, caller());
      expect(out.forgeUnavailable).toBe(true);
      expect(out.sessionLane?.map((l) => l.app)).toEqual(['my-app']);
      expect(out.rows.filter((r) => r.kind.startsWith('session-'))).toEqual(all);
    } finally {
      w.forge.listBranches = real;
    }
  });

  it('issue #64: a branch whose pull request was squash-merged at its head is no row', async () => {
    const me = OWNER.id;
    const branchRows = async () =>
      (await w.http.call('needsYou', {}, caller())).rows.flatMap((r) =>
        r.kind === 'session-branch' ? [r.branch] : [],
      );
    // The owner merges their own pull requests here: no second reviewer (restored below).
    const main = (await w.forge.defaultBranch(w.repo)).name;
    const rules = await w.forge.branchRules(w.repo, main);
    w.forge.setBranchRules(w.repo, main, { ...rules, requiresPR: false, approvals: 0, codeOwnerReview: false });
    // Merged (squash): the branch head is not in the default branch's history, and it is done.
    const doneSha = await w.forge.pushAs(w.repo, 'done-work', { authorId: me, files: { 'done.txt': 'd' } });
    const done = await w.forge.openPrAs(w.repo, { branch: 'done-work', title: 'done', authorId: me });
    await w.forge.mergeByOwner(w.repo, done.number, doneSha, 'done');
    // Merged, then pushed to again: the new commit has no pull request.
    const moreSha = await w.forge.pushAs(w.repo, 'more-work', { authorId: me, files: { 'more.txt': 'm' } });
    const more = await w.forge.openPrAs(w.repo, { branch: 'more-work', title: 'more', authorId: me });
    await w.forge.mergeByOwner(w.repo, more.number, moreSha, 'more');
    await w.forge.pushAs(w.repo, 'more-work', { authorId: me, files: { 'more.txt': 'm2' } });
    // Closed unmerged: still a branch with no pull request.
    await w.forge.pushAs(w.repo, 'dropped-work', { authorId: me, files: { 'dropped.txt': 'x' } });
    const dropped = await w.forge.openPrAs(w.repo, { branch: 'dropped-work', title: 'dropped', authorId: me });
    await w.forge.closePr(w.repo, dropped.number);
    w.forge.setBranchRules(w.repo, main, rules);

    const real = w.forge.closedPRs.bind(w.forge);
    const looked: string[] = [];
    w.forge.closedPRs = async (r, branch) => {
      looked.push(branch);
      return real(r, branch);
    };
    try {
      const rows = await branchRows();
      expect(rows).not.toContain('done-work');
      expect(rows).toEqual(expect.arrayContaining(['more-work', 'dropped-work']));
      expect(looked).toEqual(expect.arrayContaining(['done-work', 'more-work', 'dropped-work']));

      // Polled again: every answer is cached per head, so the forge is not asked again.
      looked.length = 0;
      expect(await branchRows()).toEqual(rows);
      expect(looked).toEqual([]);

      // Past the "not merged" TTL the others are asked again; the merged head never is.
      w.t.clock.advance(NOT_MERGED_TTL_MS);
      expect(await branchRows()).toEqual(rows);
      expect(looked).toEqual(expect.arrayContaining(['more-work', 'dropped-work']));
      expect(looked).not.toContain('done-work');
    } finally {
      w.forge.closedPRs = real;
    }

    // The lookup failing marks session rows missing, never a merged branch's row back.
    w.t.clock.advance(NOT_MERGED_TTL_MS);
    w.forge.closedPRs = async () => {
      throw new Error('down');
    };
    try {
      const out = await w.http.call('needsYou', {}, caller());
      expect(out.forgeUnavailable).toBe(true);
      expect(out.rows.some((r) => r.kind === 'session-branch')).toBe(false);
    } finally {
      w.forge.closedPRs = real;
    }
  });

  it('a failed run whose pull request was merged all the same stays a row, with prMerged', async () => {
    const store = w.db.store;
    const failRun = async (title: string) => {
      const d = await drafted(w, { ...BRIEF, title });
      const { runId } = await w.http.call(
        'accept',
        { key: d.key, confirmKey: d.key, version: d.brief.version, sha256: d.brief.sha256, userToken: USER_TOKEN },
        caller(),
      );
      await store.moveRun(runId, {
        from: 'queued',
        to: 'running',
        actor: 'service',
        item: { from: 'queued', to: 'running' },
      });
      const run = await store.getRun(runId);
      if (!run) throw new Error('no run');
      const sha = await w.forge.pushAs(w.repo, run.branch, {
        authorId: w.forge.appId,
        files: { [`${d.key}.txt`]: d.key },
      });
      const pr = await w.forge.openPrAs(w.repo, { branch: run.branch, title, authorId: w.forge.appId });
      await store.updateRun(runId, { headSha: sha, prNumber: pr.number });
      await store.moveRun(runId, {
        from: 'running',
        to: 'failed',
        reason: 'checks',
        actor: 'service',
        item: { from: 'running', to: 'failed' },
      });
      return { key: d.key, pr, sha };
    };
    const landed = await failRun('Landed anyway');
    const open = await failRun('Still open');
    const main = (await w.forge.defaultBranch(w.repo)).name;
    const rules = await w.forge.branchRules(w.repo, main);
    w.forge.setBranchRules(w.repo, main, { ...rules, requiresPR: false, approvals: 0, codeOwnerReview: false });
    await w.forge.mergeByOwner(w.repo, landed.pr.number, landed.sha, 'landed');
    w.forge.setBranchRules(w.repo, main, rules);

    const failedRows = async () =>
      (await w.http.call('needsYou', {}, caller())).rows.flatMap((r) => (r.kind === 'failed-run' ? [r] : []));
    const rows = await failedRows();
    expect(rows.find((r) => r.key === landed.key)).toMatchObject({ prNumber: landed.pr.number, prMerged: true });
    expect(rows.find((r) => r.key === open.key)).toMatchObject({ prNumber: open.pr.number });
    expect(rows.find((r) => r.key === open.key)).not.toHaveProperty('prMerged');

    // The lookup failing leaves the failed rows, unmarked where not known (session rows go missing as before).
    const real = w.forge.closedPRs.bind(w.forge);
    w.t.clock.advance(NOT_MERGED_TTL_MS);
    w.forge.closedPRs = async () => {
      throw new Error('down');
    };
    try {
      const out = await w.http.call('needsYou', {}, caller());
      const again = out.rows.flatMap((r) => (r.kind === 'failed-run' ? [r] : []));
      // Merged is kept for good; the open one is not known now.
      expect(again.find((r) => r.key === landed.key)).toMatchObject({ prMerged: true });
      expect(again.find((r) => r.key === open.key)).not.toHaveProperty('prMerged');
    } finally {
      w.forge.closedPRs = real;
    }
  });
});

describe.skipIf(!hasDatabase)('intake: accept through Handover (v0.2 §3.5, inv-20)', () => {
  let w: World;
  beforeAll(async () => {
    w = await world('hand');
  });
  afterAll(() => closeWorld(w));

  function acceptInput(key: string, brief: { version: number; sha256: string }) {
    return { key, confirmKey: key, version: brief.version, sha256: brief.sha256, userToken: USER_TOKEN };
  }

  async function runCreated(itemId: string) {
    return (await logEvents(w.db.store, itemId)).find((e) => e.event === 'run.created');
  }

  it("starts from the requester's session pull request head when Handover says so", async () => {
    const { key, item, brief } = await drafted(w);
    const headSha = await w.forge.pushAs(w.repo, `session/${key}`, { authorId: OWNER.id, files: { 'src/a.ts': 's' } });
    const pr = await w.forge.openPrAs(w.repo, { branch: `session/${key}`, title: 'mine', authorId: OWNER.id });
    w.t.handover.push({ startFrom: 'session-head', commit: headSha, sessionPr: pr.number });
    const calls = w.t.handover.calls.length;

    const out = await w.http.call('accept', acceptInput(key, brief), caller());
    expect(w.t.handover.calls.slice(calls)).toEqual([{ key, app: 'my-app', requesterId: OWNER.id }]);
    const run = await w.db.store.getRun(out.runId);
    // Only the start commit changes: the run reads the stored brief snapshot (inv 13).
    expect(run).toMatchObject({ appCommit: headSha, briefId: brief.id, branch: `factory/${key}-${out.runId}` });
    expect((await runCreated(item.id))?.data).toMatchObject({ startFrom: 'session-head', sessionPr: pr.number });
  });

  it('with no session pull request the run starts from the default branch head (base)', async () => {
    const { key, item, brief } = await drafted(w);
    const head = await w.forge.defaultBranch(w.repo);
    const out = await w.http.call('accept', acceptInput(key, brief), caller());
    expect((await w.db.store.getRun(out.runId))?.appCommit).toBe(head.sha);
    expect((await runCreated(item.id))?.data).toMatchObject({ startFrom: 'base', sessionPr: null });
  });

  it.each([
    ['forbidden-path', new HandoverRefused('forbidden-path', 12, ['.github/workflows/ci.yml', 'AGENTS.md']), 12, 2],
    ['hidden-text', new HandoverRefused('hidden-text', 12, ['CLAUDE.md']), 12, 1],
    ['unreadable', new HandoverRefused('unreadable', null), null, 0],
    ['unreadable', new NotWired('handover'), null, 0],
    ['unreadable', new Error('forge down'), null, 0],
  ] as const)(
    'a refused hand-over (%s) creates no run and logs handover.refused',
    async (check, err, sessionPr, paths) => {
      const { key, item, brief } = await drafted(w);
      w.t.handover.push(err);
      const e = await refusal(w.http.call('accept', acceptInput(key, brief), caller()));
      expect([e.code, e.rule]).toEqual(['refused', `session-head-${check}`]);
      // Fixed text: no path, no title.
      expect(e.message).not.toMatch(/github|AGENTS|CLAUDE|forge down/);

      expect((await w.db.store.getWorkItem(item.id))?.state).toBe('triaged');
      expect(await w.db.store.getAcceptedBrief(item.id)).toBeNull();
      expect(await w.db.store.listRuns({ workItemId: item.id })).toEqual([]);
      const last = (await logEvents(w.db.store, item.id)).at(-1);
      expect(last).toMatchObject({
        event: 'handover.refused',
        data: { check, sessionPr, paths },
        decision: 'refused',
        runId: null,
        // v0.8: the accept is the person's act, so its rows carry the owner's opaque ID.
        actor: `person:${(await w.db.store.personId(OWNER.id)).id}@cli`,
      });
      expect(JSON.stringify(last)).not.toMatch(/github|AGENTS|CLAUDE/);

      // Nothing was spent: once the person fixes their pull request, the same draft is accepted.
      const out = await w.http.call('accept', acceptInput(key, brief), caller());
      expect((await w.db.store.getRun(out.runId))?.state).toBe('queued');
    },
  );

  it('Handover is not asked before the v0.1 checks pass (door, token, owner, repo)', async () => {
    const { key, item, brief } = await drafted(w);
    const calls = w.t.handover.calls.length;
    await refusal(w.http.call('accept', acceptInput(key, brief), caller('slack')));
    await refusal(w.http.call('accept', { ...acceptInput(key, brief), userToken: 'gho_bad' }, caller()));
    await refusal(w.http.call('accept', { ...acceptInput(key, brief), version: 9 }, caller()));
    expect(w.t.handover.calls.length).toBe(calls);
    expect((await logEvents(w.db.store, item.id)).some((e) => e.event === 'handover.refused')).toBe(false);
  });
});

describe.skipIf(!hasDatabase)('intake: needsYou session lane (v0.2 §3.4, inv-19)', () => {
  let w: World;
  beforeAll(async () => {
    w = await world('lane');
  });
  afterAll(() => closeWorld(w));

  async function review(itemId: string, prNumber: number, headSha: string, verdict: Verdict | null) {
    await w.db.store.appendLog({
      event: 'session.review',
      data: { prNumber, headSha, outcome: verdict ? 'posted' : 'failed', verdict },
      workItemId: itemId,
      runId: null,
      stepId: null,
      decision: verdict ? 'ok' : 'failed',
      reason: null,
      actor: 'service',
    });
  }

  async function sessionPr(key: string, title = `work on ${key}`) {
    await w.forge.pushAs(w.repo, `session/${key}`, { authorId: OWNER.id, files: { [`${key}.txt`]: key } });
    return w.forge.openPrAs(w.repo, { branch: `session/${key}`, title, authorId: OWNER.id });
  }

  it('lane number 2, three ready: slots, the waiting row, posted briefs, reviewer rows and the counts', async () => {
    const d1 = await drafted(w);
    const d2 = await drafted(w);
    const d3 = await drafted(w);
    const d = [d1, d2, d3] as const;
    const [p1, p2, p3] = [await sessionPr(d1.key), await sessionPr(d2.key), await sessionPr(d3.key)];
    await w.forge.pushAs(w.repo, 'spike', { authorId: OWNER.id, files: { 'x.txt': 'x' } });
    const draft = await w.forge.openPrAs(w.repo, { branch: 'spike', title: 'draft', authorId: OWNER.id, draft: true });

    await review(d[0].item.id, p1.number, p1.headSha, 'pass'); // slotted, posted: a reviewer row
    await review(d[1].item.id, p2.number, 'a'.repeat(40), 'fail'); // an old head only
    await review(d[1].item.id, p2.number, p2.headSha, null); // a failed attempt is not a brief
    await review(d[2].item.id, p3.number, p3.headSha, 'concerns'); // posted before it was displaced
    // The service's own statuses never read as red checks.
    w.forge.setCheck(w.repo, p1.headSha, 'factory/verify', 'failure');
    w.forge.setCheck(w.repo, p3.headSha, 'factory/review-slot', 'pending');

    const out = await w.http.call('needsYou', {}, caller());
    expect(out.forgeUnavailable).toBe(false);
    expect(out.openSessionPrs).toBe(4);
    expect(out.sessionLane).toEqual([
      { app: 'my-app', max: 2, held: 2, waiting: 1 },
      { app: 'their-app', max: 2, held: 0, waiting: 0 },
    ]);
    const url = (n: number) => `https://github.com/${w.repo.owner}/${w.repo.name}/pull/${n}`;
    expect(out.rows.filter((r) => r.kind === 'session-review')).toEqual([
      {
        kind: 'session-review',
        id: `session-review:my-app:${p1.number}`,
        app: 'my-app',
        key: d[0].key,
        prNumber: p1.number,
        prUrl: url(p1.number),
        branch: `session/${d[0].key}`,
        title: `work on ${d[0].key}`,
        headSha: p1.headSha,
        reviewBrief: { verdict: 'pass', url: url(p1.number) },
      },
    ]);
    const prs = out.rows.flatMap((r) => (r.kind === 'session-pr' ? [r] : []));
    expect(prs.map((r) => [r.prNumber, r.states, r.slot ?? null, r.reviewBrief ?? null])).toEqual([
      [p1.number, ['in_review'], { ahead: 0, max: 2 }, { verdict: 'pass', url: url(p1.number) }],
      [p2.number, ['in_review'], { ahead: 0, max: 2 }, null],
      [p3.number, ['waiting_slot'], { ahead: 1, max: 2 }, { verdict: 'concerns', url: url(p3.number) }],
      [draft.number, ['draft'], null, null],
    ]);
    // Row order: reviewer rows before the session pull requests.
    const kinds = out.rows.map((r) => r.kind);
    expect(kinds.indexOf('session-review')).toBeLessThan(kinds.indexOf('session-pr'));

    // The first is closed: the third takes its slot, and with its posted brief gets the reviewer row.
    await w.forge.closePr(w.repo, p1.number);
    const after = await w.http.call('needsYou', { app: 'my-app' }, caller());
    expect(after.rows.filter((r) => r.kind === 'session-review').map((r) => r.prNumber)).toEqual([p3.number]);
    const p3row = after.rows.find((r) => r.kind === 'session-pr' && r.prNumber === p3.number);
    expect(p3row).toMatchObject({ states: ['in_review'], slot: { ahead: 0, max: 2 } });
    expect(after.sessionLane?.find((l) => l.app === 'my-app')).toEqual({ app: 'my-app', max: 2, held: 2, waiting: 0 });
    // Set back to draft: it leaves the count, keeps its brief and loses the reviewer row.
    w.forge.setDraft(w.repo, p3.number, true);
    const drafted3 = await w.http.call('needsYou', { app: 'my-app' }, caller());
    expect(drafted3.rows.some((r) => r.kind === 'session-review')).toBe(false);
    expect(drafted3.rows.find((r) => r.kind === 'session-pr' && r.prNumber === p3.number)).toMatchObject({
      states: ['draft'],
      reviewBrief: { verdict: 'concerns' },
    });
    w.forge.setDraft(w.repo, p3.number, false);
  });

  it("a brief logged for an item of another repo is not this repo's (§3.1)", async () => {
    const d = await drafted(w);
    const p = await sessionPr(d.key);
    await review(d.item.id, p.number, p.headSha, 'pass');
    const before = w.t.state.config;
    if (!before) throw new Error('no config');
    // The item's app now names the other repo; this repo's rows sit under another app name.
    w.t.state.config = effectiveConfig({ 'a-app': w.repo, 'my-app': w.otherRepo });
    try {
      const out = await w.http.call('needsYou', {}, caller());
      const row = out.rows.find((r) => r.kind === 'session-pr' && r.prNumber === p.number);
      expect(row).toMatchObject({ app: 'a-app', key: d.key });
      expect(row && 'reviewBrief' in row ? row.reviewBrief : undefined).toBeUndefined();
      expect(out.rows.some((r) => r.kind === 'session-review')).toBe(false);
    } finally {
      w.t.state.config = before;
    }
    // Back under its own app the brief shows (it waits for a slot: no reviewer row yet).
    const ok = await w.http.call('needsYou', {}, caller());
    expect(ok.rows.find((r) => r.kind === 'session-pr' && r.prNumber === p.number)).toMatchObject({
      states: ['waiting_slot'],
      reviewBrief: { verdict: 'pass' },
    });
  });

  it('an unreadable lane fails closed: that app has no session rows and no lane entry', async () => {
    for (const err of [new Error('down'), new NotWired('sessionLane')]) {
      w.t.sessionLane.set('my-app', err);
      try {
        const out = await w.http.call('needsYou', {}, caller());
        expect(out.forgeUnavailable).toBe(true);
        expect(out.rows.some((r) => r.kind.startsWith('session-') && 'app' in r && r.app === 'my-app')).toBe(false);
        expect(out.rows.some((r) => r.kind === 'brief')).toBe(true);
        expect(out.sessionLane).toEqual([{ app: 'their-app', max: 2, held: 0, waiting: 0 }]);
        expect(out.openSessionPrs).toBe(0);
      } finally {
        w.t.sessionLane.clear();
      }
    }
  });

  it('a stubbed snapshot with lane number 0 (no attended lane): every ready one waits, no reviewer row', async () => {
    const live = await w.t.sessionLane.snapshot('my-app');
    w.t.sessionLane.set('my-app', {
      app: 'my-app',
      max: 0,
      held: 0,
      waiting: live.prs.length,
      prs: live.prs.map((p, n) => ({ ...p, slot: 'waiting', ahead: n + 1 })),
    });
    try {
      const out = await w.http.call('needsYou', { app: 'my-app' }, caller());
      expect(out.rows.some((r) => r.kind === 'session-review')).toBe(false);
      const ready = out.rows.filter((r) => r.kind === 'session-pr' && !r.states.includes('draft'));
      expect(ready.length).toBe(live.prs.length);
      for (const r of ready) if (r.kind === 'session-pr') expect(r.states).toContain('waiting_slot');
      expect(out.sessionLane?.find((l) => l.app === 'my-app')).toEqual({
        app: 'my-app',
        max: 0,
        held: 0,
        waiting: live.prs.length,
      });
    } finally {
      w.t.sessionLane.clear();
    }
  });

  it('review M3: one answer reads each repository’s pull requests and branches once, for the rows and the lane', async () => {
    const counts = { listOpenPRs: 0, listBranches: 0 };
    const f = w.forge as unknown as Record<string, (...a: unknown[]) => Promise<unknown>>;
    const saved = { listOpenPRs: f.listOpenPRs, listBranches: f.listBranches };
    for (const name of ['listOpenPRs', 'listBranches'] as const) {
      const orig = (saved[name] as (...a: unknown[]) => Promise<unknown>).bind(w.forge);
      f[name] = (...a: unknown[]) => {
        counts[name]++;
        return orig(...a);
      };
    }
    try {
      w.t.sessionLane.clear();
      const before = w.t.sessionLane.sharedReads.length;
      await w.http.call('needsYou', {}, caller());
      const repos = new Set(
        Object.values(w.t.state.config?.apps ?? {}).map((a) => `${a.repo.owner}/${a.repo.name}`.toLowerCase()),
      ).size;
      expect(repos).toBeGreaterThan(0);
      // Before review M3 the rows and the snapshot each read them: twice per repository.
      expect(counts).toEqual({ listOpenPRs: repos, listBranches: repos });
      expect(w.t.sessionLane.sharedReads.slice(before).every(Boolean)).toBe(true);
    } finally {
      f.listOpenPRs = saved.listOpenPRs as (...a: unknown[]) => Promise<unknown>;
      f.listBranches = saved.listBranches as (...a: unknown[]) => Promise<unknown>;
    }
  });
});

describe.skipIf(!hasDatabase)('intake: draft expiry (§8, runtime 8)', () => {
  let w: World;
  beforeAll(async () => {
    w = await world('exp');
  });
  afterAll(() => closeWorld(w));

  it('a draft not accepted in 14 days cancels its item (expired); accepted ones are untouched', async () => {
    const old = await drafted(w);
    const kept = await drafted(w);
    await w.http.call(
      'accept',
      { key: kept.key, confirmKey: kept.key, version: 1, sha256: kept.brief.sha256, userToken: USER_TOKEN },
      caller(),
    );
    w.t.clock.advance(13 * DAY);
    await intakeModule.tick?.(w.t.ctx);
    expect((await w.db.store.getWorkItem(old.item.id))?.state).toBe('triaged');

    w.t.clock.advance(DAY);
    await intakeModule.tick?.(w.t.ctx);
    expect((await w.db.store.getWorkItem(old.item.id))?.state).toBe('cancelled');
    expect((await w.db.store.getWorkItem(kept.item.id))?.state).toBe('queued');
    const events = await logEvents(w.db.store, old.item.id);
    expect(events.slice(-2)).toMatchObject([
      { event: 'brief.expired', data: { briefId: old.brief.id }, reason: 'expired' },
      { event: 'item.transition', reason: 'expired', data: { from: 'triaged', to: 'cancelled' } },
    ]);
    const ny = await w.http.call('needsYou', {}, caller());
    expect(ny.briefsTotal).toBe(0);
    // Idempotent.
    await intakeModule.tick?.(w.t.ctx);
    expect((await logEvents(w.db.store, old.item.id)).length).toBe(events.length);
  });
});

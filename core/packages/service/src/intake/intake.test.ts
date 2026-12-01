// Intake (WP-11) on fakes and the real store (plan §14): a non-owner is refused; the snapshot is
// stored; a bad triage output fails the item; session rows carry overlap; a Slack or MCP door
// identity cannot complete accept; drafts expire.
import { ApiError, briefSha256, type DraftBrief, type Repo, type Store } from '@asf/api';
import { FakeForge, fakeRepo } from '@asf/seams/fakes';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { StartRefused } from '../context.js';
import { intakeModule } from './index.js';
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

  it('registers exactly request, accept and needsYou', () => {
    expect([...w.http.handlers.keys()].sort()).toEqual(['accept', 'needsYou', 'request']);
  });

  it('the owner creates an item; the text is masked and stored only as request text', async () => {
    const out = await request(w, `Use key ${SECRET} and mail ops@example.com`);
    expect(out).toEqual({ key: expect.stringMatching(/^ASF-\d+$/), state: 'created' });
    const item = await w.db.store.getWorkItemByKey(out.key);
    expect(item).toMatchObject({ app: 'my-app', state: 'created', requesterId: OWNER.id, requesterLogin: OWNER.login });
    const text = item?.requestTextId ? await w.db.store.getText(item.requestTextId) : null;
    expect(text).not.toBeNull();
    expect(text).not.toContain(SECRET);
    expect(text).not.toContain('ops@example.com');
    const events = await logEvents(w.db.store, item?.id);
    expect(events.map((e) => e.event)).toEqual(['item.created']);
    expect(JSON.stringify(events)).not.toContain(SECRET);
  });

  it('text from the Slack door is the same untrusted input, masked the same way', async () => {
    const out = await request(w, `please ${SECRET}`, 'slack');
    const item = await w.db.store.getWorkItemByKey(out.key);
    const text = item?.requestTextId ? await w.db.store.getText(item.requestTextId) : null;
    expect(text).not.toContain(SECRET);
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
      data: { check: 'repo-not-owned', requesterId: OWNER.id },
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
    expect(brief?.sha256).toBe(briefSha256(brief?.body));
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
    expect([other.code, other.rule]).toEqual(['refused', 'not-owner']);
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

  it('spec and program routes cannot be accepted ("needs v0.3")', async () => {
    const { key, item, brief } = await drafted(w, { ...BRIEF, route: 'spec' });
    const e = await refusal(w.http.call('accept', acceptInput(key, brief), caller()));
    expect(e.rule).toBe('route-unsupported');
    await unchanged(item.id);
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

  it('briefs (at most three), run PRs by tier, failed runs, own session PRs with overlap and pushed branches', async () => {
    const store = w.db.store;
    // Four drafts waiting: three rows, total four.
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
    expect(briefs).toHaveLength(3);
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

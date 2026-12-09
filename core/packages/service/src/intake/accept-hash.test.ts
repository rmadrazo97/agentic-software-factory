// Issue #37: `factory accept` refused every classified brief ("the brief shown does not match its
// stored hash"). The brief's hash names the served body (X-1, inv-13): triage's classification
// (AU-16 `kind`, `risk`) is stored beside it and never served, so it is not part of the hash. On
// the real store: triage drafts a classified brief, `status` serves it, the served body hashed as a
// door hashes it equals the stored hash and the accept goes through; a body that differs from the
// one shown is still refused. The draft rows stored before the fix are the migration's
// (`store/src/brief-served-hash-migration.test.ts`).
import { createHash } from 'node:crypto';
import {
  type ActionOutput,
  ApiError,
  type BriefBody,
  type BriefView,
  briefSha256,
  canonicalJson,
  type DraftBrief,
  type EffectiveConfig,
} from '@asf/api';
import { FakeForge, fakeRepo } from '@asf/seams/fakes';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parkForAccept } from '../run/criteria.js';
import { type HealthProvider, status } from '../run/status.js';
import { intakeModule } from './index.js';
import {
  caller,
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

const USER_TOKEN = 'gho_TestUserToken0123456789abcdefABCDEF';
const BRIEF: DraftBrief = {
  route: 'direct',
  title: 'Fix the footer typo',
  intent: 'The footer says "Copyrite"; it should say "Copyright".',
  acceptance: ['The footer says Copyright', 'Nothing else changes'],
  questions: ['Also the README?'],
};
const health = (async () => ({})) as unknown as HealthProvider;

/** What a door hashes: the served brief, without the view's own fields (version, status, hash…). */
function shownBody(view: BriefView): BriefBody {
  const { version: _v, status: _s, sha256: _h, acceptable: _a, expiresAt: _e, ...shown } = view;
  return shown;
}

describe.skipIf(!hasDatabase)('issue #37: the brief hash names the served body', () => {
  let db: TestDb;
  let t: TestCtx;
  let http: RecordingHttp;
  let forge: FakeForge;
  let base: EffectiveConfig;

  beforeAll(async () => {
    db = await freshDatabase('accept_hash');
    forge = new FakeForge();
    const repo = fakeRepo();
    await forge.addRepo(repo, { 'README.md': '# app\n' });
    forge.addUser(USER_TOKEN, { ...OWNER });
    base = effectiveConfig({ 'my-app': repo });
    // The classification is offered while a merge limit is set (AU-16 `classificationOn`).
    t = makeCtx({
      store: db.store,
      forge,
      config: { ...base, policy: { ...base.policy, autoMergeMaxRisk: 'low' } },
      controlRepo: repo,
    });
    http = new RecordingHttp();
    intakeModule.register(t.ctx, http);
  });
  afterAll(async () => {
    await db?.drop();
    await forge?.cleanup();
  });

  /** request → triage with a classified draft → what `status` serves on the CLI door. */
  async function classified(body: DraftBrief = BRIEF) {
    const { key } = await http.call('request', { app: 'my-app', text: 'Fix the footer' }, caller());
    t.steps.push({
      result: { ok: true, turns: 1, permissionDenials: 0, structured: { ...body, kind: 'bugfix', risk: 'low' } },
      classificationOffered: true,
    });
    expect(await triageNext(t.ctx)).toBe(key);
    const item = await db.store.getWorkItemByKey(key);
    const stored = item ? await db.store.getLatestBrief(item.id) : null;
    if (!item || !stored) throw new Error('no draft');
    const out = (await status(t.ctx, { key }, health, caller())) as Extract<ActionOutput<'status'>, { kind: 'item' }>;
    if (!out.brief) throw new Error('no brief served');
    return { key, item, stored, view: out.brief };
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

  it('triage stores the classification; the served body hashes to the stored hash; accept succeeds', async () => {
    const { key, item, stored, view } = await classified();
    // Stored: the classification rides on the body. Served: it does not (X-1).
    expect(stored.body).toMatchObject({ kind: 'bugfix', risk: 'low' });
    expect(view).not.toHaveProperty('kind');
    expect(view).not.toHaveProperty('risk');
    // The hash names exactly what is served, and is the hash of the unclassified draft.
    expect(briefSha256(shownBody(view))).toBe(view.sha256);
    expect(stored.sha256).toBe(view.sha256);
    expect(stored.sha256).toBe(briefSha256(BRIEF));

    const out = await http.call(
      'accept',
      { key, confirmKey: key, version: view.version, sha256: briefSha256(shownBody(view)), userToken: USER_TOKEN },
      caller(),
    );
    expect(out).toMatchObject({ key, state: 'queued' });
    const accepted = await db.store.getAcceptedBrief(item.id);
    expect(accepted).toMatchObject({ id: stored.id, sha256: view.sha256 });
    // The accepted body keeps its classification (the merge gate reads it).
    expect(accepted?.body).toMatchObject({ kind: 'bugfix', risk: 'low' });
  });

  it('a body that differs from the one shown is still refused, and nothing is accepted', async () => {
    const { key, item, view } = await classified({ ...BRIEF, title: 'Fix the header typo' });
    const tampered = { ...shownBody(view), acceptance: ['Anything goes'] };
    const e = await refusal(
      http.call(
        'accept',
        { key, confirmKey: key, version: view.version, sha256: briefSha256(tampered), userToken: USER_TOKEN },
        caller(),
      ),
    );
    expect(e.code).toBe('conflict');
    expect(e.rule).toBe('sha-mismatch');
    // The pre-fix hash (over the stored, classified body) is not the hash of what was shown.
    const legacySha = createHash('sha256')
      .update(canonicalJson({ ...shownBody(view), kind: 'bugfix', risk: 'low' }), 'utf8')
      .digest('hex');
    expect(legacySha).not.toBe(view.sha256);
    const legacy = await refusal(
      http.call(
        'accept',
        { key, confirmKey: key, version: view.version, sha256: legacySha, userToken: USER_TOKEN },
        caller(),
      ),
    );
    expect(legacy.rule).toBe('sha-mismatch');
    expect(await db.store.getAcceptedBrief(item.id)).toBeNull();
  });

  it("a run's changed criteria (the accepted body, classified) are served and accepted the same way", async () => {
    const spec: DraftBrief = { ...BRIEF, route: 'spec', title: 'Fix the sidebar typo' };
    const { key, item, view } = await classified(spec);
    const { runId } = await http.call(
      'accept',
      { key, confirmKey: key, version: view.version, sha256: view.sha256, userToken: USER_TOKEN },
      caller(),
    );
    const run = await db.store.moveRun(runId, {
      from: 'queued',
      to: 'running',
      actor: 'service',
      item: { from: 'queued', to: 'running' },
    });
    const accepted = await db.store.getAcceptedBrief(item.id);
    if (!accepted) throw new Error('no accepted brief');
    // The spec step proposes other criteria: the changed draft is the accepted body (classified).
    await parkForAccept(t.ctx, run, accepted, ['The footer says Copyright', 'The sidebar says Copyright']);
    const stored = await db.store.getLatestBrief(item.id);
    expect(stored).toMatchObject({ version: 2, status: 'draft' });
    expect(stored?.body).toMatchObject({ kind: 'bugfix', risk: 'low' });
    const next = (await status(t.ctx, { key }, health, caller())) as Extract<ActionOutput<'status'>, { kind: 'item' }>;
    const changed = next.brief;
    if (!changed) throw new Error('no changed draft served');
    expect(changed).toMatchObject({ version: 2, status: 'draft' });
    expect(changed).not.toHaveProperty('kind');
    expect(briefSha256(shownBody(changed))).toBe(changed.sha256);
    const out = await http.call(
      'accept',
      { key, confirmKey: key, version: 2, sha256: briefSha256(shownBody(changed)), userToken: USER_TOKEN },
      caller(),
    );
    expect(out).toMatchObject({ key, runId, state: 'queued' });
  });
});

// Context pull request split (docs/context/context-pr-split.md 3.7, WP4; criterion 25), on the real
// store: a split run's context pull request open past 3 days is one `context-pr` row, a loss is one
// at once, and a run never split adds none. Nothing writes these rows until WP5: the test does.
import { contextRunBranch, type DraftBrief, type Repo } from '@asf/api';
import { FakeForge, fakeRepo } from '@asf/seams/fakes';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { intakeModule } from './index.js';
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
const BRIEF: DraftBrief = {
  route: 'direct',
  title: 'Add a --json flag to export',
  intent: 'The export command prints JSON when --json is given.',
  acceptance: ['`export --json` prints valid JSON'],
  questions: [],
};

interface World {
  db: TestDb;
  forge: FakeForge;
  repo: Repo;
  t: TestCtx;
  http: RecordingHttp;
}

describe.skipIf(!hasDatabase)('needsYou: context-pr rows (context pull request split 3.7)', () => {
  let w: World;
  beforeAll(async () => {
    const db = await freshDatabase('ctxpr');
    const forge = new FakeForge();
    const repo = fakeRepo();
    await forge.addRepo(repo, { 'README.md': '# app\n' });
    forge.addUser(USER_TOKEN, { ...OWNER });
    const t = makeCtx({
      store: db.store,
      forge,
      config: effectiveConfig({ 'my-app': repo }),
      controlRepo: repo,
      // The rows carry the database's time: the service's clock starts on its day.
      clock: clockOnDbDay(),
    });
    const http = new RecordingHttp();
    intakeModule.register(t.ctx, http);
    w = { db, forge, repo, t, http };
  });
  afterAll(async () => {
    await w?.db.drop();
    await w?.forge.cleanup();
  });

  /** An accepted request whose run merged (pull request 7), as the review poller leaves it. */
  async function mergedRun(title: string) {
    const { key } = await w.http.call('request', { app: 'my-app', text: title }, caller());
    w.t.steps.push({ result: { ok: true, turns: 1, permissionDenials: 0, structured: { ...BRIEF, title } } });
    expect(await triageNext(w.t.ctx)).toBe(key);
    const item = await w.db.store.getWorkItemByKey(key);
    const brief = item ? await w.db.store.getLatestBrief(item.id) : null;
    if (!item || !brief) throw new Error('no draft');
    const { runId } = await w.http.call(
      'accept',
      { key, confirmKey: key, version: brief.version, sha256: brief.sha256, userToken: USER_TOKEN },
      caller(),
    );
    const s = w.db.store;
    await s.moveRun(runId, {
      from: 'queued',
      to: 'running',
      actor: 'service',
      item: { from: 'queued', to: 'running' },
    });
    await s.updateRun(runId, { headSha: 'b'.repeat(40), prNumber: 7 });
    await s.moveRun(runId, {
      from: 'running',
      to: 'waiting',
      waitKind: 'review',
      expiresAt: new Date(w.t.clock.now().getTime() + DAY),
      actor: 'service',
      item: { from: 'running', to: 'in_review' },
    });
    await s.moveRun(runId, {
      from: 'waiting',
      to: 'done',
      actor: 'service',
      item: { from: 'in_review', to: 'merged' },
    });
    return { key, runId, workItemId: item.id };
  }

  const row = (r: { runId: string; workItemId: string }) =>
    ({
      workItemId: r.workItemId,
      runId: r.runId,
      stepId: null,
      reason: null,
      actor: 'service',
      decision: 'info',
    }) as const;
  const contextRows = async () =>
    (await w.http.call('needsYou', {}, caller())).rows.flatMap((r) => (r.kind === 'context-pr' ? [r] : []));

  it('a run never split adds no row', async () => {
    await mergedRun('Never split');
    expect(await contextRows()).toEqual([]);
  });

  it('an open context pull request is a row only after 3 days; a loss is a row at once', async () => {
    const open = await mergedRun('Notes waiting');
    const branch = contextRunBranch(open.key, open.runId);
    const s = w.db.store;
    await s.appendLog({
      ...row(open),
      event: 'context.held',
      data: { branch, headSha: 'a'.repeat(40), codeHeadSha: 'b'.repeat(40) },
    });
    await s.appendLog({
      ...row(open),
      event: 'context.split',
      data: { branch, headSha: 'a'.repeat(40), pr: 9, codePr: 7, notes: 1 },
    });
    const lost = await mergedRun('Notes lost');
    await s.appendLog({
      ...row(lost),
      event: 'context.held',
      data: { branch: contextRunBranch(lost.key, lost.runId), headSha: 'c'.repeat(40), codeHeadSha: 'd'.repeat(40) },
    });
    await s.appendLog({ ...row(lost), event: 'context.held_lost', data: { reason: 'push-failed' } });

    expect((await contextRows()).map((r) => [r.key, r.state])).toEqual([[lost.key, 'lost']]);
    // The clock starts the day before the database's: five days on, the open row is past its three.
    w.t.clock.advance(5 * DAY);
    const rows = await contextRows();
    expect(rows.map((r) => [r.key, r.state])).toEqual([
      [open.key, 'open'],
      [lost.key, 'lost'],
    ]);
    expect(rows[0]).toMatchObject({
      id: `context-pr:${open.runId}:open`,
      app: 'my-app',
      runId: open.runId,
      title: 'Notes waiting',
      prNumber: 9,
      prUrl: `https://github.com/${w.repo.owner}/${w.repo.name}/pull/9`,
      codePrNumber: 7,
    });
    expect(rows[1]).toMatchObject({ prNumber: null, prUrl: null, codePrNumber: 7 });

    // Ended (a person closed it): the open row leaves.
    await s.appendLog({ ...row(open), event: 'context.split_ended', data: { reason: 'declined' } });
    expect((await contextRows()).map((r) => r.key)).toEqual([lost.key]);
  });
});

// Scenario (w), plan-v0.2 §3.5, invariants 20 and 13 (extended): a hand-over from the owner's
// session to a run. `kill`, session commits pushed, `retry`: the run's `app_commit` is the session
// head, its branch is new, it reads the stored brief snapshot. A session diff that changes
// `.github/**` refuses the retry and creates no run. `retry` on an item whose draft was never
// accepted (it expired) is refused.
import { ApiError, DRAFT_BRIEF_EXPIRY_DAYS, isFactoryBranch } from '@asf/api';
import { git } from '@asf/seams';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { dropTemplates, hasDatabase } from './support/db.js';
import { pushSession, sessionPr } from './support/session.js';
import { BRIEF, World } from './support/world.js';

async function refusal(p: Promise<unknown>): Promise<ApiError> {
  try {
    await p;
  } catch (e) {
    if (e instanceof ApiError) return e;
    throw e;
  }
  throw new Error('expected a refusal');
}

describe.skipIf(!hasDatabase)('(w) hand-over: a run from the session head', () => {
  let w: World;
  afterEach(async () => w?.close());
  afterAll(dropTemplates);

  it('kill, push, retry: the run starts at the session head on a new branch with the stored brief; a .github change refuses it', async () => {
    w = await World.create('w');
    const { key, runId: first } = await w.accepted();
    await w.tick(); // build and publish: waiting on CI
    const run1 = await w.store.getRun(first);
    if (!run1?.branch) throw new Error('the first run published nothing');
    await w.client.kill({ key });
    expect((await w.item(key)).item.state).toBe('cancelled');

    // The owner works in session/<key> and pushes (a draft pull request counts for hand-over).
    const pr = await sessionPr(w, key, { draft: true, files: { 'src/mine.ts': 'export const mine = 1;\n' } });
    const head = await pushSession(w, key, { 'src/mine.ts': 'export const mine = 2;\n' });
    expect((await w.forge.getPR(w.repo, pr.number)).headSha).toBe(head);

    const r = await w.client.retry({ key });
    if (!('runId' in r)) throw new Error('expected a new run'); // GH-118: the answer is a union
    expect(r.state).toBe('queued');
    const run2 = await w.store.getRun(r.runId);
    expect(run2?.appCommit).toBe(head);
    expect(run2?.briefId).toBe(run1.briefId);
    const status = await w.item(key);
    expect(status.run?.startFrom).toBe('session-head');
    const created = (await w.events()).filter((e) => e.event === 'run.created').at(-1);
    expect(created?.data).toMatchObject({ startFrom: 'session-head', sessionPr: pr.number });

    // The run builds from the session head and reads the stored brief, not the session's text.
    await w.tick();
    const build = w.sandbox.of('build-or-fix').at(-1);
    expect(build?.worktree).toContain('src/mine.ts');
    expect(build?.input).toMatchObject({ kind: 'build', key, brief: { title: BRIEF.title, intent: BRIEF.intent } });
    const after = await w.store.getRun(r.runId);
    expect(after?.state).toBe('waiting');
    const branch = after?.branch ?? '';
    expect(isFactoryBranch(branch)).toBe(true);
    expect(branch).not.toBe(run1.branch);
    // Publish is unchanged: the first step's parent is app_commit, the session head.
    const origin = w.forge.originDir(w.repo);
    const parent = (await git(['rev-parse', `${after?.headSha}^`], { gitDir: origin })).stdout.trim();
    expect(parent).toBe(head);
    // The session pull request is the owner's: untouched, still open.
    expect((await w.forge.getPR(w.repo, pr.number)).state).toBe('open');

    // Kill again; the owner's next push changes a workflow: the hand-over is refused, no run.
    await w.client.kill({ key });
    const runsBefore = (await w.store.listRuns({ workItemId: (await w.store.getWorkItemByKey(key))?.id })).length;
    await pushSession(w, key, { '.github/workflows/deploy.yml': 'name: deploy\non: [push]\njobs: {}\n' });
    const e = await refusal(w.client.retry({ key }));
    expect(e.code).toBe('refused');
    expect(e.rule).toBe('session-head-forbidden-path');
    const item = await w.store.getWorkItemByKey(key);
    expect(item?.state).toBe('cancelled');
    expect((await w.store.listRuns({ workItemId: item?.id })).length).toBe(runsBefore);
    const refused = (await w.events()).filter((x) => x.event === 'handover.refused');
    expect(refused.map((x) => x.data)).toEqual([{ check: 'forbidden-path', sessionPr: pr.number, paths: 1 }]);
    // Nothing of the session (paths, titles) is in the log.
    expect(JSON.stringify(await w.events())).not.toContain('deploy.yml');
  }, 90_000);

  it('retry on an item whose draft was never accepted (expired) is refused: no-accepted-brief, no run', async () => {
    w = await World.create('wexpired');
    const key = await w.request();
    expect((await w.item(key)).brief?.status).toBe('draft');
    w.clock.advance((DRAFT_BRIEF_EXPIRY_DAYS + 1) * 24 * 60 * 60 * 1000);
    await w.tick();
    const s = await w.item(key);
    expect(s.item.state).toBe('cancelled');
    const e = await refusal(w.client.retry({ key }));
    expect(e.code).toBe('refused');
    expect(e.rule).toBe('no-accepted-brief');
    expect(await w.store.listRuns({ workItemId: (await w.store.getWorkItemByKey(key))?.id })).toEqual([]);
  }, 60_000);
});

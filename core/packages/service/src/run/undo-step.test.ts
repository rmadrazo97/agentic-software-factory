// V1 plan, item 7: the `undo` step of the worker, on a real git repo, the real publisher and the real
// store: git works the undo out on the head the accepted brief names, and no agent step runs.
import { type BriefUndo, ClassifiedDraftSchema, type DraftBrief, type UndoInput, undoBrief } from '@asf/api';
import { git } from '@asf/seams';
import { FakeTracker } from '@asf/seams/fakes';
import { afterEach, describe, expect, it } from 'vitest';
import type { Publisher } from '../context.js';
import { handleAccept } from '../intake/accept.js';
import { handleUndo, prepareUndo } from '../intake/undo.js';
import { createPublisher } from '../publish/publisher.js';
import { finishMerged } from '../review/merge.js';
import { needsPersonToMerge } from '../review/needs-person.js';
import { caller, DEPLOY, hasDatabase, makeWorld, OWNER, queuedRun, type World } from './testing/env.js';

let w: World | undefined;
afterEach(async () => {
  await w?.close();
  w = undefined;
});

/** A world with a change merged and later work on top, and the undo of that change. */
async function undoWorld(tag: string) {
  w = await makeWorld(tag);
  const { forge, repo, store, ctx, applied } = w;
  (ctx as { publisher: Publisher }).publisher = createPublisher({ store, forge, factory: applied, mask: ctx.mask });
  const push = (files: Record<string, string>) => forge.pushAs(repo, 'main', { authorId: OWNER.id, files });
  await push({ 'a.ts': 'one\ntwo\nthree\nfour\nfive\n' });
  const commit = await push({ 'a.ts': 'ONE\ntwo\nthree\nfour\nfive\n', 'b.ts': 'b\n', '.github/ci.yml': 'ci\n' });
  const head = await push({ 'a.ts': 'ONE\ntwo\nthree\nfour\nFIVE\n' });
  const undo = await withTree(w, { kind: 'take-back', key: 'GH-1', commit, head });
  return { w, push, undo };
}

/** `u` with the tree that git works out for it now, as `undo` offers it. */
async function withTree<U extends Omit<BriefUndo, 'tree'>>(world: World, u: U): Promise<U & { tree: string }> {
  const { gitDir } = await world.forge.mirror(world.repo);
  const config = world.applied.current();
  if (!config) throw new Error('no config');
  const r = await prepareUndo(config, { app: 'my-app', repo: world.repo, gitDir }, u);
  if (r.kind !== 'ready') throw new Error(r.kind);
  return { ...u, tree: r.tree };
}

/** The run ended with nothing published, and says that the undo has to be asked for again. */
async function expectMoved(world: World, runId: string): Promise<void> {
  expect(await world.store.getRun(runId)).toMatchObject({
    state: 'failed',
    reason: 'preflight',
    prNumber: null,
    headSha: null,
  });
  const ended = await world.store.latestRunLog({ runId, event: 'run.transition' });
  expect(ended?.data).toMatchObject({ to: 'failed', check: 'undo-moved' });
}

const draftOf = (u: BriefUndo): DraftBrief => ClassifiedDraftSchema.parse(undoBrief(u));

/** A file of the run's branch, or null. */
async function branchFile(world: World, branch: string, path: string): Promise<string | null> {
  const r = await git(['show', `refs/heads/${branch}:${path}`], {
    gitDir: world.forge.originDir(world.repo),
    check: false,
  });
  return r.code === 0 ? r.stdout : null;
}

describe.skipIf(!hasDatabase)('the undo step', () => {
  it('publishes what git worked out, with no agent, and waits for a person', async () => {
    const { w, undo } = await undoWorld('undo_ok');
    const { run, item } = await queuedRun(w, draftOf(undo));
    const agent = w.ctx.steps.runStep;
    w.ctx.steps.runStep = async () => {
      throw new Error('an agent step ran');
    };
    await w.run.worker.tick();
    w.ctx.steps.runStep = agent;

    const now = await w.store.getRun(run.id);
    expect(now).toMatchObject({ state: 'waiting', waitKind: 'ci', appCommit: undo.head });
    expect(await w.store.listSteps({ runId: run.id })).toMatchObject([
      { kind: 'undo', state: 'ok', commitSha: now?.headSha },
    ]);
    expect(await branchFile(w, run.branch, 'a.ts')).toBe('one\ntwo\nthree\nfour\nFIVE\n');
    expect(await branchFile(w, run.branch, 'b.ts')).toBeNull();
    expect(await branchFile(w, run.branch, '.github/ci.yml')).toBe('ci\n'); // protected: stays
    const pr = await w.forge.getPR(w.repo, now?.prNumber as number);
    expect(pr).toMatchObject({ state: 'open', headSha: now?.headSha });
    expect([...pr.files].sort()).toEqual(['a.ts', 'b.ts']);
    // No auto-merge mode ships it.
    expect(await needsPersonToMerge(w.ctx, { id: run.id, workItemId: item.id })).toBe('undo');
  }, 60_000);

  it('from the ask to the pull request, as the service does it: a version, then that undo taken back', async () => {
    const { w, undo } = await undoWorld('undo_join');
    const { ctx, forge, repo, store } = w;
    Object.assign(ctx, { tracker: new FakeTracker() });
    ctx.config.deploy = { ...DEPLOY, tracker: { kind: 'github', repo } } as unknown as typeof DEPLOY;
    const userToken = 'gho_TestUserToken0123456789abcdefABCDEF';
    forge.addUser(userToken, { ...OWNER });
    /** Asked for, accepted, worked out again, published and merged. Gives the request's key. */
    const through = async (input: UndoInput): Promise<string> => {
      const out = await handleUndo(ctx, input, caller());
      if (out.state !== 'triaged') throw new Error(out.state);
      const { key, version, sha256 } = out;
      const { runId } = await handleAccept(ctx, { key, confirmKey: key, version, sha256, userToken }, caller());
      await w.run.worker.tick();
      const run = await store.getRun(runId);
      const item = await store.getWorkItemByKey(key);
      expect(run).toMatchObject({ state: 'waiting', waitKind: 'ci' });
      if (!run?.headSha || !run.prNumber || !item) throw new Error('not published');
      forge.addReview(repo, run.prNumber, { authorId: OWNER.id, state: 'approved', commitSha: run.headSha });
      const { sha } = await forge.mergeByOwner(repo, run.prNumber, run.headSha, 'Merged by hand');
      expect(await finishMerged(ctx, run, item, sha)).toBe(true);
      return key;
    };
    const key = await through({ app: 'my-app', to: undo.commit });
    expect(await branchFile(w, 'main', 'a.ts')).toBe('ONE\ntwo\nthree\nfour\nfive\n');
    await through({ key });
    expect(await branchFile(w, 'main', 'a.ts')).toBe('ONE\ntwo\nthree\nfour\nFIVE\n');
    expect(await branchFile(w, 'main', 'b.ts')).toBe('b\n');
  }, 60_000);

  it('goes back to a version, and not when another number of changes would go away', async () => {
    const { w, undo } = await undoWorld('undo_back');
    const goBack = await withTree(w, {
      kind: 'go-back',
      commit: undo.commit,
      at: '2026-12-01T09:00:00Z',
      changes: 1,
      head: undo.head,
    } as const);
    const ok = await queuedRun(w, draftOf(goBack));
    await w.run.worker.tick();
    expect(await w.store.getRun(ok.run.id)).toMatchObject({ state: 'waiting', waitKind: 'ci' });
    expect(await branchFile(w, ok.run.branch, 'a.ts')).toBe('ONE\ntwo\nthree\nfour\nfive\n');

    const other = await queuedRun(w, draftOf({ ...goBack, changes: 2 }));
    await w.run.worker.tick();
    await expectMoved(w, other.run.id);
    expect(await w.store.listSteps({ runId: other.run.id })).toMatchObject([{ kind: 'undo', state: 'failed' }]);
  }, 60_000);

  it('runs on no other head, and for no other brief text', async () => {
    const { w, push, undo } = await undoWorld('undo_refuse');
    await push({ 'newer.ts': 'newer\n' });
    const moved = await queuedRun(w, draftOf(undo)); // starts from the newest head, as a retry does
    await w.run.worker.tick();
    await expectMoved(w, moved.run.id);

    const now = { ...undo, head: (await w.forge.defaultBranch(w.repo)).sha };
    const words = await queuedRun(w, { ...draftOf(now), intent: 'Something else.' });
    await w.run.worker.tick();
    expect(await w.store.getRun(words.run.id)).toMatchObject({ state: 'failed', reason: 'preflight', prNumber: null });
    expect(await w.store.listSteps({ runId: words.run.id })).toEqual([]);
  }, 60_000);

  it('main moved after the accept, in an unrelated file: publishes nothing and says to ask again', async () => {
    const { w, push, undo } = await undoWorld('undo_moved');
    const { run } = await queuedRun(w, draftOf(undo));
    await push({ 'newer.ts': 'newer\n' });
    await w.run.worker.tick();
    await expectMoved(w, run.id);
    expect(await branchFile(w, run.branch, 'a.ts')).toBeNull();
  }, 60_000);

  it('another result on the same head, as after a change of the settings, is not published', async () => {
    const { w, undo } = await undoWorld('undo_tree');
    const { run } = await queuedRun(w, draftOf({ ...undo, tree: 'e'.repeat(40) }));
    await w.run.worker.tick();
    await expectMoved(w, run.id);
    expect(await w.store.listSteps({ runId: run.id })).toMatchObject([{ kind: 'undo', state: 'failed' }]);
  }, 60_000);

  it('a redo after a crash opens no second pull request', async () => {
    const { w, undo } = await undoWorld('undo_redo');
    const { run } = await queuedRun(w, draftOf(undo));
    /** The crash sweep's requeue. */
    const crash = async () => {
      const fromSha = (await w.store.getRun(run.id))?.headSha ?? null;
      await w.store.requeueRun({ runId: run.id, fromSha, stepCapMs: 60_000, now: new Date(), actor: 'service' });
    };
    // Lost after the push and before the pull request, then between the pull request and the wait on CI.
    const open = w.forge.openOrUpdatePR.bind(w.forge);
    let opened = 0;
    w.forge.openOrUpdatePR = async () => {
      await crash();
      throw new Error('gone');
    };
    await w.run.worker.tick();
    const pushed = await w.store.getRun(run.id);
    expect(pushed).toMatchObject({ state: 'queued', prNumber: null, headSha: expect.any(String) });

    w.forge.openOrUpdatePR = async (r, i) => {
      opened += 1;
      return open(r, i);
    };
    const publish = w.ctx.publisher.publishStep.bind(w.ctx.publisher);
    w.ctx.publisher.publishStep = async (...a) => {
      const r = await publish(...a);
      await crash();
      return r;
    };
    await w.run.worker.tick();
    w.ctx.publisher.publishStep = publish;
    const second = await w.store.getRun(run.id);
    expect(second).toMatchObject({ state: 'queued', headSha: pushed?.headSha, prNumber: expect.any(Number) });

    await w.run.worker.tick();
    expect(await w.store.getRun(run.id)).toMatchObject({
      state: 'waiting',
      waitKind: 'ci',
      headSha: pushed?.headSha,
      prNumber: second?.prNumber,
    });
    expect(opened).toBe(1);
  }, 60_000);

  it('published just before a crash: straight to CI, not worked out again', async () => {
    const { w, undo } = await undoWorld('undo_resume');
    const { run } = await queuedRun(w, draftOf(undo));
    const publish = w.ctx.publisher.publishStep.bind(w.ctx.publisher);
    w.ctx.publisher.publishStep = async (...a) => {
      const r = await publish(...a);
      const fromSha = (await w.store.getRun(run.id))?.headSha ?? null;
      await w.store.requeueRun({ runId: run.id, fromSha, stepCapMs: 60_000, now: new Date(), actor: 'service' });
      return r;
    };
    await w.run.worker.tick();
    await w.run.worker.tick();
    expect(await w.store.getRun(run.id)).toMatchObject({ state: 'waiting', waitKind: 'ci' });
    expect(await w.store.listSteps({ runId: run.id })).toHaveLength(1);
  }, 60_000);

  it('a pause before the step begins runs nothing', async () => {
    const { w, undo } = await undoWorld('undo_pause');
    const { run } = await queuedRun(w, draftOf(undo));
    const slot = w.store.withSandboxSlot.bind(w.store);
    (w.store as { withSandboxSlot: typeof slot }).withSandboxSlot = async (fn, opts) => {
      await w.http.call('pause', {});
      return slot(fn, opts);
    };
    await w.run.worker.tick();
    expect(await w.store.getRun(run.id)).toMatchObject({ state: 'failed', reason: 'interrupted' });
    expect(await w.store.listSteps({ runId: run.id })).toEqual([]);
  }, 60_000);
});

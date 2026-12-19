// V1 plan, item 7: the `undo` step of the worker, on a real git repo, the real publisher and the real
// store: git works the undo out on the head the accepted brief names, and no agent step runs.
import {
  ACTIONS,
  type BriefUndo,
  briefSha256,
  ClassifiedDraftSchema,
  type DraftBrief,
  isoWeekOf,
  type UndoInput,
  undoBrief,
} from '@asf/api';
import { git, readTar, tarFromEntries } from '@asf/seams';
import { FakeTracker } from '@asf/seams/fakes';
import { afterEach, describe, expect, it } from 'vitest';
import type { Publisher } from '../context.js';
import { handleAccept } from '../intake/accept.js';
import { handleUndo, prepareUndo } from '../intake/undo.js';
import { createDigests, type DigestContext } from '../observe/digest.js';
import { readReverts } from '../observe/digest-reverts.js';
import { createPublisher } from '../publish/publisher.js';
import { finishMerged, tryMerge } from '../review/merge.js';
import { needsPersonToMerge } from '../review/needs-person.js';
import { history } from './history.js';
import { caller, DAY, DEPLOY, hasDatabase, makeWorld, OWNER, queuedRun, type World } from './testing/env.js';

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

/** The tree and the parent of a pushed commit. */
async function pushedOf(world: World, commit: string | null | undefined): Promise<string[]> {
  const gitDir = world.forge.originDir(world.repo);
  return (await git(['show', '-s', '--format=%T %P', commit as string], { gitDir })).stdout.trim().split(' ');
}

/** The message of a pushed commit. */
async function messageOf(world: World, commit: string | null | undefined): Promise<string> {
  const gitDir = world.forge.originDir(world.repo);
  return (await git(['show', '-s', '--format=%B', commit as string], { gitDir })).stdout;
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
    expect(await pushedOf(w, now?.headSha)).toEqual([undo.tree, undo.head]);
    // A take-back's commit says which merge it takes back, as a git revert does (the digest counts it).
    expect(await messageOf(w, now?.headSha)).toContain(`This reverts commit ${undo.commit}.`);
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

    // `status` says which of them are live, the same in the list and for one request.
    const says = async (k: string) => {
      const one = ACTIONS.status.output.parse(await w.http.call('status', { key: k }));
      const all = ACTIONS.status.output.parse(await w.http.call('status', {}));
      if (one.kind !== 'item' || all.kind !== 'factory') throw new Error('kind');
      const row = all.merged?.find((i) => i.key === k);
      expect([row?.state, row?.takenBackBy, row?.plain]).toEqual(['merged', one.item.takenBackBy, one.item.plain]);
      const live = one.item.takenBackBy ? undefined : { percent: 100, step: 'live' };
      expect([one.item.progress, row?.progress]).toEqual([live, live]);
      return [one.item.takenBackBy, one.item.plain?.text];
    };
    const LIVE = [undefined, 'Merged'];
    const by = (k: string) => [k, `Taken back by ${k}`];
    const version = (await forge.defaultBranch(repo)).sha;
    const first = await through({ app: 'my-app', to: undo.commit });
    const second = await through({ key: first });
    expect(await says(first)).toEqual(by(second));
    const third = await through({ key: second });
    expect([await says(first), await says(second), await says(third)]).toEqual([LIVE, by(third), LIVE]);
    // Going back to a version takes back every request merged after it.
    const back = await through({ app: 'my-app', to: version });
    for (const k of [first, second, third]) expect(await says(k)).toEqual(by(back));
    expect(await says(key)).not.toEqual(LIVE);
    // That undone as well: each is as it was before.
    const last = await through({ key: back });
    const now = [by(last), LIVE, by(third)];
    expect([await says(back), await says(first), await says(second)]).toEqual(now);
    // Nor does it change once the words of every brief are gone.
    const inTheFuture = new Date(Date.now() + DAY);
    expect(await store.redactBriefs({ olderThan: inTheFuture })).toBe(7);
    const item = await store.getWorkItemByKey(first);
    const body = (await store.getAcceptedBrief(item?.id as string))?.body;
    expect(Object.keys(body ?? {})).toEqual(['undo']);
    expect([await says(back), await says(first), await says(second)]).toEqual(now);
  }, 60_000);

  it('a merged request taken back by an undo: the merge carries the revert line, the digest and history count it', async () => {
    const { w, undo } = await undoWorld('undo_digest');
    const { ctx, forge, repo, store } = w;
    Object.assign(ctx, { tracker: new FakeTracker() });
    ctx.config.deploy = { ...DEPLOY, tracker: { kind: 'github', repo } } as unknown as typeof DEPLOY;
    const userToken = 'gho_TestUserToken0123456789abcdefABCDEF';
    forge.addUser(userToken, { ...OWNER });
    /** Asked for, accepted, published, approved by the owner and merged by the service. */
    const through = async (input: UndoInput): Promise<{ key: string; runId: string; mergeSha: string }> => {
      const out = await handleUndo(ctx, input, caller());
      if (out.state !== 'triaged') throw new Error(out.state);
      const { key, version, sha256 } = out;
      const { runId } = await handleAccept(ctx, { key, confirmKey: key, version, sha256, userToken }, caller());
      await w.run.worker.tick();
      const published = await store.getRun(runId);
      if (!published?.headSha || !published.prNumber) throw new Error('not published');
      // As the review poller leaves it: in review, CI green, the owner's approval on the head.
      await w.db.admin(`UPDATE runs SET wait_kind = 'review' WHERE id = $1`, [runId]);
      forge.setCheck(repo, published.headSha, 'ci/test', 'success');
      forge.addReview(repo, published.prNumber, {
        authorId: OWNER.id,
        state: 'approved',
        commitSha: published.headSha,
      });
      const run = await store.getRun(runId);
      const item = await store.getWorkItemByKey(key);
      if (!run || !item) throw new Error('gone');
      const pr = await forge.getPR(repo, published.prNumber);
      const checks = [{ name: 'ci/test', status: 'success' as const }];
      expect(await tryMerge(ctx, { run, item, pr, repo, checks }, () => true)).toBe('merged');
      const merged = await forge.getPR(repo, published.prNumber);
      expect(merged.state).toBe('merged');
      return { key, runId, mergeSha: merged.mergeSha as string };
    };
    const first = await through({ app: 'my-app', to: undo.commit });
    const second = await through({ key: first.key });
    // The squash commit on the default branch says which merge it takes back, whatever GitHub's
    // default squash message: the service sends the body itself.
    const main = await forge.defaultBranch(repo);
    expect(main.sha).toBe(second.mergeSha);
    expect(await messageOf(w, main.sha)).toContain(`This reverts commit ${first.mergeSha}.`);
    // ...and the digest's number 3 reads it there: the take-back counts as a revert of the first.
    const reverts = await readReverts(forge, [repo], new Date(Date.now() - DAY), new Date(Date.now() + DAY));
    expect(reverts).toContainEqual(expect.objectContaining({ reverted: first.mergeSha }));

    // The digest's week: the first request, merged in it, is taken back; the second is not.
    const mergedAt = (await store.latestRunLog({ runId: first.runId, event: 'merge.decision' }))?.at;
    const week = isoWeekOf(new Date(mergedAt ?? Date.now()));
    // Needs-you is another action's (not wired here); nothing needs anyone.
    const invoker = { call: async () => ({ rows: [], briefsTotal: 0, openSessionPrs: 0, forgeUnavailable: false }) };
    const digest = await createDigests({ ...ctx, invoker } as unknown as DigestContext).build(week, caller());
    expect(digest.takenBack).toEqual([{ app: 'my-app', count: 1 }]);

    // History shows the first as taken back, by the second; the second is still merged.
    const rows = await history(ctx, { app: 'my-app' }, caller());
    const row = (k: string) => rows.items.find((i) => i.key === k);
    expect(row(first.key)).toMatchObject({ state: 'taken-back', takenBackBy: second.key });
    expect(row(second.key)).toMatchObject({ state: 'merged' });
    expect(row(second.key)).not.toHaveProperty('takenBackBy');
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
    // Going back to a version takes back no one merge: no revert line.
    expect(await messageOf(w, (await w.store.getRun(ok.run.id))?.headSha)).not.toContain('This reverts commit');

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

  it('main moved after the accept: still publishes exactly what was accepted, on the accepted head', async () => {
    const { w, push, undo } = await undoWorld('undo_moved');
    const { run } = await queuedRun(w, draftOf(undo));
    await push({ 'newer.ts': 'newer\n' });
    await w.run.worker.tick();
    const now = await w.store.getRun(run.id);
    expect(now).toMatchObject({ state: 'waiting', waitKind: 'ci', prNumber: expect.any(Number) });
    expect(await pushedOf(w, now?.headSha)).toEqual([undo.tree, undo.head]);
  }, 60_000);

  it('a brief stored without its result: the step refuses it, and `status` still answers', async () => {
    const { w, undo } = await undoWorld('undo_no_tree');
    const { run, item } = await queuedRun(w, draftOf(undo));
    const body = { ...draftOf(undo), undo: { ...undo, tree: undefined } };
    const getBrief = w.store.getBrief.bind(w.store);
    const getLatest = w.store.getLatestBrief.bind(w.store);
    const old = <B extends object | null>(b: B): B => b && ({ ...b, body, sha256: briefSha256(body as never) } as B);
    w.store.getBrief = async (id) => old(await getBrief(id));
    w.store.getLatestBrief = async (id) => old(await getLatest(id));
    await w.run.worker.tick();
    expect(await w.store.getRun(run.id)).toMatchObject({ state: 'failed', reason: 'preflight', headSha: null });
    const s = ACTIONS.status.output.parse(await w.http.call('status', { key: item.key }));
    if (s.kind !== 'item') throw new Error(s.kind);
    expect(s.brief).toMatchObject({ title: 'Take back GH-1' });
    expect(s.brief?.undo).toBeUndefined();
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

  it('pushed before a crash, then the app and the settings change: the redo opens the pull request', async () => {
    const { w, push, undo } = await undoWorld('undo_pushed');
    const { run } = await queuedRun(w, draftOf(undo));
    const open = w.forge.openOrUpdatePR.bind(w.forge);
    w.forge.openOrUpdatePR = async () => {
      const fromSha = (await w.store.getRun(run.id))?.headSha ?? null;
      await w.store.requeueRun({ runId: run.id, fromSha, stepCapMs: 60_000, now: new Date(), actor: 'service' });
      throw new Error('gone');
    };
    await w.run.worker.tick();
    w.forge.openOrUpdatePR = open;
    const pushed = await w.store.getRun(run.id);
    expect(await pushedOf(w, pushed?.headSha)).toEqual([undo.tree, undo.head]);

    await push({ 'newer.ts': 'newer\n' });
    const config = w.applied.current();
    if (!config) throw new Error('no config');
    // Worked out now, `b.ts` would stay: another result.
    const denied = { ...config, policy: { ...config.policy, deny: [...config.policy.deny, 'b.ts'] } };
    w.applied.current = () => denied;
    await w.run.worker.tick();
    expect(await w.store.getRun(run.id)).toMatchObject({
      state: 'waiting',
      waitKind: 'ci',
      headSha: pushed?.headSha,
      prNumber: expect.any(Number),
    });
  }, 60_000);

  it('a pushed commit with other files than the accepted ones gets no pull request', async () => {
    const { w, undo } = await undoWorld('undo_pushed_other');
    const { run } = await queuedRun(w, draftOf(undo));
    const open = w.forge.openOrUpdatePR.bind(w.forge);
    w.forge.openOrUpdatePR = async () => {
      const fromSha = await w.forge.pushAs(w.repo, run.branch, { authorId: OWNER.id, files: { 'extra.ts': 'x\n' } });
      await w.store.updateRun(run.id, { headSha: fromSha });
      await w.store.requeueRun({ runId: run.id, fromSha, stepCapMs: 60_000, now: new Date(), actor: 'service' });
      throw new Error('gone');
    };
    await w.run.worker.tick();
    w.forge.openOrUpdatePR = open;
    expect(await w.store.getRun(run.id)).toMatchObject({ state: 'queued', prNumber: null });
    await w.run.worker.tick();
    expect(await w.store.getRun(run.id)).toMatchObject({ state: 'failed', reason: 'preflight', prNumber: null });
    const ended = await w.store.latestRunLog({ runId: run.id, event: 'run.transition' });
    expect(ended?.data).toMatchObject({ to: 'failed', check: 'undo-moved' });
  }, 60_000);

  it('other files than the accepted ones at the last moment: nothing is pushed', async () => {
    const { w, undo } = await undoWorld('undo_other_files');
    const { run } = await queuedRun(w, draftOf(undo));
    const { publisher } = w.ctx;
    const publish = publisher.publishStep.bind(publisher);
    publisher.publishStep = async (runId, stepId, worktree, extras) => {
      const entries = await readTar(worktree);
      const a = entries.find((e) => e.path === 'a.ts') as { content: Buffer };
      a.content = Buffer.from('other\n');
      return publish(runId, stepId, tarFromEntries(entries), extras);
    };
    await w.run.worker.tick();
    await expectMoved(w, run.id);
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

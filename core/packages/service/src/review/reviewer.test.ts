// `Reviewer.reviewHead` (plan-v0.2 §3.3, V2-5) on the real store (dev-pg) and FakeForge, with
// WP-12's executor and V2-4's session lane stubbed. With no `runId`: a run-less verify step on
// the session head, the brief posted and `factory/verify` set by the v0.1 rule, never a merge.
import { REVIEW_SLOT_STATUS_CONTEXT, type Run, VERIFY_STATUS_CONTEXT, type WorkItem } from '@asf/api';
import type { Pr } from '@asf/seams';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { type ReviewHeadResult, SESSION_VERIFY_OVERLAY, StartRefused, StepPaused } from '../context.js';
import { chooseTier } from '../gates/tier.js';
import { appOfRepo } from './reviewer.js';
import { ciChecks } from './rules.js';
import { effectiveConfig, type Harness, makeHarness, reviewBrief, waitingRun } from './testing/context.js';
import { baseUrl, freshDatabase, type TestDb } from './testing/db.js';
import { postReview } from './verify.js';

const d = baseUrl ? describe : describe.skip;
const NONE: ReviewHeadResult = { posted: false, statusSet: null, verdict: null };

d('Reviewer.reviewHead', () => {
  let db: TestDb;
  let h: Harness;
  let merges: number[];

  beforeAll(async () => {
    db = await freshDatabase('reviewer');
  });
  afterAll(async () => {
    await db?.drop();
  });
  beforeEach(async () => {
    h = await makeHarness(db.store);
    merges = [];
    const merge = h.forge.merge.bind(h.forge);
    h.forge.merge = async (r, n, sha, title) => {
      merges.push(n);
      return merge(r, n, sha, title);
    };
  });
  afterEach(async () => {
    for (const r of await db.store.listRuns({ states: ['waiting', 'running', 'queued'] })) {
      await h.control.kill(r.id, 'killed', 'service');
    }
    await h.forge.cleanup();
    // No session review ever merges anything (v0.2 §3.3; attended lane).
    expect(merges).toEqual([]);
  });

  /**
   * An item with an accepted brief whose run was killed, and the owner's ready session pull
   * request on `session/<key>` holding a slot, with green CI on its head.
   */
  async function sessionPr(files: Record<string, string> = { 'src/export.ts': 'export const x = 3;\n' }) {
    const { run, item } = await waitingRun(h);
    await h.control.kill(run.id, 'killed', 'service');
    const branch = `session/${item.key}`;
    const head = await h.forge.pushAs(h.repo, branch, { authorId: h.forge.owner.id, files });
    const pr = await h.forge.openPrAs(h.repo, { branch, title: 'my session', authorId: h.forge.owner.id });
    h.forge.setCheck(h.repo, head, 'ci/test', 'success');
    h.lane.held.add(pr.number);
    return { run, item: item as WorkItem, pr, head };
  }

  const review = (item: WorkItem, run: Run, pr: Pr) =>
    h.ctx.reviewer.reviewHead({ workItemId: item.id, repo: h.repo, pr, briefId: run.briefId });

  it('with no runId: a run-less verify step on the head, the brief posted, factory/verify set, no merge', async () => {
    const { run, item, pr, head } = await sessionPr();
    const main = await h.forge.defaultBranch(h.repo);
    h.steps.push({ result: { structured: reviewBrief('pass') } });

    expect(await review(item, run, pr)).toEqual({ posted: true, statusSet: 'success', verdict: 'pass' });

    const call = h.steps.calls[0];
    expect(call).toMatchObject({ kind: 'verify', workItemId: item.id, stdinText: 'Verify.' });
    expect(call).not.toHaveProperty('runId');
    expect(call?.checkout).toEqual({ repo: h.repo, commit: head, overlayProtected: SESSION_VERIFY_OVERLAY });
    expect(call?.budgetMs).toBe(45 * 60_000);
    // The diff from the merge base with the default branch: the session's own change only.
    expect(call?.input).toMatchObject({ kind: 'verify', key: item.key, baseSha: main.sha, headSha: head });
    expect((call?.input as { diff: string } | undefined)?.diff).toContain('+export const x = 3;');
    expect(call?.input).toMatchObject({ checks: [{ name: 'ci/test', status: 'success' }] });

    const steps = await db.store.listSessionVerifySteps(item.id, head);
    expect(steps).toHaveLength(1);
    expect(steps[0]).toMatchObject({ runId: null, kind: 'verify', commitSha: head });

    expect(await h.forge.checks(h.repo, head)).toContainEqual({ name: VERIFY_STATUS_CONTEXT, status: 'success' });
    const comments = h.forge.comments(h.repo, pr.number);
    expect(comments).toHaveLength(1);
    expect(comments[0]).toContain(`### Review brief · ${item.key} · session pull request`);
    expect(comments[0]).toContain(`Head \`${head.slice(0, 12)}\``);
    expect(comments[0]).toContain('the factory never merges a session pull request');
    expect(comments[0]).not.toContain(run.id);
    // The killed run is untouched; no run was created or moved.
    expect(await db.store.getRun(run.id)).toMatchObject({ state: 'cancelled' });
    expect(await db.store.listRuns({ workItemId: item.id })).toHaveLength(1);
    expect((await h.forge.getPR(h.repo, pr.number)).state).toBe('open');
  });

  it('sets factory/verify by the v0.1 rule: an unmet criterion is failure and full review', async () => {
    const { run, item, pr, head } = await sessionPr();
    h.steps.push({ result: { structured: reviewBrief('pass', 'no') } });
    expect(await review(item, run, pr)).toEqual({ posted: true, statusSet: 'failure', verdict: 'pass' });
    expect(await h.forge.checks(h.repo, head)).toContainEqual({ name: VERIFY_STATUS_CONTEXT, status: 'failure' });
    expect(h.forge.comments(h.repo, pr.number)[0]).toContain('tier **full review**');
  });

  it('a session head with no checks at all is reviewed, but CI is not green: failure (no-checks)', async () => {
    const { run, item } = await waitingRun(h);
    await h.control.kill(run.id, 'killed', 'service');
    const branch = `session/${item.key}`;
    const head = await h.forge.pushAs(h.repo, branch, { authorId: h.forge.owner.id, files: { 'a.txt': 'a\n' } });
    const pr = await h.forge.openPrAs(h.repo, { branch, title: 't', authorId: h.forge.owner.id });
    h.lane.held.add(pr.number);
    h.steps.push({ result: { structured: reviewBrief('pass') } });
    expect(await review(item as WorkItem, run, pr)).toEqual({ posted: true, statusSet: 'failure', verdict: 'pass' });
    expect(await h.forge.checks(h.repo, head)).toContainEqual({ name: VERIFY_STATUS_CONTEXT, status: 'failure' });
    expect(h.forge.comments(h.repo, pr.number)[0]).toContain('no checks ran');
  });

  it('inv-05 (extended): a session change to .claude/settings.json is in the diff, the overlay is asked for, the brief lists the hit', async () => {
    const { run, item, pr } = await sessionPr({ '.claude/settings.json': '{"hooks":{}}\n' });
    h.steps.push({ result: { structured: reviewBrief('pass') } });
    expect((await review(item, run, pr)).posted).toBe(true);
    const call = h.steps.calls[0];
    expect(call?.checkout?.overlayProtected).toEqual(SESSION_VERIFY_OVERLAY);
    expect(SESSION_VERIFY_OVERLAY).toEqual(expect.arrayContaining(['.claude', '.mcp.json']));
    expect((call?.input as { diff: string } | undefined)?.diff).toContain('.claude/settings.json');
    const comment = h.forge.comments(h.repo, pr.number)[0] ?? '';
    expect(comment).toMatch(/Never-auto-merge paths: `\.claude\/settings\.json` \(/);
    expect(comment).toContain('tier **full review**');
  });

  it('a pending factory/review-slot status is not a check: the review sees only CI', async () => {
    const { run, item, pr, head } = await sessionPr();
    await h.forge.setStatus(h.repo, head, REVIEW_SLOT_STATUS_CONTEXT, 'pending', 'waiting for a review slot, 1 ahead');
    h.steps.push({ result: { structured: reviewBrief('pass') } });
    expect(await review(item, run, pr)).toEqual({ posted: true, statusSet: 'success', verdict: 'pass' });
    expect(h.steps.calls[0]?.input).toMatchObject({ checks: [{ name: 'ci/test', status: 'success' }] });
    const comment = h.forge.comments(h.repo, pr.number)[0] ?? '';
    expect(comment).toContain('- Checks: 1 (1 success)');
    expect(comment).not.toContain('review-slot');
  });

  describe('posts nothing for the old head', () => {
    it('when the head moved during the step', async () => {
      const { run, item, pr, head } = await sessionPr();
      h.steps.push({
        result: { structured: reviewBrief('pass') },
        during: async () => {
          await h.forge.pushAs(h.repo, pr.headRef, { authorId: h.forge.owner.id, files: { 'b.txt': 'b\n' } });
        },
      });
      expect(await review(item, run, pr)).toMatchObject(NONE);
      expect(h.steps.calls).toHaveLength(1);
      expect(h.forge.comments(h.repo, pr.number)).toEqual([]);
      expect((await h.forge.checks(h.repo, head)).some((c) => c.name === VERIFY_STATUS_CONTEXT)).toBe(false);
    });

    it('when the slot was lost during the step', async () => {
      const { run, item, pr, head } = await sessionPr();
      h.steps.push({ result: { structured: reviewBrief('pass') }, during: () => void h.lane.held.clear() });
      expect(await review(item, run, pr)).toMatchObject(NONE);
      expect(h.forge.comments(h.repo, pr.number)).toEqual([]);
      expect((await h.forge.checks(h.repo, head)).some((c) => c.name === VERIFY_STATUS_CONTEXT)).toBe(false);
    });

    it('when the pull request was set back to draft or closed during the step', async () => {
      const a = await sessionPr();
      h.steps.push({
        result: { structured: reviewBrief('pass') },
        during: () => h.forge.setDraft(h.repo, a.pr.number, true),
      });
      expect(await review(a.item, a.run, a.pr)).toMatchObject(NONE);
      expect(h.forge.comments(h.repo, a.pr.number)).toEqual([]);

      const b = await sessionPr();
      h.steps.push({ result: { structured: reviewBrief('pass') }, during: () => h.forge.closePr(h.repo, b.pr.number) });
      expect(await review(b.item, b.run, b.pr)).toMatchObject(NONE);
      expect(h.forge.comments(h.repo, b.pr.number)).toEqual([]);
    });

    it("V2-9 (V2-4 request 1): when the caller's stillWanted says no or throws, though our own lane read still holds the slot", async () => {
      for (const stillWanted of [async () => false, async () => Promise.reject(new Error('lane gone'))]) {
        const { run, item, pr, head } = await sessionPr();
        let asked = 0;
        h.steps.push({ result: { structured: reviewBrief('pass') } });
        const r = await h.ctx.reviewer.reviewHead({
          workItemId: item.id,
          repo: h.repo,
          pr,
          briefId: run.briefId,
          stillWanted: () => {
            asked += 1;
            return stillWanted();
          },
        });
        expect(r).toMatchObject(NONE);
        // Asked once, after the step ran (the step happened: an attempt was spent).
        expect(asked).toBe(1);
        expect(h.lane.held.has(pr.number)).toBe(true);
        expect(h.forge.comments(h.repo, pr.number)).toEqual([]);
        expect((await h.forge.checks(h.repo, head)).some((c) => c.name === VERIFY_STATUS_CONTEXT)).toBe(false);
      }
      // A caller that still wants the head gets its brief as before.
      const ok = await sessionPr();
      h.steps.push({ result: { structured: reviewBrief('pass') } });
      const r = await h.ctx.reviewer.reviewHead({
        workItemId: ok.item.id,
        repo: h.repo,
        pr: ok.pr,
        briefId: ok.run.briefId,
        stillWanted: async () => true,
      });
      expect(r).toMatchObject({ posted: true, verdict: 'pass' });
    });

    it('review nit: the slot is asked again right before the comment; a no then posts no comment', async () => {
      const { run, item, pr } = await sessionPr();
      const answers = [true, false];
      h.steps.push({ result: { structured: reviewBrief('pass') } });
      const r = await h.ctx.reviewer.reviewHead({
        workItemId: item.id,
        repo: h.repo,
        pr,
        briefId: run.briefId,
        stillWanted: async () => answers.shift() ?? false,
      });
      expect(answers).toEqual([]);
      expect(r).toMatchObject({ posted: false, verdict: null });
      expect(h.forge.comments(h.repo, pr.number)).toEqual([]);
    });

    it('review m7: onPosted is called with the verdict right after the comment', async () => {
      const { run, item, pr } = await sessionPr();
      const seen: string[] = [];
      h.steps.push({ result: { structured: reviewBrief('pass') } });
      await h.ctx.reviewer.reviewHead({
        workItemId: item.id,
        repo: h.repo,
        pr,
        briefId: run.briefId,
        onPosted: async (v) => {
          seen.push(`${v}:${h.forge.comments(h.repo, pr.number).length}`);
        },
      });
      expect(seen).toEqual(['pass:1']);
    });

    it('when the session lane cannot be read (fail closed)', async () => {
      const { run, item, pr, head } = await sessionPr();
      h.steps.push({
        result: { structured: reviewBrief('pass') },
        during: () => {
          h.lane.fail = true;
        },
      });
      expect(await review(item, run, pr)).toMatchObject(NONE);
      expect(h.forge.comments(h.repo, pr.number)).toEqual([]);
      expect((await h.forge.checks(h.repo, head)).some((c) => c.name === VERIFY_STATUS_CONTEXT)).toBe(false);
    });
  });

  describe('starts no step', () => {
    it('for a draft, a closed pull request, or a branch other than session/<the item key>', async () => {
      const a = await sessionPr();
      h.forge.setDraft(h.repo, a.pr.number, true);
      expect(await review(a.item, a.run, await h.forge.getPR(h.repo, a.pr.number))).toMatchObject(NONE);
      await h.forge.closePr(h.repo, a.pr.number);
      expect(await review(a.item, a.run, await h.forge.getPR(h.repo, a.pr.number))).toMatchObject(NONE);

      const b = await sessionPr();
      const other = await waitingRun(h);
      // Another item's session pull request does not carry this item's brief.
      expect(await review(other.item, other.run, b.pr)).toMatchObject(NONE);
      // An owner pull request on any other branch has no item (§3.1).
      await h.forge.pushAs(h.repo, 'feature/x', { authorId: h.forge.owner.id, files: { 'c.txt': 'c\n' } });
      const loose = await h.forge.openPrAs(h.repo, { branch: 'feature/x', title: 'x', authorId: h.forge.owner.id });
      expect(await review(b.item, b.run, loose)).toMatchObject(NONE);
      expect(h.steps.calls).toHaveLength(0);
    });

    it('without the item accepted brief (another brief id, or another item brief)', async () => {
      const a = await sessionPr();
      const b = await waitingRun(h);
      expect(
        await h.ctx.reviewer.reviewHead({ workItemId: a.item.id, repo: h.repo, pr: a.pr, briefId: b.run.briefId }),
      ).toMatchObject(NONE);
      expect(
        await h.ctx.reviewer.reviewHead({
          workItemId: a.item.id,
          repo: h.repo,
          pr: a.pr,
          briefId: '00000000-0000-4000-8000-000000000000',
        }),
      ).toMatchObject(NONE);
      expect(h.steps.calls).toHaveLength(0);
    });

    it('while a check on the head is still running', async () => {
      const { run, item, pr, head } = await sessionPr();
      h.forge.setCheck(h.repo, head, 'ci/lint', 'pending');
      expect(await review(item, run, pr)).toMatchObject(NONE);
      expect(h.steps.calls).toHaveLength(0);
    });

    it('without an applied config, or for a repo no app names (fail closed)', async () => {
      const { run, item, pr } = await sessionPr();
      const saved = h.config.current;
      h.config.current = null;
      expect(await review(item, run, pr)).toMatchObject(NONE);
      h.config.current = saved;
      expect(
        await h.ctx.reviewer.reviewHead({
          workItemId: item.id,
          repo: { owner: h.repo.owner, name: 'elsewhere' },
          pr,
          briefId: run.briefId,
        }),
      ).toMatchObject(NONE);
      expect(h.steps.calls).toHaveLength(0);
    });
  });

  it('review M2: says why it made no step', async () => {
    const reasonOf = async (i: Parameters<typeof h.ctx.reviewer.reviewHead>[0]) =>
      (await h.ctx.reviewer.reviewHead(i)).reason;
    const a = await sessionPr();
    const base = { workItemId: a.item.id, repo: h.repo, pr: a.pr, briefId: a.run.briefId };
    expect(await reasonOf({ ...base, pr: { ...a.pr, draft: true } })).toBe('not-ready');
    expect(await reasonOf({ ...base, briefId: '00000000-0000-4000-8000-000000000000' })).toBe('no-accepted-brief');
    expect(await reasonOf({ ...base, repo: { owner: h.repo.owner, name: 'elsewhere' } })).toBe('app-ambiguous');
    h.forge.setCheck(h.repo, a.head, 'ci/lint', 'pending');
    expect(await reasonOf(base)).toBe('checks-pending');
    const saved = h.config.current;
    h.config.current = null;
    expect(await reasonOf(base)).toBe('no-config');
    h.config.current = saved;
    expect(h.steps.calls).toHaveLength(0);
  });

  describe('a step that gives no review posts nothing and sets no status', () => {
    const cases: [string, Parameters<Harness['steps']['push']>[0]][] = [
      ['a bad output', { result: { structured: { verdict: 'pass' } } }],
      ['a timeout', { timedOut: true, result: { ok: false } }],
      ['a kill', { killed: true, result: { ok: false } }],
      ['a pause before the step', { throws: new StepPaused() }],
      ['a preflight refusal', { throws: new StartRefused('preflight', ['harness-config']) }],
      ['an executor failure', { throws: new Error('boom') }],
    ];
    for (const [name, script] of cases) {
      it(name, async () => {
        const { run, item, pr, head } = await sessionPr();
        h.steps.push(script);
        expect(await review(item, run, pr)).toMatchObject(NONE);
        expect(h.forge.comments(h.repo, pr.number)).toEqual([]);
        expect((await h.forge.checks(h.repo, head)).some((c) => c.name === VERIFY_STATUS_CONTEXT)).toBe(false);
      });
    }
  });

  it('a comment the forge refuses is not posted, though the status was set', async () => {
    const { run, item, pr } = await sessionPr();
    h.forge.comment = async () => {
      throw new Error('forge down');
    };
    h.steps.push({ result: { structured: reviewBrief('concerns') } });
    expect(await review(item, run, pr)).toEqual({ posted: false, statusSet: 'failure', verdict: null });
    expect(h.warnings).toContain('review.comment_failed');
  });

  describe('with a runId: the v0.1 verify of a run pull request', () => {
    it('reviews the run head, posts the run brief and moves the run to the review wait', async () => {
      const { run, item, pr } = await waitingRun(h);
      h.forge.setCheck(h.repo, run.headSha as string, 'ci/test', 'success');
      h.steps.push({ result: { structured: reviewBrief('pass') } });
      const res = await h.ctx.reviewer.reviewHead({
        workItemId: item.id,
        runId: run.id,
        repo: h.repo,
        pr,
        briefId: run.briefId,
      });
      expect(res).toEqual({ posted: true, statusSet: 'success', verdict: 'pass' });
      expect(h.steps.calls[0]).toMatchObject({ kind: 'verify', runId: run.id });
      expect(h.steps.calls[0]?.checkout).toEqual({ repo: h.repo, commit: run.headSha });
      expect(h.forge.comments(h.repo, pr.number).at(-1)).toContain(`Review brief · ${item.key} · run ${run.id}`);
      expect(await db.store.getRun(run.id)).toMatchObject({
        state: 'waiting',
        waitKind: 'review',
        tier: 'approve-merge',
      });
    });

    it('V3-15 fix (inv-23): the run review brief is stamped, and posted once per head however often it is posted', async () => {
      const { run, item, pr } = await waitingRun(h);
      h.forge.setCheck(h.repo, run.headSha as string, 'ci/test', 'success');
      h.steps.push({ result: { structured: reviewBrief('pass') } });
      await h.ctx.reviewer.reviewHead({ workItemId: item.id, runId: run.id, repo: h.repo, pr, briefId: run.briefId });
      const comments = h.forge.comments(h.repo, pr.number);
      expect(comments.at(-1)?.trimEnd().split('\n').at(-1)).toBe(
        `factory-stamp: review-brief run=${run.id} head=${pr.headSha}`,
      );
      // A verify redone after a crash posts the same brief again: nothing new appears.
      const config = h.ctx.factory.current();
      if (!config) throw new Error('no config');
      const again = await postReview(
        h.ctx,
        {
          key: item.key,
          workItemId: item.id,
          app: run.app,
          runId: run.id,
          repo: h.repo,
          pr,
          config,
          checks: [{ name: 'ci/test', status: 'success' }],
          baseSha: pr.baseSha,
          brief: { title: 'T', intent: 'I', acceptance: ['c'] },
          budgetMs: 60_000,
          origin: 'person',
        },
        reviewBrief('pass'),
        false,
      );
      expect(again.posted).toBe(true);
      expect(h.forge.comments(h.repo, pr.number)).toHaveLength(comments.length);
    });

    it('does nothing for a run that is not waiting on CI at that head, or another item or brief', async () => {
      const { run, item, pr } = await waitingRun(h);
      h.forge.setCheck(h.repo, run.headSha as string, 'ci/test', 'success');
      const other = await waitingRun(h);
      const base = { workItemId: item.id, runId: run.id, repo: h.repo, pr, briefId: run.briefId };
      expect(await h.ctx.reviewer.reviewHead({ ...base, pr: { ...pr, headSha: 'f'.repeat(40) } })).toMatchObject(NONE);
      expect(await h.ctx.reviewer.reviewHead({ ...base, workItemId: other.item.id })).toMatchObject(NONE);
      expect(await h.ctx.reviewer.reviewHead({ ...base, briefId: other.run.briefId })).toMatchObject(NONE);
      expect(await h.ctx.reviewer.reviewHead({ ...base, pr: other.pr })).toMatchObject(NONE);
      h.forge.setCheck(h.repo, run.headSha as string, 'ci/lint', 'pending');
      expect(await h.ctx.reviewer.reviewHead(base)).toMatchObject(NONE);
      await h.control.kill(run.id, 'killed', 'service');
      expect(await h.ctx.reviewer.reviewHead(base)).toMatchObject(NONE);
      expect(h.steps.calls).toHaveLength(0);
    });
  });
});

describe('factory/* statuses are the service own (plan-v0.2 §3.2 step 4)', () => {
  it('ciChecks drops factory/review-slot as well as factory/verify', () => {
    expect(
      ciChecks([
        { name: REVIEW_SLOT_STATUS_CONTEXT, status: 'pending' },
        { name: VERIFY_STATUS_CONTEXT, status: 'failure' },
        { name: 'ci', status: 'success' },
      ]),
    ).toEqual([{ name: 'ci', status: 'success' }]);
  });

  it('the tier counts no factory/* status as a check run', () => {
    const config = effectiveConfig({ owner: 'o', name: 'r' }, 'a'.repeat(40), {
      approveMerge: { maxLines: 200, require: [] },
    });
    const pr = { files: ['a.ts'], additions: 1, deletions: 0 };
    const only = [
      { name: REVIEW_SLOT_STATUS_CONTEXT, status: 'success' },
      { name: VERIFY_STATUS_CONTEXT, status: 'success' },
    ];
    expect(chooseTier({ app: 'my-app', pr, checks: only, config, diffTruncated: false }).reasons).toEqual([
      'no-checks',
    ]);
    expect(
      chooseTier({
        app: 'my-app',
        pr,
        checks: [...only, { name: 'ci', status: 'success' }],
        config,
        diffTruncated: false,
      }),
    ).toEqual({ tier: 'approve-merge', reasons: [] });
  });

  it('appOfRepo matches the repo case-insensitively and refuses an ambiguous or unknown one', () => {
    const config = effectiveConfig({ owner: 'Acme', name: 'App' }, 'a'.repeat(40));
    expect(appOfRepo(config, { owner: 'acme', name: 'app' })).toBe('my-app');
    expect(appOfRepo(config, { owner: 'acme', name: 'other' })).toBeNull();
    const twice = {
      ...config,
      apps: { a: { repo: { owner: 'acme', name: 'app' } }, b: { repo: { owner: 'ACME', name: 'APP' } } },
    };
    expect(appOfRepo(twice, { owner: 'acme', name: 'app' })).toBeNull();
  });
});

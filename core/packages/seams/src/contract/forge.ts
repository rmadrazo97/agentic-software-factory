// forgeContract (plan §4, §11): every forge adapter and the fake run it. The adapter must give
// back a real local bare `gitDir` from `mirror`; the suite makes commits there with plumbing.
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import {
  GITHUB_ROLES,
  type GitHubRole,
  isRepoWriter,
  LOCKFILE_MAX_DEPTH,
  LOCKFILE_TABLE,
  type LockfileName,
  REPO_PERMISSIONS,
  REVIEW_SLOT_STATUS_CONTEXT,
  VERIFY_STATUS_CONTEXT,
} from '@asf/api';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ForgeError } from '../errors.js';
import { commitFiles, git, revParse } from '../git.js';
import { COLLABORATORS_LIMIT, FAILURE_ANNOTATION_LIMITS } from '../rules.js';
import type { BranchRules, FailureAnnotation, Forge, Repo, ReviewState } from '../types.js';

export interface ForgeContractEnv {
  forge: Forge;
  /** A repo the App is installed on; its default branch has at least one commit. */
  repo: Repo;
  /** A valid user token and the user it belongs to (the owner, a code owner of `repo`). */
  user: { token: string; login: string; id: number };
  /** What `branchRules` reports for the default branch. */
  defaultBranchRules: BranchRules;
  /** Submits a review on PR `n` as another user (the App cannot review as the owner). */
  arrangeReview(n: number, r: { authorId: number; state: ReviewState; commitSha: string; body: string }): Promise<void>;
  /** Dismisses review `id` of PR `n`. Optional: without it the dismissal case is skipped. */
  arrangeDismissal?(n: number, id: number): Promise<void>;
  /**
   * v0.2: sets PR `n` to draft or ready, as its author would. Optional: without it the draft
   * case is skipped (the forge seam itself has no draft toggle; the service only reads `draft`).
   */
  arrangeDraft?(n: number, draft: boolean): Promise<void>;
  /**
   * v0.3 (§3.5): makes a new commit holding `files` on top of the default branch and tags it
   * `tag`, as a pack release would, moving no branch (#4: only the tag reaches it); returns the
   * commit and its tree. Optional: without it the tagged-commit cases are skipped (the forge seam
   * has no tag method; the service only reads).
   */
  arrangeTag?(tag: string, files: Record<string, string>): Promise<{ commit: string; tree: string }>;
  /**
   * #4: makes the forge refuse a fetch by SHA of the tagged commits `arrangeTag` makes (as a forge
   * serving only advertised refs would), or serve them again. Optional: without it the tag
   * fallback case is skipped.
   */
  arrangeRefuseShaFetch?(on: boolean): Promise<void>;
  /** v0.3 (inv-27): a user token that has expired; without it the expiry case is skipped. */
  expiredUserToken?: string;
  /**
   * Console reviews (RV-3): a review-client token (not `user.token`'s client) and the person it
   * belongs to, who may review pull requests on `repo` but is not their author. Optional: without
   * it, or on a forge without `verifyReviewSession` and `submitReview`, those cases are skipped.
   */
  reviewUser?: { token: string; login: string; id: number };
  /**
   * Remote MCP door (spec 5.2): a token of the remote door client (not `user.token`'s client, not
   * `reviewUser`'s) and the person it belongs to. Optional: without it those cases are skipped.
   */
  remoteDoorUser?: { token: string; login: string; id: number };
  /**
   * Console reviews (RV-3): opens an open pull request on `repo` authored by `reviewUser` (a branch
   * and commit of its own), and returns its number and head. Optional: without it the self-review
   * case is skipped.
   */
  arrangeReviewUserPr?(): Promise<{ n: number; headSha: string }>;
  /**
   * v0.3 (§3.3, request V3-11): posts `body` on PR `n` as another author (a person). Optional:
   * without it the foreign-comment part of the `ownComments` case is skipped.
   */
  arrangeForeignComment?(n: number, body: string): Promise<void>;
  /**
   * v0.8 (decision 60): gives user `userId` (created if the forge needs a user) role `p` on `repo`.
   * GitHub sign-in, plan item 5: `triage` and `maintain` too (their legacy permission reads `read`
   * and `write`). Optional: without it only the owner and the unknown user are checked.
   */
  arrangePermission?(userId: number, p: 'write' | 'read' | 'triage' | 'maintain'): Promise<void>;
  /** Makes `userId` a user of the forge with no role on `repo` (private). Optional: skipped without it. */
  arrangeStranger?(userId: number): Promise<void>;
  /** Hides `repo` from the factory, as when its access is taken away. Optional: skipped without it. */
  arrangeHidden?(hidden: boolean): Promise<void>;
  /**
   * v1.x ASK (spike ASK-S1): scripts `canRead` for `repo`: grant or revoke a user's read access, and
   * take the forge's answer down. Optional: without it the four read-access cases are skipped.
   */
  arrangeReadAccess?: {
    grant(user: { login: string; id: number }): Promise<void>;
    revoke(user: { login: string; id: number }): Promise<void>;
    outage(down: boolean): Promise<void>;
  };
  /**
   * Item 3b: check runs finish on `sha`, each with the annotations its tool wrote, of any level.
   * Optional: without it, or on a forge without `failureAnnotations`, those cases are skipped.
   */
  arrangeCheckRuns?(
    sha: string,
    runs: {
      name: string;
      status: 'success' | 'failure';
      annotations: (Omit<FailureAnnotation, 'check'> & { level: 'notice' | 'warning' | 'failure' })[];
    }[],
  ): Promise<void>;
  /** Item 3b: takes `failureAnnotations` down, or back up. Optional: without it that case is skipped. */
  arrangeAnnotationOutage?(down: boolean): Promise<void>;
  /**
   * Spec SA §4.2: scripts `collaborators` for `repo`: gives `user` (created if the forge needs a user)
   * role `roleName`, and takes the forge's answer down. Optional: without it, or on a forge without
   * `collaborators`, only the owner's row is checked.
   */
  arrangeCollaborators?: {
    add(user: { login: string; id: number }, roleName: GitHubRole): Promise<void>;
    outage(down: boolean): Promise<void>;
  };
  cleanup?: () => Promise<void>;
}

async function isForgeError(p: Promise<unknown>, code: ForgeError['code']): Promise<void> {
  const e = await p.then(
    () => null,
    (x: unknown) => x,
  );
  expect(e, `expected ForgeError(${code})`).toBeInstanceOf(ForgeError);
  expect((e as ForgeError).code).toBe(code);
}

/**
 * A `ForgeError` with one of `codes`, whose message carries none of `secrets` and no `ghu_`/`gho_`
 * token at all.
 */
async function refused(p: Promise<unknown>, codes: readonly ForgeError['code'][], secrets: string[]): Promise<void> {
  const e = await p.then(
    () => null,
    (x: unknown) => x,
  );
  expect(e, `expected ForgeError(${codes.join(' | ')})`).toBeInstanceOf(ForgeError);
  expect(codes).toContain((e as ForgeError).code);
  const text = `${(e as Error).message} ${String((e as Error).stack ?? '')}`;
  for (const x of secrets) if (x) expect(text).not.toContain(x);
  expect(text).not.toMatch(/gh[uo]_/);
}

export function forgeContract(name: string, make: () => Promise<ForgeContractEnv>): void {
  describe(`forgeContract: ${name}`, () => {
    let env: ForgeContractEnv;
    let f: Forge;
    let r: Repo;
    beforeAll(async () => {
      env = await make();
      f = env.forge;
      r = env.repo;
    });
    afterAll(async () => {
      await env?.cleanup?.();
    });

    /** A new commit on top of the default branch, in the mirror. */
    async function newCommit(gitDir: string, parent?: string, file = `f-${randomUUID()}.txt`): Promise<string> {
      const base = parent ?? (await f.defaultBranch(r)).sha;
      return commitFiles(gitDir, { parent: base, files: { [file]: `${randomUUID()}\n` }, message: 'contract commit' });
    }

    it('the mirror is bare, current and runs no hook', async () => {
      const { gitDir } = await f.mirror(r);
      expect((await git(['rev-parse', '--is-bare-repository'], { gitDir })).stdout.trim()).toBe('true');
      // Read the repository's own config file: `-c` options on our calls must not mask it.
      const raw = await git(['config', '--file', join(gitDir, 'config'), '--get', 'core.hooksPath'], { check: false });
      expect(raw.stdout.trim()).toBe('/dev/null');
      const head = await f.defaultBranch(r);
      expect(await revParse(gitDir, head.sha)).toBe(head.sha);
      await expect(f.mirror(r)).resolves.toEqual({ gitDir });
    });

    it('readProtected reads files at the default head; a missing path is null', async () => {
      const head = await f.defaultBranch(r);
      const { commit, files } = await f.readProtected(r, ['README.md', 'no/such/file']);
      expect(commit).toBe(head.sha);
      expect(files.get('no/such/file')).toBeNull();
      expect(Buffer.isBuffer(files.get('README.md'))).toBe(true);
    });

    // plan-ofs WP6b (§9): `readProtectedTree`.
    it('readProtectedTree reads a folder at the default head; a missing folder is empty', async () => {
      const head = await f.defaultBranch(r);
      const root = await f.readProtectedTree(r, '');
      expect(root.commit).toBe(head.sha);
      const readme = root.entries.find((e) => e.path === 'README.md');
      expect(readme && Buffer.isBuffer(readme.bytes)).toBe(true);
      expect(readme?.mode).toMatch(/^1006(44|55)$/);
      expect(await f.readProtectedTree(r, `no-such-${randomUUID()}/`)).toEqual({ commit: head.sha, entries: [] });
    });

    it('readProtectedTree reads at a given commit, paths relative to the prefix; an unknown commit is not-found', async (t) => {
      if (!env.arrangeTag) return t.skip();
      const { commit } = await env.arrangeTag(`v0.0.${Math.floor(Math.random() * 1e6)}`, {
        '.factory/factory.yaml': 'schemaVersion: "0.1"\n',
        '.factory/workers/a/worker.md': '---\n---\n',
        'outside.txt': 'not read\n',
      });
      const tree = await f.readProtectedTree(r, '.factory/', commit);
      expect(tree.commit).toBe(commit);
      expect(tree.entries.map((e) => e.path).sort()).toEqual(['factory.yaml', 'workers/a/worker.md']);
      expect(tree.entries.find((e) => e.path === 'factory.yaml')?.bytes.toString('utf8')).toBe(
        'schemaVersion: "0.1"\n',
      );
      await isForgeError(f.readProtectedTree(r, '.factory/', 'f'.repeat(40)), 'not-found');
    });

    // plan-ofs WP6b (§8.1): `resolveTag`, asked of the forge itself.
    it('resolveTag peels an annotated tag to its commit; an unknown or bad tag is not-found', async (t) => {
      if (!env.arrangeTag) return t.skip();
      const tag = `v0.0.${Math.floor(Math.random() * 1e6)}`;
      const { commit } = await env.arrangeTag(tag, { 'tagged.txt': 'x\n' });
      expect(await f.resolveTag(r, tag)).toBe(commit);
      await isForgeError(f.resolveTag(r, `v9.9.${Math.floor(Math.random() * 1e6)}`), 'not-found');
      await isForgeError(f.resolveTag(r, 'bad..name'), 'not-found');
    });

    it('push refuses outside factory/** and changes nothing', async () => {
      const { gitDir } = await f.mirror(r);
      const before = await f.defaultBranch(r);
      const c = await newCommit(gitDir);
      await isForgeError(f.push(r, gitDir, c, before.name, before.sha), 'refused-branch');
      await isForgeError(f.push(r, gitDir, c, 'session/ASF-1', null), 'refused-branch');
      await isForgeError(f.push(r, gitDir, c, 'factory/', null), 'refused-branch');
      await isForgeError(f.push(r, gitDir, c, 'factory/../main', null), 'refused-branch');
      expect((await f.defaultBranch(r)).sha).toBe(before.sha);
    });

    it('push creates, fast-forwards, and fails closed on a moved head; never forces', async () => {
      const { gitDir } = await f.mirror(r);
      const branch = `factory/ASF-1-${randomUUID()}`;
      const c1 = await newCommit(gitDir);
      await f.push(r, gitDir, c1, branch, null);
      expect((await f.listBranches(r)).find((b) => b.name === branch)?.sha).toBe(c1);
      await isForgeError(f.push(r, gitDir, await newCommit(gitDir), branch, null), 'head-moved');
      const c2 = await newCommit(gitDir, c1);
      await isForgeError(f.push(r, gitDir, c2, branch, (await f.defaultBranch(r)).sha), 'head-moved');
      await f.push(r, gitDir, c2, branch, c1);
      const sideways = await newCommit(gitDir, c1);
      await isForgeError(f.push(r, gitDir, sideways, branch, c2), 'not-fast-forward');
      expect((await f.listBranches(r)).find((b) => b.name === branch)?.sha).toBe(c2);
    });

    it('openOrUpdatePR is idempotent; statuses, checks, comments and reviews round-trip', async () => {
      const { gitDir } = await f.mirror(r);
      const branch = `factory/ASF-2-${randomUUID()}`;
      const c1 = await newCommit(gitDir);
      await f.push(r, gitDir, c1, branch, null);
      const pr1 = await f.openOrUpdatePR(r, { branch, title: 'ASF-2: first', body: 'one' });
      const pr2 = await f.openOrUpdatePR(r, { branch, title: 'ASF-2: second', body: 'two' });
      expect(pr2.number).toBe(pr1.number);
      expect(pr2).toMatchObject({ title: 'ASF-2: second', headRef: branch, headSha: c1, state: 'open', draft: false });
      expect(pr2.files.length).toBeGreaterThan(0);
      expect(pr2.additions).toBeGreaterThan(0);
      expect((await f.listOpenPRs(r)).map((p) => p.number)).toContain(pr1.number);
      expect(await f.getPR(r, pr1.number)).toMatchObject({ number: pr1.number, headSha: c1 });

      await f.setStatus(r, c1, VERIFY_STATUS_CONTEXT, 'success', 'review brief: pass');
      expect(await f.checks(r, c1)).toContainEqual({ name: VERIFY_STATUS_CONTEXT, status: 'success' });
      await f.setStatus(r, c1, VERIFY_STATUS_CONTEXT, 'failure', 'superseded');
      const latest = (await f.checks(r, c1)).filter((c) => c.name === VERIFY_STATUS_CONTEXT);
      expect(latest).toEqual([{ name: VERIFY_STATUS_CONTEXT, status: 'failure' }]);

      await f.comment(r, pr1.number, 'review brief');
      await env.arrangeReview(pr1.number, {
        authorId: env.user.id,
        state: 'changes_requested',
        commitSha: c1,
        body: 'fix it',
      });
      const reviews = await f.reviews(r, pr1.number);
      expect(reviews).toContainEqual(
        expect.objectContaining({ authorId: env.user.id, state: 'changes_requested', commitSha: c1, body: 'fix it' }),
      );
      for (const rv of reviews) expect(Number.isInteger(rv.id)).toBe(true);
    });

    it('a dismissed review reads `dismissed`, in place; the author’s earlier review keeps its state', async (t) => {
      if (env.arrangeDismissal === undefined) return t.skip();
      const { gitDir } = await f.mirror(r);
      const branch = `factory/ASF-10-${randomUUID()}`;
      const c1 = await newCommit(gitDir);
      await f.push(r, gitDir, c1, branch, null);
      const pr = await f.openOrUpdatePR(r, { branch, title: 'ASF-10: dismissed', body: '' });
      const by = { authorId: env.user.id, commitSha: c1 };
      await env.arrangeReview(pr.number, { ...by, state: 'approved', body: 'fine' });
      await env.arrangeReview(pr.number, { ...by, state: 'changes_requested', body: 'wait' });
      const before = await f.reviews(r, pr.number);
      await env.arrangeDismissal(pr.number, before[1]?.id as number);
      expect(await f.reviews(r, pr.number)).toEqual([before[0], { ...before[1], state: 'dismissed' }]);
      // The approval does not come back: the merge is refused (the fake's own merge guard may be first).
      await expect(f.merge(r, pr.number, c1, 'ASF-10: dismissed')).rejects.toThrow();
      expect((await f.getPR(r, pr.number)).state).toBe('open');
    });

    it('v0.3: ownComments returns the App’s own comments in order, never another author’s', async () => {
      const { gitDir } = await f.mirror(r);
      const branch = `factory/ASF-5-${randomUUID()}`;
      const c1 = await newCommit(gitDir);
      await f.push(r, gitDir, c1, branch, null);
      const pr = await f.openOrUpdatePR(r, { branch, title: 'ASF-5: stamps', body: 'body' });
      expect(await f.ownComments(r, pr.number)).toEqual([]);
      await f.comment(r, pr.number, 'first <!-- asf:stamp -->');
      if (env.arrangeForeignComment) await env.arrangeForeignComment(pr.number, 'pasted <!-- asf:stamp -->');
      await f.comment(r, pr.number, 'second');
      expect(await f.ownComments(r, pr.number)).toEqual(['first <!-- asf:stamp -->', 'second']);
      await isForgeError(f.ownComments(r, 999_999), 'not-found');
    });

    it('v0.2: a status set with setStatus is returned by checks for that SHA, latest per context', async () => {
      const { gitDir } = await f.mirror(r);
      const branch = `factory/ASF-4-${randomUUID()}`;
      const c1 = await newCommit(gitDir);
      await f.push(r, gitDir, c1, branch, null);
      await f.setStatus(r, c1, REVIEW_SLOT_STATUS_CONTEXT, 'pending', 'waiting for a review slot, 1 ahead');
      expect(await f.checks(r, c1)).toContainEqual({ name: REVIEW_SLOT_STATUS_CONTEXT, status: 'pending' });
      await f.setStatus(r, c1, REVIEW_SLOT_STATUS_CONTEXT, 'success', 'in review');
      const slot = (await f.checks(r, c1)).filter((c) => c.name === REVIEW_SLOT_STATUS_CONTEXT);
      expect(slot).toEqual([{ name: REVIEW_SLOT_STATUS_CONTEXT, status: 'success' }]);
      // Another SHA does not see it.
      const c2 = await newCommit(gitDir, c1);
      expect((await f.checks(r, c2)).some((c) => c.name === REVIEW_SLOT_STATUS_CONTEXT)).toBe(false);
    });

    describe('item 3b: failureAnnotations', () => {
      const row = (n: number, message = `expected ${n} to be 0`) => ({
        path: 'src/cart.test.ts',
        line: n,
        title: `src/cart.test.ts > total ${n}`,
        message,
      });
      const read = (sha: string) => f.failureAnnotations?.(r, sha);
      const skip = () => env.arrangeCheckRuns === undefined || f.failureAnnotations === undefined;

      it('gives the failures of the failed checks on that SHA only, as the tool wrote them', async (ctx) => {
        if (skip()) ctx.skip();
        const { gitDir } = await f.mirror(r);
        const c1 = await newCommit(gitDir);
        const c2 = await newCommit(gitDir, c1);
        await f.push(r, gitDir, c2, `factory/ASF-6-${randomUUID()}`, null);
        expect(await read(c1)).toEqual([]);
        const bare = { path: '.github', line: 1, title: null, message: 'exit code 1' };
        await env.arrangeCheckRuns?.(c1, [
          { name: 'lint', status: 'success', annotations: [{ ...row(9), level: 'failure' }] },
          {
            name: 'test',
            status: 'failure',
            annotations: [
              { ...row(1), level: 'failure' },
              { ...row(2), level: 'warning' },
              { ...row(3), level: 'notice' },
              { ...bare, level: 'failure' },
            ],
          },
        ]);
        expect(await read(c1)).toEqual([
          { check: 'test', ...row(1) },
          { check: 'test', ...bare },
        ]);
        // The same check fails on the next commit too: each commit gives its own rows.
        await env.arrangeCheckRuns?.(c2, [
          { name: 'test', status: 'failure', annotations: [{ ...row(4), level: 'failure' }] },
        ]);
        expect(await read(c2)).toEqual([{ check: 'test', ...row(4) }]);
        expect(await read(c1)).toHaveLength(2);
      });

      it('limits the failures of all checks together, after leaving out warnings, and cuts a long message', async (ctx) => {
        if (skip()) ctx.skip();
        const { max, message } = FAILURE_ANNOTATION_LIMITS;
        const { gitDir } = await f.mirror(r);
        const c = await newCommit(gitDir);
        await f.push(r, gitDir, c, `factory/ASF-7-${randomUUID()}`, null);
        const rows = (from: number, n: number) =>
          Array.from({ length: n }, (_, i) => row(from + i, 'x'.repeat(message + 1)));
        // Neither check alone is over the limit; each has a full limit of warnings first.
        const failures = { unit: rows(101, max - 4), e2e: rows(201, 9) };
        await env.arrangeCheckRuns?.(
          c,
          Object.entries(failures).map(([name, failed]) => ({
            name,
            status: 'failure' as const,
            annotations: [
              ...rows(1, max).map((a) => ({ ...a, level: 'warning' as const })),
              ...failed.map((a) => ({ ...a, level: 'failure' as const })),
            ],
          })),
        );
        const got = (await read(c)) ?? [];
        expect(got).toHaveLength(max);
        // The first rows of each check, in its order; which check comes first is the forge's choice.
        for (const [check, failed] of Object.entries(failures)) {
          const lines = got.filter((a) => a.check === check).map((a) => a.line);
          expect(lines).toEqual(failed.slice(0, lines.length).map((a) => a.line));
        }
        for (const a of got) expect(a.message).toBe('x'.repeat(message));
      });

      it('an outage throws unavailable, never an empty list', async (ctx) => {
        if (f.failureAnnotations === undefined || env.arrangeAnnotationOutage === undefined) return ctx.skip();
        const { sha } = await f.defaultBranch(r);
        await env.arrangeAnnotationOutage(true);
        try {
          await isForgeError(f.failureAnnotations(r, sha), 'unavailable');
        } finally {
          await env.arrangeAnnotationOutage(false);
        }
        expect(await read(sha)).toEqual([]);
      });
    });

    it('v0.2: listOpenPRs reports draft and authorId after a draft toggle', async (t) => {
      if (!env.arrangeDraft) t.skip();
      const arrangeDraft = env.arrangeDraft?.bind(env);
      if (!arrangeDraft) return;
      const { gitDir } = await f.mirror(r);
      const branch = `factory/ASF-5-${randomUUID()}`;
      await f.push(r, gitDir, await newCommit(gitDir), branch, null);
      const pr = await f.openOrUpdatePR(r, { branch, title: 'ASF-5: draft toggle', body: '' });
      const listed = async () => (await f.listOpenPRs(r)).find((p) => p.number === pr.number);
      expect(await listed()).toMatchObject({ draft: false, authorId: pr.authorId });
      expect(Number.isInteger(pr.authorId) && pr.authorId > 0).toBe(true);
      await arrangeDraft(pr.number, true);
      expect(await listed()).toMatchObject({ draft: true, authorId: pr.authorId });
      expect((await f.getPR(r, pr.number)).draft).toBe(true);
      await arrangeDraft(pr.number, false);
      expect(await listed()).toMatchObject({ draft: false, authorId: pr.authorId });
    });

    it('merge refuses a head mismatch, then squash-merges the expected head', async () => {
      const { gitDir } = await f.mirror(r);
      const branch = `factory/ASF-3-${randomUUID()}`;
      const c1 = await newCommit(gitDir);
      await f.push(r, gitDir, c1, branch, null);
      const pr = await f.openOrUpdatePR(r, { branch, title: 'ASF-3: merge me', body: '' });
      await env.arrangeReview(pr.number, { authorId: env.user.id, state: 'approved', commitSha: c1, body: '' });
      const base = await f.defaultBranch(r);
      await isForgeError(f.merge(r, pr.number, base.sha, 'ASF-3: merge me'), 'head-mismatch');
      const open = await f.getPR(r, pr.number);
      expect(open.state).toBe('open');
      // Item 3b: no merge commit before the merge (GitHub's trial merge is not one).
      expect(open.mergeSha ?? null).toBeNull();
      expect(await f.closedPRs(r, branch)).toEqual([]);
      const { sha } = await f.merge(r, pr.number, c1, 'ASF-3: merge me');
      expect((await f.defaultBranch(r)).sha).toBe(sha);
      const merged = await f.getPR(r, pr.number);
      expect(merged.state).toBe('merged');
      // Item 3b: the merge's own commit, from a forge that says.
      if (merged.mergeSha !== undefined) expect(merged.mergeSha).toBe(sha);
      await isForgeError(f.merge(r, pr.number, c1, 'again'), 'not-mergeable');
      // Issue #64: the squash-merged pull request is listed for its head branch, at its head.
      expect(await f.closedPRs(r, branch)).toEqual([{ number: pr.number, headSha: c1, merged: true }]);
      expect(await f.closedPRs(r, `${branch}-other`)).toEqual([]);
    });

    it('merge with a message: the squash commit has the title, then that body', async () => {
      const { gitDir } = await f.mirror(r);
      const branch = `factory/ASF-4-${randomUUID()}`;
      const c1 = await newCommit(gitDir);
      await f.push(r, gitDir, c1, branch, null);
      const pr = await f.openOrUpdatePR(r, { branch, title: 'ASF-4: take back', body: '' });
      await env.arrangeReview(pr.number, { authorId: env.user.id, state: 'approved', commitSha: c1, body: '' });
      const line = `This reverts commit ${'a'.repeat(40)}.`;
      const { sha } = await f.merge(r, pr.number, c1, 'ASF-4: take back', `${line}\n\nRefs: ASF-4\n`);
      const mirror = await f.mirror(r);
      const body = (await git(['show', '-s', '--format=%B', sha], { gitDir: mirror.gitDir })).stdout;
      // Exact up to trailing whitespace, which a live GitHub may trim.
      expect(body.trimEnd()).toBe(`ASF-4: take back\n\n${line}\n\nRefs: ASF-4`);
    });

    it('verifyUserSession accepts the user and rejects a bad token', async () => {
      await expect(f.verifyUserSession(env.user.token)).resolves.toEqual({ login: env.user.login, id: env.user.id });
      await isForgeError(f.verifyUserSession('gho_not-a-real-token'), 'bad-token');
      await isForgeError(f.verifyUserSession(''), 'bad-token');
    });

    it('RV-3: verifyReviewSession accepts only a review token; the two kinds never pass as each other', async (t) => {
      const ru = env.reviewUser;
      if (ru === undefined || f.verifyReviewSession === undefined) return t.skip();
      await expect(f.verifyReviewSession(ru.token)).resolves.toEqual({ login: ru.login, id: ru.id });
      const secrets = [ru.token, env.user.token, 'ghu_not-a-real-token'];
      await refused(f.verifyReviewSession(env.user.token), ['bad-token'], secrets);
      await refused(f.verifyUserSession(ru.token), ['bad-token'], secrets);
      await refused(f.verifyReviewSession('ghu_not-a-real-token'), ['bad-token'], secrets);
      await refused(f.verifyReviewSession(''), ['bad-token'], secrets);
    });

    it('remote MCP door: a remote door token passes only when that client is asked for by name', async (t) => {
      const rd = env.remoteDoorUser;
      if (rd === undefined) return t.skip();
      await expect(f.verifyUserSession(rd.token, { client: 'remote-door' })).resolves.toEqual({
        login: rd.login,
        id: rd.id,
      });
      const secrets = [rd.token, env.user.token, env.reviewUser?.token ?? '', 'ghu_not-a-real-token'];
      // Not asked for by name: the identity client is checked, and the remote door token is not its.
      await refused(f.verifyUserSession(rd.token), ['bad-token'], secrets);
      await refused(f.verifyUserSession(rd.token, {}), ['bad-token'], secrets);
      await refused(f.verifyUserSession(rd.token, { client: 'identity' }), ['bad-token'], secrets);
      // The identity path is unchanged, and an identity token never passes as a remote door token.
      await expect(f.verifyUserSession(env.user.token, { client: 'identity' })).resolves.toEqual({
        login: env.user.login,
        id: env.user.id,
      });
      await refused(f.verifyUserSession(env.user.token, { client: 'remote-door' }), ['bad-token'], secrets);
      if (env.reviewUser !== undefined) {
        await refused(f.verifyUserSession(env.reviewUser.token, { client: 'remote-door' }), ['bad-token'], secrets);
        if (f.verifyReviewSession !== undefined) {
          await refused(f.verifyReviewSession(rd.token), ['bad-token'], secrets);
        }
      }
      // Any other client name is refused, whatever the token.
      for (const client of ['factory', 'review', 'Remote-Door', ''] as never[]) {
        await refused(f.verifyUserSession(rd.token, { client }), ['bad-token'], secrets);
        await refused(f.verifyUserSession(env.user.token, { client }), ['bad-token'], secrets);
      }
      await refused(f.verifyUserSession('ghu_not-a-real-token', { client: 'remote-door' }), ['bad-token'], secrets);
      await refused(f.verifyUserSession('', { client: 'remote-door' }), ['bad-token'], secrets);
    });

    it('RV-3: submitReview files the person’s review on the given commit; reviews lists it', async (t) => {
      const ru = env.reviewUser;
      if (ru === undefined || f.submitReview === undefined) return t.skip();
      const { gitDir } = await f.mirror(r);
      const branch = `factory/ASF-7-${randomUUID()}`;
      const c1 = await newCommit(gitDir);
      await f.push(r, gitDir, c1, branch, null);
      const pr = await f.openOrUpdatePR(r, { branch, title: 'ASF-7: review me', body: '' });

      // A sign-in token is no review token (refused as either code: the caller has run
      // `verifyReviewSession` first); a request for changes needs a note.
      const secrets = [ru.token, env.user.token];
      await refused(
        f.submitReview(r, pr.number, { token: env.user.token, event: 'APPROVE', commitSha: c1 }),
        ['bad-token', 'not-accessible'],
        secrets,
      );
      await refused(
        f.submitReview(r, pr.number, { token: ru.token, event: 'REQUEST_CHANGES', commitSha: c1, body: '' }),
        ['review-rejected'],
        secrets,
      );

      const asked = await f.submitReview(r, pr.number, {
        token: ru.token,
        event: 'REQUEST_CHANGES',
        commitSha: c1,
        body: 'rename the flag',
      });
      expect(Number.isInteger(asked.id)).toBe(true);
      expect(asked.url).toMatch(/^https:\/\//);
      const c2 = await newCommit(gitDir, c1);
      await f.push(r, gitDir, c2, branch, c1);
      // The review is on the commit given, not the newer head.
      const approved = await f.submitReview(r, pr.number, { token: ru.token, event: 'APPROVE', commitSha: c1 });
      expect(approved.id).not.toBe(asked.id);

      const mine = (await f.reviews(r, pr.number)).filter((x) => x.authorId === ru.id);
      expect(mine.map((x) => ({ id: x.id, state: x.state, commitSha: x.commitSha }))).toEqual([
        { id: asked.id, state: 'changes_requested', commitSha: c1 },
        { id: approved.id, state: 'approved', commitSha: c1 },
      ]);
      expect(mine[0]?.body).toBe('rename the flag');
      for (const x of mine) {
        if (x.authorLogin !== undefined) expect(x.authorLogin.toLowerCase()).toBe(ru.login.toLowerCase());
        if (x.submittedAt !== undefined) expect(x.submittedAt).toBeInstanceOf(Date);
      }
      if (mine[0]?.url !== undefined) expect(mine[0].url).toBe(asked.url);
    });

    it('RV-3: submitReview refuses a commit not in the pull request, a closed one and a self-review', async (t) => {
      const ru = env.reviewUser;
      if (ru === undefined || f.submitReview === undefined) return t.skip();
      const submit = f.submitReview.bind(f);
      const secrets = [ru.token, env.user.token];
      const { gitDir } = await f.mirror(r);
      const branch = `factory/ASF-8-${randomUUID()}`;
      const c1 = await newCommit(gitDir);
      await f.push(r, gitDir, c1, branch, null);
      const pr = await f.openOrUpdatePR(r, { branch, title: 'ASF-8: not this one', body: '' });

      // A commit of another branch, and the default branch's head, are not commits of this PR.
      const other = await newCommit(gitDir);
      await f.push(r, gitDir, other, `factory/ASF-8-${randomUUID()}`, null);
      for (const commitSha of [other, (await f.defaultBranch(r)).sha]) {
        await refused(
          submit(r, pr.number, { token: ru.token, event: 'APPROVE', commitSha }),
          ['review-rejected'],
          secrets,
        );
      }

      if (f.closePR !== undefined) {
        await f.closePR(r, pr.number, branch);
        await refused(
          submit(r, pr.number, { token: ru.token, event: 'APPROVE', commitSha: c1 }),
          ['review-rejected'],
          secrets,
        );
      }

      if (env.arrangeReviewUserPr !== undefined) {
        const own = await env.arrangeReviewUserPr();
        await refused(
          submit(r, own.n, { token: ru.token, event: 'APPROVE', commitSha: own.headSha }),
          ['review-rejected'],
          secrets,
        );
      }
      expect((await f.reviews(r, pr.number)).filter((x) => x.authorId === ru.id)).toEqual([]);
    });

    it('v0.3: verifyUserSession rejects an expired user token', async (t) => {
      if (env.expiredUserToken === undefined) return t.skip();
      await isForgeError(f.verifyUserSession(env.expiredUserToken), 'bad-token');
      // The valid one is still accepted: expiry is per token.
      await expect(f.verifyUserSession(env.user.token)).resolves.toMatchObject({ id: env.user.id });
    });

    it('#4: mirrorCommit holds a commit only a tag reaches, with its exact tree, adding no ref', async (t) => {
      if (!env.arrangeTag) return t.skip();
      const tag = `v0.3.${randomUUID().slice(0, 8)}`;
      const files = { 'pack.yaml': `name: core ${randomUUID()}\n`, 'skills/spec/SKILL.md': '# spec\n' };
      const { commit, tree } = await env.arrangeTag(tag, files);
      const { gitDir } = await f.mirror(r);
      await expect(f.mirrorCommit(r, commit, { tag })).resolves.toEqual({ gitDir });
      expect(await revParse(gitDir, commit)).toBe(commit);
      expect((await git(['rev-parse', `${commit}^{tree}`], { gitDir })).stdout.trim()).toBe(tree);
      for (const [path, content] of Object.entries(files)) {
        expect((await git(['cat-file', 'blob', `${commit}:${path}`], { gitDir })).stdout).toBe(content);
      }
      expect(await revParse(gitDir, `refs/tags/${tag}`)).toBeNull();
      // A later push and mirror leave the tagged commit as it was.
      const later = await newCommit(gitDir);
      await f.push(r, gitDir, later, `factory/ASF-1-tag-${randomUUID().slice(0, 8)}`, null);
      await f.mirror(r);
      await expect(f.mirrorCommit(r, commit)).resolves.toEqual({ gitDir });
      expect((await git(['rev-parse', `${commit}^{tree}`], { gitDir })).stdout.trim()).toBe(tree);
      // A commit the forge does not have, a ref name in place of a SHA, a bad tag name: not found.
      await isForgeError(f.mirrorCommit(r, 'e'.repeat(40), { tag }), 'not-found');
      await isForgeError(f.mirrorCommit(r, tag), 'not-found');
      // A bad tag name is refused even for a commit the mirror already holds.
      for (const bad of ['--upload-pack=x', 'v1..2', 'a b']) {
        await isForgeError(f.mirrorCommit(r, commit, { tag: bad }), 'not-found');
      }
    });

    it('#4: when the forge refuses the SHA, mirrorCommit brings the commit through its tag', async (t) => {
      if (!env.arrangeTag || !env.arrangeRefuseShaFetch) return t.skip();
      const tag = `v0.4.${randomUUID().slice(0, 8)}`;
      const { commit, tree } = await env.arrangeTag(tag, { 'pack.yaml': `name: core ${randomUUID()}\n` });
      await env.arrangeRefuseShaFetch(true);
      try {
        // By SHA alone the forge refuses it.
        await isForgeError(f.mirrorCommit(r, commit), 'not-found');
        const { gitDir } = await f.mirrorCommit(r, commit, { tag });
        expect(await revParse(gitDir, commit)).toBe(commit);
        expect((await git(['rev-parse', `${commit}^{tree}`], { gitDir })).stdout.trim()).toBe(tree);
      } finally {
        await env.arrangeRefuseShaFetch(false);
      }
    });

    it('branchRules reports the default branch rules', async () => {
      const head = await f.defaultBranch(r);
      expect(await f.branchRules(r, head.name)).toEqual(env.defaultBranchRules);
    });

    it('v0.5: requiredChecks is a list of check names, or null when the forge does not say', async () => {
      const head = await f.defaultBranch(r);
      const { requiredChecks } = await f.branchRules(r, head.name);
      if (requiredChecks !== null) {
        expect(Array.isArray(requiredChecks)).toBe(true);
        for (const c of requiredChecks) expect(typeof c === 'string' && c.length > 0).toBe(true);
        expect(new Set(requiredChecks).size).toBe(requiredChecks.length);
      }
    });

    it('probeRefCreate is refused outside factory/** and leaves no ref', async () => {
      const ref = `asf-probe-${randomUUID()}`;
      expect(await f.probeRefCreate(r, ref)).toBe('refused');
      expect((await f.listBranches(r)).map((b) => b.name)).not.toContain(ref);
    });

    it('v0.8 (decision 60): permission: the owner writes, an unknown user is none, scripted levels read back', async () => {
      const own = await f.permission(r, env.user.id);
      expect(REPO_PERMISSIONS).toContain(own.permission);
      expect(isRepoWriter(own.permission)).toBe(true);
      expect(await f.permission(r, 2_000_000_007)).toEqual({ permission: 'none', roleName: null });
      if (env.arrangePermission) {
        await env.arrangePermission(3301, 'write');
        await env.arrangePermission(3302, 'read');
        expect(await f.permission(r, 3301)).toEqual({ permission: 'write', roleName: 'write' });
        expect(await f.permission(r, 3302)).toEqual({ permission: 'read', roleName: 'read' });
      }
    });

    it('permission: a person with no role is none; a repository the forge cannot see throws, never none', async () => {
      if (env.arrangeStranger) {
        await env.arrangeStranger(3305);
        expect(await f.permission(r, 3305)).toEqual({ permission: 'none', roleName: null });
      }
      if (env.arrangeHidden) {
        await env.arrangeHidden(true);
        try {
          await expect(f.permission(r, env.user.id)).rejects.toBeInstanceOf(ForgeError);
          await expect(f.permission(r, 3305)).rejects.toBeInstanceOf(ForgeError);
        } finally {
          await env.arrangeHidden(false);
        }
        expect(isRepoWriter((await f.permission(r, env.user.id)).permission)).toBe(true);
      }
    });

    it('GitHub sign-in (plan item 5): roleName is a GitHub role or null, never folded like permission', async () => {
      const own = await f.permission(r, env.user.id);
      expect(own.roleName === null || (GITHUB_ROLES as readonly string[]).includes(own.roleName)).toBe(true);
      // The owner writes, so it holds a role at least `write`.
      expect(['write', 'maintain', 'admin']).toContain(own.roleName);
      if (env.arrangePermission) {
        await env.arrangePermission(3303, 'triage');
        await env.arrangePermission(3304, 'maintain');
        expect(await f.permission(r, 3303)).toEqual({ permission: 'read', roleName: 'triage' });
        expect(await f.permission(r, 3304)).toEqual({ permission: 'write', roleName: 'maintain' });
      }
    });

    it('v0.8 agentic defence: lockfiles lists table names only, sorted, at most LOCKFILE_MAX_DEPTH deep', async () => {
      const head = await f.defaultBranch(r);
      for (const ref of [head.name, head.sha]) {
        const list = await f.lockfiles(r, ref);
        expect(list.map((l) => l.path)).toEqual([...list.map((l) => l.path)].sort());
        for (const l of list) {
          const base = l.path.slice(l.path.lastIndexOf('/') + 1);
          expect(Object.hasOwn(LOCKFILE_TABLE, base)).toBe(true);
          expect(l.ecosystem).toBe(LOCKFILE_TABLE[base as LockfileName]);
          expect(l.path.split('/').length - 1).toBeLessThanOrEqual(LOCKFILE_MAX_DEPTH);
          expect(l.path.split('/')).not.toContain('..');
        }
      }
    });

    it('v0.8 agentic defence: lockfiles of an unknown ref is not-found, never an empty list', async () => {
      await expect(f.lockfiles(r, 'f'.repeat(40))).rejects.toMatchObject({ code: 'not-found' });
    });

    it('installation reports permissions and owner', async () => {
      const inst = await f.installation(r);
      expect(typeof inst.ownerId).toBe('number');
      expect(typeof inst.private).toBe('boolean');
      expect(inst.permissions).not.toHaveProperty('administration');
    });

    // ---- spec SA §4.2: collaborators ----

    describe('spec SA: collaborators', () => {
      const list = () => f.collaborators?.(r);
      const people = (roles: readonly GitHubRole[]) =>
        roles.map((roleName, i) => ({ login: `asf-contract-person-${i}`, id: 9_200_001 + i, roleName }));

      it('lists the owner with a role at least write; every row is a person with one of the five roles', async (ctx) => {
        if (f.collaborators === undefined) return ctx.skip();
        const got = await list();
        if (got === undefined) throw new Error('unreachable');
        expect(typeof got.more).toBe('boolean');
        expect(got.people.length).toBeLessThanOrEqual(COLLABORATORS_LIMIT);
        expect(new Set(got.people.map((p) => p.id)).size).toBe(got.people.length);
        for (const p of got.people) {
          expect(Number.isSafeInteger(p.id) && p.id > 0).toBe(true);
          expect(p.login.length > 0 && !/\s/.test(p.login)).toBe(true);
          expect(GITHUB_ROLES).toContain(p.roleName);
          expect(Object.keys(p).sort()).toEqual(['id', 'login', 'roleName']);
        }
        const own = got.people.find((p) => p.id === env.user.id);
        expect(own?.login.toLowerCase()).toBe(env.user.login.toLowerCase());
        expect(['write', 'maintain', 'admin']).toContain(own?.roleName);
      });

      it('gives each arranged person their own role, never folded like permission', async (ctx) => {
        if (f.collaborators === undefined || env.arrangeCollaborators === undefined) return ctx.skip();
        const want = people(['read', 'triage', 'write', 'maintain', 'admin']);
        for (const p of want) await env.arrangeCollaborators.add(p, p.roleName);
        const got = await list();
        for (const p of want) expect(got?.people).toContainEqual(p);
        expect(got?.more).toBe(false);
      });

      it('an outage throws unavailable, never an empty list', async (ctx) => {
        if (f.collaborators === undefined || env.arrangeCollaborators === undefined) return ctx.skip();
        await env.arrangeCollaborators.outage(true);
        try {
          await isForgeError(list() as Promise<unknown>, 'unavailable');
        } finally {
          await env.arrangeCollaborators.outage(false);
        }
      });
    });

    // ---- v1.x ASK (V1x contracts design §3; spike ASK-S1): canRead ----

    describe('v1.x canRead', () => {
      const reader = { login: 'asf-contract-reader', id: 9_100_001 };
      const skip = () => env.arrangeReadAccess === undefined;

      it('an unknown user reads nothing', async (ctx) => {
        if (skip()) ctx.skip();
        expect(await f.canRead(r, { login: 'asf-nobody-here', id: 9_100_999 })).toBe(false);
      });

      it('a granted user reads; the same login with another ID does not', async (ctx) => {
        if (skip()) ctx.skip();
        await env.arrangeReadAccess?.grant(reader);
        expect(await f.canRead(r, reader)).toBe(true);
        expect(await f.canRead(r, { login: reader.login, id: reader.id + 1 })).toBe(false);
      });

      it('a revoked user stops reading at once (nothing is cached)', async (ctx) => {
        if (skip()) ctx.skip();
        await env.arrangeReadAccess?.grant(reader);
        expect(await f.canRead(r, reader)).toBe(true);
        await env.arrangeReadAccess?.revoke(reader);
        expect(await f.canRead(r, reader)).toBe(false);
      });

      it('an outage throws unavailable, never false or true', async (ctx) => {
        if (skip()) ctx.skip();
        await env.arrangeReadAccess?.grant(reader);
        await env.arrangeReadAccess?.outage(true);
        try {
          await isForgeError(f.canRead(r, reader), 'unavailable');
        } finally {
          await env.arrangeReadAccess?.outage(false);
        }
      });
    });
  });
}

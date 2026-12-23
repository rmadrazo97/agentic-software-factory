import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { forgeContract } from '../contract/forge.js';
import { ForgeError } from '../errors.js';
import { commitFiles, git, revParse as revParseIn } from '../git.js';
import { COLLABORATORS_LIMIT } from '../rules.js';
import { FAKE_DEFAULT_RULES, FakeForge, fakeRepo } from './forge.js';

forgeContract('FakeForge', async () => {
  const forge = new FakeForge();
  const repo = fakeRepo();
  await forge.addRepo(repo, { 'README.md': 'hello\n', 'src/a.ts': 'export const a = 1;\n' });
  const user = { token: 'gho_valid-user-token', ...forge.owner };
  forge.addUser(user.token, forge.owner);
  forge.addUser('gho_expired-user-token', forge.owner, { expiresAt: new Date(Date.now() - 1000) });
  const reviewUser = { token: 'ghu_valid-review-token', login: 'reviewer', id: 2002 };
  forge.addReviewUser(reviewUser.token, reviewUser);
  const remoteDoorUser = { token: 'ghu_valid-remote-door-token', ...forge.owner };
  forge.addUser(remoteDoorUser.token, forge.owner, { client: 'remote-door' });
  return {
    forge,
    repo,
    user,
    reviewUser,
    remoteDoorUser,
    arrangeReviewUserPr: async () => {
      const branch = `review-user-${randomUUID()}`;
      const headSha = await forge.pushAs(repo, branch, { authorId: reviewUser.id, files: { 'own.txt': 'own\n' } });
      const pr = await forge.openPrAs(repo, { branch, title: 'own', authorId: reviewUser.id });
      return { n: pr.number, headSha };
    },
    expiredUserToken: 'gho_expired-user-token',
    arrangeTag: async (tag, files) => {
      const commit = await commitFiles(forge.originDir(repo), {
        parent: (await forge.defaultBranch(repo)).sha,
        files,
        message: `release ${tag}`,
      });
      await forge.addTag(repo, tag, commit);
      const tree = (await git(['rev-parse', `${commit}^{tree}`], { gitDir: forge.originDir(repo) })).stdout.trim();
      return { commit, tree };
    },
    arrangeRefuseShaFetch: async (on) => forge.refuseShaFetch(on),
    defaultBranchRules: FAKE_DEFAULT_RULES,
    arrangeReview: async (n, r) => {
      forge.addReview(repo, n, r);
    },
    arrangeDismissal: async (n, id) => forge.dismissReview(repo, n, id),
    arrangeDraft: async (n, draft) => {
      forge.setDraft(repo, n, draft);
    },
    arrangeForeignComment: async (n, body) => {
      forge.addForeignComment(repo, n, body);
    },
    arrangePermission: async (userId, p) => {
      const permission = p === 'triage' ? 'read' : p === 'maintain' ? 'write' : p;
      forge.setAccess(repo, userId, { permission, roleName: p });
    },
    arrangeStranger: async () => {},
    arrangeHidden: async (hidden) => forge.failReads(new Set(hidden ? (['permission'] as const) : [])),
    arrangeReadAccess: {
      grant: async (u) => forge.allowRead(repo, u),
      revoke: async (u) => forge.allowRead(repo, u, false),
      outage: async (down) => forge.failReads(new Set(down ? (['canRead'] as const) : [])),
    },
    arrangeCheckRuns: async (sha, runs) => {
      for (const c of runs) forge.setCheck(repo, sha, c.name, c.status);
      forge.setAnnotations(
        repo,
        sha,
        runs.flatMap((c) => c.annotations.map((a) => ({ ...a, check: c.name }))),
      );
    },
    arrangeAnnotationOutage: async (down) => forge.failReads(new Set(down ? (['failureAnnotations'] as const) : [])),
    arrangeCollaborators: {
      add: async (u, roleName) => forge.setCollaborator(repo, u, roleName),
      outage: async (down) => forge.failReads(new Set(down ? (['collaborators'] as const) : [])),
    },
    cleanup: () => forge.cleanup(),
  };
});

describe('FakeForge scripting', () => {
  it('merges only with the owner’s approval on the head', async () => {
    // The ruleset check itself, so without the v0.5 merge guard (which would refuse first).
    const forge = new FakeForge({ mergeGuard: false });
    const repo = fakeRepo();
    await forge.addRepo(repo, { 'a.txt': 'a\n' });
    const { gitDir } = await forge.mirror(repo);
    const base = (await forge.defaultBranch(repo)).sha;
    const c = await commitFiles(gitDir, { parent: base, files: { 'b.txt': 'b\n' }, message: 'b' });
    await forge.push(repo, gitDir, c, 'factory/ASF-1-x', null);
    const pr = await forge.openOrUpdatePR(repo, { branch: 'factory/ASF-1-x', title: 't', body: '' });
    await expect(forge.merge(repo, pr.number, c, 't')).rejects.toBeInstanceOf(ForgeError);
    forge.addReview(repo, pr.number, { authorId: 4242, state: 'approved', commitSha: c });
    await expect(forge.merge(repo, pr.number, c, 't')).rejects.toMatchObject({ code: 'not-mergeable' });
    forge.addReview(repo, pr.number, { authorId: forge.owner.id, state: 'approved', commitSha: base });
    await expect(forge.merge(repo, pr.number, c, 't')).rejects.toMatchObject({ code: 'not-mergeable' });
    forge.addReview(repo, pr.number, { authorId: forge.owner.id, state: 'approved', commitSha: c });
    await expect(forge.merge(repo, pr.number, c, 'ASF-1: t')).resolves.toHaveProperty('sha');
    await forge.cleanup();
  });

  it('item 3b: a merged PR carries its merge commit, by the service or by hand; a closed one has none', async () => {
    const forge = new FakeForge();
    const repo = fakeRepo();
    await forge.addRepo(repo, { 'a.txt': 'a\n' });
    const open = async (n: number) => {
      const branch = `session/ASF-${n}`;
      const head = await forge.pushAs(repo, branch, { authorId: forge.appId, files: { [`${n}.txt`]: 'x\n' } });
      const pr = await forge.openPrAs(repo, { branch, title: 't', authorId: forge.appId });
      forge.addReview(repo, pr.number, { authorId: forge.owner.id, state: 'approved', commitSha: head });
      return { n: pr.number, head };
    };
    const a = await open(1);
    const byService = await forge.merge(repo, a.n, a.head, 'ASF-1: t');
    expect((await forge.getPR(repo, a.n)).mergeSha).toBe(byService.sha);
    const b = await open(2);
    const byHand = await forge.mergeByOwner(repo, b.n, b.head, 'ASF-2: t');
    expect(byHand.sha).not.toBe(byService.sha);
    expect((await forge.getPR(repo, b.n)).mergeSha).toBe(byHand.sha);
    const c = await open(3);
    await forge.closePr(repo, c.n);
    expect((await forge.getPR(repo, c.n)).mergeSha).toBeUndefined();
    await forge.cleanup();
  });

  it('plan-ofs WP7a: closePR closes an open factory/** PR; refuses another head; leaves a merged one', async () => {
    const forge = new FakeForge();
    const repo = fakeRepo();
    await forge.addRepo(repo, { 'a.txt': 'a\n' });
    const { gitDir } = await forge.mirror(repo);
    const base = (await forge.defaultBranch(repo)).sha;
    const c = await commitFiles(gitDir, { parent: base, files: { 'b.txt': 'b\n' }, message: 'b' });
    await forge.push(repo, gitDir, c, 'factory/operations-stop-x', null);
    const pr = await forge.openOrUpdatePR(repo, { branch: 'factory/operations-stop-x', title: 't', body: '' });
    await expect(forge.closePR(repo, pr.number, 'factory/other')).rejects.toMatchObject({ code: 'refused-branch' });
    await forge.closePR(repo, pr.number, 'factory/operations-stop-x');
    expect((await forge.getPR(repo, pr.number)).state).toBe('closed');
    await forge.closePR(repo, pr.number, 'factory/operations-stop-x'); // already closed: left as it is
    // A factory/** PR a person opened is not the App's: refused.
    await forge.pushAs(repo, 'factory/person', { authorId: forge.owner.id, files: { 'd.txt': 'd\n' } });
    const theirs = await forge.openPrAs(repo, { branch: 'factory/person', title: 't', authorId: forge.owner.id });
    await expect(forge.closePR(repo, theirs.number, 'factory/person')).rejects.toMatchObject({
      code: 'refused-branch',
    });
    const head = await forge.pushAs(repo, 'session/ASF-3', { authorId: forge.appId, files: { 'c.txt': 'c\n' } });
    const mine = await forge.openPrAs(repo, { branch: 'session/ASF-3', title: 't', authorId: forge.appId });
    await expect(forge.closePR(repo, mine.number, 'session/ASF-3')).rejects.toMatchObject({ code: 'refused-branch' });
    expect((await forge.getPR(repo, mine.number)).state).toBe('open');
    forge.addReview(repo, mine.number, { authorId: forge.owner.id, state: 'approved', commitSha: head });
    await forge.mergeByOwner(repo, mine.number, head, 'ASF-3: t');
    await forge.closePR(repo, mine.number, 'session/ASF-3');
    expect((await forge.getPR(repo, mine.number)).state).toBe('merged');
    await forge.cleanup();
  });

  it('session branches and PRs carry the person as author', async () => {
    const forge = new FakeForge();
    const repo = fakeRepo();
    await forge.addRepo(repo, { 'a.txt': 'a\n' });
    await forge.pushAs(repo, 'session/ASF-2', { authorId: forge.owner.id, files: { 'a.txt': 'changed\n' } });
    const pr = await forge.openPrAs(repo, {
      branch: 'session/ASF-2',
      title: 'mine',
      authorId: forge.owner.id,
      draft: true,
    });
    expect(pr).toMatchObject({ authorId: forge.owner.id, draft: true, files: ['a.txt'] });
    expect((await forge.listBranches(repo)).find((b) => b.name === 'session/ASF-2')?.authorId).toBe(forge.owner.id);
    const removed = await forge.pushAs(repo, 'session/ASF-2', {
      authorId: forge.owner.id,
      files: { 'b.txt': 'b\n' },
      deletes: ['a.txt'],
    });
    const tree = await git(['ls-tree', '--name-only', removed], { gitDir: forge.originDir(repo) });
    expect(tree.stdout.split('\n').filter(Boolean)).toEqual(['b.txt']);
    forge.setRefCreate(repo, 'created');
    expect(await forge.probeRefCreate(repo, 'probe')).toBe('created');
    await forge.cleanup();
  });

  it('v0.2: draft toggles move a session PR in and out of draft; closed PRs refuse it', async () => {
    const forge = new FakeForge();
    const repo = fakeRepo();
    await forge.addRepo(repo, { 'a.txt': 'a\n' });
    await forge.pushAs(repo, 'session/ASF-3', { authorId: forge.owner.id, files: { 'a.txt': 'b\n' } });
    const pr = await forge.openPrAs(repo, { branch: 'session/ASF-3', title: 't', authorId: forge.owner.id });
    forge.setDraft(repo, pr.number, true);
    expect((await forge.listOpenPRs(repo)).find((p) => p.number === pr.number)).toMatchObject({
      draft: true,
      authorId: forge.owner.id,
    });
    forge.setDraft(repo, pr.number, false);
    expect((await forge.getPR(repo, pr.number)).draft).toBe(false);
    await forge.closePr(repo, pr.number);
    expect(() => forge.setDraft(repo, pr.number, true)).toThrow(ForgeError);
    await forge.cleanup();
  });

  it('v0.2: records every setStatus write, and checks returns the latest per context', async () => {
    const forge = new FakeForge();
    const repo = fakeRepo();
    const { sha } = await forge.addRepo(repo, { 'a.txt': 'a\n' });
    await forge.setStatus(repo, sha, 'factory/review-slot', 'pending', 'waiting for a review slot, 1 ahead');
    await forge.setStatus(repo, sha, 'factory/review-slot', 'success', 'in review');
    expect(forge.statusWrites.map((w) => [w.sha, w.context, w.state])).toEqual([
      [sha, 'factory/review-slot', 'pending'],
      [sha, 'factory/review-slot', 'success'],
    ]);
    expect(await forge.checks(repo, sha)).toEqual([{ name: 'factory/review-slot', status: 'success' }]);
    expect(forge.statusDescription(repo, sha, 'factory/review-slot')).toBe('in review');
    await forge.cleanup();
  });

  describe('v0.3: a second repo, a pack repo, tampering and expiring tokens', () => {
    it('serves a second app repo and a tagged pack repo side by side', async () => {
      const forge = new FakeForge();
      const control = fakeRepo();
      const shop = fakeRepo();
      const pack = { owner: 'owner', name: 'asf-pack-core' };
      await forge.addRepo(control, { '.factory/factory.yaml': 'x\n' });
      await forge.addRepo(shop, { 'package.json': '{}\n' });
      const { commit } = await forge.addPackRepo(pack, { 'pack.yaml': 'name: core\n' }, 'v0.3.0');
      const { gitDir } = await forge.mirrorCommit(pack, commit, { tag: 'v0.3.0' });
      expect(await revParseIn(gitDir, commit)).toBe(commit);
      expect((await forge.readProtected(shop, ['package.json'])).files.get('package.json')?.toString()).toBe('{}\n');
      expect((await forge.installation(shop)).ownerId).toBe(forge.owner.id);
      await forge.cleanup();
    });

    it('tamperPack moves the tag to a one-byte change and drops the locked commit', async () => {
      const forge = new FakeForge();
      const pack = { owner: 'owner', name: 'asf-pack-core' };
      const { commit } = await forge.addPackRepo(pack, { 'pack.yaml': 'name: core\n', 'z.txt': 'z\n' }, 'v0.3.0');
      await forge.mirror(pack);
      const t = await forge.tamperPack(pack, 'v0.3.0');
      expect(t.previous).toBe(commit);
      expect(t.commit).not.toBe(commit);
      // The locked commit is gone from what the forge serves; its tag now brings the new one.
      await expect(forge.mirrorCommit(pack, commit, { tag: 'v0.3.0' })).rejects.toMatchObject({ code: 'not-found' });
      const { gitDir } = await forge.mirrorCommit(pack, t.commit, { tag: 'v0.3.0' });
      expect(await revParseIn(gitDir, t.commit)).toBe(t.commit);
      expect((await git(['cat-file', '-e', `${commit}^{commit}`], { gitDir, check: false })).code).not.toBe(0);
      const before = 'name: core\n';
      const after = (await git(['cat-file', 'blob', `${t.commit}:pack.yaml`], { gitDir })).stdoutBuffer;
      expect(after.length).toBe(before.length);
      expect([...after].filter((b, i) => b !== before.charCodeAt(i))).toHaveLength(1);
      expect((await git(['cat-file', 'blob', `${t.commit}:z.txt`], { gitDir })).stdout).toBe('z\n');
      await forge.cleanup();
    });

    it('a user token stops being accepted at its expiry, or at once with expireUser', async () => {
      let now = new Date('2026-12-01T10:00:00Z');
      const forge = new FakeForge({ now: () => now });
      forge.addUser('gho_a', forge.owner, { expiresAt: new Date('2026-12-01T18:00:00Z') });
      forge.addUser('gho_b', forge.owner);
      await expect(forge.verifyUserSession('gho_a')).resolves.toEqual(forge.owner);
      now = new Date('2026-12-01T18:00:00Z');
      await expect(forge.verifyUserSession('gho_a')).rejects.toMatchObject({ code: 'bad-token' });
      forge.expireUser('gho_b');
      await expect(forge.verifyUserSession('gho_b')).rejects.toMatchObject({ code: 'bad-token' });
    });

    it('remote MCP door: a token belongs to one client, counts every check, and expires as any', async () => {
      let now = new Date('2026-12-22T10:00:00Z');
      const forge = new FakeForge({ now: () => now });
      forge.addUser('ghu_rd', forge.owner, { client: 'remote-door', expiresAt: new Date('2026-12-22T18:00:00Z') });
      forge.addUser('gho_id', forge.owner);
      await expect(forge.verifyUserSession('ghu_rd', { client: 'remote-door' })).resolves.toEqual(forge.owner);
      await expect(forge.verifyUserSession('ghu_rd')).rejects.toMatchObject({ code: 'bad-token' });
      await expect(forge.verifyUserSession('gho_id')).resolves.toEqual(forge.owner);
      await expect(forge.verifyUserSession('gho_id', { client: 'remote-door' })).rejects.toMatchObject({
        code: 'bad-token',
      });
      expect(forge.verifyCalls).toBe(4);
      // A remote door token is not a review token either, and the two adders keep them apart.
      await expect(forge.verifyReviewSession('ghu_rd')).rejects.toMatchObject({ code: 'bad-token' });
      expect(() => forge.addReviewUser('ghu_rd', forge.owner)).toThrow();
      now = new Date('2026-12-22T18:00:00Z');
      await expect(forge.verifyUserSession('ghu_rd', { client: 'remote-door' })).rejects.toMatchObject({
        code: 'bad-token',
      });
    });

    it('remote MCP door: an unknown client, or the door off, is refused without a call', async () => {
      const forge = new FakeForge();
      forge.addUser('ghu_rd', forge.owner, { client: 'remote-door' });
      await expect(forge.verifyUserSession('ghu_rd', { client: 'factory' as never })).rejects.toMatchObject({
        code: 'bad-token',
      });
      expect(forge.verifyCalls).toBe(0);
      const off = new FakeForge({ remoteDoor: false });
      off.addUser('ghu_rd', off.owner, { client: 'remote-door' });
      off.addUser('gho_id', off.owner);
      await expect(off.verifyUserSession('ghu_rd', { client: 'remote-door' })).rejects.toMatchObject({
        code: 'bad-token',
      });
      expect(off.verifyCalls).toBe(0);
      // The identity path does not depend on the remote door.
      await expect(off.verifyUserSession('gho_id')).resolves.toEqual(off.owner);
      expect(off.verifyCalls).toBe(1);
    });
  });

  describe('RV-3: console reviews', () => {
    async function setup() {
      const now = new Date('2026-12-21T10:00:00Z');
      const forge = new FakeForge({ now: () => now });
      const repo = fakeRepo();
      await forge.addRepo(repo, { 'a.txt': 'a\n' });
      const head = await forge.pushAs(repo, 'session/ASF-9', { authorId: forge.appId, files: { 'b.txt': 'b\n' } });
      const pr = await forge.openPrAs(repo, { branch: 'session/ASF-9', title: 't', authorId: forge.appId });
      forge.addReviewUser('ghu_owner-review', forge.owner);
      return { forge, repo, head, n: pr.number, now };
    }

    it('a review by the owner through submitReview satisfies the merge guard; the token is kept nowhere', async () => {
      const { forge, repo, head, n, now } = await setup();
      await expect(forge.merge(repo, n, head, 'ASF-9: t')).rejects.toBeInstanceOf(Error);
      const out = await forge.submitReview(repo, n, { token: 'ghu_owner-review', event: 'APPROVE', commitSha: head });
      expect(await forge.reviews(repo, n)).toContainEqual({
        id: out.id,
        authorId: forge.owner.id,
        state: 'approved',
        commitSha: head,
        body: '',
        authorLogin: forge.owner.login,
        submittedAt: now,
        url: out.url,
      });
      expect(forge.submittedReviews).toEqual([
        { repo, n, id: out.id, authorId: forge.owner.id, event: 'APPROVE', commitSha: head, body: '' },
      ]);
      expect(JSON.stringify(forge.submittedReviews)).not.toContain('ghu_owner-review');
      await expect(forge.merge(repo, n, head, 'ASF-9: t')).resolves.toHaveProperty('sha');
      // A merged pull request takes no more reviews.
      await expect(
        forge.submitReview(repo, n, {
          token: 'ghu_owner-review',
          event: 'REQUEST_CHANGES',
          commitSha: head,
          body: 'x',
        }),
      ).rejects.toMatchObject({ code: 'review-rejected' });
      await forge.cleanup();
    });

    it('refusals: an unknown commit, a revoked token, and the scripted ones, with fixed text', async () => {
      const { forge, repo, head, n } = await setup();
      const send = (token = 'ghu_owner-review', commitSha = head) =>
        forge.submitReview(repo, n, { token, event: 'APPROVE', commitSha });
      await expect(send(undefined, 'f'.repeat(40))).rejects.toMatchObject({ code: 'review-rejected' });
      await expect(send(undefined, 'not-a-sha')).rejects.toMatchObject({ code: 'review-rejected' });
      for (const code of ['not-accessible', 'review-rejected', 'unavailable'] as const) {
        forge.refuseReviews(repo, code);
        const e = await send().then(
          () => null,
          (x: unknown) => x,
        );
        expect(e).toMatchObject({ code });
        expect(String((e as Error).message)).not.toContain('ghu_');
      }
      forge.refuseReviews(repo, null);
      // A commit of the repo but not of the pull request: another branch's, or the default head.
      const other = await forge.pushAs(repo, 'elsewhere', { authorId: 7, files: { 'c.txt': 'c\n' } });
      await expect(send(undefined, other)).rejects.toMatchObject({ code: 'review-rejected' });
      await expect(send(undefined, (await forge.defaultBranch(repo)).sha)).rejects.toMatchObject({
        code: 'review-rejected',
      });
      // The person's own pull request.
      forge.addReviewUser('ghu_author-review', { login: 'author', id: 4004 });
      const own = await forge.pushAs(repo, 'own', { authorId: 4004, files: { 'o.txt': 'o\n' } });
      const ownPr = await forge.openPrAs(repo, { branch: 'own', title: 'own', authorId: 4004 });
      await expect(
        forge.submitReview(repo, ownPr.number, { token: 'ghu_author-review', event: 'APPROVE', commitSha: own }),
      ).rejects.toMatchObject({ code: 'review-rejected' });
      forge.revokeReviewUser('ghu_owner-review');
      for (const p of [send(), forge.verifyReviewSession('ghu_owner-review')]) {
        const e = await p.then(
          () => null,
          (x: unknown) => x,
        );
        expect(e).toMatchObject({ code: 'bad-token' });
        expect(String((e as Error).message)).not.toContain('ghu_');
      }
      expect(forge.reviewVerifyCalls).toBe(1);
      expect(forge.reviewSubmitCalls).toBe(9);
      expect(forge.submittedReviews).toEqual([]);
      expect(await forge.reviews(repo, n)).toEqual([]);
      await forge.cleanup();
    });

    it('a token is either a sign-in token or a review token, never both', async () => {
      const forge = new FakeForge();
      forge.addUser('gho_sign-in', forge.owner);
      expect(() => forge.addReviewUser('gho_sign-in', forge.owner)).toThrow();
      forge.addReviewUser('ghu_review', forge.owner);
      expect(() => forge.addUser('ghu_review', forge.owner)).toThrow();
      await forge.cleanup();
    });

    it('addReview keeps the optional fields only when given', async () => {
      const { forge, repo, head, n } = await setup();
      const at = new Date('2026-12-20T09:00:00Z');
      forge.addReview(repo, n, { authorId: 7, state: 'commented', commitSha: head });
      forge.addReview(repo, n, {
        authorId: 8,
        state: 'approved',
        commitSha: head,
        authorLogin: 'eight',
        submittedAt: at,
      });
      const [plain, named] = await forge.reviews(repo, n);
      expect(plain).not.toHaveProperty('authorLogin');
      expect(plain).not.toHaveProperty('submittedAt');
      expect(plain).not.toHaveProperty('url');
      expect(named).toMatchObject({ authorLogin: 'eight', submittedAt: at });
      // A copy: changing the answer changes nothing kept.
      named?.submittedAt?.setTime(0);
      expect((await forge.reviews(repo, n))[1]?.submittedAt).toEqual(at);
      await forge.cleanup();
    });
  });
});

describe('FakeForge collaborators (spec SA §4.2)', () => {
  it('unscripted, lists the account owner alone, as admin; permission agrees', async () => {
    const forge = new FakeForge();
    const repo = fakeRepo();
    await forge.addRepo(repo, { 'a.txt': 'a\n' });
    expect(await forge.collaborators(repo)).toEqual({
      people: [{ id: forge.owner.id, login: forge.owner.login, roleName: 'admin' }],
      more: false,
    });
    expect(await forge.permission(repo, forge.owner.id)).toEqual({ permission: 'admin', roleName: 'admin' });
    await forge.cleanup();
  });

  it('setCollaborator lists the person beside the owner, scripts permission to agree, and removes with null', async () => {
    const forge = new FakeForge();
    const repo = fakeRepo();
    await forge.addRepo(repo, { 'a.txt': 'a\n' });
    const ana = { login: 'ana-example', id: 5001 };
    forge.setCollaborator(repo, ana, 'maintain');
    expect((await forge.collaborators(repo)).people).toEqual([
      { id: forge.owner.id, login: forge.owner.login, roleName: 'admin' },
      { id: 5001, login: 'ana-example', roleName: 'maintain' },
    ]);
    expect(await forge.permission(repo, 5001)).toEqual({ permission: 'write', roleName: 'maintain' });
    forge.setCollaborator(repo, ana, 'triage');
    expect(await forge.permission(repo, 5001)).toEqual({ permission: 'read', roleName: 'triage' });
    forge.setCollaborator(repo, ana, null);
    expect((await forge.collaborators(repo)).people.map((p) => p.id)).toEqual([forge.owner.id]);
    expect(await forge.permission(repo, 5001)).toEqual({ permission: 'none', roleName: null });
    await forge.cleanup();
  });

  it('setCollaborator on the owner demotes or removes the owner’s row, and permission agrees', async () => {
    const forge = new FakeForge();
    const repo = fakeRepo();
    await forge.addRepo(repo, { 'a.txt': 'a\n' });
    forge.setCollaborator(repo, forge.owner, 'write');
    expect((await forge.collaborators(repo)).people).toEqual([
      { id: forge.owner.id, login: forge.owner.login, roleName: 'write' },
    ]);
    expect(await forge.permission(repo, forge.owner.id)).toEqual({ permission: 'write', roleName: 'write' });
    forge.setCollaborator(repo, forge.owner, null);
    expect(await forge.collaborators(repo)).toEqual({ people: [], more: false });
    expect(await forge.permission(repo, forge.owner.id)).toEqual({ permission: 'none', roleName: null });
    await forge.cleanup();
  });

  it('cuts the list at COLLABORATORS_LIMIT and says more; one repo’s people are not another’s', async () => {
    const forge = new FakeForge();
    const repo = fakeRepo();
    const other = fakeRepo();
    await forge.addRepo(repo, { 'a.txt': 'a\n' });
    await forge.addRepo(other, { 'a.txt': 'a\n' });
    for (let i = 0; i < COLLABORATORS_LIMIT - 1; i++)
      forge.setCollaborator(repo, { login: `p-${i}`, id: 6000 + i }, 'write');
    expect(await forge.collaborators(repo)).toMatchObject({ more: false });
    expect((await forge.collaborators(repo)).people).toHaveLength(COLLABORATORS_LIMIT);
    forge.setCollaborator(repo, { login: 'one-more', id: 7000 }, 'read');
    const cut = await forge.collaborators(repo);
    expect(cut.more).toBe(true);
    expect(cut.people).toHaveLength(COLLABORATORS_LIMIT);
    expect((await forge.collaborators(other)).people).toHaveLength(1);
    await forge.cleanup();
  });

  it('failReads takes it down: unavailable, never an empty list; an unknown repo is not-found', async () => {
    const forge = new FakeForge();
    const repo = fakeRepo();
    await forge.addRepo(repo, { 'a.txt': 'a\n' });
    forge.failReads(new Set(['collaborators']));
    await expect(forge.collaborators(repo)).rejects.toMatchObject({ code: 'unavailable' });
    forge.failReads(new Set());
    await expect(forge.collaborators(fakeRepo())).rejects.toMatchObject({ code: 'not-found' });
    await forge.cleanup();
  });
});

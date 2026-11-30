import { describe, expect, it } from 'vitest';
import { forgeContract } from '../contract/forge.js';
import { ForgeError } from '../errors.js';
import { commitFiles, git } from '../git.js';
import { FAKE_DEFAULT_RULES, FakeForge, fakeRepo } from './forge.js';

forgeContract('FakeForge', async () => {
  const forge = new FakeForge();
  const repo = fakeRepo();
  await forge.addRepo(repo, { 'README.md': 'hello\n', 'src/a.ts': 'export const a = 1;\n' });
  const user = { token: 'gho_valid-user-token', ...forge.owner };
  forge.addUser(user.token, forge.owner);
  return {
    forge,
    repo,
    user,
    defaultBranchRules: FAKE_DEFAULT_RULES,
    arrangeReview: async (n, r) => {
      forge.addReview(repo, n, r);
    },
    cleanup: () => forge.cleanup(),
  };
});

describe('FakeForge scripting', () => {
  it('merges only with the owner’s approval on the head', async () => {
    const forge = new FakeForge();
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
});

// forgeContract on nock fixtures (plan §14 WP-5 acceptance): the real adapter against the GitHub
// emulator (nock for REST, a loopback smart-HTTP server for git) with the shipped rulesets, and
// a page size of 2 so every list call paginates (the collaborator list, read at most three pages
// deep, is served 100 a page as GitHub does for `per_page=100`).
import { commitFiles, git } from '@asf/seams';
import { forgeContract } from '@asf/seams/contract';
import { vi } from 'vitest';
import { makeEnv, OWNER, OWNER_TOKEN } from './testing/setup.js';

vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });

/** Remote MCP door (spec 5.2): the remote door App and one of its user tokens, for the owner. */
const REMOTE_DOOR_CLIENT_ID = 'Iv23liREMOTEDOOR';
const REMOTE_DOOR_TOKEN = 'ghu_remoteDoorContractToken01';
/** Console reviews (RV-4): the review App, installed on the repo, and a reviewer (not the owner) with its token. */
const REVIEW_CLIENT_ID = 'Iv23liREVIEWAPP';
const REVIEWER = { login: 'reviewer', id: 2002 } as const;
const REVIEW_TOKEN = 'ghu_reviewContractToken0001';

forgeContract('GitHubForge on nock fixtures', async () => {
  const env = await makeEnv({
    collaboratorsPageSize: 100,
    forge: { remoteDoorClientId: REMOTE_DOOR_CLIENT_ID, reviewClientId: REVIEW_CLIENT_ID },
  });
  env.emu.addUser(REMOTE_DOOR_TOKEN, { ...OWNER }, { clientId: REMOTE_DOOR_CLIENT_ID });
  env.emu.addUser(REVIEW_TOKEN, { ...REVIEWER }, { clientId: REVIEW_CLIENT_ID });
  env.emu.installReviewApp(env.repo, REVIEW_CLIENT_ID);
  return {
    forge: env.forge,
    repo: env.repo,
    user: { token: OWNER_TOKEN, ...OWNER },
    remoteDoorUser: { token: REMOTE_DOOR_TOKEN, ...OWNER },
    reviewUser: { token: REVIEW_TOKEN, ...REVIEWER },
    arrangeReviewUserPr: async () => {
      const branch = `reviewer-own-${Date.now()}`;
      const headSha = await env.emu.pushAs(env.repo, branch, REVIEWER.id, { 'own.txt': 'own\n' });
      return { n: env.emu.addPull(env.repo, { branch, authorId: REVIEWER.id, title: 'own' }), headSha };
    },
    defaultBranchRules: {
      requiresPR: true,
      approvals: 1,
      codeOwnerReview: true,
      appCanBypass: false,
      requiredChecks: [],
      blocksForcePush: true,
      blocksDeletion: true,
    },
    // #4: an annotated tag, so with SHA fetches refused (protocol v0) its commit is advertised
    // only through the tag.
    arrangeTag: async (tag, files) => {
      const gitDir = env.emu.originDir(env.repo);
      const parent = (await git(['rev-parse', 'refs/heads/main'], { gitDir })).stdout.trim();
      const commit = await commitFiles(gitDir, { parent, files, message: `release ${tag}` });
      await git(['tag', '-a', '-m', `release ${tag}`, tag, commit], { gitDir });
      const tree = (await git(['rev-parse', `${commit}^{tree}`], { gitDir })).stdout.trim();
      return { commit, tree };
    },
    arrangeRefuseShaFetch: async (on) => env.emu.setAdvertisedOnly(on),
    arrangeReview: async (n, r) => {
      const state =
        r.state === 'approved' ? 'APPROVED' : r.state === 'changes_requested' ? 'CHANGES_REQUESTED' : 'COMMENTED';
      env.emu.addReview(env.repo, n, { authorId: r.authorId, state, commitSha: r.commitSha, body: r.body });
    },
    arrangeDismissal: async (n, id) => env.emu.dismissReview(env.repo, n, id),
    arrangeForeignComment: async (n, body) => {
      env.emu.addComment(env.repo, n, { authorId: OWNER.id, body });
    },
    arrangePermission: async (userId, p) => {
      env.emu.addUser(`ghu_contractUser${userId}`, { login: `user-${userId}`, id: userId });
      env.emu.setPermission(env.repo, userId, p);
    },
    arrangeStranger: async (userId) => {
      env.emu.addUser(`ghu_contractUser${userId}`, { login: `user-${userId}`, id: userId });
    },
    arrangeHidden: async (hidden) => env.emu.setHidden(env.repo, hidden),
    arrangeReadAccess: {
      grant: async (u) => {
        env.emu.addUser(`ghu_reader_${u.id}`, u);
        env.emu.setReadAccess(env.repo, u.id, 'read');
      },
      revoke: async (u) => env.emu.setReadAccess(env.repo, u.id, null),
      outage: async (down) => env.emu.setReadAccessDown(down),
    },
    arrangeCollaborators: {
      add: async (u, roleName) => {
        env.emu.addUser(`ghu_collaborator_${u.id}`, u);
        env.emu.setPermission(env.repo, u.id, roleName);
      },
      outage: async (down) => env.emu.setCollaboratorsDown(down),
    },
    arrangeCheckRuns: async (sha, runs) => {
      for (const c of runs) {
        const annotations = c.annotations.map((a) => ({ ...a, title: a.title ?? '' }));
        env.emu.addCheckRun(env.repo, sha, c.name, 'completed', c.status, undefined, undefined, annotations);
      }
    },
    arrangeAnnotationOutage: async (down) => env.emu.setCheckRunsDown(down),
    cleanup: env.cleanup,
  };
});

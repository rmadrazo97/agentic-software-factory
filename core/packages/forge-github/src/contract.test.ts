// forgeContract on nock fixtures (plan §14 WP-5 acceptance): the real adapter against the GitHub
// emulator (nock for REST, a loopback smart-HTTP server for git) with the shipped rulesets, and
// a page size of 2 so every list call paginates.
import { forgeContract } from '@asf/seams/contract';
import { vi } from 'vitest';
import { makeEnv, OWNER, OWNER_TOKEN } from './testing/setup.js';

vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });

forgeContract('GitHubForge on nock fixtures', async () => {
  const env = await makeEnv();
  return {
    forge: env.forge,
    repo: env.repo,
    user: { token: OWNER_TOKEN, ...OWNER },
    defaultBranchRules: {
      requiresPR: true,
      approvals: 1,
      codeOwnerReview: true,
      appCanBypass: false,
      requiredChecks: [],
      blocksForcePush: true,
      blocksDeletion: true,
    },
    arrangeReview: async (n, r) => {
      const state =
        r.state === 'approved' ? 'APPROVED' : r.state === 'changes_requested' ? 'CHANGES_REQUESTED' : 'COMMENTED';
      env.emu.addReview(env.repo, n, { authorId: r.authorId, state, commitSha: r.commitSha, body: r.body });
    },
    arrangeForeignComment: async (n, body) => {
      env.emu.addComment(env.repo, n, { authorId: OWNER.id, body });
    },
    arrangePermission: async (userId, p) => {
      env.emu.addUser(`ghu_contractUser${userId}`, { login: `user-${userId}`, id: userId });
      env.emu.setPermission(env.repo, userId, p);
    },
    arrangeReadAccess: {
      grant: async (u) => {
        env.emu.addUser(`ghu_reader_${u.id}`, u);
        env.emu.setReadAccess(env.repo, u.id, 'read');
      },
      revoke: async (u) => env.emu.setReadAccess(env.repo, u.id, null),
      outage: async (down) => env.emu.setReadAccessDown(down),
    },
    cleanup: env.cleanup,
  };
});

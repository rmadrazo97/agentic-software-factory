// forgeContract on nock fixtures (plan §14 WP-5 acceptance): the real adapter against the GitHub
// emulator (nock for REST, a loopback smart-HTTP server for git), with the shipped rulesets.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { forgeContract } from '@asf/seams/contract';
import { vi } from 'vitest';
import { GitHubForge } from './forge.js';
import { GitHubEmulator } from './testing/emulator.js';

vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });

const OWNER = { login: 'owner', id: 1001 };

forgeContract('GitHubForge on nock fixtures', async () => {
  const emu = new GitHubEmulator({ pageSize: 2 });
  await emu.start();
  const mirrorRoot = await mkdtemp(join(tmpdir(), 'asf-mirrors-'));
  const repo = { owner: OWNER.login, name: 'app' };
  const userToken = 'ghu_ownerDeviceFlowToken0001';
  emu.addUser(userToken, { ...OWNER, roleId: 5 });
  await emu.addRepo(
    repo,
    { 'README.md': 'hello\n', 'src/a.ts': 'export const a = 1;\n', CODEOWNERS: `* @${OWNER.login}\n` },
    { ownerId: OWNER.id },
  );
  const forge = new GitHubForge({
    appId: emu.appId,
    privateKey: emu.privateKey,
    clientId: emu.clientId,
    mirrorRoot,
    gitBaseUrl: emu.gitUrl,
    retries: 0,
    throttle: false,
  });
  return {
    forge,
    repo,
    user: { token: userToken, ...OWNER },
    defaultBranchRules: { requiresPR: true, approvals: 1, codeOwnerReview: true, appCanBypass: false },
    arrangeReview: async (n, r) => {
      const state = r.state === 'approved' ? 'APPROVED' : r.state === 'changes_requested' ? 'CHANGES_REQUESTED' : 'COMMENTED';
      emu.addReview(repo, n, { authorId: r.authorId, state, commitSha: r.commitSha, body: r.body });
    },
    cleanup: async () => {
      await emu.stop();
      await rm(mirrorRoot, { recursive: true, force: true });
    },
  };
});

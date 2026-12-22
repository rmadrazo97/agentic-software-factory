// Manual only (plan §15): `pnpm --filter @asf/forge-github test:live` runs forgeContract against
// real GitHub. Skipped unless ASF_LIVE_TESTS=1 and the variables below are set; CI never sets them.
//
// Use a THROWAWAY repository in your own account. It needs:
//   - the factory App installed on it, created from core/github/app-url.txt (Device flow off);
//   - the identity App (no permissions, Device flow on; core/README.md "Identity App");
//   - the three rulesets applied: for f in core/github/rulesets/*.json; do
//       gh api -X POST repos/<owner>/<repo>/rulesets --input "$f"; done
//   - on the default branch: README.md and CODEOWNERS holding `* @<owner>`.
// Variables:
//   ASF_LIVE_REPO          <owner>/<repo>
//   ASF_LIVE_APP_ID        the App ID
//   ASF_LIVE_APP_KEY_FILE  path to the App's private key (.pem)
//   ASF_LIVE_CLIENT_ID     the factory App's client ID
//   ASF_LIVE_IDENTITY_CLIENT_ID  the identity App's client ID
//   ASF_LIVE_USER_TOKEN    your ghu_ token from the identity App's device flow (the CLI's cache works)
//   ASF_LIVE_REVIEW_TOKEN  a token that can review as you (e.g. `gh auth token`); the identity
//                          token cannot, by design (review M1)
// Optional (remote MCP door, spec 5.2 and 9.7 step 4; its case is skipped without both):
//   ASF_LIVE_REMOTE_DOOR_CLIENT_ID  the remote door App's client ID
//   ASF_LIVE_REMOTE_DOOR_TOKEN      a ghu_ token of that App, from a sign-in that asked for
//                                   `scope=offline_access` as claude.ai does
// The suite pushes `factory/ASF-*` branches, opens and merges pull requests (the review token
// submits the reviews), and closes and deletes what it left behind.
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { forgeContract } from '@asf/seams/contract';
import { Octokit } from '@octokit/rest';
import { describe, expect, it, vi } from 'vitest';
import { SILENT_LOG } from './auth.js';
import { GitHubForge } from './forge.js';

const E = process.env;
const live =
  E.ASF_LIVE_TESTS === '1' &&
  !!E.ASF_LIVE_REPO &&
  !!E.ASF_LIVE_APP_ID &&
  !!E.ASF_LIVE_APP_KEY_FILE &&
  !!E.ASF_LIVE_USER_TOKEN &&
  !!E.ASF_LIVE_REVIEW_TOKEN &&
  !!E.ASF_LIVE_IDENTITY_CLIENT_ID;
/** Branches this suite creates (forgeContract names them `factory/ASF-<n>-<uuid>`). */
const OWN_BRANCH = /^factory\/ASF-\d-[0-9a-f-]{36}$/;

if (!live) {
  describe.skip('forgeContract: GitHubForge live (set ASF_LIVE_TESTS=1 and ASF_LIVE_*)', () => {
    it('needs a throwaway repo', () => {});
  });
} else {
  vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });
  const [owner, name] = (E.ASF_LIVE_REPO as string).split('/') as [string, string];
  const repo = { owner, name };
  const userToken = E.ASF_LIVE_USER_TOKEN as string;
  const identity = new Octokit({ auth: userToken, log: SILENT_LOG });
  const user = new Octokit({ auth: E.ASF_LIVE_REVIEW_TOKEN, log: SILENT_LOG });
  let mirrorRoot = '';

  forgeContract('GitHubForge live', async () => {
    mirrorRoot = await mkdtemp(join(tmpdir(), 'asf-live-mirrors-'));
    const forge = new GitHubForge({
      appId: Number(E.ASF_LIVE_APP_ID),
      privateKey: await readFile(E.ASF_LIVE_APP_KEY_FILE as string, 'utf8'),
      clientId: E.ASF_LIVE_CLIENT_ID,
      identityClient: { clientId: E.ASF_LIVE_IDENTITY_CLIENT_ID as string, kind: 'github-app' },
      mirrorRoot,
    });
    const { data: me } = await identity.rest.users.getAuthenticated();
    return {
      forge,
      repo,
      user: { token: userToken, login: me.login, id: me.id },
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
        const event =
          r.state === 'approved' ? 'APPROVE' : r.state === 'changes_requested' ? 'REQUEST_CHANGES' : 'COMMENT';
        await user.rest.pulls.createReview({
          owner,
          repo: name,
          pull_number: n,
          commit_id: r.commitSha,
          event,
          body: r.body,
        });
      },
      cleanup: async () => {
        const open = await user.paginate(user.rest.pulls.list, { owner, repo: name, state: 'open', per_page: 100 });
        for (const p of open.filter((x) => OWN_BRANCH.test(x.head.ref))) {
          await user.rest.pulls.update({ owner, repo: name, pull_number: p.number, state: 'closed' });
        }
        const branches = await user.paginate(user.rest.repos.listBranches, { owner, repo: name, per_page: 100 });
        for (const b of branches.filter((x) => OWN_BRANCH.test(x.name))) {
          await user.rest.git.deleteRef({ owner, repo: name, ref: `heads/${b.name}` }).catch(() => undefined);
        }
        await rm(mirrorRoot, { recursive: true, force: true });
      },
    };
  });

  describe('live extras (S0 question 5)', () => {
    it('(verify) GitHub names the identity client on the user token, with no scopes', async () => {
      const res = await identity.rest.users.getAuthenticated();
      expect(res.headers['x-oauth-client-id']).toBe(E.ASF_LIVE_IDENTITY_CLIENT_ID);
      expect(String(res.headers['x-oauth-scopes'] ?? '').trim()).toBe('');
    });

    it.skipIf(!E.ASF_LIVE_REMOTE_DOOR_TOKEN || !E.ASF_LIVE_REMOTE_DOOR_CLIENT_ID)(
      '(verify, spec 5.2) GitHub names the remote door client on its token, with no scopes',
      async () => {
        const rd = new Octokit({ auth: E.ASF_LIVE_REMOTE_DOOR_TOKEN, log: SILENT_LOG });
        const res = await rd.rest.users.getAuthenticated();
        expect(res.headers['x-oauth-client-id']).toBe(E.ASF_LIVE_REMOTE_DOOR_CLIENT_ID);
        // If this fails with `offline_access`, every clean claude.ai sign-in is refused at the door.
        expect(String(res.headers['x-oauth-scopes'] ?? '').trim()).toBe('');
      },
    );

    it('(verify) the identity token cannot review: it holds no permission', async () => {
      const { data: pulls } = await user.rest.pulls.list({ owner, repo: name, state: 'open', per_page: 1 });
      const n = pulls[0]?.number;
      if (n === undefined) return;
      await expect(
        identity.rest.pulls.createReview({ owner, repo: name, pull_number: n, event: 'COMMENT', body: 'probe' }),
      ).rejects.toMatchObject({ status: expect.any(Number) });
    });
  });
}

// The adapter beyond the contract: who authenticates where, token handling, error mapping, rules
// and probe against the shipped rulesets, and the fail-closed edges. All on nock fixtures.
import { randomUUID } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { commitFiles, ForgeError, git, revParse } from '@asf/seams';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GitHubAllowance } from './allowance.js';
import { GitHubForge } from './forge.js';
import { GitTransport } from './git-transport.js';
import { resolveOptions } from './options.js';
import { loadShippedRulesets, type Ruleset } from './testing/rulesets.js';
import { makeEnv, OWNER, OWNER_TOKEN, type TestEnv } from './testing/setup.js';

vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });

let env: TestEnv | null = null;
afterEach(async () => {
  await env?.cleanup();
  env = null;
});

async function setup(o: Parameters<typeof makeEnv>[0] = {}): Promise<TestEnv> {
  env = await makeEnv(o);
  return env;
}

async function codeOf(p: Promise<unknown>): Promise<string> {
  const e = await p.then(
    () => null,
    (x: unknown) => x,
  );
  expect(e).toBeInstanceOf(ForgeError);
  return (e as ForgeError).code;
}

/** A pushed factory branch with an open PR; returns the branch, its commit and the PR number. */
async function openPr(e: TestEnv, files: Record<string, string> = { 'b.txt': 'b\n' }) {
  const { gitDir } = await e.forge.mirror(e.repo);
  const c = await commitFiles(gitDir, { parent: e.initial, files, message: 'step' });
  const branch = `factory/ASF-9-${randomUUID().slice(0, 8)}`;
  await e.forge.push(e.repo, gitDir, c, branch, null);
  const pr = await e.forge.openOrUpdatePR(e.repo, { branch, title: 'ASF-9: t', body: 'b' });
  return { gitDir, c, branch, n: pr.number };
}

/** Ruleset 1 plus a `required_status_checks` rule naming `contexts` (v0.5 §11: the owner adds it). */
function withRequiredChecks(rs: Ruleset[], contexts: string[]): Ruleset[] {
  return rs.map((r) =>
    r.id === 1
      ? {
          ...r,
          rules: [
            ...r.rules,
            {
              type: 'required_status_checks',
              parameters: {
                strict_required_status_checks_policy: false,
                required_status_checks: contexts.map((context) => ({ context })),
              },
            },
          ],
        }
      : r,
  );
}

function withBypass(rs: Ruleset[], mode: 'always' | 'pull_request', appId: number): Ruleset[] {
  return rs.map((r) =>
    r.id === 1
      ? {
          ...r,
          bypass_actors: [
            ...(r.bypass_actors ?? []),
            { actor_id: appId, actor_type: 'Integration', bypass_mode: mode },
          ],
        }
      : r,
  );
}

describe('plan-ofs WP7a: closePR', () => {
  it('closes an open factory/** pull request of the repo; a closed one is left as it is', async () => {
    const e = await setup();
    const { n } = await openPr(e);
    const head = (await e.forge.getPR(e.repo, n)).headRef;
    await e.forge.closePR(e.repo, n, head);
    expect((await e.forge.getPR(e.repo, n)).state).toBe('closed');
    await e.forge.closePR(e.repo, n, head);
    expect((await e.forge.getPR(e.repo, n)).state).toBe('closed');
  });

  it('refuses another head ref than the one expected', async () => {
    const e = await setup();
    const { n } = await openPr(e);
    expect(await codeOf(e.forge.closePR(e.repo, n, 'factory/operations-stop-factory-000000000000'))).toBe(
      'refused-branch',
    );
    expect((await e.forge.getPR(e.repo, n)).state).toBe('open');
  });

  it('refuses a fork’s factory/** head (same branch name, head.repo of another full_name)', async () => {
    const e = await setup();
    await e.emu.pushAs(e.repo, 'factory/operations-stop-factory-0123456789ab', e.emu.botId, { 'c.txt': 'c\n' });
    const n = e.emu.addPullAs(e.repo, {
      head: 'factory/operations-stop-factory-0123456789ab',
      authorId: e.emu.botId,
      title: 'Factory operations: emergency stop',
      body: '',
      headRepo: 'mallory/app',
    });
    expect(await codeOf(e.forge.closePR(e.repo, n, 'factory/operations-stop-factory-0123456789ab'))).toBe(
      'refused-branch',
    );
    expect((await e.forge.getPR(e.repo, n)).state).toBe('open');
  });

  it('refuses a factory/** pull request a person opened (the App closes only its own)', async () => {
    const e = await setup();
    await e.emu.pushAs(e.repo, 'factory/operations-stop-factory-0123456789ab', OWNER.id, { 'c.txt': 'c\n' });
    const n = e.emu.addPullAs(e.repo, {
      head: 'factory/operations-stop-factory-0123456789ab',
      authorId: OWNER.id,
      title: 'Factory operations: emergency stop',
      body: '',
    });
    expect(await codeOf(e.forge.closePR(e.repo, n, 'factory/operations-stop-factory-0123456789ab'))).toBe(
      'refused-branch',
    );
    expect((await e.forge.getPR(e.repo, n)).state).toBe('open');
  });

  it('refuses a pull request whose head is not a factory/** branch (a person’s PR is never closed)', async () => {
    const e = await setup();
    await e.emu.pushAs(e.repo, 'session/ASF-9', OWNER.id, { 'c.txt': 'c\n' });
    const n = e.emu.addPullAs(e.repo, { head: 'session/ASF-9', authorId: OWNER.id, title: 'ASF-9: mine', body: '' });
    expect(await codeOf(e.forge.closePR(e.repo, n, 'session/ASF-9'))).toBe('refused-branch');
    expect((await e.forge.getPR(e.repo, n)).state).toBe('open');
  });
});

describe('authentication', () => {
  it('uses the App JWT only to find the installation and mint tokens; repo calls use a repo-scoped token', async () => {
    const e = await setup();
    await openPr(e);
    await e.forge.installation(e.repo);
    const jwtCalls = e.emu.calls.filter((c) => c.auth === 'jwt');
    expect(jwtCalls.length).toBeGreaterThan(0);
    for (const c of jwtCalls)
      expect(c.path).toMatch(/^\/repos\/owner\/app\/installation$|^\/app\/installations\/\d+\/access_tokens$/);
    for (const c of e.emu.calls) {
      if (c.path.startsWith('/repos/owner/app/') && c.path !== '/repos/owner/app/installation')
        expect(c.auth).toBe('installation');
      expect(c.auth).not.toBe('bad');
      expect(c.auth).not.toBe('none');
    }
    // One token per call class, reused (auth-app cache), each scoped to the one repository.
    expect(e.emu.minted).toHaveLength(3);
    expect(e.emu.mintedScopes).toEqual([['app'], ['app'], ['app']]);
  });

  it('narrows each installation token to the permissions of its call class (review m5)', async () => {
    const e = await setup();
    await e.forge.defaultBranch(e.repo);
    await e.forge.readProtected(e.repo, ['README.md']);
    // Reads alone: one token, and it can write nothing.
    expect(e.emu.mintedPermissions).toEqual([
      { metadata: 'read', contents: 'read', pull_requests: 'read', statuses: 'read', checks: 'read' },
    ]);
    const { c, n } = await openPr(e);
    await e.forge.setStatus(e.repo, c, 'factory/verify', 'success', 'ok');
    await e.forge.comment(e.repo, n, 'hello');
    await e.forge.reviews(e.repo, n);
    await e.forge.checks(e.repo, c);
    expect(e.emu.mintedPermissions.slice(1)).toEqual([
      { metadata: 'read', contents: 'write' },
      { metadata: 'read', contents: 'read', pull_requests: 'write' },
      { metadata: 'read', statuses: 'write' },
    ]);
    // Every call got through with its narrow token.
    expect(e.emu.permissionRefusals).toEqual([]);
  });

  it('a token is never asked for more than the installation holds', async () => {
    const e = await setup();
    e.emu.setPermissions(e.repo, { metadata: 'read', contents: 'read' });
    await e.forge.defaultBranch(e.repo);
    expect(e.emu.mintedPermissions).toEqual([{ metadata: 'read', contents: 'read' }]);
    const { gitDir } = await e.forge.mirror(e.repo);
    const c = await commitFiles(gitDir, { parent: e.initial, files: { 'x.txt': 'x' }, message: 'm' });
    // The push token is narrowed to read, so GitHub refuses the push; nothing is asked beyond.
    await expect(e.forge.push(e.repo, gitDir, c, 'factory/ASF-1-x', null)).rejects.toBeInstanceOf(ForgeError);
    expect(e.emu.mintedPermissions.every((p) => !Object.values(p).includes('write'))).toBe(true);
  });

  it('git carries the installation token as Basic auth from the environment, never in the URL or argv', async () => {
    const e = await setup();
    await openPr(e);
    expect(e.emu.gitLog.length).toBeGreaterThan(0);
    for (const l of e.emu.gitLog) {
      expect(l.ok).toBe(true);
      expect(e.emu.minted).toContain(l.token);
      expect(l.path).not.toContain('ghs_');
    }
    const t = new GitTransport(resolveOptions({ appId: 1, privateKey: 'x PRIVATE KEY x', mirrorRoot: '/tmp/x' }));
    expect(t.remoteUrl(e.repo)).toBe('https://github.com/owner/app.git');
    const envVars = t.authEnv('ghs_secret');
    expect(envVars).toEqual({
      GIT_CONFIG_COUNT: '1',
      GIT_CONFIG_KEY_0: 'http.https://github.com/.extraheader',
      GIT_CONFIG_VALUE_0: `AUTHORIZATION: basic ${Buffer.from('x-access-token:ghs_secret').toString('base64')}`,
    });
    // The mirror's config holds no credential.
    const { gitDir } = await e.forge.mirror(e.repo);
    const config = await readFile(join(gitDir, 'config'), 'utf8');
    for (const tok of e.emu.minted) expect(config).not.toContain(tok);
    expect(config).not.toMatch(/extraheader|AUTHORIZATION/i);
  });

  it('refuses a repo name that could leave the mirror root, before any call', async () => {
    const e = await setup();
    const before = e.emu.calls.length;
    for (const bad of [
      { owner: '..', name: 'x' },
      { owner: 'owner', name: '..' },
      { owner: 'owner/x', name: 'app' },
      { owner: 'owner', name: 'a/b' },
    ]) {
      expect(await codeOf(e.forge.mirror(bad))).toBe('not-found');
      expect(await codeOf(e.forge.defaultBranch(bad))).toBe('not-found');
    }
    expect(e.emu.calls.length).toBe(before);
  });

  it('a failure surfaces a fixed message: no token, no GitHub text', async () => {
    const e = await setup();
    await e.forge.defaultBranch(e.repo);
    e.emu.fail({ method: 'GET', path: /\/repos\/owner\/app$/, status: 500, body: { message: `boom ${OWNER_TOKEN}` } });
    const err = (await e.forge.defaultBranch(e.repo).then(
      () => null,
      (x: unknown) => x,
    )) as ForgeError;
    expect(err).toBeInstanceOf(ForgeError);
    expect(err.code).toBe('unavailable');
    expect(err.message).toBe('GitHub: GET repository failed (HTTP 500)');
    for (const t of [...e.emu.minted, OWNER_TOKEN]) expect(JSON.stringify(err)).not.toContain(t);
  });

  it('maps rate limits, 404 and 5xx to their codes', async () => {
    let now = Date.now();
    const e = await setup({ forge: { allowance: new GitHubAllowance(undefined, () => now) } });
    const path = /\/repos\/owner\/app$/;
    e.emu.fail({
      method: 'GET',
      path,
      status: 403,
      headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '1' },
      body: { message: 'API rate limit exceeded' },
    });
    expect(await codeOf(e.forge.defaultBranch(e.repo))).toBe('rate-limited');
    now += 60_000; // a refusal pauses the next calls
    e.emu.fail({ method: 'GET', path, status: 429, body: { message: 'slow down' } });
    expect(await codeOf(e.forge.defaultBranch(e.repo))).toBe('rate-limited');
    now += 60_000;
    e.emu.fail({ method: 'GET', path, status: 404 });
    expect(await codeOf(e.forge.defaultBranch(e.repo))).toBe('not-found');
    e.emu.fail({ method: 'GET', path, status: 502 });
    expect(await codeOf(e.forge.defaultBranch(e.repo))).toBe('unavailable');
    await expect(e.forge.defaultBranch(e.repo)).resolves.toMatchObject({ name: 'main' });
  });

  it('retries a 5xx when retries are on (Octokit retry plugin, throttling on)', async () => {
    const e = await setup({ forge: { retries: 1, throttle: true } });
    e.emu.fail({ method: 'GET', path: /\/repos\/owner\/app$/, status: 502 });
    await expect(e.forge.defaultBranch(e.repo)).resolves.toMatchObject({ name: 'main', sha: e.initial });
  });

  it('an uninstalled App fails closed and is looked up again next time', async () => {
    const e = await setup();
    e.emu.fail({ method: 'GET', path: /\/installation$/, status: 404 });
    expect(await codeOf(e.forge.defaultBranch(e.repo))).toBe('not-found');
    await expect(e.forge.defaultBranch(e.repo)).resolves.toMatchObject({ sha: e.initial });
  });
});

describe('verifyUserSession (device-flow check)', () => {
  it('accepts a user token of the identity client and returns login and ID', async () => {
    const e = await setup();
    await expect(e.forge.verifyUserSession(OWNER_TOKEN)).resolves.toEqual({ login: OWNER.login, id: OWNER.id });
    expect(e.emu.calls.filter((c) => c.auth === 'user').map((c) => c.path)).toEqual(['/user']);
  });

  it('refuses a token that is not a GitHub App user token without calling GitHub', async () => {
    const e = await setup();
    for (const t of [
      'ghp_classicPersonalToken01',
      'gho_oauthAppToken000001',
      'github_pat_11ABC',
      'ghs_installation0001',
      '',
      'ghu_x y',
      'ghu_a\nb',
    ]) {
      e.emu.addUser(t || 'empty', { login: 'mallory', id: 6666 });
      expect(await codeOf(e.forge.verifyUserSession(t))).toBe('bad-token');
    }
    expect(e.emu.calls).toHaveLength(0);
  });

  it('refuses an unknown or expired token: GitHub answers 401', async () => {
    const e = await setup();
    expect(await codeOf(e.forge.verifyUserSession('ghu_unknownToken00001'))).toBe('bad-token');
    e.emu.fail({ method: 'GET', path: /^\/user$/, status: 401, body: { message: 'Bad credentials' } });
    expect(await codeOf(e.forge.verifyUserSession(OWNER_TOKEN))).toBe('bad-token');
  });

  // Sign-in audit SA-2: an outage or a rate limit says nothing about the token. It is refused as
  // retryable (never `bad-token`), so no door drops the sign-in or ends the session.
  it('a rate limit is rate-limited, not a bad token (SA-2)', async () => {
    const e = await setup();
    e.emu.fail({ method: 'GET', path: /^\/user$/, status: 429, headers: { 'retry-after': '30' } });
    expect(await codeOf(e.forge.verifyUserSession(OWNER_TOKEN))).toBe('rate-limited');
    e.emu.fail({
      method: 'GET',
      path: /^\/user$/,
      status: 403,
      headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '1' },
    });
    expect(await codeOf(e.forge.verifyUserSession(OWNER_TOKEN))).toBe('rate-limited');
    e.emu.fail({
      method: 'GET',
      path: /^\/user$/,
      status: 403,
      body: { message: 'You have exceeded a secondary rate limit' },
    });
    expect(await codeOf(e.forge.verifyUserSession(OWNER_TOKEN))).toBe('rate-limited');
    await expect(e.forge.verifyUserSession(OWNER_TOKEN)).resolves.toEqual({ login: OWNER.login, id: OWNER.id });
  });

  it('a GitHub outage or any other status is unavailable, not a bad token (SA-2)', async () => {
    const e = await setup();
    for (const status of [500, 502, 503, 504, 404, 403]) {
      e.emu.fail({ method: 'GET', path: /^\/user$/, status });
      expect(await codeOf(e.forge.verifyUserSession(OWNER_TOKEN)), String(status)).toBe('unavailable');
    }
    await expect(e.forge.verifyUserSession(OWNER_TOKEN)).resolves.toEqual({ login: OWNER.login, id: OWNER.id });
  });

  it('a network failure is unavailable, and the error never holds the token (SA-2)', async () => {
    // Nothing listens on loopback port 1 (and nock refuses the connect): a network failure.
    const e = await setup({ forge: { apiBaseUrl: 'http://127.0.0.1:1' } });
    const down = await e.forge.verifyUserSession(OWNER_TOKEN).catch((x: unknown) => x);
    expect(down).toBeInstanceOf(ForgeError);
    expect((down as ForgeError).code).toBe('unavailable');
    expect(String((down as ForgeError).message)).not.toContain(OWNER_TOKEN);
    expect(e.emu.calls).toHaveLength(0);
  });

  it('a timeout is unavailable (SA-2)', async () => {
    const t = await setup();
    const kit = (t.forge as unknown as { userKit: { rest: { users: { getAuthenticated: () => Promise<unknown> } } } })
      .userKit;
    vi.spyOn(kit.rest.users, 'getAuthenticated').mockRejectedValueOnce(
      new DOMException('The operation timed out.', 'TimeoutError'),
    );
    expect(await codeOf(t.forge.verifyUserSession(OWNER_TOKEN))).toBe('unavailable');
  });

  it('refuses a token GitHub says belongs to another OAuth client', async () => {
    const e = await setup({ forge: { identityClient: { clientId: 'Iv23liSOMEONEELSE', kind: 'github-app' } } });
    expect(await codeOf(e.forge.verifyUserSession(OWNER_TOKEN))).toBe('bad-token');
  });

  it("refuses the factory App's own user token: it could approve and merge (review M1)", async () => {
    const e = await setup();
    e.emu.addUser('ghu_factoryAppUserToken01', { ...OWNER, roleId: 5 }, { clientId: e.emu.clientId });
    expect(await codeOf(e.forge.verifyUserSession('ghu_factoryAppUserToken01'))).toBe('bad-token');
  });

  it('fails closed when GitHub does not name the client (review m1)', async () => {
    const e = await setup();
    e.emu.addUser('ghu_noClientHeader000001', { ...OWNER }, { clientId: null });
    expect(await codeOf(e.forge.verifyUserSession('ghu_noClientHeader000001'))).toBe('bad-token');
  });

  it('refuses a token that carries any OAuth scope', async () => {
    const e = await setup();
    e.emu.addUser('ghu_scopedToken00000001', { ...OWNER }, { scopes: 'repo' });
    expect(await codeOf(e.forge.verifyUserSession('ghu_scopedToken00000001'))).toBe('bad-token');
  });

  it('with no identity client configured, every user session is refused without a call', async () => {
    const e = await setup({ forge: { identityClient: undefined } });
    expect(await codeOf(e.forge.verifyUserSession(OWNER_TOKEN))).toBe('bad-token');
    expect(e.emu.calls).toHaveLength(0);
  });

  it('an OAuth App identity client: gho_ tokens with an empty scopes header only', async () => {
    const e = await setup({ forge: { identityClient: { clientId: 'Ov23liIDENTITY', kind: 'oauth-app' } } });
    e.emu.addUser('gho_noScopes0000000001', { ...OWNER }, { clientId: 'Ov23liIDENTITY', scopes: '' });
    e.emu.addUser('gho_repoScope000000001', { ...OWNER }, { clientId: 'Ov23liIDENTITY', scopes: 'repo, read:org' });
    e.emu.addUser('gho_noScopeHeader00001', { ...OWNER }, { clientId: 'Ov23liIDENTITY' });
    await expect(e.forge.verifyUserSession('gho_noScopes0000000001')).resolves.toEqual({ ...OWNER });
    expect(await codeOf(e.forge.verifyUserSession('gho_repoScope000000001'))).toBe('bad-token');
    expect(await codeOf(e.forge.verifyUserSession('gho_noScopeHeader00001'))).toBe('bad-token');
    expect(await codeOf(e.forge.verifyUserSession(OWNER_TOKEN))).toBe('bad-token');
  });

  it('never sends the user token anywhere but GET /user', async () => {
    const e = await setup();
    await e.forge.verifyUserSession(OWNER_TOKEN);
    await openPr(e);
    expect(
      e.emu.calls.filter((c) => c.auth === 'user').map(({ method, path, auth }) => ({ method, path, auth })),
    ).toEqual([{ method: 'GET', path: '/user', auth: 'user' }]);
    for (const l of e.emu.gitLog) expect(l.token).not.toBe(OWNER_TOKEN);
  });
});

describe('verifyUserSession asked for the remote door client (remote MCP door, spec 5.2)', () => {
  const REMOTE_DOOR = 'Iv23liREMOTEDOOR';
  const RD_TOKEN = 'ghu_remoteDoorToken000000001';
  async function withRemoteDoor(o: { clientId?: string | null; scopes?: string | null } = {}) {
    const e = await setup({ forge: { remoteDoorClientId: REMOTE_DOOR } });
    e.emu.addUser(RD_TOKEN, { ...OWNER }, { clientId: REMOTE_DOOR, ...o });
    return e;
  }

  it('accepts a remote door token only when that client is asked for by name', async () => {
    const e = await withRemoteDoor();
    await expect(e.forge.verifyUserSession(RD_TOKEN, { client: 'remote-door' })).resolves.toEqual({ ...OWNER });
    expect(await codeOf(e.forge.verifyUserSession(RD_TOKEN))).toBe('bad-token');
    expect(await codeOf(e.forge.verifyUserSession(RD_TOKEN, { client: 'identity' }))).toBe('bad-token');
    expect(e.emu.calls.filter((c) => c.auth === 'user').map((c) => c.path)).toEqual(['/user', '/user', '/user']);
  });

  it('the identity path is unchanged: its token passes as identity and never as the remote door', async () => {
    const e = await withRemoteDoor();
    await expect(e.forge.verifyUserSession(OWNER_TOKEN)).resolves.toEqual({ ...OWNER });
    await expect(e.forge.verifyUserSession(OWNER_TOKEN, { client: 'identity' })).resolves.toEqual({ ...OWNER });
    expect(await codeOf(e.forge.verifyUserSession(OWNER_TOKEN, { client: 'remote-door' }))).toBe('bad-token');
  });

  it("refuses the factory App's user token asked for as the remote door", async () => {
    const e = await withRemoteDoor();
    e.emu.addUser('ghu_factoryAppUserToken01', { ...OWNER, roleId: 5 }, { clientId: e.emu.clientId });
    expect(await codeOf(e.forge.verifyUserSession('ghu_factoryAppUserToken01', { client: 'remote-door' }))).toBe(
      'bad-token',
    );
  });

  it('fails closed when GitHub does not name the client', async () => {
    const e = await withRemoteDoor({ clientId: null });
    expect(await codeOf(e.forge.verifyUserSession(RD_TOKEN, { client: 'remote-door' }))).toBe('bad-token');
  });

  it('refuses a token that carries any OAuth scope, offline_access included', async () => {
    for (const scopes of ['repo', 'offline_access', 'read:user', ' offline_access ', 'offline_access, repo']) {
      const e = await withRemoteDoor({ scopes });
      expect(await codeOf(e.forge.verifyUserSession(RD_TOKEN, { client: 'remote-door' })), scopes).toBe('bad-token');
    }
  });

  it('accepts an empty scopes header, as GitHub may send for a GitHub App user token', async () => {
    const e = await withRemoteDoor({ scopes: '' });
    await expect(e.forge.verifyUserSession(RD_TOKEN, { client: 'remote-door' })).resolves.toEqual({ ...OWNER });
  });

  it('refuses a token that is not a GitHub App user token, or any other client name, without calling GitHub', async () => {
    const e = await withRemoteDoor();
    for (const t of ['gho_oauthAppToken000001', 'ghp_classicPersonalToken01', 'ghs_installation0001', '', 'ghu_a\nb']) {
      e.emu.addUser(t || 'empty', { login: 'mallory', id: 6666 }, { clientId: REMOTE_DOOR });
      expect(await codeOf(e.forge.verifyUserSession(t, { client: 'remote-door' }))).toBe('bad-token');
    }
    for (const client of ['factory', 'review', 'Remote-Door', ''] as never[]) {
      expect(await codeOf(e.forge.verifyUserSession(RD_TOKEN, { client }))).toBe('bad-token');
      expect(await codeOf(e.forge.verifyUserSession(OWNER_TOKEN, { client }))).toBe('bad-token');
    }
    expect(e.emu.calls).toHaveLength(0);
  });

  it('with no remote door client configured, every remote door session is refused without a call', async () => {
    const e = await setup();
    e.emu.addUser(RD_TOKEN, { ...OWNER }, { clientId: REMOTE_DOOR });
    expect(await codeOf(e.forge.verifyUserSession(RD_TOKEN, { client: 'remote-door' }))).toBe('bad-token');
    expect(e.emu.calls).toHaveLength(0);
    await expect(e.forge.verifyUserSession(OWNER_TOKEN)).resolves.toEqual({ ...OWNER });
  });

  it('an OAuth App identity client does not widen the remote door: ghu_ only, still checked', async () => {
    const e = await setup({
      forge: { identityClient: { clientId: 'Ov23liIDENTITY', kind: 'oauth-app' }, remoteDoorClientId: REMOTE_DOOR },
    });
    e.emu.addUser(RD_TOKEN, { ...OWNER }, { clientId: REMOTE_DOOR });
    e.emu.addUser('gho_remoteDoorLike00001', { ...OWNER }, { clientId: REMOTE_DOOR, scopes: '' });
    await expect(e.forge.verifyUserSession(RD_TOKEN, { client: 'remote-door' })).resolves.toEqual({ ...OWNER });
    expect(await codeOf(e.forge.verifyUserSession('gho_remoteDoorLike00001', { client: 'remote-door' }))).toBe(
      'bad-token',
    );
  });

  it('refuses an unknown or expired token (GitHub answers 401), and keeps the token out of the error', async () => {
    const e = await withRemoteDoor();
    const unknown = 'ghu_unknownRemoteDoorToken1';
    const err = await e.forge.verifyUserSession(unknown, { client: 'remote-door' }).then(
      () => null,
      (x: unknown) => x,
    );
    expect(err).toBeInstanceOf(ForgeError);
    expect((err as ForgeError).code).toBe('bad-token');
    expect(`${(err as Error).message} ${(err as Error).stack ?? ''}`).not.toContain(unknown);
    e.emu.fail({ method: 'GET', path: /^\/user$/, status: 401, body: { message: 'Bad credentials' } });
    expect(await codeOf(e.forge.verifyUserSession(RD_TOKEN, { client: 'remote-door' }))).toBe('bad-token');
  });

  // As the identity path (SA-2): an outage or a rate limit says nothing about the token. It is
  // refused as retryable (never `bad-token`), so the door keeps the token in its re-check lane.
  it('a rate limit is rate-limited, not a bad token', async () => {
    const e = await withRemoteDoor();
    e.emu.fail({ method: 'GET', path: /^\/user$/, status: 429, headers: { 'retry-after': '30' } });
    expect(await codeOf(e.forge.verifyUserSession(RD_TOKEN, { client: 'remote-door' }))).toBe('rate-limited');
    e.emu.fail({
      method: 'GET',
      path: /^\/user$/,
      status: 403,
      headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '1' },
    });
    expect(await codeOf(e.forge.verifyUserSession(RD_TOKEN, { client: 'remote-door' }))).toBe('rate-limited');
    e.emu.fail({
      method: 'GET',
      path: /^\/user$/,
      status: 403,
      body: { message: 'You have exceeded a secondary rate limit' },
    });
    expect(await codeOf(e.forge.verifyUserSession(RD_TOKEN, { client: 'remote-door' }))).toBe('rate-limited');
    await expect(e.forge.verifyUserSession(RD_TOKEN, { client: 'remote-door' })).resolves.toEqual({ ...OWNER });
  });

  it('a GitHub outage or any other status is unavailable, not a bad token', async () => {
    const e = await withRemoteDoor();
    for (const status of [500, 502, 503, 504, 404, 403]) {
      e.emu.fail({ method: 'GET', path: /^\/user$/, status });
      expect(await codeOf(e.forge.verifyUserSession(RD_TOKEN, { client: 'remote-door' })), String(status)).toBe(
        'unavailable',
      );
    }
    await expect(e.forge.verifyUserSession(RD_TOKEN, { client: 'remote-door' })).resolves.toEqual({ ...OWNER });
  });

  it('a network failure is unavailable, and the error never holds the token', async () => {
    // Nothing listens on loopback port 1 (and nock refuses the connect): a network failure.
    const e = await setup({ forge: { apiBaseUrl: 'http://127.0.0.1:1', remoteDoorClientId: REMOTE_DOOR } });
    const down = await e.forge.verifyUserSession(RD_TOKEN, { client: 'remote-door' }).catch((x: unknown) => x);
    expect(down).toBeInstanceOf(ForgeError);
    expect((down as ForgeError).code).toBe('unavailable');
    expect(`${(down as ForgeError).message} ${(down as ForgeError).stack ?? ''}`).not.toContain(RD_TOKEN);
    expect(e.emu.calls).toHaveLength(0);
  });

  it('a non-HTTP rejection (a timeout error) is unavailable', async () => {
    const t = await withRemoteDoor();
    const kit = (t.forge as unknown as { userKit: { rest: { users: { getAuthenticated: () => Promise<unknown> } } } })
      .userKit;
    vi.spyOn(kit.rest.users, 'getAuthenticated').mockRejectedValueOnce(
      new DOMException('The operation timed out.', 'TimeoutError'),
    );
    expect(await codeOf(t.forge.verifyUserSession(RD_TOKEN, { client: 'remote-door' }))).toBe('unavailable');
  });

  it('never sends the remote door token anywhere but GET /user', async () => {
    const e = await withRemoteDoor();
    await e.forge.verifyUserSession(RD_TOKEN, { client: 'remote-door' });
    await openPr(e);
    expect(
      e.emu.calls.filter((c) => c.auth === 'user').map(({ method, path, auth }) => ({ method, path, auth })),
    ).toEqual([{ method: 'GET', path: '/user', auth: 'user' }]);
    for (const l of e.emu.gitLog) expect(l.token).not.toBe(RD_TOKEN);
  });
});

describe('branchRules and probeRefCreate against the shipped rulesets', () => {
  it('ruleset 1 on the default branch: PR, one approval, code owner, no App bypass', async () => {
    const e = await setup();
    await expect(e.forge.branchRules(e.repo, 'main')).resolves.toEqual({
      requiresPR: true,
      approvals: 1,
      codeOwnerReview: true,
      appCanBypass: false,
      requiredChecks: [],
      blocksForcePush: true,
      blocksDeletion: true,
    });
  });

  it('factory/** has no pull-request rule (ruleset 2 excludes it)', async () => {
    const e = await setup();
    await expect(e.forge.branchRules(e.repo, 'factory/ASF-1-x')).resolves.toMatchObject({ requiresPR: false });
  });

  it('reports an App bypass in either mode', async () => {
    for (const mode of ['always', 'pull_request'] as const) {
      const e = await setup();
      e.emu.setRulesets(e.repo, withBypass(loadShippedRulesets(), mode, e.emu.appId));
      await expect(e.forge.branchRules(e.repo, 'main')).resolves.toMatchObject({ appCanBypass: true });
      await e.cleanup();
      env = null;
    }
  });

  it('an unreadable ruleset reports the bypass as unknown (null), not as "no bypass"', async () => {
    const e = await setup();
    e.emu.fail({ method: 'GET', path: /\/rulesets\/\d+$/, status: 404 });
    await expect(e.forge.branchRules(e.repo, 'main')).resolves.toMatchObject({ requiresPR: true, appCanBypass: null });
  });

  it('v0.5: the required status checks of every ruleset on the branch, by name', async () => {
    const shipped = withRequiredChecks(loadShippedRulesets(), ['diff-coverage', 'code-health']);
    const org: Ruleset = {
      id: 9,
      name: 'org-checks',
      target: 'branch',
      enforcement: 'active',
      conditions: { ref_name: { include: ['~DEFAULT_BRANCH'], exclude: [] } },
      rules: [{ type: 'required_status_checks', parameters: { required_status_checks: [{ context: 'build' }] } }],
    };
    const e = await setup({ rulesets: [...shipped, org, { ...org, id: 10, enforcement: 'evaluate' }] });
    await expect(e.forge.branchRules(e.repo, 'main')).resolves.toEqual({
      requiresPR: true,
      approvals: 1,
      codeOwnerReview: true,
      appCanBypass: false,
      requiredChecks: ['build', 'code-health', 'diff-coverage'],
      blocksForcePush: true,
      blocksDeletion: true,
    });
    // Ruleset 1 is the default branch's only: a factory branch requires none.
    await expect(e.forge.branchRules(e.repo, 'factory/ASF-1-x')).resolves.toMatchObject({ requiredChecks: [] });
  });

  it('v0.5: an unreadable ruleset is null ("the forge does not say"), the other rules still read', async () => {
    const e = await setup();
    e.emu.setRulesets(
      e.repo,
      loadShippedRulesets().map((r) =>
        r.id === 1 ? { ...r, rules: [...r.rules, { type: 'required_status_checks' }] } : r,
      ),
    );
    await expect(e.forge.branchRules(e.repo, 'main')).resolves.toEqual({
      requiresPR: true,
      approvals: 1,
      codeOwnerReview: true,
      appCanBypass: false,
      requiredChecks: null,
      blocksForcePush: true,
      blocksDeletion: true,
    });
    // A ruleset whose bypass view is unreadable still names its checks (they come with the rules).
    e.emu.setRulesets(e.repo, withRequiredChecks(loadShippedRulesets(), ['code-health']));
    e.emu.fail({ method: 'GET', path: /\/rulesets\/\d+$/, status: 404 });
    await expect(e.forge.branchRules(e.repo, 'main')).resolves.toMatchObject({
      appCanBypass: null,
      requiredChecks: ['code-health'],
    });
  });

  it('rules GitHub will not list throw, never read as "nothing required"', async () => {
    const e = await setup({ rulesets: withRequiredChecks(loadShippedRulesets(), ['code-health']) });
    e.emu.fail({ method: 'GET', path: /\/rules\/branches\//, status: 404 });
    await expect(e.forge.branchRules(e.repo, 'main')).rejects.toBeInstanceOf(ForgeError);
  });

  it('no rulesets: nothing required', async () => {
    const e = await setup({ rulesets: [] });
    await expect(e.forge.branchRules(e.repo, 'main')).resolves.toEqual({
      requiresPR: false,
      approvals: 0,
      codeOwnerReview: false,
      appCanBypass: false,
      requiredChecks: [],
      blocksForcePush: false,
      blocksDeletion: false,
    });
  });

  it('decision 75: a review-optional ruleset (no pull-request rule) still reports both blocks', async () => {
    const relaxed = loadShippedRulesets().map((r) =>
      r.id === 1 ? { ...r, rules: r.rules.filter((x) => x.type !== 'pull_request') } : r,
    );
    const e = await setup({ rulesets: relaxed });
    await expect(e.forge.branchRules(e.repo, 'main')).resolves.toMatchObject({
      requiresPR: false,
      blocksForcePush: true,
      blocksDeletion: true,
    });
    // Both answered by the rulesets: classic protection is not read.
    expect(e.emu.calls.some((c) => /^\/repos\/[^/]+\/[^/]+\/branches\//.test(c.path))).toBe(false);
  });

  it('decision 75: classic branch protection is read only for a block the rulesets lack', async () => {
    const onlyDeletion = loadShippedRulesets().map((r) =>
      r.id === 1 ? { ...r, rules: r.rules.filter((x) => x.type !== 'non_fast_forward') } : r,
    );
    const e = await setup({ rulesets: onlyDeletion });
    // Not protected: nothing more blocks.
    await expect(e.forge.branchRules(e.repo, 'main')).resolves.toMatchObject({
      blocksForcePush: false,
      blocksDeletion: true,
    });
    // Protected, but the App holds no Administration read: the forge does not say (fail closed).
    e.emu.setClassicProtection(e.repo, 'main', { allowForcePushes: false, allowDeletions: false });
    await expect(e.forge.branchRules(e.repo, 'main')).resolves.toMatchObject({
      blocksForcePush: null,
      blocksDeletion: true,
    });
    expect(e.emu.permissionRefusals).toEqual(['GET branch protection administration']);
    // A branch that does not exist has no classic protection; any other failure throws.
    await expect(e.forge.branchRules(e.repo, 'factory/ASF-1-x')).resolves.toMatchObject({
      blocksForcePush: false,
      blocksDeletion: false,
    });
    e.emu.fail({ method: 'GET', path: /\/branches\/main$/, status: 500 });
    await expect(e.forge.branchRules(e.repo, 'main')).rejects.toBeInstanceOf(ForgeError);
  });

  it('the probe is refused by ruleset 2 and leaves no ref', async () => {
    const e = await setup();
    expect(await e.forge.probeRefCreate(e.repo, `asf-probe-${randomUUID()}`)).toBe('refused');
    expect(await e.forge.probeRefCreate(e.repo, 'session/ASF-1')).toBe('refused');
  });

  it("GitHub's bare 422 'Reference update failed' is refused only when a creation rule applies", async () => {
    const bare = { method: 'POST', path: /\/git\/refs$/, status: 422, body: { message: 'Reference update failed' } };
    const ruled = await setup();
    ruled.emu.fail(bare);
    expect(await ruled.forge.probeRefCreate(ruled.repo, `asf-probe-${randomUUID()}`)).toBe('refused');
    // No ruleset covers the probe branch: the same answer proves nothing (fail closed).
    const open = await setup({ rulesets: [] });
    open.emu.fail(bare);
    expect(await codeOf(open.forge.probeRefCreate(open.repo, `asf-probe-${randomUUID()}`))).toBe('unavailable');
  });

  it('without ruleset 2 the probe reports created and deletes the ref', async () => {
    const e = await setup({ rulesets: loadShippedRulesets().filter((r) => r.id !== 2) });
    const ref = `asf-probe-${randomUUID()}`;
    expect(await e.forge.probeRefCreate(e.repo, ref)).toBe('created');
    expect(await e.emu.branchSha(e.repo, ref)).toBeNull();
  });

  it('a probe that cannot run throws instead of reading as refused', async () => {
    const e = await setup({ rulesets: [] });
    e.emu.fail({ method: 'POST', path: /\/git\/refs$/, status: 500 });
    expect(await codeOf(e.forge.probeRefCreate(e.repo, 'asf-probe-a'))).toBe('unavailable');
    e.emu.fail({ method: 'POST', path: /\/git\/refs$/, status: 422, body: { message: 'Reference already exists' } });
    expect(await codeOf(e.forge.probeRefCreate(e.repo, 'asf-probe-b'))).toBe('unavailable');
    expect(await codeOf(e.forge.probeRefCreate(e.repo, 'bad..name'))).toBe('not-found');
  });

  it('never probes inside factory/**', async () => {
    const e = await setup({ rulesets: [] });
    expect(await e.forge.probeRefCreate(e.repo, 'factory/x')).toBe('refused');
    expect(e.emu.calls.filter((c) => c.method === 'POST')).toHaveLength(0);
  });
});

describe('push', () => {
  it('refuses outside factory/** before any call, and the server would refuse too', async () => {
    const e = await setup();
    const { gitDir } = await e.forge.mirror(e.repo);
    const c = await commitFiles(gitDir, { parent: e.initial, files: { 'x.txt': 'x\n' }, message: 'x' });
    const calls = e.emu.calls.length;
    const gitCalls = e.emu.gitLog.length;
    for (const b of [
      'main',
      'session/ASF-1',
      'factory/',
      'factory/../main',
      'factory/a..b',
      'factory/x.lock',
      'factory/.hidden',
      'factory/a b',
      'factory/a:b',
    ]) {
      expect(await codeOf(e.forge.push(e.repo, gitDir, c, b, null))).toBe('refused-branch');
    }
    expect(e.emu.calls.length).toBe(calls);
    expect(e.emu.gitLog.length).toBe(gitCalls);
    // Defence in depth: the transport's plain push to a protected branch is refused by the server.
    const o = resolveOptions({
      appId: e.emu.appId,
      privateKey: e.emu.privateKey,
      mirrorRoot: e.mirrorRoot,
      gitBaseUrl: e.emu.gitUrl,
    });
    const token = e.emu.writeToken(e.repo);
    expect(await new GitTransport(o).push(e.repo, gitDir, c, 'session/ASF-1', token)).toBe('rejected-other');
    expect(await e.emu.branchSha(e.repo, 'session/ASF-1')).toBeNull();
  });

  it('a non-fast-forward the transport meets is reported, and the branch is unchanged', async () => {
    const e = await setup();
    const { gitDir, c, branch } = await openPr(e);
    const sideways = await commitFiles(gitDir, { parent: e.initial, files: { 'y.txt': 'y\n' }, message: 'y' });
    const o = resolveOptions({
      appId: e.emu.appId,
      privateKey: e.emu.privateKey,
      mirrorRoot: e.mirrorRoot,
      gitBaseUrl: e.emu.gitUrl,
    });
    const token = e.emu.writeToken(e.repo);
    expect(await new GitTransport(o).push(e.repo, gitDir, sideways, branch, token)).toBe('rejected-non-fast-forward');
    expect(await e.emu.branchSha(e.repo, branch)).toBe(c);
  });

  it('records the App as the pusher of its branches and the person as the pusher of theirs', async () => {
    const e = await setup();
    const { branch } = await openPr(e);
    await e.emu.pushAs(e.repo, 'session/ASF-2', OWNER.id, { 'z.txt': 'z\n' });
    const rows = await e.forge.listBranches(e.repo);
    expect(rows.find((b) => b.name === branch)?.authorId).toBe(e.emu.botId);
    expect(rows.find((b) => b.name === 'session/ASF-2')?.authorId).toBe(OWNER.id);
    expect(rows.find((b) => b.name === 'main')?.authorId).toBe(OWNER.id);
  });

  it('falls back to the commit author when activity is unreadable', async () => {
    const e = await setup();
    e.emu.fail({
      method: 'GET',
      path: /\/activity$/,
      status: 403,
      body: { message: 'Resource not accessible by integration' },
    });
    const rows = await e.forge.listBranches(e.repo);
    expect(rows).toEqual([{ name: 'main', sha: e.initial, authorId: null }]);
  });
});

describe('mirror and readProtected', () => {
  it('re-applies hooks off when the mirror config was changed', async () => {
    const e = await setup();
    const { gitDir } = await e.forge.mirror(e.repo);
    await writeFile(join(gitDir, 'config'), '[core]\n\tbare = true\n\thooksPath = hooks\n');
    await e.forge.mirror(e.repo);
    const raw = await git(['config', '--file', join(gitDir, 'config'), '--get', 'core.hooksPath']);
    expect(raw.stdout.trim()).toBe('/dev/null');
  });

  it('reads bytes exactly; a path that is not a tree path is null', async () => {
    const bin = '\u0000ÿ binary';
    const e = await setup({ files: { 'a.bin': bin, '.factory/factory.yaml': 'x: 1\n' } });
    const { commit, files } = await e.forge.readProtected(e.repo, [
      'a.bin',
      '.factory/factory.yaml',
      '../etc/passwd',
      '/abs',
      'a/./b',
      '.factory',
    ]);
    expect(commit).toBe(e.initial);
    expect(files.get('a.bin')?.equals(Buffer.from(bin))).toBe(true);
    expect(files.get('.factory/factory.yaml')?.toString()).toBe('x: 1\n');
    expect(files.get('../etc/passwd')).toBeNull();
    expect(files.get('/abs')).toBeNull();
    expect(files.get('a/./b')).toBeNull();
    expect(files.get('.factory')).toBeNull();
  });
});

describe('#4: mirrorCommit, a pinned commit no branch reaches', () => {
  /** A commit on top of main in the emulator's origin, moving no branch. */
  async function looseCommit(e: TestEnv, files: Record<string, string>): Promise<{ origin: string; commit: string }> {
    const origin = e.emu.originDir(e.repo);
    const commit = await commitFiles(origin, { parent: e.initial, files, message: 'pack' });
    return { origin, commit };
  }

  it('fetches a commit only an annotated tag reaches, which mirror (heads only) leaves out', async () => {
    const e = await setup();
    const { origin, commit } = await looseCommit(e, { 'pack.yaml': 'name: core\n' });
    await git(['tag', '-a', '-m', 'v0.9.0', 'v0.9.0', commit], { gitDir: origin });
    const { gitDir } = await e.forge.mirror(e.repo);
    expect(await revParse(gitDir, commit)).toBeNull();
    await expect(e.forge.mirrorCommit(e.repo, commit, { tag: 'v0.9.0' })).resolves.toEqual({ gitDir });
    expect(await revParse(gitDir, commit)).toBe(commit);
    // No ref was added: the mirror's refs are still the branches.
    expect((await git(['for-each-ref', '--format=%(refname)'], { gitDir })).stdout.trim()).toBe('refs/heads/main');
    // The fetch went out as the App, with an installation token.
    expect(e.emu.gitLog.at(-1)).toMatchObject({ ok: true });
  });

  it('fetches a commit whose branch was deleted, by its SHA', async () => {
    const e = await setup();
    const { origin, commit } = await looseCommit(e, { 'pack.yaml': 'name: core\n' });
    await git(['update-ref', 'refs/heads/pack/core', commit], { gitDir: origin });
    await git(['update-ref', '-d', 'refs/heads/pack/core'], { gitDir: origin });
    const { gitDir } = await e.forge.mirror(e.repo);
    expect(await revParse(gitDir, commit)).toBeNull();
    await e.forge.mirrorCommit(e.repo, commit);
    expect(await revParse(gitDir, commit)).toBe(commit);
  });

  it('falls back to the tag when the forge refuses the SHA, and never takes the tag’s other commit', async () => {
    const e = await setup();
    const { origin, commit } = await looseCommit(e, { 'pack.yaml': 'name: core\n' });
    await git(['tag', '-a', '-m', 'v1.0.0', 'v1.0.0', commit], { gitDir: origin });
    e.emu.setAdvertisedOnly(true);
    expect(await codeOf(e.forge.mirrorCommit(e.repo, commit))).toBe('not-found');
    const { gitDir } = await e.forge.mirrorCommit(e.repo, commit, { tag: 'v1.0.0' });
    expect(await revParse(gitDir, commit)).toBe(commit);
    // The tag moved to another commit: fetching through it does not bring the locked one.
    const { commit: other } = await looseCommit(e, { 'pack.yaml': 'name: other\n' });
    const { commit: moved } = await looseCommit(e, { 'pack.yaml': 'name: moved\n' });
    await git(['tag', '-f', '-a', '-m', 'v1.0.0', 'v1.0.0', moved], { gitDir: origin });
    expect(await codeOf(e.forge.mirrorCommit(e.repo, other, { tag: 'v1.0.0' }))).toBe('not-found');
    expect(await revParse(gitDir, other)).toBeNull();
  });

  it('refuses a SHA or tag that is not one before any fetch', async () => {
    const e = await setup();
    const before = e.emu.gitLog.length;
    for (const [c, tag] of [
      ['main', undefined],
      ['abc', undefined],
      [e.initial, '--upload-pack=x'],
      [e.initial, 'v1..2'],
      [e.initial, 'a b'],
    ] as const) {
      expect(await codeOf(e.forge.mirrorCommit(e.repo, c, tag === undefined ? {} : { tag }))).toBe('not-found');
    }
    expect(e.emu.gitLog.length).toBe(before);
  });
});

describe('pull requests, checks, reviews, merge', () => {
  it('only opens pull requests from factory/**', async () => {
    const e = await setup();
    await e.emu.pushAs(e.repo, 'session/ASF-2', OWNER.id, { 'z.txt': 'z\n' });
    expect(await codeOf(e.forge.openOrUpdatePR(e.repo, { branch: 'session/ASF-2', title: 't', body: '' }))).toBe(
      'refused-branch',
    );
  });

  it('cuts text to GitHub limits instead of failing', async () => {
    const e = await setup();
    const { gitDir } = await e.forge.mirror(e.repo);
    const c = await commitFiles(gitDir, { parent: e.initial, files: { 'q.txt': 'q\n' }, message: 'q' });
    const branch = 'factory/ASF-4-long';
    await e.forge.push(e.repo, gitDir, c, branch, null);
    const pr = await e.forge.openOrUpdatePR(e.repo, { branch, title: 'T'.repeat(400), body: 'b' });
    expect(e.emu.prText(e.repo, pr.number).title).toHaveLength(256);
    await e.forge.setStatus(e.repo, c, 'factory/verify', 'pending', 'd'.repeat(500));
    expect(e.emu.statusDescriptions(e.repo, c)).toEqual(['d'.repeat(140)]);
  });

  it('merges check runs and statuses per name, latest run wins, the worse of a clash wins', async () => {
    const e = await setup();
    const { c } = await openPr(e);
    e.emu.addCheckRun(e.repo, c, 'ci', 'completed', 'failure');
    e.emu.addCheckRun(e.repo, c, 'ci', 'completed', 'success');
    e.emu.addCheckRun(e.repo, c, 'lint', 'in_progress', null);
    e.emu.addCheckRun(e.repo, c, 'docs', 'completed', 'skipped');
    e.emu.addCheckRun(e.repo, c, 'e2e', 'completed', 'timed_out');
    e.emu.addStatus(e.repo, c, 'legacy', 'success');
    e.emu.addStatus(e.repo, c, 'legacy', 'error');
    e.emu.addStatus(e.repo, c, 'e2e', 'success');
    expect(await e.forge.checks(e.repo, c)).toEqual([
      { name: 'ci', status: 'success' },
      { name: 'docs', status: 'neutral' },
      { name: 'e2e', status: 'failure' },
      { name: 'legacy', status: 'failure' },
      { name: 'lint', status: 'pending' },
    ]);
    expect(await codeOf(e.forge.checks(e.repo, 'main'))).toBe('not-found');
  });

  // Autonomy review fixes (S-L6): a workflow (or anyone) with `statuses: write` could post
  // `factory/verify: success` and pass for the factory's verdict, or replace a later failure.
  it('factory/* statuses and check runs count only when the factory App wrote them', async () => {
    const e = await setup();
    const { c } = await openPr(e);
    // Nobody but the App: a workflow's status and check run under factory/* are not seen at all.
    e.emu.addStatus(e.repo, c, 'factory/verify', 'success');
    e.emu.addCheckRun(e.repo, c, 'factory/review-slot', 'completed', 'success');
    e.emu.addStatus(e.repo, c, 'ci/test', 'success');
    expect(await e.forge.checks(e.repo, c)).toEqual([{ name: 'ci/test', status: 'success' }]);
    // The App's failure stands, even under a later success by someone else.
    await e.forge.setStatus(e.repo, c, 'factory/verify', 'failure', 'review brief: fail');
    e.emu.addStatus(e.repo, c, 'factory/verify', 'success');
    e.emu.addStatus(e.repo, c, 'factory/verify', 'success', { id: 7, login: 'mallory', type: 'User' });
    e.emu.addStatus(e.repo, c, 'factory/verify', 'success', { id: 8, login: 'other-app[bot]', type: 'Bot' });
    expect(await e.forge.checks(e.repo, c)).toContainEqual({ name: 'factory/verify', status: 'failure' });
    // The App's own later status is read as before.
    await e.forge.setStatus(e.repo, c, 'factory/verify', 'success', 'review brief: pass');
    expect(await e.forge.checks(e.repo, c)).toContainEqual({ name: 'factory/verify', status: 'success' });
    // A check run under factory/* counts only when it is the App's own.
    e.emu.addCheckRun(e.repo, c, 'factory/verify', 'completed', 'failure', undefined, e.emu.appId);
    expect(await e.forge.checks(e.repo, c)).toContainEqual({ name: 'factory/verify', status: 'failure' });
  });

  it('factory/* statuses read nothing when the App cannot be read (fail closed)', async () => {
    const e = await setup();
    const { c } = await openPr(e);
    await e.forge.setStatus(e.repo, c, 'factory/verify', 'success', 'review brief: pass');
    e.emu.fail({ method: 'GET', path: /^\/app$/, status: 500, times: 10 });
    expect(await codeOf(e.forge.checks(e.repo, c))).toBe('unavailable');
  });

  describe('item 3b: failureAnnotations', () => {
    const failure = (message: string) => ({
      path: 'a.test.ts',
      line: 1,
      level: 'failure' as const,
      title: 'a',
      message,
    });
    const isAnnotations = (c: { path: string }) => c.path.endsWith('/annotations');

    it('reads the latest run of each failed check only, and no factory/* run of anyone else', async () => {
      const e = await setup();
      const { c } = await openPr(e);
      const add = (name: string, conclusion: string, message: string, appId?: number) =>
        e.emu.addCheckRun(e.repo, c, name, 'completed', conclusion, undefined, appId, [failure(message)]);
      add('fixed', 'failure', 'old run');
      add('fixed', 'success', 'green run');
      add('broke', 'failure', 'first try');
      const broke = add('broke', 'failure', 'second try');
      const slow = add('slow', 'timed_out', 'too slow');
      add('factory/verify', 'failure', 'not the factory');
      const rows = (await e.forge.failureAnnotations(e.repo, c)).map((a) => [a.check, a.message]);
      expect(rows).toEqual([
        ['broke', 'second try'],
        ['slow', 'too slow'],
      ]);
      const read = e.emu.calls.filter(isAnnotations).map((x) => x.path);
      expect(read).toEqual([broke, slow].map((id) => `/repos/owner/app/check-runs/${id}/annotations`));
      expect(await codeOf(e.forge.failureAnnotations(e.repo, 'main'))).toBe('not-found');
    });

    it('reads no page past the limit', async () => {
      const e = await setup({ pageSize: 10 });
      const { c } = await openPr(e);
      const many = Array.from({ length: 50 }, (_, i) => failure(`${i}`));
      for (const name of ['unit', 'e2e'])
        e.emu.addCheckRun(e.repo, c, name, 'completed', 'failure', undefined, undefined, many);
      expect(await e.forge.failureAnnotations(e.repo, c)).toHaveLength(20);
      expect(e.emu.calls.filter(isAnnotations)).toHaveLength(2);
    });

    it('makes at most 40 requests for all the failed checks together, then throws', async () => {
      const e = await setup({ pageSize: 10 });
      const { c } = await openPr(e);
      const add = (name: string, pages: number, last: ReturnType<typeof failure>[]) => {
        const warnings = Array.from({ length: pages * 10 - last.length }, () => ({
          ...failure('w'),
          level: 'warning' as const,
        }));
        e.emu.addCheckRun(e.repo, c, name, 'completed', 'failure', undefined, undefined, [...warnings, ...last]);
      };
      // The last row of the 40th request still counts.
      add('lint', 25, [failure('a')]);
      add('unit', 15, [failure('b')]);
      expect((await e.forge.failureAnnotations(e.repo, c)).map((a) => a.message)).toEqual(['a', 'b']);
      expect(e.emu.calls.filter(isAnnotations)).toHaveLength(40);
      // One more failed check: not read, so not a short list that looks whole.
      add('e2e', 1, [failure('c')]);
      expect(await codeOf(e.forge.failureAnnotations(e.repo, c))).toBe('unavailable');
      expect(e.emu.calls.filter(isAnnotations)).toHaveLength(80);
    });

    it('throws when one check cannot be read, never a part of the failures', async () => {
      const e = await setup();
      const { c } = await openPr(e);
      e.emu.addCheckRun(e.repo, c, 'unit', 'completed', 'failure', undefined, undefined, [failure('a')]);
      const id = e.emu.addCheckRun(e.repo, c, 'e2e', 'completed', 'failure', undefined, undefined, [failure('b')]);
      e.emu.fail({ method: 'GET', path: new RegExp(`/check-runs/${id}/annotations$`), status: 502 });
      expect(await codeOf(e.forge.failureAnnotations(e.repo, c))).toBe('unavailable');
      expect(await e.forge.failureAnnotations(e.repo, c)).toHaveLength(2);
    });

    it('an App without "checks: read" is refused, which throws too', async () => {
      const e = await setup();
      const { c } = await openPr(e);
      e.emu.addCheckRun(e.repo, c, 'unit', 'completed', 'failure', undefined, undefined, [failure('a')]);
      const { checks: _none, ...held } = (await e.forge.installation(e.repo)).permissions;
      e.emu.setPermissions(e.repo, held);
      const fresh = new GitHubForge({
        appId: e.emu.appId,
        privateKey: e.emu.privateKey,
        mirrorRoot: e.mirrorRoot,
        gitBaseUrl: e.emu.gitUrl,
        retries: 0,
        throttle: false,
      });
      expect(await codeOf(fresh.failureAnnotations(e.repo, c))).toBe('unavailable');
      expect(e.emu.permissionRefusals).toContain('GET annotations checks');
    });
  });

  it('item 3b: a merge made by hand carries its commit too; an open pull request none', async () => {
    const e = await setup();
    const { c, n } = await openPr(e);
    expect(await e.forge.getPR(e.repo, n)).not.toHaveProperty('mergeSha');
    e.emu.addReview(e.repo, n, { authorId: OWNER.id, state: 'APPROVED', commitSha: c, body: '' });
    const res = await fetch(`https://api.github.com/repos/owner/app/pulls/${n}/merge`, {
      method: 'PUT',
      headers: { authorization: `token ${OWNER_TOKEN}` },
      body: JSON.stringify({ sha: c, merge_method: 'squash' }),
    });
    expect(res.status).toBe(200);
    const pr = await e.forge.getPR(e.repo, n);
    expect(pr).toMatchObject({ state: 'merged', mergeSha: (await e.forge.defaultBranch(e.repo)).sha });
  });

  it('reviews: dismissed keeps its own state, drafts are dropped', async () => {
    const e = await setup();
    const { c, n } = await openPr(e);
    e.emu.addReview(e.repo, n, { authorId: OWNER.id, state: 'DISMISSED', commitSha: c, body: '' });
    e.emu.addReview(e.repo, n, { authorId: OWNER.id, state: 'PENDING', commitSha: c, body: 'draft' });
    e.emu.addReview(e.repo, n, { authorId: OWNER.id, state: 'APPROVED', commitSha: c, body: 'ok' });
    const rows = await e.forge.reviews(e.repo, n);
    expect(rows.map((r) => r.state)).toEqual(['dismissed', 'approved']);
    expect(rows[1]).toMatchObject({ authorId: OWNER.id, commitSha: c, body: 'ok' });
  });

  it('GitHub refuses the merge without the code owner on the head; the adapter reports not-mergeable', async () => {
    const e = await setup();
    const { gitDir, c, branch, n } = await openPr(e);
    expect(await codeOf(e.forge.merge(e.repo, n, c, 'ASF-9: t'))).toBe('not-mergeable');
    e.emu.addUser('ghu_someoneElse000001', { login: 'someone', id: 2002 });
    e.emu.addReview(e.repo, n, { authorId: 2002, state: 'APPROVED', commitSha: c, body: '' });
    expect(await codeOf(e.forge.merge(e.repo, n, c, 'ASF-9: t'))).toBe('not-mergeable');
    e.emu.addReview(e.repo, n, { authorId: OWNER.id, state: 'APPROVED', commitSha: c, body: '' });
    const c2 = await commitFiles(gitDir, { parent: c, files: { 'c.txt': 'c\n' }, message: 'fix' });
    await e.forge.push(e.repo, gitDir, c2, branch, c);
    // The owner's approval is on the old head.
    expect(await codeOf(e.forge.merge(e.repo, n, c2, 'ASF-9: t'))).toBe('not-mergeable');
    e.emu.addReview(e.repo, n, { authorId: OWNER.id, state: 'APPROVED', commitSha: c2, body: '' });
    const { sha } = await e.forge.merge(e.repo, n, c2, 'ASF-9: t');
    expect((await e.forge.defaultBranch(e.repo)).sha).toBe(sha);
    const pr = await e.forge.getPR(e.repo, n);
    expect(pr).toMatchObject({ state: 'merged', headSha: c2, baseSha: e.initial });
  });

  it('merge sends the squash title, and the squash body only when one is given (a take-back line lands)', async () => {
    const e = await setup();
    const sha = (n: number) => n.toString(16).padStart(40, '0');
    const body = `This reverts commit ${sha(7)}.\n\nRefs: ASF-9\nRun: r1\n`;
    const a = await openPr(e, { 'm1.txt': '1\n' });
    e.emu.addReview(e.repo, a.n, { authorId: OWNER.id, state: 'APPROVED', commitSha: a.c, body: '' });
    const merged = await e.forge.merge(e.repo, a.n, a.c, 'ASF-9: undo (ASF-9)', body);
    expect(e.emu.mergeBodies.at(-1)).toEqual({
      sha: a.c,
      merge_method: 'squash',
      commit_title: 'ASF-9: undo (ASF-9)',
      commit_message: body,
    });
    const gitDir = e.emu.originDir(e.repo);
    const message = (await git(['show', '-s', '--format=%B', merged.sha], { gitDir })).stdout;
    expect(message).toContain(`ASF-9: undo (ASF-9)\n\nThis reverts commit ${sha(7)}.`);

    // No body given: none sent, so GitHub writes the repo's default body, as before.
    const b = await openPr(e, { 'm2.txt': '2\n' });
    e.emu.addReview(e.repo, b.n, { authorId: OWNER.id, state: 'APPROVED', commitSha: b.c, body: '' });
    await e.forge.merge(e.repo, b.n, b.c, 'ASF-10: t');
    expect(e.emu.mergeBodies.at(-1)).toEqual({ sha: b.c, merge_method: 'squash', commit_title: 'ASF-10: t' });
  });

  it('v0.5: a required check not green on the head blocks the merge even with the approval (not-mergeable)', async () => {
    const e = await setup({ rulesets: withRequiredChecks(loadShippedRulesets(), ['code-health']) });
    const { c, n } = await openPr(e);
    e.emu.addReview(e.repo, n, { authorId: OWNER.id, state: 'APPROVED', commitSha: c, body: '' });
    // Missing, then red, then still running: each refused by GitHub.
    expect(await codeOf(e.forge.merge(e.repo, n, c, 'ASF-9: t'))).toBe('not-mergeable');
    e.emu.addCheckRun(e.repo, c, 'code-health', 'completed', 'failure');
    expect(await codeOf(e.forge.merge(e.repo, n, c, 'ASF-9: t'))).toBe('not-mergeable');
    e.emu.addCheckRun(e.repo, c, 'code-health', 'in_progress', null);
    expect(await codeOf(e.forge.merge(e.repo, n, c, 'ASF-9: t'))).toBe('not-mergeable');
    expect(await e.forge.getPR(e.repo, n)).toMatchObject({ state: 'open' });
    e.emu.addCheckRun(e.repo, c, 'code-health', 'completed', 'success');
    const { sha } = await e.forge.merge(e.repo, n, c, 'ASF-9: t');
    expect((await e.forge.defaultBranch(e.repo)).sha).toBe(sha);
  });

  it('v0.5: a green required check does not stand in for the owner approval', async () => {
    const e = await setup({ rulesets: withRequiredChecks(loadShippedRulesets(), ['code-health']) });
    const { c, n } = await openPr(e);
    e.emu.addStatus(e.repo, c, 'code-health', 'success');
    expect(await codeOf(e.forge.merge(e.repo, n, c, 'ASF-9: t'))).toBe('not-mergeable');
    e.emu.addReview(e.repo, n, { authorId: OWNER.id, state: 'APPROVED', commitSha: c, body: '' });
    await expect(e.forge.merge(e.repo, n, c, 'ASF-9: t')).resolves.toMatchObject({ sha: expect.any(String) });
  });

  /** Ruleset 1 with its pull-request rule's review parameters replaced. */
  const withReviewParams = (params: Record<string, unknown>) =>
    loadShippedRulesets().map((r) =>
      r.id === 1
        ? {
            ...r,
            rules: r.rules.map((x) =>
              x.type === 'pull_request' ? { ...x, parameters: { ...x.parameters, ...params } } : x,
            ),
          }
        : r,
    );

  it('issue #35: a count of 0 with the last-push approval still wants one approval (read and merge agree)', async () => {
    const e = await setup({
      rulesets: withReviewParams({
        required_approving_review_count: 0,
        require_code_owner_review: false,
        require_last_push_approval: true,
      }),
    });
    await expect(e.forge.branchRules(e.repo, 'main')).resolves.toMatchObject({ approvals: 1, codeOwnerReview: false });
    const { c, n } = await openPr(e);
    // No approval: GitHub refuses, as the read said it would.
    expect(await codeOf(e.forge.merge(e.repo, n, c, 'ASF-9: t'))).toBe('not-mergeable');
    // An approval on the head from someone other than the last pusher (the App): merged.
    e.emu.addUser('ghu_someoneElse000001', { login: 'someone', id: 2002 });
    e.emu.addReview(e.repo, n, { authorId: 2002, state: 'APPROVED', commitSha: c, body: '' });
    await expect(e.forge.merge(e.repo, n, c, 'ASF-9: t')).resolves.toMatchObject({ sha: expect.any(String) });
  });

  it('issue #35: a count of 0 without the last-push approval merges with no review', async () => {
    const e = await setup({
      rulesets: withReviewParams({
        required_approving_review_count: 0,
        require_code_owner_review: false,
        require_last_push_approval: false,
      }),
    });
    await expect(e.forge.branchRules(e.repo, 'main')).resolves.toMatchObject({ approvals: 0 });
    const { c, n } = await openPr(e);
    await expect(e.forge.merge(e.repo, n, c, 'ASF-9: t')).resolves.toMatchObject({ sha: expect.any(String) });
  });

  it('a head that moves between the check and the merge is head-mismatch (GitHub 409)', async () => {
    const e = await setup();
    const { c, n } = await openPr(e);
    e.emu.fail({ method: 'PUT', path: /\/merge$/, status: 409, body: { message: 'Head branch was modified.' } });
    expect(await codeOf(e.forge.merge(e.repo, n, c, 't'))).toBe('head-mismatch');
  });

  it('listOpenPRs pages through every open pull request', async () => {
    const e = await setup();
    const a = await openPr(e, { 'a1.txt': '1\n' });
    const b = await openPr(e, { 'a2.txt': '2\n' });
    const c = await openPr(e, { 'a3.txt': '3\n' });
    const prs = await e.forge.listOpenPRs(e.repo);
    expect(prs.map((p) => p.number).sort()).toEqual([a.n, b.n, c.n].sort());
    expect(prs.every((p) => p.authorId === e.emu.botId && p.baseSha === e.initial)).toBe(true);
  });

  it('installation reports what the App holds, including permissions the check must refuse', async () => {
    const e = await setup();
    e.emu.setPermissions(e.repo, { contents: 'write', administration: 'write', workflows: 'write', metadata: 'read' });
    await expect(e.forge.installation(e.repo)).resolves.toEqual({
      permissions: { contents: 'write', administration: 'write', workflows: 'write', metadata: 'read' },
      ownerId: OWNER.id,
      private: true,
    });
  });
});

describe('options', () => {
  const base = { appId: 1, privateKey: ['-----BEGIN', 'RSA PRIVATE KEY-----'].join(' '), mirrorRoot: '/tmp/m' };
  it('refuses plain http off loopback, credentials in URLs and config-changing git variables', () => {
    expect(() => resolveOptions({ ...base, apiBaseUrl: 'http://example.com' })).toThrow(TypeError);
    expect(() => resolveOptions({ ...base, gitBaseUrl: 'https://u:p@github.com' })).toThrow(TypeError);
    expect(() => resolveOptions({ ...base, gitBaseUrl: 'file:///tmp/x' })).toThrow(TypeError);
    expect(() => resolveOptions({ ...base, gitEnv: { GIT_CONFIG_GLOBAL: '/tmp/evil' } })).toThrow(TypeError);
    expect(() => resolveOptions({ ...base, gitEnv: { GIT_SSH_COMMAND: 'x' } })).toThrow(TypeError);
    expect(() => resolveOptions({ ...base, userTokenPrefixes: [''] })).toThrow(TypeError);
    expect(() => resolveOptions({ ...base, appId: 0 })).toThrow(TypeError);
    expect(() => resolveOptions({ ...base, privateKey: 'nope' })).toThrow(TypeError);
    expect(() =>
      resolveOptions({ ...base, clientId: 'Iv1.same', identityClient: { clientId: 'Iv1.same', kind: 'github-app' } }),
    ).toThrow(TypeError);
    expect(() => resolveOptions({ ...base, identityClient: { clientId: 'bad id', kind: 'github-app' } })).toThrow(
      TypeError,
    );
    // Remote MCP door: a client ID of its own, never the factory App's or the identity client's.
    expect(() => resolveOptions({ ...base, remoteDoorClientId: 'bad id' })).toThrow(TypeError);
    expect(() => resolveOptions({ ...base, clientId: 'Iv1.same', remoteDoorClientId: 'Iv1.same' })).toThrow(TypeError);
    expect(() =>
      resolveOptions({
        ...base,
        identityClient: { clientId: 'Iv1.same', kind: 'github-app' },
        remoteDoorClientId: 'Iv1.same',
      }),
    ).toThrow(TypeError);
    expect(resolveOptions({ ...base }).remoteDoorClientId).toBeNull();
    expect(
      resolveOptions({
        ...base,
        clientId: 'Iv1.app',
        identityClient: { clientId: 'Iv1.id', kind: 'github-app' },
        remoteDoorClientId: 'Iv1.rd',
      }),
    ).toMatchObject({ remoteDoorClientId: 'Iv1.rd', userTokenPrefixes: ['ghu_'] });
    expect(
      resolveOptions({ ...base, gitBaseUrl: 'http://127.0.0.1:9/', gitEnv: { HTTPS_PROXY: 'http://p' } }),
    ).toMatchObject({
      gitBaseUrl: 'http://127.0.0.1:9',
      apiBaseUrl: 'https://api.github.com',
      gitEnv: { HTTPS_PROXY: 'http://p' },
    });
  });

  it('constructs without touching the network', () => {
    expect(new GitHubForge({ ...base })).toBeInstanceOf(GitHubForge);
  });
});

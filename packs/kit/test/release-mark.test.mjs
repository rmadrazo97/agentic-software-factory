// release-mark.mjs (plan-v0.8 3.3, V8-12 acceptance) on the fake GitHub server: the real entry
// point, a real git history, an App JWT checked for real. Then parity with @asf/release.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { join } from 'node:path';
import { after, afterEach, before, describe, it } from 'node:test';
import { isRevertCommit, planReleaseMark, refsKeys } from '../ci/release-mark.mjs';
import { FakeGitHub } from './fake-github.mjs';
import { commit, git, importRelease, initRepo, KIT_ROOT, tempDir } from './helpers.mjs';

const SCRIPT = join(KIT_ROOT, 'ci', 'release-mark.mjs');
const APP_ID = 424242;
const REPO_TOKEN = 'ghs_repo_job_token';
const CANARY = 'CANARY-7f3e-release-mark';
const { privateKey, publicKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' },
});

const msg = (subject, ...trailers) => `${subject}\n\nBody text.\n\n${trailers.join('\n')}\n`;

const cleanups = [];
afterEach(() => {
  for (const c of cleanups.splice(0)) c();
});

let fake;
before(async () => {
  fake = await new FakeGitHub({ appId: APP_ID, publicKey, repoToken: REPO_TOKEN }).start();
});
after(() => fake.stop());

function reset() {
  fake.deployments.clear();
  fake.issues.clear();
  fake.installations.clear();
  fake.tokens.clear();
  fake.requests.length = 0;
  fake.fail.clear();
  fake.installations.set('acme/tracker', 77);
}

/** v1.3.0 then v1.4.0 of `apps/shop`, with GH-12 (in the root), GH-13 (outside) and GH-14. */
function history() {
  const dir = initRepo(tempDir(cleanups));
  const v13 = commit(dir, { 'apps/shop/a.ts': 'a\n' }, msg('Shop 1.3', 'Refs: GH-11'));
  git(dir, ['tag', 'v1.3.0', v13]);
  commit(dir, { 'apps/shop/cart.ts': 'cart\n' }, msg('Add cart', 'Refs: GH-12'));
  commit(dir, { 'apps/shopping/x.ts': 'x\n' }, msg('Other app', 'Refs: GH-13'));
  commit(dir, { 'apps/shop/b.ts': 'b\n' }, msg('Still open', 'Refs: GH-14', 'Refs: ASF-3', 'Refs: OTHER-5'));
  const v14 = commit(dir, { 'apps/shop/c.ts': 'c\n' }, msg(`Hostile ${CANARY}`, 'Refs: GH-15'));
  git(dir, ['tag', 'v1.4.0', v14]);
  return { dir, v13, v14 };
}

function env(over = {}) {
  return {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    APP: 'shop',
    APP_ROOT: 'apps/shop',
    TAG_PREFIX: 'v',
    ENVIRONMENT: 'production',
    KEY_PREFIX: 'GH',
    TRACKER_REPO: 'acme/tracker',
    GITHUB_REPOSITORY: 'acme/shop',
    GITHUB_API_URL: fake.url,
    GITHUB_TOKEN: REPO_TOKEN,
    RELEASE_MARK_APP_ID: String(APP_ID),
    RELEASE_MARK_APP_KEY: privateKey,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: '/dev/null',
    ...over,
  };
}

function runMark(cwd, e) {
  return new Promise((resolve) => {
    execFile(process.execPath, [SCRIPT], { cwd, env: e }, (err, stdout, stderr) =>
      resolve({ code: err ? err.code : 0, stdout, stderr }),
    );
  });
}

const deploy = (id, sha, ...statuses) => ({ id, sha, environment: 'production', statuses });

function issues() {
  fake.addIssue('acme/tracker', 12, { labels: [{ name: 'factory' }, { name: 'factory:merged' }] });
  fake.addIssue('acme/tracker', 13, { labels: [{ name: 'factory:merged' }] });
  fake.addIssue('acme/tracker', 14, { labels: [{ name: 'factory' }] });
  fake.addIssue('acme/tracker', 15, { labels: [{ name: 'factory:merged' }] });
}

describe('release-mark.mjs on the fake issues server', () => {
  it('a forward deploy completes each "Merged" item under the app root, with the fixed comment only', async () => {
    reset();
    const { dir, v13, v14 } = history();
    fake.deployments.set('acme/shop', [
      deploy(1, v13, 'success', 'inactive'),
      deploy(2, v14, 'in_progress', 'success'),
    ]);
    issues();
    const r = await runMark(dir, env({ DEPLOY_SHA: v14 }));
    assert.equal(r.code, 0, r.stderr);
    for (const n of [12, 15]) {
      assert.equal(fake.issue('acme/tracker', n).state, 'closed');
      assert.equal(fake.issue('acme/tracker', n).state_reason, 'completed');
      assert.deepEqual(fake.issue('acme/tracker', n).comments, ['released in `shop@1.4.0`']);
    }
    assert.equal(fake.issue('acme/tracker', 13).state, 'open', 'outside the app root');
    assert.equal(fake.issue('acme/tracker', 13).comments, undefined);
    assert.equal(fake.issue('acme/tracker', 14).state, 'open', 'reads open, not Merged');
    assert.equal(fake.issue('acme/tracker', 14).comments, undefined);
    // GH-11 shipped in 1.3.0; ASF-3 and OTHER-5 are not this tracker's keys: never read.
    const reads = fake.requests.filter((q) => q.method === 'GET' && q.path.includes('/issues/')).map((q) => q.path);
    assert.deepEqual(reads.sort(), [
      '/repos/acme/tracker/issues/12',
      '/repos/acme/tracker/issues/14',
      '/repos/acme/tracker/issues/15',
    ]);
    assert.match(r.stdout, /complete GH-12/);
    assert.match(r.stdout, /skip GH-14 not-merged/);
  });

  it('no commit text reaches the tracker or the log', async () => {
    reset();
    const { dir, v13, v14 } = history();
    fake.deployments.set('acme/shop', [deploy(1, v13, 'success'), deploy(2, v14, 'success')]);
    issues();
    const r = await runMark(dir, env({ DEPLOY_SHA: v14 }));
    assert.equal(r.code, 0, r.stderr);
    assert.ok(!JSON.stringify(fake.requests.map((q) => q.body)).includes(CANARY));
    assert.ok(!r.stdout.includes(CANARY) && !r.stderr.includes(CANARY));
  });

  it('mints the job its own token: App JWT, the tracker repo only, Issues write only, revoked at the end', async () => {
    reset();
    const { dir, v13, v14 } = history();
    fake.deployments.set('acme/shop', [deploy(1, v13, 'success'), deploy(2, v14, 'success')]);
    issues();
    const r = await runMark(dir, env({ DEPLOY_SHA: v14 }));
    assert.equal(r.code, 0, r.stderr);
    const mint = fake.requests.find((q) => q.path === '/app/installations/77/access_tokens');
    assert.deepEqual(mint.body, { repositories: ['tracker'], permissions: { issues: 'write' } });
    assert.equal(fake.tokens.size, 1);
    assert.equal([...fake.tokens.values()][0].revoked, true);
    // The job's GITHUB_TOKEN never reaches the tracker; the minted token never reads deployments.
    for (const q of fake.requests) {
      if (q.path.startsWith('/repos/acme/tracker/issues')) assert.notEqual(q.auth, `Bearer ${REPO_TOKEN}`);
      if (q.path.includes('/deployments')) assert.equal(q.auth, `Bearer ${REPO_TOKEN}`);
    }
  });

  it('a wrong App key mints nothing and writes nothing', async () => {
    reset();
    const { dir, v13, v14 } = history();
    fake.deployments.set('acme/shop', [deploy(1, v13, 'success'), deploy(2, v14, 'success')]);
    issues();
    const other = generateKeyPairSync('rsa', {
      modulusLength: 2048,
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });
    const r = await runMark(dir, env({ DEPLOY_SHA: v14, RELEASE_MARK_APP_KEY: other.privateKey }));
    assert.equal(r.code, 1);
    assert.match(r.stderr, /refused: app-not-installed-on-tracker/);
    assert.deepEqual(fake.writes(), []);
  });

  it('a deployed revert comments "rolled back" and reopens a completed item', async () => {
    reset();
    const dir = initRepo(tempDir(cleanups));
    const add = commit(dir, { 'apps/shop/cart.ts': 'cart\n' }, msg('Add cart', 'Refs: GH-12'));
    git(dir, ['tag', 'v1.4.0', add]);
    git(dir, ['revert', '--no-edit', add]);
    // git revert keeps no trailer of its own: the factory's revert carries the key.
    git(
      dir,
      ['commit', '-q', '--amend', '-F', '-'],
      `Revert "Add cart"\n\nThis reverts commit ${add}.\n\nRefs: GH-12\n`,
    );
    const rev = git(dir, ['rev-parse', 'HEAD']);
    git(dir, ['tag', 'v1.4.1', rev]);
    fake.deployments.set('acme/shop', [deploy(1, add, 'success'), deploy(2, rev, 'success')]);
    fake.addIssue('acme/tracker', 12, {
      state: 'closed',
      state_reason: 'completed',
      labels: [{ name: 'factory:merged' }],
    });
    const r = await runMark(dir, env({ DEPLOY_SHA: rev }));
    assert.equal(r.code, 0, r.stderr);
    assert.equal(fake.issue('acme/tracker', 12).state, 'open');
    assert.deepEqual(fake.issue('acme/tracker', 12).comments, ['rolled back in `shop@1.4.1`']);
  });

  it('deploying an older version reopens the completed items taken out, and only those', async () => {
    reset();
    const { dir, v13, v14 } = history();
    fake.deployments.set('acme/shop', [
      deploy(1, v13, 'success'),
      deploy(2, v14, 'success'),
      deploy(3, v13, 'success'),
    ]);
    fake.addIssue('acme/tracker', 12, { state: 'closed', state_reason: 'completed' });
    fake.addIssue('acme/tracker', 14, { labels: [{ name: 'factory:merged' }] });
    fake.addIssue('acme/tracker', 15, { state: 'closed', state_reason: 'not_planned' });
    const r = await runMark(dir, env({ DEPLOY_SHA: v13 }));
    assert.equal(r.code, 0, r.stderr);
    assert.equal(fake.issue('acme/tracker', 12).state, 'open');
    assert.deepEqual(fake.issue('acme/tracker', 12).comments, ['rolled back in `shop@1.3.0`']);
    assert.equal(fake.issue('acme/tracker', 14).comments, undefined, 'reads Merged, not completed');
    assert.equal(fake.issue('acme/tracker', 15).state, 'closed', 'cancelled stays cancelled');
  });

  it('a redeploy of the same version reads no item and writes nothing', async () => {
    reset();
    const { dir, v14 } = history();
    fake.deployments.set('acme/shop', [deploy(1, v14, 'success'), deploy(2, v14, 'success')]);
    issues();
    const r = await runMark(dir, env({ DEPLOY_SHA: v14 }));
    assert.equal(r.code, 0, r.stderr);
    assert.deepEqual(fake.writes(), []);
    assert.equal(fake.requests.filter((q) => q.path.includes('/issues/')).length, 0);
  });

  it('one unreadable item writes nothing at all (every read before the first write)', async () => {
    reset();
    const { dir, v13, v14 } = history();
    fake.deployments.set('acme/shop', [deploy(1, v13, 'success'), deploy(2, v14, 'success')]);
    issues();
    fake.fail.set('GET /repos/acme/tracker/issues/15', 502);
    const r = await runMark(dir, env({ DEPLOY_SHA: v14 }));
    assert.equal(r.code, 1);
    assert.match(r.stderr, /refused: tracker-unreadable/);
    assert.deepEqual(fake.writes(), []);
    assert.equal([...fake.tokens.values()][0].revoked, true, 'the token is revoked on failure too');
  });

  it('a pull request, a transferred issue or a missing issue is not the item: no write', async () => {
    reset();
    const { dir, v13, v14 } = history();
    fake.deployments.set('acme/shop', [deploy(1, v13, 'success'), deploy(2, v14, 'success')]);
    fake.addIssue('acme/tracker', 12, { labels: [{ name: 'factory:merged' }], pull_request: { url: 'x' } });
    fake.addIssue('acme/tracker', 15, {
      labels: [{ name: 'factory:merged' }],
      repository_url: `${fake.url}/repos/acme/elsewhere`,
    });
    const r = await runMark(dir, env({ DEPLOY_SHA: v14 }));
    assert.equal(r.code, 0, r.stderr);
    assert.deepEqual(fake.writes(), []);
    assert.match(r.stdout, /skip GH-14 unknown-key/);
  });

  it('refuses, with no write, a commit that is not a successful deployment of the environment', async () => {
    reset();
    const { dir, v13, v14 } = history();
    fake.deployments.set('acme/shop', [deploy(1, v13, 'success'), deploy(2, v14, 'failure')]);
    issues();
    const r = await runMark(dir, env({ DEPLOY_SHA: v14 }));
    assert.equal(r.code, 1);
    assert.match(r.stderr, /refused: no-successful-deployment/);
    fake.deployments.set('acme/shop', [
      deploy(1, v13, 'success'),
      { ...deploy(2, v14, 'success'), environment: 'staging' },
    ]);
    const s = await runMark(dir, env({ DEPLOY_SHA: v14 }));
    assert.match(s.stderr, /refused: no-successful-deployment/);
    assert.deepEqual(fake.writes(), []);
  });

  it('refuses a deployed commit with no version tag, or with two', async () => {
    reset();
    const { dir, v13, v14 } = history();
    fake.deployments.set('acme/shop', [deploy(1, v13, 'success'), deploy(2, v14, 'success')]);
    issues();
    git(dir, ['tag', 'v1.4.1', v14]);
    const two = await runMark(dir, env({ DEPLOY_SHA: v14 }));
    assert.match(two.stderr, /refused: ambiguous-version-tag/);
    git(dir, ['tag', '-d', 'v1.4.0', 'v1.4.1']);
    git(dir, ['tag', 'v1.4.0-rc.1', v14]);
    const none = await runMark(dir, env({ DEPLOY_SHA: v14 }));
    assert.match(none.stderr, /refused: no-version-tag/);
    assert.deepEqual(fake.writes(), []);
  });

  it('refuses a bad or missing setting before any request', async () => {
    for (const [over, code] of [
      [{ APP: 'shop`; rm' }, 'bad-app'],
      [{ APP_ROOT: '' }, 'missing-app-root'],
      [{ APP_ROOT: '../x' }, 'bad-app-root'],
      [{ KEY_PREFIX: '#' }, 'bad-key-prefix'],
      [{ TRACKER_REPO: 'acme/../x' }, 'bad-tracker-repo'],
      [{ DEPLOY_SHA: 'HEAD' }, 'bad-deploy-sha'],
      [{ RELEASE_MARK_APP_KEY: '' }, 'missing-release-mark-app-key'],
    ]) {
      reset();
      const r = await runMark(KIT_ROOT, env({ DEPLOY_SHA: 'a'.repeat(40), ...over }));
      assert.equal(r.code, 1);
      assert.match(r.stderr, new RegExp(`refused: ${code}\\b`));
      assert.equal(fake.requests.length, 0);
    }
  });

  it('APP_ROOT "." is the whole repo', async () => {
    reset();
    const { dir, v13, v14 } = history();
    fake.deployments.set('acme/shop', [deploy(1, v13, 'success'), deploy(2, v14, 'success')]);
    issues();
    const r = await runMark(dir, env({ DEPLOY_SHA: v14, APP_ROOT: '.' }));
    assert.equal(r.code, 0, r.stderr);
    assert.equal(fake.issue('acme/tracker', 13).state, 'closed');
  });
});

// ---- parity with @asf/release (the source of the rules) ----

const release = await importRelease();
const sha = (n) => n.toString(16).padStart(40, '0');

function randomInput(rnd) {
  const pick = (xs) => xs[Math.floor(rnd() * xs.length)];
  const keys = ['GH-1', 'GH-2', 'GH-30', 'ASF-4', 'gh-5', 'GH-012', 'X-1'];
  const lines = () =>
    Array.from({ length: 1 + Math.floor(rnd() * 3) }, () =>
      pick([`Refs: ${pick(keys)}`, `Closes ${pick(keys)}`, '#12', `Refs: ${pick(keys)} x`, 'Signed-off-by: a']),
    );
  const commits = Array.from({ length: Math.floor(rnd() * 5) }, (_, i) => {
    const revert = rnd() < 0.3;
    const subject = revert ? 'Revert "x"' : pick(['Add', 'Fix', `Refs: ${pick(keys)}`]);
    const body = revert ? `This reverts commit ${sha(i + 99)}.` : pick(['Body.', '', 'Refs: GH-1']);
    const message = [subject, body, lines().join('\n')].filter((p) => p !== '').join(pick(['\n\n', '\r\n\r\n', '\n']));
    return {
      sha: rnd() < 0.05 ? 'HEAD' : sha(i + 1),
      message,
      paths: [pick(['apps/shop/a.ts', 'apps/shopping/b', 'apps/shop', '/abs', 'apps/../x', 'README.md'])],
    };
  });
  const statuses = {};
  for (const k of keys) if (rnd() < 0.7) statuses[k] = pick(['open', 'merged', 'completed', 'cancelled']);
  return {
    app: pick(['shop', 'shop`x', 'a.b-c']),
    version: pick(['1.4.0', '1.3.0', '2.0.0', '1.4.0-rc.1']),
    previousVersion: pick(['1.3.0', '1.4.0', null, 'latest']),
    appRoot: pick(['apps/shop', 'apps/shop/', '', '../x', '/etc']),
    commits,
    statuses,
  };
}

describe('parity with @asf/release planReleaseMark', {
  skip: release === null && '@asf/release is not built here',
}, () => {
  it('agrees on the package fixtures and on 3000 random deployments', () => {
    // mulberry32: deterministic, so a failure is reproducible.
    let seed = 12345;
    const rnd = () => {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    for (let i = 0; i < 3000; i++) {
      const input = randomInput(rnd);
      assert.deepEqual(planReleaseMark(input), release.planReleaseMark(input), JSON.stringify(input));
      for (const c of input.commits) {
        assert.deepEqual(refsKeys(c.message), release.refsKeys(c.message));
        assert.equal(isRevertCommit(c.message), release.isRevertCommit(c.message));
      }
    }
  });

  it('agrees on the inherited-property and zero-width cases', () => {
    const statuses = Object.create({ 'GH-12': 'merged' });
    const input = {
      app: 'shop',
      version: '1.4.0',
      previousVersion: '1.3.0',
      appRoot: 'apps/shop',
      commits: [
        { sha: sha(1), message: 'x\n\nRefs: GH-12', paths: ['apps/shop/a'] },
        { sha: sha(2), message: 'x\n\nRefs: GH-1​2', paths: ['apps/shop/a'] },
      ],
      statuses,
    };
    assert.deepEqual(planReleaseMark(input), release.planReleaseMark(input));
  });
});

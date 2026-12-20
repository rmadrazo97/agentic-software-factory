// The deploy templates (ship v1, F1): one workflow per host, the same shape in both. The shape is
// the contract: the factory reads the check named `deploy` on the merge commit, and the secret
// lives in the app repo's environment `production`, which only the default branch reaches.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { actionlint, KIT_ROOT, PINNED, steps } from './helpers.mjs';

const read = (rel) => readFileSync(join(KIT_ROOT, rel), 'utf8');

/** Each template and the one secret it reads. */
const TEMPLATES = {
  'ci/deploy/cloudflare-workers.yml': 'CLOUDFLARE_API_TOKEN',
  'ci/deploy/deploy-hook.yml': 'DEPLOY_HOOK_URL',
};

/** The deploy step's script, run by bash with `env` only (no secret unless given). */
function runDeploy(text, env) {
  const script = steps(text).find((s) => s.name === 'Deploy').run;
  // PATH holds no tool: a call that gets past the guard fails with "command not found".
  return spawnSync('/bin/bash', ['--noprofile', '--norc', '-c', script], {
    encoding: 'utf8',
    env: { PATH: '/nonexistent', HOME: '/nonexistent', ...env },
  });
}

for (const [file, secret] of Object.entries(TEMPLATES)) {
  const text = read(file);
  describe(file, () => {
    it('is small enough to travel in a GitHub editor link', () => {
      assert.ok(Buffer.byteLength(text) < 4096, `${file} is ${Buffer.byteLength(text)} bytes`);
      assert.ok(encodeURIComponent(text).length < 8192, `${file} is too long once URL-encoded`);
    });

    it('is the workflow `deploy` with one job `deploy`, the check name the factory reads', () => {
      assert.match(text, /^name: deploy$/m);
      assert.match(text, /^jobs:\n {2}deploy:\n {4}name: deploy\n {4}runs-on: ubuntu-24\.04\n/m);
      assert.equal(text.slice(text.indexOf('\njobs:\n')).match(/^ {2}\S/gm).length, 1, 'one job only');
      assert.doesNotMatch(text, /matrix|continue-on-error|if:/, 'no matrix, no skip, no soft failure');
    });

    it('runs on a push to the literal default branch and by hand only, never for a pull request', () => {
      assert.match(text, /^on:\n {2}push:\n {4}branches: \[main\]\n {2}workflow_dispatch:\n\n/m);
      assert.doesNotMatch(text, /pull_request|workflow_run|issue_comment|schedule|factory\//);
    });

    it('reads the secret from the environment production, one deploy at a time, a running one never cancelled', () => {
      assert.match(text, /^ {4}environment: production$/m);
      assert.match(text, /^concurrency:\n {2}group: deploy\n {2}cancel-in-progress: false$/m);
    });

    it('has read-only top-level permissions and none of its own on the job', () => {
      assert.match(text, /^permissions:\n {2}contents: read\n\n/m);
      assert.equal(text.split('permissions:').length - 1, 1);
      assert.doesNotMatch(text, /: write\b|write-all|read-all/);
    });

    it('pins every action by full commit SHA, at the commits core pins, and keeps no credentials', () => {
      const uses = [...text.matchAll(/^\s*(?:- )?uses: (\S+)(.*)$/gm)];
      assert.ok(uses.length > 0);
      for (const [, ref, rest] of uses) {
        const m = /^([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)@([0-9a-f]{40})$/.exec(ref);
        assert.ok(m, `${ref} is not pinned by a full commit SHA`);
        assert.ok(PINNED[m[1]], `${m[1]} is not an action the kit allows`);
        assert.equal(m[2], PINNED[m[1]][0]);
        assert.equal(rest.trim(), `# ${PINNED[m[1]][1]}`);
      }
      const checkouts = text.split('uses: actions/checkout@').length - 1;
      assert.equal(checkouts, 1);
      assert.equal(text.split('persist-credentials: false').length - 1, checkouts);
    });

    it('installs, tests, then deploys; the secret reaches the deploy step only, through env', () => {
      assert.deepEqual(
        steps(text)
          .filter((s) => s.run)
          .map((s) => s.name),
        ['Install', 'Test', 'Deploy'],
      );
      for (const s of steps(text))
        if (s.run) assert.doesNotMatch(s.run, /\$\{\{/, `${s.name} expands an expression in its script`);
      const reads = [...text.matchAll(/\b(secrets|vars)\.([A-Za-z0-9_]+)/g)].map((m) => `${m[1]}.${m[2]}`);
      assert.deepEqual(reads, [`secrets.${secret}`]);
      assert.match(text, new RegExp(`^ {10}${secret}: \\$\\{\\{ secrets\\.${secret} \\}\\}$`, 'm'));
    });

    it('fails, never skips, when the secret is missing or empty, before any tool runs', () => {
      for (const env of [{}, { [secret]: '' }]) {
        const r = runDeploy(text, env);
        assert.notEqual(r.status, 0, JSON.stringify(env));
        assert.match(r.stderr, new RegExp(`${secret} is not set in the environment production`));
        assert.doesNotMatch(r.stderr, /(npx|curl): command not found/, 'the guard runs before the tool');
      }
    });

    it('holds no secret value, account, domain or project id', () => {
      assert.doesNotMatch(text, /https?:\/\//);
      assert.doesNotMatch(text, /\b[0-9a-f]{32}\b/);
      assert.doesNotMatch(text, /account_id|CLOUDFLARE_ACCOUNT_ID|\.(com|es|io|dev|app)\b/);
    });

    it('says in its header where it is installed', () => {
      assert.match(
        text,
        new RegExp(`^#\\s+${file.slice(3).replace(/\./g, '\\.')}\\s+-> \\.github/workflows/deploy\\.yml$`, 'm'),
      );
    });
  });
}

describe('the deploy templates together', () => {
  it('differ only in the header and the deploy step', () => {
    const body = (f) => {
      const t = read(f);
      return t.slice(t.indexOf('\nname: deploy\n'), t.indexOf('      - name: Deploy\n'));
    };
    const [a, b] = Object.keys(TEMPLATES).map(body);
    assert.equal(a, b);
  });

  it('pin the deploy tool to an exact version', () => {
    assert.match(read('ci/deploy/cloudflare-workers.yml'), /npx --yes wrangler@\d+\.\d+\.\d+ deploy$/m);
  });

  it('the install checklist names the environment and each secret', () => {
    const text = read('checklist.md');
    assert.ok(text.includes('`production`'));
    for (const secret of Object.values(TEMPLATES)) assert.ok(text.includes(`\`${secret}\``), secret);
    assert.ok(text.includes('`deploy`'));
  });

  it('pass actionlint (with shellcheck when installed)', {
    skip: actionlint() === null && process.env.CI !== 'true' && 'actionlint is not installed',
  }, () => {
    const bin = actionlint();
    assert.ok(bin, 'CI runs actionlint: set ACTIONLINT');
    const shellcheck = spawnSync('shellcheck', ['--version']).status === 0;
    const files = Object.keys(TEMPLATES).map((f) => join(KIT_ROOT, f));
    const r = spawnSync(bin, [...(shellcheck ? [] : ['-shellcheck=']), ...files], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stdout + r.stderr);
  });
});

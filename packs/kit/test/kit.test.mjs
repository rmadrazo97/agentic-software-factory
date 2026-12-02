// The kit's files (plan-v0.8 3.3, 3.6, 3.7, the mirror job): actionlint, every action pinned by
// full commit SHA, the workflow rules, the mirror's pin check run for real, the update-bot regexes,
// the fleet template and the compliance templates.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { importBuilt, KIT_ROOT, listFiles, REPO_ROOT, tempDir } from './helpers.mjs';

const read = (rel) => readFileSync(join(KIT_ROOT, rel), 'utf8');
const api = await importBuilt('api', 'index.js', 'ASF_API_DIST');

/** Every file the kit ships, and where a client installs it (null: ours, not installed). */
const KIT_FILES = {
  'ci/release-mark.yml': '.github/workflows/release-mark.yml',
  'ci/release-mark.mjs': '.github/release-mark/release-mark.mjs',
  'ci/mirror.yml': '.github/workflows/factory-mirror.yml',
  'ci/licence-check.yml': '.github/workflows/licence-check.yml',
  'ci/licence-check.mjs': '.github/licence-check/licence-check.mjs',
  'ci/licence-policy.yml': '.github/licence-policy.yml',
  'update-bot/renovate.json': 'renovate.json',
  'update-bot/factory-release.example.yaml': 'factory-release.yaml',
  'fleet.example.yaml': null,
  'checklist.md': null,
  'compliance/sheet.md': '.factory/sheet.md',
  'compliance/dpa-cover-page.md': null,
  'compliance/services-cover-page.md': null,
  // v1.x SHD (wave 3): the K6 block for shadowing (written consent, purpose limit, works council);
  // read by the owner and the client, never installed in a repository.
  'compliance/shadowing.md': null,
  'log-watch/SETUP.md': null,
  'log-watch/rules.example.yaml': '.github/log-watch/rules.yaml',
  // v1.x CHT (wave 2): the team Slack app's manifests; the client's admin creates the app from one
  // in the client's own workspace (decision 71). Not installed in a repository.
  'slack/manifest.yaml': null,
  'slack/manifest-history.yaml': null,
};
const WORKFLOWS = ['ci/release-mark.yml', 'ci/mirror.yml', 'ci/licence-check.yml'];

/** The only actions the kit uses, at the commits core's own CI pins (.github/workflows/core.yml). */
const PINNED = {
  'actions/checkout': ['3d3c42e5aac5ba805825da76410c181273ba90b1', 'v7.0.1'],
  'actions/setup-node': ['949feb2413d6458794dcd2491c4babbbce0c15c1', 'v7.1.0'],
};

const cleanups = [];
afterEach(() => {
  for (const c of cleanups.splice(0)) c();
});

/** The steps of a workflow: name (or uses) and run script, from the YAML text by indentation. */
function steps(text) {
  const out = [];
  const lines = text.split('\n');
  let cur = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const step = /^(\s*)- (name|uses): (.*)$/.exec(line);
    if (step) {
      cur = { name: step[3], run: null, indent: step[1].length };
      out.push(cur);
      continue;
    }
    if (cur && /^\s*name: /.test(line) && line.search(/\S/) === cur.indent + 2) cur.name = line.trim().slice(6);
    const run = /^(\s*)run: (.*)$/.exec(line);
    if (cur && run) {
      if (run[2].trim() !== '|') {
        cur.run = run[2];
        continue;
      }
      const body = [];
      while (i + 1 < lines.length && (lines[i + 1].trim() === '' || lines[i + 1].search(/\S/) > run[1].length)) {
        body.push(lines[++i]);
      }
      const indent = Math.min(...body.filter((l) => l.trim() !== '').map((l) => l.search(/\S/)));
      cur.run = body.map((l) => l.slice(indent)).join('\n');
    }
  }
  return out;
}

describe('the kit', () => {
  it('ships exactly the listed files', () => {
    assert.deepEqual(
      listFiles(KIT_ROOT)
        .filter((f) => !f.startsWith('test/'))
        .sort(),
      Object.keys(KIT_FILES).sort(),
    );
  });

  it('says in each workflow where every file of its group is installed', () => {
    const groups = {
      'ci/release-mark.yml': ['ci/release-mark.yml', 'ci/release-mark.mjs'],
      'ci/mirror.yml': ['ci/mirror.yml'],
      'ci/licence-check.yml': ['ci/licence-check.yml', 'ci/licence-check.mjs', 'ci/licence-policy.yml'],
    };
    for (const [wf, files] of Object.entries(groups)) {
      for (const f of files) {
        const line = new RegExp(
          `^#\\s+${f.slice(3).replace(/\./g, '\\.')}\\s+-> ${KIT_FILES[f].replace(/\./g, '\\.')}$`,
          'm',
        );
        assert.match(read(wf), line, `${wf} says where ${f} goes`);
      }
    }
    assert.deepEqual(
      Object.values(groups).flat().sort(),
      Object.keys(KIT_FILES)
        .filter((f) => f.startsWith('ci/'))
        .sort(),
    );
  });
});

describe('the install checklist (request ahead-v08-kit 5)', () => {
  const text = read('checklist.md');

  it('names every repository variable and secret the workflows read', () => {
    for (const wf of WORKFLOWS) {
      for (const [, name] of read(wf).matchAll(/\b(?:vars|secrets)\.([A-Z][A-Z0-9_]*)/g)) {
        assert.ok(text.includes(`\`${name}\``), `${wf}: ${name} is on the checklist`);
      }
    }
  });

  it("lists the App's three v0.8 permissions and grants no administration or workflows", () => {
    for (const p of [
      '| Issues | Read and write, **tracker repo only**',
      '| Organisation members | Read',
      '| Dependabot alerts | Read',
    ])
      assert.ok(text.includes(p), p);
    assert.match(text, /^\s*\| Administration, Workflows, Secrets, Actions \| \*\*None\*\* \|/m);
    assert.ok(!/\| (Administration|Workflows) \| (Read|Write)/.test(text));
  });

  it('pins the image by digest, and names the release-mark App, environment and the licence status', () => {
    for (const s of [
      '`DeployConfig.image`',
      '`FACTORY_MIRROR_IMAGE`',
      '`release-mark`',
      '`RELEASE_MARK_APP_KEY`',
      '`licence-check`',
    ])
      assert.ok(text.includes(s), s);
    assert.ok(text.includes('never a tag'));
  });
});

describe('the workflows', () => {
  for (const wf of WORKFLOWS) {
    const text = read(wf);
    describe(wf, () => {
      it('pins every action by full commit SHA, at the commits core pins', () => {
        const uses = [...text.matchAll(/^\s*(?:- )?uses: (\S+)(.*)$/gm)];
        assert.ok(uses.length > 0);
        for (const [, ref, rest] of uses) {
          const m = /^([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)@([0-9a-f]{40})$/.exec(ref);
          assert.ok(m, `${ref} is not pinned by a full commit SHA`);
          assert.ok(PINNED[m[1]], `${m[1]} is not an action the kit allows`);
          assert.equal(m[2], PINNED[m[1]][0], `${m[1]} is not at the commit core pins`);
          assert.equal(rest.trim(), `# ${PINNED[m[1]][1]}`);
        }
      });

      it('has a read-only or empty top-level permissions block, and no privileged trigger', () => {
        assert.match(text, /^permissions:(?: \{\}|\n {2}contents: read\n(?! ))/m);
        assert.doesNotMatch(text, /pull_request_target|workflow_run|issue_comment|: write-all|: read-all/);
        assert.doesNotMatch(text, /^\s+(contents|actions|checks|statuses|pull-requests|id-token): write/m);
      });

      it('keeps no checkout credentials, and no expression inside a script', () => {
        const checkouts = text.split('uses: actions/checkout@').length - 1;
        assert.equal(text.split('persist-credentials: false').length - 1, checkouts);
        for (const s of steps(text))
          if (s.run) assert.doesNotMatch(s.run, /\$\{\{/, `${s.name} expands an expression in its script`);
      });

      it('downloads a tool only with its sha256 checked in the same step', () => {
        for (const s of steps(text)) {
          if (!s.run?.includes('curl')) continue;
          assert.match(s.run, /set -euo pipefail/);
          assert.match(s.run, /\n\s*echo "[0-9a-f]{64} {2}\$RUNNER_TEMP\/[a-z.]+" \| sha256sum -c -/, s.name);
        }
      });
    });
  }

  it('only release-mark reads a secret: the App key, behind its protected environment', () => {
    for (const wf of WORKFLOWS) {
      const secrets = [...read(wf).matchAll(/secrets\.([A-Z_]+)/g)].map((m) => m[1]);
      assert.deepEqual(secrets, wf === 'ci/release-mark.yml' ? ['RELEASE_MARK_APP_KEY'] : []);
    }
    const rm = read('ci/release-mark.yml');
    assert.match(rm, /^ {4}environment: release-mark$/m);
    assert.match(rm, /^ {6}contents: read\n {6}deployments: read\n {4}env:/m);
  });

  it('release-mark runs its script from the workflow commit, never the deployed one (security review 11)', () => {
    const rm = read('ci/release-mark.yml');
    assert.match(rm, /ref: \$\{\{ github\.workflow_sha \}\}\n {10}path: trusted\n/);
    const run = steps(rm).find((s) => s.name === 'Mark the deployed items');
    assert.equal(run.run.trim(), 'node ../trusted/.github/release-mark/release-mark.mjs');
    assert.match(rm, /working-directory: deployed\n/);
  });

  it("the mirror writes packages only, with the job's own token", () => {
    const m = read('ci/mirror.yml');
    assert.match(m, /^ {6}contents: read\n {6}packages: write$/m);
    assert.match(m, /TOKEN: \$\{\{ github\.token \}\}/);
  });

  it('pass actionlint (with shellcheck when installed)', {
    skip: actionlint() === null && process.env.CI !== 'true' && 'actionlint is not installed',
  }, () => {
    const bin = actionlint();
    assert.ok(bin, 'CI runs actionlint: set ACTIONLINT');
    const shellcheck = spawnSync('shellcheck', ['--version']).status === 0;
    const r = spawnSync(bin, [...(shellcheck ? [] : ['-shellcheck=']), ...WORKFLOWS.map((w) => join(KIT_ROOT, w))], {
      encoding: 'utf8',
    });
    assert.equal(r.status, 0, r.stdout + r.stderr);
  });
});

function actionlint() {
  const bin = process.env.ACTIONLINT ?? 'actionlint';
  return spawnSync(bin, ['--version'], { encoding: 'utf8' }).status === 0 ? bin : null;
}

describe("the mirror's pin check (its script, run by bash)", () => {
  const script = steps(read('ci/mirror.yml')).find((s) => s.name.startsWith('Read the pin')).run;
  const digest = `sha256:${'c'.repeat(64)}`;

  function check(pin, destination = 'ghcr.io/acme/factory') {
    const dir = tempDir(cleanups);
    writeFileSync(join(dir, 'factory-release.yaml'), pin);
    const envFile = join(dir, 'github.env');
    writeFileSync(envFile, '');
    const r = spawnSync('bash', ['-c', script], {
      cwd: dir,
      encoding: 'utf8',
      env: { PATH: process.env.PATH, GITHUB_ENV: envFile, DESTINATION: destination },
    });
    return { code: r.status, env: readFileSync(envFile, 'utf8'), err: r.stderr };
  }

  it('reads the example and a pinned line', () => {
    const ex = check(read('update-bot/factory-release.example.yaml'));
    assert.equal(ex.code, 0, ex.err);
    assert.equal(ex.env, `SOURCE=ghcr.io/our-org/factory\nDIGEST=sha256:${'0'.repeat(64)}\n`);
    const port = check(`# x\nimage: registry.example:5000/a/b/factory:stable@${digest}\n`);
    assert.equal(port.env, `SOURCE=registry.example:5000/a/b/factory\nDIGEST=${digest}\n`);
  });

  it('refuses a tag without a digest, another tag, two lines, a short digest or a bad destination', () => {
    for (const pin of [
      'image: ghcr.io/our-org/factory:stable\n',
      `image: ghcr.io/our-org/factory:latest@${digest}\n`,
      `image: ghcr.io/our-org/factory@${digest}\n`,
      `image: ghcr.io/our-org/factory:stable@${digest}\nimage: ghcr.io/x/y:stable@${digest}\n`,
      'image: ghcr.io/our-org/factory:stable@sha256:abc\n',
      `image: ghcr.io/our-org/factory:stable@${digest} # x\n`,
      `image: ghcr.io/our-org/factory:stable@${digest}; curl x\n`,
      '',
    ]) {
      const r = check(pin);
      assert.notEqual(r.code, 0, pin);
      assert.equal(r.env, '', pin);
    }
    for (const dest of ['', 'ghcr.io', 'GHCR.io/a/b', 'ghcr.io/a/b:tag', 'ghcr.io/a/b; x']) {
      assert.notEqual(check(`image: ghcr.io/our-org/factory:stable@${digest}\n`, dest).code, 0, dest);
    }
  });
});

describe("the mirror's pin agrees with DeployConfig.image (@asf/api, request ahead-v08-kit 4)", {
  skip: api === null && '@asf/api is not built here',
}, () => {
  const script = steps(read('ci/mirror.yml')).find((s) => s.name.startsWith('Read the pin')).run;
  const digest = `sha256:${'d'.repeat(64)}`;

  function check(destination) {
    const dir = tempDir(cleanups);
    writeFileSync(join(dir, 'factory-release.yaml'), `image: ghcr.io/our-org/factory:stable@${digest}\n`);
    const envFile = join(dir, 'github.env');
    writeFileSync(envFile, '');
    const r = spawnSync('bash', ['-c', script], {
      cwd: dir,
      encoding: 'utf8',
      env: { PATH: process.env.PATH, GITHUB_ENV: envFile, DESTINATION: destination },
    });
    return { code: r.status, env: readFileSync(envFile, 'utf8') };
  }

  it('a destination the mirror accepts is a repository the install config accepts, and only that', () => {
    for (const dest of [
      'ghcr.io/acme/factory',
      'registry.example:5000/a/b/factory',
      '',
      'ghcr.io',
      'GHCR.io/a/b',
      'ghcr.io/a/b:tag',
      'ghcr.io/a/b; x',
      `ghcr.io/a/b@${digest}`,
    ]) {
      const mirror = check(dest).code === 0;
      const install = api.DeployImageSchema.safeParse({ repository: dest, digest }).success;
      assert.equal(mirror, install, dest);
    }
  });

  it('what the mirror copies is what the install runs: the pin file digest', () => {
    const r = check('ghcr.io/acme/factory');
    const digestLine = r.env.split('\n').find((l) => l.startsWith('DIGEST='));
    const pinned = digestLine.slice('DIGEST='.length);
    assert.ok(api.DeployImageSchema.safeParse({ repository: 'ghcr.io/acme/factory', digest: pinned }).success);
    assert.ok(!api.DeployImageSchema.safeParse({ repository: 'ghcr.io/acme/factory', digest: 'stable' }).success);
  });
});

describe('the update bot', () => {
  const cfg = JSON.parse(read('update-bot/renovate.json'));
  const re = (s) => new RegExp(s);

  it('merges nothing alone, follows only digest moves, and runs only its own managers', () => {
    assert.equal(cfg.automerge, false);
    assert.equal(cfg.platformAutomerge, false);
    assert.deepEqual(cfg.enabledManagers, ['custom.regex']);
    assert.ok(!JSON.stringify(cfg).includes('"automerge":true'));
    const off = cfg.packageRules.find((r) => r.enabled === false);
    assert.ok(off.matchUpdateTypes.includes('major') && !off.matchUpdateTypes.includes('digest'));
  });

  it('finds the image pin in factory-release.yaml, and nothing that is not pinned to stable', () => {
    const [image] = cfg.customManagers;
    const fileRe = re(image.managerFilePatterns[0].slice(1, -1));
    assert.ok(fileRe.test('factory-release.yaml') && fileRe.test('ops/factory-release.yaml'));
    const m = re(image.matchStrings[0]).exec(read('update-bot/factory-release.example.yaml'));
    assert.equal(m.groups.depName, 'ghcr.io/our-org/factory');
    assert.equal(m.groups.currentValue, 'stable');
    assert.equal(m.groups.currentDigest, `sha256:${'0'.repeat(64)}`);
    assert.equal(re(image.matchStrings[0]).exec('image: ghcr.io/our-org/factory:stable\n'), null);
    assert.equal(re(image.matchStrings[0]).exec(`image: ghcr.io/our-org/factory:1.4.0@sha256:${'0'.repeat(64)}`), null);
  });

  it('finds a pack pinned to the stable commit in .factory/factory.yaml', () => {
    const [, pack] = cfg.customManagers;
    assert.ok(re(pack.managerFilePatterns[0].slice(1, -1)).test('.factory/factory.yaml'));
    const sha = 'd'.repeat(40);
    const manifest = `packs:\n  core:\n    git: https://example.invalid/our-org/pack-core.git\n    ref: ${sha}  # stable\n`;
    const m = re(pack.matchStrings[0]).exec(manifest);
    assert.equal(m.groups.depName, 'https://example.invalid/our-org/pack-core.git');
    assert.equal(m.groups.currentDigest, sha);
    assert.equal(
      re(pack.matchStrings[0]).exec(manifest.replace('  # stable', '')),
      null,
      'an unmarked pin is not followed',
    );
    assert.equal(re(pack.matchStrings[0]).exec(manifest.replace(sha, 'v1.4.0')), null, 'a tag pin is not followed');
  });
});

describe('the fleet template', () => {
  const text = read('fleet.example.yaml');
  it('holds the five fields and ring 1 only, and no credential, endpoint or client', () => {
    for (const f of ['client', 'line', 'accountOwner', 'ring', 'version', 'lastDrill'])
      assert.match(text, new RegExp(`^ {2}(?:- | {2})${f}: `, 'm'));
    assert.doesNotMatch(text, /^\s+ring: (?!1$)/m);
    assert.doesNotMatch(text, /token|password|secret|key:|https?:\/\/|@/i);
    assert.match(text, /client: example-client/);
  });
});

describe('the compliance templates', () => {
  const docs = ['compliance/sheet.md', 'compliance/dpa-cover-page.md', 'compliance/services-cover-page.md'];

  it('each says it is not used before counsel has read it, and is unfilled', () => {
    for (const d of docs) {
      const t = read(d);
      assert.match(t, /\*\*Template\. Not legal advice\.\*\* Not used before counsel has read it \(K1\)/, d);
      assert.match(t, /`<[^>]+>`/, `${d} has fields to fill`);
    }
  });

  it('the sheet has every block compliance names, and never promises a person reviewed every change', () => {
    const t = read('compliance/sheet.md');
    for (const h of [
      'Providers and terms',
      'Sub-processors',
      'Review',
      'Run boundaries',
      'Browser scripts',
      'Retention and personal data',
      'Shadowing',
      'Incident contacts',
      'EU AI Act',
      'Residual',
    ]) {
      assert.match(t, new RegExp(`^## ${h}$`, 'm'), h);
    }
    assert.doesNotMatch(t, /every change is reviewed by a person/i);
    assert.match(t, /no person reviews before merge/);
    assert.match(t, /\*\*Off until this block is filled\.\*\*/);
    assert.match(t, /zero retention is not promised/);
  });

  it('the cover pages use the standard terms unedited and leave the Additional Terms to counsel', () => {
    assert.match(
      read('compliance/dpa-cover-page.md'),
      /Common Paper Data Processing Agreement, Version 1\.1 .*\*\*unedited\*\*/,
    );
    const s = read('compliance/services-cover-page.md');
    assert.match(s, /custom drafting by counsel, not fill-in/);
    assert.match(s, /\*\*Process warranty\*\*, in place of a flat non-infringement promise/);
  });
});

it('the shell script the kit owns in core is shellcheck-clean (core lint-sh covers it in CI)', {
  skip: spawnSync('shellcheck', ['--version']).status !== 0 && 'shellcheck is not installed',
}, () => {
  const r = spawnSync(
    'shellcheck',
    ['--severity=style', '--external-sources', join(REPO_ROOT, 'core', 'scripts', 'promote.sh')],
    {
      encoding: 'utf8',
    },
  );
  assert.equal(r.status, 0, r.stdout);
});

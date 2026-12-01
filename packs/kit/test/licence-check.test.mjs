// licence-check.mjs (compliance "Licence and snippet checks"; plan-v0.8 3.7): the policy format,
// licence expressions, and the verdict over a ScanCode `--package` scan. The scan fixtures follow
// ScanCode's documented JSON output (scancode-toolkit.readthedocs.io, "Package detection"): a
// top-level `packages` list whose entries carry `purl`, `declared_license_expression` (ScanCode
// keys) and `datafile_paths`. Not yet checked on a real ScanCode run (wave D).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { allowed, judge, PolicyError, parsePolicy } from '../ci/licence-check.mjs';
import { KIT_ROOT, tempDir } from './helpers.mjs';

const POLICY = parsePolicy(readFileSync(join(KIT_ROOT, 'ci', 'licence-policy.yml'), 'utf8'));
const pkg = (name, expr, extra = {}) => ({
  purl: `pkg:npm/${name}@1.0.0`,
  declared_license_expression: expr,
  datafile_paths: [`node_modules/${name}/package.json`],
  ...extra,
});

const cleanups = [];
afterEach(() => {
  for (const c of cleanups.splice(0)) c();
});

describe('the policy file', () => {
  it('reads the kit policy', () => {
    assert.ok(POLICY.allow.has('mit') && POLICY.allow.has('apache-2.0'));
    assert.equal(POLICY.exceptions.size, 0);
  });

  it('reads quoted values, comments, exceptions and WITH pairs', () => {
    const p = parsePolicy(
      '# c\nallow:\n  - "MIT"\n  - \'gpl-2.0 WITH classpath-exception-2.0\'\n\nexceptions:\n  - pkg:npm/%40s/x@1.0.0\n',
    );
    assert.deepEqual([...p.allow], ['mit', 'gpl-2.0 with classpath-exception-2.0']);
    assert.deepEqual([...p.exceptions], ['pkg:npm/%40s/x@1.0.0']);
  });

  it('refuses anything outside the format, so a typo is red, never a wider policy', () => {
    for (const text of [
      'allow: [mit]\n',
      'allow:\n- mit\n',
      'allow:\n  - mit # ok\n',
      'allow:\n  - mit\nextra:\n  - x\n',
      '  - mit\n',
      'allow:\n  - "mit\n',
      'allow:\n  - mit or gpl\n',
      'allow:\nexceptions:\n  - left-pad\n',
      'exceptions: []\n',
    ]) {
      assert.throws(() => parsePolicy(text), PolicyError, JSON.stringify(text));
    }
  });
});

describe('licence expressions', () => {
  const allow = new Set(['mit', 'apache-2.0', 'gpl-2.0 with classpath-exception-2.0']);
  for (const [expr, want] of [
    ['mit', true],
    ['MIT', true],
    ['mit AND apache-2.0', true],
    ['mit AND gpl-3.0', false],
    ['gpl-3.0 OR mit', true],
    ['(gpl-3.0 OR mit) AND apache-2.0', true],
    ['(gpl-3.0 OR bsd-new) AND apache-2.0', false],
    ['gpl-3.0 OR mit AND gpl-2.0', false],
    ['gpl-2.0 WITH classpath-exception-2.0', true],
    ['gpl-2.0', false],
    ['mit WITH anything', false],
    ['unknown-license-reference', false],
    ['', false],
    ['mit AND', false],
    ['(mit', false],
    ['mit)', false],
    ['OR mit', false],
    ['mit mit', false],
  ]) {
    it(`${JSON.stringify(expr)} is ${want ? 'allowed' : 'refused'}`, () => {
      assert.equal(allowed(expr, allow), want);
    });
  }
});

describe('the verdict', () => {
  it('passes a scan inside the policy', () => {
    const v = judge({ packages: [pkg('a', 'mit'), pkg('b', 'apache-2.0 OR mit')] }, POLICY);
    assert.deepEqual(v, { ok: true, checked: 2, failures: [] });
  });

  it('fails a licence outside the policy, a missing licence, and a package with no purl', () => {
    const v = judge(
      {
        packages: [
          pkg('gpl', 'gpl-3.0'),
          pkg('none', null),
          { declared_license_expression: 'agpl-3.0', datafile_paths: ['vendor/x/setup.py'] },
          pkg('fine', 'mit'),
        ],
      },
      POLICY,
    );
    assert.equal(v.ok, false);
    assert.deepEqual(
      v.failures.map((f) => [f.id, f.expression]),
      [
        ['pkg:npm/gpl@1.0.0', 'gpl-3.0'],
        ['pkg:npm/none@1.0.0', null],
        ['vendor/x/setup.py', 'agpl-3.0'],
      ],
    );
  });

  it('an exception by purl passes that package only, whatever it declares', () => {
    const p = parsePolicy('allow:\n  - mit\nexceptions:\n  - pkg:npm/gpl@1.0.0\n');
    assert.equal(judge({ packages: [pkg('gpl', 'gpl-3.0'), pkg('x', 'mit')] }, p).ok, true);
    assert.equal(judge({ packages: [pkg('gpl', 'gpl-3.0', { purl: 'pkg:npm/gpl@1.0.1' })] }, p).ok, false);
  });

  it('cannot decide, so fails, on no packages or a malformed scan', () => {
    assert.throws(() => judge({ packages: [] }, POLICY), /no package/);
    assert.throws(() => judge({}, POLICY), PolicyError);
    assert.throws(() => judge(null, POLICY), PolicyError);
  });
});

describe('licence-check.mjs as the workflow runs it', () => {
  const script = join(KIT_ROOT, 'ci', 'licence-check.mjs');
  function run(policy, scan) {
    const dir = tempDir(cleanups);
    writeFileSync(join(dir, 'p.yml'), policy);
    writeFileSync(join(dir, 's.json'), typeof scan === 'string' ? scan : JSON.stringify(scan));
    const summary = join(dir, 'summary.md');
    const r = spawnSync(process.execPath, [script, join(dir, 'p.yml'), join(dir, 's.json')], {
      encoding: 'utf8',
      env: { PATH: process.env.PATH, GITHUB_STEP_SUMMARY: summary },
    });
    return { code: r.status, out: r.stdout, summary: readFileSync(summary, 'utf8') };
  }

  it('green inside the policy, red outside it, with the packages in the job summary', () => {
    const policy = 'allow:\n  - mit\n';
    assert.equal(run(policy, { packages: [pkg('a', 'mit')] }).code, 0);
    const red = run(policy, { packages: [pkg('a', 'mit'), pkg('b|`x', 'gpl-3.0')] });
    assert.equal(red.code, 1);
    assert.match(red.summary, /^## licence-check$/m);
    assert.match(red.summary, /\| `pkg:npm\/b\?\?x@1\.0\.0` \| `gpl-3\.0` \|/);
  });

  it('red on an unreadable policy or scan, naming no input text', () => {
    const bad = run('allow:\n  - mit\nrm -rf /\n', { packages: [pkg('a', 'mit')] });
    assert.equal(bad.code, 1);
    assert.doesNotMatch(bad.out, /rm -rf/);
    assert.equal(run('allow:\n  - mit\n', '{not json').code, 1);
  });
});

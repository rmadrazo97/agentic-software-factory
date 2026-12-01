// v0.4 (V4-4): `factory explain [target] [--diff <ref>]`, local, on temp git repos with the real
// git. Acceptance: `--diff` prints only changed rows. Scenario (at): a pull request that lowers
// `maxOpenPRs` gives one changed row with both origins.
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SpecNotBuilt } from '@asf/api';
import { spec } from '@asf/spec';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { diffExplainRows, parseRef } from './commands/explain.js';
import { makeTestEnv, type TestEnv, type TestEnvOptions } from './testing/env.js';
import { BUILT_IN_ROW, type FakeExplainCall, fakeSpecExplain } from './testing/spec-explain.js';

let t: TestEnv;
let repo: string;
let calls: FakeExplainCall[];

async function env(o: TestEnvOptions = {}): Promise<void> {
  await t?.cleanup();
  calls = [];
  t = await makeTestEnv({ explain: fakeSpecExplain(calls), ...o });
  repo = join(t.home, 'control');
  await mkdir(repo);
  git('init', '--quiet', '--initial-branch=main');
}

beforeEach(async () => {
  await env();
});
afterEach(async () => {
  await t.cleanup();
});

function git(...args: string[]): string {
  return execFileSync('git', ['-c', 'user.name=Owner', '-c', 'user.email=owner@example.invalid', ...args], {
    cwd: repo,
    encoding: 'utf8',
    env: { PATH: process.env.PATH, HOME: t.home, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' },
  });
}

async function write(rel: string, text: string): Promise<void> {
  await mkdir(join(repo, rel, '..'), { recursive: true });
  await writeFile(join(repo, rel), text);
}

async function commit(msg: string): Promise<void> {
  git('add', '-A');
  git('commit', '--quiet', '--allow-empty', '-m', msg);
}

function factoryYaml(o: { dev?: number; attended?: number; turns?: number; comment?: boolean } = {}): string {
  return [
    'apiVersion: asf.dev/v1alpha1',
    'kind: Factory',
    'spec:',
    ...(o.comment ? ['  # The owner keeps the queue short.'] : []),
    '  policies: [local]',
    '  runners:',
    '    default:',
    `      limits: { maxTurns: ${o.turns ?? 60}, timeoutMinutes: 45 }`,
    '  lanes:',
    `    development: { triggers: [request], maxOpenPRs: ${o.dev ?? 5} }`,
    `    attended: { triggers: [session], maxOpenPRs: ${o.attended ?? 2} }`,
    '',
  ].join('\n');
}

const LOCAL_POLICY = 'apiVersion: asf.dev/v1alpha1\nkind: Policy\nspec:\n  ceilings: { maxTurns: 80, maxOpenPRs: 8 }\n';

async function mainWith(yaml = factoryYaml()): Promise<void> {
  await write('.factory/factory.yaml', yaml);
  await write('.factory/policies/local.yaml', LOCAL_POLICY);
  await commit('factory');
}

describe('factory explain (the checkout)', () => {
  it('prints every effective value with its origin and the ceiling that bounds it', async () => {
    await mainWith();
    expect(await t.run('explain', '--path', repo)).toBe(0);
    const out = t.stdout();
    expect(out).toMatch(
      /^lanes\.development\.maxOpenPRs\s+5\s+\.factory\/factory\.yaml:9 {2}bounded by policy\.ceilings\.maxOpenPRs = 8$/m,
    );
    expect(out).toMatch(
      /^runners\.default\.limits\.maxTurns\s+60\s+\.factory\/factory\.yaml:7 {2}bounded by policy\.ceilings\.maxTurns = 80$/m,
    );
    expect(out).toMatch(/^policy\.ceilings\.maxOpenPRs\s+8\s+\.factory\/policies\/local\.yaml:4$/m);
    expect(out).toMatch(/^lanes\.development\.triggers\s+\[request\]\s+\.factory\/factory\.yaml:9$/m);
    expect(out).toMatch(/^review\.maxFixSteps\s+3\s+built-in$/m);
  });

  it('a target keeps that path and below; one that matches nothing exits 1', async () => {
    await mainWith();
    expect(await t.run('explain', 'lanes.development', '--path', join(repo, '.factory'))).toBe(0);
    expect(calls.at(-1)?.target).toBe('lanes.development');
    expect(t.out.every((l) => l.startsWith('lanes.development.'))).toBe(true);
    expect(await t.run('explain', 'lanes.nothing', '--path', repo)).toBe(1);
    expect(t.stderr()).toContain('no effective value under lanes.nothing');
    expect(await t.run('explain', '--bad;target', '--path', repo)).toBe(2);
  });

  it('reads only .factory/: never service.yaml, never an OTEL_* variable (invariant 33)', async () => {
    await env({ env: { OTEL_EXPORTER_OTLP_HEADERS: 'Authorization=Basic c2VjcmV0LWtleQ==' } });
    await mainWith();
    await write('README.md', 'not config\n');
    expect(await t.run('explain', '--path', repo)).toBe(0);
    expect(await t.run('explain', '--path', repo, '--json')).toBe(0);
    for (const c of calls) expect(c.files.every((f) => f.startsWith('.factory/'))).toBe(true);
    const all = `${t.stdout()}\n${t.stderr()}`;
    expect(all).not.toContain('c2VjcmV0LWtleQ');
    expect(all).not.toContain('privateKeyPath');
    expect(await readFile(join(t.home, '.config/asf/service.yaml'), 'utf8')).toContain('privateKeyPath');
  });

  it('spec problems are printed and exit 1; a pack folder is refused', async () => {
    await write('.factory/factory.yaml', 'spec: [unclosed\n');
    expect(await t.run('explain', '--path', repo)).toBe(1);
    expect(t.stdout()).toContain('.factory/factory.yaml:0 parse.yaml');
    expect(t.stderr()).toContain('refused, 1 problem');
    const pack = join(t.home, 'pack');
    await mkdir(pack);
    await writeFile(join(pack, 'pack.yaml'), 'name: core\n');
    expect(await t.run('explain', '--path', pack)).toBe(1);
    expect(t.stderr()).toContain('is a pack');
  });

  it('--json prints the rows', async () => {
    await mainWith();
    expect(await t.run('explain', 'review', '--path', repo, '--json')).toBe(0);
    expect(JSON.parse(t.stdout())).toEqual({ rows: [BUILT_IN_ROW] });
  });
});

describe('factory explain --diff (temp git repos)', () => {
  it('a branch that lowers maxOpenPRs: one changed row with both origins, nothing else (at)', async () => {
    await mainWith();
    git('checkout', '--quiet', '-b', 'lower');
    // A comment line above shifts every origin line: still not a change.
    await write('.factory/factory.yaml', factoryYaml({ dev: 3, comment: true }));
    await commit('lower maxOpenPRs');
    expect(await t.run('explain', '--diff', 'main', '--path', repo)).toBe(0);
    expect(t.out[0]).toMatch(
      /^explain --diff main: 1 changed value \(base [0-9a-f]{12}, the merge base with HEAD [0-9a-f]{12}\)$/,
    );
    expect(t.out.slice(1).join('\n')).toBe(
      [
        'lanes.development.maxOpenPRs',
        '  before  5  .factory/factory.yaml:9  bounded by policy.ceilings.maxOpenPRs = 8',
        '  after   3  .factory/factory.yaml:10  bounded by policy.ceilings.maxOpenPRs = 8',
      ].join('\n'),
    );
  });

  it('compares from the merge base: what changed on the ref since is not shown as the branch’s', async () => {
    await mainWith();
    git('checkout', '--quiet', '-b', 'lower');
    await write('.factory/factory.yaml', factoryYaml({ dev: 3 }));
    await commit('lower');
    git('checkout', '--quiet', 'main');
    await write('.factory/factory.yaml', factoryYaml({ turns: 70 }));
    await commit('main raises turns');
    git('checkout', '--quiet', 'lower');
    expect(await t.run('explain', '--diff', 'main', '--path', repo, '--json')).toBe(0);
    const j = JSON.parse(t.stdout()) as { base: string; head: string; changes: { path: string }[] };
    expect(j.changes.map((c) => c.path)).toEqual(['lanes.development.maxOpenPRs']);
    expect(j.base).toBe(git('merge-base', 'main', 'HEAD').trim());
    expect(j.head).toBe(git('rev-parse', 'HEAD').trim());
  });

  it('a lowered ceiling changes the bound of the rows under it, and the ceiling row', async () => {
    await mainWith();
    git('checkout', '--quiet', '-b', 'ceiling');
    await write('.factory/policies/local.yaml', LOCAL_POLICY.replace('maxOpenPRs: 8', 'maxOpenPRs: 6'));
    await commit('lower the ceiling');
    expect(await t.run('explain', '--diff', 'main', '--path', repo, '--json')).toBe(0);
    const j = JSON.parse(t.stdout()) as { changes: { path: string }[] };
    expect(j.changes.map((c) => c.path).sort()).toEqual([
      'lanes.attended.maxOpenPRs',
      'lanes.development.maxOpenPRs',
      'policy.ceilings.maxOpenPRs',
    ]);
  });

  it('no change: says so and prints no row; uncommitted edits are not HEAD', async () => {
    await mainWith();
    git('checkout', '--quiet', '-b', 'same');
    await write('.factory/factory.yaml', factoryYaml({ comment: true }));
    await commit('only a comment');
    await write('.factory/factory.yaml', factoryYaml({ dev: 1 }));
    expect(await t.run('explain', '--diff', 'main', '--path', repo)).toBe(0);
    expect(t.out).toHaveLength(1);
    expect(t.out[0]).toContain('no effective value changed');
  });

  it('a branch that adds .factory/: every row is new', async () => {
    await write('README.md', 'app\n');
    await commit('start');
    git('checkout', '--quiet', '-b', 'add');
    await mainWith();
    expect(await t.run('explain', 'lanes.attended', '--diff', 'main', '--path', repo)).toBe(0);
    expect(t.out[0]).toContain('no .factory/ at the base');
    expect(t.out.slice(1).join('\n')).toContain('lanes.attended.maxOpenPRs\n  before  (absent)\n  after   2');
  });

  it('a symbolic link in .factory/ at a commit is refused (exit 1)', async () => {
    await mainWith();
    git('checkout', '--quiet', '-b', 'link');
    await symlink('/etc/passwd', join(repo, '.factory/policies/evil.yaml'));
    await commit('link');
    expect(await t.run('explain', '--diff', 'main', '--path', repo)).toBe(1);
    expect(t.stderr()).toContain('.factory/policies/evil.yaml is a symbolic link');
  });

  it('a file that is not UTF-8 at a commit is refused (exit 1)', async () => {
    await mainWith();
    git('checkout', '--quiet', '-b', 'bytes');
    await writeFile(join(repo, '.factory/policies/bad.yaml'), Buffer.from([0x6b, 0x3a, 0x20, 0xff, 0x0a]));
    await commit('bytes');
    expect(await t.run('explain', '--diff', 'main', '--path', repo)).toBe(1);
    expect(t.stderr()).toContain('is not UTF-8 text');
  });

  it('a head the spec refuses prints its problems (exit 1)', async () => {
    await mainWith();
    git('checkout', '--quiet', '-b', 'broken');
    await write('.factory/factory.yaml', 'spec: [unclosed\n');
    await commit('broken');
    expect(await t.run('explain', '--diff', 'main', '--path', repo)).toBe(1);
    expect(t.stdout()).toContain('parse.yaml');
    expect(t.stderr()).toMatch(/^HEAD \([0-9a-f]{40}\): refused, 1 problem$/m);
  });

  it('refuses an unknown ref, an option-looking ref and a folder outside git (exit 2)', async () => {
    await mainWith();
    expect(await t.run('explain', '--diff', 'nope', '--path', repo)).toBe(2);
    expect(t.stderr()).toContain('nope does not name a commit');
    expect(await t.run('explain', '--diff=--output=/tmp/x', '--path', repo)).toBe(2);
    expect(() => parseRef('two words')).toThrow();
    const plain = join(t.home, 'plain');
    await mkdir(join(plain, '.factory'), { recursive: true });
    expect(await t.run('explain', '--diff', 'main', '--path', plain)).toBe(2);
    expect(t.stderr()).toContain('not in a git repository');
    await rm(plain, { recursive: true });
  });
});

describe('diffExplainRows', () => {
  it('ignores a moved line; sees a value, a bound or an origin file that changed, and rows that come or go', () => {
    const at = (line: number) => ({ file: '.factory/factory.yaml', line });
    const before = [
      { path: 'a', value: 1, origin: at(1) },
      { path: 'b', value: 1, origin: at(2) },
      { path: 'c', value: 1, origin: at(3), bound: { by: 'policy.ceilings.c', value: 5 } },
      { path: 'd', value: 1, origin: 'built-in' as const },
      { path: 'gone', value: true, origin: at(4) },
    ];
    const after = [
      { path: 'a', value: 1, origin: at(9) },
      { path: 'b', value: 2, origin: at(2) },
      { path: 'c', value: 1, origin: at(3), bound: { by: 'policy.ceilings.c', value: 4 } },
      { path: 'd', value: 1, origin: at(5) },
      { path: 'new', value: ['x'], origin: 'pack' as const },
    ];
    expect(diffExplainRows(before, after).map((c) => c.path)).toEqual(['b', 'c', 'd', 'new', 'gone']);
  });
});

/** True once V4-3 has replaced the wave-A placeholder of `SpecApi.explain`. */
function realExplainBuilt(): boolean {
  try {
    spec.explain(new Map(), undefined);
    return true;
  } catch (e) {
    return !(e instanceof SpecNotBuilt);
  }
}

const V01_FIXTURE = fileURLToPath(new URL('../../spec/src/testing/fixtures/v0.1/.factory', import.meta.url));

describe.skipIf(!realExplainBuilt())('factory explain --diff with the real @asf/spec (at)', () => {
  it('lowering a lane’s maxOpenPRs gives one changed row with both origins', async () => {
    await env({ explain: (files, target, opts) => spec.explain(files, target, opts) });
    for (const f of ['factory.yaml', 'models.yaml', 'policies/local.yaml']) {
      await write(`.factory/${f}`, await readFile(join(V01_FIXTURE, f), 'utf8'));
    }
    await commit('v0.1 fixture');
    git('checkout', '--quiet', '-b', 'lower');
    const yaml = await readFile(join(repo, '.factory/factory.yaml'), 'utf8');
    await write(
      '.factory/factory.yaml',
      yaml.replace('intake: core:triage, maxOpenPRs: 2', 'intake: core:triage, maxOpenPRs: 1'),
    );
    await commit('lower');
    expect(await t.run('explain', '--diff', 'main', '--path', repo, '--json')).toBe(0);
    const j = JSON.parse(t.stdout()) as {
      changes: {
        path: string;
        before: { value: unknown; origin: unknown };
        after: { value: unknown; origin: unknown };
      }[];
    };
    expect(j.changes).toHaveLength(1);
    const c = j.changes[0];
    expect(c?.path).toMatch(/maxOpenPRs/);
    expect(c?.before.value).toBe(2);
    expect(c?.after.value).toBe(1);
    expect(c?.before.origin).toEqual({ file: '.factory/factory.yaml', line: 14 });
    expect(c?.after.origin).toEqual({ file: '.factory/factory.yaml', line: 14 });
  });
});

// Issue 24: the owner's secret-scan fixtures. Globs are refused when too broad or when they could
// name an always-blocking path; a finding in a fixture path is a fixture unless its rule or path
// always blocks; each glob compiles to one ERE that answers exactly as `matchGlob` does, in
// JavaScript and in bash's `=~` (the pack script's matcher).
import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { matchGlob } from './paths.js';
import {
  ALWAYS_BLOCK_PATHS,
  alwaysBlocks,
  fixtureGlobEre,
  fixtureGlobProblem,
  fixtureHits,
  inFixtures,
  SECRET_FIXTURE_LIMITS,
  secretFixturesFor,
  secretFixturesKitText,
  splitFindings,
} from './secret-fixtures.js';

/** The globs this repo itself declares (docs/getting-started/02, issue 24). */
const FACTORY_GLOBS = [
  '**/*.test.ts',
  'core/e2e/src/support/slack.ts',
  'core/packages/seams/src/contract/redactor.ts',
  'packs/core/golden/**',
  'core/.build/ahead-patches/*.patch',
  'core/.build/review/*.md',
  'research/desk.html',
];

describe('fixtureGlobProblem', () => {
  it("allows the issue's globs and this repo's own list", () => {
    for (const g of [
      ...FACTORY_GLOBS,
      '**/golden/**',
      'test/fixtures/**',
      'src/**/__fixtures__/*.json',
      './Tests/',
      'pkg/testdata/**',
      '**/*.spec.ts',
      '**/*_spec.rb',
      '**/*.fixture.json',
      'src/**/__tests__/**',
      'sdk/mocks/*.json',
      'docs/examples/config.yaml',
      'src/payments/stripe_fake.go',
      'src/a/b.ts',
    ]) {
      expect(fixtureGlobProblem(g), g).toBeNull();
    }
  });

  // Security review of #24 (finding 2): broad globs are refused. A glob must name a test marker,
  // a literal file, or two literal folders and a literal extension.
  it.each([
    ['**/*.ts'],
    ['*.ts'],
    ['src'],
    ['src/**'],
    ['config/**'],
    ['*.json'],
    ['src/*.ts'],
    ['src/**/*.ts'],
    ['a/b/cfg*'],
    ['a/q*/*.ts'],
    ['latest/**'],
    ['contest.ts/**'],
    // Re-review of #24: a literal folder chain is fully literal; a marker is a whole word.
    ['core/packages/**/*.ts'],
    ['core/**/src/**/*.ts'],
    ['core/packages/**/*e*.ts'],
    ['a/q*/b/*.ts'],
    ['spec'],
    ['**/spec/**'],
    ['*example*'],
    ['*fake*'],
    ['test*'],
    ['**/test*/**'],
    ['examples/**'],
    ['samples/**'],
    ['**/*.tests'],
    ['*test.ts'],
  ])('refuses the broad glob %j', (glob) => {
    expect(fixtureGlobProblem(glob)).toMatch(/too broad/);
  });

  it('refuses a wildcard folder in a folder chain whatever the reason', () => {
    expect(fixtureGlobProblem('a/*/b/*.ts')).not.toBeNull();
  });

  it.each([['*i*'], ['*_*'], ['*-*'], ['*1*'], ['test/*.c'], ['fixtures/*ab']])(
    'refuses a file name that is a wildcard around one or two characters: %j',
    (glob) => {
      expect(fixtureGlobProblem(glob)).toMatch(/wildcard around/);
    },
  );

  it.each([
    ['', /empty/],
    ['*', /only wildcards|could name/],
    ['**', /only wildcards/],
    ['**/*', /only wildcards|could name/],
    ['*/**', /only wildcards|could name/],
    ['**/**', /only wildcards/],
    ['/etc/fixtures/**', /absolute/],
    ['../other/**', /segment/],
    ['a/../../b', /segment/],
    ['a//b', /segment/],
    ['./', /segment/],
    ['.env', /could name/],
    ['.env*', /could name/],
    ['config/.env.test', /could name/],
    ['**/.env*', /could name/],
    ['secrets/**', /could name/],
    ['app/secrets/*.json', /could name/],
    ['**/*.pem', /could name/],
    ['certs/*.key', /could name/],
    ['fixtures/*', /could name/],
    ['fixtures/.*', /could name/],
    ['test/x.*', /could name/],
    ['test/.ENV', /could name/],
    ['test/Secrets/**', /could name/],
    ['**/test/*.PEM', /could name/],
    ['test/certs/*.Key', /could name/],
    ['a b/**', /only letters/],
    ['a?/**', /only letters/],
    ['[ab]/**', /only letters/],
    ['a\\b', /only letters/],
    ['é/**', /only letters/],
    [`${'a/'.repeat(SECRET_FIXTURE_LIMITS.glob)}x`, /longer than/],
  ])('refuses %j', (glob, why) => {
    expect(fixtureGlobProblem(glob)).toMatch(why);
  });
});

const PATHS = [
  'a.test.ts',
  'src/a.test.ts',
  'src/deep/b/a.test.ts',
  'src/a.test.tsx',
  'src/atest.ts',
  'packs/core/golden/raise/leaked-secret/input.json',
  'packs/core/golden',
  'packs/core/goldenx/a.json',
  'x/packs/core/golden/a.json',
  'core/.build/ahead-patches/v1.patch',
  'core/.build/ahead-patches/sub/v1.patch',
  'core/.build/review/v0.3-security.md',
  'research/desk.html',
  'research/desk.html.bak',
  'test/fixtures/a/b.json',
  'golden/a',
  'a/golden/b/c',
  'src/__fixtures__/x.json',
  'src/a/b/__fixtures__/x.json',
  'a+b/c.ts',
  'a.b/c@d.ts',
];
const GLOBS = [
  ...FACTORY_GLOBS,
  '**/golden/**',
  'test/fixtures/**',
  'src/**/__fixtures__/*.json',
  'golden',
  'a+b/*.ts',
];

describe('fixtureGlobEre', () => {
  it('answers as matchGlob for every path, in JavaScript', () => {
    for (const g of GLOBS) {
      const re = new RegExp(fixtureGlobEre(g));
      for (const p of PATHS) expect(re.test(`${p}/`), `${g} ~ ${p}`).toBe(matchGlob(g, p));
    }
  });

  it('answers as matchGlob for every path, in bash =~ (the pack script)', () => {
    const cases = GLOBS.flatMap((g) => PATHS.map((p) => [fixtureGlobEre(g), `${p}/`, matchGlob(g, p) ? '1' : '0']));
    const script =
      'export LC_ALL=C; while IFS=$\'\\t\' read -r re p want; do if [[ $p =~ $re ]]; then got=1; else got=0; fi; [[ $got == "$want" ]] || echo "$re $p"; done';
    const r = spawnSync('bash', ['-c', script], {
      input: `${cases.map((c) => c.join('\t')).join('\n')}\n`,
      encoding: 'utf8',
    });
    expect(r.status).toBe(0);
    expect(r.stdout).toBe('');
  });

  it('compiles the always-blocking paths as the script holds them', () => {
    expect(ALWAYS_BLOCK_PATHS.map(fixtureGlobEre)).toEqual([
      '(^|/)\\.env[^/]*/',
      '(^|/)secrets/',
      '(^|/)[^/]*\\.pem/',
      '(^|/)[^/]*\\.key/',
    ]);
  });

  it('writes the kit file one expression per line, leaving refused globs out', () => {
    expect(secretFixturesKitText(['**/*.test.ts', '**', 'golden/**'])).toBe(
      '^([^/]+/)*[^/]*\\.test\\.ts/\n^golden/([^/]+/)*\n',
    );
  });
});

describe('splitFindings', () => {
  const f = (rule: string, path: string, count = 1) => ({ rule, path, count });

  it('a finding in a fixture path is a fixture; elsewhere it blocks', () => {
    const r = splitFindings(
      [f('forge-token', 'src/a.test.ts', 2), f('forge-token', 'src/a.ts'), f('chat-token', 'packs/core/golden/x.json')],
      FACTORY_GLOBS,
    );
    expect(r.blocking).toEqual([f('forge-token', 'src/a.ts')]);
    expect(r.fixtures).toEqual([f('forge-token', 'src/a.test.ts', 2), f('chat-token', 'packs/core/golden/x.json')]);
    expect(fixtureHits(r.fixtures)).toEqual([
      { rule: 'forge-token', count: 2 },
      { rule: 'chat-token', count: 1 },
    ]);
  });

  it('private keys, live payment keys and files secret by name block inside fixtures', () => {
    for (const rule of ['private-key', 'payment-live-key', 'env-file', 'private-key-file', 'key-store']) {
      expect(splitFindings([f(rule, 'test/fixtures/a.test.ts')], ['test/fixtures/**']).blocking).toHaveLength(1);
    }
  });

  it('anything under .env*, a secrets folder at any depth, *.pem or *.key blocks inside fixtures, in any case', () => {
    for (const path of [
      'test/fixtures/.env.test',
      'test/fixtures/.env/a.json',
      'test/fixtures/a.test.pem',
      'test/fixtures/k.key',
      'test/fixtures/x.key/a.json',
      'test/fixtures/.ENV.test',
      'test/fixtures/K.PEM',
      'test/fixtures/x.Key',
      'test/fixtures/secrets/a.json',
      'test/fixtures/Secrets/a.json',
    ]) {
      expect(alwaysBlocks('forge-token', path), path).toBe(true);
      expect(splitFindings([f('forge-token', path)], ['test/fixtures/**']).blocking, path).toHaveLength(1);
    }
    expect(alwaysBlocks('forge-token', 'secrets/a.test.ts')).toBe(true);
    expect(splitFindings([f('forge-token', 'secrets/a.test.ts')], ['**/*.test.ts']).blocking).toHaveLength(1);
  });

  it('the always-blocking expressions answer as alwaysBlocks on the lower-cased path, in bash =~', () => {
    const paths = ['a/.ENV.local', 'x/Secrets/y.ts', 'secrets', 'secretsx/a', 'K.PEM', 'a.keys', 'test/a.test.ts'];
    const cases = paths.flatMap((p) =>
      ALWAYS_BLOCK_PATHS.map((g) => [
        fixtureGlobEre(g),
        `${p.toLowerCase()}/`,
        matchGlob(g, p.toLowerCase()) ? '1' : '0',
      ]),
    );
    const script =
      'export LC_ALL=C; while IFS=$\'\\t\' read -r re p want; do if [[ $p =~ $re ]]; then got=1; else got=0; fi; [[ $got == "$want" ]] || echo "$re $p"; done';
    const r = spawnSync('bash', ['-c', script], {
      input: `${cases.map((c) => c.join('\t')).join('\n')}\n`,
      encoding: 'utf8',
    });
    expect(r.stdout).toBe('');
    expect(paths.map((p) => alwaysBlocks('forge-token', p))).toEqual([true, true, true, false, true, false, false]);
  });

  it('a refused glob matches nothing, and no list blocks everything', () => {
    expect(inFixtures(['**'], 'a.test.ts')).toBe(false);
    expect(splitFindings([f('forge-token', 'a.test.ts')], ['**']).blocking).toHaveLength(1);
    expect(splitFindings([f('forge-token', 'a.test.ts')], []).blocking).toHaveLength(1);
  });
});

describe('secretFixturesFor', () => {
  const scan = { 'https://github.com/Owner/Shop': { fixtures: ['test/**'], reason: 'fake tokens' } };
  it('finds the repo case-insensitively, and nothing for another repo', () => {
    expect(secretFixturesFor(scan, { owner: 'owner', name: 'shop' })).toEqual({
      fixtures: ['test/**'],
      reason: 'fake tokens',
    });
    expect(secretFixturesFor(scan, { owner: 'owner', name: 'other' })).toBeNull();
    expect(secretFixturesFor(undefined, { owner: 'owner', name: 'shop' })).toBeNull();
  });
});

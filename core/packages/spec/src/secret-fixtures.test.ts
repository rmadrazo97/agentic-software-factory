// Issue 24: onboarding's secret-scan fixtures, `Policy.onboarding.secretScan.<repo URL>`. Keyed by
// repo because a repo being onboarded is not an app yet. Validation refuses globs that are too
// broad or could name `.env*`, `secrets`, `*.pem` or `*.key`; only the factory's own policy
// declares them (a pack policy is refused, and the combine floor drops its entries); explain shows
// the globs and the reason with their lines.
import type { PolicySpec } from '@asf/api';
import { describe, expect, it } from 'vitest';
import { stringify } from 'yaml';
import { BUILT_IN_POLICY, combine } from './combine/table.js';
import { loadWithPack, spec, validateFactory } from './loader.js';
import { SECRET_FIXTURE_RULE, subsetRow } from './subset-table.js';
import { filesOf } from './testing/tree-files.js';
import type { V01Docs } from './testing/v01.js';
import { v01Files } from './testing/v01.js';

const target = { commit: 'c'.repeat(40), controlRepo: { owner: 'octocat', name: 'control' } };
const URL = 'https://github.com/rmadrazo97/agentic-software-factory';
const FACTORY = {
  fixtures: [
    '**/*.test.ts',
    'core/e2e/src/support/slack.ts',
    'core/packages/seams/src/contract/redactor.ts',
    'packs/core/golden/**',
    'core/.build/ahead-patches/*.patch',
    'core/.build/review/*.md',
    'research/desk.html',
  ],
  reason:
    'Fake token-shaped test fixtures for masking and refusal tests, stored patches and review notes, one base64 blob.',
};

const withFixtures =
  (secretScan: Record<string, unknown>) =>
  (d: V01Docs): void => {
    (d.policy.spec as Record<string, unknown>).onboarding = { secretScan };
  };

describe('issue 24: secret-scan fixtures through the loader', () => {
  it("accepts this repo's own list; the effective config carries it, absent stays absent", () => {
    const on = validateFactory(v01Files(withFixtures({ [URL]: FACTORY })), target);
    expect(on.problems).toEqual([]);
    expect(on.config?.policy.onboarding).toEqual({ secretScan: { [URL]: FACTORY } });
    const off = validateFactory(v01Files(), target);
    expect(off.problems).toEqual([]);
    expect(off.config?.policy).not.toHaveProperty('onboarding');
  });

  it.each([
    ['**'],
    ['*'],
    ['**/*'],
    ['.env*'],
    ['config/.env.test'],
    ['secrets/**'],
    ['**/*.pem'],
    ['certs/*.key'],
    ['fixtures/*'],
    // Security review of #24: broad globs, and always-blocking names in any case.
    ['src/**'],
    ['src'],
    ['*.ts'],
    ['**/*.ts'],
    ['config/**'],
    ['*.json'],
    ['src/*.ts'],
    ['*i*'],
    ['*_*'],
    ['*-*'],
    ['*7*'],
    ['test/.ENV'],
    ['test/Secrets/**'],
    // Re-review: a fully literal folder chain, and markers only as whole words.
    ['core/packages/**/*.ts'],
    ['core/**/src/**/*.ts'],
    ['core/packages/**/*e*.ts'],
    ['spec'],
    ['**/spec/**'],
    ['*example*'],
    ['*fake*'],
    ['test*'],
    ['**/test*/**'],
  ])('refuses the glob %j at validation', (glob) => {
    const r = validateFactory(v01Files(withFixtures({ [URL]: { fixtures: ['test/**', glob], reason: 'x' } })), target);
    expect(r.config).toBeNull();
    expect(r.problems.map((p) => p.rule)).toEqual([SECRET_FIXTURE_RULE]);
    expect(r.problems[0]?.message).toContain(JSON.stringify(glob));
    expect(r.problems[0]?.line).toBeGreaterThan(0);
  });

  it.each([
    ['an empty glob', { fixtures: [''], reason: 'x' }],
    ['an absolute glob', { fixtures: ['/etc/**'], reason: 'x' }],
    ['a .. segment', { fixtures: ['../x/**'], reason: 'x' }],
    ['a space', { fixtures: ['a b/**'], reason: 'x' }],
    ['no reason', { fixtures: ['test/**'] }],
    ['an empty reason', { fixtures: ['test/**'], reason: '' }],
    ['a reason on two lines', { fixtures: ['test/**'], reason: 'a\nb' }],
    ['no fixtures', { fixtures: [], reason: 'x' }],
    ['an unknown key', { fixtures: ['test/**'], reason: 'x', paths: ['a'] }],
  ])('refuses %s', (_name, entry) => {
    const r = validateFactory(v01Files(withFixtures({ [URL]: entry })), target);
    expect(r.config).toBeNull();
    expect(r.problems.length).toBeGreaterThan(0);
  });

  it('refuses a key that is not a GitHub repo URL, and the same repo twice', () => {
    for (const key of ['github.com/a/b', 'https://gitlab.com/a/b', 'https://github.com/a/b.git/x']) {
      expect(validateFactory(v01Files(withFixtures({ [key]: FACTORY })), target).config, key).toBeNull();
    }
    const twice = validateFactory(
      v01Files(withFixtures({ [URL]: FACTORY, [URL.replace('rmadrazo97', 'RMadrazo97')]: structuredClone(FACTORY) })),
      target,
    );
    expect(twice.problems.map((p) => p.rule)).toEqual([SECRET_FIXTURE_RULE]);
  });

  it('refuses two local policies naming the same repo (case-insensitively)', () => {
    const files = v01Files(
      (d) => {
        withFixtures({ [URL]: FACTORY })(d);
        d.factory.spec.policies = ['local', 'extra'];
      },
      {
        '.factory/policies/extra.yaml': stringify({
          apiVersion: 'asf.dev/v1alpha1',
          kind: 'Policy',
          metadata: { name: 'extra' },
          spec: {
            onboarding: {
              secretScan: { [URL.replace('rmadrazo97', 'RMADRAZO97')]: { fixtures: ['test/**'], reason: 'x' } },
            },
          },
        }),
      },
    );
    const r = validateFactory(files, target);
    expect(r.config).toBeNull();
    const dup = r.problems.filter((p) => p.rule === SECRET_FIXTURE_RULE);
    expect(dup.map((p) => p.file)).toEqual(['.factory/policies/extra.yaml']);
    expect(dup[0]?.message).toContain('.factory/policies/local.yaml');
  });

  it('a listed core pack policy cannot declare fixtures (the floor drops them)', () => {
    const files = v01Files((d) => {
      d.factory.spec.policies = ['local', 'core:baseline'];
    });
    const r = loadWithPack({
      files,
      ...target,
      packPolicies: new Map([['baseline', { onboarding: { secretScan: { [URL]: FACTORY } } }]]),
    });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.config.policy).not.toHaveProperty('onboarding');
  });

  it('a pack repo policy that declares fixtures is refused', () => {
    const files = filesOf({
      'pack.yaml': stringify({
        apiVersion: 'asf.dev/v1alpha1',
        kind: 'Pack',
        metadata: { name: 'core' },
        spec: { requires: { api: 'asf.dev/v1alpha1' } },
      }),
      'policies/baseline.yaml': stringify({
        apiVersion: 'asf.dev/v1alpha1',
        kind: 'Policy',
        metadata: { name: 'baseline' },
        spec: { onboarding: { secretScan: { [URL]: FACTORY } } },
      }),
    });
    const r = validateFactory(files, target);
    expect(r.problems.map((p) => `${p.file} ${p.rule}`)).toEqual(['policies/baseline.yaml unsupported-in-v0.1']);
    expect(r.problems[0]?.message).toContain('secret-scan fixtures');
  });

  it('the block is enforced', () => {
    expect(subsetRow('policy:spec.onboarding.secretScan.*.fixtures')?.class).toBe('enforced');
    expect(subsetRow('policy:spec.onboarding.secretScan.*.reason')?.class).toBe('enforced');
  });
});

describe('issue 24: fixtures in the combine table', () => {
  const p = (fixtures: string[], reason = 'r'): PolicySpec => ({
    onboarding: { secretScan: { [URL]: { fixtures, reason } } },
  });
  const of = (local: PolicySpec[], packs: PolicySpec[] = []) =>
    combine({ builtIn: BUILT_IN_POLICY, local, packs }).onboarding?.secretScan?.[URL];

  it('local policies intersect their globs and keep the first reason; nothing left drops the entry', () => {
    expect(of([p(['a/**', 'b/**'], 'first'), p(['b/**', 'c/**'], 'second')])).toEqual({
      fixtures: ['b/**'],
      reason: 'first',
    });
    expect(of([p(['a/**']), p(['c/**'])])).toBeUndefined();
  });

  it('a pack policy never adds or widens fixtures', () => {
    expect(of([], [p(['a/**'])])).toBeUndefined();
    expect(of([p(['a/**'])], [p(['a/**', 'b/**'])])).toEqual({ fixtures: ['a/**'], reason: 'r' });
  });
});

describe('issue 24: explain', () => {
  it('shows the globs and the reason with their lines in the local policy', () => {
    const r = spec.explain(v01Files(withFixtures({ [URL]: FACTORY })), 'policy.onboarding', {
      controlRepo: target.controlRepo,
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.rows.map((row) => [row.path, row.value])).toEqual([
      [`policy.onboarding.secretScan.${URL}.fixtures`, FACTORY.fixtures],
      [`policy.onboarding.secretScan.${URL}.reason`, FACTORY.reason],
    ]);
    for (const row of r.rows) {
      expect(row.origin).toMatchObject({ file: '.factory/policies/local.yaml', line: expect.any(Number) });
    }
  });
});

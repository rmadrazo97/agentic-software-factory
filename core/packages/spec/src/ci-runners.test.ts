// Draft decision 94: self-hosted CI runner labels the owner declares per repo, `Policy.ciRunners.<repo
// URL>`. Keyed by repo because a repo being onboarded is not an app yet. Validation refuses
// expressions, hosted names and the labels every self-hosted runner has; only the factory's own
// policy declares them (a pack policy is refused, and the combine floor drops its entries); explain
// shows the labels and the reason with their lines.
import { ciRunnerLabelProblem, ciRunnerLabelsFor, type PolicySpec } from '@asf/api';
import { describe, expect, it } from 'vitest';
import { stringify } from 'yaml';
import { BUILT_IN_POLICY, combine } from './combine/table.js';
import { loadWithPack, spec, validateFactory } from './loader.js';
import { CI_RUNNER_RULE, subsetRow } from './subset-table.js';
import { filesOf } from './testing/tree-files.js';
import type { V01Docs } from './testing/v01.js';
import { v01Files } from './testing/v01.js';

const target = { commit: 'c'.repeat(40), controlRepo: { owner: 'octocat', name: 'control' } };
const URL = 'https://github.com/rmadrazo97/agentic-software-factory';
const FACTORY = {
  labels: ['asf-ci'],
  reason: "one disposable Lima VM per job on the owner's Mac (docs/ci-local-runner.md)",
};

const withRunners =
  (ciRunners: Record<string, unknown>) =>
  (d: V01Docs): void => {
    (d.policy.spec as Record<string, unknown>).ciRunners = ciRunners;
  };

describe('decision 94: CI runners through the loader', () => {
  it("accepts this repo's own entry; the effective config carries it, absent stays absent", () => {
    const on = validateFactory(v01Files(withRunners({ [URL]: FACTORY })), target);
    expect(on.problems).toEqual([]);
    expect(on.config?.policy.ciRunners).toEqual({ [URL]: FACTORY });
    const off = validateFactory(v01Files(), target);
    expect(off.problems).toEqual([]);
    expect(off.config?.policy).not.toHaveProperty('ciRunners');
  });

  it.each([
    ['self-hosted'],
    ['Self-Hosted'],
    ['linux'],
    ['X64'],
    ['arm64'],
    ['macos'],
    ['ubuntu-latest'],
    ['macos-15-xlarge'],
    ['Windows-2025'],
  ])('refuses the label %j at validation', (label) => {
    const r = validateFactory(v01Files(withRunners({ [URL]: { labels: ['asf-ci', label], reason: 'x' } })), target);
    expect(r.config).toBeNull();
    expect(r.problems.map((p) => p.rule)).toEqual([CI_RUNNER_RULE]);
    expect(r.problems[0]?.message).toContain(JSON.stringify(label));
    expect(r.problems[0]?.line).toBeGreaterThan(0);
  });

  it('refuses the same label twice in another case', () => {
    const r = validateFactory(v01Files(withRunners({ [URL]: { labels: ['asf-ci', 'ASF-CI'], reason: 'x' } })), target);
    expect(r.problems.map((p) => p.rule)).toEqual([CI_RUNNER_RULE]);
  });

  it.each([
    // biome-ignore lint/suspicious/noTemplateCurlyInString: a GitHub Actions expression, not a template
    ['an expression', { labels: ['${{ vars.R }}'], reason: 'x' }],
    ['a space', { labels: ['asf ci'], reason: 'x' }],
    ['an empty label', { labels: [''], reason: 'x' }],
    ['no labels', { labels: [], reason: 'x' }],
    ['no reason', { labels: ['asf-ci'] }],
    ['an empty reason', { labels: ['asf-ci'], reason: '' }],
    ['a reason on two lines', { labels: ['asf-ci'], reason: 'a\nb' }],
    ['a label given as a string', { labels: 'asf-ci', reason: 'x' }],
    ['an unknown key', { labels: ['asf-ci'], reason: 'x', group: 'big' }],
  ])('refuses %s', (_name, entry) => {
    const r = validateFactory(v01Files(withRunners({ [URL]: entry })), target);
    expect(r.config).toBeNull();
    expect(r.problems.length).toBeGreaterThan(0);
  });

  it('refuses a key that is not a GitHub repo URL, and the same repo twice', () => {
    for (const key of ['github.com/a/b', 'https://gitlab.com/a/b', 'https://github.com/a/b/c']) {
      expect(validateFactory(v01Files(withRunners({ [key]: FACTORY })), target).config, key).toBeNull();
    }
    const twice = validateFactory(
      v01Files(withRunners({ [URL]: FACTORY, [URL.replace('rmadrazo97', 'RMadrazo97')]: structuredClone(FACTORY) })),
      target,
    );
    expect(twice.problems.map((p) => p.rule)).toEqual([CI_RUNNER_RULE]);
  });

  it('refuses two local policies naming the same repo (case-insensitively)', () => {
    const files = v01Files(
      (d) => {
        withRunners({ [URL]: FACTORY })(d);
        d.factory.spec.policies = ['local', 'extra'];
      },
      {
        '.factory/policies/extra.yaml': stringify({
          apiVersion: 'asf.dev/v1alpha1',
          kind: 'Policy',
          metadata: { name: 'extra' },
          spec: { ciRunners: { [URL.toUpperCase().replace('HTTPS://GITHUB.COM', 'https://github.com')]: FACTORY } },
        }),
      },
    );
    const r = validateFactory(files, target);
    expect(r.config).toBeNull();
    const dup = r.problems.filter((p) => p.rule === CI_RUNNER_RULE);
    expect(dup.map((p) => p.file)).toEqual(['.factory/policies/extra.yaml']);
    expect(dup[0]?.message).toContain('.factory/policies/local.yaml');
  });

  it('a listed core pack policy cannot declare runners (the floor drops them)', () => {
    const files = v01Files((d) => {
      d.factory.spec.policies = ['local', 'core:baseline'];
    });
    const r = loadWithPack({
      files,
      ...target,
      packPolicies: new Map([['baseline', { ciRunners: { [URL]: FACTORY } }]]),
    });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.config.policy).not.toHaveProperty('ciRunners');
  });

  it('a pack repo policy that declares runners is refused', () => {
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
        spec: { ciRunners: { [URL]: FACTORY } },
      }),
    });
    const r = validateFactory(files, target);
    expect(r.problems.map((p) => `${p.file} ${p.rule}`)).toEqual(['policies/baseline.yaml unsupported-in-v0.1']);
    expect(r.problems[0]?.message).toContain('self-hosted CI runners');
  });

  it('the block is enforced', () => {
    expect(subsetRow('policy:spec.ciRunners')?.class).toBe('enforced');
    expect(subsetRow('policy:spec.ciRunners.*.labels')?.class).toBe('enforced');
    expect(subsetRow('policy:spec.ciRunners.*.reason')?.class).toBe('enforced');
  });
});

describe('decision 94: runners in the combine table', () => {
  const p = (labels: string[], reason = 'r'): PolicySpec => ({ ciRunners: { [URL]: { labels, reason } } });
  const of = (local: PolicySpec[], packs: PolicySpec[] = []) =>
    combine({ builtIn: BUILT_IN_POLICY, local, packs }).ciRunners?.[URL];

  it('local policies intersect their labels and keep the first reason; nothing left drops the entry', () => {
    expect(of([p(['a', 'b'], 'first'), p(['b', 'c'], 'second')])).toEqual({ labels: ['b'], reason: 'first' });
    expect(of([p(['a']), p(['c'])])).toBeUndefined();
  });

  it('a pack policy never adds or widens runners', () => {
    expect(of([], [p(['a'])])).toBeUndefined();
    expect(of([p(['a'])], [p(['a', 'b'])])).toEqual({ labels: ['a'], reason: 'r' });
  });
});

describe('decision 94: explain', () => {
  it('shows the labels and the reason with their lines in the local policy', () => {
    const r = spec.explain(v01Files(withRunners({ [URL]: FACTORY })), 'policy.ciRunners', {
      controlRepo: target.controlRepo,
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.rows.map((row) => [row.path, row.value])).toEqual([
      [`policy.ciRunners.${URL}.labels`, FACTORY.labels],
      [`policy.ciRunners.${URL}.reason`, FACTORY.reason],
    ]);
    for (const row of r.rows) {
      expect(row.origin).toMatchObject({ file: '.factory/policies/local.yaml', line: expect.any(Number) });
    }
  });
});

describe('decision 94: the api helpers', () => {
  it('ciRunnerLabelProblem allows a custom label and refuses the rest', () => {
    expect(ciRunnerLabelProblem('asf-ci')).toBeNull();
    expect(ciRunnerLabelProblem('my.box_2')).toBeNull();
    expect(ciRunnerLabelProblem('self-hosted')).not.toBeNull();
    expect(ciRunnerLabelProblem('ubuntu-24.04-arm')).not.toBeNull();
    // biome-ignore lint/suspicious/noTemplateCurlyInString: a GitHub Actions expression, not a template
    expect(ciRunnerLabelProblem('${{ x }}')).not.toBeNull();
  });

  it('ciRunnerLabelsFor matches the repo case-insensitively and returns sorted lower-case labels', () => {
    const declared = { [URL]: { labels: ['Zeta', 'asf-ci'], reason: 'r' } };
    expect(ciRunnerLabelsFor(declared, { owner: 'RMadrazo97', name: 'Agentic-Software-Factory' })).toEqual([
      'asf-ci',
      'zeta',
    ]);
    expect(ciRunnerLabelsFor(declared, { owner: 'rmadrazo97', name: 'other' })).toEqual([]);
    expect(ciRunnerLabelsFor(undefined, { owner: 'rmadrazo97', name: 'agentic-software-factory' })).toEqual([]);
  });
});

// Decision 75: per-repo opt-out of required reviews, `apps.<name>.reviews`. `required` by default;
// `optional` only by the factory's own policy (a person's merged pull request). A pack policy
// cannot relax reviews: the combine floor drops its `reviews` unless the base sets one, and then it
// can only narrow it; a pack repo's policy that says `optional` is refused outright. Onboarding
// records a mark the service read on the new repo.
import type { PolicySpec } from '@asf/api';
import { describe, expect, it } from 'vitest';
import { stringify } from 'yaml';
import { BUILT_IN_POLICY, combine } from './combine/table.js';
import { loadWithPack, validateFactory } from './loader.js';
import { subsetRow } from './subset-table.js';
import { filesOf } from './testing/tree-files.js';
import type { V01Docs } from './testing/v01.js';
import { v01Files } from './testing/v01.js';

const target = { commit: 'c'.repeat(40), controlRepo: { owner: 'octocat', name: 'control' } };

/** The v0.1 fixture's app (the first one listed). */
function appOf(d: V01Docs): string {
  const name = Object.keys(d.factory.spec.apps ?? {})[0];
  if (!name) throw new Error('fixture has no app');
  return name;
}

const withReviews =
  (reviews?: string) =>
  (d: V01Docs): void => {
    const app = appOf(d);
    const apps = (d.policy.spec.apps ?? {}) as Record<string, Record<string, unknown>>;
    apps[app] = { ...(apps[app] ?? { triggers: ['request'] }), ...(reviews ? { reviews } : {}) };
    d.policy.spec.apps = apps as never;
  };

const reviewsOf = (local: PolicySpec[], packs: PolicySpec[] = []) =>
  combine({ builtIn: BUILT_IN_POLICY, local, packs }).apps?.shop?.reviews;

const gate = (reviews?: 'required' | 'optional'): PolicySpec => ({
  apps: { shop: { triggers: ['request'], ...(reviews ? { reviews } : {}) } },
});

describe('decision 75: reviews in the combine table', () => {
  it('unset is unset (read required); the local policy marks optional; required wins over optional', () => {
    expect(reviewsOf([gate()])).toBeUndefined();
    expect(reviewsOf([gate('optional')])).toBe('optional');
    expect(reviewsOf([gate('optional'), gate('required')])).toBe('required');
    expect(reviewsOf([gate('optional'), gate()])).toBe('optional');
  });

  it('a pack cannot relax reviews: dropped when the base sets none, and narrows otherwise', () => {
    expect(reviewsOf([gate()], [gate('optional')])).toBeUndefined();
    expect(reviewsOf([gate('required')], [gate('optional')])).toBe('required');
    expect(reviewsOf([gate('optional')], [gate('optional')])).toBe('optional');
    expect(reviewsOf([gate('optional')], [gate('required')])).toBe('required');
  });
});

describe('decision 75: reviews through the loader', () => {
  it('validate accepts the mark on the local policy; the effective config carries optional only', () => {
    const on = validateFactory(v01Files(withReviews('optional')), target);
    expect(on.problems).toEqual([]);
    const app = Object.keys(on.config?.apps ?? {})[0] as string;
    expect(on.config?.policy.apps[app]?.reviews).toBe('optional');
    const req = validateFactory(v01Files(withReviews('required')), target);
    expect(req.problems).toEqual([]);
    expect(req.config?.policy.apps[app]).not.toHaveProperty('reviews');
    const unset = validateFactory(v01Files(withReviews()), target);
    expect(unset.config?.policy.apps[app]).not.toHaveProperty('reviews');
  });

  it('a value other than the two is refused by the schema', () => {
    const bad = validateFactory(v01Files(withReviews('off')), target);
    expect(bad.problems.length).toBeGreaterThan(0);
    expect(bad.config).toBeNull();
  });

  it('a listed core pack policy cannot mark a repo optional', () => {
    let app = '';
    const files = v01Files((d) => {
      app = appOf(d);
      withReviews()(d);
      d.factory.spec.policies = ['local', 'core:baseline'];
    });
    const r = loadWithPack({
      files,
      ...target,
      packPolicies: new Map([['baseline', { apps: { [app]: { reviews: 'optional' } } }]]),
    });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.config.policy.apps[app]).not.toHaveProperty('reviews');
  });

  it('a pack repo policy that says optional is refused; required is accepted', () => {
    const pack = (reviews: string) =>
      filesOf({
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
          spec: { apps: { shop: { reviews } } },
        }),
      });
    const on = validateFactory(pack('optional'), target);
    expect(on.problems.map((p) => `${p.file} ${p.rule}`)).toEqual(['policies/baseline.yaml unsupported-in-v0.1']);
    expect(on.problems[0]?.message).toContain('pack policy');
    expect(validateFactory(pack('required'), target).problems).toEqual([]);
  });

  it('the reviews leaf is enforced', () => {
    expect(subsetRow('policy:spec.apps.*.reviews')?.class).toBe('enforced');
  });
});

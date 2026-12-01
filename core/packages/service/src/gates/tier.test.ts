// One test per tier rule (plan §12 "Tier", §14 WP-14 acceptance; invariants 12 and 16; D3).
import type { EffectiveConfig } from '@asf/api';
import { describe, expect, it } from 'vitest';
import { effectiveConfig } from '../review/testing/context.js';
import { createGates } from './gates.js';
import { chooseTier, coverageFact, neverAutoMergeHits, routeTierReason, stricterTier, type TierInput } from './tier.js';

const repo = { owner: 'owner', name: 'app' };
const config = effectiveConfig(repo, 'a'.repeat(40));
const GREEN = [
  { name: 'ci/test', status: 'success' },
  { name: 'factory/verify', status: 'success' },
];

function input(over: Partial<TierInput> = {}): TierInput {
  return {
    app: 'my-app',
    pr: { files: ['src/export.ts'], additions: 10, deletions: 2 },
    checks: GREEN,
    config,
    diffTruncated: false,
    ...over,
  };
}

function withPolicy(p: Partial<EffectiveConfig['policy']>): EffectiveConfig {
  return { ...config, policy: { ...config.policy, ...p } };
}

describe('chooseTier', () => {
  it('approve-merge when every condition holds', () => {
    expect(chooseTier(input())).toEqual({ tier: 'approve-merge', reasons: [] });
  });

  it('no Policy: full review (no-policy)', () => {
    expect(chooseTier(input({ config: null }))).toEqual({ tier: 'full-review', reasons: ['no-policy'] });
  });

  it('no approve-merge tier in the Policy: full review', () => {
    expect(chooseTier(input({ config: withPolicy({ approveMerge: null }) })).reasons).toEqual([
      'no-approve-merge-tier',
    ]);
  });

  it('more lines than maxLines: full review; exactly maxLines is within', () => {
    expect(chooseTier(input({ pr: { files: ['a.ts'], additions: 150, deletions: 51 } })).reasons).toEqual([
      'too-many-lines',
    ]);
    expect(chooseTier(input({ pr: { files: ['a.ts'], additions: 150, deletions: 50 } })).tier).toBe('approve-merge');
  });

  it('a required status that is missing: full review', () => {
    expect(chooseTier(input({ checks: [{ name: 'ci/test', status: 'success' }] })).reasons).toEqual([
      'required-status-missing',
    ]);
  });

  it('a required status that is not green: full review (pending, failure and neutral alike)', () => {
    for (const status of ['pending', 'failure', 'neutral']) {
      const checks = [
        { name: 'ci/test', status: 'success' },
        { name: 'factory/verify', status },
      ];
      expect(chooseTier(input({ checks })).reasons).toEqual(['required-status-not-green']);
    }
  });

  it('no checks at all: full review; factory/verify alone is not a check', () => {
    const noRequire = withPolicy({ approveMerge: { maxLines: 200, require: [] } });
    expect(chooseTier(input({ checks: [], config: noRequire })).reasons).toEqual(['no-checks']);
    expect(chooseTier(input({ checks: [{ name: 'factory/verify', status: 'success' }] })).reasons).toEqual([
      'no-checks',
    ]);
  });

  it('a never-auto-merge path: full review (one per class)', () => {
    for (const path of [
      'AGENTS.md',
      'skills/review/SKILL.md',
      '.claude/settings.json',
      'Dockerfile',
      '.npmrc',
      'package.json',
      'pnpm-lock.yaml',
    ]) {
      const d = chooseTier(input({ pr: { files: ['src/a.ts', path], additions: 1, deletions: 0 } }));
      expect(d, path).toEqual({ tier: 'full-review', reasons: ['never-auto-merge-path'] });
    }
  });

  it('an always-human path: full review', () => {
    for (const path of ['.factory/factory.yaml', '.github/workflows/ci.yml', 'CODEOWNERS']) {
      expect(neverAutoMergeHits([path]), path).toHaveLength(1);
      expect(chooseTier(input({ pr: { files: [path], additions: 1, deletions: 0 } })).reasons).toContain(
        'never-auto-merge-path',
      );
    }
  });

  it('an area capped at full review: full review, only for its apps', () => {
    const areas = [{ apps: ['my-app'], paths: ['src/billing/**'], maxTier: 'full-review' as const }];
    const pr = { files: ['src/billing/charge.ts'], additions: 1, deletions: 0 };
    expect(chooseTier(input({ pr, config: withPolicy({ areas }) })).reasons).toEqual(['area-cap']);
    expect(chooseTier(input({ app: 'other', pr, config: withPolicy({ areas }) })).tier).toBe('approve-merge');
    const open = [{ apps: null, paths: ['src/billing/**'], maxTier: 'approve-merge' as const }];
    expect(chooseTier(input({ pr, config: withPolicy({ areas: open }) })).tier).toBe('approve-merge');
  });

  it('a truncated diff: full review', () => {
    expect(chooseTier(input({ diffTruncated: true })).reasons).toEqual(['diff-truncated']);
  });

  it('missing data gives full review (invariant 16)', () => {
    expect(chooseTier(input({ pr: null })).reasons).toEqual(['data-unavailable']);
    expect(chooseTier(input({ checks: null })).reasons).toEqual(['data-unavailable']);
    expect(chooseTier(input({ checks: [...GREEN, { name: 'x', status: 'weird' }] })).reasons).toEqual([
      'data-unavailable',
    ]);
    expect(chooseTier(input({ pr: { files: [], additions: 5, deletions: 0 } })).reasons).toEqual(['data-unavailable']);
    expect(chooseTier(input({ pr: { files: ['../x'], additions: 1, deletions: 0 } })).reasons).toEqual([
      'data-unavailable',
    ]);
    expect(chooseTier(input({ pr: { files: ['a'], additions: Number.NaN, deletions: 0 } })).reasons).toEqual([
      'data-unavailable',
    ]);
  });

  it('lists every reason that applies, in the fixed order', () => {
    const d = chooseTier(
      input({ pr: { files: ['package.json'], additions: 500, deletions: 0 }, checks: [], diffTruncated: true }),
    );
    expect(d.reasons).toEqual([
      'too-many-lines',
      'required-status-missing',
      'no-checks',
      'never-auto-merge-path',
      'diff-truncated',
    ]);
  });
});

describe('v0.3 route tiers (plan-v0.3 §3.2, §3.4)', () => {
  it('a Program run is full review (program), though every other condition holds', () => {
    expect(chooseTier(input({ route: 'program' }))).toEqual({ tier: 'full-review', reasons: ['program'] });
  });

  it('an onboarding pull request is full review (onboarding), though every other condition holds', () => {
    expect(chooseTier(input({ route: 'onboard' }))).toEqual({ tier: 'full-review', reasons: ['onboarding'] });
  });

  it('a route reason joins the others, in the fixed order (route reasons last), and survives no-policy', () => {
    expect(chooseTier(input({ route: 'program', checks: [] })).reasons).toEqual([
      'required-status-missing',
      'no-checks',
      'program',
    ]);
    expect(chooseTier(input({ route: 'onboard', config: null }))).toEqual({
      tier: 'full-review',
      reasons: ['no-policy', 'onboarding'],
    });
  });

  it('the other routes, and none, leave the tier to the Policy', () => {
    for (const route of ['direct', 'brief', 'spec', null, undefined] as const) {
      expect(routeTierReason(route)).toBeNull();
      expect(chooseTier(input({ route }))).toEqual({ tier: 'approve-merge', reasons: [] });
    }
  });

  it('a looser second decision cannot lower a forced full review', () => {
    const forced = chooseTier(input({ route: 'program' }));
    expect(stricterTier([forced, chooseTier(input())])).toEqual({ tier: 'full-review', reasons: ['program'] });
  });
});

describe('stricterTier', () => {
  it('full review wins and reasons are merged', () => {
    const a = chooseTier(input());
    const b = chooseTier(input({ diffTruncated: true }));
    expect(stricterTier([a, b])).toEqual({ tier: 'full-review', reasons: ['diff-truncated'] });
    expect(stricterTier([a, a])).toEqual({ tier: 'approve-merge', reasons: [] });
    expect(stricterTier([])).toEqual({ tier: 'full-review', reasons: ['no-policy'] });
  });
});

describe('coverage (decision 44 as D3)', () => {
  it('is unknown unless CI posts a coverage status', () => {
    expect(coverageFact(GREEN)).toEqual({ status: 'unknown', name: null });
    expect(coverageFact(null)).toEqual({ status: 'unknown', name: null });
  });
  it('reads a coverage status, worst first, and never changes the tier', () => {
    const checks = [...GREEN, { name: 'codecov/patch', status: 'failure' }, { name: 'coverage', status: 'success' }];
    expect(coverageFact(checks)).toEqual({ status: 'failure', name: 'codecov/patch' });
    expect(chooseTier(input({ checks })).tier).toBe('approve-merge');
  });
});

describe('Gates.tier', () => {
  it('is the same pure function', () => {
    const gates = createGates({} as never);
    const pr = {
      number: 1,
      title: 'ASF-1: x',
      headRef: 'factory/ASF-1-r',
      headSha: 'b'.repeat(40),
      baseSha: 'a'.repeat(40),
      state: 'open' as const,
      draft: false,
      authorId: 9,
      files: ['src/a.ts'],
      additions: 1,
      deletions: 1,
      mergeable: true,
    };
    expect(gates.tier({ app: 'my-app', pr, checks: GREEN, config, diffTruncated: false }).tier).toBe('approve-merge');
    expect(gates.tier({ app: 'my-app', pr, checks: [], config, diffTruncated: false }).tier).toBe('full-review');
  });
});

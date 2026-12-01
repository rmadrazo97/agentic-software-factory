// Decision 68's pure rules: the switch, the lowest tier, the branch's reviews and every refusal.
// One case per reason; every case starts from facts that merge and changes one.
import { AUTO_MERGE_REFUSALS, CODE_HEALTH_STATUS, type EffectiveConfig } from '@asf/api';
import type { BranchRules, Review } from '@asf/seams';
import { describe, expect, it } from 'vitest';
import {
  AUTO_MERGE_PROTECTED_PATHS,
  type AutoMergeFacts,
  autoMergeRefusals,
  autoMergeSwitch,
  isLowestTier,
  protectedPathHits,
  reviewsMet,
} from './auto-merge.js';

const HEAD = 'a'.repeat(40);
const OTHER = 'b'.repeat(40);
const OWNER = 1001;
const APP_BOT = 9;
const OPEN: BranchRules = {
  requiresPR: true,
  approvals: 0,
  codeOwnerReview: false,
  appCanBypass: false,
  requiredChecks: [],
};

function config(mode?: string): EffectiveConfig {
  return {
    policy: { autoMerge: { apps: null, paths: ['docs/**'], maxLines: 50, require: [], ...(mode ? { mode } : {}) } },
  } as unknown as EffectiveConfig;
}

function review(id: number, authorId: number, state: Review['state'], commitSha = HEAD): Review {
  return { id, authorId, state, commitSha, body: '' };
}

function facts(over: Partial<AutoMergeFacts> = {}): AutoMergeFacts {
  return {
    run: { tier: 'approve-merge', wouldAutoMerge: true, autoMergeBlockers: [], headSha: HEAD },
    report: { would: true, blockers: [] },
    checkedSha: HEAD,
    ci: [{ name: 'ci/test', status: 'success' }],
    all: [
      { name: 'ci/test', status: 'success' },
      { name: CODE_HEALTH_STATUS, status: 'success' },
      { name: 'factory/verify', status: 'success' },
    ],
    files: ['docs/guide.md'],
    prAuthorId: APP_BOT,
    rules: OPEN,
    reviews: [],
    codeOwnerIds: new Set([OWNER]),
    now: { headSha: HEAD, mergeable: true, state: 'open' },
    killed: false,
    ...over,
  };
}

describe('decision 68: the switch', () => {
  it('is off by default, on only when every judging Policy says low-risk', () => {
    expect(autoMergeSwitch([config()])).toBe(false);
    expect(autoMergeSwitch([config('report-only')])).toBe(false);
    expect(autoMergeSwitch([config('low-risk')])).toBe(true);
    expect(autoMergeSwitch([config('low-risk'), config('low-risk')])).toBe(true);
    // The merge base's Policy off, or unreadable: off.
    expect(autoMergeSwitch([config('low-risk'), config()])).toBe(false);
    expect(autoMergeSwitch([config('low-risk'), null])).toBe(false);
    expect(autoMergeSwitch([])).toBe(false);
    // No auto-merge tier at all, or a value nobody defined: off.
    expect(autoMergeSwitch([{ policy: { autoMerge: null } } as unknown as EffectiveConfig])).toBe(false);
    expect(autoMergeSwitch([config('on')])).toBe(false);
  });

  it('a candidate is approve-merge and would at the tier; anything else stays report-only', () => {
    expect(isLowestTier({ tier: 'approve-merge', wouldAutoMerge: true, autoMergeBlockers: [] })).toBe(true);
    expect(isLowestTier({ tier: 'full-review', wouldAutoMerge: true, autoMergeBlockers: [] })).toBe(false);
    expect(isLowestTier({ tier: 'approve-merge', wouldAutoMerge: false, autoMergeBlockers: ['no-owner'] })).toBe(false);
    expect(isLowestTier({ tier: 'approve-merge', wouldAutoMerge: null, autoMergeBlockers: null })).toBe(false);
    expect(isLowestTier({ tier: null, wouldAutoMerge: true, autoMergeBlockers: [] })).toBe(false);
  });

  it('the factory, its CI, its owners and every never-auto-merge class are protected paths', () => {
    expect(AUTO_MERGE_PROTECTED_PATHS).toEqual(['.factory/**', '.github/**', 'CODEOWNERS', 'docs/CODEOWNERS']);
    expect(
      protectedPathHits([
        '.factory/policies/local.yaml',
        '.github/workflows/ci.yml',
        'CODEOWNERS',
        'docs/CODEOWNERS',
        '.Factory/policies/local.yaml',
        'docs/AGENTS.md',
        'package.json',
        'docs/guide.md',
      ]),
    ).toEqual([
      '.factory/policies/local.yaml',
      '.github/workflows/ci.yml',
      'CODEOWNERS',
      'docs/CODEOWNERS',
      '.Factory/policies/local.yaml',
      'docs/AGENTS.md',
      'package.json',
    ]);
  });
});

describe('decision 68: the branch rules on the head', () => {
  const met = (rules: Partial<BranchRules>, reviews: Review[]) =>
    reviewsMet({
      rules: { ...OPEN, ...rules },
      reviews,
      headSha: HEAD,
      prAuthorId: APP_BOT,
      codeOwnerIds: new Set([OWNER]),
    });

  it('no approval required: met unless a change is requested', () => {
    expect(met({}, [])).toBe(true);
    expect(met({}, [review(1, 77, 'changes_requested')])).toBe(false);
    // A later approval by the same person lifts their request.
    expect(met({}, [review(1, 77, 'changes_requested'), review(2, 77, 'approved')])).toBe(true);
    // A comment changes nothing.
    expect(met({}, [review(1, 77, 'changes_requested'), review(2, 77, 'commented')])).toBe(false);
  });

  it('approvals count distinct people on this head, never the author', () => {
    expect(met({ approvals: 1 }, [])).toBe(false);
    expect(met({ approvals: 1 }, [review(1, 77, 'approved', OTHER)])).toBe(false);
    expect(met({ approvals: 1 }, [review(1, APP_BOT, 'approved')])).toBe(false);
    expect(met({ approvals: 1 }, [review(1, 77, 'approved')])).toBe(true);
    expect(met({ approvals: 2 }, [review(1, 77, 'approved'), review(2, 77, 'approved')])).toBe(false);
    expect(met({ approvals: 2 }, [review(1, 77, 'approved'), review(2, 78, 'approved')])).toBe(true);
  });

  it("code-owner review needs a code owner's approval of the head (§11: the configured owner)", () => {
    expect(met({ approvals: 1, codeOwnerReview: true }, [review(1, 77, 'approved')])).toBe(false);
    expect(met({ approvals: 1, codeOwnerReview: true }, [review(1, OWNER, 'approved')])).toBe(true);
    expect(met({ approvals: 0, codeOwnerReview: true }, [])).toBe(false);
  });
});

describe('decision 68: every refusal', () => {
  it('facts that pass merge', () => {
    expect(autoMergeRefusals(facts())).toEqual([]);
  });

  const cases: [string, Partial<AutoMergeFacts>, string[]][] = [
    [
      'a blocker in the fresh report (no-owner)',
      { report: { would: false, blockers: ['no-owner'] } },
      ['report-blocked'],
    ],
    [
      'a blocker in the fresh report (non-member)',
      { report: { would: false, blockers: ['non-member'] } },
      ['report-blocked'],
    ],
    [
      'a blocker in the fresh report (below-ship)',
      { report: { would: false, blockers: ['below-ship'] } },
      ['report-blocked'],
    ],
    ['a "no" with no reason', { report: { would: false, blockers: [] } }, ['report-blocked']],
    [
      'a higher tier',
      { run: { tier: 'full-review', wouldAutoMerge: false, autoMergeBlockers: ['not-approve-merge'], headSha: HEAD } },
      ['not-lowest-tier'],
    ],
    ['CI red', { ci: [{ name: 'ci/test', status: 'failure' }] }, ['checks-not-green']],
    ['CI pending', { ci: [{ name: 'ci/test', status: 'pending' }] }, ['checks-not-green']],
    ['no CI at all', { ci: [] }, ['checks-not-green']],
    ['CI unreadable', { ci: null }, ['checks-not-green', 'data-unavailable']],
    ['code-health missing', { all: [{ name: 'ci/test', status: 'success' }] }, ['code-health-not-green']],
    ['code-health neutral', { all: [{ name: CODE_HEALTH_STATUS, status: 'neutral' }] }, ['code-health-not-green']],
    [
      'code-health twice, one red',
      {
        all: [
          { name: CODE_HEALTH_STATUS, status: 'success' },
          { name: CODE_HEALTH_STATUS, status: 'failure' },
        ],
      },
      ['code-health-not-green'],
    ],
    ['checks unreadable', { all: null }, ['code-health-not-green', 'data-unavailable']],
    ['the switch in the change', { files: ['.factory/policies/local.yaml'] }, ['protected-path']],
    ['CODEOWNERS in the change', { files: ['docs/a.md', 'CODEOWNERS'] }, ['protected-path']],
    ['an approval required', { rules: { ...OPEN, approvals: 1 } }, ['reviews-required']],
    ['a code-owner review required', { rules: { ...OPEN, codeOwnerReview: true } }, ['reviews-required']],
    ['changes requested', { reviews: [review(1, 77, 'changes_requested')] }, ['reviews-required']],
    ['reviews unreadable', { reviews: null }, ['reviews-required', 'data-unavailable']],
    ['rules unreadable', { rules: null }, ['reviews-required', 'branch-rules']],
    ['the App can bypass', { rules: { ...OPEN, appCanBypass: true } }, ['reviews-required', 'branch-rules']],
    ['bypass unknown', { rules: { ...OPEN, appCanBypass: null } }, ['reviews-required', 'branch-rules']],
    ['the head moved after the checks', { now: { headSha: OTHER, mergeable: true, state: 'open' } }, ['head-moved']],
    [
      'the stored head is not the checked one',
      { run: { tier: 'approve-merge', wouldAutoMerge: true, autoMergeBlockers: [], headSha: OTHER } },
      ['head-moved'],
    ],
    ['the head unreadable', { now: null }, ['head-moved', 'data-unavailable']],
    ['not mergeable', { now: { headSha: HEAD, mergeable: false, state: 'open' } }, ['not-mergeable']],
    ['mergeable unknown', { now: { headSha: HEAD, mergeable: null, state: 'open' } }, ['not-mergeable']],
    ['closed', { now: { headSha: HEAD, mergeable: true, state: 'closed' } }, ['not-mergeable']],
    ['paused, killed or app killed', { killed: true }, ['killed']],
    ['the kill state unreadable', { killed: null }, ['killed']],
  ];

  it.each(cases)('%s', (_label, over, want) => {
    const got = autoMergeRefusals(facts(over));
    expect(got).toEqual(AUTO_MERGE_REFUSALS.filter((r) => want.includes(r)));
  });

  it('several reasons at once are each listed once, in order', () => {
    const got = autoMergeRefusals(
      facts({
        report: { would: false, blockers: ['no-owner'] },
        killed: true,
        files: ['.github/x.yml'],
        now: { headSha: OTHER, mergeable: false, state: 'open' },
      }),
    );
    expect(got).toEqual(
      ['report-blocked', 'protected-path', 'head-moved', 'killed', 'not-mergeable'].sort(
        (a, b) => AUTO_MERGE_REFUSALS.indexOf(a as never) - AUTO_MERGE_REFUSALS.indexOf(b as never),
      ),
    );
  });
});

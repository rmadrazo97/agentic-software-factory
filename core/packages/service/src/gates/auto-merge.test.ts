// Decision 68's pure rules: the switch, the lowest tier, the branch's reviews and every refusal.
// One case per reason; every case starts from facts that merge and changes one. Decision 75: the
// facts that merge are on a repo marked review-optional with the relaxed rules §11 accepts there.
import { AUTO_MERGE_REFUSALS, CODE_HEALTH_STATUS, type EffectiveConfig } from '@asf/api';
import type { BranchRules, Review } from '@asf/seams';
import { PULL_FILES_MAX } from '@asf/seams';
import { describe, expect, it } from 'vitest';
import {
  AUTO_MERGE_PROTECTED_PATHS,
  type AutoMergeFacts,
  autoMergeRefusals,
  autoMergeSwitch,
  isLowestTier,
  protectedPathHits,
  relaxedRulesHold,
  reviewsMet,
  reviewsOptional,
} from './auto-merge.js';
import { ownerPathTouchedOf, touchesOwnerPath } from './codeowners.js';

const HEAD = 'a'.repeat(40);
const OTHER = 'b'.repeat(40);
const OWNER = 1001;
const APP_BOT = 9;
/** Decision 75: a review-optional repo's rules (no review; checks, force-push and deletion kept). */
const OPEN: BranchRules = {
  requiresPR: true,
  approvals: 0,
  codeOwnerReview: false,
  appCanBypass: false,
  requiredChecks: ['ci/test'],
  blocksForcePush: true,
  blocksDeletion: true,
};

/** Decision 75: the control repo's config-only CODEOWNERS, as `review/auto-merge.ts` reads it. */
const CONFIG_ONLY_TOUCHES = (files: string[]) =>
  touchesOwnerPath('/.factory/ @octo\n/.github/ @octo\n/CODEOWNERS @octo\n', 'octo', files);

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
    reviewsOptional: true,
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

describe('decision 75: review-optional repos', () => {
  const marked = (reviews?: string, app = 'shop') =>
    ({
      policy: { apps: { [app]: { triggers: ['request'], ...(reviews ? { reviews } : {}) } } },
    }) as unknown as EffectiveConfig;

  it('a repo is review-optional only when every judging Policy marks it', () => {
    expect(reviewsOptional([marked('optional')], 'shop')).toBe(true);
    expect(reviewsOptional([marked('optional'), marked('optional')], 'shop')).toBe(true);
    expect(reviewsOptional([marked()], 'shop')).toBe(false);
    expect(reviewsOptional([marked('required')], 'shop')).toBe(false);
    expect(reviewsOptional([marked('optional'), marked()], 'shop')).toBe(false);
    expect(reviewsOptional([marked('optional'), null], 'shop')).toBe(false);
    expect(reviewsOptional([marked('optional', 'other')], 'shop')).toBe(false);
  });

  it('a level-1 app (`untested`) is never review-optional, so auto-merge and /approve never ship it', () => {
    const untested = {
      policy: { apps: { shop: { triggers: ['request'], reviews: 'optional', untested: true } } },
    } as unknown as EffectiveConfig;
    expect(reviewsOptional([untested], 'shop')).toBe(false);
    expect(reviewsOptional([marked('optional'), untested], 'shop')).toBe(false);
    expect(reviewsOptional([marked('yes')], 'shop')).toBe(false);
    expect(reviewsOptional([], 'shop')).toBe(false);
  });

  it('the relaxed rules keep a pull request, status checks, and force-push and deletion blocks', () => {
    expect(relaxedRulesHold(OPEN)).toBe(true);
    expect(relaxedRulesHold({ ...OPEN, requiresPR: false })).toBe(false);
    expect(relaxedRulesHold({ ...OPEN, requiredChecks: [] })).toBe(false);
    expect(relaxedRulesHold({ ...OPEN, requiredChecks: null })).toBe(false);
    expect(relaxedRulesHold({ ...OPEN, blocksForcePush: false })).toBe(false);
    expect(relaxedRulesHold({ ...OPEN, blocksDeletion: undefined })).toBe(false);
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

  it('a dismissed review neither approves nor requests, and an earlier one does not come back', () => {
    expect(met({}, [review(1, 77, 'dismissed')])).toBe(true);
    expect(met({ approvals: 1 }, [review(1, 77, 'dismissed')])).toBe(false);
    expect(met({ approvals: 1 }, [review(1, 77, 'approved'), review(2, 77, 'dismissed')])).toBe(false);
    expect(met({}, [review(1, 77, 'changes_requested'), review(2, 77, 'dismissed')])).toBe(true);
    expect(met({}, [review(1, 77, 'changes_requested'), review(2, 78, 'dismissed')])).toBe(false);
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
    // Decision 75 (review of #250): with code-owner review on a marked repo, GitHub asks the owner
    // only for a path CODEOWNERS gives them; at 0 approvals the rest merges on green checks.
    [
      "code-owner review, a change outside the owner's paths",
      { rules: { ...OPEN, codeOwnerReview: true }, files: ['src/x'], ownerPathTouched: CONFIG_ONLY_TOUCHES(['src/x']) },
      [],
    ],
    [
      'code-owner review, a change to .factory/x',
      {
        rules: { ...OPEN, codeOwnerReview: true },
        files: ['.factory/x'],
        ownerPathTouched: CONFIG_ONLY_TOUCHES(['.factory/x']),
      },
      ['protected-path', 'reviews-required'],
    ],
    [
      'code-owner review, an owner path, the owner approved',
      {
        rules: { ...OPEN, codeOwnerReview: true },
        ownerPathTouched: true,
        reviews: [review(1, OWNER, 'approved')],
      },
      [],
    ],
    [
      'code-owner review, CODEOWNERS or the files unreadable',
      { rules: { ...OPEN, codeOwnerReview: true }, ownerPathTouched: null },
      ['reviews-required', 'data-unavailable'],
    ],
    [
      'not marked: an untouched owner path does not relax the review',
      { reviewsOptional: false, rules: { ...OPEN, approvals: 1, codeOwnerReview: true }, ownerPathTouched: false },
      ['reviews-required'],
    ],
    ['changes requested', { reviews: [review(1, 77, 'changes_requested')] }, ['reviews-required']],
    ['reviews unreadable', { reviews: null }, ['reviews-required', 'data-unavailable']],
    ['rules unreadable', { rules: null }, ['reviews-required', 'branch-rules']],
    ['the App can bypass', { rules: { ...OPEN, appCanBypass: true } }, ['reviews-required', 'branch-rules']],
    ['bypass unknown', { rules: { ...OPEN, appCanBypass: null } }, ['reviews-required', 'branch-rules']],
    // Decision 75: an unmarked repo stays report-only, whatever its rules.
    ['the repo not marked review-optional', { reviewsOptional: false }, ['reviews-required']],
    [
      'not marked, standard rules',
      { reviewsOptional: false, rules: { ...OPEN, approvals: 1, codeOwnerReview: true } },
      ['reviews-required'],
    ],
    // A marked repo keeps §11's other guards.
    ['marked, no pull request required', { rules: { ...OPEN, requiresPR: false } }, ['branch-rules']],
    ['marked, no required status check', { rules: { ...OPEN, requiredChecks: [] } }, ['branch-rules']],
    ['marked, required checks unknown', { rules: { ...OPEN, requiredChecks: null } }, ['branch-rules']],
    ['marked, force-push allowed', { rules: { ...OPEN, blocksForcePush: false } }, ['branch-rules']],
    ['marked, deletion not said', { rules: { ...OPEN, blocksDeletion: null } }, ['branch-rules']],
    [
      'marked, the forge says nothing of force-push or deletion',
      { rules: { ...OPEN, blocksForcePush: undefined, blocksDeletion: undefined } },
      ['branch-rules'],
    ],
    [
      'marked, but the ruleset still wants the owner',
      { rules: { ...OPEN, approvals: 1, codeOwnerReview: true } },
      ['reviews-required'],
    ],
    [
      'marked, reviews kept: the relaxed guards are not asked',
      { rules: { ...OPEN, approvals: 1, codeOwnerReview: true, requiredChecks: [], blocksDeletion: false } },
      ['reviews-required'],
    ],
    [
      'marked, one approval but no code-owner review: relaxed, so the guards are asked',
      { rules: { ...OPEN, approvals: 1, requiredChecks: [] } },
      ['reviews-required', 'branch-rules'],
    ],
    // Issue #35: a ruleset at a count of 0 that keeps "approval of the most recent reviewable push"
    // reads as one approval (forge-github `mapBranchRules`): no approval yet, so no merge attempt.
    [
      'marked, count 0 but the last-push approval kept (read as one approval), none given',
      { rules: { ...OPEN, approvals: 1 } },
      ['reviews-required'],
    ],
    [
      'marked, count 0 but the last-push approval kept, approved on the head by someone else',
      { rules: { ...OPEN, approvals: 1 }, reviews: [review(1, 77, 'approved')] },
      [],
    ],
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

describe('cooldown-exception at merge (VS-3, inv-86)', () => {
  it('a written exception refuses the merge even on a review-optional repo with a clean report', () => {
    expect(autoMergeRefusals(facts())).toEqual([]);
    expect(autoMergeRefusals(facts({ cooldownVersion: null }))).toEqual([]);
    expect(autoMergeRefusals(facts({ cooldownVersion: '1.3.1' }))).toEqual(['report-blocked']);
  });

  it('a stored report carrying the blocker leaves the run out of the lowest tier', () => {
    const run = {
      tier: 'approve-merge' as const,
      wouldAutoMerge: false,
      autoMergeBlockers: ['cooldown-exception' as const],
      headSha: HEAD,
    };
    expect(autoMergeRefusals(facts({ run }))).toEqual(expect.arrayContaining(['not-lowest-tier']));
  });
});

describe('decision 75: ownerPathTouchedOf, the merge-time fact (fails closed)', () => {
  const CO = { text: '/.factory/ @octo\n/.github/ @octo\n/CODEOWNERS @octo\n' };
  it('reads the files against CODEOWNERS; unknown is null', () => {
    expect(ownerPathTouchedOf(CO, 'octo', ['src/x'], false)).toBe(false);
    expect(ownerPathTouchedOf(CO, 'octo', ['.factory/x'], false)).toBe(true);
    expect(ownerPathTouchedOf(null, 'octo', ['src/x'], false)).toBeNull();
    expect(ownerPathTouchedOf(CO, 'octo', ['src/x'], true)).toBeNull();
  });
  it("a file list at GitHub's listing cap may be cut: null, so the merge is refused", () => {
    const capped = Array.from({ length: PULL_FILES_MAX }, (_, i) => `src/f${i}.ts`);
    expect(ownerPathTouchedOf(CO, 'octo', capped, false)).toBeNull();
    expect(ownerPathTouchedOf(CO, 'octo', capped.slice(1), false)).toBe(false);
    expect(
      autoMergeRefusals(
        facts({
          rules: { ...OPEN, codeOwnerReview: true },
          files: capped,
          ownerPathTouched: ownerPathTouchedOf(CO, 'octo', capped, false),
        }),
      ),
    ).toEqual(['reviews-required', 'data-unavailable']);
  });
});

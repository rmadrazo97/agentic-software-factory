// Autonomy AU-3, AU-5 and AU-6's pure rules: the fix budget, the agent-reviewed switch and its
// refusals, and the check-weakening scan. Each case starts from facts that pass and changes one.
import { CODE_HEALTH_STATUS, type EffectiveConfig, isCheckConfigPath, type LogEntryInput } from '@asf/api';
import type { BranchRules } from '@asf/seams';
import { describe, expect, it } from 'vitest';
import { acceptedByOwnerOrRule } from '../review/auto-merge.js';
import { fixBudget, fixCountsOf, fixFits, MAX_FIX_STEPS_PER_BUDGET } from '../review/rules.js';
import {
  type AgentReviewedFacts,
  type AutoMergeFacts,
  autoMergeModeOf,
  autoMergeRefusals,
  autoMergeSwitch,
  autoMergeSwitchView,
} from './auto-merge.js';
import { CHECK_WEAKENING_HITS_MAX, checkWeakeningHits, weakeningTierReasons } from './check-weakening.js';

const HEAD = 'a'.repeat(40);
const OPEN: BranchRules = {
  requiresPR: true,
  approvals: 0,
  codeOwnerReview: false,
  appCanBypass: false,
  requiredChecks: ['ci/test'],
  blocksForcePush: true,
  blocksDeletion: true,
};

function config(mode?: string): EffectiveConfig {
  return {
    apps: { 'my-app': { repo: { owner: 'o', name: 'r' } } },
    policy: {
      apps: { 'my-app': { triggers: ['request'] } },
      autoMerge: { apps: null, paths: ['docs/**'], maxLines: 50, require: [], ...(mode ? { mode } : {}) },
    },
  } as unknown as EffectiveConfig;
}

const AGENT_OK: AgentReviewedFacts = { approvedHead: true, weakened: false, verifyPassed: true, accepted: true };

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
    prAuthorId: 9,
    reviewsOptional: true,
    rules: OPEN,
    reviews: [],
    codeOwnerIds: new Set([1001]),
    now: { headSha: HEAD, mergeable: true, state: 'open' },
    killed: false,
    agentReviewed: AGENT_OK,
    ...over,
  };
}

describe('AU-5: the agent-reviewed switch', () => {
  it('absent or report-only: off, as before; low-risk keeps its meaning', () => {
    expect(autoMergeModeOf([config()])).toBeNull();
    expect(autoMergeModeOf([config('report-only')])).toBeNull();
    expect(autoMergeModeOf([config('low-risk')])).toBe('low-risk');
    expect(autoMergeSwitch([config('low-risk')])).toBe(true);
  });

  it('agent-reviewed turns it on; the stricter mode wins across the judging Policies', () => {
    expect(autoMergeModeOf([config('agent-reviewed')])).toBe('agent-reviewed');
    expect(autoMergeModeOf([config('low-risk'), config('agent-reviewed')])).toBe('agent-reviewed');
    expect(autoMergeModeOf([config('agent-reviewed'), config('low-risk')])).toBe('agent-reviewed');
    expect(autoMergeSwitch([config('agent-reviewed')])).toBe(true);
  });

  it('one judging Policy off or unreadable keeps it off (fail closed)', () => {
    expect(autoMergeModeOf([config('agent-reviewed'), config()])).toBeNull();
    expect(autoMergeModeOf([config('agent-reviewed'), null])).toBeNull();
    expect(autoMergeModeOf([])).toBeNull();
    expect(autoMergeModeOf([config('agent')])).toBeNull();
  });

  it('status and the digest show the mode in force', () => {
    expect(autoMergeSwitchView(config('agent-reviewed')).mode).toBe('agent-reviewed');
    expect(autoMergeSwitchView(config('low-risk')).mode).toBe('low-risk');
    expect(autoMergeSwitchView(config()).mode).toBe('report-only');
  });
});

describe('AU-5: the agent-reviewed refusals (§4)', () => {
  it('facts that pass merge', () => {
    expect(autoMergeRefusals(facts())).toEqual([]);
  });

  it('low-risk facts (no agent facts) are judged as before', () => {
    expect(autoMergeRefusals(facts({ agentReviewed: undefined }))).toEqual([]);
  });

  it('the agent did not approve the checked head: agent-review-missing', () => {
    expect(autoMergeRefusals(facts({ agentReviewed: { ...AGENT_OK, approvedHead: false } }))).toEqual([
      'agent-review-missing',
    ]);
  });

  it('a check-weakening flag: check-weakening', () => {
    expect(autoMergeRefusals(facts({ agentReviewed: { ...AGENT_OK, weakened: true } }))).toEqual(['check-weakening']);
  });

  it('factory/verify not passed: checks-not-green', () => {
    expect(autoMergeRefusals(facts({ agentReviewed: { ...AGENT_OK, verifyPassed: false } }))).toEqual([
      'checks-not-green',
    ]);
  });

  it('not accepted by the owner or a rule: not-accepted', () => {
    expect(autoMergeRefusals(facts({ agentReviewed: { ...AGENT_OK, accepted: false } }))).toEqual(['not-accepted']);
  });

  it.each(['approvedHead', 'weakened', 'verifyPassed', 'accepted'] as const)(
    'an unreadable %s refuses with data-unavailable too',
    (k) => {
      const r = autoMergeRefusals(facts({ agentReviewed: { ...AGENT_OK, [k]: null } }));
      expect(r).toContain('data-unavailable');
      expect(r.length).toBe(2);
    },
  );

  it('an always-human or never-auto-merge path still refuses protected-path', () => {
    for (const f of ['.github/workflows/ci.yml', '.factory/policy.yaml', 'CODEOWNERS', 'AGENTS.md']) {
      expect(autoMergeRefusals(facts({ files: [f] })), f).toContain('protected-path');
    }
  });

  it('a run not in the lowest tier (over maxLines, full review) still refuses not-lowest-tier', () => {
    expect(
      autoMergeRefusals(
        facts({ run: { tier: 'full-review', wouldAutoMerge: false, autoMergeBlockers: [], headSha: HEAD } }),
      ),
    ).toContain('not-lowest-tier');
  });

  it('acceptance: the owner’s accepted brief only (an event item or another acceptor is not)', () => {
    expect(acceptedByOwnerOrRule({ status: 'accepted', acceptedBy: 1001 }, 1001)).toBe(true);
    expect(acceptedByOwnerOrRule({ status: 'accepted', acceptedBy: 4242 }, 1001)).toBe(false);
    expect(acceptedByOwnerOrRule({ status: 'accepted', acceptedBy: null }, 1001)).toBe(false);
    expect(acceptedByOwnerOrRule({ status: 'draft', acceptedBy: 1001 }, 1001)).toBe(false);
    expect(acceptedByOwnerOrRule(null, 1001)).toBe(false);
  });
});

describe('AU-3: the fix budget', () => {
  const row = (event: 'fix.started' | 'fix.lost', cause?: 'checks' | 'review') =>
    ({
      workItemId: 'i',
      runId: 'r',
      stepId: null,
      reason: null,
      actor: 'service',
      event,
      data: event === 'fix.started' ? { cause, fixSteps: 1 } : { fixSteps: 0 },
      decision: 'ok',
    }) as LogEntryInput;

  it('absent switches: the shared budget of two (v0.1)', () => {
    const b = fixBudget({});
    expect(b).toEqual({ kind: 'shared', max: 2 });
    expect(fixFits(b, 'review', 1, { checks: 1, review: 0 })).toBe(true);
    expect(fixFits(b, 'review', 2, { checks: 2, review: 0 })).toBe(false);
    expect(fixFits(b, 'checks', 2, { checks: 0, review: 2 })).toBe(false);
  });

  it('fixSteps: one budget per cause', () => {
    const b = fixBudget({ fixSteps: 3 });
    expect(b).toEqual({ kind: 'split', checks: 3, review: 3, followUp: false });
    expect(fixFits(b, 'review', 5, { checks: 3, review: 2 })).toBe(true);
    expect(fixFits(b, 'checks', 5, { checks: 3, review: 2 })).toBe(false);
  });

  it('followUpOnExhausted alone splits with the default of two', () => {
    expect(fixBudget({ followUpOnExhausted: true })).toEqual({ kind: 'split', checks: 2, review: 2, followUp: true });
  });

  it('a value the schema should have refused reads as no fix step (fail closed)', () => {
    expect(MAX_FIX_STEPS_PER_BUDGET).toBe(5);
    for (const n of [6, -1, 1.5, Number.NaN]) {
      expect(fixBudget({ fixSteps: n }), String(n)).toMatchObject({ checks: 0, review: 0 });
    }
  });

  it('counts per cause from the log; a lost fix is not counted', () => {
    expect(fixCountsOf([row('fix.started', 'checks'), row('fix.started', 'review'), row('fix.lost')])).toEqual({
      checks: 1,
      review: 0,
    });
    expect(fixCountsOf([row('fix.started', 'review'), row('fix.started', 'review')])).toEqual({ checks: 0, review: 2 });
  });
});

describe('AU-6: the check-weakening scan', () => {
  const diffOf = (path: string, lines: string[], deleted = false) =>
    [
      `diff --git a/${path} b/${path}`,
      ...(deleted ? ['deleted file mode 100644'] : []),
      `--- a/${path}`,
      `+++ ${deleted ? '/dev/null' : `b/${path}`}`,
      '@@ -1 +1 @@',
      ...lines,
    ].join('\n');

  it('the real case: a toolchain pin and a shared CI script', () => {
    const hits = checkWeakeningHits({ files: ['rust-toolchain.toml', 'scripts/ci-rust.sh', 'src/lib.rs'], diff: '' });
    expect(hits).toEqual([
      { kind: 'check-config', path: 'rust-toolchain.toml' },
      { kind: 'check-config', path: 'scripts/ci-rust.sh' },
    ]);
    expect(weakeningTierReasons(hits)).toEqual(['check-weakening']);
  });

  it.each([
    'rust-toolchain',
    'rust-toolchain.toml',
    'clippy.toml',
    '.clippy.toml',
    'rustfmt.toml',
    '.nvmrc',
    'biome.json',
    '.eslintrc.json',
    'eslint.config.js',
    'tsconfig.json',
    'vitest.config.ts',
    'Makefile',
    '.github/workflows/ci.yml',
    'scripts/check.sh',
    'scripts/lint.sh',
    'scripts/test-all.sh',
  ])('%s is check configuration', (p) => {
    expect(isCheckConfigPath(p)).toBe(true);
  });

  it.each(['src/lib.rs', 'docs/guide.md', 'README.md', 'src/scripts/ci.ts'])('%s is not', (p) => {
    expect(isCheckConfigPath(p)).toBe(false);
  });

  it.each([
    ['src/lib.rs', '+#[allow(clippy::unwrap_used)]', 'rust-allow'],
    ['src/lib.rs', '+    #[ignore]', 'rust-ignore'],
    ['src/a.ts', '+// eslint-disable-next-line no-console', 'eslint-disable'],
    ['src/a.ts', '+// @ts-ignore', 'ts-ignore'],
    ['src/a.ts', '+// biome-ignore lint/suspicious/noExplicitAny: x', 'biome-ignore'],
    ['src/a.test.ts', "+it.skip('works', () => {})", 'test-skip'],
    ['tests/test_a.py', '+@pytest.mark.skip(reason="flaky")', 'pytest-skip'],
  ])('a new suppression on an added line: %s %s', (path, line, name) => {
    const hits = checkWeakeningHits({ files: [path], diff: diffOf(path, [line]) });
    expect(hits).toContainEqual({ kind: 'suppression', path, detail: name });
  });

  it('a removed or unchanged suppression is not flagged', () => {
    const diff = diffOf('src/a.ts', ['-// eslint-disable-next-line', ' // @ts-ignore']);
    expect(checkWeakeningHits({ files: ['src/a.ts'], diff })).toEqual([]);
  });

  it('a deleted test file is flagged; a deleted source file is not', () => {
    const diff = [diffOf('src/a.test.ts', ['-it(1)'], true), diffOf('src/old.ts', ['-x'], true)].join('\n');
    expect(checkWeakeningHits({ files: ['src/a.test.ts', 'src/old.ts'], diff })).toEqual([
      { kind: 'deleted-test', path: 'src/a.test.ts' },
    ]);
  });

  it('a change outside the app root is flagged', () => {
    expect(checkWeakeningHits({ files: ['apps/b/x.ts'], diff: '', outside: ['apps/b/x.ts'] })).toEqual([
      { kind: 'outside-app', path: 'apps/b/x.ts' },
    ]);
  });

  it('an anchored pattern matches inside an app root (relative paths)', () => {
    expect(
      checkWeakeningHits({ files: ['apps/a/scripts/ci-rust.sh'], appFiles: ['scripts/ci-rust.sh'], diff: '' }),
    ).toEqual([{ kind: 'check-config', path: 'apps/a/scripts/ci-rust.sh' }]);
  });

  it('an ordinary change has no hit and adds no reason', () => {
    const hits = checkWeakeningHits({ files: ['src/a.ts'], diff: diffOf('src/a.ts', ['+export const x = 1;']) });
    expect(hits).toEqual([]);
    expect(weakeningTierReasons(hits)).toEqual([]);
  });

  it('keeps at most the cap of hits, one per path and pattern', () => {
    const lines = Array.from({ length: 500 }, (_, i) => `+// eslint-disable-line ${i}`);
    const files = Array.from({ length: 300 }, (_, i) => `f${i}.ts`);
    const diff = files.map((f) => diffOf(f, lines.slice(0, 2))).join('\n');
    const hits = checkWeakeningHits({ files, diff });
    expect(hits.length).toBe(CHECK_WEAKENING_HITS_MAX);
  });
});

// "Would auto-merge" (plan-v0.5 3.6): one test per blocker, inv-42 (a model can raise a change to
// more review, never lower it), inv-46's built-in coverage rule, and the dependency-manifest rule.
import { CHECK_STATUSES, NEVER_AUTO_MERGE_PATHS, VERIFY_STATUS_CONTEXT } from '@asf/api';
import { describe, expect, it } from 'vitest';
import { type AutoMergeInput, autoMergeReport, dependencyManifestHits, namedStatus } from './automerge.js';
import {
  AUTO_MERGE_BLOCKERS,
  AUTO_MERGE_MODE,
  type AutoMergeBlocker,
  CODE_HEALTH_STATUS,
  DEPENDENCY_MANIFEST_PATHS,
  DIFF_COVERAGE_STATUS,
} from './proposed-contract.js';

const GREEN = [
  { name: 'ci/test', status: 'success' },
  { name: CODE_HEALTH_STATUS, status: 'success' },
  { name: DIFF_COVERAGE_STATUS, status: 'success' },
  { name: VERIFY_STATUS_CONTEXT, status: 'success' },
];

/** A docs change, all green, under an `autoMerge` block for `docs/**`: would auto-merge. */
function facts(over: Partial<AutoMergeInput> = {}): AutoMergeInput {
  return {
    app: 'web',
    pr: { files: ['docs/guide.md'], additions: 10, deletions: 2 },
    checks: GREEN,
    config: {
      policy: {
        autoMerge: { apps: ['web'], paths: ['docs/**'], maxLines: 50, require: ['ci/test', CODE_HEALTH_STATUS] },
      },
    },
    diffTruncated: false,
    tier: { tier: 'approve-merge', reasons: [] },
    origin: 'person',
    isRun: true,
    ...over,
  };
}

function withCheck(name: string, status: string | null) {
  const rest = GREEN.filter((c) => c.name !== name);
  return status === null ? rest : [...rest, { name, status }];
}

describe('autoMergeReport', () => {
  it('(az) a green docs change would auto-merge', () => {
    expect(autoMergeReport(facts())).toEqual({ would: true, blockers: [] });
    expect(AUTO_MERGE_MODE).toBe('report-only');
  });

  const cases: [AutoMergeBlocker, Partial<AutoMergeInput>][] = [
    ['no-auto-merge-tier', { config: { policy: { autoMerge: null } } }],
    ['not-approve-merge', { tier: { tier: 'full-review', reasons: ['never-auto-merge-path'] } }],
    ['app-not-listed', { app: 'api' }],
    ['path-outside', { pr: { files: ['docs/a.md', 'src/a.ts'], additions: 1, deletions: 0 } }],
    ['too-many-lines', { pr: { files: ['docs/a.md'], additions: 40, deletions: 11 } }],
    ['required-status-missing', { checks: withCheck('ci/test', null) }],
    ['required-status-not-green', { checks: withCheck(CODE_HEALTH_STATUS, 'failure') }],
    ['verify-not-pass', { checks: withCheck(VERIFY_STATUS_CONTEXT, 'neutral') }],
    ['coverage-unknown', { checks: withCheck(DIFF_COVERAGE_STATUS, null) }],
    ['coverage-red', { checks: withCheck(DIFF_COVERAGE_STATUS, 'failure') }],
    ['agent-raised', { origin: 'agent' }],
    ['not-a-run', { isRun: false }],
    ['diff-truncated', { diffTruncated: true }],
    ['data-unavailable', { checks: null }],
  ];

  it.each(cases)('%s', (blocker, over) => {
    const r = autoMergeReport(facts(over));
    expect(r.would).toBe(false);
    expect(r.blockers).toContain(blocker);
  });

  it('dependency-manifest: package.json or a lockfile under autoMerge.paths ["**"] (inv-42)', () => {
    const config = { policy: { autoMerge: { apps: null, paths: ['**'], maxLines: 500, require: [] } } };
    for (const file of ['package.json', 'pnpm-lock.yaml', 'apps/web/package.json', 'go.sum', 'requirements-dev.txt']) {
      const r = autoMergeReport(facts({ config, pr: { files: ['src/a.ts', file], additions: 3, deletions: 1 } }));
      expect(r).toEqual({ would: false, blockers: ['dependency-manifest'] });
    }
    expect(autoMergeReport(facts({ config, pr: { files: ['src/a.ts'], additions: 3, deletions: 1 } })).would).toBe(
      true,
    );
  });

  it('the manifest list is the never-auto-merge class, so the two cannot drift', () => {
    expect(DEPENDENCY_MANIFEST_PATHS).toBe(NEVER_AUTO_MERGE_PATHS['dependency-manifest']);
    expect(dependencyManifestHits(['a/Cargo.lock', 'docs/package.json.md', 'x.gemspec'])).toEqual([
      'a/Cargo.lock',
      'x.gemspec',
    ]);
  });

  // v0.8's three (`non-member`, `no-owner`, `below-ship`) are the service's own (`gates/launch-blockers.ts`,
  // its tests and `review/automerge.test.ts`): they read the tracker, CODEOWNERS and levels, not a diff.
  it('every blocker of the contract has a case here, or is added by the service', () => {
    // v0.8 agentic defence: `cooldown-exception` is the service's too (`gates/automerge.ts`, inv-86).
    const service = ['non-member', 'no-owner', 'below-ship', 'cooldown-exception'];
    expect(new Set([...cases.map(([b]) => b), 'dependency-manifest', ...service])).toEqual(
      new Set(AUTO_MERGE_BLOCKERS),
    );
  });

  it('lists every blocker that applies, in contract order', () => {
    const r = autoMergeReport(
      facts({
        origin: 'agent',
        isRun: false,
        diffTruncated: true,
        checks: [],
        tier: { tier: 'full-review', reasons: ['no-checks'] },
      }),
    );
    expect(r.blockers).toEqual([
      'not-approve-merge',
      'required-status-missing',
      'verify-not-pass',
      'coverage-unknown',
      'agent-raised',
      'not-a-run',
      'diff-truncated',
    ]);
  });

  it('(bb) AGENTS.md under autoMerge.paths ["**"]: full review from the tier, not-approve-merge here', () => {
    const config = { policy: { autoMerge: { apps: ['web'], paths: ['**'], maxLines: 50, require: [] } } };
    const r = autoMergeReport(
      facts({
        config,
        pr: { files: ['AGENTS.md'], additions: 1, deletions: 0 },
        tier: { tier: 'full-review', reasons: ['never-auto-merge-path'] },
      }),
    );
    expect(r).toEqual({ would: false, blockers: ['not-approve-merge'] });
  });

  it('apps omitted (null) is every app, as the spec reads it', () => {
    const config = { policy: { autoMerge: { apps: null, paths: ['docs/**'], maxLines: 50, require: [] } } };
    expect(autoMergeReport(facts({ config, app: 'anything' })).would).toBe(true);
  });

  it.each([
    ['no config', { config: null }],
    ['no pull request', { pr: null }],
    ['an unsafe path', { pr: { files: ['../etc/passwd'], additions: 1, deletions: 0 } }],
    ['lines but no files', { pr: { files: [], additions: 3, deletions: 0 } }],
    ['a negative count', { pr: { files: ['docs/a.md'], additions: -5, deletions: 6 } }],
    ['an unknown status', { checks: withCheck('ci/test', 'skipped') }],
    [
      'a bad policy',
      { config: { policy: { autoMerge: { apps: null, paths: ['**'], maxLines: Number.NaN, require: [] } } } },
    ],
  ] as [string, Partial<AutoMergeInput>][])('missing or bad facts block: %s', (_n, over) => {
    expect(autoMergeReport(facts(over)).blockers).toContain('data-unavailable');
  });
});

describe('inv-46: a change no test ran is never "would auto-merge" (built in, listed in require or not)', () => {
  it.each([null, 'pending', 'neutral', 'failure', 'garbage'])('diff-coverage %s blocks', (status) => {
    const r = autoMergeReport(facts({ checks: withCheck(DIFF_COVERAGE_STATUS, status) }));
    expect(r.would).toBe(false);
    expect(r.blockers).toContain(status === null ? 'coverage-unknown' : 'coverage-red');
  });

  it('a clash (two diff-coverage entries) is green only if both are', () => {
    const checks = [...GREEN, { name: DIFF_COVERAGE_STATUS, status: 'failure' }];
    expect(autoMergeReport(facts({ checks })).blockers).toContain('coverage-red');
    expect(
      namedStatus(
        [
          { name: 'a', status: 'success' },
          { name: 'a', status: 'success' },
        ],
        'a',
      ),
    ).toBe('green');
  });
});

describe('inv-42: a model can raise a change to more review, never lower it', () => {
  const VERIFY_OUTCOMES = [null, 'success', ...CHECK_STATUSES.filter((s) => s !== 'success'), 'garbage'] as const;

  /** Fixed facts to sweep over: every combination of a few flags that block or not. */
  function* factSets(): Generator<Partial<AutoMergeInput>> {
    for (const tier of ['approve-merge', 'full-review'] as const)
      for (const coverage of [null, 'success', 'failure'] as const)
        for (const health of [null, 'success', 'failure'] as const)
          for (const origin of ['person', 'agent'] as const)
            for (const file of ['docs/a.md', 'src/a.ts', 'package.json']) {
              let checks = withCheck(DIFF_COVERAGE_STATUS, coverage);
              checks = checks.filter((c) => c.name !== CODE_HEALTH_STATUS);
              if (health) checks.push({ name: CODE_HEALTH_STATUS, status: health });
              yield {
                tier: { tier, reasons: tier === 'full-review' ? ['no-checks'] : [] },
                origin,
                checks,
                pr: { files: [file], additions: 1, deletions: 1 },
              };
            }
  }

  it('for fixed facts, every verify outcome gives a blocker set that holds the "pass" set', () => {
    let n = 0;
    for (const f of factSets()) {
      const base = f.checks ?? [];
      const at = (v: (typeof VERIFY_OUTCOMES)[number]) =>
        autoMergeReport(
          facts({
            ...f,
            checks:
              v === null
                ? base.filter((c) => c.name !== VERIFY_STATUS_CONTEXT)
                : [...base.filter((c) => c.name !== VERIFY_STATUS_CONTEXT), { name: VERIFY_STATUS_CONTEXT, status: v }],
          }),
        );
      const pass = new Set(at('success').blockers);
      for (const v of VERIFY_OUTCOMES) {
        const r = at(v);
        for (const b of pass) expect(r.blockers).toContain(b);
        if (v !== 'success') expect(r.would).toBe(false);
        n++;
      }
    }
    expect(n).toBeGreaterThan(300);
  });

  it('a full-review tier is never reported as would, whatever the statuses say', () => {
    for (const f of factSets()) {
      if (f.tier?.tier !== 'full-review') continue;
      expect(autoMergeReport(facts(f)).would).toBe(false);
    }
  });

  it('a green status outside require (a vendor approval) removes no blocker', () => {
    const extra = [
      { name: 'vendor/ai-review', status: 'success' },
      { name: 'factory/review-slot', status: 'success' },
      { name: 'coverage', status: 'success' },
    ];
    for (const f of factSets()) {
      const before = autoMergeReport(facts(f)).blockers;
      const after = autoMergeReport(facts({ ...f, checks: [...(f.checks ?? []), ...extra] })).blockers;
      expect(after).toEqual(before);
    }
  });

  it('a missing verify status blocks', () => {
    expect(autoMergeReport(facts({ checks: withCheck(VERIFY_STATUS_CONTEXT, null) })).blockers).toEqual([
      'verify-not-pass',
    ]);
  });
});

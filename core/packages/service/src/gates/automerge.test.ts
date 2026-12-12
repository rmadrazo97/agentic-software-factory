// V5-7 (plan-v0.5 3.4 to 3.6): `Gates.autoMergeReport` and the tier under the v0.5 gates. One test
// per blocker through the service's Gates; inv-42 (a model can raise a change to more review,
// never lower it) over the tier and the report together; inv-45 (red or absent `code-health` is
// full review); inv-46 (diff coverage is built in). Pure: no store, no forge.
import {
  AUTO_MERGE_BLOCKERS,
  type AutoMergeBlocker,
  CODE_HEALTH_STATUS,
  DIFF_COVERAGE_STATUS,
  type EffectiveAutoMerge,
  type EffectiveConfig,
  type ItemOrigin,
  TIER_REASONS,
  VERIFY_STATUS_CONTEXT,
} from '@asf/api';
import type { Pr } from '@asf/seams';
import { describe, expect, it } from 'vitest';
import type { AutoMergeReport, AutoMergeReportInput, People, TierDecision } from '../context.js';
import { joinReports, reportAutoMerge, withCooldownException } from './automerge.js';
import { createGates, type GatesDeps } from './gates.js';
import { addBlockers, itemBlockers, withNoOwner } from './launch-blockers.js';
import { chooseTier } from './tier.js';

// Only `ciCheck` reads the dependencies; the report and the tier are pure.
const gates = createGates({} as GatesDeps);
/** A requester who holds Ship now (`People.stepStart`). */
const SHIP: { people: People } = {
  people: {
    levelOf: async () => ({ kind: 'level', level: 'ship' }),
    authorize: async () => ({ ok: false, rule: 'level-unreadable' }),
    stepStart: async () => ({ go: true, level: 'ship' }),
  },
};

const APP = 'web';
const DOCS_AUTO: EffectiveAutoMerge = { apps: [APP], paths: ['docs/**'], maxLines: 50, require: ['ci/test'] };

function config(policy: Partial<EffectiveConfig['policy']> = {}): EffectiveConfig {
  return {
    commit: 'c'.repeat(40),
    runner: {
      harness: { type: 'claude-code', version: '2.1.3' },
      model: 'tier/coding-mid',
      maxTurns: 60,
      timeoutMinutes: 45,
    },
    lane: {
      name: 'development',
      triggers: ['request'],
      agent: 'core:implementer',
      intake: 'core:triage',
      maxOpenPRs: 2,
    },
    attended: null,
    apps: { [APP]: { repo: { owner: 'o', name: 'web' } } },
    policy: {
      decisionDoors: ['cli', 'console'],
      name: 'local',
      apps: { [APP]: { triggers: ['request'] } },
      areas: [],
      approveMerge: { maxLines: 200, require: ['ci/test', VERIFY_STATUS_CONTEXT] },
      autoMerge: DOCS_AUTO,
      ceilings: { maxTurns: 80, timeoutMinutes: 60, maxOpenPRs: 3, models: ['tier/coding-mid'] },
      deny: [],
      ...policy,
    },
    models: { provider: 'anthropic', plan: 'seat', tiers: { 'tier/coding-mid': 'model-x' } },
  };
}

function pr(files: string[], additions = 10, deletions = 2): Pr {
  return {
    number: 7,
    state: 'open',
    draft: false,
    headRef: 'factory/ASF-1-r1',
    headSha: 'a'.repeat(40),
    baseSha: 'b'.repeat(40),
    authorId: 1,
    title: 't',
    files,
    additions,
    deletions,
    mergeable: true,
  } as Pr;
}

type Checks = { name: string; status: string }[];

const GREEN: Checks = [
  { name: 'ci/test', status: 'success' },
  { name: CODE_HEALTH_STATUS, status: 'success' },
  { name: DIFF_COVERAGE_STATUS, status: 'success' },
  { name: VERIFY_STATUS_CONTEXT, status: 'success' },
];

function withCheck(checks: Checks, name: string, status: string | null): Checks {
  const rest = checks.filter((c) => c.name !== name);
  return status === null ? rest : [...rest, { name, status }];
}

const APPROVE: TierDecision = { tier: 'approve-merge', reasons: [] };

/** A green `docs/**` change under an `autoMerge` block for `docs/**`: would auto-merge (az). */
function facts(over: Partial<AutoMergeReportInput> = {}): AutoMergeReportInput {
  return {
    app: APP,
    pr: pr(['docs/guide.md']),
    checks: GREEN,
    config: config(),
    diffTruncated: false,
    tier: APPROVE,
    origin: 'person',
    isRun: true,
    ...over,
  };
}

/** The tier the service would choose for these facts, then the report on it (as `judgeHead`). */
function judge(i: Omit<AutoMergeReportInput, 'tier'>) {
  const tier = chooseTier({
    app: i.app,
    pr: i.pr,
    checks: i.checks,
    config: i.config,
    diffTruncated: i.diffTruncated,
  });
  return { tier, report: gates.autoMergeReport({ ...i, tier }) };
}

describe('Gates.autoMergeReport (3.6)', () => {
  it('(az) a green docs change would auto-merge, and the tier is approve-merge', () => {
    expect(gates.autoMergeReport(facts())).toEqual({ would: true, blockers: [] });
    const { tier, report } = judge(facts());
    expect(tier).toEqual(APPROVE);
    expect(report.would).toBe(true);
  });

  const cases: [AutoMergeBlocker, Partial<AutoMergeReportInput>][] = [
    ['no-auto-merge-tier', { config: config({ autoMerge: null }) }],
    ['not-approve-merge', { tier: { tier: 'full-review', reasons: ['never-auto-merge-path'] } }],
    ['app-not-listed', { app: 'api' }],
    ['path-outside', { pr: pr(['docs/a.md', 'src/a.ts']) }],
    ['too-many-lines', { pr: pr(['docs/a.md'], 40, 11) }],
    ['required-status-missing', { checks: withCheck(GREEN, 'ci/test', null) }],
    ['required-status-not-green', { checks: withCheck(GREEN, 'ci/test', 'failure') }],
    ['verify-not-pass', { checks: withCheck(GREEN, VERIFY_STATUS_CONTEXT, 'failure') }],
    ['coverage-unknown', { checks: withCheck(GREEN, DIFF_COVERAGE_STATUS, null) }],
    ['coverage-red', { checks: withCheck(GREEN, DIFF_COVERAGE_STATUS, 'failure') }],
    [
      'dependency-manifest',
      { config: config({ autoMerge: { ...DOCS_AUTO, paths: ['**'] } }), pr: pr(['package.json']) },
    ],
    ['agent-raised', { origin: 'agent' }],
    ['not-a-run', { isRun: false }],
    ['diff-truncated', { diffTruncated: true }],
    ['data-unavailable', { pr: null }],
  ];

  // v0.8 (V8-6): the blockers `judgeHead` adds after the report, each with its facts; and (VS-3,
  // inv-86) `cooldown-exception`, from the run's written `runs.cooldown_version`.
  const v08Cases: [AutoMergeBlocker, () => Promise<AutoMergeReport>][] = [
    ['cooldown-exception', async () => withCooldownException(gates.autoMergeReport(facts()), '1.3.1')],
    [
      'non-member',
      async () =>
        addBlockers(gates.autoMergeReport(facts()), await itemBlockers(SHIP, { gated: true, trackerId: '7' })),
    ],
    [
      'no-owner',
      async () =>
        withNoOwner(gates.autoMergeReport(facts()), { noOwner: true, reason: 'inactive', lastActivityAt: null }),
    ],
    [
      'below-ship',
      async () =>
        addBlockers(
          gates.autoMergeReport(facts()),
          await itemBlockers(
            { people: { ...SHIP.people, stepStart: async () => ({ go: true, level: 'build' }) } },
            {
              requester: 'p-1',
            },
          ),
        ),
    ],
  ];

  it('covers every blocker once', () => {
    expect([...cases.map(([b]) => b), ...v08Cases.map(([b]) => b)].sort()).toEqual([...AUTO_MERGE_BLOCKERS].sort());
  });

  for (const [blocker, judgeV08] of v08Cases) {
    it(`blocker ${blocker} (v0.8, on a report that would auto-merge)`, async () => {
      const r = await judgeV08();
      expect(r).toEqual({ would: false, blockers: [blocker] });
    });
  }

  for (const [blocker, over] of cases) {
    it(`blocker ${blocker}`, () => {
      const r = gates.autoMergeReport(facts(over));
      expect(r.would).toBe(false);
      expect(r.blockers).toContain(blocker);
      // Blockers are listed once each, in `AUTO_MERGE_BLOCKERS` order.
      expect(r.blockers).toEqual(AUTO_MERGE_BLOCKERS.filter((b) => r.blockers.includes(b)));
    });
  }

  it('unreadable checks or config are data-unavailable, never would', () => {
    expect(gates.autoMergeReport(facts({ checks: null })).blockers).toContain('data-unavailable');
    const noConfig = gates.autoMergeReport(facts({ config: null }));
    expect(noConfig.blockers).toEqual(expect.arrayContaining(['data-unavailable', 'no-auto-merge-tier']));
  });

  it('a config built before v0.5 (no autoMerge field) has no auto-merge tier', () => {
    const old = config();
    delete old.policy.autoMerge;
    expect(gates.autoMergeReport(facts({ config: old })).blockers).toEqual(['no-auto-merge-tier']);
  });

  it('a throw or a malformed result reads as data-unavailable (fail closed)', () => {
    const hostile = facts({ pr: { ...pr(['docs/a.md']), files: null } as unknown as Pr });
    expect(reportAutoMerge(hostile)).toEqual({ would: false, blockers: ['data-unavailable'] });
    expect(joinReports([])).toEqual({ would: false, blockers: ['data-unavailable'] });
    expect(joinReports([{ would: false, blockers: [] }])).toEqual({ would: false, blockers: ['data-unavailable'] });
  });

  it('joins reports the stricter way: a union of blockers, in order', () => {
    const joined = joinReports([
      { would: true, blockers: [] },
      { would: false, blockers: ['coverage-red'] },
      { would: false, blockers: ['app-not-listed', 'coverage-red'] },
    ]);
    expect(joined).toEqual({ would: false, blockers: ['app-not-listed', 'coverage-red'] });
    expect(
      joinReports([
        { would: true, blockers: [] },
        { would: true, blockers: [] },
      ]).would,
    ).toBe(true);
  });

  it('(bb) AGENTS.md under autoMerge.paths ["**"] is full review and not-approve-merge', () => {
    const all = config({ autoMerge: { ...DOCS_AUTO, paths: ['**'] } });
    const { tier, report } = judge(facts({ config: all, pr: pr(['AGENTS.md']) }));
    expect(tier.tier).toBe('full-review');
    expect(report.blockers).toContain('not-approve-merge');
    expect(report.would).toBe(false);
  });

  it('(bb) verify concerns on a green docs change is verify-not-pass', () => {
    const { report } = judge(facts({ checks: withCheck(GREEN, VERIFY_STATUS_CONTEXT, 'failure') }));
    expect(report.blockers).toContain('verify-not-pass');
  });

  it('inv-42: a package.json or lockfile change under paths ["**"] reports dependency-manifest', () => {
    const all = config({ autoMerge: { ...DOCS_AUTO, paths: ['**'] } });
    for (const file of ['package.json', 'pnpm-lock.yaml', 'packages/x/package.json', 'go.sum']) {
      const { tier, report } = judge(facts({ config: all, pr: pr([file]) }));
      expect(report.blockers, file).toContain('dependency-manifest');
      expect(report.would).toBe(false);
      // Amendment 1 (V5-0): the never-auto-merge list holds manifests too, so the tier is full review.
      expect(tier.tier, file).toBe('full-review');
    }
  });
});

describe('inv-42: a model can raise a change to more review, never lower it', () => {
  const VERIFY_OUTCOMES: (string | null)[] = ['success', 'failure', 'neutral', 'pending', null, 'garbage'];
  const fileSets = [['docs/a.md'], ['docs/a.md', 'src/a.ts'], ['package.json'], ['AGENTS.md'], []];
  const statusSets: Checks[] = [
    GREEN,
    withCheck(GREEN, DIFF_COVERAGE_STATUS, null),
    withCheck(GREEN, CODE_HEALTH_STATUS, 'failure'),
    withCheck(GREEN, 'ci/test', 'pending'),
  ];
  const requires = [['ci/test'], ['ci/test', CODE_HEALTH_STATUS], []];
  const origins: ItemOrigin[] = ['person', 'agent'];
  const tierRank = (t: TierDecision) => (t.tier === 'full-review' ? 1 : 0);

  it('for fixed facts, every verify outcome gives a blocker set containing the pass set and no lower tier', () => {
    let sets = 0;
    for (const files of fileSets) {
      for (const base of statusSets) {
        for (const require of requires) {
          for (const origin of origins) {
            for (const truncated of [false, true]) {
              const cfg = config({
                approveMerge: { maxLines: 200, require: ['ci/test', VERIFY_STATUS_CONTEXT, ...require] },
                autoMerge: { ...DOCS_AUTO, require },
              });
              const at = (verify: string | null) =>
                judge(
                  facts({
                    config: cfg,
                    pr: pr(files, files.length, 0),
                    checks: withCheck(base, VERIFY_STATUS_CONTEXT, verify),
                    origin,
                    diffTruncated: truncated,
                  }),
                );
              const pass = at('success');
              for (const v of VERIFY_OUTCOMES) {
                const other = at(v);
                expect(other.report.blockers).toEqual(expect.arrayContaining(pass.report.blockers));
                expect(tierRank(other.tier)).toBeGreaterThanOrEqual(tierRank(pass.tier));
                if (v !== 'success') {
                  expect(other.report.blockers).toContain('verify-not-pass');
                  expect(other.report.would).toBe(false);
                }
              }
              sets += 1;
            }
          }
        }
      }
    }
    expect(sets).toBe(fileSets.length * statusSets.length * requires.length * origins.length * 2);
  });

  it('a green status outside require (a vendor approval, decision 45) removes no blocker', () => {
    const vendor = [{ name: 'vendor/approved', status: 'success' }];
    for (const [, over] of [
      ['coverage', { checks: withCheck(GREEN, DIFF_COVERAGE_STATUS, null) }],
      ['verify', { checks: withCheck(GREEN, VERIFY_STATUS_CONTEXT, 'failure') }],
      ['required', { checks: withCheck(GREEN, 'ci/test', null) }],
    ] as const) {
      const before = gates.autoMergeReport(facts(over));
      const after = gates.autoMergeReport(facts({ checks: [...(over.checks ?? []), ...vendor] }));
      expect(after).toEqual(before);
    }
  });

  it('a missing verify status blocks', () => {
    const r = gates.autoMergeReport(facts({ checks: withCheck(GREEN, VERIFY_STATUS_CONTEXT, null) }));
    expect(r.blockers).toEqual(['verify-not-pass']);
  });

  it('a clash of two verify statuses is green only if both are', () => {
    const clash = [...GREEN, { name: VERIFY_STATUS_CONTEXT, status: 'failure' }];
    expect(gates.autoMergeReport(facts({ checks: clash })).blockers).toContain('verify-not-pass');
  });
});

describe('inv-45: red or absent code-health is full review (v0.1 tier, the name in require)', () => {
  const cfg = config({ approveMerge: { maxLines: 200, require: ['ci/test', CODE_HEALTH_STATUS] } });
  const tierOf = (status: string | null) =>
    chooseTier({
      app: APP,
      pr: pr(['src/a.ts']),
      checks: withCheck(GREEN, CODE_HEALTH_STATUS, status),
      config: cfg,
      diffTruncated: false,
    });

  it('green code-health with the name in require is approve-merge', () => {
    expect(tierOf('success')).toEqual(APPROVE);
  });

  for (const [status, reason] of [
    [null, 'required-status-missing'],
    ['pending', 'required-status-not-green'],
    ['neutral', 'required-status-not-green'],
    ['failure', 'required-status-not-green'],
  ] as const) {
    it(`code-health ${status ?? 'missing'} is full-review (${reason})`, () => {
      const t = tierOf(status);
      expect(t.tier).toBe('full-review');
      expect(t.reasons).toContain(reason);
      // ... and the report says so (exit check: a red code-health shows `required-status-not-green`).
      const r = gates.autoMergeReport(
        facts({
          config: config({
            approveMerge: cfg.policy.approveMerge,
            autoMerge: { ...DOCS_AUTO, require: [CODE_HEALTH_STATUS] },
          }),
          checks: withCheck(GREEN, CODE_HEALTH_STATUS, status),
          tier: t,
        }),
      );
      expect(r.blockers).toEqual(expect.arrayContaining(['not-approve-merge', reason]));
    });
  }

  it('the tier reasons stay v0.1s (v0.5 adds no tier reason)', () => {
    expect(TIER_REASONS).not.toContain('code-health');
  });
});

describe('inv-46: diff coverage is built in (decision 44)', () => {
  for (const [status, blocker] of [
    [null, 'coverage-unknown'],
    ['pending', 'coverage-red'],
    ['neutral', 'coverage-red'],
    ['failure', 'coverage-red'],
    ['nonsense', 'coverage-red'],
  ] as const) {
    it(`diff-coverage ${status ?? 'missing'} is ${blocker}, listed in require or not`, () => {
      for (const require of [[], [DIFF_COVERAGE_STATUS]]) {
        const r = gates.autoMergeReport(
          facts({
            config: config({ autoMerge: { ...DOCS_AUTO, require } }),
            checks: withCheck(GREEN, DIFF_COVERAGE_STATUS, status),
          }),
        );
        expect(r.blockers).toContain(blocker);
        expect(r.would).toBe(false);
      }
    });
  }

  it('it never changes the tier', () => {
    const t = (status: string | null) =>
      chooseTier({
        app: APP,
        pr: pr(['docs/a.md']),
        checks: withCheck(GREEN, DIFF_COVERAGE_STATUS, status),
        config: config(),
        diffTruncated: false,
      });
    expect(t(null)).toEqual(t('success'));
    expect(t('failure')).toEqual(t('success'));
  });
});

describe('cooldown-exception (VS-3, inv-86, decision 76)', () => {
  it('a run with an exception written never would auto-merge; one without is judged as any other', () => {
    const would = gates.autoMergeReport(facts());
    expect(would).toEqual({ would: true, blockers: [] });
    // Decision 76: no blanket blocker on watch fixes; only the written exception adds one.
    expect(withCooldownException(would, null)).toBe(would);
    expect(withCooldownException(would, '1.3.1')).toEqual({ would: false, blockers: ['cooldown-exception'] });
  });

  it('only adds: other blockers stay, in api order, and a reasonless "no" stays unreadable', () => {
    const blocked = gates.autoMergeReport(facts({ origin: 'agent', diffTruncated: true }));
    const r = withCooldownException(blocked, '2.0.0');
    expect(r.would).toBe(false);
    expect(r.blockers).toEqual(
      AUTO_MERGE_BLOCKERS.filter((b) => [...blocked.blockers, 'cooldown-exception'].includes(b)),
    );
    expect(withCooldownException({ would: false, blockers: [] }, '2.0.0')).toEqual({
      would: false,
      blockers: ['data-unavailable', 'cooldown-exception'],
    });
    // Joined with another Policy's report, the blocker survives.
    expect(joinReports([r, gates.autoMergeReport(facts())]).blockers).toContain('cooldown-exception');
  });
});

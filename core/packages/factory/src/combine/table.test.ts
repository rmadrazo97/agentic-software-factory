// plan-ofs WP2b, §10 S4 (combine takes the stricter value): the copied combine table's tests, ported
// from S/combine/table.test.ts. One test per row of the table, unchanged; the floor-rule tests are not
// ported because profile 1 has no pack policies (§5.2, §8.5: packs cannot govern, S3). Then the base
// rule profile 1 uses: the one x-asf policy over the built-in default.
import type { PolicySpec } from '@asf/api';
import {
  EGRESS_ORDER as API_EGRESS_ORDER,
  ISOLATION_ORDER as API_ISOLATION_ORDER,
  OFFICIAL_PACK_PREFIX,
} from '@asf/api';
import { describe, expect, it } from 'vitest';
import { type AsfPolicySpec, BUILT_IN_POLICY, combine, EGRESS_ORDER, ISOLATION_ORDER, meet } from './table.js';

/** Two policies combined by the table, normalised (the legacy `combine({builtIn: {}, local: [a, b]})`). */
const both = (a: AsfPolicySpec, b: AsfPolicySpec) => meet(meet(meet({}, a), b), {});

describe('S4: the combine table: one test per row', () => {
  it('levels.* intersect', () => {
    expect(both({ levels: { ship: ['@a', '@b'], build: ['@x'] } }, { levels: { ship: ['@b', '@c'] } }).levels).toEqual({
      ship: ['@b'],
      build: ['@x'],
    });
  });

  it('areas[].ship and build intersect per path (same area)', () => {
    const area = { paths: ['db/**'] };
    expect(
      both({ areas: [{ ...area, ship: ['@a', '@b'], build: ['@a'] }] }, { areas: [{ ...area, ship: ['@b'] }] }).areas,
    ).toEqual([{ paths: ['db/**'], ship: ['@b'], build: ['@a'] }]);
  });

  it('apps.<name>.triggers, readers and credentials intersect', () => {
    const out = both(
      { apps: { web: { triggers: ['request', 'backlog'], readers: ['api', 'docs'], credentials: ['stripe-test'] } } },
      { apps: { web: { triggers: ['request'], readers: ['api'], credentials: [] }, api: { triggers: ['request'] } } },
    );
    expect(out.apps).toEqual({
      web: { triggers: ['request'], readers: ['api'], credentials: [] },
      api: { triggers: ['request'] },
    });
  });

  it('areas: union of entries; the same entry keeps the most reviewed maxTier', () => {
    const out = both(
      {
        areas: [
          { paths: ['db/**'], maxTier: 'approve-merge' },
          { apps: ['web'], paths: ['ui/**'] },
        ],
      },
      {
        areas: [
          { paths: ['db/**'], maxTier: 'full-review' },
          { paths: ['infra/**'], maxTier: 'full-review' },
        ],
      },
    );
    expect(out.areas).toEqual([
      { paths: ['db/**'], maxTier: 'full-review' },
      { apps: ['web'], paths: ['ui/**'] },
      { paths: ['infra/**'], maxTier: 'full-review' },
    ]);
  });

  it('mergeTiers.*.paths and autoMerge.apps intersect', () => {
    const out = both(
      {
        mergeTiers: {
          autoMerge: { apps: ['web', 'api'], paths: ['docs/**', 'ui/**'] },
          approveMerge: { paths: ['a', 'b'] },
        },
      },
      { mergeTiers: { autoMerge: { apps: ['web'], paths: ['docs/**'] }, approveMerge: { paths: ['b'] } } },
    );
    expect(out.mergeTiers).toEqual({
      autoMerge: { apps: ['web'], paths: ['docs/**'] },
      approveMerge: { paths: ['b'] },
    });
  });

  it('ceilings.tools, models and allowHosts intersect', () => {
    const out = both(
      { ceilings: { tools: ['t1', 't2'], models: ['tier/a', 'tier/b'], allowHosts: ['x.io', 'y.io'] } },
      { ceilings: { tools: ['t2'], models: ['tier/b', 'tier/c'], allowHosts: ['y.io'] } },
    );
    expect(out.ceilings).toEqual({ tools: ['t2'], models: ['tier/b'], allowHosts: ['y.io'] });
  });

  it('packs.allow intersects', () => {
    expect(
      both({ packs: { allow: ['https://a/', 'https://b/'] } }, { packs: { allow: ['https://b/'] } }).packs,
    ).toEqual({ allow: ['https://b/'] });
  });

  it('mergeTiers.*.require union', () => {
    const out = both(
      { mergeTiers: { autoMerge: { require: ['ci'] }, approveMerge: { require: ['factory/verify'] } } },
      { mergeTiers: { autoMerge: { require: ['lint', 'ci'] }, approveMerge: { require: ['ci'] } } },
    );
    expect(out.mergeTiers).toEqual({
      autoMerge: { require: ['ci', 'lint'] },
      approveMerge: { require: ['factory/verify', 'ci'] },
    });
  });

  it('maxLines, ceilings.max* and timeoutMinutes take the min', () => {
    const out = both(
      {
        mergeTiers: { autoMerge: { maxLines: 50 }, approveMerge: { maxLines: 300 } },
        ceilings: {
          maxTurns: 80,
          maxBudgetUsd: 5,
          timeoutMinutes: 30,
          maxOpenPRs: 3,
          maxRaisedPerDay: 2,
          maxOpenRaised: 9,
        },
      },
      {
        mergeTiers: { autoMerge: { maxLines: 80 }, approveMerge: { maxLines: 200 } },
        ceilings: {
          maxTurns: 60,
          maxBudgetUsd: 8,
          timeoutMinutes: 45,
          maxOpenPRs: 5,
          maxRaisedPerDay: 0,
          maxOpenRaised: 3,
        },
      },
    );
    expect(out.mergeTiers).toEqual({ autoMerge: { maxLines: 50 }, approveMerge: { maxLines: 200 } });
    expect(out.ceilings).toEqual({
      maxTurns: 60,
      maxBudgetUsd: 5,
      timeoutMinutes: 30,
      maxOpenPRs: 3,
      maxRaisedPerDay: 0,
      maxOpenRaised: 3,
    });
  });

  it.each([
    ['open', 'package-mirrors', 'package-mirrors'],
    ['none', 'open', 'none'],
  ] as const)('ceilings.egress: min of %s and %s is %s', (a, b, out) => {
    expect(both({ ceilings: { egress: a } }, { ceilings: { egress: b } }).ceilings?.egress).toBe(out);
  });

  it.each([
    ['container', 'gvisor', 'gvisor'],
    ['vm', 'container', 'vm'],
  ] as const)('ceilings.isolation: min of %s and %s is %s', (a, b, out) => {
    expect(both({ ceilings: { isolation: a } }, { ceilings: { isolation: b } }).ceilings?.isolation).toBe(out);
  });

  it('dataBoundaries.deny union', () => {
    expect(
      both({ dataBoundaries: { deny: ['.env*'] } }, { dataBoundaries: { deny: ['secrets/**', '.env*'] } })
        .dataBoundaries,
    ).toEqual({ deny: ['.env*', 'secrets/**'] });
  });

  it.each([
    ['full', 'aggregates', 'aggregates'],
    ['aggregates', 'none', 'none'],
  ] as const)('dataBoundaries.history: min of %s and %s is %s', (a, b, out) => {
    expect(both({ dataBoundaries: { history: a } }, { dataBoundaries: { history: b } }).dataBoundaries?.history).toBe(
      out,
    );
  });

  it('a field left unset adds no constraint', () => {
    expect(both({ ceilings: { maxTurns: 40 } }, {}).ceilings).toEqual({ maxTurns: 40 });
    expect(both({}, { apps: { web: { triggers: ['request'] } } }).apps).toEqual({ web: { triggers: ['request'] } });
  });

  it('no field uses max: combining is never looser than either side', () => {
    const a: PolicySpec = { ceilings: { maxTurns: 10, egress: 'none' }, mergeTiers: { approveMerge: { maxLines: 5 } } };
    const b: PolicySpec = {
      ceilings: { maxTurns: 99, egress: 'open' },
      mergeTiers: { approveMerge: { maxLines: 999 } },
    };
    expect(both(a, b)).toEqual(both(b, a));
    expect(both(a, b)).toEqual({
      ceilings: { maxTurns: 10, egress: 'none' },
      mergeTiers: { approveMerge: { maxLines: 5 } },
    });
  });

  it('ceilings.alerts.* take the min (new in profile 1, §6.6)', () => {
    expect(
      both(
        { ceilings: { alerts: { perRuleHour: 2, perHour: 5 } } },
        { ceilings: { alerts: { perHour: 3, perDay: 10 } } },
      ).ceilings,
    ).toEqual({ alerts: { perRuleHour: 2, perHour: 3, perDay: 10 } });
  });

  it('the switches: off wins (learn, autopilot, acceptFromTracker, followUpOnExhausted)', () => {
    const out = both(
      { learn: true, autopilot: true, acceptFromTracker: true, followUpOnExhausted: true },
      { learn: false, autopilot: true, acceptFromTracker: false, followUpOnExhausted: false },
    );
    expect(out).toEqual({ learn: false, autopilot: true, acceptFromTracker: false, followUpOnExhausted: false });
  });

  it('fixSteps, conflictSteps, the lower autoMergeMaxRisk, fixOn and decisionDoors narrow', () => {
    const out = both(
      {
        fixSteps: 3,
        conflictSteps: 1,
        autoMergeMaxRisk: 'medium',
        reviewAgent: { fixOn: ['high', 'medium'] },
        decisionDoors: ['cli', 'console', 'mcp'],
      },
      {
        fixSteps: 1,
        conflictSteps: 2,
        autoMergeMaxRisk: 'low',
        reviewAgent: { fixOn: ['high'] },
        decisionDoors: ['mcp', 'cli'],
      },
    );
    expect(out).toEqual({
      fixSteps: 1,
      conflictSteps: 1,
      autoMergeMaxRisk: 'low',
      reviewAgent: { fixOn: ['high'] },
      decisionDoors: ['cli', 'mcp'],
    });
  });

  it('autoAccept keeps only the rules both hold, in the first order', () => {
    const r1 = { app: 'web', routes: ['direct' as const], requesters: ['owner' as const], expires: '2027-01-31' };
    const r2 = { ...r1, app: 'api' };
    expect(both({ autoAccept: [r1, r2] }, { autoAccept: [r2] }).autoAccept).toEqual([r2]);
  });
});

describe('S4: profile 1 combines the one x-asf policy over the built-in default (§5.2)', () => {
  it('nothing set: the built-in default (egress package-mirrors, vm, aggregates, official packs, raise caps)', () => {
    expect(combine({ builtIn: BUILT_IN_POLICY, policy: {} })).toEqual({
      ceilings: { egress: 'package-mirrors', isolation: 'vm', maxRaisedPerDay: 2, maxOpenRaised: 3 },
      dataBoundaries: { history: 'aggregates' },
      packs: { allow: [OFFICIAL_PACK_PREFIX] },
    });
  });

  it('the policy replaces the default for each field it sets (an owner choice, which may widen it)', () => {
    const out = combine({
      builtIn: BUILT_IN_POLICY,
      policy: { ceilings: { egress: 'open', maxRaisedPerDay: 0 }, packs: { allow: ['https://github.com/acme/'] } },
    });
    expect(out.ceilings).toEqual({ egress: 'open', isolation: 'vm', maxRaisedPerDay: 0, maxOpenRaised: 3 });
    expect(out.packs).toEqual({ allow: ['https://github.com/acme/'] });
  });

  it('lists are deduplicated and empties dropped, whatever the policy writes', () => {
    const out = combine({ builtIn: {}, policy: { levels: { ship: ['@a', '@a'] }, mergeTiers: {} } as PolicySpec });
    expect(out).toEqual({ levels: { ship: ['@a'] } });
  });

  it('the orders are the api orders (one source)', () => {
    expect(EGRESS_ORDER).toBe(API_EGRESS_ORDER);
    expect(ISOLATION_ORDER).toBe(API_ISOLATION_ORDER);
  });

  it('combine does not mutate its inputs', () => {
    const policy: AsfPolicySpec = { ceilings: { maxTurns: 5, alerts: { perHour: 2 } }, levels: { ship: ['@a'] } };
    const copy = structuredClone(policy);
    const builtIn = structuredClone(BUILT_IN_POLICY);
    combine({ builtIn: BUILT_IN_POLICY, policy });
    expect(policy).toEqual(copy);
    expect(BUILT_IN_POLICY).toEqual(builtIn);
  });
});

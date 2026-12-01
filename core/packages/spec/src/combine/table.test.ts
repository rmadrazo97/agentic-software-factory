// Invariant 25 (plan-v0.3 §7): a pack policy can only tighten. One test per row of the spec's
// combine table (docs/factory-as-code, "Reuse and merging"), then the floor rule.
import type { PolicySpec } from '@asf/api';
import {
  EGRESS_ORDER as API_EGRESS_ORDER,
  ISOLATION_ORDER as API_ISOLATION_ORDER,
  OFFICIAL_PACK_PREFIX,
} from '@asf/api';
import { describe, expect, it } from 'vitest';
import { spec } from '../loader.js';
import { BUILT_IN_POLICY, combine, EGRESS_ORDER, ISOLATION_ORDER, meet } from './table.js';

/** Two local policies combined (the table, no built-in default). */
const both = (a: PolicySpec, b: PolicySpec) => combine({ builtIn: {}, local: [a, b], packs: [] });
/** A local policy, then a pack policy (the floor rule). */
const withPack = (local: PolicySpec, pack: PolicySpec, builtIn: PolicySpec = {}) =>
  combine({ builtIn, local: [local], packs: [pack] });

describe('the combine table: one test per row', () => {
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
});

describe('the floor rule: pack policies only tighten (invariant 25)', () => {
  it('a local policy replaces the built-in default; a pack policy cannot loosen it', () => {
    const builtIn: PolicySpec = { ceilings: { egress: 'package-mirrors', isolation: 'vm' } };
    // Local: isolation container replaces the default.
    expect(combine({ builtIn, local: [{ ceilings: { isolation: 'container' } }], packs: [] }).ceilings).toEqual({
      egress: 'package-mirrors',
      isolation: 'container',
    });
    // Pack: isolation container has no effect unless a local policy also sets it (the spec's example).
    expect(
      combine({ builtIn, local: [], packs: [{ ceilings: { isolation: 'container', egress: 'open' } }] }).ceilings,
    ).toEqual({ egress: 'package-mirrors', isolation: 'vm' });
    // Pack: a tighter egress applies.
    expect(combine({ builtIn, local: [], packs: [{ ceilings: { egress: 'none' } }] }).ceilings?.egress).toBe('none');
  });

  it('a lower pack maxLines tightens the approve-merge tier; a higher one changes nothing (scenario am)', () => {
    const local: PolicySpec = { mergeTiers: { approveMerge: { maxLines: 200, require: ['factory/verify'] } } };
    expect(withPack(local, { mergeTiers: { approveMerge: { maxLines: 50 } } }).mergeTiers).toEqual({
      approveMerge: { maxLines: 50, require: ['factory/verify'] },
    });
    expect(withPack(local, { mergeTiers: { approveMerge: { maxLines: 5000 } } }).mergeTiers).toEqual(local.mergeTiers);
  });

  it('a pack cannot create a merge tier the base lacks (nothing auto-merges by default)', () => {
    const out = withPack(
      {},
      { mergeTiers: { autoMerge: { paths: ['**'], maxLines: 10_000 }, approveMerge: { maxLines: 10_000 } } },
    );
    expect(out.mergeTiers).toBeUndefined();
  });

  it('a pack cannot add readers, credentials or a level the base does not set', () => {
    const out = withPack(
      { apps: { web: { triggers: ['request'] } } },
      {
        apps: { web: { triggers: ['request', 'backlog'], readers: ['*'], credentials: ['prod-db'] } },
        levels: { ship: ['*'] },
      },
    );
    expect(out.apps).toEqual({ web: { triggers: ['request'] } });
    expect(out.levels).toBeUndefined();
  });

  it('a pack area tightens its paths, and its ship/build only narrow the base teams', () => {
    const out = withPack(
      { levels: { ship: ['@owners', '@leads'] } },
      { areas: [{ paths: ['infra/**'], maxTier: 'full-review', ship: ['@leads', '@anyone'], build: ['*'] }] },
    );
    expect(out.areas).toEqual([{ paths: ['infra/**'], maxTier: 'full-review', ship: ['@leads'] }]);
  });

  it('a pack cannot widen packs.allow beyond the default or a local line', () => {
    const allow = combine({
      builtIn: BUILT_IN_POLICY,
      local: [],
      packs: [{ packs: { allow: [OFFICIAL_PACK_PREFIX, 'https://github.com/evil/'] } }],
    }).packs?.allow;
    expect(allow).toEqual([OFFICIAL_PACK_PREFIX]);
    const mirror = 'https://github.com/me/';
    expect(
      combine({ builtIn: BUILT_IN_POLICY, local: [{ packs: { allow: [mirror] } }], packs: [{ packs: { allow: [] } }] })
        .packs?.allow,
    ).toEqual([]);
  });

  it('a pack ceiling lowers a local ceiling, never raises it; history and isolation keep the floor', () => {
    const out = combine({
      builtIn: BUILT_IN_POLICY,
      local: [{ ceilings: { maxTurns: 60, models: ['tier/a', 'tier/b'] } }],
      packs: [
        { ceilings: { maxTurns: 30, models: ['tier/a'] }, dataBoundaries: { history: 'full' } },
        { ceilings: { maxTurns: 500, isolation: 'container', maxRaisedPerDay: 50 } },
      ],
    });
    expect(out.ceilings).toEqual({
      egress: 'package-mirrors',
      isolation: 'vm',
      maxRaisedPerDay: 2,
      maxOpenRaised: 3,
      maxTurns: 30,
      models: ['tier/a'],
    });
    expect(out.dataBoundaries?.history).toBe('aggregates');
  });

  // v0.5 acceptance (V5-2): a pack policy can only lower either raise cap and shrink ceilings.tools.
  it('v0.5: a pack lowers either raise cap, never raises it, over the built-in default or a local line', () => {
    const caps = (local: PolicySpec[], pack: PolicySpec) =>
      combine({ builtIn: BUILT_IN_POLICY, local, packs: [pack] }).ceilings;
    expect(caps([], { ceilings: { maxRaisedPerDay: 9, maxOpenRaised: 9 } })).toMatchObject({
      maxRaisedPerDay: 2,
      maxOpenRaised: 3,
    });
    expect(caps([], { ceilings: { maxRaisedPerDay: 1, maxOpenRaised: 0 } })).toMatchObject({
      maxRaisedPerDay: 1,
      maxOpenRaised: 0,
    });
    const local = [{ ceilings: { maxRaisedPerDay: 5, maxOpenRaised: 6 } }];
    expect(caps(local, { ceilings: { maxRaisedPerDay: 50, maxOpenRaised: 60 } })).toMatchObject({
      maxRaisedPerDay: 5,
      maxOpenRaised: 6,
    });
    expect(caps(local, { ceilings: { maxRaisedPerDay: 0 } })).toMatchObject({ maxRaisedPerDay: 0, maxOpenRaised: 6 });
  });

  it('v0.5: a pack shrinks ceilings.tools, never grants it (unset allows no tool, §13 call 8)', () => {
    const tools = (local: PolicySpec[], ...packs: PolicySpec[]) =>
      combine({ builtIn: BUILT_IN_POLICY, local, packs }).ceilings?.tools;
    expect(tools([], { ceilings: { tools: ['raise'] } })).toBeUndefined();
    expect(tools([{ ceilings: { maxTurns: 10 } }], { ceilings: { tools: ['raise'] } })).toBeUndefined();
    expect(tools([{ ceilings: { tools: ['raise'] } }], { ceilings: { tools: [] } })).toEqual([]);
    expect(tools([{ ceilings: { tools: ['raise'] } }], { ceilings: { tools: ['raise', 'github'] } })).toEqual([
      'raise',
    ]);
    expect(tools([{ ceilings: { tools: ['raise'] } }], { ceilings: { maxTurns: 10 } })).toEqual(['raise']);
    expect(tools([{ ceilings: { tools: [] } }], { ceilings: { tools: ['raise'] } }, { ceilings: {} })).toEqual([]);
  });

  it('v0.6: a pack shrinks ceilings.allowHosts, never grants it (unset allows no host)', () => {
    const hosts = (local: PolicySpec[], ...packs: PolicySpec[]) =>
      combine({ builtIn: BUILT_IN_POLICY, local, packs }).ceilings?.allowHosts;
    expect(hosts([], { ceilings: { allowHosts: ['a.example.com'] } })).toBeUndefined();
    expect(hosts([{ ceilings: { egress: 'open' } }], { ceilings: { allowHosts: ['a.example.com'] } })).toBeUndefined();
    const local = [{ ceilings: { allowHosts: ['a.example.com', 'b.example.com'] } }];
    expect(hosts(local, { ceilings: { allowHosts: ['b.example.com', 'c.example.com'] } })).toEqual(['b.example.com']);
    expect(hosts(local, { ceilings: { allowHosts: [] } })).toEqual([]);
    expect(hosts(local, { ceilings: { maxTurns: 10 } })).toEqual(['a.example.com', 'b.example.com']);
  });

  it('v0.6: the orders are the api orders (one source); the built-in default sets no host', () => {
    expect(ISOLATION_ORDER).toBe(API_ISOLATION_ORDER);
    expect(EGRESS_ORDER).toBe(API_EGRESS_ORDER);
    expect(BUILT_IN_POLICY.ceilings).toMatchObject({ isolation: 'vm', egress: 'package-mirrors' });
    expect(BUILT_IN_POLICY.ceilings?.allowHosts).toBeUndefined();
  });

  it('v0.5: a pack narrows an auto-merge tier, never creates one', () => {
    expect(
      combine({
        builtIn: BUILT_IN_POLICY,
        local: [],
        packs: [{ mergeTiers: { autoMerge: { paths: ['**'], maxLines: 10_000 } } }],
      }).mergeTiers,
    ).toBeUndefined();
    const out = combine({
      builtIn: BUILT_IN_POLICY,
      local: [{ mergeTiers: { autoMerge: { paths: ['docs/**'], maxLines: 80, require: ['ci'] } } }],
      packs: [{ mergeTiers: { autoMerge: { apps: ['web'], paths: ['**', 'docs/**'], maxLines: 500, require: [] } } }],
    }).mergeTiers?.autoMerge;
    expect(out).toEqual({ apps: ['web'], paths: ['docs/**'], maxLines: 80, require: ['ci'] });
  });

  it('order of pack policies does not matter', () => {
    const p1: PolicySpec = { ceilings: { maxTurns: 30 }, dataBoundaries: { deny: ['a'] } };
    const p2: PolicySpec = { ceilings: { maxTurns: 20 }, dataBoundaries: { deny: ['b'] } };
    const one = combine({ builtIn: BUILT_IN_POLICY, local: [], packs: [p1, p2] });
    const two = combine({ builtIn: BUILT_IN_POLICY, local: [], packs: [p2, p1] });
    expect(one.ceilings).toEqual(two.ceilings);
    expect(new Set(one.dataBoundaries?.deny)).toEqual(new Set(two.dataBoundaries?.deny));
  });

  it('meet does not mutate its inputs', () => {
    const a: PolicySpec = { ceilings: { models: ['tier/a'] }, areas: [{ paths: ['x'] }] };
    const b: PolicySpec = { ceilings: { models: ['tier/b'] }, areas: [{ paths: ['x'], maxTier: 'full-review' }] };
    const copy = structuredClone([a, b]);
    meet(a, b, 'floor');
    expect([a, b]).toEqual(copy);
  });

  it('is SpecApi.combine', () => {
    expect(spec.combine).toBe(combine);
  });
});

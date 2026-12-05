// AU-1 (plan-autonomy §4.1): `policy.autoAccept` and `policy.acceptFromTracker`. Absent: nothing in
// the effective config (today's behaviour). Set in the local policy: carried as written, one row per
// leaf in explain. A bad value is refused with a named problem; a pack can never grant either.
import type { PolicySpec } from '@asf/api';
import { describe, expect, it } from 'vitest';
import { stringify } from 'yaml';
import { BUILT_IN_POLICY, combine } from './combine/table.js';
import { explainTree } from './explain/index.js';
import { loadWithPack, validateFactory } from './loader.js';
import { subsetRow } from './subset-table.js';
import { filesOf } from './testing/tree-files.js';
import { type V01Docs, v01Files } from './testing/v01.js';

const target = { commit: 'c'.repeat(40), controlRepo: { owner: 'octocat', name: 'control' } };
const RULE = { app: 'my-app', routes: ['direct'], requesters: ['owner'], expires: '2027-01-01' };

const withRules =
  (rules: unknown, tracker?: boolean) =>
  (d: V01Docs): void => {
    Object.assign(d.policy.spec, {
      ...(rules !== undefined ? { autoAccept: rules } : {}),
      ...(tracker !== undefined ? { acceptFromTracker: tracker } : {}),
    });
  };

const rules = (local: PolicySpec[], packs: PolicySpec[] = []) => combine({ builtIn: BUILT_IN_POLICY, local, packs });

describe('AU-1 policy switches through the loader', () => {
  it('absent: the effective policy has neither field (today’s behaviour)', () => {
    const r = validateFactory(v01Files(), target);
    expect(r.problems).toEqual([]);
    expect(r.config?.policy).not.toHaveProperty('autoAccept');
    expect(r.config?.policy).not.toHaveProperty('acceptFromTracker');
  });

  it('set in the local policy: carried as written', () => {
    const r = validateFactory(v01Files(withRules([RULE], true)), target);
    expect(r.problems).toEqual([]);
    expect(r.config?.policy.autoAccept).toEqual([RULE]);
    expect(r.config?.policy.acceptFromTracker).toBe(true);
  });

  it('refused with a named problem: program or onboard routes, other requesters, a bad date, an unknown app', () => {
    const cases: [unknown, string][] = [
      [[{ ...RULE, routes: ['program'] }], 'routes'],
      [[{ ...RULE, routes: ['onboard'] }], 'routes'],
      [[{ ...RULE, requesters: ['other'] }], 'requesters'],
      [[{ ...RULE, requesters: [] }], 'requesters'],
      [[{ ...RULE, requesters: ['level:propose'] }], 'requesters'],
      [[{ ...RULE, requesters: ['level:admin'] }], 'requesters'],
      [[{ ...RULE, expires: 'next week' }], 'expires'],
      [[{ ...RULE, expires: '2027-02-30' }], 'expires'],
      [[{ ...RULE, app: 'not-an-app' }], 'app'],
      [[{ app: 'my-app', routes: ['direct'], requesters: ['owner'] }], 'expires'],
      [[{ ...RULE, extra: 1 }], 'extra'],
    ];
    for (const [value, word] of cases) {
      const r = validateFactory(v01Files(withRules(value)), target);
      expect(r.config, JSON.stringify(value)).toBeNull();
      expect(r.problems.length, JSON.stringify(value)).toBeGreaterThan(0);
      expect(r.problems.map((p) => `${p.rule} ${p.message}`).join('\n'), JSON.stringify(value)).toContain(word);
    }
    const tracker = validateFactory(v01Files(withRules(undefined, 'yes' as unknown as boolean)), target);
    expect(tracker.config).toBeNull();
  });

  it('a small team: a rule may name members by level (ship, build), never propose', () => {
    const team = { ...RULE, requesters: ['owner', 'level:ship', 'level:build'] };
    const r = validateFactory(v01Files(withRules([team])), target);
    expect(r.problems).toEqual([]);
    expect(r.config?.policy.autoAccept).toEqual([team]);
  });

  it('two local policies that both set the rules are refused (a rule index names one file)', () => {
    const second = stringify({
      apiVersion: 'asf.dev/v1alpha1',
      kind: 'Policy',
      metadata: { name: 'extra' },
      spec: { autoAccept: [RULE] },
    });
    const r = validateFactory(
      v01Files(
        (d) => {
          withRules([RULE])(d);
          d.factory.spec.policies = ['local', 'extra'];
        },
        { '.factory/policies/extra.yaml': second },
      ),
      target,
    );
    expect(r.problems.map((p) => p.rule)).toContain('policy.auto-accept');
  });

  it('a pack repo policy that sets either is refused', () => {
    const pack = (spec: object) =>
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
          spec,
        }),
      });
    for (const spec of [{ autoAccept: [RULE] }, { acceptFromTracker: true }]) {
      const r = validateFactory(pack(spec), target);
      expect(r.problems.map((p) => `${p.file} ${p.rule}`)).toEqual(['policies/baseline.yaml unsupported-in-v0.1']);
    }
  });

  it('a listed core pack policy cannot grant rules or the tracker switch', () => {
    const r = loadWithPack({
      files: v01Files((d) => {
        d.factory.spec.policies = ['local', 'core:baseline'];
      }),
      ...target,
      packPolicies: new Map([['baseline', { autoAccept: [RULE], acceptFromTracker: true } as PolicySpec]]),
    });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.config.policy.autoAccept).toBeUndefined();
      expect(r.config.policy.acceptFromTracker).toBeUndefined();
    }
  });
});

describe('AU-1 combine floor', () => {
  const rule = RULE as NonNullable<PolicySpec['autoAccept']>[number];
  it('a pack’s rules and tracker switch are dropped under the floor; two local policies keep only what both say', () => {
    expect(rules([], [{ autoAccept: [rule], acceptFromTracker: true }]).autoAccept ?? null).toBeNull();
    expect(rules([], [{ acceptFromTracker: true }]).acceptFromTracker ?? null).toBeNull();
    expect(rules([{ autoAccept: [rule] }], [{ autoAccept: [rule, { ...rule, app: 'b' }] }]).autoAccept).toEqual([rule]);
    expect(rules([{ acceptFromTracker: true }], [{ acceptFromTracker: false }]).acceptFromTracker).toBe(true);
    expect(rules([{ acceptFromTracker: true }, { acceptFromTracker: false }]).acceptFromTracker).toBe(false);
    expect(rules([{ autoAccept: [rule] }, { autoAccept: [{ ...rule, app: 'b' }] }]).autoAccept).toEqual([]);
    expect(rules([{ autoAccept: [rule] }]).autoAccept).toEqual([rule]);
  });
});

describe('AU-1 explain and the subset table', () => {
  it('explain has one row per rule leaf and the tracker switch, from the local policy', () => {
    const r = explainTree(v01Files(withRules([RULE], true)), { controlRepo: target.controlRepo });
    expect(r.problems).toEqual([]);
    const rows = new Map(r.rows.map((x) => [x.path, x]));
    expect(rows.get('policy.autoAccept[0].app')?.value).toBe('my-app');
    expect(rows.get('policy.autoAccept[0].routes')?.value).toEqual(['direct']);
    expect(rows.get('policy.autoAccept[0].requesters')?.value).toEqual(['owner']);
    expect(rows.get('policy.autoAccept[0].expires')?.value).toBe('2027-01-01');
    expect(rows.get('policy.acceptFromTracker')?.value).toBe(true);
    expect(rows.get('policy.autoAccept[0].app')?.origin).toMatchObject({ file: '.factory/policies/local.yaml' });
  });

  it('absent: no AU-1 row', () => {
    const r = explainTree(v01Files(), { controlRepo: target.controlRepo });
    expect(
      r.rows.filter((x) => x.path.startsWith('policy.autoAccept') || x.path === 'policy.acceptFromTracker'),
    ).toEqual([]);
  });

  it('the leaves are enforced rows', () => {
    for (const leaf of ['autoAccept', 'autoAccept[].app', 'autoAccept[].expires', 'acceptFromTracker']) {
      expect(subsetRow(`policy:spec.${leaf}`)?.class, leaf).toBe('enforced');
    }
  });
});

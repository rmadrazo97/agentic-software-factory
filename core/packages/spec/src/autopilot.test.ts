// AU-16 (plan-autonomy §3, §4.1): `policy.autopilot`, `policy.autoMergeMaxRisk` and a rule's `kinds`
// and `maxRisk`. Absent: nothing in the effective config (X-1). `autopilot: true` in the local
// policy expands into explicit settings, each only where the policy does not set it; explain shows
// each expanded value with the `autopilot` line as its origin, and what is missing. A pack can never
// set either switch.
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

const withPolicy =
  (spec: Record<string, unknown>) =>
  (d: V01Docs): void => {
    Object.assign(d.policy.spec, spec);
  };

const lineOf = (files: Map<string, Buffer | null>, word: string): number =>
  (files.get('.factory/policies/local.yaml')?.toString('utf8') ?? '')
    .split('\n')
    .findIndex((l) => l.trimStart().startsWith(`${word}:`)) + 1;

describe('AU-16: absent changes nothing (X-1)', () => {
  it('the effective policy has no autopilot, no merge risk limit, and the rules are as written', () => {
    const r = validateFactory(v01Files(), target);
    expect(r.problems).toEqual([]);
    expect(r.config?.policy).not.toHaveProperty('autopilot');
    expect(r.config?.policy).not.toHaveProperty('autoMergeMaxRisk');
    expect(r.config?.policy).not.toHaveProperty('autoAccept');
    expect(r.config?.policy).not.toHaveProperty('reviewAgent');
    const e = explainTree(v01Files(), { controlRepo: target.controlRepo });
    expect(e.rows.filter((x) => x.path.startsWith('policy.autopilot') || x.path === 'policy.autoMergeMaxRisk')).toEqual(
      [],
    );
  });

  it('autopilot: false expands nothing', () => {
    const r = validateFactory(v01Files(withPolicy({ autopilot: false })), target);
    expect(r.problems).toEqual([]);
    expect(r.config?.policy).not.toHaveProperty('autoAccept');
    expect(r.config?.policy).not.toHaveProperty('autopilot');
  });
});

describe('AU-16: autopilot: true through the loader', () => {
  // R-L (owner call): rules up to medium; the merge limit stays low (medium: one `/approve`).
  it('expands into explicit settings (low risk accepted and merged, medium accepted, high waits at accept)', () => {
    const r = validateFactory(v01Files(withPolicy({ autopilot: true })), target);
    expect(r.problems).toEqual([]);
    const p = r.config?.policy;
    expect(p?.autoAccept).toEqual([
      {
        app: 'my-app',
        routes: ['direct', 'brief', 'spec'],
        requesters: ['owner', 'owner-agent', 'follow-up', 'level:ship', 'level:build'],
        expires: '9999-12-31',
        kinds: ['maintenance', 'bugfix', 'small-feature', 'feature'],
        maxRisk: 'medium',
      },
    ]);
    expect(p?.acceptFromTracker).toBe(true);
    expect(p?.reviewAgent).toEqual({ fixOn: ['high', 'medium'] });
    expect(p?.autoMergeMaxRisk).toBe('low');
    // P-H1: the fixture has an approve-merge tier and no auto-merge tier, so the preset adds one
    // (every path, at most 100 lines, agent-reviewed); it used to be listed as missing.
    expect(p?.autopilot?.expanded).toEqual([
      'autoAccept',
      'acceptFromTracker',
      'reviewAgent',
      'mergeTiers.autoMerge',
      'autoMergeMaxRisk',
    ]);
    expect(p?.autoMerge).toEqual({ apps: null, paths: ['**'], maxLines: 100, require: [], mode: 'agent-reviewed' });
    // The v0.1 fixture lists the app's triggers itself: the preset leaves them as written.
    expect(p?.apps['my-app']?.triggers).toEqual(['request']);
    expect(p?.autopilot?.missing.join('\n')).not.toContain('mergeTiers.autoMerge');
    expect(p?.autopilot?.missing.join('\n')).toContain('apps.my-app.reviews: optional');
  });

  it('an explicit setting wins over the preset', () => {
    const rule = { app: 'my-app', routes: ['direct'], requesters: ['owner'], expires: '2027-01-01' };
    const r = validateFactory(
      v01Files(
        withPolicy({
          autopilot: true,
          autoAccept: [rule],
          acceptFromTracker: false,
          autoMergeMaxRisk: 'medium',
          reviewAgent: { fixOn: ['high'] },
        }),
      ),
      target,
    );
    expect(r.problems).toEqual([]);
    expect(r.config?.policy.autoAccept).toEqual([rule]);
    expect(r.config?.policy.acceptFromTracker).toBe(false);
    expect(r.config?.policy.autoMergeMaxRisk).toBe('medium');
    expect(r.config?.policy.reviewAgent).toEqual({ fixOn: ['high'] });
    // P-H1: only the auto-merge tier the fixture lacks is the preset's.
    expect(r.config?.policy.autopilot?.expanded).toEqual(['mergeTiers.autoMerge']);
  });

  it('an existing auto-merge tier gets mode agent-reviewed (the review agent comes with the preset)', () => {
    const r = validateFactory(
      v01Files(
        withPolicy({
          autopilot: true,
          mergeTiers: {
            approveMerge: { maxLines: 400 },
            autoMerge: { paths: ['src/**'], maxLines: 200 },
          },
        }),
      ),
      target,
    );
    expect(r.problems).toEqual([]);
    expect(r.config?.policy.autoMerge?.mode).toBe('agent-reviewed');
    expect(r.config?.policy.autopilot?.expanded).toContain('mergeTiers.autoMerge.mode');
  });

  it('a rule may name kinds and maxRisk; bad values are refused', () => {
    const rule = {
      app: 'my-app',
      routes: ['direct'],
      requesters: ['owner'],
      expires: '2027-01-01',
      kinds: ['bugfix'],
      maxRisk: 'low',
    };
    const ok = validateFactory(v01Files(withPolicy({ autoAccept: [rule] })), target);
    expect(ok.problems).toEqual([]);
    expect(ok.config?.policy.autoAccept).toEqual([rule]);
    for (const bad of [
      { ...rule, kinds: ['chore'] },
      { ...rule, kinds: [] },
      { ...rule, maxRisk: 'none' },
    ]) {
      const r = validateFactory(v01Files(withPolicy({ autoAccept: [bad] })), target);
      expect(r.config, JSON.stringify(bad)).toBeNull();
    }
    expect(validateFactory(v01Files(withPolicy({ autoMergeMaxRisk: 'extreme' })), target).config).toBeNull();
    expect(validateFactory(v01Files(withPolicy({ autopilot: 'on' })), target).config).toBeNull();
  });

  it('a pack repo policy that sets either switch is refused; a listed core pack policy cannot set them', () => {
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
    for (const spec of [{ autopilot: true }, { autoMergeMaxRisk: 'high' }]) {
      const r = validateFactory(pack(spec), target);
      expect(r.problems.map((p) => `${p.file} ${p.rule}`)).toEqual(['policies/baseline.yaml unsupported-in-v0.1']);
    }
    const r = loadWithPack({
      files: v01Files((d) => {
        d.factory.spec.policies = ['local', 'core:baseline'];
      }),
      ...target,
      packPolicies: new Map([['baseline', { autopilot: true, autoMergeMaxRisk: 'high' } as PolicySpec]]),
    });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.config.policy.autopilot).toBeUndefined();
      expect(r.config.policy.autoMergeMaxRisk).toBeUndefined();
      expect(r.config.policy.autoAccept).toBeUndefined();
    }
  });
});

describe('AU-16: combine', () => {
  const both = (local: PolicySpec[], packs: PolicySpec[] = []) => combine({ builtIn: BUILT_IN_POLICY, local, packs });
  it('the lower merge risk limit wins; a pack never sets either; rules with different filters are different rules', () => {
    expect(both([{ autoMergeMaxRisk: 'high' }, { autoMergeMaxRisk: 'low' }]).autoMergeMaxRisk).toBe('low');
    expect(both([], [{ autoMergeMaxRisk: 'high', autopilot: true }]).autoMergeMaxRisk).toBeUndefined();
    expect(both([], [{ autopilot: true }]).autopilot).toBeUndefined();
    expect(both([{ autopilot: true }, { autopilot: false }]).autopilot).toBe(false);
    const rule = { app: 'a', routes: ['direct' as const], requesters: ['owner' as const], expires: '2027-01-01' };
    expect(both([{ autoAccept: [rule] }, { autoAccept: [{ ...rule, maxRisk: 'low' }] }]).autoAccept).toEqual([]);
  });
});

describe('AU-16: factory explain shows the expansion', () => {
  it('each expanded value has the autopilot line as its origin; explicit values keep their own', () => {
    const files = v01Files(withPolicy({ autopilot: true, acceptFromTracker: false }));
    const r = explainTree(files, { controlRepo: target.controlRepo });
    expect(r.problems).toEqual([]);
    const rows = new Map(r.rows.map((x) => [x.path, x]));
    const autopilotLine = lineOf(files, 'autopilot');
    expect(autopilotLine).toBeGreaterThan(0);
    const at = { file: '.factory/policies/local.yaml', line: autopilotLine };
    expect(rows.get('policy.autopilot')?.value).toBe(true);
    expect(rows.get('policy.autoAccept[0].maxRisk')).toMatchObject({ value: 'medium', origin: at });
    expect(rows.get('policy.autoAccept[0].kinds')?.origin).toEqual(at);
    expect(rows.get('policy.autoMergeMaxRisk')).toMatchObject({ value: 'low', origin: at });
    expect(rows.get('policy.acceptFromTracker')?.value).toBe(false);
    expect(rows.get('policy.acceptFromTracker')?.origin).toEqual({
      file: '.factory/policies/local.yaml',
      line: lineOf(files, 'acceptFromTracker'),
    });
    expect(rows.get('policy.autopilot.expanded')?.value).toEqual([
      'autoAccept',
      'reviewAgent',
      'mergeTiers.autoMerge',
      'autoMergeMaxRisk',
    ]);
    expect(rows.get('policy.autopilot.explicit')?.value).toContain('acceptFromTracker');
    // P-H1: the preset's auto-merge tier, shown with the autopilot line as its origin.
    expect(rows.get('policy.autoMerge.paths')).toMatchObject({ value: ['**'], origin: at });
    expect(rows.get('policy.autoMerge.mode')).toMatchObject({ value: 'agent-reviewed', origin: at });
    expect(String(rows.get('policy.autopilot.missing')?.value)).toContain('apps.my-app.reviews');
  });

  it('the leaves are enforced rows', () => {
    for (const leaf of ['autopilot', 'autoMergeMaxRisk', 'autoAccept[].kinds', 'autoAccept[].maxRisk']) {
      expect(subsetRow(`policy:spec.${leaf}`)?.class, leaf).toBe('enforced');
    }
  });
});

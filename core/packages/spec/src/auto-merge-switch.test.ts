// Decision 68: the auto-merge switch, `mergeTiers.autoMerge.mode`. Off (`report-only`) by default;
// on (`low-risk`) only by the factory's own policy (a person's merged pull request). A pack policy
// cannot turn it on: the combine floor drops its `mode` unless the base sets one, and then it can
// only narrow it; a pack repo's policy that says `low-risk` is refused outright.
import type { PolicySpec } from '@asf/api';
import { describe, expect, it } from 'vitest';
import { stringify } from 'yaml';
import { BUILT_IN_POLICY, combine } from './combine/table.js';
import { loadWithPack, validateFactory } from './loader.js';
import { subsetRow } from './subset-table.js';
import { filesOf } from './testing/tree-files.js';
import type { V01Docs } from './testing/v01.js';
import { v01Files } from './testing/v01.js';

const target = { commit: 'c'.repeat(40), controlRepo: { owner: 'octocat', name: 'control' } };
const DOCS = { paths: ['docs/**'], maxLines: 50, require: ['ci'] };

const withAuto =
  (mode?: 'report-only' | 'low-risk') =>
  (d: V01Docs): void => {
    d.policy.spec.mergeTiers = {
      ...d.policy.spec.mergeTiers,
      autoMerge: { ...DOCS, ...(mode ? { mode } : {}) },
    };
  };

const combined = (local: PolicySpec[], packs: PolicySpec[] = []) =>
  combine({ builtIn: BUILT_IN_POLICY, local, packs }).mergeTiers?.autoMerge;

describe('decision 68: the switch in the combine table', () => {
  it('off by default: no mode set is no mode (read report-only)', () => {
    expect(combined([{ mergeTiers: { autoMerge: DOCS } }])?.mode).toBeUndefined();
  });

  it('the local policy turns it on; a second local policy that says report-only turns it off', () => {
    expect(combined([{ mergeTiers: { autoMerge: { ...DOCS, mode: 'low-risk' } } }])?.mode).toBe('low-risk');
    expect(
      combined([
        { mergeTiers: { autoMerge: { ...DOCS, mode: 'low-risk' } } },
        { mergeTiers: { autoMerge: { ...DOCS, mode: 'report-only' } } },
      ])?.mode,
    ).toBe('report-only');
  });

  it('a pack cannot turn it on: its mode is dropped when the base sets none, and narrows otherwise', () => {
    const pack: PolicySpec = { mergeTiers: { autoMerge: { ...DOCS, mode: 'low-risk' } } };
    // No auto-merge tier in the base: the pack cannot create one, switch or not.
    expect(combined([], [pack])).toBeUndefined();
    // A tier with no mode (off): the pack's `low-risk` is a grant, dropped.
    expect(combined([{ mergeTiers: { autoMerge: DOCS } }], [pack])?.mode).toBeUndefined();
    // Explicitly off: stays off.
    expect(combined([{ mergeTiers: { autoMerge: { ...DOCS, mode: 'report-only' } } }], [pack])?.mode).toBe(
      'report-only',
    );
    // On in the base: a pack can turn it off, never back on.
    const on: PolicySpec = { mergeTiers: { autoMerge: { ...DOCS, mode: 'low-risk' } } };
    expect(combined([on], [pack])?.mode).toBe('low-risk');
    expect(combined([on], [{ mergeTiers: { autoMerge: { ...DOCS, mode: 'report-only' } } }, pack])?.mode).toBe(
      'report-only',
    );
  });
});

describe('decision 68: the switch through the loader', () => {
  it('validate accepts mode on the local policy; the effective config carries it', () => {
    const on = validateFactory(v01Files(withAuto('low-risk')), target);
    expect(on.problems).toEqual([]);
    expect(on.config?.policy.autoMerge).toEqual({ apps: null, ...DOCS, mode: 'low-risk' });
    const off = validateFactory(v01Files(withAuto()), target);
    expect(off.config?.policy.autoMerge?.mode).toBeUndefined();
    expect(validateFactory(v01Files(withAuto('report-only')), target).config?.policy.autoMerge?.mode).toBe(
      'report-only',
    );
  });

  it('a value other than the two is refused by the schema', () => {
    const bad = validateFactory(
      v01Files((d) => {
        withAuto()(d);
        Object.assign(d.policy.spec.mergeTiers?.autoMerge ?? {}, { mode: 'on' });
      }),
      target,
    );
    expect(bad.problems.length).toBeGreaterThan(0);
    expect(bad.config).toBeNull();
  });

  it('a listed core pack policy cannot turn it on', () => {
    const files = v01Files((d) => {
      withAuto()(d);
      d.factory.spec.policies = ['local', 'core:baseline'];
    });
    const r = loadWithPack({
      files,
      ...target,
      packPolicies: new Map([['baseline', { mergeTiers: { autoMerge: { ...DOCS, mode: 'low-risk' } } }]]),
    });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.config.policy.autoMerge?.mode).toBeUndefined();
  });

  it('a pack repo policy that says low-risk is refused; report-only is accepted', () => {
    const pack = (mode: string) =>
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
          spec: { mergeTiers: { autoMerge: { ...DOCS, mode } } },
        }),
      });
    const on = validateFactory(pack('low-risk'), target);
    expect(on.problems.map((p) => `${p.file} ${p.rule}`)).toEqual(['policies/baseline.yaml unsupported-in-v0.1']);
    expect(on.problems[0]?.message).toContain('pack policy');
    expect(validateFactory(pack('report-only'), target).problems).toEqual([]);
  });

  it('the mode leaf is enforced; the rest of the block stays report-only', () => {
    expect(subsetRow('policy:spec.mergeTiers.autoMerge.mode')?.class).toBe('enforced');
    expect(subsetRow('policy:spec.mergeTiers.autoMerge')?.class).toBe('report-only');
  });
});

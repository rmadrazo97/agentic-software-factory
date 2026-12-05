// AU-17: `Policy.spec.learn`, the learning switch. Absent: off, and the effective configuration is
// today's (X-1). `true` in the factory's own policy: on. Present but not a boolean: refused, named.
// Only the factory's own policy sets it: a pack repo's policy is refused, and the combine floor drops
// a listed pack policy's value; between local policies, off wins. Explain shows it with its line.
import type { PolicySpec } from '@asf/api';
import { describe, expect, it } from 'vitest';
import { stringify } from 'yaml';
import { BUILT_IN_POLICY, combine } from './combine/table.js';
import { loadWithPack, spec, validateFactory } from './loader.js';
import { subsetRow } from './subset-table.js';
import { filesOf } from './testing/tree-files.js';
import type { V01Docs } from './testing/v01.js';
import { v01Files } from './testing/v01.js';

const target = { commit: 'c'.repeat(40), controlRepo: { owner: 'octocat', name: 'control' } };
const withLearn =
  (learn: unknown) =>
  (d: V01Docs): void => {
    (d.policy.spec as Record<string, unknown>).learn = learn;
  };

describe('AU-17: learn through the loader', () => {
  it('true: on in the effective config; absent and false: absent (today’s config)', () => {
    const on = validateFactory(v01Files(withLearn(true)), target);
    expect(on.problems).toEqual([]);
    expect(on.config?.policy.learn).toBe(true);
    const off = validateFactory(v01Files(), target);
    expect(off.problems).toEqual([]);
    expect(off.config?.policy).not.toHaveProperty('learn');
    const no = validateFactory(v01Files(withLearn(false)), target);
    expect(no.problems).toEqual([]);
    expect(no.config?.policy).not.toHaveProperty('learn');
    expect(no.config).toEqual(off.config);
  });

  it.each([['yes'], [1], [null], [{ on: true }]])('refuses learn: %j, naming the field', (value) => {
    const r = validateFactory(v01Files(withLearn(value)), target);
    expect(r.config).toBeNull();
    expect(r.problems.length).toBeGreaterThan(0);
    expect(r.problems.map((p) => `${p.message} ${p.file}`).join('\n')).toMatch(/learn/);
  });

  it('a listed core pack policy cannot switch it on (the floor drops it)', () => {
    const files = v01Files((d) => {
      d.factory.spec.policies = ['local', 'core:baseline'];
    });
    const r = loadWithPack({ files, ...target, packPolicies: new Map([['baseline', { learn: true }]]) });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.config.policy).not.toHaveProperty('learn');
  });

  it('a pack repo policy that sets it is refused', () => {
    const files = filesOf({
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
        spec: { learn: true },
      }),
    });
    const r = validateFactory(files, target);
    expect(r.problems.map((p) => `${p.file} ${p.rule}`)).toEqual(['policies/baseline.yaml unsupported-in-v0.1']);
    expect(r.problems[0]?.message).toContain('learn is not supported in a pack policy');
  });

  it('the field is enforced', () => {
    expect(subsetRow('policy:spec.learn')?.class).toBe('enforced');
  });
});

describe('AU-17: learn in the combine table', () => {
  const of = (local: PolicySpec[], packs: PolicySpec[] = []) =>
    combine({ builtIn: BUILT_IN_POLICY, local, packs }).learn;
  it('off wins between local policies; a pack never sets it', () => {
    expect(of([{ learn: true }])).toBe(true);
    expect(of([{ learn: true }, { learn: false }])).toBe(false);
    expect(of([{ learn: true }, {}])).toBe(true);
    expect(of([], [{ learn: true }])).toBeUndefined();
    expect(of([{ learn: true }], [{ learn: false }])).toBe(true);
    expect(BUILT_IN_POLICY.learn).toBeUndefined();
  });
});

describe('AU-17: explain', () => {
  it('shows the switch with its line in the local policy', () => {
    const r = spec.explain(v01Files(withLearn(true)), 'policy.learn', { controlRepo: target.controlRepo });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.rows.map((row) => [row.path, row.value])).toEqual([['policy.learn', true]]);
    expect(r.rows[0]?.origin).toMatchObject({ file: '.factory/policies/local.yaml', line: expect.any(Number) });
  });
});

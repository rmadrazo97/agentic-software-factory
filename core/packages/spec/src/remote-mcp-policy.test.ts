// Remote MCP door P6 (spec 3.2): `Policy.spec.remoteMcp.{text,write}`, what the public listener
// serves beyond its default. Absent, empty or both false: the effective configuration is today's
// (X-1: absent stays absent). Either `true` in the factory's own policy: set, both switches named.
// Present but not booleans (or an unknown key): refused, named. Only the factory's own policy sets
// it: a pack repo's policy is refused, the combine floor drops a listed pack policy's value, and
// between local policies off wins per switch. Explain shows each switch with its line.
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
const withRemote =
  (remoteMcp: unknown) =>
  (d: V01Docs): void => {
    (d.policy.spec as Record<string, unknown>).remoteMcp = remoteMcp;
  };

describe('remoteMcp through the loader (legacy layout)', () => {
  it('text or write true: set, both switches named; absent, empty and false: absent (today’s config)', () => {
    const off = validateFactory(v01Files(), target);
    expect(off.problems).toEqual([]);
    expect(off.config?.policy).not.toHaveProperty('remoteMcp');
    for (const [value, want] of [
      [{ text: true }, { text: true, write: false }],
      [{ write: true }, { text: false, write: true }],
      [
        { text: true, write: true },
        { text: true, write: true },
      ],
      [
        { text: true, write: false },
        { text: true, write: false },
      ],
    ] as const) {
      const on = validateFactory(v01Files(withRemote(value)), target);
      expect(on.problems).toEqual([]);
      expect(on.config?.policy.remoteMcp).toEqual(want);
    }
    for (const value of [{}, { text: false }, { text: false, write: false }]) {
      const no = validateFactory(v01Files(withRemote(value)), target);
      expect(no.problems).toEqual([]);
      expect(no.config?.policy).not.toHaveProperty('remoteMcp');
      expect(no.config).toEqual(off.config);
    }
  });

  it.each([[{ text: 'yes' }], [{ write: 1 }], [{ write: null }], [{ text: true, ask: true }], [true]])(
    'refuses remoteMcp: %j, naming the field',
    (value) => {
      const r = validateFactory(v01Files(withRemote(value)), target);
      expect(r.config).toBeNull();
      expect(r.problems.length).toBeGreaterThan(0);
      expect(r.problems.map((p) => `${p.message} ${p.file}`).join('\n')).toMatch(/remoteMcp|text|write|ask/);
    },
  );

  it('a listed core pack policy cannot switch it on (the floor drops it)', () => {
    const files = v01Files((d) => {
      d.factory.spec.policies = ['local', 'core:baseline'];
    });
    const r = loadWithPack({
      files,
      ...target,
      packPolicies: new Map([['baseline', { remoteMcp: { text: true, write: true } }]]),
    });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.config.policy).not.toHaveProperty('remoteMcp');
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
        spec: { remoteMcp: { write: true } },
      }),
    });
    const r = validateFactory(files, target);
    expect(r.problems.map((p) => `${p.file} ${p.rule}`)).toEqual(['policies/baseline.yaml unsupported-in-v0.1']);
    expect(r.problems[0]?.message).toContain('remoteMcp is not supported in a pack policy');
  });

  it('the fields are enforced', () => {
    for (const path of ['policy:spec.remoteMcp', 'policy:spec.remoteMcp.text', 'policy:spec.remoteMcp.write']) {
      expect(subsetRow(path)?.class).toBe('enforced');
    }
  });
});

describe('remoteMcp in the combine table', () => {
  const of = (local: PolicySpec[], packs: PolicySpec[] = []) =>
    combine({ builtIn: BUILT_IN_POLICY, local, packs }).remoteMcp;
  it('off wins per switch between local policies; a pack never sets it', () => {
    expect(of([{ remoteMcp: { text: true, write: true } }])).toEqual({ text: true, write: true });
    expect(of([{ remoteMcp: { text: true, write: true } }, { remoteMcp: { write: false } }])).toEqual({
      text: true,
      write: false,
    });
    expect(of([{ remoteMcp: { write: true } }, {}])).toEqual({ write: true });
    expect(of([], [{ remoteMcp: { text: true, write: true } }])).toBeUndefined();
    expect(of([{ remoteMcp: { write: true } }], [{ remoteMcp: { write: false } }])).toEqual({ write: true });
    expect(BUILT_IN_POLICY.remoteMcp).toBeUndefined();
  });
});

describe('remoteMcp: explain', () => {
  it('shows each switch with its line in the local policy', () => {
    for (const key of ['text', 'write'] as const) {
      const r = spec.explain(v01Files(withRemote({ text: true, write: false })), `policy.remoteMcp.${key}`, {
        controlRepo: target.controlRepo,
      });
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      expect(r.rows.map((row) => [row.path, row.value])).toEqual([[`policy.remoteMcp.${key}`, key === 'text']]);
      expect(r.rows[0]?.origin).toMatchObject({ file: '.factory/policies/local.yaml', line: expect.any(Number) });
    }
  });
});

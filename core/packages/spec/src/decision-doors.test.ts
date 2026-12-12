// GH-115 part 1: `policy.decisionDoors` in the local policy. Absent: the effective doors are cli and
// console. A valid list is the effective list (in the order of DECISION_DOORS). A list without cli,
// with an unknown name, a duplicate or none at all is refused with one problem that names why, so
// the whole config is refused and the value never applies. A pack can never set it.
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

const withDoors =
  (doors: unknown) =>
  (d: V01Docs): void => {
    Object.assign(d.policy.spec, { decisionDoors: doors });
  };

describe('decisionDoors through the loader', () => {
  it('absent: the effective doors are cli and console', () => {
    const r = validateFactory(v01Files(), target);
    expect(r.problems).toEqual([]);
    expect(r.config?.policy.decisionDoors).toEqual(['cli', 'console']);
    expect(r.config?.policy.decisionDoorsSet).toBeUndefined();
  });

  it('[cli, mcp]: the effective list', () => {
    const r = validateFactory(v01Files(withDoors(['cli', 'mcp'])), target);
    expect(r.problems).toEqual([]);
    expect(r.config?.policy.decisionDoors).toEqual(['cli', 'mcp']);
    expect(r.config?.policy.decisionDoorsSet).toBe(true);
  });

  it('[cli, console, mcp] and an out-of-order list: in the order of DECISION_DOORS', () => {
    expect(
      validateFactory(v01Files(withDoors(['cli', 'console', 'mcp'])), target).config?.policy.decisionDoors,
    ).toEqual(['cli', 'console', 'mcp']);
    expect(validateFactory(v01Files(withDoors(['chat', 'cli'])), target).config?.policy.decisionDoors).toEqual([
      'cli',
      'chat',
    ]);
  });

  it('refused with one problem each: missing cli, an unknown name, a duplicate, empty', () => {
    const cases: [unknown, string][] = [
      [['console', 'mcp'], 'decisionDoors must include cli'],
      [['cli', 'web'], "decisionDoors: unknown door 'web'; the doors are cli, console, mcp, chat"],
      [['cli', 'mcp', 'mcp'], "decisionDoors: door 'mcp' is listed twice"],
      [[], 'decisionDoors must not be empty: it must include cli'],
    ];
    for (const [value, message] of cases) {
      const r = validateFactory(v01Files(withDoors(value)), target);
      const label = JSON.stringify(value);
      expect(r.config, label).toBeNull();
      expect(r.problems, label).toHaveLength(1);
      expect(r.problems[0]?.message, label).toBe(`'spec.decisionDoors': ${message}`);
      expect(r.problems[0]?.rule, label).toBe('policy.decision-doors');
      expect(r.problems[0]?.file, label).toBe('.factory/policies/local.yaml');
    }
  });

  it('a pack repo’s own policy cannot set it', () => {
    const pack = filesOf({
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
        spec: { decisionDoors: ['cli', 'mcp'] },
      }),
    });
    const r = validateFactory(pack, target);
    expect(r.problems.map((p) => `${p.file} ${p.rule}`)).toEqual(['policies/baseline.yaml unsupported-in-v0.1']);
  });

  it('a listed core pack policy cannot widen the doors', () => {
    const r = loadWithPack({
      files: v01Files((d) => {
        d.factory.spec.policies = ['local', 'core:baseline'];
      }),
      ...target,
      packPolicies: new Map([['baseline', { decisionDoors: ['cli', 'console', 'mcp', 'chat'] } as PolicySpec]]),
    });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.config.policy.decisionDoors).toEqual(['cli', 'console']);
  });
});

describe('decisionDoors combine floor', () => {
  const doors = (local: PolicySpec[], packs: PolicySpec[] = []) =>
    combine({ builtIn: BUILT_IN_POLICY, local, packs }).decisionDoors;
  it('a pack’s doors are dropped; two local policies keep only the doors both list (cli stays)', () => {
    expect(doors([], [{ decisionDoors: ['cli', 'mcp'] }])).toBeUndefined();
    expect(doors([{ decisionDoors: ['cli', 'mcp'] }])).toEqual(['cli', 'mcp']);
    expect(doors([{ decisionDoors: ['cli', 'console', 'mcp'] }, { decisionDoors: ['cli', 'mcp', 'chat'] }])).toEqual([
      'cli',
      'mcp',
    ]);
  });
});

describe('decisionDoors in explain and the subset table', () => {
  it('absent: one row with the default, from the built-in default', () => {
    const r = explainTree(v01Files(), { controlRepo: target.controlRepo });
    expect(r.problems).toEqual([]);
    const row = r.rows.find((x) => x.path === 'policy.decisionDoors');
    expect(row?.value).toEqual(['cli', 'console']);
    expect(row?.origin).toBe('built-in');
  });

  it('set: the list from the local policy', () => {
    const r = explainTree(v01Files(withDoors(['cli', 'console', 'mcp'])), { controlRepo: target.controlRepo });
    expect(r.problems).toEqual([]);
    const row = r.rows.find((x) => x.path === 'policy.decisionDoors');
    expect(row?.value).toEqual(['cli', 'console', 'mcp']);
    expect(row?.origin).toMatchObject({ file: '.factory/policies/local.yaml' });
  });

  it('refused: explain reports the problem', () => {
    const r = explainTree(v01Files(withDoors(['console'])), { controlRepo: target.controlRepo });
    expect(r.problems.map((p) => p.message)).toEqual(["'spec.decisionDoors': decisionDoors must include cli"]);
  });

  it('the leaf is an enforced row', () => {
    expect(subsetRow('policy:spec.decisionDoors')?.class).toBe('enforced');
  });
});

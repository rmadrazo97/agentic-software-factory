// Autonomy AU-3, AU-4, AU-5 (docs/poc/plan-autonomy.md §3, §4 line 1): the policy switches
// `fixSteps`, `followUpOnExhausted`, `reviewAgent` and `mergeTiers.autoMerge.mode: agent-reviewed`.
// Absent: the effective config is exactly as before. Present but invalid: refused with a named
// problem. Rules a person merges: a pack policy can set none of them, and the combine floor drops
// a pack's value. `agent-reviewed` with no review agent in force is refused (it would never merge).
import type { PolicySpec } from '@asf/api';
import { describe, expect, it } from 'vitest';
import { stringify } from 'yaml';
import { BUILT_IN_POLICY, combine } from './combine/table.js';
import { explainTree } from './explain/index.js';
import { AGENT_REVIEWED_RULE } from './guardrails.js';
import { loadWithPack, validateFactory } from './loader.js';
import { subsetRow } from './subset-table.js';
import { filesOf } from './testing/tree-files.js';
import type { V01Docs } from './testing/v01.js';
import { v01Files } from './testing/v01.js';

const target = { commit: 'c'.repeat(40), controlRepo: { owner: 'octocat', name: 'control' } };
const DOCS = { paths: ['docs/**'], maxLines: 50, require: ['ci'] };

const withSpec =
  (over: Record<string, unknown>) =>
  (d: V01Docs): void => {
    Object.assign(d.policy.spec, over);
  };

const withMode = (mode: string) => (d: V01Docs) => {
  d.policy.spec.mergeTiers = { ...d.policy.spec.mergeTiers, autoMerge: { ...DOCS, mode } } as never;
};

function packTree(spec: Record<string, unknown>) {
  return filesOf({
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
}

describe('autonomy switches: absent is today’s behaviour', () => {
  it('the effective policy carries none of them when no policy sets them', () => {
    const r = validateFactory(v01Files(), target);
    expect(r.problems).toEqual([]);
    const policy = (r.config?.policy ?? {}) as unknown as Record<string, unknown>;
    expect(policy).toBeDefined();
    for (const k of ['fixSteps', 'followUpOnExhausted', 'reviewAgent']) expect(Object.hasOwn(policy, k), k).toBe(false);
  });
});

describe('AU-3: fixSteps and followUpOnExhausted', () => {
  it.each([0, 1, 2, 5])('fixSteps %i is accepted and carried', (n) => {
    const r = validateFactory(v01Files(withSpec({ fixSteps: n })), target);
    expect(r.problems).toEqual([]);
    expect(r.config?.policy.fixSteps).toBe(n);
  });

  it.each([6, -1, 1.5, '2'])('fixSteps %p is refused by the schema (at most 5)', (n) => {
    const r = validateFactory(v01Files(withSpec({ fixSteps: n })), target);
    expect(r.problems.length).toBeGreaterThan(0);
    expect(r.config).toBeNull();
  });

  it('followUpOnExhausted true is carried; false reads as absent', () => {
    expect(validateFactory(v01Files(withSpec({ followUpOnExhausted: true })), target).config?.policy).toMatchObject({
      followUpOnExhausted: true,
    });
    const off = validateFactory(v01Files(withSpec({ followUpOnExhausted: false })), target);
    expect(off.problems).toEqual([]);
    expect(Object.hasOwn(off.config?.policy ?? {}, 'followUpOnExhausted')).toBe(false);
  });

  it('followUpOnExhausted that is not a boolean is refused', () => {
    expect(validateFactory(v01Files(withSpec({ followUpOnExhausted: 'yes' })), target).config).toBeNull();
  });
});

describe('AU-4: reviewAgent', () => {
  it('reviewAgent {} turns it on with fixOn high and medium', () => {
    const r = validateFactory(v01Files(withSpec({ reviewAgent: {} })), target);
    expect(r.problems).toEqual([]);
    expect(r.config?.policy.reviewAgent).toEqual({ fixOn: ['high', 'medium'] });
  });

  it('fixOn is carried as given', () => {
    const r = validateFactory(v01Files(withSpec({ reviewAgent: { fixOn: ['high'] } })), target);
    expect(r.config?.policy.reviewAgent).toEqual({ fixOn: ['high'] });
  });

  it.each([
    ['an empty fixOn', { fixOn: [] }],
    ['an unknown severity', { fixOn: ['critical'] }],
    ['an unknown key', { model: 'x' }],
    ['not an object', true],
  ])('%s is refused', (_name, reviewAgent) => {
    const r = validateFactory(v01Files(withSpec({ reviewAgent })), target);
    expect(r.problems.length).toBeGreaterThan(0);
    expect(r.config).toBeNull();
  });
});

describe('AU-5: mode agent-reviewed', () => {
  it('accepted with a review agent in force; the effective config carries it', () => {
    const r = validateFactory(
      v01Files((d) => {
        withMode('agent-reviewed')(d);
        withSpec({ reviewAgent: {} })(d);
      }),
      target,
    );
    expect(r.problems).toEqual([]);
    expect(r.config?.policy.autoMerge?.mode).toBe('agent-reviewed');
  });

  it('refused with no review agent in force, naming the rule', () => {
    const r = validateFactory(v01Files(withMode('agent-reviewed')), target);
    expect(r.problems.map((p) => p.rule)).toEqual([AGENT_REVIEWED_RULE]);
    expect(r.problems[0]?.message).toContain('reviewAgent');
    expect(r.config).toBeNull();
  });

  it('combine: a pack can narrow low-risk to agent-reviewed, never widen agent-reviewed to low-risk', () => {
    const on = (mode: string): PolicySpec => ({ mergeTiers: { autoMerge: { ...DOCS, mode } } }) as PolicySpec;
    const mode = (local: PolicySpec[], packs: PolicySpec[]) =>
      combine({ builtIn: BUILT_IN_POLICY, local, packs }).mergeTiers?.autoMerge?.mode;
    expect(mode([on('low-risk')], [on('agent-reviewed')])).toBe('agent-reviewed');
    expect(mode([on('agent-reviewed')], [on('low-risk')])).toBe('agent-reviewed');
    expect(mode([on('agent-reviewed')], [on('report-only')])).toBe('report-only');
    // No mode in the base: the pack's mode is a grant, dropped.
    expect(mode([{ mergeTiers: { autoMerge: DOCS } }], [on('agent-reviewed')])).toBeUndefined();
  });
});

describe('§4 line 1: rules a person merges', () => {
  it.each([
    ['fixSteps', { fixSteps: 1 }],
    ['followUpOnExhausted', { followUpOnExhausted: true }],
    ['reviewAgent', { reviewAgent: {} }],
    ['mode agent-reviewed', { mergeTiers: { autoMerge: { ...DOCS, mode: 'agent-reviewed' } } }],
  ])('a pack repo policy that sets %s is refused', (_name, spec) => {
    const r = validateFactory(packTree(spec), target);
    expect(r.problems.map((p) => `${p.file} ${p.rule}`)).toEqual(['policies/baseline.yaml unsupported-in-v0.1']);
    expect(r.problems[0]?.message).toContain('pack policy');
  });

  it('a listed core pack policy’s values are dropped by the combine floor', () => {
    const files = v01Files((d) => {
      d.factory.spec.policies = ['local', 'core:baseline'];
    });
    const r = loadWithPack({
      files,
      ...target,
      packPolicies: new Map([
        ['baseline', { fixSteps: 5, followUpOnExhausted: true, reviewAgent: { fixOn: ['low'] } }],
      ]),
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const policy = r.config.policy as unknown as Record<string, unknown>;
    for (const k of ['fixSteps', 'followUpOnExhausted', 'reviewAgent']) expect(Object.hasOwn(policy, k), k).toBe(false);
  });

  it('combine: the local policies meet (lower budget, both hand over, common fixOn); a pack changes nothing', () => {
    const local: PolicySpec[] = [
      { fixSteps: 3, followUpOnExhausted: true, reviewAgent: { fixOn: ['high', 'medium'] } },
      { fixSteps: 4, followUpOnExhausted: true, reviewAgent: { fixOn: ['high', 'low'] } },
    ];
    const c = combine({ builtIn: BUILT_IN_POLICY, local, packs: [] });
    expect(c.fixSteps).toBe(3);
    expect(c.followUpOnExhausted).toBe(true);
    expect(c.reviewAgent?.fixOn).toEqual(['high']);
    const withPack = combine({
      builtIn: BUILT_IN_POLICY,
      local: [local[0] as PolicySpec],
      packs: [{ fixSteps: 5, followUpOnExhausted: false, reviewAgent: { fixOn: ['low'] } }],
    });
    expect(withPack.fixSteps).toBe(3);
    expect(withPack.followUpOnExhausted).toBe(true);
    expect(withPack.reviewAgent?.fixOn).toEqual(['high', 'medium']);
  });

  it('the leaves are enforced', () => {
    for (const p of ['fixSteps', 'followUpOnExhausted', 'reviewAgent', 'reviewAgent.fixOn']) {
      expect(subsetRow(`policy:spec.${p}`)?.class, p).toBe('enforced');
    }
  });
});

describe('explain shows the switches where a policy sets them', () => {
  it('rows for fixSteps, followUpOnExhausted and reviewAgent.fixOn', () => {
    const files = v01Files(withSpec({ fixSteps: 3, followUpOnExhausted: true, reviewAgent: {} }));
    const rows = explainTree(files, { controlRepo: target.controlRepo }).rows;
    const value = (suffix: string) => rows.find((r) => r.path.endsWith(suffix))?.value;
    expect(value('.fixSteps')).toBe(3);
    expect(value('.followUpOnExhausted')).toBe(true);
    expect(value('.reviewAgent.fixOn')).toEqual(['high', 'medium']);
  });

  it('no rows when no policy sets them', () => {
    const rows = explainTree(v01Files(), { controlRepo: target.controlRepo }).rows;
    expect(rows.filter((r) => /fixSteps|followUpOnExhausted|reviewAgent/.test(r.path))).toEqual([]);
  });
});

// S-M5 (whole-release review): `conflictSteps`, the switch and budget of AU-12's conflict fix.
describe('S-M5: conflictSteps', () => {
  it('absent stays absent', () => {
    const policy = validateFactory(v01Files(), target).config?.policy as unknown as Record<string, unknown>;
    expect(Object.hasOwn(policy, 'conflictSteps')).toBe(false);
  });

  it.each([0, 1, 5])('conflictSteps %i is accepted and carried', (n) => {
    const r = validateFactory(v01Files(withSpec({ conflictSteps: n })), target);
    expect(r.problems).toEqual([]);
    expect(r.config?.policy.conflictSteps).toBe(n);
  });

  it.each([6, -1, 1.5, '1'])('conflictSteps %p is refused by the schema', (n) => {
    const r = validateFactory(v01Files(withSpec({ conflictSteps: n })), target);
    expect(r.problems.length).toBeGreaterThan(0);
    expect(r.config).toBeNull();
  });

  it('a pack repo policy that sets it is refused; a listed pack policy’s value is dropped', () => {
    const r = validateFactory(packTree({ conflictSteps: 1 }), target);
    expect(r.problems.map((p) => `${p.file} ${p.rule}`)).toEqual(['policies/baseline.yaml unsupported-in-v0.1']);
    const loaded = loadWithPack({
      files: v01Files((d) => {
        d.factory.spec.policies = ['local', 'core:baseline'];
      }),
      ...target,
      packPolicies: new Map([['baseline', { conflictSteps: 5 }]]),
    });
    expect(loaded.ok).toBe(true);
    if (loaded.ok) expect(Object.hasOwn(loaded.config.policy, 'conflictSteps')).toBe(false);
    expect(subsetRow('policy:spec.conflictSteps')?.class).toBe('enforced');
  });

  it('combine: the lower budget wins between local policies; a pack changes nothing', () => {
    const c = (local: PolicySpec[], packs: PolicySpec[] = []) =>
      combine({ builtIn: BUILT_IN_POLICY, local, packs }).conflictSteps;
    expect(c([{ conflictSteps: 2 }, { conflictSteps: 0 }])).toBe(0);
    expect(c([{ conflictSteps: 2 }, {}])).toBe(2);
    expect(c([{ conflictSteps: 1 }], [{ conflictSteps: 5 }])).toBe(1);
    expect(c([{}], [{ conflictSteps: 5 }])).toBeUndefined();
  });

  it('explain shows it where a policy sets it', () => {
    const rows = explainTree(v01Files(withSpec({ conflictSteps: 2 })), { controlRepo: target.controlRepo }).rows;
    expect(rows.find((r) => r.path.endsWith('.conflictSteps'))?.value).toBe(2);
    const none = explainTree(v01Files(), { controlRepo: target.controlRepo }).rows;
    expect(none.filter((r) => r.path.includes('conflictSteps'))).toEqual([]);
  });
});

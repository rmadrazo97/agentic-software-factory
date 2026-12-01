// V6-2 acceptance (plan-v0.6 §3.6, §8): `Runner.sandbox` and `ceilings.{isolation, egress,
// allowHosts}` are enforced. The min rule over two policies; a pack policy cannot weaken any of
// the three (inv-25); a Runner weaker or wider than its ceilings fails validation; the spec half
// of inv-50's table (ceiling × runner); scenario (bi) at the unit level.
import type { IsolationLevel, PolicySpec } from '@asf/api';
import { ISOLATION_ORDER } from '@asf/api';
import { describe, expect, it } from 'vitest';
import { BUILT_IN_POLICY, combine } from './combine/table.js';
import { explain } from './explain/index.js';
import { loadWithPack, validateFactory } from './loader.js';
import {
  effectiveSandbox,
  effectiveSandboxCeilings,
  egressWithin,
  isolationWithin,
  RUNNER_SANDBOX_DEFAULTS,
} from './sandbox.js';
import type { V01Docs } from './testing/v01.js';
import { v01Files } from './testing/v01.js';

const target = { commit: 'c'.repeat(40), controlRepo: { owner: 'octocat', name: 'control' } };
type Edit = (d: V01Docs) => void;

const run = (edit: Edit) => validateFactory(v01Files(edit), target);
const rules = (edit: Edit) => run(edit).problems.map((p) => p.rule);
const sandbox = (s: NonNullable<V01Docs['factory']['spec']['runners']['default']['sandbox']>): Edit => {
  return (d) => {
    d.factory.spec.runners.default.sandbox = s;
  };
};
const ceilings = (c: NonNullable<V01Docs['policy']['spec']['ceilings']>): Edit => {
  return (d) => {
    d.policy.spec.ceilings = { ...d.policy.spec.ceilings, ...c };
  };
};
const both =
  (...edits: Edit[]): Edit =>
  (d) => {
    for (const e of edits) e(d);
  };

describe('the min rule over two policies', () => {
  const local = (a: PolicySpec, b: PolicySpec) => combine({ builtIn: BUILT_IN_POLICY, local: [a, b], packs: [] });

  it.each([
    ['vm', 'container', 'vm'],
    ['container', 'gvisor', 'gvisor'],
    ['container', 'container', 'container'],
  ] as const)('isolation %s and %s: %s (the strongest ceiling wins)', (a, b, out) => {
    expect(local({ ceilings: { isolation: a } }, { ceilings: { isolation: b } }).ceilings?.isolation).toBe(out);
  });

  it.each([
    ['open', 'package-mirrors', 'package-mirrors'],
    ['open', 'none', 'none'],
    ['open', 'open', 'open'],
  ] as const)('egress %s and %s: %s (the narrowest wins)', (a, b, out) => {
    expect(local({ ceilings: { egress: a } }, { ceilings: { egress: b } }).ceilings?.egress).toBe(out);
  });

  it('allowHosts intersect; one policy unset adds no constraint', () => {
    expect(
      local(
        { ceilings: { allowHosts: ['a.example.com', 'b.example.com'] } },
        { ceilings: { allowHosts: ['b.example.com'] } },
      ).ceilings?.allowHosts,
    ).toEqual(['b.example.com']);
    expect(local({ ceilings: { allowHosts: ['a.example.com'] } }, {}).ceilings?.allowHosts).toEqual(['a.example.com']);
  });

  it('a local policy moves the built-in default; nothing set keeps vm and package-mirrors', () => {
    expect(local({}, {}).ceilings).toMatchObject({ isolation: 'vm', egress: 'package-mirrors' });
    expect(local({}, {}).ceilings?.allowHosts).toBeUndefined();
    expect(local({ ceilings: { isolation: 'container', egress: 'open' } }, {}).ceilings).toMatchObject({
      isolation: 'container',
      egress: 'open',
    });
  });

  it('the local policy and a pack policy combine by min through the loader', () => {
    const files = v01Files(
      both(
        (d) => {
          d.factory.spec.policies = ['local', 'core:baseline'];
        },
        ceilings({ isolation: 'container', egress: 'open', allowHosts: ['a.example.com', 'b.example.com'] }),
      ),
    );
    const r = loadWithPack({
      files,
      ...target,
      packPolicies: new Map([
        ['baseline', { ceilings: { isolation: 'gvisor', egress: 'none', allowHosts: ['b.example.com'] } }],
      ]),
    });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.config.policy.ceilings).toMatchObject({
        isolation: 'gvisor',
        egress: 'none',
        allowHosts: ['b.example.com'],
      });
      // The default runner states nothing: vm (stronger is allowed) and the default egress narrowed.
      expect(r.config.lane.sandbox).toEqual({ isolation: 'vm', egress: 'none', allowHosts: [] });
    }
  });
});

describe('a pack policy cannot weaken (inv-25)', () => {
  const withPack = (pack: PolicySpec, edit: Edit = () => {}) =>
    loadWithPack({
      files: v01Files(
        both((d) => {
          d.factory.spec.policies = ['local', 'core:baseline'];
        }, edit),
      ),
      ...target,
      packPolicies: new Map([['baseline', pack]]),
    });
  const problemRules = (r: ReturnType<typeof withPack>) => (r.ok ? [] : r.problems.map((p) => p.rule));

  it('isolation container in a pack policy has no effect: a container runner is still refused', () => {
    const r = withPack({ ceilings: { isolation: 'container' } }, sandbox({ isolation: 'container' }));
    expect(problemRules(r)).toEqual(['guardrail.ceiling-isolation']);
    const plain = withPack({ ceilings: { isolation: 'container' } });
    expect(plain.ok && plain.config.policy.ceilings.isolation).toBe('vm');
  });

  it('egress open in a pack policy has no effect: an open runner is still refused', () => {
    expect(problemRules(withPack({ ceilings: { egress: 'open' } }, sandbox({ egress: 'open' })))).toEqual([
      'guardrail.ceiling-egress',
    ]);
  });

  it('allowHosts in a pack policy grants no host the local policies do not', () => {
    const r = withPack({ ceilings: { allowHosts: ['api.stripe.com'] } }, sandbox({ allowHosts: ['api.stripe.com'] }));
    expect(problemRules(r)).toEqual(['guardrail.ceiling-allow-hosts']);
    const plain = withPack({ ceilings: { allowHosts: ['api.stripe.com'] } });
    expect(plain.ok && plain.config.policy.ceilings.allowHosts).toEqual([]);
  });

  it('a pack policy tightens all three, and the runner is then held to the tighter value', () => {
    const local = ceilings({ isolation: 'container', egress: 'open', allowHosts: ['a.example.com', 'b.example.com'] });
    const pack: PolicySpec = {
      ceilings: { isolation: 'vm', egress: 'package-mirrors', allowHosts: ['a.example.com'] },
    };
    const ok = withPack(
      pack,
      both(local, sandbox({ isolation: 'vm', egress: 'package-mirrors', allowHosts: ['a.example.com'] })),
    );
    expect(ok.ok && ok.config.lane.sandbox).toEqual({
      isolation: 'vm',
      egress: 'package-mirrors',
      allowHosts: ['a.example.com'],
    });
    const over = withPack(
      pack,
      both(local, sandbox({ isolation: 'gvisor', egress: 'open', allowHosts: ['b.example.com'] })),
    );
    expect(problemRules(over)).toEqual([
      'guardrail.ceiling-isolation',
      'guardrail.ceiling-egress',
      'guardrail.ceiling-allow-hosts',
    ]);
  });
});

describe('a Runner is held to its ceilings (checked, never clamped)', () => {
  it('the defaults: an empty sandbox block is accepted as vm, package-mirrors, no host', () => {
    const r = run(sandbox({}));
    expect(r.problems).toEqual([]);
    expect(r.config?.lane.sandbox).toEqual({ isolation: 'vm', egress: 'package-mirrors', allowHosts: [] });
    expect(r.config?.policy.ceilings).toMatchObject({ isolation: 'vm', egress: 'package-mirrors', allowHosts: [] });
  });

  it('scenario (bi): isolation container with no local ceiling fails; with ceilings.isolation container it is accepted', () => {
    const refused = run(sandbox({ isolation: 'container' }));
    expect(refused.config).toBeNull();
    expect(refused.problems.map((p) => `${p.file}:${p.line} ${p.rule}`)).toEqual([
      '.factory/factory.yaml:22 guardrail.ceiling-isolation',
    ]);
    expect(refused.problems[0]?.message).toContain('the built-in default');
    const accepted = run(both(sandbox({ isolation: 'container' }), ceilings({ isolation: 'container' })));
    expect(accepted.problems).toEqual([]);
    expect(accepted.config?.lane.sandbox?.isolation).toBe('container');
    expect(accepted.config?.policy.ceilings.isolation).toBe('container');
  });

  it('egress wider than the ceiling fails at its line; open needs a local ceiling', () => {
    expect(rules(sandbox({ egress: 'open' }))).toEqual(['guardrail.ceiling-egress']);
    expect(rules(both(sandbox({ egress: 'package-mirrors' }), ceilings({ egress: 'none' })))).toEqual([
      'guardrail.ceiling-egress',
    ]);
    const open = run(both(sandbox({ egress: 'open' }), ceilings({ egress: 'open' })));
    expect(open.problems).toEqual([]);
    expect(open.config?.lane.sandbox?.egress).toBe('open');
  });

  it('an unset egress takes the default narrowed to the ceiling, never a problem', () => {
    const r = run(ceilings({ egress: 'none' }));
    expect(r.problems).toEqual([]);
    expect(r.config?.lane.sandbox?.egress).toBe('none');
  });

  it('allowHosts: each host must be listed by ceilings.allowHosts; unset allows none', () => {
    const none = run(sandbox({ allowHosts: ['api.stripe.com'] }));
    expect(none.problems.map((p) => p.rule)).toEqual(['guardrail.ceiling-allow-hosts']);
    expect(none.problems[0]?.message).toContain('no policy sets ceilings.allowHosts');
    const some = run(
      both(
        sandbox({ allowHosts: ['api.stripe.com', 'evil.example.com'] }),
        ceilings({ allowHosts: ['api.stripe.com'] }),
      ),
    );
    expect(some.problems.map((p) => `${p.line} ${p.rule}`)).toEqual(['24 guardrail.ceiling-allow-hosts']);
    const ok = run(both(sandbox({ allowHosts: ['api.stripe.com'] }), ceilings({ allowHosts: ['api.stripe.com'] })));
    expect(ok.problems).toEqual([]);
    expect(ok.config?.lane.sandbox?.allowHosts).toEqual(['api.stripe.com']);
    expect(ok.config?.policy.ceilings.allowHosts).toEqual(['api.stripe.com']);
  });

  it('an IP literal, single label or local-only name is refused by the subset layer', () => {
    expect(
      rules(both(sandbox({ allowHosts: ['169.254.169.254'] }), ceilings({ allowHosts: ['169.254.169.254'] }))),
    ).toEqual(['unsupported-in-v0.1', 'unsupported-in-v0.1']);
    expect(rules(ceilings({ allowHosts: ['db.internal'] }))).toEqual(['unsupported-in-v0.1']);
  });

  it('every runner is checked, not only the default (the second is also refused as a runner)', () => {
    expect(
      rules((d) => {
        d.factory.spec.runners.deep = {
          harness: { type: 'claude-code', version: '2.1.7' },
          model: 'tier/coding-mid',
          sandbox: { isolation: 'gvisor' },
        };
      }),
    ).toContain('guardrail.ceiling-isolation');
  });
});

describe('inv-50, the spec half: ceiling × runner', () => {
  const levels: (IsolationLevel | undefined)[] = [undefined, ...ISOLATION_ORDER];
  const rank = (i: IsolationLevel) => ISOLATION_ORDER.indexOf(i);
  const cases = ISOLATION_ORDER.flatMap((ceiling) => levels.map((runner) => [ceiling, runner] as const));

  it.each(cases)('ceiling %s, runner %s', (ceiling, runner) => {
    const r = run(both(ceilings({ isolation: ceiling }), runner ? sandbox({ isolation: runner }) : () => {}));
    const accepted = runner === undefined || rank(runner) <= rank(ceiling);
    expect(r.problems.map((p) => p.rule)).toEqual(accepted ? [] : ['guardrail.ceiling-isolation']);
    if (accepted) {
      const lane = r.config?.lane.sandbox;
      expect(lane?.isolation).toBe(runner ?? 'vm');
      // Never weaker than the ceiling: what the service must then deliver is at least this.
      expect(isolationWithin(lane?.isolation as string, ceiling)).toBe(true);
    }
  });

  it('the helpers fail closed on unknown values', () => {
    expect(isolationWithin('poc-vm', 'container')).toBe(false);
    expect(isolationWithin('vm', 'bogus')).toBe(true);
    expect(isolationWithin('gvisor', 'bogus')).toBe(false);
    expect(egressWithin('bogus', 'open')).toBe(false);
    expect(egressWithin('package-mirrors', 'bogus')).toBe(false);
    expect(egressWithin('none', 'bogus')).toBe(true);
  });

  it('effectiveSandbox is total: a value above its ceiling becomes the ceiling, an unlisted host is dropped', () => {
    const c = { isolation: 'vm' as const, egress: 'none' as const, allowHosts: ['a.example.com'] };
    expect(
      effectiveSandbox({ isolation: 'container', egress: 'open', allowHosts: ['a.example.com', 'b.example.com'] }, c),
    ).toEqual({
      isolation: 'vm',
      egress: 'none',
      allowHosts: ['a.example.com'],
    });
    expect(effectiveSandbox(undefined, { isolation: null, egress: null, allowHosts: null })).toEqual({
      isolation: 'vm',
      egress: 'none',
      allowHosts: [],
    });
    expect(effectiveSandboxCeilings({ isolation: null, egress: null, allowHosts: null })).toEqual({
      isolation: 'vm',
      egress: 'none',
      allowHosts: [],
    });
    expect(RUNNER_SANDBOX_DEFAULTS).toEqual({ isolation: 'vm', egress: 'package-mirrors' });
  });
});

describe('explain carries the sandbox', () => {
  it('lane.sandbox and the three ceilings are rows equal to the effective config, with origins', () => {
    const edit = both(
      sandbox({ isolation: 'gvisor', allowHosts: ['api.stripe.com'] }),
      ceilings({ isolation: 'container', egress: 'none', allowHosts: ['api.stripe.com'] }),
    );
    const r = explain(v01Files(edit), undefined, { controlRepo: target.controlRepo });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const row = (p: string) => r.rows.find((x) => x.path === p);
    const F = '.factory/factory.yaml';
    const P = '.factory/policies/local.yaml';
    expect(row('lane.sandbox.isolation')).toEqual({
      path: 'lane.sandbox.isolation',
      value: 'gvisor',
      origin: { file: F, line: 22 },
      bound: { by: 'policy.ceilings.isolation', value: 'container' },
    });
    // Unset in the runner, the default (package-mirrors) narrowed by the local ceiling: its line.
    expect(row('lane.sandbox.egress')).toMatchObject({ value: 'none', origin: { file: P } });
    expect(row('lane.sandbox.allowHosts')).toMatchObject({ value: ['api.stripe.com'], origin: { file: F, line: 23 } });
    expect(row('policy.ceilings.allowHosts')).toMatchObject({ value: ['api.stripe.com'], origin: { file: P } });
  });

  it('with nothing set: built-in rows, no host', () => {
    const r = explain(v01Files(), 'lane.sandbox', { controlRepo: target.controlRepo });
    expect(r.ok && r.rows).toEqual([
      {
        path: 'lane.sandbox.isolation',
        value: 'vm',
        origin: 'built-in',
        bound: { by: 'policy.ceilings.isolation', value: 'vm' },
      },
      {
        path: 'lane.sandbox.egress',
        value: 'package-mirrors',
        origin: 'built-in',
        bound: { by: 'policy.ceilings.egress', value: 'package-mirrors' },
      },
      { path: 'lane.sandbox.allowHosts', value: [], origin: 'built-in' },
    ]);
    const c = explain(v01Files(), 'policy.ceilings.allowHosts', { controlRepo: target.controlRepo });
    expect(c.ok && c.rows).toEqual([{ path: 'policy.ceilings.allowHosts', value: [], origin: 'built-in' }]);
  });
});

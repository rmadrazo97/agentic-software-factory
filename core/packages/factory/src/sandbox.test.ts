// plan-ofs WP2b: the copied sandbox.ts's tests, ported from S/sandbox.test.ts to OFS inputs. In
// profile 1 the run sandbox is `networkPolicy` (§5.6) and the runner's `x-asf.isolation`; the
// ceilings are `x-asf.policy.ceilings`. Checked, never clamped (S5); unset grants nothing (S6).
// Not ported: the pack-policy tests (profile 1 has no pack policies, §8.5) and explain (WP8).
import type { IsolationLevel } from '@asf/api';
import { ISOLATION_ORDER } from '@asf/api';
import { describe, expect, it } from 'vitest';
import {
  effectiveSandbox,
  effectiveSandboxCeilings,
  egressWithin,
  isolationWithin,
  RUNNER_SANDBOX_DEFAULTS,
} from './sandbox.js';
import { codes, configOf, edited, load, policy, run, type TreeSpec } from './testing/tree.js';
import { defaultSandboxOf } from './view.js';

type Edit = (s: TreeSpec) => void;
const isolation =
  (i: IsolationLevel | undefined): Edit =>
  (s) => {
    const x = s.runners.sandbox?.['x-asf'] as Record<string, unknown>;
    if (i === undefined) delete x.isolation;
    else x.isolation = i;
  };
const network =
  (np: unknown): Edit =>
  (s) => {
    s.factory.networkPolicy = np;
  };
const ceilings =
  (c: Record<string, unknown>): Edit =>
  (s) => {
    policy(s).ceilings = { ...(policy(s).ceilings as object), ...c };
  };
const all = (...edits: Edit[]) =>
  edited((s) => {
    for (const e of edits) e(s);
  });

describe('§5.6, inverted: networkPolicy is the legacy egress and allowHosts', () => {
  it.each([
    ['{}', {}, { egress: 'none' }],
    ['{allowedHosts}', { allowedHosts: ['a.example.com'] }, { egress: 'none', allowHosts: ['a.example.com'] }],
    ['package mirrors', { allowedHosts: [], 'x-asf': { packageMirrors: true } }, { egress: 'package-mirrors' }],
    [
      'package mirrors and hosts',
      { allowedHosts: ['a.example.com'], 'x-asf': { packageMirrors: true } },
      { egress: 'package-mirrors', allowHosts: ['a.example.com'] },
    ],
    ['null (open)', null, { egress: 'open' }],
  ])('%s', (_, np, want) => {
    const { view } = load(all(network(np), isolation(undefined)));
    expect(defaultSandboxOf(view)).toEqual(want);
  });
});

describe('inv-50, the spec half: ceiling × runner isolation', () => {
  const levels: (IsolationLevel | undefined)[] = [undefined, ...ISOLATION_ORDER];
  const rank = (i: IsolationLevel) => ISOLATION_ORDER.indexOf(i);
  const cases = ISOLATION_ORDER.flatMap((ceiling) => levels.map((runner) => [ceiling, runner] as const));

  it.each(cases)('ceiling %s, runner %s', (ceiling, runner) => {
    const r = run(all(ceilings({ isolation: ceiling }), isolation(runner)));
    const accepted = runner === undefined || rank(runner) <= rank(ceiling);
    expect(codes(r)).toEqual(accepted ? [] : ['guardrail.ceiling-isolation']);
    if (accepted) {
      const lane = configOf(r).lane.sandbox;
      expect(lane?.isolation).toBe(runner ?? 'vm');
      expect(isolationWithin(lane?.isolation as string, ceiling)).toBe(true);
    }
  });

  it('the refusal names the runner file and its line', () => {
    const r = run(all(isolation('container')));
    expect(r.ok ? null : r.problems.map((p) => [p.file, p.line])).toEqual([['runners/sandbox.yaml', 9]]);
  });
});

describe('S5: egress and hosts are held to their ceilings (checked, never clamped)', () => {
  it('the built-in default allows package mirrors; open needs the policy to set ceilings.egress', () => {
    expect(codes(run(all(network(null))))).toEqual(['guardrail.ceiling-egress']);
    expect(configOf(run(all(network(null), ceilings({ egress: 'open' })))).lane.sandbox?.egress).toBe('open');
  });

  it('a ceiling of none refuses package mirrors, at the networkPolicy line', () => {
    const r = run(all(ceilings({ egress: 'none' })));
    expect(codes(r)).toEqual(['guardrail.ceiling-egress']);
    expect(r.ok ? null : r.problems[0]?.file).toBe('factory.yaml');
    expect(r.ok ? null : r.problems[0]?.line).toBeGreaterThan(1);
    expect(configOf(run(all(ceilings({ egress: 'none' }), network({})))).lane.sandbox?.egress).toBe('none');
  });

  it('S6: allowedHosts needs ceilings.allowHosts to list each host; unset allows none', () => {
    const hosts = network({ allowedHosts: ['a.example.com', 'b.example.com'] });
    expect(codes(run(all(hosts)))).toEqual(['guardrail.ceiling-allow-hosts', 'guardrail.ceiling-allow-hosts']);
    expect(codes(run(all(hosts, ceilings({ allowHosts: ['a.example.com'] }))))).toEqual([
      'guardrail.ceiling-allow-hosts',
    ]);
    const ok = configOf(run(all(hosts, ceilings({ allowHosts: ['a.example.com', 'b.example.com'] }))));
    expect(ok.lane.sandbox).toEqual({
      isolation: 'vm',
      egress: 'none',
      allowHosts: ['a.example.com', 'b.example.com'],
    });
    expect(ok.policy.ceilings.allowHosts).toEqual(['a.example.com', 'b.example.com']);
  });

  it('the next runner (x-asf.nextRunner) is held to the same ceilings', () => {
    const next = (s: TreeSpec) => {
      (s.factory['x-asf'] as Record<string, unknown>).nextRunner = {
        harness: { type: 'claude-code', version: '2.1.31' },
        model: 'tier/standard',
        sandbox: { isolation: 'container', egress: 'open' },
        limits: { maxTurns: 10, timeoutMinutes: 10 },
      };
    };
    expect(codes(run(all(next)))).toEqual(['guardrail.ceiling-isolation', 'guardrail.ceiling-egress']);
  });
});

describe('the helpers (copied verbatim)', () => {
  it('fail closed on unknown values', () => {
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
    ).toEqual({ isolation: 'vm', egress: 'none', allowHosts: ['a.example.com'] });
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

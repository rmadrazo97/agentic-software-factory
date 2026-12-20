// Operate from the console (docs/console-v2/operate-from-console-prd.md §4.7, work package A2):
// `x-asf.policy.access` in factory.yaml, OFS only (`@asf/spec` is frozen, so a legacy tree cannot set
// it). The x-asf schema accepts the two booleans and refuses anything else; the profile table
// classifies both leaves. The effective policy carries only the keys set to true: with none (absent,
// empty or false), it is today's, byte for byte (X-1). Off wins in the meet.
import { describe, expect, it } from 'vitest';
import { type AsfPolicySpec, meet } from './combine/table.js';
import { checkProfile } from './profile-table.js';
import { configOf, edited, load, policy, run } from './testing/tree.js';

const withAccess = (value: unknown) =>
  edited((s) => {
    policy(s).access = value;
  });

describe('OFS: x-asf.policy.access', () => {
  it.each([[{}], [{ fromGitHub: false }], [{ fromGitHub: false, remoteDecisions: false }]])(
    'accepts access: %j, and the effective config is today’s (X-1)',
    (value) => {
      const today = configOf(run(edited(() => {})));
      expect(today.policy).not.toHaveProperty('access');
      const c = configOf(run(withAccess(value)));
      expect(c.policy).not.toHaveProperty('access');
      expect(c).toEqual(today);
    },
  );

  it.each([
    [{ fromGitHub: true }, { fromGitHub: true }],
    [
      { fromGitHub: true, remoteDecisions: true },
      { fromGitHub: true, remoteDecisions: true },
    ],
    [{ fromGitHub: true, remoteDecisions: false }, { fromGitHub: true }],
    [{ fromGitHub: false, remoteDecisions: true }, { remoteDecisions: true }],
  ])('access: %j reaches the effective policy as %j, and nothing else moves', (value, expected) => {
    const today = configOf(run(edited(() => {})));
    const c = configOf(run(withAccess(value)));
    expect(c.policy.access).toEqual(expected);
    const { access: _, ...rest } = c.policy;
    expect({ ...c, policy: rest }).toEqual(today);
  });

  it.each([
    [{ fromGitHub: 'yes' }],
    [{ fromGitHub: null }],
    [{ remoteDecisions: 1 }],
    [{ fromGitHub: true, readers: ['*'] }],
    [true],
    [null],
    [[]],
  ])('refuses access: %j (x-asf schema)', (value) => {
    expect(() => load(withAccess(value))).toThrow();
  });

  it('the profile table classifies both leaves', () => {
    const doc = {
      'x-asf': { profile: 1, policy: { access: { fromGitHub: true, remoteDecisions: false } } },
    };
    const about = checkProfile('factory.schema.json', doc, 'factory.yaml').filter((d) => d.path?.includes('access'));
    expect(about).toEqual([]);
  });

  it('off wins in the meet, per key', () => {
    const both = (a: AsfPolicySpec, b: AsfPolicySpec) => meet(meet(meet({}, a), b), {});
    expect(
      both({ access: { fromGitHub: true, remoteDecisions: true } }, { access: { fromGitHub: false } }).access,
    ).toEqual({ fromGitHub: false, remoteDecisions: true });
    expect(both({ access: { fromGitHub: true } }, {}).access).toEqual({ fromGitHub: true });
    expect(both({}, {}).access).toBeUndefined();
  });
});

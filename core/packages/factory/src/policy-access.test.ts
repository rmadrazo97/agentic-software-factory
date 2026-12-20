// Operate from the console (docs/console-v2/operate-from-console-prd.md §4.7, work package A2):
// `x-asf.policy.access` in factory.yaml, OFS only (`@asf/spec` is frozen, so a legacy tree cannot set
// it). The x-asf schema accepts the two booleans and refuses anything else; the profile table
// classifies both leaves. The setting has no effect yet: with it absent, empty, false or true, the
// effective configuration is today's, byte for byte (X-1).
import { describe, expect, it } from 'vitest';
import { checkProfile } from './profile-table.js';
import { configOf, edited, load, policy, run } from './testing/tree.js';

const withAccess = (value: unknown) =>
  edited((s) => {
    policy(s).access = value;
  });

describe('OFS: x-asf.policy.access', () => {
  it.each([
    [{}],
    [{ fromGitHub: false }],
    [{ fromGitHub: true }],
    [{ fromGitHub: true, remoteDecisions: true }],
    [{ fromGitHub: false, remoteDecisions: false }],
    [{ remoteDecisions: true }],
  ])('accepts access: %j, and the effective config is today’s', (value) => {
    const today = configOf(run(edited(() => {})));
    expect(today.policy).not.toHaveProperty('access');
    const c = configOf(run(withAccess(value)));
    expect(c).toEqual(today);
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
});

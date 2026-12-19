// Context auto-merge (owner's request 2026-12-19) in the OFS layout: `x-asf.policy.context.autoMerge`
// in factory.yaml is the legacy `policy.spec.context.autoMerge` verbatim. Absent stays absent (X-1);
// `true` is on; anything else is refused by the x-asf schema; off wins in the combine.
import { describe, expect, it } from 'vitest';
import { type AsfPolicySpec, meet } from './combine/table.js';
import { configOf, edited, load, policy, run } from './testing/tree.js';

const withContext = (value: unknown) =>
  edited((s) => {
    policy(s).context = value;
  });

describe('OFS: x-asf.policy.context.autoMerge', () => {
  it('true: on in the effective config', () => {
    const c = configOf(run(withContext({ autoMerge: true })));
    expect(c.policy.context).toEqual({ autoMerge: true });
  });

  it('absent, empty and false: absent, and the effective config is today’s (X-1)', () => {
    const today = configOf(run(edited(() => {})));
    expect(today.policy).not.toHaveProperty('context');
    for (const value of [{}, { autoMerge: false }]) {
      const c = configOf(run(withContext(value)));
      expect(c.policy).not.toHaveProperty('context');
      expect(c).toEqual(today);
    }
  });

  it.each([[{ autoMerge: 'yes' }], [{ autoMerge: null }], [{ autoMerge: true, paths: ['src/**'] }], [true]])(
    'refuses context: %j (x-asf schema)',
    (value) => {
      expect(() => load(withContext(value))).toThrow();
    },
  );

  it('off wins in the meet', () => {
    const both = (a: AsfPolicySpec, b: AsfPolicySpec) => meet(meet(meet({}, a), b), {});
    expect(both({ context: { autoMerge: true } }, { context: { autoMerge: false } }).context).toEqual({
      autoMerge: false,
    });
    expect(both({ context: { autoMerge: true } }, {}).context).toEqual({ autoMerge: true });
    expect(both({}, {}).context).toBeUndefined();
  });
});

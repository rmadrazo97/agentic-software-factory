// Remote MCP door P6 (spec 3.2) in the OFS layout: `x-asf.policy.remoteMcp.{text,write}` in
// factory.yaml is the legacy `policy.spec.remoteMcp` verbatim. Absent stays absent (X-1); either
// `true` sets both switches; anything else is refused by the x-asf schema; off wins in the combine.
import { describe, expect, it } from 'vitest';
import { type AsfPolicySpec, meet } from './combine/table.js';
import { configOf, edited, load, policy, run } from './testing/tree.js';

const withRemote = (value: unknown) =>
  edited((s) => {
    policy(s).remoteMcp = value;
  });

describe('OFS: x-asf.policy.remoteMcp', () => {
  it('text or write true: set in the effective config, both switches named', () => {
    expect(configOf(run(withRemote({ write: true }))).policy.remoteMcp).toEqual({ text: false, write: true });
    expect(configOf(run(withRemote({ text: true, write: true }))).policy.remoteMcp).toEqual({
      text: true,
      write: true,
    });
  });

  it('absent, empty and false: absent, and the effective config is today’s (X-1)', () => {
    const today = configOf(run(edited(() => {})));
    expect(today.policy).not.toHaveProperty('remoteMcp');
    for (const value of [{}, { text: false, write: false }]) {
      const c = configOf(run(withRemote(value)));
      expect(c.policy).not.toHaveProperty('remoteMcp');
      expect(c).toEqual(today);
    }
  });

  it.each([[{ text: 'yes' }], [{ write: null }], [{ write: true, ask: true }], [true]])(
    'refuses remoteMcp: %j (x-asf schema)',
    (value) => {
      expect(() => load(withRemote(value))).toThrow();
    },
  );

  it('off wins per switch in the meet', () => {
    const both = (a: AsfPolicySpec, b: AsfPolicySpec) => meet(meet(meet({}, a), b), {});
    expect(both({ remoteMcp: { text: true, write: true } }, { remoteMcp: { write: false } }).remoteMcp).toEqual({
      text: true,
      write: false,
    });
    expect(both({ remoteMcp: { write: true } }, {}).remoteMcp).toEqual({ write: true });
    expect(both({}, {}).remoteMcp).toBeUndefined();
  });
});

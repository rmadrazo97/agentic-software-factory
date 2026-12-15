// plan-ofs WP2b: S/autopilot.test.ts (AU-16) ported to OFS inputs. `x-asf.policy.autopilot` expands
// into explicit settings before the combine, each only where the policy does not set it (§5.2).
// Not ported: the pack-policy rows (no pack policies in profile 1, §8.5) and explain (WP8).
import { describe, expect, it } from 'vitest';
import { configOf, edited, policy, run } from './testing/tree.js';

const withPolicy = (spec: Record<string, unknown>) => edited((s) => void Object.assign(policy(s), spec));

describe('AU-16: absent changes nothing (X-1)', () => {
  it('the effective policy has no autopilot, no merge risk limit, no accept rule and no review agent', () => {
    const p = configOf(run(edited(() => {}))).policy;
    for (const k of ['autopilot', 'autoMergeMaxRisk', 'autoAccept', 'reviewAgent']) expect(p).not.toHaveProperty(k);
  });

  it('autopilot: false expands nothing', () => {
    const p = configOf(run(withPolicy({ autopilot: false }))).policy;
    expect(p).not.toHaveProperty('autoAccept');
    expect(p).not.toHaveProperty('autopilot');
  });
});

// As the legacy fixture: an approve-merge tier and no auto-merge tier, so the preset adds one (P-H1).
const APPROVE = { approveMerge: { maxLines: 400 } };

describe('AU-16: autopilot: true', () => {
  it('expands into explicit settings: one accept rule per app, tracker, review agent, an auto-merge tier, low merge risk', () => {
    const p = configOf(run(withPolicy({ autopilot: true, mergeTiers: APPROVE }))).policy;
    expect(p.autoAccept?.map((r) => [r.app, r.maxRisk])).toEqual([
      ['console', 'medium'],
      ['web', 'medium'],
    ]);
    expect(p.acceptFromTracker).toBe(true);
    expect(p.reviewAgent).toEqual({ fixOn: ['high', 'medium'] });
    expect(p.autoMergeMaxRisk).toBe('low');
    expect(p.autoMerge).toEqual({ apps: null, paths: ['**'], maxLines: 100, require: [], mode: 'agent-reviewed' });
    expect(p.autopilot?.expanded).toEqual([
      'autoAccept',
      'acceptFromTracker',
      'reviewAgent',
      'mergeTiers.autoMerge',
      'autoMergeMaxRisk',
    ]);
    // The App gates are written in code: the preset leaves them as written.
    expect(p.apps.web?.triggers).toEqual(['request']);
  });

  it('an explicit setting wins over the preset', () => {
    const rule = { app: 'web', routes: ['direct'], requesters: ['owner'], expires: '2027-01-01' };
    const p = configOf(
      run(
        withPolicy({
          autopilot: true,
          mergeTiers: APPROVE,
          autoAccept: [rule],
          acceptFromTracker: false,
          autoMergeMaxRisk: 'medium',
          reviewAgent: { fixOn: ['high'] },
        }),
      ),
    ).policy;
    expect(p.autoAccept).toEqual([rule]);
    expect(p.acceptFromTracker).toBe(false);
    expect(p.autoMergeMaxRisk).toBe('medium');
    expect(p.reviewAgent).toEqual({ fixOn: ['high'] });
    expect(p.autopilot?.expanded).toEqual(['mergeTiers.autoMerge']);
  });

  it('an existing auto-merge tier gets mode agent-reviewed (S15 holds: the review agent comes with the preset)', () => {
    const p = configOf(
      run(
        withPolicy({
          autopilot: true,
          mergeTiers: { approveMerge: { maxLines: 400 }, autoMerge: { paths: ['src/**'], maxLines: 200 } },
        }),
      ),
    ).policy;
    expect(p.autoMerge?.mode).toBe('agent-reviewed');
    expect(p.autopilot?.expanded).toContain('mergeTiers.autoMerge.mode');
  });
});

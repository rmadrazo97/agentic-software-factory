// Invariant 25 through the loader: a listed core pack policy combines with the local policy under
// the floor rule once the pack is loaded (`loadWithPack`), and is never silently skipped by the
// service's `load`. Scenario (am) at the unit level.
import type { PolicySpec } from '@asf/api';
import { describe, expect, it } from 'vitest';
import { withPackAgentTools } from './effective.js';
import { loadWithPack, spec, validateFactory } from './loader.js';
import { v01Files } from './testing/v01.js';

const target = { commit: 'c'.repeat(40), controlRepo: { owner: 'octocat', name: 'control' } };
const listed = v01Files((d) => {
  d.factory.spec.policies = ['local', 'core:baseline'];
});
const withPack = (baseline: PolicySpec, files = listed) =>
  loadWithPack({ files, ...target, packPolicies: new Map([['baseline', baseline]]) });

describe('a listed core pack policy', () => {
  it('is refused by SpecApi.load, which has no pack: never silently skipped', () => {
    const r = spec.load({ files: listed, ...target });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.problems.map((p) => `${p.file}:${p.line} ${p.rule}`)).toEqual([
        '.factory/factory.yaml:12 resolve.pack-policy-unloaded',
      ]);
    }
  });

  it('is a notice for factory validate (the CLI fetches no pack)', () => {
    const report = validateFactory(listed, target);
    expect(report.problems).toEqual([]);
    expect(report.notices.map((n) => n.rule)).toContain('pack-policy-unchecked');
  });

  it('missing from the loaded pack is refused as dangling', () => {
    const r = loadWithPack({ files: listed, ...target, packPolicies: new Map() });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.problems.map((p) => p.rule)).toEqual(['resolve.ref-dangling']);
  });
});

describe('scenario (am): a pack policy tightens, never loosens', () => {
  it('a lower maxLines tightens the approve-merge tier', () => {
    const r = withPack({ mergeTiers: { approveMerge: { maxLines: 50, require: ['lint'] } } });
    expect(r.ok && r.config.policy.approveMerge).toEqual({ maxLines: 50, require: ['factory/verify', 'lint'] });
  });

  it('a higher maxLines changes nothing', () => {
    const r = withPack({ mergeTiers: { approveMerge: { maxLines: 5000 } } });
    const plain = validateFactory(v01Files(), target).config;
    expect(r.ok && r.config.policy).toEqual(plain?.policy);
  });

  it('cannot create an approve-merge tier the local policy lacks', () => {
    const files = v01Files((d) => {
      d.factory.spec.policies = ['local', 'core:baseline'];
      delete d.policy.spec.mergeTiers;
    });
    const r = withPack({ mergeTiers: { approveMerge: { maxLines: 10_000 } } }, files);
    expect(r.ok && r.config.policy.approveMerge).toBeNull();
  });

  it('narrows an app trigger and a model ceiling', () => {
    const r = withPack({
      apps: { 'my-app': { triggers: [] } },
      areas: [{ paths: ['infra/**'], maxTier: 'full-review' }],
    });
    expect(r.ok && r.config.policy.apps).toEqual({ 'my-app': { triggers: [] } });
    expect(r.ok && r.config.apps['my-app']?.triggers).toEqual([]);
    expect(r.ok && r.config.policy.areas).toEqual([{ apps: null, paths: ['infra/**'], maxTier: 'full-review' }]);
  });

  it('a pack ceiling below a setting refuses the configuration (checked, never clamped)', () => {
    const r = withPack({ ceilings: { maxTurns: 30 } });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.problems.map((p) => p.rule)).toEqual(['guardrail.ceiling-max-turns']);
    expect(r.ok || r.problems[0]?.message).toContain('the core pack policies');
  });

  it('a pack packs.allow that excludes the pack URL refuses it', () => {
    const files = v01Files((d) => {
      d.factory.spec.policies = ['local', 'core:baseline'];
      d.factory.spec.packs = { core: { git: 'https://github.com/asf-packs/core', ref: 'v0.1.0' } };
    });
    const r = withPack({ packs: { allow: ['https://github.com/elsewhere/'] } }, files);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.problems.map((p) => p.rule)).toEqual(['resolve.pack-not-allowed']);
  });
});

// V5-2 acceptance (inv-25, plan-v0.5 §8): a pack policy can only lower either cap and shrink
// `tools`; the loaded pack's Agent tools become `lane.agentTools`.
describe('v0.5: raise caps, ceilings.tools and the auto-merge tier through the loader', () => {
  const localWith = (ceilings: Record<string, unknown>, autoMerge?: Record<string, unknown>) =>
    v01Files((d) => {
      d.factory.spec.policies = ['local', 'core:baseline'];
      d.policy.spec.ceilings = { ...d.policy.spec.ceilings, ...ceilings };
      if (autoMerge) d.policy.spec.mergeTiers = { ...d.policy.spec.mergeTiers, autoMerge };
    });

  it('lowers either cap, never raises one', () => {
    const lower = withPack({ ceilings: { maxRaisedPerDay: 1, maxOpenRaised: 0 } }, localWith({}));
    expect(lower.ok && lower.config.policy.ceilings).toMatchObject({ maxRaisedPerDay: 1, maxOpenRaised: 0 });
    const higher = withPack({ ceilings: { maxRaisedPerDay: 20, maxOpenRaised: 30 } }, localWith({ maxOpenRaised: 4 }));
    expect(higher.ok && higher.config.policy.ceilings).toMatchObject({ maxRaisedPerDay: 2, maxOpenRaised: 4 });
  });

  it('shrinks ceilings.tools, never grants it', () => {
    const grant = withPack({ ceilings: { tools: ['raise'] } }, localWith({}));
    expect(grant.ok && grant.config.policy.ceilings.tools).toBeNull();
    const shrink = withPack({ ceilings: { tools: [] } }, localWith({ tools: ['raise'] }));
    expect(shrink.ok && shrink.config.policy.ceilings.tools).toEqual([]);
    const keep = withPack({ ceilings: { maxTurns: 70 } }, localWith({ tools: ['raise'] }));
    expect(keep.ok && keep.config.policy.ceilings.tools).toEqual(['raise']);
  });

  it('narrows the auto-merge tier, never creates one', () => {
    const create = withPack({ mergeTiers: { autoMerge: { paths: ['**'], maxLines: 999 } } }, localWith({}));
    expect(create.ok && create.config.policy.autoMerge).toBeNull();
    const narrow = withPack(
      { mergeTiers: { autoMerge: { paths: ['docs/**'], maxLines: 20, require: ['code-health'] } } },
      localWith({}, { paths: ['docs/**', 'site/**'], maxLines: 80 }),
    );
    expect(narrow.ok && narrow.config.policy.autoMerge).toEqual({
      apps: null,
      paths: ['docs/**'],
      maxLines: 20,
      require: ['code-health'],
    });
  });

  it('the loaded pack Agent tools set lane.agentTools; without them it is left out (none)', () => {
    const files = v01Files();
    const r = loadWithPack({ files, ...target, packPolicies: new Map(), agentTools: ['raise'] });
    expect(r.ok && r.config.lane.agentTools).toEqual(['raise']);
    const none = loadWithPack({ files, ...target, packPolicies: new Map() });
    expect(none.ok && none.config.lane.agentTools).toBeUndefined();
  });

  it('withPackAgentTools: after SpecApi.load, from CorePack.agents.implementer.tools; no pack is none', () => {
    const loaded = spec.load({ files: v01Files(), ...target });
    if (!loaded.ok) throw new Error('refused');
    const agents = (tools?: readonly string[]) => ({
      agents: { implementer: { name: 'core:implementer', card: 'x', ...(tools ? { tools } : {}) } },
    });
    expect(withPackAgentTools(loaded.config, agents(['raise'])).lane.agentTools).toEqual(['raise']);
    expect(withPackAgentTools(loaded.config, agents()).lane.agentTools).toEqual([]);
    expect(withPackAgentTools(loaded.config, null).lane.agentTools).toEqual([]);
    // Only the name the subset table admits survives, whatever a caller passes.
    expect(withPackAgentTools(loaded.config, agents(['github', 'raise'])).lane.agentTools).toEqual(['raise']);
    expect(loaded.config.lane.agentTools).toBeUndefined(); // not mutated
  });
});

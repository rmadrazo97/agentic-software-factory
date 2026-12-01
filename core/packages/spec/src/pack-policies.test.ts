// Invariant 25 through the loader: a listed core pack policy combines with the local policy under
// the floor rule once the pack is loaded (`loadWithPack`), and is never silently skipped by the
// service's `load`. Scenario (am) at the unit level.
import type { PolicySpec } from '@asf/api';
import { describe, expect, it } from 'vitest';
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

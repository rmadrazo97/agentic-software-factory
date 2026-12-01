// Plan-v0.7 3.6 step 2 (inv-64's spec half, scenario (bo) at the unit level): the rule is built
// now and keyed on `MODEL_ROUTES`. This file runs the whole loader on the route list V7-11 leaves
// (`'seat'` gone): `plan: seat` then fails `validate` with `route-seat-removed`, and the key routes
// still validate. Nothing in spec changes on the day V7-11 edits the list.
import { describe, expect, it, vi } from 'vitest';

vi.mock('@asf/api', async (importOriginal) => {
  const api = await importOriginal<typeof import('@asf/api')>();
  return { ...api, MODEL_ROUTES: api.KEY_ROUTES };
});

const { MODEL_ROUTES } = await import('@asf/api');
const { validateFactory } = await import('./loader.js');
const { loadModelMap } = await import('./model-map.js');
const { v01Files } = await import('./testing/v01.js');

const target = { commit: 'e'.repeat(40), controlRepo: { owner: 'octocat', name: 'control' } };

describe('after V7-11: route seat removed', () => {
  it('the list this file runs on has no seat', () => {
    expect(MODEL_ROUTES).not.toContain('seat');
  });

  it('a model map with plan: seat fails validate with route-seat-removed, at the plan line', () => {
    const r = validateFactory(v01Files(), target);
    expect(r.problems.map((p) => `${p.file}:${p.line} ${p.rule}`)).toEqual([
      '.factory/models.yaml:2 route-seat-removed',
    ]);
    expect(r.problems[0]?.fix).toMatch(/plan: api/);
    expect(r.config).toBeNull();
    const alone = loadModelMap(Buffer.from('provider: anthropic\nplan: seat\ntiers: { tier/a: m }\n', 'utf8'));
    expect(alone.ok ? [] : alone.problems.map((p) => p.rule)).toEqual(['route-seat-removed']);
  });

  it('a key-route map still validates', () => {
    const row = { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75, maxCallUsd: 2.5 };
    const r = validateFactory(
      v01Files((d) => {
        d.models = {
          provider: 'anthropic',
          plan: 'api',
          tiers: { 'tier/coding-mid': 'claude-sonnet-4-5' },
          prices: { 'claude-sonnet-4-5': row },
          monthlyBudgetUsd: 300,
        };
        d.factory.spec.runners.default.limits = { maxTurns: 60, timeoutMinutes: 45, maxBudgetUsd: 6 };
        d.policy.spec.ceilings = { ...d.policy.spec.ceilings, maxBudgetUsd: 6 };
      }),
      target,
    );
    expect(r.problems).toEqual([]);
    expect(r.config?.models.plan).toBe('api');
  });
});

// plan-ofs WP2b, §10 S12 (model map write-once per tier): the write-once tests of S/model-map.test.ts,
// ported to `x-asf.models.tiers`, then the effective model map built from `x-asf.models` with the
// plan derived from `workerDefaults.harness.auth` (§5.5).
import { describe, expect, it } from 'vitest';
import { checkModelMap } from './model-map.js';
import { codes, configOf, edited, load, run, wd, xa } from './testing/tree.js';

describe('S12: tier IDs are write-once (x-asf.models.tiers against factory_state.model_map)', () => {
  const previous = { 'tier/coding-mid': 'model-a', 'tier/small': 'model-s' };

  it('accepts the same map and new tiers', () => {
    expect(checkModelMap(previous, { ...previous, 'tier/high': 'model-h' })).toEqual([]);
    expect(checkModelMap({}, previous)).toEqual([]);
  });

  it('refuses a changed model ID, in factory.yaml', () => {
    const problems = checkModelMap(previous, { ...previous, 'tier/coding-mid': 'model-b' });
    expect(problems.map((p) => p.code)).toEqual(['model-map.tier-changed']);
    expect(problems[0]?.file).toBe('factory.yaml');
    expect(problems[0]?.layer).toBe('guardrails');
  });

  it('refuses a dropped tier, so it cannot return with another ID', () => {
    expect(checkModelMap(previous, { 'tier/coding-mid': 'model-a' }).map((p) => p.code)).toEqual([
      'model-map.tier-removed',
    ]);
  });

  it('reads the tiers of a loaded tree, with the line of x-asf.models.tiers', () => {
    const { view } = load(
      edited((s) => {
        (xa(s).models as Record<string, unknown>).tiers = { 'tier/standard': 'model-other' };
      }),
    );
    const tiers = (view.xa.models as { tiers: Record<string, string> }).tiers;
    const p = checkModelMap(
      { 'tier/standard': 'model-standard' },
      tiers,
      'factory.yaml',
      view.factory.locate(['x-asf', 'models', 'tiers']),
    );
    expect(p.map((d) => [d.code, d.line])).toEqual([
      ['model-map.tier-changed', view.factory.locate(['x-asf', 'models', 'tiers'])],
    ]);
  });
});

const ROW = { input: 1, output: 2, cacheRead: 0.1, cacheWrite: 1.25, maxCallUsd: 5 };

describe('§5.5: the effective model map', () => {
  it('auth source environment is the seat plan: prices and the monthly figure are left out, seat never leaks', () => {
    const c = configOf(
      run(
        edited((s) => {
          Object.assign(xa(s).models as object, {
            prices: { 'claude-test-1': ROW },
            monthlyBudgetUsd: 50,
            seat: { extraUsageOffConfirmedAt: '2026-12-01' },
          });
        }),
      ),
    );
    expect(c.models).toEqual({ provider: 'anthropic', plan: 'seat', tiers: { 'tier/standard': 'model-standard' } });
  });

  it('auth source secret is the api plan (a key route), with prices and the monthly figure', () => {
    const c = configOf(
      run(
        edited((s) => {
          (wd(s).harness as Record<string, unknown>).auth = { source: 'secret', secretName: 'ANTHROPIC_API_KEY' };
          xa(s).models = {
            provider: 'anthropic',
            tiers: { 'tier/standard': 'claude-test-1' },
            prices: { 'claude-test-1': ROW },
            monthlyBudgetUsd: 50,
          };
        }),
      ),
    );
    expect(c.models).toEqual({
      provider: 'anthropic',
      plan: 'api',
      tiers: { 'tier/standard': 'claude-test-1' },
      prices: { 'claude-test-1': ROW },
      monthlyBudgetUsd: 50,
    });
  });

  it('no auth written: refused, no plan guessed (§5.9)', () => {
    expect(
      codes(
        run(
          edited((s) => {
            delete (wd(s).harness as Record<string, unknown>).auth;
          }),
        ),
      ),
    ).toEqual(['guardrail.model-auth']);
  });

  it('openrouter with the seat proxy selects no route; a key route needs concrete model IDs', () => {
    expect(
      codes(
        run(
          edited((s) => {
            (xa(s).models as Record<string, unknown>).provider = 'openrouter';
          }),
        ),
      ),
    ).toEqual(['unsupported-in-v0.1']);
    expect(
      codes(
        run(
          edited((s) => {
            (wd(s).harness as Record<string, unknown>).auth = { source: 'secret', secretName: 'ANTHROPIC_API_KEY' };
          }),
        ),
      ),
    ).toEqual(['model-map.model-id']);
  });

  it('a key route with a price row the api refuses is a problem, never a throw', () => {
    const r = run(
      edited((s) => {
        (wd(s).harness as Record<string, unknown>).auth = { source: 'secret', secretName: 'ANTHROPIC_API_KEY' };
        xa(s).models = {
          provider: 'anthropic',
          tiers: { 'tier/standard': 'claude-test-1' },
          prices: { 'claude-test-1': { ...ROW, input: 1.0000001 } },
        };
      }),
    );
    expect(codes(r)).toEqual(['usd-six-decimals']);
  });
});

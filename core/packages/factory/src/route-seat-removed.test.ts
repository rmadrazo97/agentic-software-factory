// plan-ofs WP2b: S/route-seat-removed.test.ts ported. The rule is keyed on `MODEL_ROUTES`; this file
// runs A4 on the route list V7-11 leaves (`'seat'` gone): a seat plan (auth source environment,
// §5.5) is then refused with route-seat-removed, and a key route still validates.
import { describe, expect, it, vi } from 'vitest';

vi.mock('@asf/api', async (importOriginal) => {
  const api = await importOriginal<typeof import('@asf/api')>();
  return { ...api, MODEL_ROUTES: api.KEY_ROUTES };
});

const { MODEL_ROUTES } = await import('@asf/api');
const { codes, configOf, edited, run, wd, xa } = await import('./testing/tree.js');

describe('after V7-11: route seat removed', () => {
  it('the list this file runs on has no seat', () => {
    expect(MODEL_ROUTES).not.toContain('seat');
  });

  it('auth source environment (the seat plan) is refused with route-seat-removed', () => {
    const r = run(edited(() => {}));
    expect(codes(r)).toEqual(['route-seat-removed']);
    expect(r.ok ? null : r.problems[0]?.file).toBe('factory.yaml');
  });

  it('a key route still validates', () => {
    const row = { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75, maxCallUsd: 2.5 };
    const c = configOf(
      run(
        edited((s) => {
          (wd(s).harness as Record<string, unknown>).auth = { source: 'secret', secretName: 'ANTHROPIC_API_KEY' };
          xa(s).models = {
            provider: 'anthropic',
            tiers: { 'tier/standard': 'claude-test-1' },
            prices: { 'claude-test-1': row },
            monthlyBudgetUsd: 300,
          };
        }),
      ),
    );
    expect(c.models.plan).toBe('api');
  });
});

// V7-2 acceptance (plan-v0.7 §4, §8): the model map on a key route (`plan: api`, `prices`,
// `monthlyBudgetUsd`), `limits.maxBudgetUsd` under `ceilings.maxBudgetUsd`, a pack policy that
// cannot raise or create the ceiling (inv-25), prices that must be positive and hold the provider's
// price only (inv-61's schema half), and `plan: seat` with no prices still valid before V7-11.
// Decision 59 (record-only budgets): `prices` and `monthlyBudgetUsd` are optional with `plan: api`.
import type { PolicySpec, PriceRow } from '@asf/api';
import { KEY_ROUTES, MODEL_PLANS, MODEL_PROVIDERS, MODEL_ROUTES, PRICE_ROW_KEYS, routeOf } from '@asf/api';
import { describe, expect, it } from 'vitest';
import { BUILT_IN_POLICY, combine } from './combine/table.js';
import { explain } from './explain/index.js';
import { loadWithPack, validateFactory } from './loader.js';
import { loadModelMap } from './model-map.js';
import { modelIdProblem, pricesFit, ROUTE_SEAT_REMOVED_RULE, selectRoute, USD_RULE } from './model-route.js';
import type { V01Docs } from './testing/v01.js';
import { v01Files } from './testing/v01.js';

const target = { commit: 'd'.repeat(40), controlRepo: { owner: 'octocat', name: 'control' } };
type Edit = (d: V01Docs) => void;

const ROW: PriceRow = { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75, maxCallUsd: 2.5 };
const MODEL = 'claude-sonnet-4-5';

/** The v0.1 files on route `anthropic-api`: prices, a monthly cap, a run cap under its ceiling. */
const keyRoute: Edit = (d) => {
  d.models = {
    provider: 'anthropic',
    plan: 'api',
    tiers: { 'tier/coding-mid': MODEL },
    prices: { [MODEL]: { ...ROW } },
    monthlyBudgetUsd: 300,
  };
  d.factory.spec.runners.default.limits = { maxTurns: 60, timeoutMinutes: 45, maxBudgetUsd: 6 };
  d.policy.spec.ceilings = { ...d.policy.spec.ceilings, maxBudgetUsd: 10 };
};
const then =
  (...edits: Edit[]): Edit =>
  (d) => {
    for (const e of edits) e(d);
  };
const run = (edit: Edit) => validateFactory(v01Files(edit), target);
const rules = (edit: Edit) => run(edit).problems.map((p) => p.rule);
const briefs = (edit: Edit) => run(edit).problems.map((p) => `${p.file}:${p.line} ${p.rule}`);

describe('route selection (plan-v0.7 3.1, 3.6)', () => {
  it('agrees with the api routeOf on every pair, on the current route list', () => {
    for (const provider of [...MODEL_PROVIDERS, 'other']) {
      for (const plan of [...MODEL_PLANS, 'x']) {
        const r = selectRoute(provider, plan);
        expect(r.ok ? r.route : null, `${provider}/${plan}`).toBe(routeOf(provider, plan));
      }
    }
  });

  it('maps anthropic+api, openrouter+api and (while listed) anthropic+seat; nothing else', () => {
    expect(selectRoute('anthropic', 'api')).toEqual({ ok: true, route: 'anthropic-api' });
    expect(selectRoute('openrouter', 'api')).toEqual({ ok: true, route: 'openrouter' });
    expect(MODEL_ROUTES).toContain('seat'); // until V7-11
    expect(selectRoute('anthropic', 'seat')).toEqual({ ok: true, route: 'seat' });
    expect(selectRoute('openrouter', 'seat')).toMatchObject({ ok: false, rule: 'unsupported-in-v0.1' });
  });

  it('keyed on MODEL_ROUTES: once seat is gone from the list, plan: seat is route-seat-removed', () => {
    const r = selectRoute('anthropic', 'seat', KEY_ROUTES);
    expect(r).toMatchObject({ ok: false, rule: ROUTE_SEAT_REMOVED_RULE });
    expect(r.ok ? '' : r.fix).toMatch(/plan: api/);
    expect(selectRoute('anthropic', 'api', KEY_ROUTES)).toEqual({ ok: true, route: 'anthropic-api' });
  });
});

describe('the model map on a key route', () => {
  it('validates, and the effective configuration carries prices, the monthly cap and both dollar caps', () => {
    const r = run(keyRoute);
    expect(r.problems).toEqual([]);
    expect(r.notices.filter((n) => n.rule !== 'lock-missing')).toEqual([]);
    expect(r.config?.models).toEqual({
      provider: 'anthropic',
      plan: 'api',
      tiers: { 'tier/coding-mid': MODEL },
      prices: { [MODEL]: ROW },
      monthlyBudgetUsd: 300,
    });
    expect(r.config?.runner.limits).toEqual({ maxBudgetUsd: 6 });
    expect(r.config?.policy.ceilings.maxBudgetUsd).toBe(10);
  });

  it('openrouter: a concrete author/model slug validates; a router, alias or variant does not', () => {
    const slug = 'anthropic/claude-sonnet-5.5';
    const openrouter =
      (tier: string, priced = tier): Edit =>
      (d) => {
        keyRoute(d);
        d.models = {
          ...d.models,
          provider: 'openrouter',
          tiers: { 'tier/coding-mid': tier },
          prices: { [priced]: ROW },
        };
      };
    expect(rules(openrouter(slug))).toEqual([]);
    expect(run(openrouter(slug)).config?.models.provider).toBe('openrouter');
    expect(rules(openrouter('openrouter/auto'))).toEqual(['model-map.model-id', 'model-map.model-id']);
    expect(rules(openrouter(`${slug}:nitro`, slug))).toEqual(['model-map.model-id']);
    // An Anthropic ID on OpenRouter is not a slug.
    expect(rules(openrouter(MODEL))).toEqual(['model-map.model-id', 'model-map.model-id']);
  });

  it('decision 59: plan: api validates without prices or monthlyBudgetUsd (record-only budgets)', () => {
    const bare: Edit = then(keyRoute, (d) => {
      delete d.models.prices;
      delete d.models.monthlyBudgetUsd;
    });
    expect(rules(bare)).toEqual([]);
    expect(run(bare).config?.models).toEqual({
      provider: 'anthropic',
      plan: 'api',
      tiers: { 'tier/coding-mid': MODEL },
    });
    // Each tier with no row is a notice: its calls are recorded without dollars.
    const notes = run(bare).notices.filter((n) => n.rule === 'report-only' && n.message.includes('no price row'));
    expect(notes.map((n) => n.file)).toEqual(['.factory/models.yaml']);
    expect(
      loadModelMap(Buffer.from('provider: anthropic\nplan: api\ntiers: { tier/coding-mid: claude-sonnet-4-5 }\n')),
    ).toMatchObject({ ok: true });
  });

  it('decision 59: a tier with no price row is a notice, not a problem (its calls carry no dollars)', () => {
    const unpriced = then(keyRoute, (d) => {
      d.models.tiers['tier/small'] = 'claude-haiku-4-5';
    });
    expect(rules(unpriced)).toEqual([]);
    expect(run(unpriced).notices.some((n) => n.message.includes('model-map.tier-unpriced'))).toBe(true);
  });

  it('a tier model that is no concrete Anthropic ID is refused on the key route', () => {
    const alias = then(keyRoute, (d) => {
      d.models.tiers = { 'tier/coding-mid': 'claude-sonnet-latest' };
      d.models.prices = { 'claude-sonnet-latest': ROW };
    });
    expect(rules(alias)).toEqual(['model-map.model-id', 'model-map.model-id']);
  });

  it('prices must be positive, exact in micro-dollars, and five keys only (no fee or markup: decision 42)', () => {
    const row = (r: Record<string, unknown>): Edit =>
      then(keyRoute, (d) => {
        d.models.prices = { [MODEL]: r as unknown as PriceRow };
      });
    expect(rules(row({ ...ROW, input: 0 }))).toEqual(['schema.range']);
    expect(rules(row({ ...ROW, output: -15 }))).toEqual(['schema.range']);
    expect(rules(row({ ...ROW, maxCallUsd: 0 }))).toEqual(['schema.range']);
    expect(rules(row({ ...ROW, cacheRead: 0.0000001 }))).toEqual([USD_RULE]);
    for (const extra of ['markup', 'fee', 'multiplier', 'discount']) {
      expect(rules(row({ ...ROW, [extra]: 1.1 })), extra).toEqual(['schema.unknown-key']);
    }
    const { cacheWrite: _w, ...missing } = ROW;
    expect(rules(row(missing))).toEqual(['schema.required']);
    expect(rules(row({ ...ROW, input: '3' }))).toEqual(['schema.type']);
  });

  it('a price row keyed by a pseudo-model (fee, markup) is refused: rows are per concrete model', () => {
    const fee = then(keyRoute, (d) => {
      d.models.prices = { [MODEL]: { ...ROW }, fee: { ...ROW } };
    });
    expect(rules(fee)).toEqual(['model-map.model-id']);
    const shouty = then(keyRoute, (d) => {
      d.models.prices = { [MODEL]: { ...ROW }, 'Claude-Opus': { ...ROW } };
    });
    expect(rules(shouty)).toEqual(['schema.name']);
  });

  it('the monthly cap is positive and exact', () => {
    const month = (v: number): Edit =>
      then(keyRoute, (d) => {
        d.models.monthlyBudgetUsd = v;
      });
    expect(rules(month(0))).toEqual(['schema.range']);
    expect(rules(month(-1))).toEqual(['schema.range']);
    expect(rules(month(300.0000001))).toEqual([USD_RULE]);
    expect(rules(month(299.99))).toEqual([]);
  });

  it('the rows and the api parser agree: every accepted map parses with pricesSchemaFor', () => {
    expect(pricesFit('anthropic', { [MODEL]: ROW })).toBe(true);
    expect(pricesFit('anthropic', { fee: ROW })).toBe(false);
    expect(pricesFit('anthropic', { [MODEL]: { ...ROW, input: 1e-7 } })).toBe(false);
    expect(pricesFit('openrouter', { 'anthropic/claude-sonnet-5.5': ROW })).toBe(true);
    expect(modelIdProblem('anthropic', MODEL)).toBeNull();
    expect(modelIdProblem('anthropic', 'fee')).not.toBeNull();
    expect(modelIdProblem('openrouter', 'openrouter/auto')).toMatch(/router/);
    expect(Object.keys(ROW).sort()).toEqual([...PRICE_ROW_KEYS].sort());
  });

  it('loadModelMap alone holds the same rules', () => {
    const text = (extra: string) =>
      Buffer.from(`provider: anthropic\nplan: api\ntiers: { tier/a: ${MODEL} }\n${extra}`, 'utf8');
    const prices = `prices: { ${MODEL}: { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75, maxCallUsd: 2.5 } }\n`;
    const ok = loadModelMap(text(`${prices}monthlyBudgetUsd: 300\n`));
    expect(ok).toEqual({
      ok: true,
      models: {
        provider: 'anthropic',
        plan: 'api',
        tiers: { 'tier/a': MODEL },
        prices: { [MODEL]: ROW },
        monthlyBudgetUsd: 300,
      },
    });
    // Decision 59: no monthly figure (and no prices) still loads.
    expect(loadModelMap(text(prices))).toMatchObject({ ok: true, models: { prices: { [MODEL]: ROW } } });
    expect(loadModelMap(text(''))).toEqual({
      ok: true,
      models: { provider: 'anthropic', plan: 'api', tiers: { 'tier/a': MODEL } },
    });
  });
});

describe('plan: seat before V7-11', () => {
  it('validates with no prices and no monthly cap; the effective map has neither', () => {
    const r = run(() => {});
    expect(r.problems).toEqual([]);
    expect(r.config?.models).toEqual({
      provider: 'anthropic',
      plan: 'seat',
      tiers: { 'tier/coding-mid': 'model-id-from-setup' },
    });
    expect(r.config?.runner.limits).toBeUndefined();
    expect(r.config?.policy.ceilings.maxBudgetUsd).toBeUndefined();
  });

  it('prices and the monthly cap are ignored with seat: noted inert, left out of the configuration', () => {
    const r = run((d) => {
      d.models.prices = { 'model-id-from-setup': ROW };
      d.models.monthlyBudgetUsd = 300;
    });
    expect(r.problems).toEqual([]);
    const inert = r.notices.filter((n) => n.rule === 'inert-in-v0.1');
    expect(inert.map((n) => n.message)).toEqual([
      "'prices': ignored with plan seat: route seat counts no dollars",
      "'monthlyBudgetUsd': ignored with plan seat: route seat counts no dollars",
    ]);
    expect(r.config?.models.prices).toBeUndefined();
    expect(r.config?.models.monthlyBudgetUsd).toBeUndefined();
  });

  it('needs neither dollar cap; a run cap stated on seat is still held to its ceiling', () => {
    const runCap =
      (n: number): Edit =>
      (d) => {
        d.factory.spec.runners.default.limits = { maxTurns: 60, timeoutMinutes: 45, maxBudgetUsd: n };
      };
    expect(rules(runCap(5))).toEqual([]);
    expect(run(runCap(5)).config?.runner.limits).toEqual({ maxBudgetUsd: 5 });
    const capped = then(runCap(5), (d) => {
      d.policy.spec.ceilings = { ...d.policy.spec.ceilings, maxBudgetUsd: 4 };
    });
    expect(rules(capped)).toEqual(['guardrail.ceiling-budget']);
  });
});

describe('maxBudgetUsd under its ceiling', () => {
  it('a run cap above the ceiling is refused at its line; at the ceiling it holds', () => {
    const cap = (n: number): Edit =>
      then(keyRoute, (d) => {
        d.factory.spec.runners.default.limits = { maxTurns: 60, timeoutMinutes: 45, maxBudgetUsd: n };
      });
    expect(rules(cap(10))).toEqual([]);
    expect(rules(cap(10.01))).toEqual(['guardrail.ceiling-budget']);
    const [p] = run(cap(12)).problems;
    expect(p?.message).toContain('maxBudgetUsd is 12, above the ceiling 10');
    expect(rules(cap(0.0000001))).toEqual([USD_RULE]);
  });

  it('on a key route the run cap and the ceiling are required (unset: no key-route run starts)', () => {
    const noRunCap = then(keyRoute, (d) => {
      d.factory.spec.runners.default.limits = { maxTurns: 60, timeoutMinutes: 45 };
    });
    expect(briefs(noRunCap)).toEqual(['.factory/factory.yaml:13 required-in-v0.1']);
    const noCeiling = then(keyRoute, (d) => {
      const { maxBudgetUsd: _m, ...rest } = d.policy.spec.ceilings ?? {};
      d.policy.spec.ceilings = rest;
    });
    expect(run(noCeiling).problems.map((p) => [p.file, p.rule])).toEqual([
      ['.factory/policies/local.yaml', 'required-in-v0.1'],
    ]);
  });

  it('ceiling 0 starts nothing: any run cap is above it', () => {
    const zero = then(keyRoute, (d) => {
      d.policy.spec.ceilings = { ...d.policy.spec.ceilings, maxBudgetUsd: 0 };
    });
    expect(rules(zero)).toEqual(['guardrail.ceiling-budget']);
  });
});

describe('a pack policy cannot raise or create the dollar ceiling (inv-25)', () => {
  const withPack = (pack: PolicySpec, edit: Edit = keyRoute) =>
    loadWithPack({
      files: v01Files(
        then(edit, (d) => {
          d.factory.spec.policies = ['local', 'core:baseline'];
        }),
      ),
      ...target,
      packPolicies: new Map([['baseline', pack]]),
    });
  const problemRules = (r: ReturnType<typeof withPack>) => (r.ok ? [] : r.problems.map((p) => p.rule));

  it('a higher pack ceiling has no effect: the local one binds', () => {
    const r = withPack({ ceilings: { maxBudgetUsd: 50 } });
    expect(r.ok && r.config.policy.ceilings.maxBudgetUsd).toBe(10);
    const over = withPack(
      { ceilings: { maxBudgetUsd: 50 } },
      then(keyRoute, (d) => {
        d.factory.spec.runners.default.limits = { maxTurns: 60, timeoutMinutes: 45, maxBudgetUsd: 20 };
      }),
    );
    expect(problemRules(over)).toEqual(['guardrail.ceiling-budget']);
  });

  it('a lower pack ceiling binds: the run cap above it is refused', () => {
    const r = withPack({ ceilings: { maxBudgetUsd: 3 } });
    expect(problemRules(r)).toEqual(['guardrail.ceiling-budget']);
    const fits = withPack(
      { ceilings: { maxBudgetUsd: 3 } },
      then(keyRoute, (d) => {
        d.factory.spec.runners.default.limits = { maxTurns: 60, timeoutMinutes: 45, maxBudgetUsd: 3 };
      }),
    );
    expect(fits.ok && fits.config.policy.ceilings.maxBudgetUsd).toBe(3);
  });

  it('with no local ceiling a pack cannot create one: a key route still needs the local line', () => {
    const noLocal = then(keyRoute, (d) => {
      const { maxBudgetUsd: _m, ...rest } = d.policy.spec.ceilings ?? {};
      d.policy.spec.ceilings = rest;
    });
    expect(problemRules(withPack({ ceilings: { maxBudgetUsd: 50 } }, noLocal))).toEqual(['required-in-v0.1']);
    // On seat (nothing required), the effective ceiling stays unset.
    const seat = withPack({ ceilings: { maxBudgetUsd: 50 } }, () => {});
    expect(seat.ok && seat.config.policy.ceilings.maxBudgetUsd).toBeUndefined();
  });

  it('the combine table: min between local policies; under the floor a pack only lowers', () => {
    const cap = (local: PolicySpec[], packs: PolicySpec[]) =>
      combine({ builtIn: BUILT_IN_POLICY, local, packs }).ceilings?.maxBudgetUsd;
    expect(BUILT_IN_POLICY.ceilings?.maxBudgetUsd).toBeUndefined();
    expect(cap([{ ceilings: { maxBudgetUsd: 8 } }, { ceilings: { maxBudgetUsd: 5 } }], [])).toBe(5);
    expect(cap([{ ceilings: { maxBudgetUsd: 8 } }], [{ ceilings: { maxBudgetUsd: 20 } }])).toBe(8);
    expect(cap([{ ceilings: { maxBudgetUsd: 8 } }], [{ ceilings: { maxBudgetUsd: 2 } }])).toBe(2);
    expect(cap([], [{ ceilings: { maxBudgetUsd: 2 } }])).toBeUndefined();
    expect(cap([{ ceilings: { maxTurns: 9 } }], [{ ceilings: { maxBudgetUsd: 2 } }])).toBeUndefined();
  });
});

describe('explain on a key route', () => {
  it('every effective leaf has its row: the dollar caps, the prices and the monthly cap', () => {
    const r = explain(v01Files(keyRoute), undefined, { controlRepo: target.controlRepo });
    expect(r.ok).toBe(true);
    const rows = r.ok ? r.rows : [];
    const row = (path: string) => rows.find((x) => x.path === path);
    expect(row('runner.limits.maxBudgetUsd')).toMatchObject({
      value: 6,
      bound: { by: 'policy.ceilings.maxBudgetUsd', value: 10 },
    });
    expect(row('policy.ceilings.maxBudgetUsd')?.value).toBe(10);
    expect(row(`models.prices.${MODEL}.maxCallUsd`)?.value).toBe(2.5);
    expect(row('models.monthlyBudgetUsd')?.value).toBe(300);
    expect(row('models.plan')?.value).toBe('api');
  });
});

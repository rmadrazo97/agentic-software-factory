// plan-ofs WP2b: a copy of S/model-route.ts. The plan it reads is derived from
// `workerDefaults.harness.auth.source` (§5.5; view.ts `modelPlanOf`), never written.
//
// v0.7 (plan-v0.7 3.1, 3.6, §5): which route a model map selects, and what a key route needs from
// the `.factory/` files before anything can start on it. One module for the subset rows, the
// requirements, the effective configuration and the tests.
//
// - Route: `anthropic` + `api` → `anthropic-api`; `openrouter` + `api` → `openrouter`; `anthropic`
//   + `seat` → `seat` while `'seat'` is in `MODEL_ROUTES`. The pair is mapped first and then looked
//   up in the route list, so the day V7-11 drops `'seat'` from the list, `plan: seat` fails with
//   `route-seat-removed` and no line here changes.
// - On a key route every tier is a concrete model ID; `prices` and `monthlyBudgetUsd` are optional
//   (decision 59: budgets are record-only; dollars are recorded only where a price row is given, and
//   a tier with no row is a notice). The factory needs the default runner's `limits.maxBudgetUsd`
//   and a local `ceilings.maxBudgetUsd` (the run's cap, reported when reached). On `seat` both
//   blocks are ignored (inert).
// - A price row holds the provider's price only (decision 42): the schema refuses any other key,
//   and the api's `UsdSchema`/`pricesSchemaFor` (the service's rule set) check six decimals and that
//   each row names a concrete model of the provider.
import type { ModelRouteName, Prices } from '@asf/api';
import {
  isKeyRoute,
  MODEL_PLANS,
  MODEL_PROVIDERS,
  MODEL_ROUTES,
  priceModelFits,
  pricesSchemaFor,
  UsdSchema,
} from '@asf/api';
/** The model map fields a route reads: `x-asf.models.provider` and the derived plan. */
export interface ModelMap {
  provider: string;
  plan: string;
  tiers: Record<string, string>;
}

/** The rule of a `plan: seat` map once route `seat` is gone (plan-v0.7 3.6 step 2, inv-64). */
export const ROUTE_SEAT_REMOVED_RULE = 'route-seat-removed';
/** A price row or tier that names no concrete model of the provider. */
export const MODEL_ID_RULE = 'model-map.model-id';
/** A dollar figure with more than six decimals (not an exact number of micro-dollars). */
export const USD_RULE = 'usd-six-decimals';
/** A tier whose model has no price row: a notice since decision 59 (its calls are recorded without dollars). */
export const TIER_UNPRICED_RULE = 'model-map.tier-unpriced';

/** The model map with the v0.7 fields, prices typed by the api (`Prices`). */
export type ModelMapV07 = ModelMap & { prices?: Prices; monthlyBudgetUsd?: number };

/** Plan-v0.7 3.1: the route each (provider, plan) pair names, before the route list is read. */
const PAIR_ROUTE: Readonly<Record<string, string>> = {
  'anthropic/api': 'anthropic-api',
  'openrouter/api': 'openrouter',
  'anthropic/seat': 'seat',
};

export type RouteSelection =
  | { readonly ok: true; readonly route: ModelRouteName }
  | { readonly ok: false; readonly rule: string; readonly refuse: string; readonly fix: string };

const SET_API = 'Set plan: api (prices and monthlyBudgetUsd optional).';

/**
 * The route `provider` and `plan` select, keyed on `routes` (`MODEL_ROUTES`; a test passes the
 * list as V7-11 leaves it). Agrees with the api's `routeOf` on the current list.
 */
export function selectRoute(provider: string, plan: string, routes: readonly string[] = MODEL_ROUTES): RouteSelection {
  if (!(MODEL_PROVIDERS as readonly string[]).includes(provider)) {
    return {
      ok: false,
      rule: 'unsupported-in-v0.1',
      refuse: `provider ${provider}: the factory routes only ${MODEL_PROVIDERS.join(' and ')}`,
      fix: `Set provider: ${MODEL_PROVIDERS[0]}.`,
    };
  }
  if (!(MODEL_PLANS as readonly string[]).includes(plan)) {
    return {
      ok: false,
      rule: 'unsupported-in-v0.1',
      refuse: `plan ${plan}: the plans are ${MODEL_PLANS.join(' and ')}`,
      fix: SET_API,
    };
  }
  const route = PAIR_ROUTE[`${provider}/${plan}`];
  if (route === undefined) {
    return { ok: false, rule: 'unsupported-in-v0.1', refuse: `provider ${provider} has no ${plan} plan`, fix: SET_API };
  }
  if (!routes.includes(route)) {
    return route === 'seat'
      ? {
          ok: false,
          rule: ROUTE_SEAT_REMOVED_RULE,
          refuse: "route seat is removed: every lane runs on a per-token key held only at the run's proxy",
          fix: SET_API,
        }
      : { ok: false, rule: 'unsupported-in-v0.1', refuse: `route ${route} is not built`, fix: SET_API };
  }
  return { ok: true, route: route as ModelRouteName };
}

/** The route a schema-valid model map selects, or null when it selects none. */
export function routeOfMap(map: Pick<ModelMap, 'provider' | 'plan'> | null | undefined): ModelRouteName | null {
  if (!map) return null;
  const r = selectRoute(map.provider, map.plan);
  return r.ok ? r.route : null;
}

/** True when the map selects a key route (`anthropic-api`, `openrouter`). */
export function onKeyRoute(map: Pick<ModelMap, 'provider' | 'plan'> | null | undefined): boolean {
  const r = routeOfMap(map);
  return r !== null && isKeyRoute(r);
}

/** True when the map says `plan: seat`, whose prices and monthly cap are ignored. */
export function onSeatPlan(map: Pick<ModelMap, 'plan'> | null | undefined): boolean {
  return map?.plan === 'seat';
}

/**
 * Why `id` cannot be a tier's model or a price row's key on `provider`'s key route, or null. A
 * concrete Anthropic ID (`claude-…`) or OpenRouter `author/model` slug; an OpenRouter router
 * (`openrouter/…`), alias (`~`), preset (`@`) or variant (`:`) picks the model outside git.
 */
export function modelIdProblem(provider: string, id: string): string | null {
  if (provider !== 'anthropic' && provider !== 'openrouter') return null; // the provider row refuses
  if (provider === 'openrouter' && id.startsWith('openrouter/')) return 'an openrouter/* router picks the model';
  if (!priceModelFits(provider, id)) {
    return provider === 'anthropic'
      ? 'not a concrete Anthropic model ID (claude-…, lower case, no alias)'
      : 'not a concrete author/model slug (no ~ alias, @preset, : variant or -latest)';
  }
  return null;
}

/** Why a dollar figure is not exact in micro-dollars (the api's `UsdSchema`), or null. */
export function usdProblem(value: unknown): string | null {
  return UsdSchema.safeParse(value).success ? null : 'must be a positive number of dollars with at most six decimals';
}

/** The api's own check of a map's `prices` (shape, keys, decimals): the service parses with it. */
export function pricesFit(provider: string, prices: unknown): boolean {
  if (provider !== 'anthropic' && provider !== 'openrouter') return false;
  return pricesSchemaFor(provider).safeParse(prices).success;
}

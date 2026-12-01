// The price of one model call (plan-v0.7 3.2, §5 `PriceRow`; cost invariants 1 and 3; inv-58,
// inv-61). Pure and shared: the service's budget module (`service/src/budget/price.ts`, V7-5) prices
// each usage record once with it, and seams' `FakeMeter` uses the same rules. Moved from the ahead
// packages (`route-anthropic/src/price.ts`, `route-openrouter/src/accounting.ts`, V7-0).
//
// Prices are the provider's list or contract price per million tokens and nothing else (decision
// 42: `PriceRowSchema` is strict). Dollars are computed in integers (picodollars, then micro-dollars
// rounded up), so a call with tokens is never $0 and a sum never drifts by floating point.
import type { PriceRow, Prices } from './config.js';
import { PricesSchema, pricesSchemaFor } from './config.js';
import type { MeterMode, ModelProvider } from './states.js';

/** Micro-dollars per dollar; prices hold at most six decimals, so the products are exact. */
const SCALE = 1_000_000;

/**
 * What pricing reads of a usage record (seams' `UsageRecord` fits): the answering model, the
 * status, and the four counts (null: not read, or the answer lost them).
 */
export interface PricedCounts {
  model: string | null;
  status: number;
  input: number | null;
  output: number | null;
  cacheRead: number | null;
  cacheWrite: number | null;
}

export type PricesParse = { ok: true; prices: Prices } | { ok: false; problems: string[] };

/**
 * Parses `models.prices` as written in `.factory/models.yaml` (already YAML-decoded). With a
 * provider, every key must also be that provider's concrete model (`priceModelFits`).
 */
export function parsePrices(input: unknown, provider?: ModelProvider): PricesParse {
  const r = (provider ? pricesSchemaFor(provider) : PricesSchema).safeParse(input);
  if (r.success) return { ok: true, prices: r.data };
  return { ok: false, problems: r.error.issues.map((i) => `prices.${i.path.join('.')}: ${i.message}`) };
}

/** True when the tier's model has its own row: a tier with no row starts no run (inv-61). */
export function tierPriced(prices: Prices, modelId: string): boolean {
  return Object.hasOwn(prices, modelId);
}

/**
 * The row an unpriced model (a harness's helper model) is charged at: the table's highest row,
 * taken per component (the largest of each price across rows), so it is never below any listed
 * row on any count. Throws on an empty table (preflight refuses one; pricing on it would be free).
 */
export function highestRow(prices: Prices): PriceRow {
  const rows = Object.values(prices);
  const first = rows[0];
  if (!first) throw new Error('price table has no rows');
  return rows.reduce((a, r) => ({
    input: Math.max(a.input, r.input),
    output: Math.max(a.output, r.output),
    cacheRead: Math.max(a.cacheRead, r.cacheRead),
    cacheWrite: Math.max(a.cacheWrite, r.cacheWrite),
    maxCallUsd: Math.max(a.maxCallUsd, r.maxCallUsd),
  }));
}

/** Integer micro-dollars of a dollar figure (prices hold at most six decimals, so this is exact). */
export function toMicros(dollars: number): bigint {
  return BigInt(Math.round(dollars * SCALE));
}

/** Dollars of integer micro-dollars, for display and the `numeric(12,6)` columns. */
export function fromMicros(micros: bigint): number {
  return Number(micros) / SCALE;
}

export interface CallPrice {
  /** Micro-dollars stored on the call row (`model_calls.usd`); summed into the run and the month. */
  micros: bigint;
  /** False when no count was priced: count mode, a lost count, a non-2xx with no usage. */
  priced: boolean;
  /** The row used: the model's own, `highest` for an unpriced model, `max-call` for a lost count, `none` at $0. */
  row: 'own' | 'highest' | 'max-call' | 'none';
  /** `model_calls.price_ref` (plan §5): the applied model-map commit and the model whose row priced it. */
  priceRef: string;
}

const isOk = (status: number) => status >= 200 && status < 300;

/**
 * v0.7 review fix C5: models whose list price has a dearer tier above a prompt size (input plus
 * cache tokens). `PriceRow` holds one rate (decision 42: no multiplier field), so a call above the
 * threshold is charged the higher of its tokens at the row and the highest row's `maxCallUsd`,
 * unpriced: an over-count, never an under-count. Source: Anthropic's model table (cached
 * 2026-11-03: Claude Haiku 5.5 is $0.10/$0.50 up to 100K prompt tokens, $0.50/$2.50 beyond).
 * Long-context tiers that need the `context-1m-` beta cannot occur: the key routes drop it.
 */
export const TIERED_PROMPT_TOKENS: Readonly<Record<string, number>> = { 'claude-haiku-5-5': 100_000 };

/**
 * Prices one usage record, once, with the price row in force when it is logged (`commit` names
 * the applied model map). Rules (plan 3.2):
 * - count mode: $0, unpriced (call rows hold no dollars; the call cap is the stop);
 * - usage mode, every count present: tokens × row, rounded up to the micro-dollar; the model's own
 *   row, else the highest row; never $0 for a call with tokens;
 * - usage mode, 2xx (or status 0: forwarded, no answer) with a missing count (a cut stream, no
 *   `usage`, a body that did not parse): unpriced at the highest `maxCallUsd`;
 * - usage mode, a real non-2xx answer with no count: $0, unpriced; it still counts as a call;
 * - usage mode, a tiered model above its threshold (`TIERED_PROMPT_TOKENS`): the higher of its
 *   tokens at the row and the highest `maxCallUsd`, unpriced.
 */
export function priceCall(r: PricedCounts, prices: Prices, mode: MeterMode, commit: string): CallPrice {
  const ref = (model: string | null) => `${commit}:${model ?? '-'}`;
  if (mode === 'count') return { micros: 0n, priced: false, row: 'none', priceRef: ref(null) };
  const counts = [r.input, r.output, r.cacheRead, r.cacheWrite];
  const complete = counts.every((c) => typeof c === 'number' && Number.isSafeInteger(c) && c >= 0);
  if (!complete) {
    // Status 0: forwarded and no answer arrived. Whether it was billed is unknown, so it is charged
    // like a cut stream; only a real non-2xx answer is $0.
    if (r.status !== 0 && !isOk(r.status)) return { micros: 0n, priced: false, row: 'none', priceRef: ref(null) };
    return { micros: toMicros(highestRow(prices).maxCallUsd), priced: false, row: 'max-call', priceRef: ref(null) };
  }
  const own = r.model !== null && Object.hasOwn(prices, r.model) ? prices[r.model] : undefined;
  const row = own ?? highestRow(prices);
  const pico =
    BigInt(r.input as number) * toMicros(row.input) +
    BigInt(r.output as number) * toMicros(row.output) +
    BigInt(r.cacheRead as number) * toMicros(row.cacheRead) +
    BigInt(r.cacheWrite as number) * toMicros(row.cacheWrite);
  // USD per 1e6 tokens × tokens, in micro-dollar prices, is picodollars; round up to micro-dollars.
  const micros = (pico + BigInt(SCALE) - 1n) / BigInt(SCALE);
  const tier =
    r.model !== null && Object.hasOwn(TIERED_PROMPT_TOKENS, r.model) ? TIERED_PROMPT_TOKENS[r.model] : undefined;
  const prompt = (r.input as number) + (r.cacheRead as number) + (r.cacheWrite as number);
  if (tier !== undefined && prompt > tier) {
    const max = toMicros(highestRow(prices).maxCallUsd);
    return { micros: micros > max ? micros : max, priced: false, row: 'max-call', priceRef: ref(null) };
  }
  return { micros, priced: true, row: own ? 'own' : 'highest', priceRef: ref(own ? r.model : 'highest') };
}

/** The price of a call admitted and never recorded by step end (`Meter.close`): unpriced, at the highest `maxCallUsd` in usage mode. */
export function unrecordedCallPrice(prices: Prices, mode: MeterMode, commit: string): CallPrice {
  if (mode === 'count') return { micros: 0n, priced: false, row: 'none', priceRef: `${commit}:-` };
  return { micros: toMicros(highestRow(prices).maxCallUsd), priced: false, row: 'max-call', priceRef: `${commit}:-` };
}

/** Count mode's printed worst case (plan 3.2): the call cap × the largest `maxCallUsd`. Not a start check. */
export function worstCaseMicros(callCap: number, prices: Prices): bigint {
  return BigInt(callCap) * toMicros(highestRow(prices).maxCallUsd);
}

// The pricing half of the shared accounting (plan-v0.7 3.2; inv-58, inv-61): the ledger (V7-5)
// prices each usage record once with these rules. They live in `@asf/api` (`price.ts`) because
// seams' `FakeMeter` uses the same rules and may not import the service; this module is the
// budget's entry to them. Moved from the ahead packages (route-anthropic `price.ts`,
// route-openrouter `accounting.ts`) by V7-0.
// Decision 59 adds the record-only rules below (`recordCallPrice`): dollars only where a price row
// is given.
import {
  type CallPrice,
  priceCall as enforcedPriceCall,
  unrecordedCallPrice as enforcedUnrecordedPrice,
  type MeterMode,
  type PricedCounts,
  type Prices,
} from '@asf/api';

export {
  type CallPrice,
  fromMicros,
  highestRow,
  type PricedCounts,
  type PricesParse,
  parsePrices,
  priceCall,
  tierPriced,
  toMicros,
  unrecordedCallPrice,
  worstCaseMicros,
} from '@asf/api';

/**
 * Decision 59 (record-only, `BUDGET_ENFORCE` false): dollars only where a price row is given.
 * - No price table: every call is recorded at $0, unpriced (its tokens and status are still stored).
 * - Usage mode, every count present: the model's own row prices it (`priceCall`, the tiered rule
 *   included); a model with no row of its own is recorded at $0, unpriced, never at another row.
 * - Usage mode, a lost count (a cut stream, a 2xx with no usage): `priceCall`'s estimate at the
 *   highest `maxCallUsd`, unpriced, when the table has rows; a model known to have no row: $0.
 * - Count mode: $0, unpriced (the proxy reads no counts), as before.
 * With enforcement on, `priceCall` alone (inv-61: a helper model at the highest row).
 */
export function recordCallPrice(
  r: PricedCounts,
  prices: Prices,
  mode: MeterMode,
  commit: string,
  enforce: boolean,
): CallPrice {
  if (enforce) return enforcedPriceCall(r, prices, mode, commit);
  const none: CallPrice = { micros: 0n, priced: false, row: 'none', priceRef: `${commit}:-` };
  if (mode === 'count' || Object.keys(prices).length === 0) return none;
  if (r.model !== null && !Object.hasOwn(prices, r.model)) return none;
  return enforcedPriceCall(r, prices, mode, commit);
}

/** A call admitted and never recorded by step end: as `unrecordedCallPrice`, or $0 with no price table (record-only). */
export function recordUnrecordedPrice(prices: Prices, mode: MeterMode, commit: string, enforce: boolean): CallPrice {
  if (!enforce && Object.keys(prices).length === 0)
    return { micros: 0n, priced: false, row: 'none', priceRef: `${commit}:-` };
  return enforcedUnrecordedPrice(prices, mode, commit);
}

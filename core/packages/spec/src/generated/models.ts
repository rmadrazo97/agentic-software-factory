/* Generated from schemas/deployment/models.schema.json by json-schema-to-typescript (pnpm --filter @asf/spec generate). Do not edit. */

/**
 * .factory/models.yaml: the deployment's model map (plan §9, decision D11). Not a spec kind: no envelope. Read from the control repo's protected head; a tier's model ID is write-once (checked at apply, not here).
 */
export interface ModelMap {
  /**
   * The one model provider, for example anthropic.
   */
  provider: string;
  /**
   * The provider plan: api (a per-token key held at the proxy) or seat (until V7-11).
   */
  plan: string;
  /**
   * Tier -> exact provider model ID.
   */
  tiers: {
    [k: string]: string;
  };
  /**
   * Concrete model ID -> its price row. Optional with plan api (decision 59: dollars are recorded only where a row is given); ignored with plan seat. Prices hold the provider price only.
   */
  prices?: {
    [k: string]: PriceRow;
  };
  /**
   * The factory's monthly figure in USD, summed per UTC month: notices at 80% and 100%, never a stop (decision 59). Optional with plan api; ignored with seat.
   */
  monthlyBudgetUsd?: number;
}
/**
 * The provider's list or contract price in USD per million tokens, and maxCallUsd: the dearest single call a person expects of the model. No other key (decision 42).
 */
export interface PriceRow {
  /**
   * USD per million input tokens.
   */
  input: number;
  /**
   * USD per million output tokens.
   */
  output: number;
  /**
   * USD per million cache-read tokens.
   */
  cacheRead: number;
  /**
   * USD per million cache-write tokens.
   */
  cacheWrite: number;
  /**
   * The dearest single call, in USD: prices a call that lost its count.
   */
  maxCallUsd: number;
}

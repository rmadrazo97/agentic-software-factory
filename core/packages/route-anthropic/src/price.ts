// The price table and the price of one call (plan 3.2, §5 `PriceRow`; cost invariants 1 and 3;
// inv-58, inv-61). Prices are the provider's list or contract price per million tokens and nothing
// else: the schema is strict, so no fee, markup, multiplier or discount key can exist (decision 42).
// Dollars are computed in integers (picodollars, then micro-dollars rounded up), so a call with
// tokens is never $0 and a sum never drifts by floating point.
import { z } from 'zod';
import type { MeterMode, PriceRow, UsageRecord } from './proposed-contract.js';

/** At most six decimal places: the price × tokens product is exact in picodollars. */
const SCALE = 1_000_000;

function hasAtMostSixDecimals(n: number): boolean {
  return Math.abs(Math.round(n * SCALE) - n * SCALE) < 1e-6;
}

const usd = z
  .number()
  .finite()
  .positive()
  .max(1_000_000)
  .refine(hasAtMostSixDecimals, { message: 'at most six decimal places' });

/** One row: USD per million tokens for each of the four counts, and the dearest single call (call 7). */
export const PriceRowSchema = z.strictObject({
  input: usd,
  output: usd,
  cacheRead: usd,
  cacheWrite: usd,
  maxCallUsd: usd,
});

/** A concrete Anthropic model ID: no `-latest` alias, no wildcard. */
export const ANTHROPIC_MODEL_ID_RE = /^claude-[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function isConcreteAnthropicModel(id: string): boolean {
  return ANTHROPIC_MODEL_ID_RE.test(id) && !/-latest$/.test(id);
}

/** The `prices` map: concrete model ID → row; at least one row. */
export const AnthropicPriceTableSchema = z
  .record(z.string().refine(isConcreteAnthropicModel, { message: 'a concrete Anthropic model ID' }), PriceRowSchema)
  .refine((t) => Object.keys(t).length > 0, { message: 'at least one price row' });

export type PriceTable = Record<string, PriceRow>;

export type PriceTableParse = { ok: true; table: PriceTable } | { ok: false; problems: string[] };

/** Parses `models.prices` as written in `.factory/models.yaml` (already YAML-decoded). */
export function parsePriceTable(input: unknown): PriceTableParse {
  const r = AnthropicPriceTableSchema.safeParse(input);
  if (r.success) return { ok: true, table: r.data };
  return { ok: false, problems: r.error.issues.map((i) => `prices.${i.path.join('.')}: ${i.message}`) };
}

/** True when the tier's model has its own row: a tier with no row starts no run (inv-61). */
export function tierPriced(table: PriceTable, modelId: string): boolean {
  return Object.hasOwn(table, modelId);
}

/**
 * The row an unpriced model (a harness's helper model) is charged at: the table's highest row. Ours:
 * "highest" is taken per component (the largest of each price across rows), so the row is never below
 * any listed row on any count.
 */
export function highestRow(table: PriceTable): PriceRow {
  const rows = Object.values(table);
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

/** Dollars of integer micro-dollars, for display and the `numeric(12,6)` column. */
export function fromMicros(micros: bigint): number {
  return Number(micros) / SCALE;
}

export interface CallPrice {
  /** Micro-dollars stored on the call row; summed into the run and the month. */
  micros: bigint;
  /** False when no count was read: count mode, a cut stream, a 2xx with no `usage`, a non-2xx. */
  priced: boolean;
  /** The row used: the model's own, `highest` for an unpriced model, `max-call` for a call with no count, `none` at $0. */
  row: 'own' | 'highest' | 'max-call' | 'none';
  /** `price_ref` (plan §5): the applied model-map commit and the model whose row priced it. */
  priceRef: string;
}

const isOk = (status: number) => status >= 200 && status < 300;

/**
 * Prices one usage record, once, with the price row in force when it is logged (`commit` names the
 * applied model map). Rules (plan 3.2):
 *   - count mode: $0, unpriced (call rows hold no dollars; the call cap is the stop).
 *   - usage mode, every count present: tokens × row, rounded up to the micro-dollar. The model's own
 *     row, else the highest row. Never $0 for a call with tokens.
 *   - usage mode, 2xx (or no answer at all: status 0) with a missing count (cut stream, no `usage`,
 *     a body that did not parse, a transport failure after forwarding):
 *     unpriced at the highest `maxCallUsd`.
 *   - usage mode, non-2xx with no count: $0, unpriced; it still counts as a call.
 */
export function priceCall(r: UsageRecord, table: PriceTable, mode: MeterMode, commit: string): CallPrice {
  const ref = (model: string | null) => `${commit}:${model ?? '-'}`;
  if (mode === 'count') return { micros: 0n, priced: false, row: 'none', priceRef: ref(null) };
  const counts = [r.input, r.output, r.cacheRead, r.cacheWrite];
  const complete = counts.every((c) => typeof c === 'number' && Number.isSafeInteger(c) && c >= 0);
  if (!complete) {
    // Status 0: the call was forwarded and no answer arrived (a transport failure). Whether it was
    // billed is unknown, so it is charged like a cut stream; only a real non-2xx answer is $0.
    if (r.status !== 0 && !isOk(r.status)) return { micros: 0n, priced: false, row: 'none', priceRef: ref(null) };
    return { micros: toMicros(highestRow(table).maxCallUsd), priced: false, row: 'max-call', priceRef: ref(null) };
  }
  const own = r.model !== null && Object.hasOwn(table, r.model) ? table[r.model] : undefined;
  const row = own ?? highestRow(table);
  const pico =
    BigInt(r.input as number) * toMicros(row.input) +
    BigInt(r.output as number) * toMicros(row.output) +
    BigInt(r.cacheRead as number) * toMicros(row.cacheRead) +
    BigInt(r.cacheWrite as number) * toMicros(row.cacheWrite);
  // price is USD per 1e6 tokens, so tokens × micro-dollar price is picodollars; round up to micro-dollars.
  const micros = (pico + BigInt(SCALE) - 1n) / BigInt(SCALE);
  return { micros, priced: true, row: own ? 'own' : 'highest', priceRef: ref(own ? r.model : 'highest') };
}

/** Count mode's printed worst case (plan 3.2): the call cap × the largest `maxCallUsd`. */
export function worstCaseMicros(callCap: number, table: PriceTable): bigint {
  return BigInt(callCap) * toMicros(highestRow(table).maxCallUsd);
}

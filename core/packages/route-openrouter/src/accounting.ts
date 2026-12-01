// Usage and price rules shared by both key routes (plan-v0.7 3.2, inv-58, inv-61).
//
// LOCAL COPY. The plan puts these rules in `route-key/src/rules.ts` (reading usage) and
// `service/src/budget/price.ts` (pricing); neither exists yet. They are written here once, with
// no OpenRouter knowledge, so the Anthropic route and the budget module can take this file as is.
// The coordinator dedupes at wave A/B (see core/.build/requests/ahead-v07-openrouter.md).
//
// Both routes answer in Anthropic's Messages format (OpenRouter serves it at /api/v1/messages,
// S-489), so one reader serves both. Dollars are never taken from an answer (OpenRouter's
// `usage.cost` and any harness figure are ignored): the service prices tokens with its own rows.
import type { Refusal } from '@asf/seams';
import type { Answer, MeterMode, PriceRow, PriceTable, UsageRecord } from './proposed-contract.js';

const PRICE_KEYS = ['input', 'output', 'cacheRead', 'cacheWrite', 'maxCallUsd'] as const;

// ---- reading usage from an answer ----

type Json = Record<string, unknown>;

function isObject(v: unknown): v is Json {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** A token count: a finite integer ≥ 0, else null (a missing or malformed count is "no count", never 0). */
function count(v: unknown): number | null {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : null;
}

function str(v: unknown): string | null {
  return typeof v === 'string' && v.length > 0 ? v : null;
}

const EMPTY: Answer = {
  model: null,
  provider: null,
  input: null,
  output: null,
  cacheRead: null,
  cacheWrite: null,
  complete: false,
};

function fromUsage(base: Answer, usage: unknown): Answer {
  if (!isObject(usage)) return base;
  return {
    ...base,
    input: count(usage.input_tokens) ?? base.input,
    output: count(usage.output_tokens) ?? base.output,
    cacheRead: count(usage.cache_read_input_tokens) ?? base.cacheRead,
    cacheWrite: count(usage.cache_creation_input_tokens) ?? base.cacheWrite,
  };
}

/** A non-streamed Messages answer. Complete when it carries both input and output counts. */
export function readJsonAnswer(body: string): Answer {
  let msg: unknown;
  try {
    msg = JSON.parse(body);
  } catch {
    return EMPTY;
  }
  if (!isObject(msg)) return EMPTY;
  const a = fromUsage({ ...EMPTY, model: str(msg.model), provider: str(msg.provider) }, msg.usage);
  return { ...a, complete: a.input !== null && a.output !== null };
}

/**
 * A streamed Messages answer (server-sent events). `message_start` names the model and the input
 * counts; each `message_delta` carries cumulative counts; `message_stop` ends it. Complete only
 * when a `message_delta` with an output count and the `message_stop` both arrived: a stream the
 * client cut before its last usage event is incomplete (plan 3.2, "no call closes for free").
 * An `error` event mid-stream leaves it incomplete too.
 */
export function readSseAnswer(body: string): Answer {
  let a: Answer = { ...EMPTY };
  let sawDeltaOutput = false;
  let sawStop = false;
  let sawError = false;
  for (const line of body.split(/\r?\n/)) {
    if (!line.startsWith('data:')) continue;
    let ev: unknown;
    try {
      ev = JSON.parse(line.slice(5).trim());
    } catch {
      continue;
    }
    if (!isObject(ev)) continue;
    switch (ev.type) {
      case 'message_start': {
        const m = ev.message;
        if (!isObject(m)) break;
        a = fromUsage({ ...a, model: str(m.model) ?? a.model, provider: str(m.provider) ?? a.provider }, m.usage);
        break;
      }
      case 'message_delta': {
        a = fromUsage({ ...a, provider: str(ev.provider) ?? a.provider }, ev.usage);
        if (isObject(ev.usage) && count(ev.usage.output_tokens) !== null) sawDeltaOutput = true;
        break;
      }
      case 'message_stop':
        sawStop = true;
        break;
      case 'error':
        sawError = true;
        break;
      default:
        break;
    }
  }
  return { ...a, complete: sawDeltaOutput && sawStop && !sawError && a.input !== null };
}

/** Reads an answer by its content type. Anything not JSON or SSE reads as no usage. */
export function readMessagesAnswer(a: { contentType: string; body: string }): Answer {
  const ct = a.contentType.toLowerCase();
  if (ct.includes('text/event-stream')) return readSseAnswer(a.body);
  if (ct.includes('json')) return readJsonAnswer(a.body);
  return EMPTY;
}

/**
 * The record the proxy writes for one call. An incomplete 2xx answer keeps no output count, so
 * pricing sees "a missing count" and charges the dearest call.
 */
export function toUsageRecord(
  ids: { runId: string | null; stepId: string; seq: number },
  status: number,
  a: Answer,
  mode: MeterMode,
): UsageRecord {
  if (mode === 'count') {
    return {
      ...ids,
      model: null,
      provider: null,
      status,
      input: null,
      output: null,
      cacheRead: null,
      cacheWrite: null,
    };
  }
  const ok2xx = status >= 200 && status < 300;
  return {
    ...ids,
    model: a.model,
    provider: a.provider,
    status,
    input: a.input,
    output: ok2xx && !a.complete ? null : a.output,
    cacheRead: a.cacheRead,
    cacheWrite: a.cacheWrite,
  };
}

// ---- price rows ----

/**
 * Checks a `prices` table (plan §5, `PriceRow`, strict). Any key other than the five is refused,
 * so no fee, markup or multiplier can enter the price path (decision 42, inv-61).
 */
export function checkPriceTable(raw: unknown): Refusal[] {
  const out: Refusal[] = [];
  if (!isObject(raw) || Object.keys(raw).length === 0) {
    return [{ rule: 'prices-empty', message: 'prices must name at least one model' }];
  }
  for (const [model, row] of Object.entries(raw)) {
    if (model.trim() !== model || model.length === 0) {
      out.push({ rule: 'prices-model-id', message: 'a price row key must be a model ID' });
    }
    if (!isObject(row)) {
      out.push({ rule: 'prices-row', message: `price row for ${model} must be an object` });
      continue;
    }
    for (const k of Object.keys(row)) {
      if (!(PRICE_KEYS as readonly string[]).includes(k)) {
        out.push({ rule: 'prices-unknown-key', message: `price row for ${model}: no field "${k}" (list price only)` });
      }
    }
    for (const k of PRICE_KEYS) {
      const v = row[k];
      if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) {
        out.push({ rule: 'prices-not-positive', message: `price row for ${model}: ${k} must be a number > 0` });
      }
    }
  }
  return out;
}

/** A tier's model with no price row starts no run (plan 3.2, inv-61). */
export function checkPriced(prices: PriceTable, modelId: string): Refusal | null {
  return Object.hasOwn(prices, modelId)
    ? null
    : { rule: 'unpriced', message: 'the tier model has no price row; no run starts' };
}

// ---- pricing one call ----

export interface PricedCall {
  /** Dollars to store, 6 decimals, rounded up: a call with tokens is never $0. */
  usd: number;
  /** False when the dollars are a stand-in (count mode, or a lost count priced at `maxCallUsd`). */
  priced: boolean;
  /** The price row used: the model, the dearest row for an unpriced model, or null. */
  row: string | null;
  basis: 'count-mode' | 'tokens' | 'unpriced-model' | 'lost-count' | 'no-usage-error';
}

/** Micro-dollars → dollars with 6 decimals, rounded up; anything above zero is at least $0.000001. */
function ceilUsd(micro: number): number {
  if (micro <= 0) return 0;
  const m = Math.ceil(Math.round(micro * 1000) / 1000);
  return Math.max(1, m) / 1e6;
}

function microFor(row: PriceRow, r: UsageRecord): number {
  // USD per million tokens × tokens = micro-dollars.
  return (
    (r.input ?? 0) * row.input +
    (r.output ?? 0) * row.output +
    (r.cacheRead ?? 0) * row.cacheRead +
    (r.cacheWrite ?? 0) * row.cacheWrite
  );
}

/** The dearest single call in the table (the fallback for a call that lost its count). */
export function highestMaxCallUsd(prices: PriceTable): number {
  let max = 0;
  for (const row of Object.values(prices)) max = Math.max(max, row.maxCallUsd);
  return max;
}

/**
 * Prices one usage record (plan 3.2):
 * - count mode: $0, `priced: false` (count-mode rows hold no dollars);
 * - a non-2xx answer with no usage: $0, still a call;
 * - a 2xx answer with a missing input or output count (incl. a cut stream): the table's highest
 *   `maxCallUsd`, `priced: false`;
 * - a model with no row (a helper): priced at the row that makes this call dearest;
 * - otherwise the model's own row. Missing cache counts read as 0.
 * Priced once by the caller and stored; never recomputed (inv-58).
 */
export function priceCall(r: UsageRecord, prices: PriceTable, mode: MeterMode): PricedCall {
  if (mode === 'count') return { usd: 0, priced: false, row: null, basis: 'count-mode' };
  // Preflight refuses an empty table; pricing on one would make every call free, so it throws.
  if (Object.keys(prices).length === 0) throw new Error('priceCall: empty price table (preflight should refuse it)');
  const ok2xx = r.status >= 200 && r.status < 300;
  const hasCounts = r.input !== null && r.output !== null;
  if (!ok2xx && r.input === null && r.output === null && r.cacheRead === null && r.cacheWrite === null) {
    return { usd: 0, priced: true, row: null, basis: 'no-usage-error' };
  }
  if (ok2xx && !hasCounts) {
    return { usd: ceilUsd(highestMaxCallUsd(prices) * 1e6), priced: false, row: null, basis: 'lost-count' };
  }
  const own = r.model !== null && Object.hasOwn(prices, r.model) ? prices[r.model] : undefined;
  if (own && r.model !== null) {
    return { usd: ceilUsd(microFor(own, r)), priced: true, row: r.model, basis: 'tokens' };
  }
  let best: { model: string; micro: number } | null = null;
  for (const [model, row] of Object.entries(prices)) {
    const micro = microFor(row, r);
    if (best === null || micro > best.micro) best = { model, micro };
  }
  // `best` is set: the table is not empty.
  const b = best as { model: string; micro: number };
  return { usd: ceilUsd(b.micro), priced: true, row: b.model, basis: 'unpriced-model' };
}

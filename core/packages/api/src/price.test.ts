// inv-58 (priced once; no call closes for free) and inv-61 (no model call is free; no markup).
// Moved with `price.ts` from the ahead package `route-anthropic` (V7-0).
import { describe, expect, it } from 'vitest';
import type { Prices } from './config.js';
import { PRICE_ROW_KEYS, PriceRowSchema, priceModelFits } from './config.js';
import {
  fromMicros,
  highestRow,
  type PricedCounts,
  parsePrices,
  priceCall,
  TIERED_PROMPT_TOKENS,
  tierPriced,
  toMicros,
  unrecordedCallPrice,
  worstCaseMicros,
} from './price.js';

const OPUS = 'claude-opus-5-5';
const SONNET = 'claude-sonnet-5-5';
const HAIKU = 'claude-haiku-5-5';
const COMMIT = 'a'.repeat(40);
/** List prices for fixtures only (cached 2026-11-03); cache write 1.25 × input; maxCallUsd 1M in + 128K out. */
const PRICES: Prices = {
  [OPUS]: { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5, maxCallUsd: 6.56 },
  [SONNET]: { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5, maxCallUsd: 3.28 },
  [HAIKU]: { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125, maxCallUsd: 0.164 },
};

const rec = (over: Partial<PricedCounts> = {}): PricedCounts => ({
  model: OPUS,
  status: 200,
  input: 1000,
  output: 500,
  cacheRead: 20_000,
  cacheWrite: 2000,
  ...over,
});

describe('parsePrices (the no-markup rule, decision 42)', () => {
  it('accepts positive list prices for concrete model IDs', () => {
    expect(parsePrices(PRICES, 'anthropic')).toEqual({ ok: true, prices: PRICES });
    expect(parsePrices({ 'anthropic/claude-sonnet-5.5': PRICES[SONNET] }, 'openrouter').ok).toBe(true);
  });

  it('a row has exactly the five keys; the schema is strict', () => {
    expect(Object.keys(PriceRowSchema.shape)).toEqual([...PRICE_ROW_KEYS]);
    for (const k of ['markup', 'markupPct', 'fee', 'feeUsd', 'multiplier', 'margin', 'surcharge', 'discount']) {
      expect(PriceRowSchema.safeParse({ ...PRICES[OPUS], [k]: 1 }).success, k).toBe(false);
    }
  });

  it('a key must be the provider’s concrete model', () => {
    expect(priceModelFits('anthropic', OPUS)).toBe(true);
    expect(priceModelFits('anthropic', 'anthropic/claude-sonnet-5.5')).toBe(false);
    expect(priceModelFits('openrouter', 'anthropic/claude-sonnet-5.5')).toBe(true);
    for (const id of ['fee', 'markup', 'openrouter/auto:floor', '~anthropic/x', '@preset/x', 'claude-opus-latest']) {
      expect(priceModelFits('anthropic', id) || priceModelFits('openrouter', id), id).toBe(false);
    }
  });

  it.each([
    ['a markup key in a row', { [OPUS]: { ...PRICES[OPUS], markup: 0.1 } }],
    ['a fee key in a row', { [OPUS]: { ...PRICES[OPUS], fee: 1 } }],
    ['a multiplier key in a row', { [OPUS]: { ...PRICES[OPUS], multiplier: 1.2 } }],
    ['a discount key in a row', { [OPUS]: { ...PRICES[OPUS], discount: 0.1 } }],
    ['a zero price', { [OPUS]: { ...PRICES[OPUS], cacheRead: 0 } }],
    ['a negative price', { [OPUS]: { ...PRICES[OPUS], output: -1 } }],
    ['a missing maxCallUsd', { [OPUS]: { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 } }],
    ['a price as a string', { [OPUS]: { ...PRICES[OPUS], input: '4' } }],
    ['seven decimals', { [OPUS]: { ...PRICES[OPUS], input: 0.1234567 } }],
    ['an alias model', { 'claude-opus-latest': PRICES[OPUS] }],
    ['a wildcard model', { 'claude-*': PRICES[OPUS] }],
    ['a fee pseudo-model', { fee: PRICES[OPUS] }],
    ['no rows', {}],
    ['not a map', [PRICES[OPUS]]],
  ])('refuses %s', (_n, input) => {
    const r = parsePrices(input, 'anthropic');
    expect(r.ok).toBe(false);
  });

  it('a tier with no row is unpriced', () => {
    expect(tierPriced(PRICES, OPUS)).toBe(true);
    expect(tierPriced(PRICES, 'claude-opus-4-8')).toBe(false);
    expect(tierPriced(PRICES, 'constructor')).toBe(false);
  });
});

describe('priceCall', () => {
  it('prices every count at the model row, exactly, rounded up to the micro-dollar', () => {
    // 1000×4 + 500×20 + 20000×0.2 + 2000×5 = 4000 + 10000 + 4000 + 10000 µ$ = $0.028
    expect(priceCall(rec(), PRICES, 'usage', COMMIT)).toEqual({
      micros: 28_000n,
      priced: true,
      row: 'own',
      priceRef: `${COMMIT}:${OPUS}`,
    });
    // 3 × 0.01 µ$ = 0.03 µ$ → 1 µ$: a call with tokens is never $0.
    const tiny = priceCall(
      rec({ model: HAIKU, input: 0, output: 0, cacheRead: 3, cacheWrite: 0 }),
      PRICES,
      'usage',
      COMMIT,
    );
    expect(tiny.micros).toBe(1n);
    // 0.3-style decimals stay exact (no float drift): 10 × 0.1 µ$ = 1 µ$.
    expect(
      priceCall(rec({ model: HAIKU, input: 10, output: 0, cacheRead: 0, cacheWrite: 0 }), PRICES, 'usage', COMMIT)
        .micros,
    ).toBe(1n);
  });

  it('a call to an unpriced helper model is priced at the highest row, never lower than any row', () => {
    const p = priceCall(rec({ model: 'claude-helper-1' }), PRICES, 'usage', COMMIT);
    expect(p).toMatchObject({ priced: true, row: 'highest', priceRef: `${COMMIT}:highest` });
    for (const m of [OPUS, SONNET, HAIKU]) {
      expect(p.micros).toBeGreaterThanOrEqual(priceCall(rec({ model: m }), PRICES, 'usage', COMMIT).micros);
    }
    expect(priceCall(rec({ model: null }), PRICES, 'usage', COMMIT).row).toBe('highest');
  });

  it.each([
    ['a stream cut before its last usage event', { input: null, output: null, cacheRead: null, cacheWrite: null }],
    ['a 2xx with a missing count', { output: null }],
    [
      'a 2xx with no model and no counts',
      { model: null, input: null, output: null, cacheRead: null, cacheWrite: null },
    ],
  ])('%s is stored unpriced at the highest maxCallUsd', (_n, over) => {
    expect(priceCall(rec(over), PRICES, 'usage', COMMIT)).toMatchObject({
      micros: 6_560_000n,
      priced: false,
      row: 'max-call',
    });
  });

  it('a non-2xx with no usage is $0 and still a call; a non-2xx with usage is priced', () => {
    const none = { input: null, output: null, cacheRead: null, cacheWrite: null };
    expect(priceCall(rec({ status: 429, ...none }), PRICES, 'usage', COMMIT)).toMatchObject({
      micros: 0n,
      priced: false,
    });
    expect(priceCall(rec({ status: 500 }), PRICES, 'usage', COMMIT)).toMatchObject({ micros: 28_000n, priced: true });
  });

  it('a forwarded call with no answer (status 0) is charged like a cut stream', () => {
    const none = { input: null, output: null, cacheRead: null, cacheWrite: null };
    expect(priceCall(rec({ status: 0, model: null, ...none }), PRICES, 'usage', COMMIT)).toMatchObject({
      micros: 6_560_000n,
      priced: false,
    });
  });

  it('count mode holds no dollars on the call row', () => {
    expect(priceCall(rec(), PRICES, 'count', COMMIT)).toMatchObject({ micros: 0n, priced: false, row: 'none' });
  });

  it('a later price change moves no stored dollar: the price is a value, computed once', () => {
    const stored = priceCall(rec(), PRICES, 'usage', COMMIT);
    const raised: Prices = { ...PRICES, [OPUS]: { ...(PRICES[OPUS] as Prices[string]), input: 40 } };
    const again = priceCall(rec(), raised, 'usage', 'b'.repeat(40));
    expect(stored.micros).toBe(28_000n);
    expect(again.micros).not.toBe(stored.micros);
  });

  it('property: no call with tokens is $0, and the micros sum is exact for 2,000 random calls', () => {
    let x = 42;
    const rnd = (n: number) => {
      x = (x * 1103515245 + 12345) % 2147483648;
      return x % n;
    };
    const models = [OPUS, SONNET, HAIKU, 'claude-helper-9'];
    let sum = 0n;
    let pico = 0n;
    for (let i = 0; i < 2000; i++) {
      const r = rec({
        model: models[rnd(4)] ?? OPUS,
        input: rnd(5000),
        output: rnd(3000),
        cacheRead: rnd(100_000),
        cacheWrite: rnd(9000),
      });
      const p = priceCall(r, PRICES, 'usage', COMMIT);
      const tokens = (r.input ?? 0) + (r.output ?? 0) + (r.cacheRead ?? 0) + (r.cacheWrite ?? 0);
      if (tokens > 0) expect(p.micros).toBeGreaterThan(0n);
      const row = PRICES[r.model ?? ''] ?? highestRow(PRICES);
      const exact =
        BigInt(r.input ?? 0) * toMicros(row.input) +
        BigInt(r.output ?? 0) * toMicros(row.output) +
        BigInt(r.cacheRead ?? 0) * toMicros(row.cacheRead) +
        BigInt(r.cacheWrite ?? 0) * toMicros(row.cacheWrite);
      expect(p.micros * 1_000_000n - exact).toBeGreaterThanOrEqual(0n);
      expect(p.micros * 1_000_000n - exact).toBeLessThan(1_000_000n);
      sum += p.micros;
      pico += exact;
    }
    expect(sum * 1_000_000n).toBeGreaterThanOrEqual(pico);
  });

  it('a call admitted and never recorded is the highest maxCallUsd in usage mode, $0 in count mode', () => {
    expect(unrecordedCallPrice(PRICES, 'usage', COMMIT)).toEqual({
      micros: 6_560_000n,
      priced: false,
      row: 'max-call',
      priceRef: `${COMMIT}:-`,
    });
    expect(unrecordedCallPrice(PRICES, 'count', COMMIT).micros).toBe(0n);
  });

  it('an empty table throws rather than price a call at $0', () => {
    expect(() => highestRow({})).toThrow();
    expect(() => priceCall(rec({ model: 'x' }), {}, 'usage', COMMIT)).toThrow();
  });

  it('the count-mode worst case is the call cap × the largest maxCallUsd', () => {
    expect(fromMicros(worstCaseMicros(80, PRICES))).toBeCloseTo(524.8, 6);
  });
});

describe('C5: a tiered list price is never under-counted', () => {
  it('a Haiku 5.5 call at or under 100K prompt tokens is priced at its row', () => {
    const p = priceCall(
      rec({ model: HAIKU, input: 50_000, cacheRead: 50_000, cacheWrite: 0 }),
      PRICES,
      'usage',
      COMMIT,
    );
    expect(p).toMatchObject({ priced: true, row: 'own' });
  });

  it('above 100K it is charged at least the highest maxCallUsd, unpriced', () => {
    expect(TIERED_PROMPT_TOKENS[HAIKU]).toBe(100_000);
    const p = priceCall(
      rec({ model: HAIKU, input: 90_000, cacheRead: 10_000, cacheWrite: 1 }),
      PRICES,
      'usage',
      COMMIT,
    );
    expect(p).toMatchObject({ priced: false, row: 'max-call', micros: toMicros(6.56) });
  });
});

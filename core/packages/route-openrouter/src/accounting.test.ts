import { describe, expect, it } from 'vitest';
import {
  checkPriced,
  checkPriceTable,
  priceCall,
  readJsonAnswer,
  readMessagesAnswer,
  readSseAnswer,
  toUsageRecord,
} from './accounting.js';
import type { UsageRecord } from './proposed-contract.js';
import { HELPER, MODEL, PRICES } from './test/fixtures.js';

const IDS = { runId: 'r1', stepId: 's1', seq: 1 };

function rec(over: Partial<UsageRecord>): UsageRecord {
  return {
    ...IDS,
    model: MODEL,
    provider: 'Anthropic',
    status: 200,
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    ...over,
  };
}

function sse(events: Array<Record<string, unknown>>): string {
  return events.map((e) => `event: ${String(e.type)}\ndata: ${JSON.stringify(e)}\n\n`).join('');
}

const START = {
  type: 'message_start',
  message: {
    model: MODEL,
    provider: 'Anthropic',
    usage: { input_tokens: 100, output_tokens: 1, cache_read_input_tokens: 50, cache_creation_input_tokens: 5 },
  },
};

describe('reading usage (Anthropic Messages format, both routes)', () => {
  it('reads a JSON answer and ignores the provider-reported cost', () => {
    const a = readJsonAnswer(
      JSON.stringify({
        model: MODEL,
        provider: 'Anthropic',
        usage: {
          input_tokens: 10,
          output_tokens: 20,
          cache_read_input_tokens: 3,
          cache_creation_input_tokens: 4,
          cost: 0,
        },
      }),
    );
    expect(a).toEqual({
      model: MODEL,
      provider: 'Anthropic',
      input: 10,
      output: 20,
      cacheRead: 3,
      cacheWrite: 4,
      complete: true,
    });
  });

  it('reads a JSON answer with no usage as incomplete', () => {
    expect(readJsonAnswer(JSON.stringify({ model: MODEL })).complete).toBe(false);
    expect(readJsonAnswer('not json').complete).toBe(false);
    expect(readJsonAnswer(JSON.stringify({ usage: { input_tokens: -1, output_tokens: 2.5 } })).input).toBeNull();
  });

  it('reads a full stream: counts from message_start, output from the last message_delta', () => {
    const body = sse([
      START,
      { type: 'content_block_delta', delta: { text: 'x' } },
      { type: 'message_delta', usage: { output_tokens: 7 } },
      { type: 'message_delta', usage: { output_tokens: 42 } },
      { type: 'message_stop' },
    ]);
    expect(readMessagesAnswer({ contentType: 'text/event-stream; charset=utf-8', body })).toEqual({
      model: MODEL,
      provider: 'Anthropic',
      input: 100,
      output: 42,
      cacheRead: 50,
      cacheWrite: 5,
      complete: true,
    });
  });

  it('marks a stream cut before its last usage event incomplete', () => {
    expect(readSseAnswer(sse([START, { type: 'content_block_delta' }])).complete).toBe(false);
    expect(readSseAnswer(sse([START, { type: 'message_delta', usage: { output_tokens: 3 } }])).complete).toBe(false);
    expect(
      readSseAnswer(sse([START, { type: 'error', error: {} }, { type: 'message_delta', usage: { output_tokens: 3 } }]))
        .complete,
    ).toBe(false);
  });

  it('keeps no output count for an incomplete 2xx, so pricing sees a lost count', () => {
    const a = readSseAnswer(sse([START]));
    expect(toUsageRecord(IDS, 200, a, 'usage').output).toBeNull();
    expect(toUsageRecord(IDS, 200, a, 'count')).toMatchObject({ model: null, input: null, output: null });
  });

  it('reads an unknown content type as no usage', () => {
    expect(readMessagesAnswer({ contentType: 'text/html', body: '<p>' }).complete).toBe(false);
  });
});

describe('inv-61: prices are list prices only, and positive', () => {
  it('accepts the fixture table', () => {
    expect(checkPriceTable(PRICES)).toEqual([]);
  });

  it.each(['feeUsd', 'markupPct', 'multiplier', 'surcharge'])('refuses a %s field (decision 42)', (k) => {
    const raw = { [MODEL]: { ...PRICES[MODEL], [k]: 1 } };
    expect(checkPriceTable(raw).map((r) => r.rule)).toEqual(['prices-unknown-key']);
  });

  it.each([0, -1, Number.NaN, Number.POSITIVE_INFINITY, '2'])('refuses %s as a price', (v) => {
    const raw = { [MODEL]: { ...PRICES[MODEL], input: v } };
    expect(checkPriceTable(raw).map((r) => r.rule)).toEqual(['prices-not-positive']);
  });

  it('refuses an empty table, a missing field and a tier with no row', () => {
    expect(checkPriceTable({}).map((r) => r.rule)).toEqual(['prices-empty']);
    const { maxCallUsd: _drop, ...noMax } = PRICES[MODEL] ?? { maxCallUsd: 0 };
    expect(checkPriceTable({ [MODEL]: noMax }).map((r) => r.rule)).toEqual(['prices-not-positive']);
    expect(checkPriced(PRICES, MODEL)).toBeNull();
    expect(checkPriced(PRICES, 'anthropic/claude-opus-5.5')?.rule).toBe('unpriced');
  });
});

describe('inv-58, inv-61: pricing one call', () => {
  it('prices tokens with the model row (USD per million)', () => {
    const p = priceCall(
      rec({ input: 1_000_000, output: 100_000, cacheRead: 1_000_000, cacheWrite: 1_000 }),
      PRICES,
      'usage',
    );
    // 2 + 1 + 0.1 + 0.0025
    expect(p).toEqual({ usd: 3.1025, priced: true, row: MODEL, basis: 'tokens' });
  });

  it('never stores a call with tokens at $0: rounds up to the micro-dollar', () => {
    expect(priceCall(rec({ cacheRead: 1, input: 0, output: 0 }), PRICES, 'usage').usd).toBe(0.000001);
    expect(priceCall(rec({ input: 3, output: 0 }), PRICES, 'usage').usd).toBe(0.000006);
  });

  it('prices an unpriced helper model at the row that makes the call dearest', () => {
    const p = priceCall(rec({ model: 'anthropic/claude-other', input: 1000, output: 1000 }), PRICES, 'usage');
    expect(p).toMatchObject({ priced: true, row: MODEL, basis: 'unpriced-model', usd: 0.012 });
    expect(priceCall(rec({ model: null, input: 1000, output: 0 }), PRICES, 'usage').row).toBe(MODEL);
  });

  it('prices a 2xx with a lost count at the dearest maxCallUsd, marked unpriced', () => {
    for (const r of [rec({ input: null, output: null }), rec({ output: null }), rec({ input: null })]) {
      expect(priceCall(r, PRICES, 'usage')).toEqual({ usd: 4, priced: false, row: null, basis: 'lost-count' });
    }
    expect(priceCall(rec({ model: HELPER, output: null }), PRICES, 'usage').usd).toBe(4);
  });

  it('stores an error with no usage at $0, still a call', () => {
    const r = rec({
      status: 403,
      model: null,
      provider: null,
      input: null,
      output: null,
      cacheRead: null,
      cacheWrite: null,
    });
    expect(priceCall(r, PRICES, 'usage')).toEqual({ usd: 0, priced: true, row: null, basis: 'no-usage-error' });
  });

  it('holds no dollars in count mode', () => {
    expect(priceCall(rec({ input: 10, output: 10 }), PRICES, 'count')).toEqual({
      usd: 0,
      priced: false,
      row: null,
      basis: 'count-mode',
    });
  });

  it('refuses to price on an empty table rather than charge $0', () => {
    expect(() => priceCall(rec({ input: 1 }), {}, 'usage')).toThrow(/empty price table/);
  });

  it('property: in usage mode a 2xx call with tokens or a lost count is never $0, nor below its own row', () => {
    let seed = 7;
    const rnd = (n: number): number => {
      seed = (seed * 1103515245 + 12345) % 2 ** 31;
      return seed % n;
    };
    const models = [MODEL, HELPER, 'x/unpriced', null];
    for (let i = 0; i < 2000; i += 1) {
      const pick = <T>(xs: T[]): T => xs[rnd(xs.length)] as T;
      const count = (): number | null => (rnd(5) === 0 ? null : rnd(3) === 0 ? 0 : rnd(2_000_000));
      const r = rec({ model: pick(models), input: count(), output: count(), cacheRead: count(), cacheWrite: count() });
      const p = priceCall(r, PRICES, 'usage');
      const tokens = (r.input ?? 0) + (r.output ?? 0) + (r.cacheRead ?? 0) + (r.cacheWrite ?? 0);
      const lost = r.input === null || r.output === null;
      if (tokens > 0 || lost) expect(p.usd).toBeGreaterThan(0);
      else expect(p.usd).toBe(0);
      expect(Number.isInteger(Math.round(p.usd * 1e6))).toBe(true);
      const own = r.model ? PRICES[r.model] : undefined;
      if (own && r.input !== null && r.output !== null) {
        const exact =
          (r.input * own.input +
            r.output * own.output +
            (r.cacheRead ?? 0) * own.cacheRead +
            (r.cacheWrite ?? 0) * own.cacheWrite) /
          1e6;
        expect(p.usd).toBeGreaterThanOrEqual(exact - 1e-12);
        expect(p.usd - exact).toBeLessThan(1.000001e-6);
      }
    }
  });
});

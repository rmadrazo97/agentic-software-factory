// Route `openrouter`'s answers through the shared Messages reader (`usage.ts`), and its records
// through the shared price rules (`@asf/seams`, from `@asf/api`). Ported from route-openrouter's
// `accounting.test.ts` (V7-0): the reading half here; the pricing half's cases live in
// `api/src/price.test.ts` (one rule set: integer micro-dollars, the per-component highest row).
import { type MeterMode, priceCall, type UsageReading, type UsageRecord } from '@asf/seams';
import { describe, expect, it } from 'vitest';
import { MODEL, PRICES } from './testing/openrouter-fixtures.js';
import { messagesUsageReader, toUsageRecord } from './usage.js';

const IDS = { runId: 'r1', stepId: 's1', seq: 1 };
const COMMIT = 'd'.repeat(40);

function read(contentType: string, body: string): UsageReading {
  const r = messagesUsageReader(contentType);
  r.push(body);
  return r.finish();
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

const record = (reading: UsageReading, mode: MeterMode = 'usage', status = 200): UsageRecord =>
  toUsageRecord(IDS, status, reading, mode);

describe('reading usage (Anthropic Messages format, both routes)', () => {
  it('reads a JSON answer with its provider and ignores the provider-reported cost', () => {
    const body = JSON.stringify({
      model: MODEL,
      provider: 'Anthropic',
      usage: {
        input_tokens: 10,
        output_tokens: 20,
        cache_read_input_tokens: 3,
        cache_creation_input_tokens: 4,
        cost: 0,
      },
    });
    expect(read('application/json', body)).toEqual({
      model: MODEL,
      provider: 'Anthropic',
      input: 10,
      output: 20,
      cacheRead: 3,
      cacheWrite: 4,
      complete: true,
    });
    // OpenRouter's `usage.cost: 0` changes nothing: the factory prices tokens with its own rows (inv-58).
    expect(priceCall(record(read('application/json', body)), PRICES, 'usage', COMMIT).micros).toBeGreaterThan(0n);
  });

  it('reads a JSON answer with no usage, or that is not JSON, as incomplete', () => {
    expect(read('application/json', JSON.stringify({ model: MODEL })).complete).toBe(false);
    expect(read('application/json', 'not json').complete).toBe(false);
    expect(
      read('application/json', JSON.stringify({ usage: { input_tokens: -1, output_tokens: 2.5 } })).input,
    ).toBeNull();
  });

  it('reads a full stream: input from message_start, output from the last message_delta, provider named', () => {
    const body = sse([
      START,
      { type: 'content_block_delta', delta: { text: 'x' } },
      { type: 'message_delta', usage: { output_tokens: 7 } },
      { type: 'message_delta', usage: { output_tokens: 42 } },
      { type: 'message_stop' },
    ]);
    expect(read('text/event-stream; charset=utf-8', body)).toEqual({
      model: MODEL,
      provider: 'Anthropic',
      input: 100,
      output: 42,
      cacheRead: 50,
      cacheWrite: 5,
      complete: true,
    });
  });

  it('takes the provider from a message_delta too', () => {
    const { provider: _p, ...message } = START.message;
    const body = sse([
      { type: 'message_start', message },
      { type: 'message_delta', provider: 'Google Vertex', usage: { output_tokens: 3 } },
      { type: 'message_stop' },
    ]);
    expect(read('text/event-stream', body).provider).toBe('Google Vertex');
  });

  it('marks a stream cut before its last usage event, or with an error event, incomplete', () => {
    const sseRead = (events: Array<Record<string, unknown>>) => read('text/event-stream', sse(events)).complete;
    expect(sseRead([START, { type: 'content_block_delta' }])).toBe(false);
    expect(sseRead([START, { type: 'message_delta', usage: { output_tokens: 3 } }])).toBe(false);
    expect(sseRead([START, { type: 'error', error: {} }, { type: 'message_delta', usage: { output_tokens: 3 } }])).toBe(
      false,
    );
  });

  it('keeps no count for an incomplete 2xx, so pricing charges the dearest call', () => {
    const cut = read('text/event-stream', sse([START]));
    expect(record(cut).output).toBeNull();
    expect(priceCall(record(cut), PRICES, 'usage', COMMIT)).toMatchObject({
      micros: 4_000_000n,
      priced: false,
      row: 'max-call',
    });
    expect(record(cut, 'count')).toMatchObject({ model: null, provider: null, input: null, output: null });
  });

  it('reads an unknown content type as no usage', () => {
    expect(read('text/html', '<p>').complete).toBe(false);
  });

  it('an unpriced slug is priced at the highest row, never below the dearest listed row', () => {
    const r = record(
      read(
        'application/json',
        JSON.stringify({ model: 'x/unpriced', usage: { input_tokens: 1000, output_tokens: 1000 } }),
      ),
    );
    const own = priceCall({ ...r, model: MODEL }, PRICES, 'usage', COMMIT).micros;
    expect(priceCall(r, PRICES, 'usage', COMMIT)).toMatchObject({ priced: true, row: 'highest' });
    expect(priceCall(r, PRICES, 'usage', COMMIT).micros).toBeGreaterThanOrEqual(own);
  });
});

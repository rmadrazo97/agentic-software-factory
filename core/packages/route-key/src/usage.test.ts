// The usage reader: complete only with the final usage; every cut or malformed body is incomplete.
import { describe, expect, it } from 'vitest';
import { billedBeyondCounts, messagesUsageReader, readJsonBody, toUsageRecord } from './usage.js';

const ev = (type: string, data: unknown) =>
  `event: ${type}\ndata: ${JSON.stringify({ type, ...(data as object) })}\n\n`;

function stream(opts: { deltaUsage?: unknown; stop?: boolean; model?: string; startUsage?: unknown } = {}): string[] {
  const parts = [
    ev('message_start', {
      message: {
        id: 'msg_1',
        type: 'message',
        model: opts.model ?? 'claude-opus-5-5',
        usage: opts.startUsage ?? {
          input_tokens: 100,
          cache_read_input_tokens: 50,
          cache_creation_input_tokens: 10,
          output_tokens: 1,
        },
      },
    }),
    ev('content_block_start', { index: 0, content_block: { type: 'text', text: '' } }),
    ev('ping', {}),
    ev('content_block_delta', { index: 0, delta: { type: 'text_delta', text: 'hi' } }),
    ev('content_block_stop', { index: 0 }),
    ev('message_delta', {
      delta: { stop_reason: 'end_turn' },
      ...(opts.deltaUsage === undefined
        ? { usage: { output_tokens: 40 } }
        : opts.deltaUsage === null
          ? {}
          : { usage: opts.deltaUsage }),
    }),
  ];
  if (opts.stop !== false) parts.push(ev('message_stop', {}));
  return parts;
}

const sseRead = (chunks: Array<string | Uint8Array>) => {
  const r = messagesUsageReader('text/event-stream; charset=utf-8');
  for (const c of chunks) r.push(c);
  return r.finish();
};

const FULL = {
  model: 'claude-opus-5-5',
  provider: null,
  input: 100,
  output: 40,
  cacheRead: 50,
  cacheWrite: 10,
  complete: true,
};

describe('SSE answers', () => {
  it('reads model and the four counts; the delta usage is cumulative and wins', () => {
    expect(sseRead(stream())).toEqual(FULL);
  });

  it('survives any chunk boundary, CRLF line ends and byte-split UTF-8', () => {
    const whole = stream().join('');
    for (const size of [1, 2, 3, 7, 64]) {
      const chunks: string[] = [];
      for (let i = 0; i < whole.length; i += size) chunks.push(whole.slice(i, i + size));
      expect(sseRead(chunks)).toEqual(FULL);
    }
    expect(sseRead([whole.replaceAll('\n', '\r\n')])).toEqual(FULL);
    const bytes = new TextEncoder().encode(stream({ model: 'claude-opus-5-5' }).join('').replace('hi', 'héllo ✓'));
    const r = messagesUsageReader('text/event-stream');
    for (let i = 0; i < bytes.length; i += 5) r.push(bytes.slice(i, i + 5));
    expect(r.finish()).toEqual(FULL);
  });

  it('newer API versions repeat the input counts in message_delta: the latest value is kept', () => {
    const got = sseRead(
      stream({
        deltaUsage: {
          input_tokens: 120,
          output_tokens: 40,
          cache_read_input_tokens: 50,
          cache_creation_input_tokens: 10,
        },
      }),
    );
    expect(got).toEqual({ ...FULL, input: 120 });
  });

  it('a stream cut before message_stop is incomplete, whatever was read', () => {
    const s = stream();
    for (let cut = 0; cut < s.length; cut++) expect(sseRead(s.slice(0, cut)).complete).toBe(false);
    expect(sseRead(s).complete).toBe(true);
    expect(sseRead(stream({ stop: false }))).toMatchObject({ complete: false, input: null, output: null });
    const whole = stream().join('');
    expect(sseRead([whole.slice(0, whole.length - 5)]).complete).toBe(false);
  });

  it('the last event without its blank line still counts once the body ended', () => {
    const whole = stream().join('');
    expect(sseRead([whole.replace(/\n\n$/, '')])).toEqual(FULL);
  });

  it('an error event, a missing delta usage, a malformed event or a second message_start is incomplete', () => {
    const s = stream();
    expect(
      sseRead([s[0] ?? '', ev('error', { error: { type: 'overloaded_error', message: 'Overloaded' } })]).complete,
    ).toBe(false);
    expect(sseRead(stream({ deltaUsage: null })).complete).toBe(false);
    expect(sseRead([s[0] ?? '', 'data: {not json\n\n', ...s.slice(1)]).complete).toBe(false);
    expect(sseRead([s[0] ?? '', ...s]).complete).toBe(false);
    expect(sseRead(s.slice(1)).complete).toBe(false); // no message_start
  });

  it('negative, fractional or string counts are not counts', () => {
    expect(sseRead(stream({ deltaUsage: { output_tokens: -1 } })).complete).toBe(false);
    expect(sseRead(stream({ deltaUsage: { output_tokens: 1.5 } })).complete).toBe(false);
    expect(sseRead(stream({ deltaUsage: { output_tokens: '40' } })).complete).toBe(false);
  });

  it('absent cache counts on a complete answer are zero', () => {
    expect(sseRead(stream({ startUsage: { input_tokens: 5, output_tokens: 1 } }))).toEqual({
      model: 'claude-opus-5-5',
      provider: null,
      input: 5,
      output: 40,
      cacheRead: 0,
      cacheWrite: 0,
      complete: true,
    });
  });

  it('a fallback iteration marks the answer as from another model and sums every attempt', () => {
    const got = sseRead(
      stream({
        deltaUsage: {
          output_tokens: 40,
          iterations: [
            { type: 'message', model: 'claude-opus-5-5', input_tokens: 100, output_tokens: 0 },
            {
              type: 'fallback_message',
              model: 'claude-opus-4-8',
              input_tokens: 100,
              output_tokens: 40,
              cache_read_input_tokens: 50,
              cache_creation_input_tokens: 10,
            },
          ],
        },
      }),
    );
    expect(got.model).not.toBe('claude-opus-5-5');
    expect(got).toMatchObject({ input: 200, output: 40, complete: true });
  });

  it('a body past the buffer bound is incomplete', () => {
    const r = messagesUsageReader('text/event-stream');
    r.push(`data: ${'x'.repeat(9 * 1024 * 1024)}`);
    expect(r.finish().complete).toBe(false);
  });
});

describe('JSON answers', () => {
  const msg = (usage: unknown, extra: object = {}) =>
    JSON.stringify({ id: 'msg_1', type: 'message', model: 'claude-opus-5-5', content: [], usage, ...extra });

  it('reads model and counts', () => {
    const got = readJsonBody(
      msg({ input_tokens: 100, output_tokens: 40, cache_read_input_tokens: 50, cache_creation_input_tokens: 10 }),
    );
    expect(got).toEqual(FULL);
    const r = messagesUsageReader('application/json');
    const text = msg({
      input_tokens: 100,
      output_tokens: 40,
      cache_read_input_tokens: 50,
      cache_creation_input_tokens: 10,
    });
    r.push(text.slice(0, 10));
    r.push(new TextEncoder().encode(text.slice(10)));
    expect(r.finish()).toEqual(FULL);
  });

  it('no usage, a partial body, an error body or a cut body is incomplete', () => {
    expect(readJsonBody(msg(undefined)).complete).toBe(false);
    expect(readJsonBody(msg({ input_tokens: 5 })).complete).toBe(false);
    expect(readJsonBody('{"type":"error","error":{"type":"api_error","message":"x"}}').complete).toBe(false);
    expect(readJsonBody(msg({ input_tokens: 1, output_tokens: 1 }).slice(0, -3)).complete).toBe(false);
    expect(readJsonBody('').complete).toBe(false);
    expect(readJsonBody('[]').complete).toBe(false);
  });
});

describe('toUsageRecord', () => {
  const ids = { runId: 'r', stepId: 's', seq: 3 };
  it('count mode stores no model and no counts', () => {
    expect(toUsageRecord(ids, 200, readJsonBody('{}'), 'count')).toEqual({
      ...ids,
      model: null,
      provider: null,
      status: 200,
      input: null,
      output: null,
      cacheRead: null,
      cacheWrite: null,
    });
  });
  it('usage mode stores the reading; an incomplete one keeps the model but no counts', () => {
    expect(toUsageRecord(ids, 200, { ...FULL }, 'usage')).toMatchObject({
      model: 'claude-opus-5-5',
      input: 100,
      cacheWrite: 10,
    });
    expect(toUsageRecord(ids, 200, { ...FULL, complete: false }, 'usage')).toMatchObject({
      model: 'claude-opus-5-5',
      input: null,
    });
    expect(toUsageRecord(ids, 0, null, 'usage')).toMatchObject({ model: null, status: 0, output: null });
  });
});

describe('C5: billed usage a price row does not hold is a lost count', () => {
  const base = { input_tokens: 100, output_tokens: 40, cache_read_input_tokens: 50, cache_creation_input_tokens: 10 };
  const json = (usage: unknown) =>
    JSON.stringify({ id: 'msg_1', type: 'message', model: 'claude-opus-5-5', content: [], usage });

  it('zero extras, a five-minute cache split and a standard tier stay complete', () => {
    const usage = {
      ...base,
      cache_creation: { ephemeral_5m_input_tokens: 10, ephemeral_1h_input_tokens: 0 },
      server_tool_use: { web_search_requests: 0, web_fetch_requests: 0 },
      service_tier: 'standard',
    };
    expect(billedBeyondCounts(usage)).toBe(false);
    expect(readJsonBody(json(usage)).complete).toBe(true);
  });

  it.each([
    { cache_creation: { ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: 10 } },
    { server_tool_use: { web_search_requests: 1 } },
    { server_tool_use: { code_execution_seconds: 3 } },
    { service_tier: 'priority' },
    { speed: 'fast' },
    { a_count_from_next_year: 7 },
  ])('%j: JSON and SSE answers are incomplete (priced at maxCallUsd)', (extra) => {
    expect(readJsonBody(json({ ...base, ...extra })).complete).toBe(false);
    expect(sseRead(stream({ deltaUsage: { output_tokens: 40, ...extra } })).complete).toBe(false);
    expect(sseRead(stream({ startUsage: { ...base, output_tokens: 1, ...extra } })).complete).toBe(false);
  });
});

// V4-0 acceptance: "The fake decodes a hand-written request."
import { afterEach, describe, expect, it } from 'vitest';
import { decodeTraceRequest, encodeTraceRequest, OtlpCollector } from './otlp-collector.js';

const hand = {
  resource_spans: [
    {
      resource: { attributes: [{ key: 'service.name', value: { string_value: 'asf-factory' } }] },
      scope_spans: [
        {
          scope: { name: 'hand', version: '1' },
          spans: [
            {
              trace_id: Buffer.from('3f2b8c1e9a4d4c3e8f1a2b3c4d5e6f70', 'hex'),
              span_id: Buffer.from('0102030405060708', 'hex'),
              name: 'development/core:implementer',
              kind: 1,
              start_time_unix_nano: '1764583200000000000',
              end_time_unix_nano: '1764583200000000000',
              attributes: [
                { key: 'factory.commits_exported', value: { int_value: 2 } },
                { key: 'factory.timed_out', value: { bool_value: false } },
                { key: 'gen_ai.usage.cost', value: { double_value: 0.5 } },
                { key: 'nested', value: { kvlist_value: { values: [] } } },
              ],
              status: { code: 0 },
            },
          ],
        },
      ],
    },
  ],
};

describe('decodeTraceRequest', () => {
  it('decodes a hand-written request', () => {
    const { spans, resources } = decodeTraceRequest(encodeTraceRequest(hand));
    expect(resources).toEqual([{ 'service.name': 'asf-factory' }]);
    expect(spans).toHaveLength(1);
    expect(spans[0]).toMatchObject({
      traceId: '3f2b8c1e9a4d4c3e8f1a2b3c4d5e6f70',
      spanId: '0102030405060708',
      parentSpanId: '',
      name: 'development/core:implementer',
      kind: 1,
      startNs: 1764583200000000000n,
      attributes: { 'factory.commits_exported': 2, 'factory.timed_out': false, 'gen_ai.usage.cost': 0.5, nested: null },
      scope: { name: 'hand', version: '1' },
    });
  });
});

describe('OtlpCollector', () => {
  let c: OtlpCollector | undefined;
  afterEach(async () => {
    await c?.close();
    c = undefined;
  });

  it('listens on loopback and records a posted request', async () => {
    c = await OtlpCollector.start();
    expect(c.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/otel\/v1\/traces$/);
    const res = await fetch(c.url, {
      method: 'POST',
      headers: { 'content-type': 'application/x-protobuf', 'x-test': 'yes' },
      body: encodeTraceRequest(hand),
    });
    expect(res.status).toBe(200);
    expect(c.requests).toHaveLength(1);
    expect(c.requests[0]?.headers['x-test']).toBe('yes');
    expect(c.requests[0]?.path).toBe('/otel/v1/traces');
    expect(c.spans).toHaveLength(1);
  });

  it('answers queued replies in order, then the default', async () => {
    c = await OtlpCollector.start();
    c.replyOnce({ kind: 'status', status: 503 });
    c.replyOnce({ kind: 'redirect', status: 307, location: 'http://127.0.0.1:1/' });
    const post = () => fetch((c as OtlpCollector).url, { method: 'POST', body: new Uint8Array(0), redirect: 'manual' });
    expect((await post()).status).toBe(503);
    expect((await post()).status).toBe(307);
    expect((await post()).status).toBe(200);
  });
});

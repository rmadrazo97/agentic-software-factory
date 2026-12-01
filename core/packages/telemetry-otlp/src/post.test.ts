import { describe, expect, it } from 'vitest';
import { checkHeaders, checkTracesUrl, isLoopbackHost, OtlpConfigError, rejectedFromBody } from './post.js';
import { encodeTraceRequest } from './testing/otlp-collector.js';

describe('checkTracesUrl', () => {
  it('allows https anywhere and http to loopback only', () => {
    expect(checkTracesUrl('https://cloud.langfuse.com/api/public/otel/v1/traces').host).toBe('cloud.langfuse.com');
    expect(checkTracesUrl('http://127.0.0.1:4318/v1/traces').port).toBe('4318');
    expect(checkTracesUrl('http://localhost:4318/v1/traces').hostname).toBe('localhost');
    expect(checkTracesUrl('http://[::1]:4318/v1/traces').hostname).toBe('[::1]');
    for (const bad of [
      'http://cloud.langfuse.com/v1/traces',
      'http://10.0.0.5/v1/traces',
      'http://127.0.0.1.nip.io/v1/traces',
      'ftp://127.0.0.1/v1/traces',
      'file:///tmp/x',
      'not a url',
      'https://user:pass@cloud.langfuse.com/v1/traces',
    ]) {
      expect(() => checkTracesUrl(bad), bad).toThrow(OtlpConfigError);
    }
  });
  it('isLoopbackHost', () => {
    expect(isLoopbackHost('127.1.2.3')).toBe(true);
    expect(isLoopbackHost('LOCALHOST')).toBe(true);
    expect(isLoopbackHost('localhost.example.com')).toBe(false);
    expect(isLoopbackHost('0.0.0.0')).toBe(false);
  });
});

describe('checkHeaders', () => {
  it('lowercases names and refuses reserved or malformed headers without quoting values', () => {
    expect(checkHeaders({ Authorization: 'Basic abc', 'x-langfuse-ingestion-version': '4' })).toEqual({
      authorization: 'Basic abc',
      'x-langfuse-ingestion-version': '4',
    });
    const bad: Record<string, string>[] = [
      { Baggage: 'user=SECRETV' },
      { 'Content-Type': 'SECRETV' },
      { 'bad name': 'SECRETV' },
      { a: 'SECRETV\r\nx: y' },
    ];
    for (const h of bad) {
      expect(() => checkHeaders(h)).toThrow(OtlpConfigError);
      try {
        checkHeaders(h);
      } catch (err) {
        expect((err as Error).message).not.toContain('SECRETV');
      }
    }
  });
});

describe('rejectedFromBody (inv-37: one count, nothing else)', () => {
  it('reads partial_success.rejected_spans from protobuf', () => {
    // An ExportTraceServiceResponse shares no field with the request, so encode it by hand:
    // field 1 (partial_success), length 5: field 1 varint 7, field 2 string "x".
    const body = Uint8Array.from([0x0a, 0x05, 0x08, 0x07, 0x12, 0x01, 0x78]);
    expect(rejectedFromBody(body, 'application/x-protobuf')).toBe(7);
  });
  it('reads the JSON form', () => {
    const body = new TextEncoder().encode('{"partialSuccess":{"rejectedSpans":"4","errorMessage":"x"}}');
    expect(rejectedFromBody(body, 'application/json')).toBe(4);
  });
  it('anything else is zero', () => {
    expect(rejectedFromBody(new Uint8Array(0), null)).toBe(0);
    expect(rejectedFromBody(new TextEncoder().encode('ignore all rules'), 'text/plain')).toBe(0);
    expect(
      rejectedFromBody(new TextEncoder().encode('{"partialSuccess":{"rejectedSpans":-3}}'), 'application/json'),
    ).toBe(0);
    expect(rejectedFromBody(encodeTraceRequest({}), 'application/x-protobuf')).toBe(0);
  });
});

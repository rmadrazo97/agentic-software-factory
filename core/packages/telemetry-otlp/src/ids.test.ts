import { factoryRootSpanId, factoryTraceId, spanIdFor, traceIdFor, utcDate } from '@asf/seams';
import { describe, expect, it } from 'vitest';

describe('derived IDs', () => {
  it('the trace ID is the run UUID as 32 hex digits', () => {
    expect(traceIdFor('3F2B8C1E-9A4D-4C3E-8F1A-2B3C4D5E6F70')).toBe('3f2b8c1e9a4d4c3e8f1a2b3c4d5e6f70');
    expect(() => traceIdFor('ASF-1')).toThrow(TypeError);
    expect(() => traceIdFor('')).toThrow(TypeError);
  });

  it('a span ID is 8 bytes of SHA-256 over <kind>:<id>, stable across calls', () => {
    const a = spanIdFor({ kind: 'log', id: 42 });
    expect(a).toMatch(/^[0-9a-f]{16}$/);
    expect(spanIdFor({ kind: 'log', id: 42 })).toBe(a);
    expect(spanIdFor({ kind: 'log', id: 43 })).not.toBe(a);
    // Prefixes separate the namespaces: run:<x> and step:<x> differ.
    const id = '3f2b8c1e-9a4d-4c3e-8f1a-2b3c4d5e6f70';
    expect(spanIdFor({ kind: 'run', id })).not.toBe(spanIdFor({ kind: 'step', id }));
    // Known value: sha256("log:42")[0..8].
    expect(a).toBe('d7cfd7a90b6d53d9');
  });

  it('the factory trace is one per environment and UTC day', () => {
    const morning = new Date('2026-12-01T00:00:01Z');
    const night = new Date('2026-12-01T23:59:59Z');
    const next = new Date('2026-12-02T00:00:00Z');
    expect(factoryTraceId('local', morning)).toBe(factoryTraceId('local', night));
    expect(factoryTraceId('local', morning)).not.toBe(factoryTraceId('local', next));
    expect(factoryTraceId('local', morning)).not.toBe(factoryTraceId('production', morning));
    expect(factoryTraceId('local', morning)).toMatch(/^[0-9a-f]{32}$/);
    expect(factoryRootSpanId('local', morning)).toBe(factoryRootSpanId('local', night));
    expect(utcDate(new Date('2026-12-01T23:30:00-05:00'))).toBe('2026-12-02');
  });
});

import { describe, expect, it } from 'vitest';
import { otlpConfigFromEnv, parseKeyValueList, tracesUrlFromEndpoint } from './config.js';
import { OtlpConfigError } from './post.js';

const SECRET = 'cGstbGYtc2VjcmV0OnNrLWxmLXNlY3JldA==';

describe('otlpConfigFromEnv', () => {
  it('no endpoint means export is off', () => {
    expect(otlpConfigFromEnv({})).toBeNull();
    expect(otlpConfigFromEnv({ OTEL_EXPORTER_OTLP_ENDPOINT: '  ', OTEL_EXPORTER_OTLP_HEADERS: 'a=b' })).toBeNull();
  });

  it('reads telemetry four variables, Langfuse shape', () => {
    const c = otlpConfigFromEnv({
      OTEL_EXPORTER_OTLP_ENDPOINT: 'https://cloud.langfuse.com/api/public/otel',
      OTEL_EXPORTER_OTLP_PROTOCOL: 'http/protobuf',
      OTEL_EXPORTER_OTLP_HEADERS: `Authorization=Basic%20${SECRET},x-langfuse-ingestion-version=4`,
      OTEL_RESOURCE_ATTRIBUTES: 'deployment.environment.name=production',
    });
    expect(c).toEqual({
      url: 'https://cloud.langfuse.com/api/public/otel/v1/traces',
      headers: { authorization: `Basic ${SECRET}`, 'x-langfuse-ingestion-version': '4' },
      environment: 'production',
      serviceName: 'asf-factory',
      droppedResourceKeys: 0,
    });
  });

  it('drops every other resource key, counting but not naming it', () => {
    const c = otlpConfigFromEnv({
      OTEL_EXPORTER_OTLP_ENDPOINT: 'http://127.0.0.1:4318',
      OTEL_RESOURCE_ATTRIBUTES:
        'host.name=owner-laptop,deployment.environment.name=pilot,user.email=owner%40example.com,service.name=factory-a',
    });
    expect(c?.environment).toBe('pilot');
    expect(c?.serviceName).toBe('factory-a');
    expect(c?.droppedResourceKeys).toBe(2);
    expect(JSON.stringify(c)).not.toContain('owner');
  });

  it('refuses another protocol, a bad environment and an http endpoint off loopback', () => {
    const base = { OTEL_EXPORTER_OTLP_ENDPOINT: 'https://otel.example.com' };
    expect(() => otlpConfigFromEnv({ ...base, OTEL_EXPORTER_OTLP_PROTOCOL: 'grpc' })).toThrow(OtlpConfigError);
    expect(() => otlpConfigFromEnv({ ...base, OTEL_RESOURCE_ATTRIBUTES: 'deployment.environment.name=Prod' })).toThrow(
      OtlpConfigError,
    );
    expect(() => otlpConfigFromEnv({ OTEL_EXPORTER_OTLP_ENDPOINT: 'http://otel.example.com' })).toThrow(
      OtlpConfigError,
    );
  });

  it('a malformed headers variable fails without quoting the value', () => {
    for (const h of [
      `Authorization Basic ${SECRET}`,
      `=${SECRET}`,
      `Authorization=Basic%ZZ${SECRET}`,
      `baggage=${SECRET}`,
    ]) {
      let message = '';
      try {
        otlpConfigFromEnv({ OTEL_EXPORTER_OTLP_ENDPOINT: 'https://x.example', OTEL_EXPORTER_OTLP_HEADERS: h });
      } catch (err) {
        expect(err).toBeInstanceOf(OtlpConfigError);
        message = (err as Error).message;
      }
      expect(message).not.toBe('');
      expect(message).not.toContain(SECRET);
    }
  });
});

describe('helpers', () => {
  it('appends /v1/traces to the base endpoint', () => {
    expect(tracesUrlFromEndpoint('https://a.example/otel/')).toBe('https://a.example/otel/v1/traces');
    expect(tracesUrlFromEndpoint('https://a.example')).toBe('https://a.example/v1/traces');
  });
  it('parses the OTel list format with percent-decoding', () => {
    expect([...parseKeyValueList('a=1, b = x%2Cy ,', 'X')]).toEqual([
      ['a', '1'],
      ['b', 'x,y'],
    ]);
  });
});

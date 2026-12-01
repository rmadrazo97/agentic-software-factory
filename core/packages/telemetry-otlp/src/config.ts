// Telemetry's four standard variables (telemetry: "Configuration"; plan 3.1 step 9). A pure parse
// for `wiring.ts`: no endpoint means export is off, which is valid. Only `deployment.environment.name`
// and `service.name` are read from `OTEL_RESOURCE_ATTRIBUTES`; every other key is dropped and only
// counted. Errors never quote a header value.
import { checkValue, ENVIRONMENTS, type Environment, RESOURCE_ALLOW_LIST } from '@asf/seams';
import { checkHeaders, checkTracesUrl, OtlpConfigError } from './post.js';

export const DEFAULT_SERVICE_NAME = 'asf-factory';

const serviceNameClass = RESOURCE_ALLOW_LIST['service.name'];

export interface OtlpEnvConfig {
  /** The full traces URL: `OTEL_EXPORTER_OTLP_ENDPOINT` plus `/v1/traces`. */
  url: string;
  headers: Record<string, string>;
  environment: Environment;
  serviceName: string;
  /** How many `OTEL_RESOURCE_ATTRIBUTES` keys were dropped (never which: a key may be text). */
  droppedResourceKeys: number;
}

function decode(part: string): string {
  try {
    return decodeURIComponent(part.trim());
  } catch {
    throw new OtlpConfigError('OTEL_* list entry is not percent-encoded correctly');
  }
}

/** Parses `k=v,k=v` (the OTel list format, values percent-decoded). */
export function parseKeyValueList(raw: string | undefined, what: string): Map<string, string> {
  const out = new Map<string, string>();
  if (raw === undefined || raw.trim() === '') return out;
  for (const entry of raw.split(',')) {
    if (entry.trim() === '') continue;
    const eq = entry.indexOf('=');
    if (eq <= 0) throw new OtlpConfigError(`${what} entry has no key`);
    out.set(decode(entry.slice(0, eq)), decode(entry.slice(eq + 1)));
  }
  return out;
}

/** `<endpoint>/v1/traces`, as the OTLP/HTTP spec builds the signal URL from the base endpoint. */
export function tracesUrlFromEndpoint(endpoint: string): string {
  const url = checkTracesUrl(endpoint);
  url.pathname = `${url.pathname.replace(/\/+$/, '')}/v1/traces`;
  return url.toString();
}

/**
 * Reads `OTEL_EXPORTER_OTLP_ENDPOINT`, `_PROTOCOL`, `_HEADERS` and `OTEL_RESOURCE_ATTRIBUTES`.
 * Returns `null` when there is no endpoint (export off). `fallbackEnvironment` applies when the
 * resource attributes name none.
 */
export function otlpConfigFromEnv(
  env: Readonly<Record<string, string | undefined>>,
  fallbackEnvironment: Environment = 'local',
): OtlpEnvConfig | null {
  const endpoint = env.OTEL_EXPORTER_OTLP_ENDPOINT?.trim();
  if (endpoint === undefined || endpoint === '') return null;
  const protocol = env.OTEL_EXPORTER_OTLP_PROTOCOL?.trim();
  if (protocol !== undefined && protocol !== '' && protocol !== 'http/protobuf') {
    throw new OtlpConfigError('OTEL_EXPORTER_OTLP_PROTOCOL must be http/protobuf');
  }
  const headers = checkHeaders(
    Object.fromEntries(parseKeyValueList(env.OTEL_EXPORTER_OTLP_HEADERS, 'OTEL_EXPORTER_OTLP_HEADERS')),
  );
  const resource = parseKeyValueList(env.OTEL_RESOURCE_ATTRIBUTES, 'OTEL_RESOURCE_ATTRIBUTES');
  let environment = fallbackEnvironment;
  let serviceName = DEFAULT_SERVICE_NAME;
  let dropped = 0;
  for (const [k, v] of resource) {
    if (k === 'deployment.environment.name') {
      if (!(ENVIRONMENTS as readonly string[]).includes(v)) {
        throw new OtlpConfigError(`deployment.environment.name must be one of ${ENVIRONMENTS.join(', ')}`);
      }
      environment = v as Environment;
    } else if (k === 'service.name' && serviceNameClass !== undefined && checkValue(serviceNameClass, v) === null) {
      serviceName = v;
    } else {
      dropped += 1;
    }
  }
  return { url: tracesUrlFromEndpoint(endpoint), headers, environment, serviceName, droppedResourceKeys: dropped };
}

// v0.4: the trace side of a world. The in-process OTLP collector fake (`@asf/seams/fakes`, on
// loopback, decoded with its own protobuf reader) stands in for Langfuse; the service gets its
// endpoint through the same `OTEL_*` variables `main` reads. Helpers check what left: every
// attribute and resource key on the allow-list with a value of its class, and no canary anywhere
// in the raw bodies.
import {
  ATTRIBUTE_ALLOW_LIST,
  checkValue,
  PERSON_ATTRIBUTE_KEYS,
  RESOURCE_ALLOW_LIST,
  SPAN_NAME_CLASS,
  UUID_CLASS,
} from '@asf/api';
import { type CollectedSpan, OtlpCollector } from '@asf/seams/fakes';
import type { World } from './world.js';

export { OtlpCollector };

/** The variables `main` reads, pointing at `collector`, with the two Langfuse headers. */
export function otelEnv(collector: OtlpCollector, extra: Record<string, string> = {}): Record<string, string> {
  return {
    OTEL_EXPORTER_OTLP_ENDPOINT: collector.endpoint,
    OTEL_EXPORTER_OTLP_PROTOCOL: 'http/protobuf',
    OTEL_EXPORTER_OTLP_HEADERS: `Authorization=Basic%20${OTLP_KEY},x-langfuse-ingestion-version=4`,
    ...extra,
  };
}

/** The ingest key the world's headers carry: it must reach the collector's header and nothing else. */
export const OTLP_KEY = 'cGstbGYtZTJlOnNrLWxmLWUyZQ';

/** Every problem with what the collector holds: a key off the allow-list or a value off its class. */
export function allowListProblems(collector: OtlpCollector): string[] {
  const out: string[] = [];
  for (const r of collector.requests) {
    if (r.decodeError) out.push(`undecodable body: ${r.decodeError}`);
    for (const res of r.resources) {
      for (const [k, v] of Object.entries(res)) {
        const cls = RESOURCE_ALLOW_LIST[k];
        if (!cls) out.push(`resource key ${k}`);
        else if (checkValue(cls, v) !== null) out.push(`resource value of ${k}`);
      }
    }
  }
  for (const s of collector.spans) {
    if (checkValue(SPAN_NAME_CLASS, s.name) !== null) out.push(`span name ${s.name}`);
    for (const [k, v] of Object.entries(s.attributes)) {
      const cls = ATTRIBUTE_ALLOW_LIST[k];
      if (!cls) out.push(`attribute ${k} on ${s.name}`);
      else if (checkValue(cls, v) !== null) out.push(`value of ${k} on ${s.name}`);
    }
    for (const k of PERSON_ATTRIBUTE_KEYS) {
      const v = s.attributes[k];
      if (v !== undefined && checkValue(UUID_CLASS, v) !== null) out.push(`person key ${k} is not a UUID`);
    }
  }
  return out;
}

/** The canaries found in any body the collector received (raw bytes, and every decoded string). */
export function canariesFound(collector: OtlpCollector, canaries: readonly string[]): string[] {
  const json = (v: unknown) => JSON.stringify(v, (_k, x: unknown) => (typeof x === 'bigint' ? String(x) : x));
  const text = collector.requests.map((r) => `${r.raw.toString('latin1')}\n${json(r.spans)}`).join('\n');
  return canaries.filter((c) => text.includes(c));
}

/** Spans by trace ID. */
export function traces(collector: OtlpCollector): Map<string, CollectedSpan[]> {
  const out = new Map<string, CollectedSpan[]>();
  for (const s of collector.spans) out.set(s.traceId, [...(out.get(s.traceId) ?? []), s]);
  return out;
}

/** Ticks the exporter until nothing is left after the cursor (each tick sends at most one batch). */
export async function drainExport(w: World, maxTicks = 10): Promise<{ sent: number; backlog: number }> {
  let total = 0;
  for (let i = 0; i < maxTicks; i += 1) {
    const r = await w.svc.ctx.exporter.tick();
    total += r.sent;
    if (r.backlog === 0) return { sent: total, backlog: 0 };
  }
  return { sent: total, backlog: (await w.store.exportBacklog()).rows };
}

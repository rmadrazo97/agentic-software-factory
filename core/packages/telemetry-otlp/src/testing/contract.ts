// The v0.4 extension of `telemetryContract` (plan §5: "allow-list, derived IDs, level always set,
// no baggage, a fixed resource"), built here ahead of wave A. It needs a collector to look at what
// left, so it takes one in its env; proposed to move to `seams/src/contract/small.ts` next to
// v0.1's case, with the collector in `seams/src/fakes/otlp-collector.ts` (request ahead-v04-otlp).
import { describe, expect, it } from 'vitest';
import { ATTRIBUTE_ALLOW_LIST, RESOURCE_ALLOW_LIST } from '../allow-list.js';
import { checkValue } from '../guard.js';
import { spanIdFor, traceIdFor } from '../ids.js';
import { ExportFailed, type ExportingTelemetry, type RunAttrsV4 } from '../proposed-contract.js';
import type { CollectedSpan, OtlpCollector } from './otlp-collector.js';

export interface TelemetryExportContractEnv {
  telemetry: ExportingTelemetry;
  collector: OtlpCollector;
  environment: 'production' | 'pilot' | 'local';
  cleanup?: () => Promise<void>;
}

export const CONTRACT_RUN: RunAttrsV4 = {
  runId: '3f2b8c1e-9a4d-4c3e-8f1a-2b3c4d5e6f70',
  workItemKey: 'ASF-1',
  app: 'my-app',
  agent: 'core:implementer',
  lane: 'development',
  trigger: 'request',
  harness: 'claude-code',
  providerPlan: 'anthropic/seat',
  appCommit: '0'.repeat(40),
  factoryCommit: '1'.repeat(40),
  requesterId: '6a1f0c3e-2b4d-4e5f-8a9b-0c1d2e3f4a5b',
  environment: 'local',
};

const STEP_ID = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
const T0 = new Date('2026-12-01T10:00:00.000Z');
const T1 = new Date('2026-12-01T10:05:00.000Z');

/** One of every call, as the export tick would make them for one run (row IDs 1 to 5). */
export function emitOneRun(t: ExportingTelemetry, run: RunAttrsV4 = CONTRACT_RUN): void {
  const { outcome: _o, reason: _r, at: _a, logId: _l, ...fields } = run;
  t.startRun({ ...run, at: T0, logId: 1 });
  t.step({
    runId: run.runId,
    stepId: STEP_ID,
    kind: 'build',
    startedAt: T0,
    endedAt: T1,
    exitCode: 0,
    timedOut: false,
    commitsExported: 1,
    logId: 2,
    run: fields,
  });
  t.generation({
    runId: run.runId,
    stepId: STEP_ID,
    model: 'claude-opus-4-1',
    turns: 3,
    source: 'harness-result',
    reportedCostUsd: 0.42,
    at: T1,
    logId: 2,
    run: fields,
  });
  t.event({
    event: 'gate.refused',
    runId: run.runId,
    decision: 'refused',
    reason: 'ci-check',
    extras: { gate: 'ci-check' },
    at: T1,
    logId: 3,
    run: fields,
  });
  t.event({ event: 'kill_switch', decision: 'paused', extras: { scope: 'factory' }, at: T1, logId: 4 });
  t.endRun({ ...run, outcome: 'done', at: T1, logId: 5 });
}

function keyOf(s: CollectedSpan): string {
  return `${s.traceId}:${s.spanId}`;
}

/** Runs the v0.4 cases against an exporting `Telemetry` and the collector it posts to. */
export function telemetryExportContract(name: string, make: () => Promise<TelemetryExportContractEnv>): void {
  describe(`telemetryExportContract: ${name}`, () => {
    it('exports only allow-listed keys, each value passing its class', async () => {
      const env = await make();
      try {
        emitOneRun(env.telemetry);
        await env.telemetry.flush();
        expect(env.collector.spans.length).toBeGreaterThan(0);
        for (const s of env.collector.spans) {
          for (const [k, v] of Object.entries(s.attributes)) {
            const cls = ATTRIBUTE_ALLOW_LIST[k];
            expect(cls, k).toBeDefined();
            expect(cls && checkValue(cls, v), `${k}=${String(v)}`).toBeNull();
          }
        }
      } finally {
        await env.cleanup?.();
      }
    });

    it('sends a fixed resource: service.name and deployment.environment.name only', async () => {
      const env = await make();
      try {
        emitOneRun(env.telemetry);
        await env.telemetry.flush();
        for (const r of env.collector.requests.flatMap((q) => q.resources)) {
          expect(Object.keys(r).sort()).toEqual(['deployment.environment.name', 'service.name']);
          for (const [k, v] of Object.entries(r)) {
            const cls = RESOURCE_ALLOW_LIST[k];
            expect(cls && checkValue(cls, v)).toBeNull();
          }
          expect(r['deployment.environment.name']).toBe(env.environment);
        }
      } finally {
        await env.cleanup?.();
      }
    });

    it('derives IDs: the trace is the run, and a replay is the same spans', async () => {
      const env = await make();
      try {
        emitOneRun(env.telemetry);
        await env.telemetry.flush();
        const first = env.collector.spans.map(keyOf).sort();
        env.collector.reset();
        emitOneRun(env.telemetry);
        await env.telemetry.flush();
        expect(env.collector.spans.map(keyOf).sort()).toEqual(first);
        const root = env.collector.spans.find((s) => s.parentSpanId === '' && s.name !== 'factory');
        expect(root?.traceId).toBe(traceIdFor(CONTRACT_RUN.runId));
        expect(root?.spanId).toBe(spanIdFor({ kind: 'run', id: CONTRACT_RUN.runId }));
        expect(root?.name).toBe(`${CONTRACT_RUN.lane}/${CONTRACT_RUN.agent}`);
      } finally {
        await env.cleanup?.();
      }
    });

    it('sets the observation type and level on every span', async () => {
      const env = await make();
      try {
        emitOneRun(env.telemetry);
        await env.telemetry.flush();
        for (const s of env.collector.spans) {
          expect(s.attributes['langfuse.observation.type'], s.name).toBeTypeOf('string');
          expect(s.attributes['langfuse.observation.level'], s.name).toBeTypeOf('string');
          expect(s.attributes['deployment.environment.name'], s.name).toBe(env.environment);
        }
        const gate = env.collector.spans.find((s) => s.name === 'gate.refused');
        expect(gate?.attributes['langfuse.observation.type']).toBe('guardrail');
        expect(gate?.attributes['langfuse.observation.level']).toBe('WARNING');
      } finally {
        await env.cleanup?.();
      }
    });

    it('sends no baggage, trace state, events, links or status message', async () => {
      const env = await make();
      try {
        emitOneRun(env.telemetry);
        await env.telemetry.flush();
        for (const q of env.collector.requests) {
          expect(q.headers).not.toHaveProperty('baggage');
          expect(q.headers).not.toHaveProperty('traceparent');
          expect(q.headers).not.toHaveProperty('tracestate');
          expect(q.headers['content-type']).toBe('application/x-protobuf');
          expect(q.decodeError).toBeUndefined();
        }
        for (const s of env.collector.spans) {
          expect(s.traceState).toBe('');
          expect(s.events).toBe(0);
          expect(s.links).toBe(0);
          expect(s.statusMessage).toBe('');
          for (const k of Object.keys(s.attributes)) expect(k.startsWith('baggage')).toBe(false);
        }
      } finally {
        await env.cleanup?.();
      }
    });

    it('the five calls never throw, even on malformed input; only flush rejects', async () => {
      const env = await make();
      try {
        const t = env.telemetry;
        const bad = { runId: 'not-a-uuid', at: new Date(Number.NaN) } as unknown as RunAttrsV4;
        expect(t.startRun(bad)).toBeUndefined();
        expect(t.endRun(bad)).toBeUndefined();
        expect(t.step(bad as never)).toBeUndefined();
        expect(t.generation(bad as never)).toBeUndefined();
        expect(t.event({ event: 'not.an.event' })).toBeUndefined();
        expect(t.event(null as never)).toBeUndefined();
        emitOneRun(t);
        env.collector.replyOnce({ kind: 'status', status: 503 });
        const err = await t.flush().catch((e: unknown) => e);
        expect(err).toBeInstanceOf(ExportFailed);
        expect((err as ExportFailed).status).toBe(503);
      } finally {
        await env.cleanup?.();
      }
    });

    it('flush with nothing buffered sends nothing', async () => {
      const env = await make();
      try {
        await expect(env.telemetry.flush()).resolves.toEqual({ sent: 0, rejected: 0 });
        expect(env.collector.requests).toHaveLength(0);
        expect(env.collector.connections).toBe(0);
      } finally {
        await env.cleanup?.();
      }
    });
  });
}

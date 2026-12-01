// Contract suites for the small seams: model route, telemetry, clock. v0.4 (plan-v0.4 §5):
// `telemetryContract` gains `flush`; `telemetryExportContract` checks what an exporting adapter
// sends to the collector fake (allow-list, derived IDs, level always set, no baggage, a fixed
// resource). Built ahead of wave A in `telemetry-otlp` (request ahead-v04-otlp item 5).
import {
  ATTRIBUTE_ALLOW_LIST,
  CLAUDE_CLEAR_LIST,
  checkValue,
  MODEL_ROUTES,
  RESOURCE_ALLOW_LIST,
  spanIdFor,
  traceIdFor,
} from '@asf/api';
import { describe, expect, it } from 'vitest';
import { ExportFailed } from '../errors.js';
import type { CollectedSpan, OtlpCollectorView } from '../otlp-collected.js';
import type { Clock, ModelRoute, RunAttrs, Telemetry } from '../types.js';

/**
 * A model route never hands the run a key on `seat`, and names itself. v0.7: a key route also
 * prepares a run (its `modelId` is the route's concrete model) with the harness in the microVM, a
 * rule for the proxy and no seat host; `keyRouteContract` checks the rest.
 */
export function modelRouteContract(
  name: string,
  make: () => Promise<ModelRoute>,
  opts: { modelId?: string } = {},
): void {
  describe(`modelRouteContract: ${name}`, () => {
    it('prepares a run', async () => {
      const route = await make();
      expect(route.name).toMatch(/^[a-z0-9-]+$/);
      expect((MODEL_ROUTES as readonly string[]).includes(route.name)).toBe(true);
      const runId = '3f2b8c1e-9a4d-4c3e-8f1a-2b3c4d5e6f70';
      if (route.name !== 'seat') {
        expect(route.countsSpend).toBe(true);
        expect(opts.modelId, 'a key route needs the modelId option').toBeTypeOf('string');
        const p = await route.prepare({ runId, modelId: opts.modelId ?? '' });
        for (const k of Object.keys(p.env)) expect(k).toMatch(/^[A-Z][A-Z0-9_]*$/);
        expect(p.harnessHost).toBe('sandbox');
        expect(p.passThroughHosts).toEqual([]);
        expect(p.model.models).toContain(opts.modelId);
        return;
      }
      const p = await route.prepare({ runId });
      for (const k of Object.keys(p.env)) expect(k).toMatch(/^[A-Z][A-Z0-9_]*$/);
      expect(p.model ?? null).toBeNull();
      expect(route.countsSpend).toBe(false);
      // v0.6 §5: the seat route's harness runs in the seat box; only model and login hosts
      // pass through, and only on the seat listener (`EgressPlan.seat`).
      expect(p.harnessHost).toBe('seat-box');
      for (const h of p.passThroughHosts) expect(h).toMatch(/^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/);
      for (const v of CLAUDE_CLEAR_LIST) expect(p.env).not.toHaveProperty(v);
    });
  });
}

/** Telemetry never throws and never blocks: an export failure is counted, not raised. */
export function telemetryContract(name: string, make: () => Promise<Telemetry>): void {
  describe(`telemetryContract: ${name}`, () => {
    it('accepts every call without throwing', async () => {
      const t = await make();
      const run = {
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
        requesterId: '1001',
        environment: 'local' as const,
      };
      const now = new Date();
      expect(t.startRun(run)).toBeUndefined();
      expect(
        t.step({
          runId: run.runId,
          stepId: run.runId,
          kind: 'build',
          startedAt: now,
          endedAt: now,
          exitCode: 0,
          timedOut: false,
          commitsExported: 1,
        }),
      ).toBeUndefined();
      expect(
        t.generation({ runId: run.runId, stepId: run.runId, model: 'm', turns: 3, source: 'harness-result' }),
      ).toBeUndefined();
      expect(
        t.event({ event: 'gate.refused', runId: run.runId, decision: 'refused', extras: { gate: 'ci-check' } }),
      ).toBeUndefined();
      expect(t.endRun({ ...run, outcome: 'done' })).toBeUndefined();
    });
    it('v0.4: flush resolves the counts it sent and refused', async () => {
      const t = await make();
      const r = await t.flush();
      expect(Number.isSafeInteger(r.sent) && r.sent >= 0).toBe(true);
      expect(Number.isSafeInteger(r.rejected) && r.rejected >= 0).toBe(true);
    });
  });
}

// ---- v0.4: what an exporting adapter sends ----

export interface TelemetryExportContractEnv {
  telemetry: Telemetry;
  /** The collector fake (`@asf/seams/fakes` `OtlpCollector`) the adapter posts to. */
  collector: OtlpCollectorView;
  environment: 'production' | 'pilot' | 'local';
  cleanup?: () => Promise<void>;
}

/** One run's fixed columns, as the export mapper passes them (`requesterId` is an opaque UUID). */
export const CONTRACT_RUN: RunAttrs = {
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
export function emitOneRun(t: Telemetry, run: RunAttrs = CONTRACT_RUN): void {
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

/**
 * Runs the v0.4 cases against an exporting `Telemetry` and the collector fake it posts to (plan
 * §5: allow-list, derived IDs, level always set, no baggage, a fixed resource; inv-29, inv-37).
 */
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
        const bad = { runId: 'not-a-uuid', at: new Date(Number.NaN) } as unknown as RunAttrs;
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

/** A clock moves forward and sleeps. */
export function clockContract(
  name: string,
  make: () => Promise<{ clock: Clock; advance?: (ms: number) => void }>,
): void {
  describe(`clockContract: ${name}`, () => {
    it('now is a valid date and sleep resolves', async () => {
      const { clock, advance } = await make();
      const a = clock.now();
      expect(Number.isNaN(a.getTime())).toBe(false);
      const p = clock.sleep(5);
      advance?.(5);
      await expect(p).resolves.toBeUndefined();
      expect(clock.now().getTime()).toBeGreaterThanOrEqual(a.getTime());
    });
  });
}

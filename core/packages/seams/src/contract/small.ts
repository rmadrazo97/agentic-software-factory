// Contract suites for the small seams: model route, telemetry, clock.
import { CLAUDE_CLEAR_LIST } from '@asf/api';
import { describe, expect, it } from 'vitest';
import type { Clock, ModelRoute, Telemetry } from '../types.js';

/** A model route never hands the run a key on `seat`, and names itself. */
export function modelRouteContract(name: string, make: () => Promise<ModelRoute>): void {
  describe(`modelRouteContract: ${name}`, () => {
    it('prepares a run', async () => {
      const route = await make();
      expect(route.name).toMatch(/^[a-z0-9-]+$/);
      const p = await route.prepare({ runId: '3f2b8c1e-9a4d-4c3e-8f1a-2b3c4d5e6f70' });
      for (const k of Object.keys(p.env)) expect(k).toMatch(/^[A-Z][A-Z0-9_]*$/);
      if (route.name === 'seat') {
        expect(route.countsSpend).toBe(false);
        expect(p.proxy).toBeUndefined();
        for (const v of CLAUDE_CLEAR_LIST) expect(p.env).not.toHaveProperty(v);
      }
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

// v1.x TRG, the clock half (wave 1 wiring): the cron parser, the due time, the three switches
// (X-3), the start-up check (X-4) and one tick over a fake trigger store (first sight records only;
// one firing per due time; one live run per app and lane).
import type { EffectiveConfig, TriggerStore } from '@asf/api';
import { describe, expect, it } from 'vitest';
import {
  type ClockCtx,
  lastDue,
  parseCron,
  scheduledLanes,
  scheduleProblems,
  scheduleScanInput,
  tickSchedules,
} from './clock.js';

const at = (s: string) => new Date(s);

describe('parseCron and lastDue', () => {
  it('reads five UTC fields; the minute is one number (at most hourly)', () => {
    const c = parseCron('17 3 * * 1-5');
    expect(c.minute).toBe(17);
    expect([...c.hours]).toEqual([3]);
    expect(c.weekdays && [...c.weekdays].sort()).toEqual([1, 2, 3, 4, 5]);
    expect(() => parseCron('*/5 * * * *')).toThrow(/minute is one number/);
    expect(() => parseCron('0,30 * * * *')).toThrow(/minute is one number/);
    for (const bad of [
      '',
      '0 0 * *',
      '0 0 * * * *',
      '@daily',
      '0 24 * * *',
      '60 0 * * *',
      '0 0 0 * *',
      '0 0 * JAN *',
    ]) {
      expect(() => parseCron(bad), bad).toThrow();
    }
    expect([...parseCron('5 */6 * * *').hours]).toEqual([0, 6, 12, 18]);
    expect([...(parseCron('5 1 * * 7').weekdays ?? [])]).toEqual([0]);
  });

  it('the latest due time at or before now', () => {
    const c = parseCron('17 3 * * *');
    expect(lastDue(c, at('2026-12-02T03:17:00Z'))?.toISOString()).toBe('2026-12-02T03:17:00.000Z');
    expect(lastDue(c, at('2026-12-02T03:16:59Z'))?.toISOString()).toBe('2026-12-01T03:17:00.000Z');
    expect(lastDue(c, at('2026-12-02T10:00:00Z'))?.toISOString()).toBe('2026-12-02T03:17:00.000Z');
    // Weekdays only: Saturday morning reads Friday's.
    expect(lastDue(parseCron('0 9 * * 1-5'), at('2026-12-05T12:00:00Z'))?.toISOString()).toBe(
      '2026-12-04T09:00:00.000Z',
    );
    // A date that never comes: no due time (and no firing).
    expect(lastDue(parseCron('0 0 31 2 *'), at('2026-12-02T00:00:00Z'))).toBeNull();
  });
});

describe('scheduleProblems (X-4: a present schedules block fails closed, naming the lane)', () => {
  it('absent or valid: none; a bad line or key: one line each, no value echoed', () => {
    expect(scheduleProblems(undefined)).toEqual([]);
    expect(scheduleProblems({ nightly: '17 3 * * *' })).toEqual([]);
    expect(scheduleProblems({ nightly: '*/5 * * * * ' })[0]).toMatch(/^schedules\.nightly: /);
    expect(scheduleProblems({ Bad_Name: '17 3 * * *' })).toEqual([
      'schedules: not a map of lane names to cron lines (at most 16)',
    ]);
    expect(scheduleProblems('17 3 * * *')).toHaveLength(1);
  });
});

function config(o: { triggers?: string[]; lanes?: EffectiveConfig['scanLanes']; security?: boolean } = {}) {
  return {
    commit: 'c'.repeat(40),
    apps: { 'my-app': { repo: { owner: 'o', name: 'r' }, triggers: o.triggers ?? ['request', 'schedule'] } },
    policy: { apps: {}, ceilings: { models: ['tier/coding-mid'] } },
    scanLanes: o.lanes ?? { nightly: { trigger: 'schedule' as const, agent: 'security:scanner' } },
    ...(o.security === false ? {} : { addOnPacks: { security: {} } }),
    runner: { harness: { type: 'claude-code', version: '2.1.3' }, model: 'tier/coding-mid' },
    models: { provider: 'anthropic', plan: 'seat', tiers: { 'tier/coding-mid': 'claude-sonnet-4-5' } },
  } as unknown as EffectiveConfig;
}

describe('scheduledLanes: every switch merged (X-3)', () => {
  const schedules = { nightly: '17 3 * * *' };
  it('the lane in the deployment, a schedule lane in factory.yaml, schedule in the app’s triggers', () => {
    expect(scheduledLanes(config(), schedules).map((s) => [s.app, s.lane, s.agent])).toEqual([
      ['my-app', 'nightly', 'security:scanner'],
    ]);
  });
  it.each([
    ['no schedules', config(), undefined],
    ['an empty schedules block', config(), {}],
    ['no such lane in factory.yaml', config({ lanes: {} }), schedules],
    [
      'the lane is an alert lane',
      config({ lanes: { nightly: { trigger: 'alert', agent: 'security:scanner' } } }),
      schedules,
    ],
    ['the app does not list schedule', config({ triggers: ['request'] }), schedules],
  ])('off: %s', (_n, c, s) => {
    expect(scheduledLanes(c, s)).toEqual([]);
  });
});

describe('scheduleScanInput', () => {
  const run = { app: 'my-app', agent: 'security:scanner', appCommit: 'a'.repeat(40) };
  it('the lane its schedule queued it for, as a scan input of trigger schedule (no alert)', () => {
    expect(scheduleScanInput(run, config(), { app: 'my-app', lane: 'nightly' })).toEqual({
      kind: 'scan',
      app: 'my-app',
      lane: 'nightly',
      agent: 'security:scanner',
      commit: 'a'.repeat(40),
      trigger: 'schedule',
      alert: null,
    });
  });
  it('null for another app, a lane gone or of another agent, or no schedule row', () => {
    expect(scheduleScanInput(run, config(), null)).toBeNull();
    expect(scheduleScanInput(run, config(), { app: 'other', lane: 'nightly' })).toBeNull();
    expect(scheduleScanInput(run, config({ lanes: {} }), { app: 'my-app', lane: 'nightly' })).toBeNull();
    expect(
      scheduleScanInput(run, config({ lanes: { nightly: { trigger: 'schedule', agent: 'security:log-triage' } } }), {
        app: 'my-app',
        lane: 'nightly',
      }),
    ).toBeNull();
  });
});

/** The clock's store port over memory: the same answers as the Postgres one. */
function fakeTriggers() {
  const rows = new Map<string, { at: Date; runId: string | null }>();
  const runs: { id: string; app: string; live: boolean }[] = [];
  const port: Pick<TriggerStore, 'fireSchedule'> = {
    async fireSchedule(e) {
      const k = `${e.app}/${e.lane}`;
      const row = rows.get(k);
      if (row && (e.run === null || row.at.getTime() >= e.due.getTime())) return 'seen';
      if (e.run && row?.runId && runs.find((r) => r.id === row.runId)?.live) return 'live';
      const runId = e.run ? `run-${runs.length + 1}` : null;
      if (runId) runs.push({ id: runId, app: e.app, live: true });
      rows.set(k, { at: e.due, runId: runId ?? row?.runId ?? null });
      return { runId };
    },
  };
  return { port, rows, runs };
}

function clockCtx(
  now: { t: Date },
  triggers: Pick<TriggerStore, 'fireSchedule'>,
  c = config(),
  schedules = { nightly: '17 3 * * *' },
) {
  const logs: string[] = [];
  const ctx = {
    factory: { current: () => c },
    log: { info: (e: string) => logs.push(e), warn: (e: string) => logs.push(e), error: (e: string) => logs.push(e) },
    clock: { now: () => now.t },
    routes: { seat: { name: 'seat' } },
    sandbox: { delivers: () => ({ isolation: 'vm', egress: 'none' }) },
    control: { appKilled: async () => false },
    config: { deploy: { schedules } },
    forge: { defaultBranch: async () => ({ name: 'main', sha: 'a'.repeat(40) }) },
    triggers,
  } as unknown as ClockCtx;
  return { ctx, logs };
}

describe('tickSchedules', () => {
  it('first sight records the due time and fires nothing; the next due time fires one run; a tick again fires none', async () => {
    const now = { t: at('2026-12-02T10:00:00Z') };
    const f = fakeTriggers();
    const { ctx } = clockCtx(now, f.port);
    expect(await tickSchedules(ctx)).toEqual({ fired: 0, baseline: 1, skipped: 0 });
    expect(f.runs).toHaveLength(0);
    expect(await tickSchedules(ctx)).toEqual({ fired: 0, baseline: 0, skipped: 0 });
    // A day of downtime: one run for the latest due time, never one per missed window.
    now.t = at('2026-12-04T09:00:00Z');
    expect(await tickSchedules(ctx)).toEqual({ fired: 1, baseline: 0, skipped: 0 });
    expect(await tickSchedules(ctx)).toEqual({ fired: 0, baseline: 0, skipped: 0 });
    expect(f.runs).toHaveLength(1);
  });

  it('one live run per app and lane: the next due time waits while it is queued or running', async () => {
    const now = { t: at('2026-12-02T10:00:00Z') };
    const f = fakeTriggers();
    const { ctx, logs } = clockCtx(now, f.port);
    await tickSchedules(ctx);
    now.t = at('2026-12-03T04:00:00Z');
    expect((await tickSchedules(ctx)).fired).toBe(1);
    now.t = at('2026-12-04T04:00:00Z');
    expect(await tickSchedules(ctx)).toEqual({ fired: 0, baseline: 0, skipped: 1 });
    expect(logs).toContain('schedule.live');
    (f.runs[0] as { live: boolean }).live = false;
    expect((await tickSchedules(ctx)).fired).toBe(1);
  });

  it('fires nothing for an agent the service cannot run (no security pack), and logs it', async () => {
    const now = { t: at('2026-12-02T10:00:00Z') };
    const f = fakeTriggers();
    const { ctx, logs } = clockCtx(now, f.port, config({ security: false }));
    expect(await tickSchedules(ctx)).toEqual({ fired: 0, baseline: 0, skipped: 1 });
    expect(logs).toContain('schedule.no-agent');
    expect(f.rows.size).toBe(0);
  });

  it('off without schedules: no row is read or written', async () => {
    const f = fakeTriggers();
    const { ctx } = clockCtx({ t: at('2026-12-02T10:00:00Z') }, f.port, config(), {} as never);
    expect(await tickSchedules(ctx)).toEqual({ fired: 0, baseline: 0, skipped: 0 });
    expect(f.rows.size).toBe(0);
  });
});

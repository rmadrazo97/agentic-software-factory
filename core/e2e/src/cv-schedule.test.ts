// v1.x TRG scenario E-TRG-a (plan-v1.x §4 "TRG"; wave 1 wiring): a fake clock fires one scheduled
// run. The three switches merged (`DeployConfig.schedules`, a `schedule` lane in `factory.yaml`,
// `schedule` in the app's triggers); the first tick records the due time and fires nothing; the next
// due time queues one `schedule` run (no item, class `background`); the worker runs its one `scan`
// step (read only, no credential, nothing published) and ends it `done`; a tick at the same time fires
// nothing more. Runs on either route (a schedule is the owner's own config, not outside input).
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { dropTemplates, hasDatabase } from './support/db.js';
import { World } from './support/world.js';

const DAY = 24 * 3_600_000;
const SCHEDULED = {
  securityPack: true,
  appTriggers: ['request', 'schedule'],
  raiseTools: true,
  scanLanes: { nightly: { trigger: 'schedule' as const, agent: 'security:scanner' } },
  // Due every hour at :17, so the scenario's clock reaches the next due time in under an hour.
  deployExtra: { schedules: { nightly: '17 * * * *' } },
  sameUtcDayMs: 2 * 3_600_000,
};

describe.skipIf(!hasDatabase)('(cv) E-TRG-a: a fake clock fires one scheduled run', () => {
  let w: World;
  afterEach(async () => w?.close());
  afterAll(dropTemplates);

  it('first sight fires nothing; the next due time queues one run; its one scan step ends it done', async () => {
    w = await World.create('cv', SCHEDULED);
    w.script('edit', { scan: { verdict: 'benign', raiseKey: null } } as never);
    expect(w.svc.schedules).toBeDefined();
    expect(await w.svc.schedules?.tick()).toEqual({ fired: 0, baseline: 1, skipped: 0 });
    expect((await w.store.listRuns({ limit: 10 })).filter((r) => r.trigger === 'schedule')).toEqual([]);

    w.clock.advance(61 * 60_000);
    expect(await w.svc.schedules?.tick()).toEqual({ fired: 1, baseline: 0, skipped: 0 });
    // The same due time again (a second tick, a restart): nothing more.
    expect(await w.svc.schedules?.tick()).toEqual({ fired: 0, baseline: 0, skipped: 0 });
    const runs = (await w.store.listRuns({ limit: 10 })).filter((r) => r.trigger === 'schedule');
    expect(runs).toHaveLength(1);
    const run = runs[0];
    expect(run).toMatchObject({
      agent: 'security:scanner',
      lane: 'maintenance',
      state: 'queued',
      startClass: 'background',
    });

    await w.tick();
    const after = await w.store.getRun(run?.id ?? '');
    expect(after?.state).toBe('done');
    expect((await w.store.listSteps({ runId: run?.id ?? '' })).map((s) => s.kind)).toEqual(['scan']);
    expect(after?.prNumber ?? null).toBeNull();
    const events = await w.events();
    expect(events.filter((e) => e.event === 'schedule.fired').map((e) => e.data)).toEqual([{ lane: 'nightly' }]);
    // A scheduled scan is not an alert: the alert digest counts nothing.
    expect(events.filter((e) => e.event === 'alert.triaged')).toHaveLength(0);
  }, 120_000);

  it('off (inv-X-1, X-3): without DeployConfig.schedules no tick fires; with it but no schedule trigger, none either', async () => {
    w = await World.create('cvoff', { ...SCHEDULED, deployExtra: {} });
    expect(await w.svc.schedules?.tick()).toEqual({ fired: 0, baseline: 0, skipped: 0 });
    w.clock.advance(61 * 60_000);
    expect(await w.svc.schedules?.tick()).toEqual({ fired: 0, baseline: 0, skipped: 0 });
    await w.close();

    w = await World.create('cvoff2', { ...SCHEDULED, appTriggers: ['request'] });
    expect(await w.svc.schedules?.tick()).toEqual({ fired: 0, baseline: 0, skipped: 0 });
    w.clock.advance(DAY / 24 + 60_000);
    expect(await w.svc.schedules?.tick()).toEqual({ fired: 0, baseline: 0, skipped: 0 });
    expect((await w.store.listRuns({ limit: 10 })).filter((r) => r.trigger === 'schedule')).toEqual([]);
  }, 120_000);

  it('local mode (decision 80): the scheduled run on the seat route in the Lima VM', async () => {
    w = await World.create('cvlocal', { ...SCHEDULED, local: true, route: 'seat' });
    expect(await w.svc.schedules?.tick()).toEqual({ fired: 0, baseline: 1, skipped: 0 });
    w.clock.advance(61 * 60_000);
    expect((await w.svc.schedules?.tick())?.fired).toBe(1);
    await w.tick();
    const run = (await w.store.listRuns({ limit: 10 })).find((r) => r.trigger === 'schedule');
    expect(run).toMatchObject({ state: 'done', route: 'seat', isolationDelivered: 'poc-vm' });
  }, 120_000);

  it('X-4: a cron line more often than hourly refuses the start, naming schedules', async () => {
    await expect(
      World.create('cvbad', { ...SCHEDULED, deployExtra: { schedules: { nightly: '*/5 * * * *' } } }),
    ).rejects.toThrow(/schedules\.nightly/);
  }, 120_000);
});

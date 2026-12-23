// v0.8 control (plan-v0.8 3.1, 3.5; V8-9): the app level of the kill switch (inv-83's kill half: an
// app kill leaves the other app's step alive, blocks the killed app's claims, ends its live step,
// proxy and sandbox) and the level re-read at each step start (identity 8: a level that is gone
// parks the run `waiting (level)`; it comes back when the level does, or expires). Real store.
import { briefSha256, type DraftBrief, type EffectiveConfig, type Run, type WorkItem } from '@asf/api';
import { afterEach, describe, expect, it } from 'vitest';
import type { People } from '../context.js';
import { doorItem } from '../items/testing/door-item.js';
import { Control } from './control.js';
import { LiveSteps } from './live.js';
import {
  BRIEF,
  DAY,
  DEPLOY,
  hasDatabase,
  MODEL_ID,
  makeWorld,
  OWNER,
  OWNER_ACTOR,
  PIN,
  pidsUnder,
  queuedRun,
  SHA_C,
  until,
  type World,
} from './testing/env.js';

let w: World | undefined;
afterEach(async () => {
  await w?.close();
  w = undefined;
});

/** `queuedRun` for another app (same repo: the run never starts in these tests unless asked). */
async function queuedRunOf(
  world: World,
  app: string,
  brief: DraftBrief = BRIEF,
  requester?: string,
  requesterId: number = OWNER.id,
): Promise<{ item: WorkItem; run: Run }> {
  const item = await doorItem(world.store, {
    app: app,
    requesterId,
    actor: OWNER_ACTOR,
    ...(requester ? { requester } : {}),
  });
  const draft = await world.store.insertDraftBrief({
    workItemId: item.id,
    body: brief,
    sha256: briefSha256(brief),
    expiresAt: new Date(Date.now() + 14 * DAY),
    actor: 'service',
  });
  const head = await world.forge.defaultBranch(world.repo);
  const { run } = await world.store.acceptBrief({
    briefId: draft.id,
    version: draft.version,
    sha256: draft.sha256,
    acceptedBy: OWNER.id,
    at: new Date(),
    run: {
      workItemId: item.id,
      app,
      lane: 'development',
      agent: 'core:implementer',
      route: 'seat',
      spendNote: 'seat, uncounted',
      isolationDelivered: 'poc-vm',
      egressDelivered: 'open',
      harnessType: 'claude-code',
      harnessVersion: PIN,
      modelTier: 'tier/coding-mid',
      modelId: MODEL_ID,
      factoryCommit: SHA_C,
      appCommit: head.sha,
      branch: `factory/${item.key}-pending`,
      startClass: 'person-accepted',
    },
    actor: OWNER_ACTOR,
  });
  return { item, run: await world.store.updateRun(run.id, { branch: `factory/${item.key}-${run.id}` }) };
}

function withOtherApp(world: World): void {
  const cfg = world.applied.config as EffectiveConfig;
  world.applied.config = {
    ...cfg,
    apps: { ...cfg.apps, 'other-app': { repo: world.repo } },
    policy: { ...cfg.policy, apps: { ...cfg.policy.apps, 'other-app': { triggers: ['request'] } } },
  };
}

describe.skipIf(!hasDatabase)('inv-83: kill --app', () => {
  it('an app kill leaves the other app’s step alive; the killed app’s step, proxy and sandbox end; its claims are blocked until resume', async () => {
    w = await makeWorld('killapp');
    withOtherApp(w);
    w.harness.setScript({ behaviour: 'double-fork' });
    const mine = await queuedRun(w);
    const ticking = w.run.worker.tick();
    await until(async () => (await pidsUnder(w?.sandboxRoot ?? '/nonexistent')).length >= 2);
    const other = await queuedRunOf(w, 'other-app');

    // Kill the other app: its queued run is cancelled; this app's live step runs on.
    const out1 = await w.http.call('kill', { app: 'other-app' });
    expect(out1).toEqual({
      cancelled: [{ key: other.item.key, runId: other.run.id }],
      paused: false,
      killedLiveStep: false,
    });
    expect(await w.store.getRun(other.run.id)).toMatchObject({ state: 'cancelled', reason: 'killed' });
    expect((await w.store.getWorkItem(other.item.id))?.state).toBe('cancelled');
    expect(await w.store.getRunningStep()).toMatchObject({ runId: mine.run.id, state: 'running' });
    expect((await pidsUnder(w.sandboxRoot)).length).toBeGreaterThan(0);
    expect(await w.proxy.list(mine.run.id)).toHaveLength(1);
    expect(await w.store.getRun(mine.run.id)).toMatchObject({ state: 'running' });

    // Kill this app: its step, proxy and sandbox end before the answer; the run is cancelled.
    const out2 = await w.http.call('kill', { app: 'my-app' });
    expect(out2).toEqual({
      cancelled: [{ key: mine.item.key, runId: mine.run.id }],
      paused: false,
      killedLiveStep: true,
    });
    expect(await pidsUnder(w.sandboxRoot)).toEqual([]);
    expect(await w.proxy.list()).toEqual([]);
    await ticking;
    expect(await w.store.getRun(mine.run.id)).toMatchObject({ state: 'cancelled', reason: 'killed' });
    expect((await w.store.listSteps({ runId: mine.run.id }))[0]?.state).toBe('killed');
    expect(w.publisher.published).toEqual([]);
    expect(await w.sandbox.list()).toEqual([]);
    const log = (await w.store.listLog({ limit: 1000 })).filter((e) => e.event === 'kill_switch');
    expect(log.map((e) => e.data)).toEqual([
      { scope: 'app', killLive: false, app: 'other-app' },
      { scope: 'app', killLive: true, app: 'my-app' },
    ]);
    expect(log.every((e) => e.actor === OWNER_ACTOR)).toBe(true);

    // The killed app's claims are blocked: a new run of it is cancelled at the claim, never started.
    w.harness.setScript(undefined);
    const blocked = await queuedRun(w);
    await w.run.worker.tick();
    expect(await w.store.getRun(blocked.run.id)).toMatchObject({ state: 'cancelled', reason: 'killed' });
    expect(await w.store.listSteps({ runId: blocked.run.id })).toEqual([]);
    expect(await w.store.getFactoryState()).toMatchObject({ paused: false });

    // `resume` lifts the block.
    await w.http.call('resume', {});
    const again = await queuedRun(w);
    await w.run.worker.tick();
    expect(await w.store.getRun(again.run.id)).toMatchObject({ state: 'waiting', waitKind: 'ci' });
  }, 40_000);

  it('the block survives a restart (read from the log); resume --app lifts that app only (security 3, correctness 5)', async () => {
    w = await makeWorld('killrestart');
    withOtherApp(w);
    await w.http.call('kill', { app: 'other-app' });
    await w.http.call('kill', { app: 'my-app' });
    const world = w;
    // A new process: nothing in memory, the log alone.
    const restarted = () => new Control(() => world.ctx, new LiveSteps());
    expect(await restarted().appKilled('other-app')).toBe(true);
    expect(await restarted().appKilled('my-app')).toBe(true);
    // A run of the killed app queued now is cancelled at the claim by a fresh worker's check too.
    expect(await restarted().killedAppList()).toEqual(['my-app', 'other-app']);

    expect(await w.http.call('resume', { app: 'other-app' })).toEqual({ paused: false });
    expect(await restarted().appKilled('other-app')).toBe(false);
    expect(await restarted().appKilled('my-app')).toBe(true);
    const resumed = (await w.store.listLog({ limit: 1000 })).filter((e) => e.event === 'factory.resumed');
    expect(resumed.map((e) => e.data)).toEqual([{ app: 'other-app' }]);

    // `resume` (no app) lifts every block, for every later process as well.
    await w.http.call('resume', {});
    expect(await restarted().killedAppList()).toEqual([]);
  }, 40_000);

  it('an app nobody configured and no run names is refused, never read as a kill', async () => {
    w = await makeWorld('killappunknown');
    await expect(w.http.call('kill', { app: 'nope' })).rejects.toMatchObject({ code: 'not-found' });
    expect((await w.store.listLog({ limit: 100 })).some((e) => e.event === 'kill_switch')).toBe(false);
  });
});

describe.skipIf(!hasDatabase)('the level re-read (3.5, identity 8)', () => {
  /** Sign-in plan item 9: `access.fromGitHub` on (in place of the removed host-team `levels`). */
  function rolesOn(world: World): void {
    const cfg = world.applied.config as EffectiveConfig;
    world.applied.config = { ...cfg, policy: { ...cfg.policy, access: { fromGitHub: true } } };
  }

  /** A `People` whose `stepStart` answers `go` while `holds` is true; records who was asked. */
  function people(world: World, state: { holds: boolean; asked: string[] }): void {
    const p: People = {
      levelOf: async () => ({ kind: 'non-member' }),
      authorize: async () => ({ ok: false, rule: 'not-a-member' }),
      stepStart: async (accountable) => {
        state.asked.push(accountable);
        return state.holds ? { go: true, level: 'build' } : { go: false, why: 'level-too-low' };
      },
    };
    Object.assign(world.ctx, { people: p });
  }

  async function requesterOf(world: World, item: WorkItem): Promise<string> {
    const p = await world.store.personId(OWNER.id);
    await world.db.admin('UPDATE work_items SET requester = $1 WHERE id = $2', [p.id, item.id]);
    return p.id;
  }

  it('a level that is gone parks the run before any step; it starts once the level is back', async () => {
    w = await makeWorld('level');
    const state = { holds: false, asked: [] as string[] };
    people(w, state);
    const { item, run } = await queuedRun(w);
    const accountable = await requesterOf(w, item);

    await w.run.worker.tick();
    expect(await w.store.getRun(run.id)).toMatchObject({ state: 'waiting', waitKind: 'level' });
    expect((await w.store.getRun(run.id))?.expiresAt?.getTime()).toBeGreaterThan(Date.now() + 13 * DAY);
    expect((await w.store.getWorkItem(item.id))?.state).toBe('running');
    expect(await w.store.listSteps({ runId: run.id })).toEqual([]);
    expect(state.asked).toEqual([accountable]);

    // Still gone: the tick reads it again and the run keeps waiting.
    await w.run.module.tick?.(w.ctx);
    expect(await w.store.getRun(run.id)).toMatchObject({ state: 'waiting', waitKind: 'level' });

    // Back: the tick queues it and the ordinary claim starts it.
    state.holds = true;
    await w.run.module.tick?.(w.ctx);
    await w.run.worker.whenIdle();
    expect(await w.store.getRun(run.id)).toMatchObject({ state: 'waiting', waitKind: 'ci' });
    expect(await w.store.listSteps({ runId: run.id })).toHaveLength(1);
  }, 30_000);

  it('a level wait past its deadline is cancelled `expired`', async () => {
    w = await makeWorld('levelexpiry');
    people(w, { holds: false, asked: [] });
    const { item, run } = await queuedRun(w);
    await requesterOf(w, item);
    await w.run.worker.tick();
    expect(await w.store.getRun(run.id)).toMatchObject({ state: 'waiting', waitKind: 'level' });
    w.clock.advance(15 * DAY);
    await w.run.module.tick?.(w.ctx);
    expect(await w.store.getRun(run.id)).toMatchObject({ state: 'cancelled', reason: 'expired' });
    expect((await w.store.getWorkItem(item.id))?.state).toBe('cancelled');
  }, 30_000);

  it('a people part that fails: the run waits (fail closed)', async () => {
    w = await makeWorld('levelnone');
    const { item, run } = await queuedRun(w);
    await requesterOf(w, item);
    Object.assign(w.ctx, {
      people: {
        ...w.ctx.people,
        stepStart: async () => {
          throw new Error('forge down');
        },
      },
    });
    await w.run.worker.tick();
    expect(await w.store.getRun(run.id)).toMatchObject({ state: 'waiting', waitKind: 'level' });
    expect(await w.store.listSteps({ runId: run.id })).toEqual([]);
  }, 30_000);

  it('decision 60: without `policy.levels` the level is still read at each step; gone, the run waits', async () => {
    w = await makeWorld('leveloff');
    const state = { holds: false, asked: [] as string[] };
    people(w, state);
    const { run } = await queuedRun(w);
    await w.run.worker.tick();
    expect(await w.store.getRun(run.id)).toMatchObject({ state: 'waiting', waitKind: 'level' });
    expect(state.asked).toHaveLength(1);
  }, 30_000);

  it("decision 60: the owner's run reads no repository permission: the forge's permission read down, it runs", async () => {
    w = await makeWorld('levelowner');
    w.forge.failReads(new Set(['permission', 'teams']));
    const { run } = await queuedRun(w);
    await w.run.worker.tick();
    expect(await w.store.getRun(run.id)).toMatchObject({ state: 'waiting', waitKind: 'ci' });
  }, 30_000);

  it("decision 60: a writer's run waits while the permission read is down (fail closed), then goes", async () => {
    w = await makeWorld('levelwriter');
    const WRITER = 4401;
    w.forge.setPermission(w.repo, WRITER, 'write');
    // A writer's request: the door records the writer as the requester (the configured owner's forge ID).
    const writer = (await w.store.personId(WRITER)).id;
    const { run } = await queuedRunOf(w, 'my-app', BRIEF, writer);
    w.forge.failReads(new Set(['permission']));
    await w.run.worker.tick();
    expect(await w.store.getRun(run.id)).toMatchObject({ state: 'waiting', waitKind: 'level' });
    w.forge.failReads(new Set());
    await w.run.module.tick?.(w.ctx);
    await w.run.worker.whenIdle();
    expect(await w.store.getRun(run.id)).toMatchObject({ state: 'waiting', waitKind: 'ci' });
  }, 30_000);

  // Sign-in plan item 9: the host-team `levels` are gone. A person's own item (not the configured
  // owner's) starts only with `access.fromGitHub` on, and each step reads the accountable person's
  // role on the item's app's repository live: `triage` or above goes (decision 103), anything else parks.
  const PERSON = 4402;

  async function personRun(world: World): Promise<{ item: WorkItem; run: Run }> {
    const requester = (await world.store.personId(PERSON)).id;
    return queuedRunOf(world, 'my-app', BRIEF, requester, PERSON);
  }

  it("switch off: a person's own item does not start (owner-mismatch), whatever their permission", async () => {
    w = await makeWorld('levelpersonoff');
    w.forge.setPermission(w.repo, PERSON, 'write');
    const { run } = await personRun(w);
    await w.run.worker.tick();
    expect((await w.store.getRun(run.id))?.state).not.toBe('running');
    expect(await w.store.listSteps({ runId: run.id })).toEqual([]);
    const refused = (await w.store.listLog({ runId: run.id, limit: 100 })).filter(
      (e) => e.event === 'run.start_refused',
    );
    expect(refused.map((e) => (e.data as { check?: unknown }).check)).toContain('owner-mismatch');
  }, 30_000);

  it("switch on: a person's own item runs while they hold triage on the app's repo; without it the run waits", async () => {
    w = await makeWorld('levelpersonon');
    rolesOn(w);
    w.forge.setPermission(w.repo, PERSON, 'read');
    const { run } = await personRun(w);
    await w.run.worker.tick();
    expect(await w.store.getRun(run.id)).toMatchObject({ state: 'waiting', waitKind: 'level' });
    expect(await w.store.listSteps({ runId: run.id })).toEqual([]);
    // Triage on the app's repo: the tick reads it live and the run goes.
    w.forge.setAccess(w.repo, PERSON, { permission: 'read', roleName: 'triage' });
    await w.run.module.tick?.(w.ctx);
    await w.run.worker.whenIdle();
    expect(await w.store.getRun(run.id)).toMatchObject({ state: 'waiting', waitKind: 'ci' });
    expect(await w.store.listSteps({ runId: run.id })).toHaveLength(1);
  }, 30_000);

  it('switch on: GitHub unreadable, no role, or no accountable person: the run waits (fail closed)', async () => {
    w = await makeWorld('levelpersonfail');
    rolesOn(w);
    w.forge.setPermission(w.repo, PERSON, 'write');
    w.forge.failReads(new Set(['permission']));
    const down = await personRun(w);
    await w.run.worker.tick();
    expect(await w.store.getRun(down.run.id)).toMatchObject({ state: 'waiting', waitKind: 'level' });
    w.forge.failReads(new Set());
    // A public repository's answer for an account with no role (`roleName: null`) is no role.
    w.forge.setAccess(w.repo, PERSON, { permission: 'read', roleName: null });
    await w.run.module.tick?.(w.ctx);
    expect(await w.store.getRun(down.run.id)).toMatchObject({ state: 'waiting', waitKind: 'level' });
    expect(await w.store.listSteps({ runId: down.run.id })).toEqual([]);
  }, 30_000);

  it("switch on: an item with no accountable person that is not the owner's waits; the owner's goes", async () => {
    w = await makeWorld('levelpersonnone');
    rolesOn(w);
    const { item, run } = await personRun(w);
    await w.db.admin('UPDATE work_items SET requester = NULL WHERE id = $1', [item.id]);
    await w.run.worker.tick();
    expect(await w.store.getRun(run.id)).toMatchObject({ state: 'waiting', waitKind: 'level' });
    // The configured owner's item made before v0.8 (no opaque requester) goes, with no role read.
    const mine = await queuedRun(w);
    await w.db.admin('UPDATE work_items SET requester = NULL WHERE id = $1', [mine.item.id]);
    w.forge.failReads(new Set(['permission']));
    await w.run.worker.tick();
    await w.run.worker.whenIdle();
    expect(await w.store.getRun(mine.run.id)).toMatchObject({ state: 'waiting', waitKind: 'ci' });
  }, 30_000);

  it("switch on: the owner's ordinary run reads their own role on the app's repo: enough goes, else it waits", async () => {
    w = await makeWorld('levelowneron');
    rolesOn(w);
    w.forge.setPermission(w.repo, OWNER.id, 'read');
    const { run } = await queuedRun(w);
    await w.run.worker.tick();
    expect(await w.store.getRun(run.id)).toMatchObject({ state: 'waiting', waitKind: 'level' });
    expect(await w.store.listSteps({ runId: run.id })).toEqual([]);
    w.forge.setPermission(w.repo, OWNER.id, 'admin');
    await w.run.module.tick?.(w.ctx);
    await w.run.worker.whenIdle();
    expect(await w.store.getRun(run.id)).toMatchObject({ state: 'waiting', waitKind: 'ci' });
  }, 30_000);
});

describe.skipIf(!hasDatabase)('inv-79 at the step: a run gets only its app’s registered credentials', () => {
  const PAY = {
    name: 'payments',
    file: '/run/secrets/payments',
    host: 'api.payments.example',
    methods: ['POST' as const],
    pathPrefixes: ['/v1/'],
    header: 'authorization',
    owner: 'platform-team',
    rotatesOn: 'on-departure',
    production: false as const,
  };

  async function runWith(tag: string, credentials: string[]): Promise<{ world: World; run: Run }> {
    const world = await makeWorld(tag, { config: { deploy: { ...DEPLOY, credentials: [PAY] } } });
    const cfg = world.applied.config as EffectiveConfig;
    world.applied.config = {
      ...cfg,
      policy: { ...cfg.policy, apps: { 'my-app': { triggers: ['request'], credentials } } },
    };
    const { run } = await queuedRun(world);
    await world.run.worker.tick();
    return { world, run };
  }

  async function refusedRules(world: World, runId: string): Promise<unknown[]> {
    return (await world.store.listLog({ runId, limit: 100 }))
      .filter((e) => e.event === 'run.start_refused')
      .map((e) => e.data);
  }

  it('a registered credential: refused while injection is off (inv-54); no proxy, no sandbox', async () => {
    const r = await runWith('credoff', ['payments']);
    w = r.world;
    expect(await w.store.getRun(r.run.id)).toMatchObject({ state: 'failed', reason: 'sandbox' });
    expect(await refusedRules(w, r.run.id)).toEqual([
      { check: 'proxy-refused', rules: expect.arrayContaining(['injection-off']) },
    ]);
    expect(await w.proxy.list()).toEqual([]);
    expect(await w.sandbox.list()).toEqual([]);
  }, 30_000);

  it('an unregistered credential refuses the step', async () => {
    const r = await runWith('credunreg', ['npm-token']);
    w = r.world;
    expect(await w.store.getRun(r.run.id)).toMatchObject({ state: 'failed', reason: 'sandbox' });
    expect(await refusedRules(w, r.run.id)).toEqual([{ check: 'proxy-refused', rules: ['credential-unregistered'] }]);
  }, 30_000);

  it('`model` alone is the route’s: a seat run plans as before', async () => {
    const r = await runWith('credmodel', ['model']);
    w = r.world;
    expect(await w.store.getRun(r.run.id)).toMatchObject({ state: 'waiting', waitKind: 'ci' });
  }, 30_000);
});

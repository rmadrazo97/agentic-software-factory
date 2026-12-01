// Scenario (k), plan §12 "Restart" and §15: the service process dies while a step runs. The next
// service ends every sandbox left behind (and its processes), marks the run `failed
// (interrupted)`, and `retry` starts a new run from the same accepted brief.
//
// The crash is simulated faithfully in-process: the old service's sandbox calls never return
// again (its code is frozen, as a dead process's would be) and every Postgres connection it held
// is dropped (its sandbox-slot lock with it). Only then does the new service start.
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { dropConnections, dropTemplates, hasDatabase } from './support/db.js';
import { ScriptedSandbox } from './support/sandbox.js';
import { World, waitFor } from './support/world.js';

describe.skipIf(!hasDatabase)('(k) restart', () => {
  let w: World;
  afterEach(async () => w?.close());
  afterAll(dropTemplates);

  it('a crash mid-step gives failed (interrupted) with no process left; retry runs again', async () => {
    w = await World.create('k');
    // The first service runs on a store the world owns, so the crash can take it away.
    const deadStore = await w.openStore();
    await w.svc.stop();
    const dead = await w.start({ store: deadStore, sandbox: new ScriptedSandbox(w.fakeSandbox) });
    const deadSandbox = w.sandbox;

    const { key, runId } = await w.accepted();
    w.script('double-fork');
    const ticking = dead.tick();
    await waitFor('the build step to be live', async () => deadSandbox.started > 1);
    await new Promise((r) => setTimeout(r, 300));
    expect(await w.fakeSandbox.list()).toHaveLength(1);
    expect((await w.item(key)).run?.state).toBe('running');

    // Crash: the process stops (no call returns) and its connections are gone.
    deadSandbox.freeze();
    await Promise.race([deadStore.close().catch(() => undefined), new Promise((r) => setTimeout(r, 2000))]);
    await dropConnections(w.db.name);

    // The next service: recovery first, before any tick.
    w.script('edit');
    const svc = await w.start({ sandbox: new ScriptedSandbox(w.fakeSandbox), freshPorts: true });
    expect(await w.fakeSandbox.list()).toEqual([]);
    const s = await w.item(key);
    expect(s.item.state).toBe('failed');
    expect(s.run).toMatchObject({ id: runId, state: 'failed', reason: 'interrupted' });
    expect(s.step).toMatchObject({ kind: 'build', state: 'failed' });
    const row = (await w.client.needsYou({})).rows.find((r) => r.kind === 'failed-run');
    expect(row).toMatchObject({ key, runId, reason: 'interrupted' });

    // Retry: a new run, a new branch, the same brief.
    const r = await w.client.retry({ key });
    expect(r.runId).not.toBe(runId);
    await svc.tick();
    const after = await w.item(key);
    expect(after.item.state).toBe('running');
    expect(after.run).toMatchObject({
      id: r.runId,
      state: 'waiting',
      waitKind: 'ci',
      branch: `factory/${key}-${r.runId}`,
    });
    expect((await w.pr(key)).headRef).toBe(`factory/${key}-${r.runId}`);
    const created = (await w.events()).filter((e) => e.event === 'run.created').map((e) => e.data);
    expect(created.map((d) => (d as { trigger: string }).trigger)).toEqual(['request', 'retry']);
    expect(new Set(created.map((d) => (d as { briefId: string }).briefId)).size).toBe(1);

    // The dead service's frozen code unwinds now and does nothing (its store is closed).
    deadSandbox.release();
    await ticking.catch(() => undefined);
    expect((await w.item(key)).run).toMatchObject({ id: r.runId, state: 'waiting' });
  }, 90_000);
});

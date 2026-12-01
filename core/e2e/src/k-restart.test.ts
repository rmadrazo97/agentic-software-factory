// Scenario (k), plan §12 "Restart" and §15, rewritten for v0.3 §3.3: the service process dies
// while a step runs. The next service's crash sweep ends every sandbox left behind (and its
// processes), ends the lost step `killed` and queues the same run again from where it was (here:
// nothing pushed), and the next tick redoes the step on the same branch.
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

  it('a crash mid-step requeues the same run with no process left; the step is redone on its branch', async () => {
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

    // The next service: the crash sweep first, before any tick (v0.3 §3.3: requeue, not
    // `interrupted`). Nothing was pushed (no branch, no head): the same run is queued again.
    w.script('edit');
    const svc = await w.start({ sandbox: new ScriptedSandbox(w.fakeSandbox), freshPorts: true });
    expect(await w.fakeSandbox.list()).toEqual([]);
    const s = await w.item(key);
    expect(s.item.state).toBe('queued');
    expect(s.run).toMatchObject({ id: runId, state: 'queued', attempts: 1 });
    expect(s.step).toMatchObject({ kind: 'build', state: 'killed' });
    const requeued = (await w.events()).filter((e) => e.event === 'run.requeued');
    expect(requeued.map((e) => e.data)).toEqual([expect.objectContaining({ attempt: 1, fromSha: null })]);
    expect((await w.client.needsYou({})).rows.find((r) => r.kind === 'failed-run')).toBeUndefined();

    // The same run builds again, on its own branch: one pull request, no second run.
    await svc.tick();
    const after = await w.item(key);
    expect(after.item.state).toBe('running');
    expect(after.run).toMatchObject({
      id: runId,
      state: 'waiting',
      waitKind: 'ci',
      branch: `factory/${key}-${runId}`,
    });
    expect((await w.pr(key)).headRef).toBe(`factory/${key}-${runId}`);
    expect(await w.forge.listOpenPRs(w.repo)).toHaveLength(1);
    const created = (await w.events()).filter((e) => e.event === 'run.created').map((e) => e.data);
    expect(created.map((d) => (d as { trigger: string }).trigger)).toEqual(['request']);

    // The dead service's frozen code unwinds now and does nothing (its store is closed).
    deadSandbox.release();
    await ticking.catch(() => undefined);
    expect((await w.item(key)).run).toMatchObject({ id: runId, state: 'waiting' });
  }, 90_000);
});

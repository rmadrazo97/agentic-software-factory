// Scenario (c), plan §15 and invariants 7 and 16: `factory kill <key>` ends the live step and
// cancels the run; `factory pause` blocks claims while a live step runs on; `factory kill --all`
// pauses and ends the live step; `factory resume` lets queued runs start again. Driven through the
// real CLI bin.
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { ensureCliBuilt, factory } from './support/cli.js';
import { dropTemplates, hasDatabase } from './support/db.js';
import { waitFor, World } from './support/world.js';

/** Starts a tick that runs a never-ending step; resolves once the step is live. */
async function liveStep(w: World, key: string): Promise<Promise<void>> {
  w.script('double-fork');
  const ticking = w.tick();
  await waitFor(`a live step for ${key}`, async () => {
    const s = await w.item(key);
    return s.step?.state === 'running' && s.run?.state === 'running';
  });
  return ticking;
}

describe.skipIf(!hasDatabase)('(c) kill, kill --all, pause and resume', () => {
  let w: World;
  beforeAll(ensureCliBuilt, 180_000);
  afterEach(async () => w?.close());
  afterAll(dropTemplates);

  it('kill <key> ends the live step and every process, cancels the run, opens no PR', async () => {
    w = await World.create('c');
    const { key, runId } = await w.accepted();
    const ticking = await liveStep(w, key);
    expect(await w.fakeSandbox.list()).toHaveLength(1);

    const r = await factory(w, ['kill', key]);
    expect(r.code).toBe(0);
    await ticking;

    const s = await w.item(key);
    expect(s.item.state).toBe('cancelled');
    expect(s.run).toMatchObject({ id: runId, state: 'cancelled', reason: 'killed', prNumber: null });
    expect(s.step).toMatchObject({ kind: 'build', state: 'killed' });
    expect(await w.fakeSandbox.list()).toEqual([]);
    expect(await w.branches()).toEqual(['main']);
    const kills = (await w.events()).filter((e) => e.event === 'kill_switch');
    expect(kills).toMatchObject([{ data: { scope: 'run' }, actor: 'owner:1001@cli' }]);
    // Killing again finds nothing to kill.
    expect((await factory(w, ['kill', key])).code).toBe(1);
  }, 60_000);

  it('pause blocks claims while the live step runs on; kill --all ends it; resume starts the queue', async () => {
    w = await World.create('c');
    const first = await w.accepted('First change');
    const second = await w.accepted('Second change');

    // pause: the live step is not touched, the next run is not claimed.
    w.script('edit');
    expect((await factory(w, ['pause'])).code).toBe(0);
    await w.tick();
    expect((await w.item(first.key)).run?.state).toBe('queued');
    expect(w.sandbox.of('build-or-fix')).toEqual([]);
    const refused = await w.client.request({ app: w.app, text: 'Third' }).catch((e: unknown) => e);
    expect(refused).toMatchObject({ code: 'refused', rule: 'paused' });
    expect((await factory(w, ['resume'])).code).toBe(0);

    // A live step, then pause: it runs on to its end.
    const ticking = await liveStep(w, first.key);
    expect((await factory(w, ['pause'])).code).toBe(0);
    expect((await w.item(first.key)).step?.state).toBe('running');

    // kill --all: already paused, the live step ends and its run is cancelled.
    const all = await factory(w, ['kill', '--all']);
    expect(all.code).toBe(0);
    await ticking;
    expect((await w.item(first.key)).run).toMatchObject({ state: 'cancelled', reason: 'killed' });
    expect(await w.fakeSandbox.list()).toEqual([]);
    const status = await w.client.status({});
    expect(status).toMatchObject({ kind: 'factory', paused: true, liveStep: null });

    // While paused the second run stays queued.
    w.script('edit');
    await w.tick();
    expect((await w.item(second.key)).run?.state).toBe('queued');

    // resume: it starts and reaches its PR.
    expect((await factory(w, ['resume'])).code).toBe(0);
    await w.tick();
    expect((await w.item(second.key)).run).toMatchObject({ state: 'waiting', waitKind: 'ci' });
    const scopes = (await w.events()).filter((e) => e.event === 'kill_switch').map((e) => e.data);
    expect(scopes).toMatchObject([{ scope: 'factory' }]);
  }, 60_000);
});

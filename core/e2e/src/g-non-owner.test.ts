// Scenario (g), plan §15 and invariant 1: only the owner's items, on repos in the owner's
// account, start anything, triage included. The loopback API has one caller (the owner's API
// token), so a non-owner request reaches the service in two ways: an app whose repository is in
// someone else's account, and items left from another owner when the configured owner changes.
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { dropTemplates, hasDatabase } from './support/db.js';
import { OWNER, STRANGER } from './support/repo.js';
import { World } from './support/world.js';

const THEIRS = { owner: STRANGER.login, name: 'their-app' };

describe.skipIf(!hasDatabase)('(g) non-owner request', () => {
  let w: World;
  afterEach(async () => w?.close());
  afterAll(dropTemplates);

  it("a request for an app in someone else's account creates nothing and starts nothing", async () => {
    w = await World.create('g', { foreignApp: THEIRS });
    await w.forge.addRepo(THEIRS, { 'README.md': 'theirs\n' });
    w.forge.setInstallation(THEIRS, { ownerId: STRANGER.id });

    const r = await w.client.request({ app: 'their-app', text: 'Delete the production database' }).catch((e) => e);
    expect(r).toMatchObject({ code: 'refused', rule: 'repo-not-owned' });
    await w.tick();
    expect(w.sandbox.execs).toEqual([]);
    const status = await w.client.status({});
    expect(status.kind === 'factory' && status.items).toEqual([]);
    const events = await w.events();
    expect(events.filter((e) => e.event === 'item.created')).toEqual([]);
    expect(events.filter((e) => e.event === 'request.refused').map((e) => e.data)).toEqual([
      // v0.8 (call 4): the owner's opaque ID, never the forge ID.
      { requesterId: (await w.store.personId(OWNER.id)).id, check: 'repo-not-owned' },
    ]);
  }, 60_000);

  it("another owner's items neither triage nor run after the configured owner changes", async () => {
    w = await World.create('g');
    const { key, runId } = await w.accepted();
    const draft = await w.client.request({ app: w.app, text: 'Second change' });
    expect((await w.item(draft.key)).item.state).toBe('created');

    // The service restarts configured for another owner (same login, another account ID).
    await w.svc.stop();
    await w.start({ owner: { login: OWNER.login, id: 3003 } });
    const execs = w.sandbox.execs.length;
    await w.tick();
    await w.tick();
    // The created item is not triaged; the queued run fails its owner check and starts nothing.
    expect((await w.item(draft.key)).item.state).toBe('created');
    expect((await w.item(key)).run).toMatchObject({ id: runId, state: 'failed', reason: 'preflight' });
    expect(w.sandbox.execs.length).toBe(execs);
    expect(await w.branches()).toEqual(['main']);
    const refused = (await w.events()).filter((e) => e.event === 'run.start_refused').map((e) => e.data);
    expect(refused).toEqual([{ check: 'owner-mismatch', rules: ['not-owner'] }]);
    // And the new configuration cannot request on the old owner's repo either.
    const r = await w.client.request({ app: w.app, text: 'x' }).catch((e) => e);
    expect(r).toMatchObject({ code: 'refused', rule: 'repo-not-owned' });
  }, 60_000);
});

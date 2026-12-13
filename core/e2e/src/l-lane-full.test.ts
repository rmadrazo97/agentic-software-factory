// Scenario (l), plan §15 and invariant 8: the request lane allows each app `maxOpenPRs` changes in
// progress (min of the lane and the Policy ceiling). With the app at its limit, an accepted run
// stays queued; when one of the open PRs closes, it starts.
import { START_REFUSED_HOLD_MS } from '@asf/api';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { dropTemplates, hasDatabase } from './support/db.js';
import { World } from './support/world.js';

describe.skipIf(!hasDatabase)('(l) maxOpenPRs full', () => {
  let w: World;
  afterEach(async () => w?.close());
  afterAll(dropTemplates);

  it('queues the third run while two run PRs are open, and starts it when one closes', async () => {
    w = await World.create('l', { maxOpenPRs: 2 });
    const runs = await w.acceptedMany(['One', 'Two', 'Three']);
    const [a, b, c] = runs.map((r) => r.key) as [string, string, string];

    await w.tick();
    await w.tick();
    await w.tick();
    expect((await w.item(a)).run).toMatchObject({ state: 'waiting', waitKind: 'ci' });
    expect((await w.item(b)).run).toMatchObject({ state: 'waiting', waitKind: 'ci' });
    expect((await w.item(c)).run).toMatchObject({ state: 'queued', prNumber: null });
    expect(await w.forge.listOpenPRs(w.repo)).toHaveLength(2);
    expect(w.sandbox.of('build-or-fix')).toHaveLength(2);
    const refused = (await w.events()).filter((e) => e.event === 'run.start_refused').map((e) => e.data);
    expect(refused).toEqual([{ check: 'lane-full', rules: ['lane-full'] }]);

    // The owner closes the first PR: its run is cancelled (closed) and the lane has room.
    await w.forge.closePr(w.repo, (await w.pr(a)).number);
    await w.tick();
    expect((await w.item(a)).run).toMatchObject({ state: 'cancelled', reason: 'closed' });
    w.clock.advance(START_REFUSED_HOLD_MS);
    await w.tick();
    expect((await w.item(c)).run).toMatchObject({ state: 'waiting', waitKind: 'ci' });
    expect(await w.forge.listOpenPRs(w.repo)).toHaveLength(2);
  }, 90_000);
});

// v0.8 agentic defence scenario (cs), plan-v0.8-security §6 (cl); inv-X-1: with no hooks, no pack
// pin and no `security-update`, the install serves v0.8's catalogue (X-1's snapshots) plus the fast
// lane and the watch, and nothing of the defence runs: no hooks route, no watch, no app queried, no
// add-on pack, no defence row. Both routes.
import { FakeAdvisorySource, FakeDependencyScanner } from '@asf/seams/fakes';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { dropTemplates, hasDatabase } from './support/db.js';
import { BOTH_ROUTES } from './support/repo.js';
import { World } from './support/world.js';

const DEFENCE_EVENTS = ['alert.received', 'alert.triaged', 'alert.capped', 'depwatch.ran', 'cooldown.excepted'];

describe.skipIf(!hasDatabase)('(cs) the default install: the defence is off', () => {
  let w: World;
  afterEach(async () => w?.close());
  afterAll(dropTemplates);

  for (const route of BOTH_ROUTES) {
    it(`no hooks route, no watch, no app queried, no add-on pack (${route})`, async () => {
      const scanner = new FakeDependencyScanner();
      const osv = new FakeAdvisorySource();
      // Adapters handed over, but nothing configured: none is wired (each module off by default).
      w = await World.create(route === 'seat' ? 'css' : 'csk', {
        route,
        defence: { dependencyScanner: scanner, advisories: osv },
      });
      expect(w.svc.defence.hooksUrl).toBeNull();
      expect(w.svc.ctx.defence?.triggers).toBeUndefined();
      expect(w.svc.ctx.defence?.dependencyScanner).toBeUndefined();
      expect(w.svc.ctx.defence?.advisories).toBeUndefined();
      expect(w.svc.ctx.factory.current()?.addOnPacks).toBeUndefined();
      expect(await w.svc.defence.watch()).toEqual([]);
      expect(await w.svc.defence.tick()).toEqual([]);

      // A request goes its v0.8 way; its run's class is `person-accepted`, and nothing defence-related runs.
      const { runId } = await w.accepted();
      await w.tick();
      expect((await w.store.getRun(runId))?.startClass).toBe('person-accepted');
      expect(scanner.calls).toEqual([]);
      expect(osv.queried).toEqual([]);
      const events = (await w.events()).map((e) => e.event);
      for (const e of DEFENCE_EVENTS) expect(events).not.toContain(e);
      const digest = await w.client.digest({});
      expect(digest.security).toBeUndefined();
      expect(digest.alerts).toBeUndefined();
    }, 120_000);
  }
});

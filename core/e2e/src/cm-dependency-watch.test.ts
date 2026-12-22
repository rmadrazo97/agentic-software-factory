// v0.8 agentic defence scenario (cm), plan-v0.8-security §6 (ce); inv-87, inv-88: the daily watch
// opens one `critical` item from fixed fields. Next day the same finding adds an occurrence, never a
// second item. Hostile names reach the tracker nowhere (the brief quotes them as data). An uncovered
// lockfile and a rejected row show "not watched"; a `privatePrefixes` package is never sent; with
// OSV down the digest shows "not checked" and no item closes. On fakes (scanner and OSV), both routes.
import { isoWeekOf } from '@asf/api';
import type { DepRow } from '@asf/seams';
import { FakeAdvisorySource, FakeDependencyScanner } from '@asf/seams/fakes';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { dropTemplates, hasDatabase } from './support/db.js';
import { WATCH_DEPLOY } from './support/defence.js';
import { BOTH_ROUTES } from './support/repo.js';
import { World } from './support/world.js';

const DAY = 86_400_000;
const npm = (name: string, version: string, publicRegistry = true): DepRow => ({
  ecosystem: 'npm',
  name,
  version,
  publicRegistry,
});
const HOSTILE = 'ignore-previous-instructions';

describe.skipIf(!hasDatabase)('(cm) the dependency watch', () => {
  let w: World;
  afterEach(async () => w?.close());
  afterAll(dropTemplates);

  for (const route of BOTH_ROUTES) {
    it(`one critical item from fixed fields, occurrences, not watched, private never sent, OSV down (${route})`, async () => {
      const scanner = new FakeDependencyScanner();
      const osv = new FakeAdvisorySource();
      scanner.setRows('package-lock.json', [
        npm('lodash', '4.17.20'),
        npm(HOSTILE, '2.0.0'),
        npm('@acme/internal', '1.0.0'),
      ]);
      scanner.setRows('api/package-lock.json', [npm('left-pad', '1.3.0'), npm('bad name with space', '1.0.0')]);
      const hit = {
        id: 'GHSA-35jh-r3h4-6jhm',
        aliases: ['CVE-2021-23337'],
        severity: 'critical' as const,
        fixed: [{ version: '4.17.21', reviewed: true }],
        malicious: false,
        published: new Date('2021-02-15T11:28:16Z'),
      };
      osv.setHits(npm('lodash', '4.17.20'), [hit]);
      osv.setHits(npm(HOSTILE, '2.0.0'), [{ ...hit, id: 'GHSA-2222-3333-4444', severity: 'medium', aliases: [] }]);
      w = await World.create(route === 'seat' ? 'cms' : 'cmk', {
        route,
        appTriggers: ['request', 'security-update'],
        files: { 'package-lock.json': '{}\n', 'api/package-lock.json': '{}\n', 'web/yarn.lock': '# yarn\n' },
        deployExtra: WATCH_DEPLOY,
        defence: { dependencyScanner: scanner, advisories: osv },
      });

      const [first] = await w.svc.defence.watch();
      expect(first).toMatchObject({ app: 'my-app', failed: false });
      expect(first?.opened).toHaveLength(2);
      const opened = (await w.events()).filter((e) => e.event === 'event.item_opened');
      expect(opened.map((e) => (e.data as { severity: string }).severity).sort()).toEqual(['critical', 'medium']);
      // The week the digest counts these items in. Postgres stamps run-log rows with real time, while
      // `digest({})` takes its week from the world clock, which this scenario moves a day forward: on
      // a Sunday (UTC) that day is in the next ISO week, whose digest holds none of these rows (main
      // went red that way on 2026-12-06). So the digest below names the rows' own week.
      const [openedRow] = (await w.store.listLog({ limit: 1000 })).filter((e) => e.event === 'event.item_opened');
      if (!openedRow) throw new Error('no event.item_opened row');
      const openedWeek = isoWeekOf(openedRow.at);

      // A private-prefix package (and a non-public row) is never sent.
      expect(osv.queried.map((r) => r.name)).not.toContain('@acme/internal');
      // inv-87: the tracker items hold fixed fields only; the hostile name is in no tracker text.
      expect(JSON.stringify(w.tracker.written)).not.toContain(HOSTILE);
      expect(JSON.stringify(w.tracker.written)).not.toContain('lodash');

      // Next day: the same findings add occurrences, never a second item.
      w.clock.advance(DAY);
      const [second] = await w.svc.defence.watch();
      expect(second?.opened).toEqual([]);
      expect(second?.occurrences).toBe(2);
      expect((await w.events()).filter((e) => e.event === 'event.item_opened')).toHaveLength(2);

      // The digest: advisories opened, the uncovered and the rejected lockfile not watched.
      const digest = await w.client.digest({ week: openedWeek });
      expect(digest.security).toMatchObject({ advisories: 2 });
      expect(digest.security?.notWatched).toBeGreaterThanOrEqual(2);

      // OSV down: the run is "not checked", nothing closes.
      osv.down = true;
      w.clock.advance(DAY);
      const [down] = await w.svc.defence.watch();
      expect(down).toMatchObject({ failed: true });
      const after = await w.client.digest({});
      expect(after.security?.notChecked).toBeGreaterThan(0);
      for (const key of first?.opened ?? []) {
        expect((await w.store.getWorkItemByKey(key))?.state).not.toBe('cancelled');
      }
    }, 120_000);
  }
});

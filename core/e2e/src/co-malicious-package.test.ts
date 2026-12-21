// v0.8 agentic defence scenario (co), plan-v0.8-security §6 (cg); inv-88, call 7, decision 76: a
// `MAL-` record opens a private `critical` item with no cooldown exception and one page: "possible
// compromise: rotate CI secrets" (ours: a count). While it is open, the app's runs get no test
// credentials, and the flagged version is denied (the lockfile check, FL-1: no user file can deny
// one version). On fakes; both routes.
import type { DepRow } from '@asf/seams';
import { FakeAdvisorySource, FakeDependencyScanner } from '@asf/seams/fakes';
import { maliciousRunGuard } from '@asf/service';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { dropTemplates, hasDatabase } from './support/db.js';
import { PAGES, recordingFetch, WATCH_DEPLOY } from './support/defence.js';
import { BOTH_ROUTES } from './support/repo.js';
import { World } from './support/world.js';

const npm = (name: string, version: string): DepRow => ({ ecosystem: 'npm', name, version, publicRegistry: true });

describe.skipIf(!hasDatabase)('(co) a malicious-package report', () => {
  let w: World;
  afterEach(async () => w?.close());
  afterAll(dropTemplates);

  for (const route of BOTH_ROUTES) {
    it(`private critical item, no exception, one rotate page, no test credentials (${route})`, async () => {
      const sent: { url: string; body: Record<string, unknown> }[] = [];
      const scanner = new FakeDependencyScanner();
      const osv = new FakeAdvisorySource();
      scanner.setRows('package-lock.json', [npm('event-stream', '3.3.6')]);
      osv.setHits(npm('event-stream', '3.3.6'), [
        {
          id: 'MAL-2026-1234',
          aliases: [],
          severity: 'critical',
          fixed: [],
          malicious: true,
          published: new Date('2026-11-20T00:00:00Z'),
        },
      ]);
      w = await World.create(route === 'seat' ? 'cos' : 'cok', {
        route,
        appTriggers: ['request', 'security-update'],
        files: { 'package-lock.json': '{}\n' },
        deployExtra: { ...WATCH_DEPLOY, ...PAGES },
        defence: { dependencyScanner: scanner, advisories: osv },
        startOptions: { ops: { auto: false, access: false, fetch: recordingFetch(sent) } },
      });

      const [r] = await w.svc.defence.watch();
      expect(r?.opened).toHaveLength(1);
      const key = r?.opened[0] ?? '';
      const item = await w.store.getWorkItemByKey(key);
      expect(item?.raise?.private ?? (await w.store.itemRef(key))).toBeTruthy();
      const opened = (await w.events()).find((e) => e.event === 'event.item_opened');
      expect(opened?.data).toMatchObject({ severity: 'critical', malicious: true, fixed: null });
      // The tracker item names the kind and severity only.
      expect(JSON.stringify(w.tracker.written)).not.toContain('event-stream');

      // One page: the client the rotate line, ours a count; a second watch run pages nothing more.
      const rotate = sent.filter((s) => s.body.kind === 'security.fix');
      expect(rotate.filter((s) => s.url.startsWith('https://client')).map((s) => String(s.body.text))).toEqual([
        expect.stringContaining('Rotate CI secrets'),
      ]);
      expect(rotate.filter((s) => s.url.startsWith('https://ours')).map((s) => s.body)).toEqual([
        { kind: 'security.fix', count: 1 },
      ]);
      w.clock.advance(86_400_000);
      await w.svc.defence.watch();
      await w.svc.ops.tick();
      expect(sent.filter((s) => s.body.kind === 'security.fix')).toHaveLength(2);

      // The fix run (fast lane) gets no exception; every run of the app goes without test credentials.
      await w.tick();
      const runs = (await w.store.listRuns({ limit: 20 })).filter((x) => x.trigger === 'security-update');
      expect(runs.length).toBeGreaterThan(0);
      for (const run of runs) {
        expect(run.startClass).toBe('security');
        expect(await w.store.cooldownVersion(run.id)).toBeNull();
      }
      expect(w.log.lines.some((l) => l.includes('run.test_credentials_withheld'))).toBe(true);
      // The guard's deny list names the flagged version (the lockfile check refuses it).
      const guard = await maliciousRunGuard(w.svc.ctx, 'my-app');
      expect(guard).toMatchObject({ testCredentials: false, deny: [{ package: 'event-stream', version: '3.3.6' }] });
    }, 120_000);
  }
});

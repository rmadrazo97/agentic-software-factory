// v0.8 agentic defence scenario (cn), plan-v0.8-security §6 (cf); inv-85, inv-86, decisions 76,
// 82: a `critical` watch run is claimed before an older person-accepted run, and the app's fourth
// watch run that day waits. The sandbox's user files except exactly the reviewed fixed version
// (pnpm, asserted as config); a lockfile resolving a version too new fails the post-install check.
// The pull request shows the version's publish time and `would auto-merge: no (cooldown-exception)`.
// The client gets one `security.fix` page, we a count, and the digest the hours from first seen.
// On fakes (scanner, OSV, registry); both routes.
import type { DepRow } from '@asf/seams';
import { FakeAdvisorySource, FakeDependencyScanner } from '@asf/seams/fakes';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { dropTemplates, hasDatabase } from './support/db.js';
import { PAGES, recordingFetch, WATCH_DEPLOY } from './support/defence.js';
import { BOTH_ROUTES } from './support/repo.js';
import { World } from './support/world.js';

const DAY = 86_400_000;
const sri = (e: string) => `sha512-${Buffer.from(e).toString('base64')}`;
const pnpmLock = (entries: string[]) => `lockfileVersion: '9.0'

packages:
${entries.map((e) => `  '${e}':\n    resolution: {integrity: ${sri(e)}}`).join('\n')}
`;
const npm = (name: string, version: string): DepRow => ({ ecosystem: 'npm', name, version, publicRegistry: true });
const hit = (id: string, severity: 'critical' | 'high', fixed: string) => ({
  id,
  aliases: [],
  severity,
  fixed: [{ version: fixed, reviewed: true }],
  malicious: false,
  published: new Date('2026-11-25T00:00:00Z'),
});

describe.skipIf(!hasDatabase)('(cn) the security fast lane', () => {
  let w: World;
  afterEach(async () => w?.close());
  afterAll(dropTemplates);

  for (const route of BOTH_ROUTES) {
    it(`claimed first, the cap, the one excepted version, the check, the PR and the page (${route})`, async () => {
      const sent: { url: string; body: Record<string, unknown> }[] = [];
      const scanner = new FakeDependencyScanner();
      const osv = new FakeAdvisorySource();
      const rows = [npm('lodash', '4.17.20'), npm('alpha', '1.0.0'), npm('beta', '1.0.0'), npm('gamma', '1.0.0')];
      scanner.setRows('pnpm-lock.yaml', rows);
      osv.setHits(rows[0] as DepRow, [hit('GHSA-35jh-r3h4-6jhm', 'critical', '4.17.21')]);
      osv.setHits(rows[1] as DepRow, [hit('GHSA-2222-3333-4444', 'high', '1.0.1')]);
      osv.setHits(rows[2] as DepRow, [hit('GHSA-2222-3333-5555', 'high', '1.0.1')]);
      osv.setHits(rows[3] as DepRow, [hit('GHSA-2222-3333-6666', 'high', '1.0.1')]);
      const now = Date.now();
      const registry = {
        // The named fix is 2 days old (needs the exception); everything else is old, but `alpha@9.9.9`.
        publishedAt: async (_m: string, name: string, version: string) =>
          name === 'lodash' && version === '4.17.21'
            ? new Date(now - 2 * DAY)
            : name === 'alpha' && version === '9.9.9'
              ? new Date(now - DAY)
              : new Date(now - 400 * DAY),
      };
      w = await World.create(route === 'seat' ? 'cns' : 'cnk', {
        route,
        appTriggers: ['request', 'security-update'],
        files: { 'pnpm-lock.yaml': pnpmLock(['lodash@4.17.20', 'alpha@1.0.0', 'beta@1.0.0', 'gamma@1.0.0']) },
        deployExtra: { ...WATCH_DEPLOY, ...PAGES },
        defence: { dependencyScanner: scanner, advisories: osv, registry },
        startOptions: { ops: { auto: false, access: false, fetch: recordingFetch(sent) } },
      });

      // An older person-accepted run waits in the queue.
      const older = await w.accepted('Add a --csv-header flag');
      const [r] = await w.svc.defence.watch();
      expect(r?.opened).toHaveLength(4);
      // Decision 78: three watch runs per app and day; the fourth waits.
      expect(r).toMatchObject({ started: 3, waiting: 1 });
      const lodashKey = r?.opened[0] ?? '';
      const lodashRun = (await w.item(lodashKey)).run?.id ?? '';
      expect((await w.store.getRun(lodashRun))?.startClass).toBe('security');

      // inv-85: the critical run is claimed before the older person-accepted one.
      const before = (await w.store.listLog({ limit: 1000 })).at(-1)?.id ?? 0;
      await w.tick();
      const claims = (await w.store.listLog({ afterId: before, limit: 1000 })).filter((e) => e.event === 'run.claimed');
      expect(claims[0]?.runId).toBe(lodashRun);
      expect(claims.map((c) => c.runId)).not.toContain(older.runId);

      // inv-86: one version excepted, set before the files named it; the files name only it.
      expect(await w.store.cooldownVersion(lodashRun)).toBe('4.17.21');
      const files = w.sandbox.pmFiles.filter((p) => p.runId === lodashRun).map((p) => p.files['.npmrc'] ?? '');
      expect(files.length).toBeGreaterThan(0);
      for (const npmrc of files) {
        expect(npmrc).toContain('minimum-release-age-exclude[]=lodash@4.17.21');
        expect(npmrc.match(/minimum-release-age-exclude/g)).toHaveLength(1);
        expect(npmrc).toContain('ignore-scripts=true');
      }
      // Its pull request shows the version's publish time and why it will not auto-merge.
      const pr = await w.pr(lodashKey);
      const prBody = w.forge.prText(w.repo, pr.number).body;
      expect(prBody).toContain('lodash@4.17.21');
      expect(prBody).toContain('cooldown-exception');

      // The client gets one `security.fix` page; ours a count.
      await w.svc.ops.tick();
      const fix = sent.filter((s) => s.body.kind === 'security.fix');
      expect(fix.filter((s) => s.url.startsWith('https://client')).map((s) => String(s.body.text))).toEqual([
        expect.stringContaining(lodashKey),
      ]);
      expect(fix.filter((s) => s.url.startsWith('https://ours')).map((s) => s.body)).toEqual([
        { kind: 'security.fix', count: 1 },
      ]);
      // The digest: hours from first seen to the fix pull request.
      const digest = await w.client.digest({});
      expect(digest.security?.medianHoursToPr).not.toBeNull();
      expect(digest.security?.advisories).toBe(4);

      // A lockfile resolving a version too new (no exception for it) fails the post-install check.
      w.sandbox.plantAfterNextEdit({
        'pnpm-lock.yaml': pnpmLock(['lodash@4.17.20', 'alpha@9.9.9', 'beta@1.0.0', 'gamma@1.0.0']),
      });
      await w.tick();
      const refused = (await w.events()).filter((e) => e.event === 'publish.refused');
      expect(refused.map((e) => (e.data as { check: string }).check)).toContain('lockfile-check');
    }, 120_000);
  }
});

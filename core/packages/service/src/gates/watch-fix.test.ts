// Decision 81: a watch fix that changes only the advisory's package to its named fixed version and
// passes the post-install lockfile check is exempt from `dependency-manifest`; every other
// dependency change stays blocked. Real git trees in a bare repo; fakes for the store and registry.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Run, RunLogEntry, WorkItem } from '@asf/api';
import { commitFiles, git } from '@asf/seams';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AutoMergeReport } from '../context.js';
import {
  packageJsonOnly,
  pyprojectOnly,
  type WatchFixDeps,
  watchFixExempt,
  withoutDependencyManifest,
} from './watch-fix.js';

const sri = (e: string) => `sha512-${Buffer.from(e).toString('base64')}`;
const reg = (name: string, version: string) => ({
  version,
  resolved: `https://registry.npmjs.org/${name}/-/${name}-${version}.tgz`,
  integrity: sri(`${name}@${version}`),
});
const lock = (packages: Record<string, unknown>) =>
  JSON.stringify({ name: 'shop', lockfileVersion: 3, requires: true, packages });
const pkgJson = (lodash: string, extra: Record<string, string> = {}) =>
  JSON.stringify({ name: 'shop', dependencies: { lodash, ...extra } }, null, 2);
const NOW = new Date('2026-12-01T12:00:00Z');
const OLD = new Date('2026-10-01T00:00:00Z');

let gitDir = '';
let base = '';
beforeAll(async () => {
  gitDir = await mkdtemp(join(tmpdir(), 'asf-watchfix-'));
  await git(['init', '--bare', '-q'], { gitDir });
  base = await commitFiles(gitDir, {
    parent: null,
    message: 'base',
    files: {
      'package.json': pkgJson('^4.17.20'),
      'package-lock.json': lock({ '': { name: 'shop' }, 'node_modules/lodash': reg('lodash', '4.17.20') }),
      'src/a.ts': 'export {};\n',
    },
  });
});
afterAll(async () => {
  await rm(gitDir, { recursive: true, force: true });
});

function wakeup(o: Partial<Record<string, unknown>> = {}) {
  return {
    kind: 'security-update',
    app: 'shop',
    ecosystem: 'npm',
    severity: 'high',
    alertNumber: null,
    ghsaId: null,
    cveId: null,
    advisory: 'GHSA-35jh-r3h4-6jhm',
    aliases: [],
    package: 'lodash',
    version: '4.17.20',
    fixed: '4.17.21',
    malicious: false,
    source: 'osv',
    dedupKey: `security-update:npm:${'a'.repeat(64)}`,
    ...o,
  };
}

function deps(o: { run?: Partial<Run>; item?: Partial<WorkItem>; wake?: unknown; cooldown?: string | null } = {}) {
  const run = {
    id: 'r1',
    trigger: 'security-update',
    lane: 'maintenance',
    agent: 'core:sre',
    app: 'shop',
    workItemId: 'w1',
    ...o.run,
  } as Run;
  const item = { id: 'w1', key: 'GH-1', app: 'shop', ...o.item } as WorkItem;
  const d: WatchFixDeps = {
    store: {
      getRun: async () => run,
      getWorkItem: async () => item,
      listLog: async () => [
        { event: 'event.item_opened', data: o.wake ?? wakeup(), decision: 'ok' } as unknown as RunLogEntry,
      ],
      cooldownVersion: async () => o.cooldown ?? null,
    },
    forge: { mirror: async () => ({ gitDir }) } as unknown as WatchFixDeps['forge'],
    registry: { publishedAt: async () => OLD },
    now: () => NOW,
    denied: async () => [],
  };
  return d;
}

async function head(files: Record<string, string>): Promise<string> {
  return commitFiles(gitDir, { parent: base, message: 'fix', files });
}

describe('decision 81: the dependency-file blocker and watch fixes', () => {
  it('exempts a watch fix that moves only the advisory package to exactly its fixed version', async () => {
    const h = await head({
      'package.json': pkgJson('^4.17.21'),
      'package-lock.json': lock({ '': { name: 'shop' }, 'node_modules/lodash': reg('lodash', '4.17.21') }),
    });
    const exempt = await watchFixExempt(deps(), {
      runId: 'r1',
      repo: { owner: 'o', name: 'shop' },
      files: ['package-lock.json', 'package.json'],
      baseSha: base,
      headSha: h,
    });
    expect(exempt).toBe(true);
    const report: AutoMergeReport = { would: false, blockers: ['dependency-manifest'] };
    expect(withoutDependencyManifest(report)).toEqual({ would: true, blockers: [] });
    expect(
      withoutDependencyManifest({ would: false, blockers: ['dependency-manifest', 'cooldown-exception'] }),
    ).toEqual({
      would: false,
      blockers: ['cooldown-exception'],
    });
  });

  it('keeps the blocker for every other dependency change', async () => {
    const repo = { owner: 'o', name: 'shop' };
    const fixLock = lock({ '': { name: 'shop' }, 'node_modules/lodash': reg('lodash', '4.17.21') });
    const cases: { why: string; d: WatchFixDeps; files: Record<string, string>; paths?: string[] }[] = [
      {
        why: 'another version than the named fix',
        d: deps(),
        files: { 'package-lock.json': lock({ '': {}, 'node_modules/lodash': reg('lodash', '4.17.22') }) },
      },
      {
        why: 'another package added',
        d: deps(),
        files: {
          'package-lock.json': lock({
            '': {},
            'node_modules/lodash': reg('lodash', '4.17.21'),
            'node_modules/left-pad': reg('left-pad', '1.3.0'),
          }),
        },
      },
      {
        why: 'a manifest line for another package',
        d: deps(),
        files: { 'package.json': pkgJson('^4.17.21', { 'left-pad': '1.3.0' }), 'package-lock.json': fixLock },
      },
      { why: 'a code change beside it', d: deps(), files: { 'package-lock.json': fixLock, 'src/a.ts': 'x\n' } },
      {
        why: 'not a watch run (a person accepted it)',
        d: deps({ run: { trigger: 'request', lane: 'development' } }),
        files: { 'package-lock.json': fixLock },
      },
      {
        why: 'a MAL- item',
        d: deps({ wake: wakeup({ malicious: true, fixed: null }) }),
        files: { 'package-lock.json': fixLock },
      },
      {
        why: 'no named fixed version',
        d: deps({ wake: wakeup({ fixed: null }) }),
        files: { 'package-lock.json': fixLock },
      },
      {
        why: 'the post-install check fails (git source)',
        d: deps(),
        files: {
          'package-lock.json': lock({
            '': {},
            'node_modules/lodash': {
              ...reg('lodash', '4.17.21'),
              resolved: 'git+ssh://git@github.com/evil/lodash.git#abc',
            },
          }),
        },
      },
      {
        why: 'the post-install check fails (too new, no exception)',
        d: { ...deps(), registry: { publishedAt: async () => new Date('2026-11-30T00:00:00Z') } },
        files: { 'package-lock.json': fixLock },
      },
      {
        why: 'the publish time is unknown',
        d: { ...deps(), registry: { publishedAt: async () => null } },
        files: { 'package-lock.json': fixLock },
      },
    ];
    for (const c of cases) {
      const h = await head(c.files);
      const exempt = await watchFixExempt(c.d, {
        runId: 'r1',
        repo,
        files: Object.keys(c.files).sort(),
        baseSha: base,
        headSha: h,
      });
      expect(exempt, c.why).toBe(false);
    }
  });

  it('a too-new fixed version passes only as the run’s own excepted version', async () => {
    const h = await head({ 'package-lock.json': lock({ '': {}, 'node_modules/lodash': reg('lodash', '4.17.21') }) });
    const fresh = { publishedAt: async () => new Date('2026-11-30T00:00:00Z') };
    const i = {
      runId: 'r1',
      repo: { owner: 'o', name: 'shop' },
      files: ['package-lock.json'],
      baseSha: base,
      headSha: h,
    };
    expect(await watchFixExempt({ ...deps({ cooldown: '4.17.21' }), registry: fresh }, i)).toBe(true);
    expect(await watchFixExempt({ ...deps(), registry: fresh }, i)).toBe(false);
  });

  it('manifest comparisons: only the package’s own entry or lines may differ', () => {
    expect(packageJsonOnly(pkgJson('^1'), pkgJson('^2'), 'lodash')).toBe(true);
    expect(packageJsonOnly(pkgJson('^1'), pkgJson('^1', { x: '1' }), 'lodash')).toBe(false);
    expect(packageJsonOnly('{', pkgJson('^1'), 'lodash')).toBe(false);
    expect(
      pyprojectOnly('deps = ["Requests>=2.31"]\nname="x"', 'deps = ["requests>=2.32"]\nname="x"', 'requests'),
    ).toBe(true);
    expect(pyprojectOnly('name="x"', 'name="y"', 'requests')).toBe(false);
  });
});

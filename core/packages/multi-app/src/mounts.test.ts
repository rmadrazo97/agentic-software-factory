// MAP-1 as the plan words its test: what lands in the step folder (the own checkout plus every
// reader mount) holds the run's own apps and the apps that list them, and nothing else.
import type { Repo } from '@asf/api';
import { describe, expect, it } from 'vitest';
import { repoKey } from './apps.js';
import type { MapConfig } from './contract.js';
import { type MountPlan, ownCheckoutIncludes, planMounts, readerEntryPath } from './mounts.js';
import { API, CONTROL, exampleConfig, MOBILE, makeConfig, PLATFORM } from './testing/fixtures.js';

/** Every file of every repo, as a mirror would list them at the protected head. */
const TREES: Record<string, string[]> = {
  [repoKey(CONTROL)]: [
    'AGENTS.md',
    'context/glossary.md',
    '.factory/factory.yaml',
    '.claude/settings.json',
    'CLAUDE.md',
    'keys/deploy.pem',
  ],
  [repoKey(PLATFORM)]: [
    'package.json',
    'pnpm-lock.yaml',
    'apps/web/src/page.tsx',
    'apps/web/AGENTS.md',
    'apps/web/.env.local',
    'apps/admin/src/secret-admin.tsx',
    'apps/admin/AGENTS.md',
  ],
  [repoKey(API)]: [
    'openapi.yaml',
    'src/server.ts',
    'AGENTS.md',
    '.mcp.json',
    '.claude/commands/x.md',
    'sub/.git/config',
    'legacy/billing/rates.ts',
    'tools/dev/devcontainer.json',
  ],
  [repoKey(MOBILE)]: ['App.tsx', 'AGENTS.md'],
};

/** The step folder a run on `runApps` would see: `worktree/...` and `readers/<app>/...`. */
function stepView(config: MapConfig, runApps: string[]): { plan: Extract<MountPlan, { ok: true }>; files: string[] } {
  const plan = planMounts(config, runApps);
  if (!plan.ok) throw new Error(`refused: ${plan.reason}`);
  const files: string[] = [];
  for (const p of TREES[repoKey(plan.repo)] ?? [])
    if (ownCheckoutIncludes(config, plan, p)) files.push(`worktree/${p}`);
  for (const m of plan.readers) {
    for (const p of TREES[repoKey(m.repo)] ?? []) {
      const dest = readerEntryPath(config, m, p);
      if (dest !== null) files.push(dest);
    }
  }
  return { plan, files: files.sort() };
}

describe('MAP-1: the step folder of a run', () => {
  const config = exampleConfig();

  it('web (a monorepo app read by nobody) sees its app, the shared root files, api and shared context', () => {
    const { plan, files } = stepView(config, ['web']);
    expect(plan.inPlace).toEqual([]);
    expect(plan.readers.map((r) => [r.app, r.dest, r.fromCwd, r.ref])).toEqual([
      ['api', 'readers/api', '../readers/api', 'protected-head'],
      ['shared', 'readers/shared', '../readers/shared', 'protected-head'],
    ]);
    expect(files).toEqual([
      'readers/api/AGENTS.md',
      'readers/api/openapi.yaml',
      'readers/api/src/server.ts',
      'readers/api/tools/dev/devcontainer.json',
      'readers/shared/.factory/factory.yaml',
      'readers/shared/AGENTS.md',
      'readers/shared/context/glossary.md',
      'worktree/apps/web/AGENTS.md',
      'worktree/apps/web/src/page.tsx',
      'worktree/package.json',
      'worktree/pnpm-lock.yaml',
    ]);
  });

  it('admin, in the same repo, never sees web, and web never sees admin', () => {
    expect(stepView(config, ['admin']).files.some((f) => f.includes('apps/web'))).toBe(false);
    expect(stepView(config, ['web']).files.some((f) => f.includes('apps/admin'))).toBe(false);
  });

  it('api is read by web and mobile only: admin and api itself mount no api reader', () => {
    expect(stepView(config, ['admin']).plan.readers.map((r) => r.app)).toEqual(['shared']);
    expect(stepView(config, ['api']).plan.readers.map((r) => r.app)).toEqual(['shared']);
    expect(stepView(config, ['mobile']).plan.readers.map((r) => r.app)).toEqual(['api', 'shared']);
  });

  it('a reader mount drops denied paths, harness configs, instruction files of harnesses and nested .git', () => {
    const files = stepView(config, ['mobile']).files;
    for (const bad of ['.mcp.json', '.claude', 'CLAUDE.md', 'sub/.git', 'legacy/billing', 'deploy.pem']) {
      expect(files.filter((f) => f.startsWith('readers/') && f.includes(bad))).toEqual([]);
    }
  });

  it('the own checkout drops denied paths too', () => {
    expect(stepView(config, ['web']).files).not.toContain('worktree/apps/web/.env.local');
  });

  it('a same-repo app that grants the read stays in place in the checkout', () => {
    const c = exampleConfig({
      policyApps: { ...exampleConfig().policy.apps, admin: { triggers: ['request'], readers: ['web'] } },
    });
    const { plan, files } = stepView(c, ['web']);
    expect(plan.inPlace).toEqual(['admin']);
    expect(files).toContain('worktree/apps/admin/src/secret-admin.tsx');
    expect(stepView(c, ['admin']).files.some((f) => f.includes('apps/web'))).toBe(false);
  });

  it('a reader at a repo root does not carry a deeper app it holds', () => {
    const c = makeConfig({
      apps: { root: { repo: PLATFORM }, web: { repo: PLATFORM, path: 'apps/web' }, mobile: { repo: MOBILE } },
      policyApps: {
        root: { triggers: [], readers: ['mobile'] },
        web: { triggers: [] },
        mobile: { triggers: [] },
      },
    });
    const files = stepView(c, ['mobile']).files;
    expect(files).toContain('readers/root/package.json');
    expect(files).toContain('readers/root/apps/admin/AGENTS.md');
    expect(files.some((f) => f.startsWith('readers/root/apps/web'))).toBe(false);
  });

  it('refuses an unknown app, apps in two repos, and too many reader mounts', () => {
    expect(planMounts(config, ['nope'])).toMatchObject({ ok: false, check: 'cross-app-plan', reason: 'unknown-app' });
    expect(planMounts(config, ['web', 'api'])).toMatchObject({
      ok: false,
      check: 'cross-app-plan',
      reason: 'split-repo',
    });
    const many: MapConfig['apps'] = { run: { repo: API } };
    const gates: MapConfig['policy']['apps'] = { run: { triggers: [] } };
    for (let i = 0; i < 9; i++) {
      many[`r${i}`] = { repo: { owner: 'acme', name: `r${i}` } as Repo };
      gates[`r${i}`] = { triggers: [], readers: ['*'] };
    }
    expect(planMounts(makeConfig({ apps: many, policyApps: gates }), ['run'])).toMatchObject({
      ok: false,
      check: 'reader-unavailable',
      reason: 'over-cap',
    });
  });
});

describe('inv-X-1: fields absent, the checkout is what it was', () => {
  it('one app, no path, no readers: every non-denied path, no mount', () => {
    const c = makeConfig({ apps: { app: { repo: API } }, deny: ['legacy/billing/**'] });
    const { plan, files } = stepView(c, ['app']);
    expect(plan.readers).toEqual([]);
    expect(plan.inPlace).toEqual([]);
    expect(files).toEqual(
      (TREES[repoKey(API)] ?? [])
        .filter((p) => !p.startsWith('legacy/billing/'))
        .map((p) => `worktree/${p}`)
        .sort(),
    );
  });

  it('several apps in several repos, no path, no readers: each sees its own repo only', () => {
    const c = makeConfig({
      apps: { api: { repo: API }, mobile: { repo: MOBILE } },
      policyApps: { api: { triggers: ['request'] }, mobile: { triggers: ['request'] } },
    });
    expect(stepView(c, ['mobile']).files).toEqual(['worktree/AGENTS.md', 'worktree/App.tsx']);
  });
});

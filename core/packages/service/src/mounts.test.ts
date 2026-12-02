// v1.x MAP (wave 2 wiring): inv-MAP-1 and the write scope as the service reads them, through
// `mounts.ts`, the service's one door to `@asf/multi-app`. Off (no MAP field): every function is a
// pass-through (inv-X-1). On: the app view, `outside-app`, reader mounts, the app-relative tier and
// the start-up check (inv-X-4).
import type { EffectiveConfig, Repo } from '@asf/api';
import { contextReviewScope, matchAny, outsideContextReviewScope } from '@asf/api';
import { describe, expect, it } from 'vitest';
import { chooseTier, type TierInput } from './gates/tier.js';
import {
  appExclusion,
  appRelativeFiles,
  appTier,
  contextReviewScopeOf,
  denyFor,
  loadMap,
  mapConfigProblems,
  mapOn,
  outsideAppPaths,
  READER_MOUNT_CAPS,
  readerEntry,
  readerMountsOf,
} from './mounts.js';
import { effectiveConfig } from './review/testing/context.js';

// Apply loads the module for a MAP version (inv-X-2); these tests call the door directly.
await loadMap();

const MONO: Repo = { owner: 'acme', name: 'platform' };
const SHARED: Repo = { owner: 'acme', name: 'shared' };

/** v0.8's fixture: one app at its repo's root, no MAP field. */
const OFF = effectiveConfig(MONO, 'a'.repeat(40));

/** Two apps of one monorepo, a third that grants web the read, and an app in another repo. */
function on(over: { readers?: Record<string, string[]>; extra?: Record<string, Repo> } = {}): EffectiveConfig {
  const c = effectiveConfig(MONO, 'a'.repeat(40), {
    areas: [{ apps: ['web'], paths: ['src/payments/**'], maxTier: 'full-review' }],
  });
  const readers = over.readers ?? { docs: ['web'], shared: ['*'] };
  const apps: EffectiveConfig['apps'] = {
    web: { repo: MONO, path: 'apps/web' },
    admin: { repo: MONO, path: 'apps/admin' },
    docs: { repo: MONO, path: 'apps/docs' },
    shared: { repo: SHARED },
  };
  for (const [name, repo] of Object.entries(over.extra ?? {})) apps[name] = { repo };
  const policyApps: EffectiveConfig['policy']['apps'] = {};
  for (const name of Object.keys(apps)) {
    policyApps[name] = { triggers: ['request'], ...(readers[name] ? { readers: readers[name] } : {}) };
  }
  return { ...c, apps, policy: { ...c.policy, apps: policyApps } };
}

const tierInput = (config: EffectiveConfig, files: string[], app = 'web'): TierInput => ({
  app,
  pr: { files, additions: 3, deletions: 0 },
  checks: [
    { name: 'ci', status: 'success' },
    { name: 'factory/verify', status: 'success' },
  ],
  config,
  diffTruncated: false,
});

describe('MAP off (inv-X-1): every function passes through', () => {
  it('no view, no outside-app hit, no reader, the service tier unchanged, no problem', () => {
    expect(mapOn(OFF)).toBe(false);
    expect(appExclusion(OFF, MONO, ['my-app'])).toBeNull();
    expect(outsideAppPaths(OFF, MONO, ['my-app'], ['FAKE_CLAUDE.md', 'apps/admin/x.ts'])).toEqual([]);
    expect(readerMountsOf(OFF, ['my-app'])).toEqual({ ok: true, mounts: [] });
    const files = ['src/payments/a.ts'];
    expect(appRelativeFiles(OFF, 'my-app', files)).toBe(files);
    const i = tierInput(OFF, ['README.md'], 'my-app');
    expect(appTier(i, chooseTier)).toEqual(chooseTier(i));
    expect(mapConfigProblems(OFF)).toEqual([]);
    expect(contextReviewScopeOf(OFF, MONO)).toEqual(['AGENTS.md', '**/AGENTS.md', 'context/**/*.md']);
  });
});

describe('MAP-1: the app view of a run', () => {
  const c = on();
  const view = appExclusion(c, MONO, ['web']);

  it.each([
    ['apps/web/src/a.ts', false],
    ['apps/docs/guide.md', false], // docs grants web the read
    ['README.md', false], // under no root: every app of the repo reads it
    ['package.json', false],
    ['apps/admin/src/admin.ts', true],
    ['apps/admin/.claude/settings.json', true],
    ['apps/web/../admin/x', true], // not a safe path: nobody's
  ])('%s left out: %s', (path, out) => expect(view?.(path)).toBe(out));

  it('without the grant docs is left out too; a wildcard grant reads it', () => {
    expect(appExclusion(on({ readers: {} }), MONO, ['web'])?.('apps/docs/guide.md')).toBe(true);
    expect(appExclusion(on({ readers: { docs: ['*'] } }), MONO, ['web'])?.('apps/docs/guide.md')).toBe(false);
  });

  it('an app not listed yet (onboarding) sees the unowned files and grants only', () => {
    const v = appExclusion(c, MONO, ['new-app']);
    expect(v?.('README.md')).toBe(false);
    expect(v?.('apps/web/src/a.ts')).toBe(true);
    expect(v?.('apps/new/src/a.ts')).toBe(false);
  });

  it('a repo with no listed app has no view', () => {
    expect(appExclusion(c, { owner: 'acme', name: 'other' }, ['web'])).toBeNull();
  });
});

describe('dataBoundaries.deny with app roots (fix round, security review w23 finding 1)', () => {
  const withDeny = (deny: string[]): EffectiveConfig => {
    const c = on();
    return { ...c, policy: { ...c.policy, deny } };
  };

  it('MAP off: the list as written, nothing added', () => {
    const off = { ...OFF, policy: { ...OFF.policy, deny: ['config/secrets/**', '*.pem'] } };
    expect(denyFor(off, MONO)).toEqual(['config/secrets/**', '*.pem']);
  });

  it('each entry as written and under every app root of the repo; a bare name needs no copy', () => {
    const c = withDeny(['config/secrets/**', './private/keys/', '*.pem']);
    expect(denyFor(c, MONO)).toEqual([
      'config/secrets/**',
      './private/keys/',
      '*.pem',
      'apps/admin/config/secrets/**',
      'apps/docs/config/secrets/**',
      'apps/web/config/secrets/**',
      'apps/admin/private/keys',
      'apps/docs/private/keys',
      'apps/web/private/keys',
    ]);
    // Another repo reads its own roots only (shared has none but the repo root).
    expect(denyFor(c, SHARED)).toEqual(['config/secrets/**', './private/keys/', '*.pem']);
  });

  it('the app view and the deny list together: web never sees its own app-relative secrets', () => {
    const c = withDeny(['config/secrets/**']);
    const deny = denyFor(c, MONO);
    const seen = (p: string) => !matchAny(deny, p) && !appExclusion(c, MONO, ['web'])?.(p);
    expect(seen('apps/web/config/secrets/prod.env')).toBe(false);
    expect(seen('config/secrets/root.env')).toBe(false); // the repo-relative reading still holds
    expect(seen('apps/web/config/app.yaml')).toBe(true);
  });

  it('a reader mount of an app with a root drops the app-relative deny entries', () => {
    const UI: Repo = { owner: 'acme', name: 'ui' };
    const base = on({ readers: { ui: ['web'] }, extra: { ui: UI } });
    const c: EffectiveConfig = {
      ...base,
      apps: { ...base.apps, ui: { repo: UI, path: 'packages/ui' } },
      policy: { ...base.policy, deny: ['config/secrets/**'] },
    };
    const plan = readerMountsOf(c, ['web']);
    if (!plan.ok) throw new Error('plan');
    const mount = plan.mounts.find((m) => m.app === 'ui');
    if (!mount) throw new Error('mount');
    expect(readerEntry(c, mount, 'packages/ui/config/secrets/prod.env')).toBeNull();
    expect(readerEntry(c, mount, 'packages/ui/config/app.yaml')).toBe('config/app.yaml');
  });
});

describe('outside-app (the write scope)', () => {
  const c = on();
  it('a change under another root, or under no root, is outside; the own root is not', () => {
    expect(
      outsideAppPaths(c, MONO, ['web'], ['apps/web/a.ts', 'apps/admin/b.ts', 'apps/docs/c.md', 'package.json']),
    ).toEqual(['apps/admin/b.ts', 'apps/docs/c.md', 'package.json']);
  });
  it('an onboarding run (its app not listed) may write unowned paths, never a listed root', () => {
    expect(outsideAppPaths(c, MONO, ['new-app'], ['apps/new/AGENTS.md', 'apps/web/AGENTS.md'])).toEqual([
      'apps/web/AGENTS.md',
    ]);
  });
});

describe('reader mounts (MAP-1, other repos)', () => {
  it('an app of another repo granting the read is one mount at its protected head', () => {
    const r = readerMountsOf(on(), ['web']);
    expect(r).toMatchObject({ ok: true, mounts: [{ app: 'shared', dest: 'readers/shared', ref: 'protected-head' }] });
  });

  it('no grant, no mount; an unlisted app (onboarding) reads no other repo', () => {
    expect(readerMountsOf(on({ readers: {} }), ['web'])).toEqual({ ok: true, mounts: [] });
    expect(readerMountsOf(on(), ['new-app'])).toEqual({ ok: true, mounts: [] });
  });

  it('over the reader cap is reader-unavailable', () => {
    const extra: Record<string, Repo> = {};
    const readers: Record<string, string[]> = {};
    for (let n = 0; n <= READER_MOUNT_CAPS.maxReaders; n += 1) {
      extra[`lib${n}`] = { owner: 'acme', name: `lib${n}` };
      readers[`lib${n}`] = ['web'];
    }
    expect(readerMountsOf(on({ readers, extra }), ['web'])).toEqual({ ok: false, check: 'reader-unavailable' });
  });

  it('a reader mount holds the app root less deny, harness configs and instruction overlays', () => {
    const c = on();
    const plan = readerMountsOf(c, ['web']);
    if (!plan.ok) throw new Error('plan');
    const mount = plan.mounts[0];
    if (!mount) throw new Error('mount');
    expect(readerEntry(c, mount, 'AGENTS.md')).toBe('AGENTS.md');
    expect(readerEntry(c, mount, 'context/glossary.md')).toBe('context/glossary.md');
    expect(readerEntry(c, mount, '.claude/settings.json')).toBeNull();
    expect(readerEntry(c, mount, 'CLAUDE.md')).toBeNull();
    expect(readerEntry(c, mount, '.env')).toBeNull(); // dataBoundaries.deny
    expect(readerEntry(c, mount, '.git/config')).toBeNull();
  });
});

describe('the tier with app roots (E-MAP-a: each pull request under its own tier)', () => {
  const c = on();
  it('an area path is matched relative to the app root', () => {
    expect(appTier(tierInput(c, ['apps/web/src/payments/a.ts']), chooseTier)).toMatchObject({
      tier: 'full-review',
      reasons: expect.arrayContaining(['area-cap']),
    });
    expect(appTier(tierInput(c, ['apps/web/docs/a.md']), chooseTier).tier).toBe('approve-merge');
    expect(appRelativeFiles(c, 'web', ['apps/web/src/a.ts', 'apps/admin/b.ts'])).toEqual(['src/a.ts']);
  });

  it('a file outside the app (another root or none) is full review', () => {
    expect(appTier(tierInput(c, ['apps/web/a.md', 'apps/admin/b.ts']), chooseTier).tier).toBe('full-review');
    expect(appTier(tierInput(c, ['apps/web/a.md', 'package.json']), chooseTier).tier).toBe('full-review');
  });
});

describe('context-review scope joins app roots', () => {
  it('each app root of the repo adds its context folder; other context folders stay out', () => {
    const scope = contextReviewScopeOf(on(), MONO);
    expect(scope).toEqual(expect.arrayContaining(['apps/web/context/**/*.md', 'apps/admin/context/**/*.md']));
    const roots = ['apps/web', ''];
    expect(contextReviewScope(roots)).toContain('apps/web/context/**/*.md');
    expect(outsideContextReviewScope('apps/web/context/a.md', roots)).toBe(false);
    expect(outsideContextReviewScope('context/a.md', roots)).toBe(false);
    expect(outsideContextReviewScope('src/context/a.md', roots)).toBe(true);
    expect(outsideContextReviewScope('apps/web/context/a.ts', roots)).toBe(true);
    expect(outsideContextReviewScope('apps/web/src/context/a.md', roots)).toBe(true);
  });
});

describe('inv-X-4: MAP on and misconfigured names itself', () => {
  it('two apps on one root, a bad root, a self-reader: one MAP line each', () => {
    const c = on();
    const bad: EffectiveConfig = {
      ...c,
      apps: { ...c.apps, admin: { repo: MONO, path: 'apps/web' }, docs: { repo: MONO, path: '../docs' } },
      policy: { ...c.policy, apps: { ...c.policy.apps, shared: { triggers: ['request'], readers: ['shared'] } } },
    };
    const lines = mapConfigProblems(bad);
    expect(lines).toEqual(
      expect.arrayContaining([
        'MAP: duplicate-root (app admin)',
        'MAP: duplicate-root (app web)',
        'MAP: bad-root (app docs)',
        'MAP: unknown-reader (app shared)',
      ]),
    );
    expect(lines.every((l) => l.startsWith('MAP: '))).toBe(true);
    expect(mapConfigProblems(on())).toEqual([]);
  });
});

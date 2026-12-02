// Write scope (`outside-app`) and the per-app tier (E-MAP-a's "each under its own tier").
import { describe, expect, it } from 'vitest';
import { filesOfApp, outsideAppHits } from './scope.js';
import { API, exampleConfig, GREEN, makeConfig, PLATFORM, stubChooseTier } from './testing/fixtures.js';
import { autoMergeCoversApps, chooseAppTier, stricter } from './tier.js';

describe('write scope: only the run apps’ roots', () => {
  const config = exampleConfig();
  it('refuses another app, a shared root file and an unsafe path', () => {
    expect(
      outsideAppHits(
        config,
        PLATFORM,
        ['web'],
        ['apps/web/src/a.ts', 'apps/admin/src/b.ts', 'pnpm-lock.yaml', 'apps/web/../admin/x', 'apps/webby/x'],
      ),
    ).toEqual(['apps/admin/src/b.ts', 'pnpm-lock.yaml', 'apps/web/../admin/x', 'apps/webby/x']);
  });

  it('a leg holding both apps of a repo may write both', () => {
    expect(outsideAppHits(config, PLATFORM, ['admin', 'web'], ['apps/web/a', 'apps/admin/b'])).toEqual([]);
  });

  it('inv-X-1: one app at the repo root owns every safe path', () => {
    expect(outsideAppHits(makeConfig(), API, ['app'], ['a', 'deep/b/c', '.github/x'])).toEqual([]);
  });

  it('gives an app its files relative to its root', () => {
    expect(filesOfApp(config, PLATFORM, 'web', ['apps/web/a.ts', 'apps/admin/b.ts', 'x'])).toEqual(['a.ts']);
    expect(filesOfApp(config, PLATFORM, 'ghost', ['apps/web/a.ts'])).toEqual([]);
  });
});

describe('per-app tier', () => {
  it('inv-X-1: one app at the repo root passes the input to the service’s function untouched', () => {
    const tier = stubChooseTier();
    const config = makeConfig();
    const input = {
      config,
      repo: API,
      runApps: ['app'],
      pr: { files: ['openapi.yaml', 'src/a.ts'], additions: 3, deletions: 1 },
      checks: GREEN,
      diffTruncated: false,
      route: 'direct',
    };
    const got = chooseAppTier(input, tier);
    expect(tier.calls).toEqual([
      {
        config,
        app: 'app',
        pr: input.pr,
        checks: GREEN,
        diffTruncated: false,
        route: 'direct',
      },
    ]);
    expect(got).toEqual({ tier: 'approve-merge', reasons: [] });
  });

  it('matches area paths relative to the app root', () => {
    const config = exampleConfig({
      areas: [{ apps: ['web'], paths: ['src/billing/**'], maxTier: 'full-review' }],
    });
    const tier = stubChooseTier();
    const base = { config, repo: PLATFORM, checks: GREEN, diffTruncated: false };
    expect(
      chooseAppTier(
        { ...base, runApps: ['web'], pr: { files: ['apps/web/src/billing/x.ts'], additions: 1, deletions: 0 } },
        tier,
      ),
    ).toEqual({ tier: 'full-review', reasons: ['area-cap'] });
    expect(tier.calls[0]?.pr?.files).toEqual(['src/billing/x.ts']);
    // The same relative path under another app is not capped by web's area.
    expect(
      chooseAppTier(
        { ...base, runApps: ['admin'], pr: { files: ['apps/admin/src/billing/x.ts'], additions: 1, deletions: 0 } },
        stubChooseTier(),
      ),
    ).toEqual({ tier: 'approve-merge', reasons: [] });
  });

  it('a leg over two apps takes the most reviewed answer', () => {
    const config = exampleConfig({ areas: [{ apps: ['admin'], paths: ['**'], maxTier: 'full-review' }] });
    const tier = stubChooseTier();
    const got = chooseAppTier(
      {
        config,
        repo: PLATFORM,
        runApps: ['web', 'admin'],
        pr: { files: ['apps/web/a.ts', 'apps/admin/b.ts'], additions: 2, deletions: 0 },
        checks: GREEN,
        diffTruncated: false,
      },
      tier,
    );
    expect(got).toEqual({ tier: 'full-review', reasons: ['area-cap'] });
    expect(tier.calls.map((c) => [c.app, c.pr?.files])).toEqual([
      ['admin', ['b.ts']],
      ['web', ['a.ts']],
    ]);
  });

  it('a file outside the run apps is full review, whatever the per-app answers', () => {
    const got = chooseAppTier(
      {
        config: exampleConfig(),
        repo: PLATFORM,
        runApps: ['web'],
        pr: { files: ['apps/web/a.ts', 'apps/admin/x.ts'], additions: 2, deletions: 0 },
        checks: GREEN,
        diffTruncated: false,
      },
      stubChooseTier(),
    );
    expect(got).toEqual({ tier: 'full-review', reasons: ['data-unavailable'] });
  });

  it('keeps the never-auto-merge list on repo paths', () => {
    const got = chooseAppTier(
      {
        config: exampleConfig(),
        repo: PLATFORM,
        runApps: ['web'],
        pr: { files: ['apps/web/.claude/settings.json'], additions: 1, deletions: 0 },
        checks: GREEN,
        diffTruncated: false,
      },
      stubChooseTier(),
    );
    expect(got.tier).toBe('full-review');
    expect(got.reasons).toContain('never-auto-merge-path');
  });

  it('no config, no pull request or no run app: the service’s fail-closed answers', () => {
    const base = { repo: PLATFORM, runApps: ['web'], checks: GREEN, diffTruncated: false };
    expect(chooseAppTier({ ...base, config: null, pr: null }, stubChooseTier())).toEqual({
      tier: 'full-review',
      reasons: ['no-policy'],
    });
    expect(chooseAppTier({ ...base, config: exampleConfig(), pr: null }, stubChooseTier()).reasons).toContain(
      'data-unavailable',
    );
    expect(chooseAppTier({ ...base, runApps: [], config: exampleConfig(), pr: null }, stubChooseTier())).toEqual({
      tier: 'full-review',
      reasons: ['data-unavailable'],
    });
  });

  it('stricter: full review wins with the union of reasons, in the service’s order', () => {
    expect(
      stricter([
        { tier: 'approve-merge', reasons: [] },
        { tier: 'full-review', reasons: ['area-cap'] },
        { tier: 'full-review', reasons: ['no-checks', 'area-cap'] },
      ]),
    ).toEqual({ tier: 'full-review', reasons: ['no-checks', 'area-cap'] });
    expect(stricter([])).toEqual({ tier: 'full-review', reasons: ['no-policy'] });
  });
});

describe('autoMerge.apps (report-only)', () => {
  const am = { apps: ['web'], paths: ['docs/**'], maxLines: 80, require: [] };
  it.each([
    [am, ['web'], true],
    [am, ['web', 'admin'], false],
    [am, ['api'], false],
    [{ ...am, apps: null }, ['api'], true],
    [null, ['web'], false],
    [am, [], false],
  ])('%j covers %j → %j', (autoMerge, apps, want) => {
    expect(autoMergeCoversApps(autoMerge, apps)).toBe(want);
  });
});

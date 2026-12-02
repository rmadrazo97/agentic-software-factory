// inv-X-2 for `@asf/multi-app` (fix round, security review w23 finding 6): the service reaches the
// MAP package only through `mounts.ts`'s dynamic `import()`, which apply awaits for a version that
// sets a MAP field. With no MAP field, every door function answers without the module, so a
// default start never loads it. A MAP configuration that did not come through apply fails closed.
// (This file never calls `loadMap` before the last test: module state is per test file.)
import type { EffectiveConfig, Repo } from '@asf/api';
import { describe, expect, it } from 'vitest';
import { chooseTier } from './gates/tier.js';
import {
  appExclusion,
  appRelativeFiles,
  appRootsOf,
  appTier,
  contextReviewScopeOf,
  denyFor,
  denyForAllRepos,
  loadMap,
  MapNotLoaded,
  mapConfigProblems,
  mapLoaded,
  outsideAppPaths,
  readerMountsOf,
} from './mounts.js';
import { effectiveConfig } from './review/testing/context.js';

const REPO: Repo = { owner: 'acme', name: 'platform' };
const OFF = effectiveConfig(REPO, 'a'.repeat(40));

describe('inv-X-2: MAP off never loads @asf/multi-app', () => {
  it('every door function answers a default configuration without the module', () => {
    expect(appExclusion(OFF, REPO, ['my-app'])).toBeNull();
    expect(outsideAppPaths(OFF, REPO, ['my-app'], ['a.ts'])).toEqual([]);
    expect(readerMountsOf(OFF, ['my-app'])).toEqual({ ok: true, mounts: [] });
    expect(appRelativeFiles(OFF, 'my-app', ['a.ts'])).toEqual(['a.ts']);
    expect(appRootsOf(OFF, REPO)).toEqual([]);
    expect(denyFor(OFF, REPO)).toEqual(OFF.policy.deny);
    expect(denyForAllRepos(OFF)).toEqual(OFF.policy.deny);
    expect(contextReviewScopeOf(OFF, REPO)).toEqual(['AGENTS.md', '**/AGENTS.md', 'context/**/*.md']);
    expect(mapConfigProblems(OFF)).toEqual([]);
    const tier = {
      app: 'my-app',
      pr: { files: ['README.md'], additions: 1, deletions: 0 },
      checks: [],
      config: OFF,
      diffTruncated: false,
    };
    expect(appTier(tier, chooseTier)).toEqual(chooseTier(tier));
    expect(mapLoaded()).toBe(false);
  });

  it('MAP on without the module (not through apply) fails closed; loaded, it answers', async () => {
    const on: EffectiveConfig = { ...OFF, apps: { 'my-app': { repo: REPO, path: 'apps/web' } } };
    expect(() => appExclusion(on, REPO, ['my-app'])).toThrow(MapNotLoaded);
    expect(() => denyFor(on, REPO)).toThrow(MapNotLoaded);
    expect(mapLoaded()).toBe(false);
    await loadMap();
    expect(mapLoaded()).toBe(true);
    expect(appRootsOf(on, REPO)).toEqual(['apps/web']);
  });
});

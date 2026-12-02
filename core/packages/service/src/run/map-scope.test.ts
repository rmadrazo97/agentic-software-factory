// v1.x MAP: the worker's write-scope pre-check (`scope.ts`) compares the step's worktree with the
// parent read in the run's app view, the same view the step's checkout used (executor
// `viewApps`, publisher `appExclusion`). Before this fix the parent was read with no view, so
// under MAP every path of another app's root held out of the worktree read as deleted, and a
// write into that hidden root with the parent's bytes read as unchanged.
import type { DraftBrief, EffectiveConfig, Repo } from '@asf/api';
import { readTar, STEP_DIRS, type TarEntry, tarFromEntries } from '@asf/seams';
import { FAKE_CLAUDE_CRITERION } from '@asf/seams/fakes';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { appExclusion, loadMap } from '../mounts.js';
import { APP_FILES, hasDatabase, makeWorld, queuedRun, type World } from './testing/env.js';

let w: World | undefined;
afterEach(async () => {
  await w?.close();
  w = undefined;
});

// Apply loads the MAP module for a version that sets a MAP field (inv-X-2); these tests set one.
beforeAll(loadMap);

const SPEC_BRIEF: DraftBrief = {
  route: 'spec',
  title: 'Design the export format',
  intent: 'Settle the export format first.',
  acceptance: [FAKE_CLAUDE_CRITERION],
  questions: [],
};

const ADMIN_FILE = 'apps/admin/src/admin.ts';
const ADMIN_TEXT = 'export const ADMIN_ONLY = 1;\n';
const MONOREPO = { ...APP_FILES, 'apps/web/src/web.ts': 'export const web = 1;\n', [ADMIN_FILE]: ADMIN_TEXT };

/** Two apps of one monorepo: `my-app` rooted at `apps/web`, `admin` at `apps/admin` (no readers). */
async function twoApps(tag: string): Promise<World> {
  const world = await makeWorld(tag);
  const cfg = world.applied.config as EffectiveConfig;
  world.applied.config = {
    ...cfg,
    apps: { 'my-app': { repo: world.repo, path: 'apps/web' }, admin: { repo: world.repo, path: 'apps/admin' } },
    policy: {
      ...cfg.policy,
      apps: { 'my-app': { triggers: ['request'] }, admin: { triggers: ['request'] } },
    },
  };
  // As WP-13: a checkout that names its apps leaves out the roots they may not read.
  world.publisher.appView = (repo: Repo, apps: readonly string[]) => appExclusion(world.applied.config, repo, apps);
  return world;
}

describe.skipIf(!hasDatabase)('v1.x MAP: the write-scope pre-check reads the parent in the run’s app view', () => {
  it('a spec step of my-app passes its scope check; admin’s root is not read as deleted', async () => {
    w = await twoApps('map_scope_ok');
    const { item, run } = await queuedRun(w, SPEC_BRIEF);
    w.harness.setScript({ behaviour: 'edit', key: item.key });
    w.publisher.trees.set(run.appCommit, MONOREPO);
    await w.run.worker.tick();

    expect(await w.store.getRun(run.id)).not.toMatchObject({ state: 'failed' });
    const spec = w.publisher.published[0];
    expect(spec?.entries.map((e) => e.path)).toContain(`specs/${item.key}/SPEC.md`);

    // The step's checkout (remembered): the run's view, admin's root left out.
    const [step, check] = w.publisher.views;
    expect(step).toMatchObject({ commit: run.appCommit, apps: ['my-app'], remember: true });
    expect(step?.paths).not.toContain(ADMIN_FILE);
    // The pre-check's parent (a read only): the same view, so nothing of admin's root is missing
    // from the worktree it checks.
    expect(check).toMatchObject({ commit: run.appCommit, apps: ['my-app'], remember: false });
    expect(check?.paths).toEqual(step?.paths);
    const worktree = new Set(spec?.entries.map((e) => e.path));
    expect(check?.paths.filter((p) => !worktree.has(p))).toEqual([]);
  });

  it('a write into admin’s hidden root with its parent bytes is refused (forbidden-path); nothing published', async () => {
    w = await twoApps('map_scope_hidden');
    const { item, run } = await queuedRun(w, SPEC_BRIEF);
    w.harness.setScript({ behaviour: 'edit', key: item.key });
    w.publisher.trees.set(run.appCommit, MONOREPO);
    // The agent writes the file of admin's root it was never shown, byte for byte.
    const sandbox = w.sandbox;
    const real = sandbox.putFiles.bind(sandbox);
    let injected = false;
    sandbox.putFiles = async (h, tar, dest) => {
      if (dest !== STEP_DIRS.worktree || injected) return real(h, tar, dest);
      injected = true;
      const entries: TarEntry[] = await readTar(tar);
      expect(entries.map((e) => e.path)).not.toContain(ADMIN_FILE);
      entries.push({ path: ADMIN_FILE, type: 'file', content: Buffer.from(ADMIN_TEXT) });
      return real(h, tarFromEntries(entries), dest);
    };
    await w.run.worker.tick();

    expect(injected).toBe(true);
    expect(await w.store.getRun(run.id)).toMatchObject({ state: 'failed', reason: 'forbidden-path' });
    expect(w.publisher.published).toHaveLength(0);
  });
});

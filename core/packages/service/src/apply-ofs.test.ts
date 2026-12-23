// plan-ofs WP6b: the format detection, the legacy path left exactly as it was (the same forge and
// store calls, no tree read), `legacy-format-downgrade` (S13) and `host-not-migrated`. The whole OFS
// apply (S10, S26, the restart on host.yaml) runs in e2e/src/ofs-install.test.ts against real packs.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FactoryFormat, FactoryState, Repo, Store } from '@asf/api';
import { FakeForge } from '@asf/seams/fakes';
import { spec } from '@asf/spec';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createAppliedConfig } from './apply.js';
import { controlRepoReviewsOf, readCodeownersAt, restartNeededKeys, treeFormatOf } from './apply-ofs.js';
import type { ServiceLogger } from './context.js';

const FIXTURE = fileURLToPath(new URL('../../spec/src/testing/fixtures/v0.1/.factory/', import.meta.url));
const read = (p: string) => readFileSync(join(FIXTURE, p), 'utf8');
const LEGACY_FILES: Record<string, string> = {
  '.factory/factory.yaml': read('factory.yaml'),
  '.factory/policies/local.yaml': read('policies/local.yaml'),
  '.factory/models.yaml': read('models.yaml'),
};
const OFS_FACTORY = 'schemaVersion: "0.1"\nname: owner\n';
const OWNER = { login: 'owner', id: 1001 };
const REPO: Repo = { owner: 'owner', name: 'my-app' };
const quiet: ServiceLogger = { info() {}, warn() {}, error() {} };

describe('treeFormatOf (§11.2)', () => {
  const b = (t: string) => Buffer.from(t);
  it('ofs only for a mapping with schemaVersion and no apiVersion; anything else is legacy; never throws', () => {
    expect(treeFormatOf(b(OFS_FACTORY))).toBe('ofs');
    expect(treeFormatOf(b(LEGACY_FILES['.factory/factory.yaml'] as string))).toBe('legacy');
    expect(treeFormatOf(b('schemaVersion: "0.1"\napiVersion: asf.dev/v1alpha1\n'))).toBe('legacy');
    expect(treeFormatOf(b('- schemaVersion\n'))).toBe('legacy');
    expect(treeFormatOf(b('spec: [\n'))).toBe('legacy');
    expect(treeFormatOf(b('a: *b\n'))).toBe('legacy');
    expect(treeFormatOf(null)).toBe('legacy');
    expect(treeFormatOf(undefined)).toBe('legacy');
    expect(treeFormatOf(b(''))).toBe('legacy');
  });
});

describe('restartNeededKeys (§7.1a)', () => {
  it('started on service.yaml: host.yaml; on OFS: the keys that differ, key order ignored', () => {
    expect(restartNeededKeys(null, {})).toEqual(['host.yaml']);
    expect(restartNeededKeys({ operations: { a: 1, b: 2 } }, { operations: { b: 2, a: 1 } })).toEqual([]);
    expect(restartNeededKeys({ ask: {} }, { schedules: { x: '0 6 * * *' } })).toEqual(['ask', 'schedules']);
    // The stored `access.fromGitHub` takes effect at apply: turning it on or off needs no restart.
    expect(restartNeededKeys({ ask: {}, accessFromGitHub: true }, { ask: {} })).toEqual([]);
  });
});

type Calls = string[];
/** A memory store that records every call; `format` adds WP6b's two methods. */
function recordingStore(calls: Calls, format?: FactoryFormat) {
  let state: FactoryState = {
    controlRepo: null,
    appliedCommit: null,
    lastFailedCommit: null,
    paused: false,
    pauseReason: null,
    modelMap: {},
  };
  const base: Pick<Store, 'getFactoryState' | 'setApplied' | 'setLastFailed'> = {
    getFactoryState: async () => {
      calls.push('store.getFactoryState');
      return { ...state };
    },
    setApplied: async (i) => {
      calls.push(`store.setApplied ${i.commit.slice(0, 7)}`);
      state = { ...state, controlRepo: i.controlRepo, appliedCommit: i.commit, modelMap: { ...i.modelMap } };
      return state;
    },
    setLastFailed: async (i) => {
      calls.push(`store.setLastFailed ${i.commit.slice(0, 7)}`);
      state = { ...state, lastFailedCommit: i.commit };
      return state;
    },
  };
  if (format === undefined) return base;
  return {
    ...base,
    getFactoryFormat: async () => {
      calls.push('store.getFactoryFormat');
      return { format, appliedSettings: format === 'ofs' ? {} : null };
    },
    setAppliedOfs: async () => {
      calls.push('store.setAppliedOfs');
      return state;
    },
  } satisfies Pick<Store, 'getFactoryFormat' | 'setAppliedOfs'> & typeof base;
}

/** The forge's calls, by name; `tree: false` hides `readProtectedTree` (the deps shape before WP6b). */
function recordingForge(forge: FakeForge, calls: Calls, tree: boolean) {
  return {
    readProtected: (r: Repo, p: string[]) => {
      calls.push('forge.readProtected');
      return forge.readProtected(r, p);
    },
    mirror: (r: Repo) => {
      calls.push('forge.mirror');
      return forge.mirror(r);
    },
    ...(tree
      ? {
          readProtectedTree: (r: Repo, prefix: string, at?: string) => {
            calls.push('forge.readProtectedTree');
            return forge.readProtectedTree(r, prefix, at);
          },
        }
      : {}),
  };
}

let forge: FakeForge;
beforeEach(async () => {
  forge = new FakeForge({ owner: OWNER });
  await forge.addRepo(REPO, { ...LEGACY_FILES, 'README.md': 'app\n' });
});
afterEach(async () => {
  await forge.cleanup();
});
const push = (files: Record<string, string>) => forge.pushAs(REPO, 'main', { authorId: OWNER.id, files });

/** Applies the head, a bad commit and a good one again, recording every call. */
async function legacyRun(o: { tree: boolean; format?: FactoryFormat; startedWith?: FactoryFormat }): Promise<Calls> {
  const calls: Calls = [];
  const applied = createAppliedConfig({
    controlRepo: REPO,
    forge: recordingForge(forge, calls, o.tree),
    spec,
    store: recordingStore(calls, o.format),
    log: quiet,
    host: async () => {
      calls.push('host');
      throw new Error('a legacy tree never reads host.yaml');
    },
    ...(o.startedWith ? { startedWith: { format: o.startedWith, settings: null } } : {}),
  });
  calls.push(`refresh ${(await applied.refresh()).applied}`);
  await push({ '.factory/factory.yaml': 'apiVersion: asf.dev/v1alpha1\nkind: Factory\nspec: [\n' });
  calls.push(`refresh ${(await applied.refresh()).applied}`);
  await push(LEGACY_FILES);
  calls.push(`refresh ${(await applied.refresh()).applied}`);
  expect(applied.format()).toBe('legacy');
  expect(applied.restartNeeded()).toEqual([]);
  return calls.map((c) => c.replace(/ [0-9a-f]{7}$/, ''));
}

describe('the legacy path is unchanged (hard rule)', () => {
  it('with the format known at start (as main passes it): the same calls as before WP6b, no tree read', async () => {
    const before = await legacyRun({ tree: false });
    await forge.cleanup();
    forge = new FakeForge({ owner: OWNER });
    await forge.addRepo(REPO, { ...LEGACY_FILES, 'README.md': 'app\n' });
    const after = await legacyRun({ tree: true, format: 'legacy', startedWith: 'legacy' });
    // The sequence main's apply makes (pinned, so the comparison is not only new code against itself).
    const round = (r: boolean, write: string) => [
      'forge.readProtected',
      'store.getFactoryState',
      write,
      `refresh ${r}`,
    ];
    expect(before).toEqual([
      ...round(true, 'store.setApplied'),
      ...round(false, 'store.setLastFailed'),
      ...round(true, 'store.setApplied'),
    ]);
    expect(after).toEqual(before);
    expect(after).not.toContain('forge.readProtectedTree');
    expect(after).not.toContain('host');
    expect(after).toContain('store.setApplied');
  });

  it('without it: one format read on the first new commit, and nothing else changes', async () => {
    const before = await legacyRun({ tree: false });
    await forge.cleanup();
    forge = new FakeForge({ owner: OWNER });
    await forge.addRepo(REPO, { ...LEGACY_FILES, 'README.md': 'app\n' });
    const after = await legacyRun({ tree: true, format: 'legacy' });
    expect(after.filter((c) => c === 'store.getFactoryFormat')).toHaveLength(1);
    expect(after.filter((c) => c !== 'store.getFactoryFormat')).toEqual(before);
  });
});

describe('the OFS branch refusals', () => {
  it('S13: a legacy tree after an OFS apply is refused legacy-format-downgrade; nothing is applied', async () => {
    const calls: Calls = [];
    const applied = createAppliedConfig({
      controlRepo: REPO,
      forge: recordingForge(forge, calls, true),
      spec,
      store: recordingStore(calls, 'ofs'),
      log: quiet,
    });
    const r = await applied.refresh();
    expect(r.applied).toBe(false);
    expect(r.problems.map((p) => p.rule)).toEqual(['legacy-format-downgrade']);
    expect(calls.some((c) => c.startsWith('store.setLastFailed'))).toBe(true);
    expect(calls.some((c) => c.startsWith('store.setApplied'))).toBe(false);
    expect(applied.current()).toBeNull();
  });

  it('host-not-migrated: an OFS tree with no host.yaml loader, or one that throws; nothing is read or stored', async () => {
    await push({ '.factory/factory.yaml': OFS_FACTORY });
    for (const host of [undefined, async () => Promise.reject(new Error('missing'))]) {
      const calls: Calls = [];
      const applied = createAppliedConfig({
        controlRepo: REPO,
        forge: recordingForge(forge, calls, true),
        spec,
        store: recordingStore(calls, 'legacy'),
        log: quiet,
        ...(host ? { host } : {}),
      });
      const r = await applied.refresh();
      expect(r.problems.map((p) => p.rule)).toEqual(['host-not-migrated']);
      expect(calls).not.toContain('forge.readProtectedTree');
      expect(calls).not.toContain('store.setAppliedOfs');
      expect(applied.format()).toBe('legacy');
    }
  });
});

describe('readCodeownersAt (§7.8, review of #204): the first present location decides', () => {
  const ENV = {
    PATH: process.env.PATH ?? '',
    GIT_AUTHOR_NAME: 'T',
    GIT_AUTHOR_EMAIL: 't@example.invalid',
    GIT_COMMITTER_NAME: 'T',
    GIT_COMMITTER_EMAIL: 't@example.invalid',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: '/dev/null',
  };
  let dir: string;
  const g = (...a: string[]) => execFileSync('git', a, { cwd: dir, env: ENV }).toString().trim();
  const at = async (files: Record<string, string>, link?: [string, string]) => {
    dir = await mkdtemp(join(tmpdir(), 'asf-codeowners-'));
    g('init', '-q', '-b', 'main');
    for (const [p, t] of Object.entries(files)) {
      await mkdir(join(dir, p, '..'), { recursive: true });
      await writeFile(join(dir, p), t);
    }
    if (link) {
      await mkdir(join(dir, link[1], '..'), { recursive: true });
      await symlink(link[0], join(dir, link[1]));
    }
    g('add', '-A');
    g('commit', '-qm', 'c');
    const commit = g('rev-parse', 'HEAD');
    const read = await readCodeownersAt({ mirror: async () => ({ gitDir: join(dir, '.git') }) }, REPO, commit);
    await rm(dir, { recursive: true, force: true });
    return read;
  };

  it('reads .github/CODEOWNERS first, then the root; none is null', async () => {
    expect(await at({ '.github/CODEOWNERS': '* @owner\n', CODEOWNERS: '* @x\n' })).toMatchObject({
      path: '.github/CODEOWNERS',
    });
    expect(await at({ CODEOWNERS: '* @owner\n' })).toMatchObject({ path: 'CODEOWNERS' });
    expect(await at({ 'README.md': 'r\n' })).toBeNull();
  });

  it('a symbolic link or an oversize file at the first location refuses; it never falls through', async () => {
    const linked = await at({ CODEOWNERS: '* @owner\n', 'elsewhere.txt': '* @owner\n' }, [
      '../elsewhere.txt',
      '.github/CODEOWNERS',
    ]);
    expect(linked).toEqual({ path: '.github/CODEOWNERS', refused: 'it is not a regular file' });
    const big = await at({ '.github/CODEOWNERS': `# ${'x'.repeat(70 * 1024)}\n* @owner\n`, CODEOWNERS: '* @owner\n' });
    expect(big).toEqual({ path: '.github/CODEOWNERS', refused: 'it is too large' });
  });
});

describe('controlRepoReviewsOf (decision 75)', () => {
  const CONTROL: Repo = { owner: 'Octo', name: 'Control' };
  const cfg = (apps: Record<string, Repo>, marks: Record<string, 'required' | 'optional'>) =>
    ({
      apps: Object.fromEntries(Object.entries(apps).map(([n, repo]) => [n, { repo }])),
      policy: { apps: Object.fromEntries(Object.entries(marks).map(([n, reviews]) => [n, { reviews }])) },
    }) as unknown as Parameters<typeof controlRepoReviewsOf>[0];

  it('optional only when every app entry on the control repo is marked optional', () => {
    const control = { owner: 'octo', name: 'control' };
    expect(controlRepoReviewsOf(cfg({ c: control }, { c: 'optional' }), CONTROL)).toBe('optional');
    expect(controlRepoReviewsOf(cfg({ c: control }, {}), CONTROL)).toBe('required');
    expect(controlRepoReviewsOf(cfg({ c: control }, { c: 'required' }), CONTROL)).toBe('required');
    expect(controlRepoReviewsOf(cfg({ c: control, d: control }, { c: 'optional' }), CONTROL)).toBe('required');
    // Another repo's mark does not relax the control repo; no entry for it is `required`.
    expect(controlRepoReviewsOf(cfg({ a: REPO }, { a: 'optional' }), CONTROL)).toBe('required');
  });
});

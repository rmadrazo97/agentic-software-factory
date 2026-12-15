// plan-ofs WP6b: the format detection, the legacy path left exactly as it was (the same forge and
// store calls, no tree read), `legacy-format-downgrade` (S13) and `host-not-migrated`. The whole OFS
// apply (S10, S26, the restart on host.yaml) runs in e2e/src/ofs-install.test.ts against real packs.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FactoryFormat, FactoryState, Repo, Store } from '@asf/api';
import { FakeForge } from '@asf/seams/fakes';
import { spec } from '@asf/spec';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createAppliedConfig } from './apply.js';
import { restartNeededKeys, treeFormatOf } from './apply-ofs.js';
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

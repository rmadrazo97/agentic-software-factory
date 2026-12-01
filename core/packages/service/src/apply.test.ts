// Protected-head apply (WP-10 acceptance): the last valid version survives a bad commit, and a
// commit that changes a tier's model ID is refused. Real spec layers and FakeForge git repos; the
// store is a small in-memory stand-in with the real store's write-once rule (the Postgres-backed
// version of the same acceptance is in main.test.ts).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { type FactoryState, type Repo, type Store, StoreConflictError } from '@asf/api';
import { FakeForge } from '@asf/seams/fakes';
import { spec } from '@asf/spec';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createAppliedConfig } from './apply.js';
import type { ServiceLogger } from './context.js';

const FIXTURE = fileURLToPath(new URL('../../spec/src/testing/fixtures/v0.1/.factory/', import.meta.url));
const read = (p: string) => readFileSync(join(FIXTURE, p), 'utf8');
const GOOD_FILES: Record<string, string> = {
  '.factory/factory.yaml': read('factory.yaml'),
  '.factory/policies/local.yaml': read('policies/local.yaml'),
  '.factory/models.yaml': read('models.yaml'),
};
const MODEL_ID = 'model-id-from-setup';

const OWNER = { login: 'owner', id: 1001 };
const REPO: Repo = { owner: 'owner', name: 'my-app' };

type StateStore = Pick<Store, 'getFactoryState' | 'setApplied' | 'setLastFailed'> & {
  state: FactoryState;
  applied: string[];
  failed: { commit: string; rules: string[] }[];
};

function memoryStore(): StateStore {
  const s: StateStore = {
    state: {
      controlRepo: null,
      appliedCommit: null,
      lastFailedCommit: null,
      paused: false,
      pauseReason: null,
      modelMap: {},
    },
    applied: [],
    failed: [],
    getFactoryState: async () => ({ ...s.state, modelMap: { ...s.state.modelMap } }),
    async setApplied(i) {
      for (const [tier, id] of Object.entries(i.modelMap)) {
        const was = s.state.modelMap[tier];
        if (was !== undefined && was !== id) throw new StoreConflictError('version', 'changed');
      }
      s.state = {
        ...s.state,
        controlRepo: i.controlRepo,
        appliedCommit: i.commit,
        modelMap: { ...s.state.modelMap, ...i.modelMap },
      };
      s.applied.push(i.commit);
      return s.state;
    },
    async setLastFailed(i) {
      s.state = { ...s.state, lastFailedCommit: i.commit };
      s.failed.push({ commit: i.commit, rules: i.rules });
      return s.state;
    },
  };
  return s;
}

const quiet: ServiceLogger = { info() {}, warn() {}, error() {} };

let forge: FakeForge;
let store: StateStore;
let goodCommit: string;

beforeEach(async () => {
  forge = new FakeForge({ owner: OWNER });
  goodCommit = (await forge.addRepo(REPO, { ...GOOD_FILES, 'README.md': 'app\n' })).sha;
  store = memoryStore();
});
afterEach(async () => {
  await forge.cleanup();
});

const push = (files: Record<string, string>) => forge.pushAs(REPO, 'main', { authorId: OWNER.id, files });
const make = () => createAppliedConfig({ controlRepo: REPO, forge, spec, store, log: quiet });

describe('createAppliedConfig', () => {
  it('applies a valid protected head and stores the commit and model map', async () => {
    const applied = make();
    expect(applied.current()).toBeNull();
    const r = await applied.refresh();
    expect(r).toEqual({ applied: true, commit: goodCommit, problems: [] });
    expect(applied.current()?.commit).toBe(goodCommit);
    expect(applied.current()?.runner.harness.version).toBe('2.1.7');
    expect(store.state.appliedCommit).toBe(goodCommit);
    expect(store.state.modelMap).toEqual({ 'tier/coding-mid': MODEL_ID });
    // The same head again writes nothing.
    await applied.refresh();
    expect(store.applied).toEqual([goodCommit]);
  });

  it('keeps the last valid version on a bad commit and records it once', async () => {
    const applied = make();
    await applied.refresh();
    const bad = await push({ '.factory/factory.yaml': 'apiVersion: asf.dev/v1alpha1\nkind: Factory\nspec: [\n' });
    const r = await applied.refresh();
    expect(r.applied).toBe(false);
    expect(r.commit).toBe(bad);
    expect(r.problems.length).toBeGreaterThan(0);
    expect(applied.current()?.commit).toBe(goodCommit);
    expect(applied.lastProblems()).toEqual(r.problems);
    expect(applied.headCommit()).toBe(bad);
    expect(store.state).toMatchObject({ appliedCommit: goodCommit, lastFailedCommit: bad });
    await applied.refresh();
    expect(store.failed.map((f) => f.commit)).toEqual([bad]);
  });

  it('keeps the last valid version on a commit the subset refuses', async () => {
    const applied = make();
    await applied.refresh();
    const policy = GOOD_FILES['.factory/policies/local.yaml']?.replace(
      'mergeTiers: { approveMerge',
      'mergeTiers: { autoMerge: { maxLines: 10 }, approveMerge',
    );
    await push({ '.factory/policies/local.yaml': policy ?? '' });
    const r = await applied.refresh();
    expect(r.applied).toBe(false);
    expect(r.problems.some((p) => p.rule === 'unsupported-in-v0.1')).toBe(true);
    expect(applied.current()?.commit).toBe(goodCommit);
  });

  it('refuses a commit that changes a tier model ID, and one that removes a tier', async () => {
    const applied = make();
    await applied.refresh();
    const changed = await push({
      '.factory/models.yaml': `provider: anthropic\nplan: seat\ntiers: { tier/coding-mid: other-model }\n`,
    });
    const r = await applied.refresh();
    expect(r).toMatchObject({ applied: false, commit: changed });
    expect(r.problems.map((p) => p.rule)).toEqual(['model-map.tier-changed']);
    expect(applied.current()?.models.tiers['tier/coding-mid']).toBe(MODEL_ID);
    expect(store.state.modelMap['tier/coding-mid']).toBe(MODEL_ID);
    expect(store.failed.at(-1)).toEqual({ commit: changed, rules: ['model-map.tier-changed'] });

    // Back to the applied ID: applies again.
    const back = await push({ '.factory/models.yaml': GOOD_FILES['.factory/models.yaml'] ?? '' });
    expect((await applied.refresh()).applied).toBe(true);
    expect(applied.current()?.commit).toBe(back);
  });

  it('refuses a changed tier ID that only the store catches (a concurrent writer)', async () => {
    const applied = make();
    store.state.modelMap = {};
    const real = store.setApplied;
    store.setApplied = async () => {
      throw new StoreConflictError('version', 'changed');
    };
    const r = await applied.refresh();
    store.setApplied = real;
    expect(r.applied).toBe(false);
    expect(r.problems.map((p) => p.rule)).toEqual(['model-map.tier-changed']);
    expect(applied.current()).toBeNull();
  });

  it('after a restart with a bad head, restores the last applied commit from the mirror', async () => {
    await make().refresh();
    await push({ '.factory/models.yaml': 'provider: anthropic\nplan: seat\ntiers: { tier/coding-mid: other }\n' });
    const restarted = make();
    const r = await restarted.refresh();
    expect(r.applied).toBe(false);
    expect(restarted.current()?.commit).toBe(goodCommit);
    expect(restarted.lastProblems().map((p) => p.rule)).toEqual(['model-map.tier-changed']);
  });

  it('m2: a restore that hits a transient mirror error is tried again on the next refresh', async () => {
    await make().refresh();
    await push({ '.factory/models.yaml': 'provider: anthropic\nplan: seat\ntiers: { tier/coding-mid: other }\n' });
    const mirror = forge.mirror.bind(forge);
    let fail = true;
    forge.mirror = async (r) => {
      if (fail) throw new Error('mirror fetch failed');
      return mirror(r);
    };
    const restarted = make();
    expect((await restarted.refresh()).applied).toBe(false);
    expect(restarted.current()).toBeNull();
    fail = false;
    await restarted.refresh();
    expect(restarted.current()?.commit).toBe(goodCommit);
  });

  it('fails closed with no config when nothing valid was ever applied', async () => {
    await push({ '.factory/models.yaml': 'provider: openai\n' });
    const applied = make();
    const r = await applied.refresh();
    expect(r.applied).toBe(false);
    expect(applied.current()).toBeNull();
  });

  it('shares one refresh between concurrent callers', async () => {
    const applied = make();
    const [a, b] = await Promise.all([applied.refresh(), applied.refresh()]);
    expect(a).toBe(b);
    expect(store.applied).toHaveLength(1);
  });

  it('propagates a forge failure without changing the current version', async () => {
    const applied = make();
    await applied.refresh();
    const broken = createAppliedConfig({
      controlRepo: { owner: 'owner', name: 'missing' },
      forge,
      spec,
      store,
      log: quiet,
    });
    await expect(broken.refresh()).rejects.toThrow();
    expect(broken.current()).toBeNull();
    expect(applied.current()?.commit).toBe(goodCommit);
  });
});

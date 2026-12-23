// Protected-head apply (WP-10 acceptance): the last valid version survives a bad commit, and a
// commit that changes a tier's model ID is refused. Real spec layers and FakeForge git repos; the
// store is a small in-memory stand-in with the real store's write-once rule (the Postgres-backed
// version of the same acceptance is in main.test.ts).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ConfigViewSchema,
  type CorePack,
  type FactoryState,
  type LockedPack,
  mask,
  type PolicySpec,
  type Repo,
  type Store,
  StoreConflictError,
} from '@asf/api';
import { FakeForge } from '@asf/seams/fakes';
import { formatLock, loadWithPack, spec, validateFactory } from '@asf/spec';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type ApplyPackSource, buildConfigView, createAppliedConfig, type PackPolicyLoads } from './apply.js';
import { PackRefused, type ServiceContext, type ServiceLogger } from './context.js';
import { mapLoaded } from './mounts.js';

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
    // v0.7: `ceilings.maxBudgetUsd` is enforced now; a tool other than `raise` stays refused.
    const policy = GOOD_FILES['.factory/policies/local.yaml']?.replace('maxTurns: 80', 'maxTurns: 80, tools: [github]');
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

describe('v1.x MAP (inv-X-4): app roots and readers on and wrong refuse the version, naming MAP', () => {
  it('valid roots apply; nine reader repos for one app (over the mount cap) refuse, MAP named', async () => {
    const applied = make();
    await applied.refresh();
    // inv-X-2 (fix round, security w23 finding 6): a version with no MAP field never loads
    // `@asf/multi-app`; apply loads it (dynamic import) for the first version that sets one.
    expect(mapLoaded()).toBe(false);
    const roots = (extra: string, policyExtra: string) => ({
      '.factory/factory.yaml': (GOOD_FILES['.factory/factory.yaml'] ?? '').replace(
        '    my-app: { repo: . }',
        `    my-app: { repo: ., path: apps/web }\n    admin: { repo: ., path: apps/admin }${extra}`,
      ),
      '.factory/policies/local.yaml': (GOOD_FILES['.factory/policies/local.yaml'] ?? '').replace(
        'apps: { my-app: { triggers: [request] } }',
        `apps: { my-app: { triggers: [request] }, admin: { triggers: [request] }${policyExtra} }`,
      ),
    });
    const ok = await push(roots('', ''));
    expect(await applied.refresh()).toMatchObject({ applied: true, commit: ok });
    expect(applied.current()?.apps.admin?.path).toBe('apps/admin');
    expect(mapLoaded()).toBe(true);

    const libs = Array.from({ length: 9 }, (_, n) => `lib${n}`);
    await push(
      roots(
        libs.map((l) => `\n    ${l}: { repo: https://github.com/owner/${l} }`).join(''),
        libs.map((l) => `, ${l}: { triggers: [request], readers: [my-app] }`).join(''),
      ),
    );
    const r = await applied.refresh();
    expect(r.applied).toBe(false);
    expect(r.problems).toEqual([
      expect.objectContaining({ rule: 'MAP.config', message: 'MAP: readers-over-cap (app my-app)' }),
    ]);
    expect(applied.current()?.commit).toBe(ok);
  });
});

describe('v0.3: the locked pack (invariants 24, 25)', () => {
  const LOCK = {
    alias: 'core' as const,
    git: 'https://github.com/asf-packs/core',
    ref: 'v0.1.0',
    commit: 'a'.repeat(40),
    contentHash: `sha256:${'b'.repeat(64)}`,
  };
  const lockFile = (l = LOCK) => formatLock({ lockVersion: 1, packs: { core: l } });
  const packOf = (l = LOCK, policies?: Record<string, PolicySpec>, tools?: string[]): CorePack =>
    ({
      name: 'core',
      agents: { implementer: { name: 'core:implementer', card: 'card\n', ...(tools ? { tools } : {}) } },
      source: { commit: l.commit, contentHash: l.contentHash },
      ...(policies ? { policies } : {}),
    }) as unknown as CorePack;

  let logged: { event: string; data: unknown }[];
  let loads: { lock: LockedPack; allow: readonly string[] | undefined }[];
  let next: (l: LockedPack) => Promise<CorePack>;
  const packSource: ApplyPackSource = {
    load: (lock, allow) => {
      loads.push({ lock, allow });
      return next(lock);
    },
  };
  const packPolicies: PackPolicyLoads = {
    preview: (i) => {
      const r = validateFactory(i.files, { commit: i.commit, controlRepo: i.controlRepo });
      return r.config ? { ok: true, config: r.config } : { ok: false, problems: r.problems };
    },
    withPack: (i) => loadWithPack(i),
  };
  const makeWithPack = () =>
    createAppliedConfig({
      controlRepo: REPO,
      forge,
      spec,
      store: {
        ...store,
        appendLog: async (e) => {
          logged.push({ event: e.event, data: e.data });
          return logged.length;
        },
      },
      log: quiet,
      packSource,
      packPolicies,
    });

  beforeEach(() => {
    logged = [];
    loads = [];
    next = async (l) => packOf(l);
  });

  it('applies a locked version with its pack, loaded with the version’s packs.allow; pack.applied once', async () => {
    const head = await push({ '.factory/factory.lock': lockFile() });
    const applied = makeWithPack();
    expect(await applied.refresh()).toEqual({ applied: true, commit: head, problems: [] });
    expect(applied.pack()?.source).toEqual({ commit: LOCK.commit, contentHash: LOCK.contentHash });
    expect(loads).toEqual([{ lock: LOCK, allow: ['https://github.com/asf-packs/'] }]);
    await applied.refresh();
    expect(logged).toEqual([{ event: 'pack.applied', data: { commit: LOCK.commit } }]);
  });

  it('a refused pack refuses the version: the last valid version and its pack stay (pack.refused)', async () => {
    await push({ '.factory/factory.lock': lockFile() });
    const applied = makeWithPack();
    await applied.refresh();
    const good = applied.current()?.commit;
    next = async () => {
      throw new PackRefused('hash');
    };
    const tampered = { ...LOCK, commit: 'c'.repeat(40) };
    const head = await push({ '.factory/factory.lock': lockFile(tampered) });
    const r = await applied.refresh();
    expect(r.applied).toBe(false);
    expect(r.problems.map((p) => `${p.file} ${p.rule}`)).toEqual(['.factory/factory.lock pack.hash']);
    expect(applied.current()?.commit).toBe(good);
    expect(applied.pack()?.source?.commit).toBe(LOCK.commit);
    expect(store.failed.at(-1)).toEqual({ commit: head, rules: ['pack.hash'] });
    expect(logged.map((l) => l.event)).toEqual(['pack.applied', 'pack.refused']);
    expect(logged[1]?.data).toEqual({ check: 'hash' });
    // Anything but a typed refusal is a fetch failure: fail closed too.
    next = async () => {
      throw new Error('mirror broke');
    };
    await push({ '.factory/factory.lock': lockFile({ ...LOCK, commit: 'd'.repeat(40) }) });
    expect((await applied.refresh()).problems.map((p) => p.rule)).toEqual(['pack.fetch']);
    expect(applied.current()?.commit).toBe(good);
  });

  // Autonomy review fixes (C-L5): reviewAgent on, the locked pack without the review kit: named.
  it('reviewAgent with a locked pack that has no review kit: a review-agent-kit-missing notice at apply', async () => {
    const warned: { event: string; data: Record<string, unknown> | undefined }[] = [];
    const policy = read('policies/local.yaml').replace(
      'mergeTiers: { approveMerge: { maxLines: 200, require: [factory/verify] } }',
      'mergeTiers: { approveMerge: { maxLines: 200, require: [factory/verify] } }\n  reviewAgent: { fixOn: [high] }',
    );
    await push({ '.factory/factory.lock': lockFile(), '.factory/policies/local.yaml': policy });
    const applied = createAppliedConfig({
      controlRepo: REPO,
      forge,
      spec,
      store,
      log: { ...quiet, warn: (event, data) => void warned.push({ event, data }) },
      packSource,
      packPolicies,
    });
    expect((await applied.refresh()).applied).toBe(true);
    expect(applied.current()?.policy.reviewAgent).toBeDefined();
    expect(warned).toEqual([
      { event: 'config.notice', data: expect.objectContaining({ rule: 'review-agent-kit-missing', mode: 'off' }) },
    ]);
    // A pack with the kit: no notice.
    warned.length = 0;
    next = async (l) => ({ ...packOf(l), autonomy: { review: { kitText: 'review kit\n' } } }) as unknown as CorePack;
    const withKit = createAppliedConfig({
      controlRepo: REPO,
      forge,
      spec,
      store,
      log: { ...quiet, warn: (event, data) => void warned.push({ event, data }) },
      packSource,
      packPolicies,
    });
    expect((await withKit.refresh()).applied).toBe(true);
    expect(warned).toEqual([]);
  });

  it('no lock: the version applies with no pack (every run then fails start check lock)', async () => {
    const applied = makeWithPack();
    expect((await applied.refresh()).applied).toBe(true);
    expect(applied.pack()).toBeNull();
    expect(applied.current()?.pack ?? null).toBeNull();
    expect(loads).toEqual([]);
    // v0.5: no pack, no Agent tools (read as none: no `raise` tool).
    expect(applied.current()?.lane.agentTools).toBeUndefined();
  });

  it('v0.5 (request V5-2): lane.agentTools comes from the loaded pack’s Agent, with or without pack policies', async () => {
    next = async (l) => packOf(l, undefined, ['raise']);
    await push({ '.factory/factory.lock': lockFile() });
    const applied = makeWithPack();
    expect((await applied.refresh()).applied).toBe(true);
    expect(applied.current()?.lane.agentTools).toEqual(['raise']);
    // A pack whose Agent lists no tool: none.
    next = async (l) => packOf(l);
    await push({ '.factory/factory.lock': lockFile({ ...LOCK, commit: 'f'.repeat(40) }) });
    expect((await applied.refresh()).applied).toBe(true);
    expect(applied.current()?.lane.agentTools).toEqual([]);
    // The `core:<policy>` path (loadWithPack) sets it too.
    next = async (l) => packOf(l, { strict: { mergeTiers: { approveMerge: { maxLines: 50 } } } }, ['raise']);
    await push({
      '.factory/factory.lock': lockFile({ ...LOCK, commit: '9'.repeat(40) }),
      '.factory/factory.yaml':
        GOOD_FILES['.factory/factory.yaml']?.replace('policies: [local]', 'policies: [local, core:strict]') ?? '',
    });
    expect((await applied.refresh()).problems).toEqual([]);
    expect(applied.current()?.policy.approveMerge?.maxLines).toBe(50);
    expect(applied.current()?.lane.agentTools).toEqual(['raise']);
  });

  it('a listed core:<policy> applies with the loaded pack’s policy: a lower maxLines tightens', async () => {
    next = async (l) => packOf(l, { strict: { mergeTiers: { approveMerge: { maxLines: 50 } } } });
    await push({
      '.factory/factory.lock': lockFile(),
      '.factory/factory.yaml':
        GOOD_FILES['.factory/factory.yaml']?.replace('policies: [local]', 'policies: [local, core:strict]') ?? '',
    });
    const applied = makeWithPack();
    expect((await applied.refresh()).problems).toEqual([]);
    expect(applied.current()?.policy.approveMerge?.maxLines).toBe(50);
    // A pack without that policy: refused as dangling, never skipped.
    next = async (l) => packOf({ ...l });
    await push({ '.factory/factory.lock': lockFile({ ...LOCK, commit: 'e'.repeat(40) }) });
    expect((await applied.refresh()).problems.map((p) => p.rule)).toEqual(['resolve.ref-dangling']);
    expect(applied.current()?.policy.approveMerge?.maxLines).toBe(50);
  });
});

describe('GH-107: the config pack view carries packs.core git and path', () => {
  const PIN = {
    alias: 'core' as const,
    ref: 'v0.1.0',
    commit: 'a'.repeat(40),
    contentHash: `sha256:${'b'.repeat(64)}`,
  };
  const viewOf = (pack: LockedPack | null, apps: Record<string, unknown> = {}, policy?: Record<string, unknown>) => {
    const applied = {
      commit: 'c'.repeat(40),
      apps,
      ...(policy ? { policy } : {}),
      runner: { harness: { type: 'claude-code', version: '1.0.0' }, model: 'tier/t', maxTurns: 1, timeoutMinutes: 1 },
      models: { provider: 'anthropic', plan: 'seat', tiers: {} },
      lane: { maxOpenPRs: 1 },
      attended: null,
      pack,
    };
    const ctx = {
      store: {
        getFactoryState: async () => ({ appliedCommit: null, lastFailedCommit: null, paused: false }),
        noticesOf: async () => [],
      },
      factory: { current: () => applied, lastProblems: () => [] },
      config: { controlRepo: REPO, owner: OWNER, dailyRunCap: 10, oauth: null, deploy: { sandbox: null } },
      pack: { sessionKitText: 'kit' },
      budget: {},
      clock: { now: () => new Date('2026-12-11T00:00:00Z') },
      log: { warn: () => {} },
    } as unknown as ServiceContext;
    return buildConfigView(ctx, 'http://127.0.0.1:7462/mcp');
  };

  it('returns git and path from packs.core next to ref, commit and contentHash', async () => {
    const out = await viewOf({ ...PIN, git: 'https://github.com/asf-packs/factory', path: 'packs/core' });
    expect(out.pack).toEqual({
      ref: 'v0.1.0',
      commit: 'a'.repeat(40),
      contentHash: `sha256:${'b'.repeat(64)}`,
      git: 'https://github.com/asf-packs/factory',
      path: 'packs/core',
    });
    expect(ConfigViewSchema.parse(out).pack).toEqual(out.pack);
  });

  it('leaves git and path out when the applied config has none, and still validates', async () => {
    const out = await viewOf({ ...PIN, git: '' });
    expect(out.pack).toEqual({ ref: 'v0.1.0', commit: 'a'.repeat(40), contentHash: `sha256:${'b'.repeat(64)}` });
    expect(out.pack && 'git' in out.pack).toBe(false);
    expect(out.pack && 'path' in out.pack).toBe(false);
    expect(ConfigViewSchema.safeParse(out).success).toBe(true);
  });

  it('context auto-merge: served read-only, off unless the applied policy says context.autoMerge: true', async () => {
    const off = await viewOf(null, {}, { decisionDoors: ['cli', 'console'] });
    expect(off.context).toEqual({ autoMerge: false });
    // A config built before the setting (no policy block in this fake): off, never a guess.
    expect((await viewOf(null)).context).toEqual({ autoMerge: false });
    const on = await viewOf(null, {}, { decisionDoors: ['cli', 'console'], context: { autoMerge: true } });
    expect(on.context).toEqual({ autoMerge: true });
    expect(ConfigViewSchema.parse(on).context).toEqual({ autoMerge: true });
  });

  it('remote MCP door P6: both switches served read-only, off unless the applied policy turns them on', async () => {
    expect((await viewOf(null, {}, { decisionDoors: ['cli', 'console'] })).remoteMcp).toEqual({
      text: false,
      write: false,
    });
    expect((await viewOf(null)).remoteMcp).toEqual({ text: false, write: false });
    const on = await viewOf(null, {}, { decisionDoors: ['cli', 'console'], remoteMcp: { text: false, write: true } });
    expect(on.remoteMcp).toEqual({ text: false, write: true });
    expect(ConfigViewSchema.parse(on).remoteMcp).toEqual({ text: false, write: true });
  });

  it('GitHub sign-in F1: access.fromGitHub served only while the applied policy turns it on; no key otherwise', async () => {
    expect(Object.hasOwn(await viewOf(null), 'access')).toBe(false);
    expect(Object.hasOwn(await viewOf(null, {}, { decisionDoors: ['cli'] }), 'access')).toBe(false);
    // The other `access` switch alone does not turn it on.
    expect(Object.hasOwn(await viewOf(null, {}, { access: { remoteDecisions: true } }), 'access')).toBe(false);
    const on = await viewOf(null, {}, { decisionDoors: ['cli'], access: { fromGitHub: true, remoteDecisions: true } });
    expect(ConfigViewSchema.parse(on).access).toEqual({ fromGitHub: true });
  });

  it('no applied pack: null, as before', async () => {
    expect((await viewOf(null)).pack).toBeNull();
  });

  it('each app’s colour, and its related apps both ways; neither key when unset', async () => {
    const repo = (name: string) => ({ owner: 'owner', name });
    const out = await viewOf(null, {
      web: { repo: repo('web'), display: { color: 'blue' }, related: ['api'] },
      api: { repo: repo('api') },
      docs: { repo: repo('docs') },
    });
    expect(ConfigViewSchema.parse(out).apps).toEqual(out.apps);
    const by = Object.fromEntries(out.apps.map((a) => [a.name, a]));
    expect(by.web?.display).toEqual({ color: 'blue' });
    expect(by.web?.related).toEqual(['api']);
    // Listed on one side only: the other side reads it too.
    expect(by.api?.related).toEqual(['web']);
    expect(Object.hasOwn(by.api ?? {}, 'display')).toBe(false);
    expect(Object.hasOwn(by.docs ?? {}, 'related')).toBe(false);
  });

  it('each app’s display name, with or without a colour; no name key when unset', async () => {
    const repo = (name: string) => ({ owner: 'owner', name });
    const out = await viewOf(null, {
      getrusty: { repo: repo('getrusty'), display: { name: 'Get Rusty' } },
      web: { repo: repo('web'), display: { color: 'blue', name: 'Web Shop' } },
      api: { repo: repo('api'), display: { color: 'teal' } },
      docs: { repo: repo('docs') },
    });
    expect(ConfigViewSchema.parse(out).apps).toEqual(out.apps);
    const by = Object.fromEntries(out.apps.map((a) => [a.name, a]));
    expect(by.getrusty?.display).toEqual({ name: 'Get Rusty' });
    expect(by.web?.display).toEqual({ color: 'blue', name: 'Web Shop' });
    expect(by.api?.display).toEqual({ color: 'teal' });
    expect(Object.hasOwn(by.docs ?? {}, 'display')).toBe(false);
  });

  it('the name is masked; one the mask puts out of shape is left out (the id shows)', async () => {
    const repo = (name: string) => ({ owner: 'owner', name });
    const token = `ghp_${'a'.repeat(36)}`;
    const out = await viewOf(null, {
      short: { repo: repo('short'), display: { name: `Key ${token}` } },
      // 60 characters; masked, the e-mail grows by one ('[email]') and the name no longer fits.
      long: { repo: repo('long'), display: { color: 'rose', name: `${'x'.repeat(53)} a@b.co` } },
    });
    expect(ConfigViewSchema.parse(out).apps).toEqual(out.apps);
    const by = Object.fromEntries(out.apps.map((a) => [a.name, a]));
    expect(JSON.stringify(out.apps)).not.toContain(token);
    expect(by.short?.display?.name).toBe(mask(`Key ${token}`));
    expect(by.short?.display?.name).not.toBe(`Key ${token}`);
    expect(by.long?.display).toEqual({ color: 'rose' });
  });
});

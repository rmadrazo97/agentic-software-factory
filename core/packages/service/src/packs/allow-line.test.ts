// M2 (review v0.3-security, invariant 24): `packs.allow` is applied the same way at apply and at
// the run start check `lock`. Setup's default, a core pack in the owner's own repo allowed by one
// local line, applies and then loads for runs; a pack no line allows is refused at apply with a
// visible problem; a `<owner>/*` line resolve accepts is not refused later. Real spec layers, the
// real `packs/core` files in a FakeForge pack repo, the real `LockedPackSource`.
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FactoryState, LockedPack, PackTreeEntry, Repo, Store } from '@asf/api';
import { git } from '@asf/seams';
import { FakeForge } from '@asf/seams/fakes';
import { formatLock, loadPackOrThrow, loadWithPack, spec, validateFactory } from '@asf/spec';
import { beforeEach, describe, expect, it } from 'vitest';
import { createAppliedConfig, type PackPolicyLoads } from '../apply.js';
import type { ServiceLogger } from '../context.js';
import { lockedPack } from '../run/checks.js';
import { packAllowed } from './allow.js';
import { createPackSource } from './source.js';

const OWNER = { login: 'owner', id: 1001 };
const CONTROL: Repo = { owner: 'owner', name: 'my-app' };
/** What `poc-setup.sh` pins by default: the owner's own pack repo (§13 call 5). */
const OWN_PACK: Repo = { owner: 'owner', name: 'asf-pack-core' };
const OWN_PACK_URL = 'https://github.com/owner/asf-pack-core';
const TAG = 'v0.3.0';

const PACK_DIR = fileURLToPath(new URL('../../../../../packs/core/', import.meta.url));
function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(join(dir, e.name)) : e.isFile() ? [join(dir, e.name)] : [],
  );
}
function corePackFiles(): Record<string, string> {
  const files: Record<string, string> = {};
  for (const top of ['pack.yaml', 'agents', 'skills', 'kit']) {
    const abs = join(PACK_DIR, top);
    for (const p of top.includes('.') ? [abs] : walk(abs)) files[relative(PACK_DIR, p)] = readFileSync(p, 'utf8');
  }
  return files;
}

function factoryYaml(packUrl: string): string {
  return `apiVersion: asf.dev/v1alpha1
kind: Factory
metadata: { name: owner }
spec:
  packs: { core: { git: ${packUrl}, ref: ${TAG} } }
  policies: [local]
  runners:
    default:
      harness: { type: claude-code, version: "2.1.7" }
      model: tier/coding-mid
      limits: { maxTurns: 60, timeoutMinutes: 45 }
  lanes:
    development: { triggers: [request], agent: core:implementer, intake: core:triage, maxOpenPRs: 2 }
  apps:
    my-app: { repo: . }
`;
}

function policyYaml(allow: readonly string[] | null): string {
  return `apiVersion: asf.dev/v1alpha1
kind: Policy
metadata: { name: local }
spec:
  apps: { my-app: { triggers: [request] } }
  ceilings: { maxTurns: 80, timeoutMinutes: 60, maxOpenPRs: 3, models: [tier/coding-mid] }
${allow ? `  packs: { allow: [${allow.map((a) => JSON.stringify(a)).join(', ')}] }\n` : ''}`;
}

const quiet: ServiceLogger = { info() {}, warn() {}, error() {} };

describe('M2: packs.allow is the same at apply and at the run start check', () => {
  let forge: FakeForge;
  let lock: LockedPack;
  let state: FactoryState;

  beforeEach(async () => {
    forge = new FakeForge({ owner: OWNER });
    const { commit } = await forge.addPackRepo(OWN_PACK, corePackFiles(), TAG);
    const { gitDir } = await forge.mirror(OWN_PACK);
    const listed = (await git(['ls-tree', '-r', '-z', commit], { gitDir })).stdout;
    const entries: PackTreeEntry[] = listed
      .split('\0')
      .filter(Boolean)
      .map((line) => {
        const [meta = '', path = ''] = line.split('\t');
        const [mode = '', , blobSha = ''] = meta.split(' ');
        return { mode, path, blobSha };
      });
    lock = { alias: 'core', git: OWN_PACK_URL, ref: TAG, commit, contentHash: spec.treeHash(entries) };
    state = {
      controlRepo: null,
      appliedCommit: null,
      lastFailedCommit: null,
      paused: false,
      pauseReason: null,
      modelMap: {},
    };
    return () => forge.cleanup();
  });

  async function apply(allow: readonly string[] | null) {
    await forge.addRepo(CONTROL, {
      '.factory/factory.yaml': factoryYaml(OWN_PACK_URL),
      '.factory/policies/local.yaml': policyYaml(allow),
      '.factory/models.yaml': 'provider: anthropic\nplan: seat\ntiers: { tier/coding-mid: model-x }\n',
      '.factory/factory.lock': formatLock({ lockVersion: 1, packs: { core: lock } }),
    });
    // The source as `main.ts` builds it: no `packsAllow` of its own (the built-in default).
    const packSource = createPackSource({ forge, treeHash: (e) => spec.treeHash(e), loadPack: loadPackOrThrow });
    const packPolicies: PackPolicyLoads = {
      preview: (i) => {
        const r = validateFactory(i.files, { commit: i.commit, controlRepo: i.controlRepo });
        return r.config ? { ok: true, config: r.config } : { ok: false, problems: r.problems };
      },
      withPack: (i) => loadWithPack(i),
    };
    const store: Pick<Store, 'getFactoryState' | 'setApplied' | 'setLastFailed'> = {
      getFactoryState: async () => state,
      setApplied: async (i) => {
        state = { ...state, controlRepo: i.controlRepo, appliedCommit: i.commit, modelMap: { ...i.modelMap } };
        return state;
      },
      setLastFailed: async (i) => {
        state = { ...state, lastFailedCommit: i.commit };
        return state;
      },
    };
    const factory = createAppliedConfig({
      controlRepo: CONTROL,
      forge,
      spec,
      store,
      log: quiet,
      packSource,
      packPolicies,
    });
    return { factory, result: await factory.refresh(), packSource };
  }

  it("setup's default (the owner's own pack repo, one allow line) applies and loads for runs", async () => {
    const { factory, result, packSource } = await apply([OWN_PACK_URL]);
    expect(result.problems).toEqual([]);
    expect(result.applied).toBe(true);
    const config = factory.current();
    expect(config?.pack).toEqual(lock);
    if (!config) return;
    // The run start check `lock` (and the executor, which calls the same function).
    const locked = await lockedPack({ packSource }, config);
    expect('pack' in locked && locked.pack.source).toEqual({ commit: lock.commit, contentHash: lock.contentHash });
  });

  it('a `<owner>/*` line resolve accepts is accepted by apply and by the run start check alike', async () => {
    const { factory, result, packSource } = await apply(['https://github.com/owner/*']);
    expect(result.problems).toEqual([]);
    const config = factory.current();
    if (!config) throw new Error('not applied');
    expect('pack' in (await lockedPack({ packSource }, config))).toBe(true);
  });

  it('a pack no line allows is refused at apply with a visible problem, and no run can load it', async () => {
    const { factory, result, packSource } = await apply(null);
    expect(result.applied).toBe(false);
    expect(result.problems.map((p) => p.rule)).toEqual(['resolve.pack-not-allowed']);
    expect(factory.current()).toBeNull();
    // Even given a config that names it, the start check refuses it under the official default.
    const config = { pack: lock, policy: { packsAllow: undefined } } as unknown as Parameters<typeof lockedPack>[1];
    expect(await lockedPack({ packSource }, config)).toEqual({ rules: ['pack-not-allowed'] });
  });

  it('one matcher: the service accepts exactly what resolve accepts', () => {
    const table: [string, string[], boolean][] = [
      [OWN_PACK_URL, ['https://github.com/owner/*'], true],
      [`${OWN_PACK_URL}.git`, [OWN_PACK_URL], true],
      ['https://github.com/owner/a/b', ['https://github.com/owner/*'], false],
      ['https://github.com/other/asf-pack-core', ['https://github.com/owner/*'], false],
      ['https://github.com/owner/asf-pack-core', ['https://github.com/*/asf-pack-core'], true],
      ['https://github.com/owner/x', ['https://github.com/own*/x'], false],
    ];
    for (const [url, allow, want] of table) expect(packAllowed(url, allow), `${url} ${allow}`).toBe(want);
  });
});

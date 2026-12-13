// GH-115 part 1: factory `status` lists the effective decision doors of the last applied config.
// Real spec layers and FakeForge git repos (as apply.test.ts): the default config, a config that
// turns mcp on, and an invalid policy pushed after a valid one, which never applies, so the doors
// stay those of the last valid version. `cli` is in the list each time. The `config` view shows the
// same doors with their origin.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ACTIONS, ConfigViewSchema, type FactoryState, type Repo, type Store } from '@asf/api';
import { FakeForge } from '@asf/seams/fakes';
import { spec } from '@asf/spec';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildConfigView, createAppliedConfig, type FactoryConfig } from '../apply.js';
import type { ServiceContext, ServiceLogger } from '../context.js';
import { type FactoryHealth, status } from './status.js';

const FIXTURE = fileURLToPath(new URL('../../../spec/src/testing/fixtures/v0.1/.factory/', import.meta.url));
const read = (p: string) => readFileSync(join(FIXTURE, p), 'utf8');
const LOCAL = read('policies/local.yaml');
const GOOD_FILES: Record<string, string> = {
  '.factory/factory.yaml': read('factory.yaml'),
  '.factory/policies/local.yaml': LOCAL,
  '.factory/models.yaml': read('models.yaml'),
};
const OWNER = { login: 'owner', id: 1001 };
const REPO: Repo = { owner: 'owner', name: 'my-app' };

/** The fixture's local policy with `decisionDoors` set to `doors` (YAML flow list). */
const withDoors = (doors: string) => `${LOCAL.trimEnd()}\n  decisionDoors: ${doors}\n`;

const quiet: ServiceLogger = { info() {}, warn() {}, error() {} };

let forge: FakeForge;
let state: FactoryState;

const store = {
  getFactoryState: async () => ({ ...state, modelMap: { ...state.modelMap } }),
  async setApplied(i: Parameters<Store['setApplied']>[0]) {
    state = { ...state, controlRepo: i.controlRepo, appliedCommit: i.commit, modelMap: { ...i.modelMap } };
    return state;
  },
  async setLastFailed(i: Parameters<Store['setLastFailed']>[0]) {
    state = { ...state, lastFailedCommit: i.commit };
    return state;
  },
  countRunsStartedSince: async () => 0,
  countSessionVerifyStepsSince: async () => 0,
  getRunningStep: async () => null,
  listWorkItems: async () => [],
};

const health = async (): Promise<FactoryHealth> => ({
  postgres: { status: 'ok' },
  vm: { status: 'ok' },
  harnessPin: { status: 'ok', pinned: null, found: null },
  config: { status: 'ok', appliedCommit: null, lastFailedCommit: null },
  ciCheck: [],
  extraUsageOffConfirmedAt: null,
});

function ctxOf(factory: FactoryConfig): ServiceContext {
  return {
    store,
    factory,
    clock: { now: () => new Date('2026-12-12T10:00:00.000Z') },
    config: { controlRepo: REPO, owner: OWNER, dailyRunCap: 10 },
    pack: { sessionKitText: 'kit\n' },
    budget: {},
    log: quiet,
  } as unknown as ServiceContext;
}

async function doorsOf(factory: FactoryConfig) {
  const s = await status(ctxOf(factory), {}, health, { door: 'cli' });
  if (s.kind !== 'factory') throw new Error('expected factory status');
  expect(ACTIONS.status.output.safeParse(s).success).toBe(true);
  return s.decisionDoors;
}

async function configDoorsOf(factory: FactoryConfig) {
  const view = await buildConfigView(ctxOf(factory), 'http://127.0.0.1:7462/mcp');
  expect(ConfigViewSchema.safeParse(view).success).toBe(true);
  return view.decisionDoors;
}

const push = (files: Record<string, string>) => forge.pushAs(REPO, 'main', { authorId: OWNER.id, files });
const make = () => createAppliedConfig({ controlRepo: REPO, forge, spec, store, log: quiet });

beforeEach(async () => {
  forge = new FakeForge({ owner: OWNER });
  state = {
    controlRepo: null,
    appliedCommit: null,
    lastFailedCommit: null,
    paused: false,
    pauseReason: null,
    modelMap: {},
  };
});
afterEach(async () => {
  await forge.cleanup();
});

describe('GH-115 part 1: decision doors in factory status', () => {
  it('no config applied yet: the default, cli and console', async () => {
    await forge.addRepo(REPO, GOOD_FILES);
    expect(await doorsOf(make())).toEqual(['cli', 'console']);
  });

  it('the default config (no decisionDoors): exactly cli and console, origin default', async () => {
    await forge.addRepo(REPO, GOOD_FILES);
    const applied = make();
    expect((await applied.refresh()).applied).toBe(true);
    expect(applied.current()?.policy.decisionDoors).toEqual(['cli', 'console']);
    expect(await doorsOf(applied)).toEqual(['cli', 'console']);
    expect(await configDoorsOf(applied)).toEqual({ doors: ['cli', 'console'], origin: 'default' });
  });

  it('a config with mcp: the policy list, origin policy', async () => {
    await forge.addRepo(REPO, { ...GOOD_FILES, '.factory/policies/local.yaml': withDoors('[cli, console, mcp]') });
    const applied = make();
    expect((await applied.refresh()).applied).toBe(true);
    expect(await doorsOf(applied)).toEqual(['cli', 'console', 'mcp']);
    expect(await configDoorsOf(applied)).toEqual({ doors: ['cli', 'console', 'mcp'], origin: 'policy' });
  });

  it('listed out of order: shown in the order cli, console, mcp, chat', async () => {
    await forge.addRepo(REPO, { ...GOOD_FILES, '.factory/policies/local.yaml': withDoors('[chat, mcp, cli]') });
    const applied = make();
    expect((await applied.refresh()).applied).toBe(true);
    expect(await doorsOf(applied)).toEqual(['cli', 'mcp', 'chat']);
  });

  it('an invalid policy after a valid one never applies: the last valid doors stay, cli with them', async () => {
    await forge.addRepo(REPO, { ...GOOD_FILES, '.factory/policies/local.yaml': withDoors('[cli, mcp]') });
    const applied = make();
    expect((await applied.refresh()).applied).toBe(true);
    expect(await doorsOf(applied)).toEqual(['cli', 'mcp']);

    for (const [doors, message] of [
      ['[console, mcp]', 'decisionDoors must include cli'],
      ['[cli, web]', "decisionDoors: unknown door 'web'"],
    ] as const) {
      const bad = await push({ '.factory/policies/local.yaml': withDoors(doors) });
      const r = await applied.refresh();
      expect(r.applied, doors).toBe(false);
      expect(r.commit).toBe(bad);
      expect(r.problems.map((p) => p.message).join('\n')).toContain(message);
      expect(await doorsOf(applied)).toEqual(['cli', 'mcp']);
      expect(await configDoorsOf(applied)).toEqual({ doors: ['cli', 'mcp'], origin: 'policy' });
    }
  });

  it('an invalid policy as the first config: the default, cli and console', async () => {
    await forge.addRepo(REPO, { ...GOOD_FILES, '.factory/policies/local.yaml': withDoors('[]') });
    const applied = make();
    const r = await applied.refresh();
    expect(r.applied).toBe(false);
    expect(r.problems.map((p) => p.message).join('\n')).toContain('decisionDoors must not be empty');
    expect(applied.current()).toBeNull();
    expect(await doorsOf(applied)).toEqual(['cli', 'console']);
  });

  it('GH-120: the sign-in client, only when the console can really decide', async () => {
    const identityApp = { clientId: 'Iv23identity', kind: 'github-app' as const };
    const signIn = async (applied: FactoryConfig, token: boolean, app: typeof identityApp | undefined) => {
      const ctx = ctxOf(applied);
      const config = { ...ctx.config, ...(app ? { identityApp: app } : {}) };
      const view = await buildConfigView({ ...ctx, config }, 'http://127.0.0.1:7462/mcp', token);
      expect(ConfigViewSchema.safeParse(view).success).toBe(true);
      return view.consoleSignIn;
    };
    await forge.addRepo(REPO, GOOD_FILES);
    const applied = make();
    await applied.refresh();
    expect(await signIn(applied, true, identityApp)).toEqual(identityApp);
    expect(await signIn(applied, false, identityApp)).toBeUndefined();
    expect(await signIn(applied, true, undefined)).toBeUndefined();
    await push({ '.factory/policies/local.yaml': withDoors('[cli, mcp]') });
    expect((await applied.refresh()).applied).toBe(true);
    expect(await signIn(applied, true, identityApp)).toBeUndefined();
  });
});

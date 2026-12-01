// The registered `replay` module (V8-10 wiring): `createReplay` over the context, its parts read from
// the applied config. A Ship caller reaches the planner; anyone else, or a people error, is refused;
// with no baseline test command (the owner call) no set is planned; the runner facts are a live
// run's. The module never holds the forge or the tracker (inv-80, structural).
import type { ActionName, EffectiveConfig, HttpActionName } from '@asf/api';
import { ApiError } from '@asf/api';
import { describe, expect, it } from 'vitest';
import { deployConfig, keyConfig, MODEL, RecordingLog, T0 } from '../budget/testing/world.js';
import type { ActionHandler, Http, People, ServiceContext } from '../context.js';
import { notWiredLaunchParts } from '../launch-context.js';
import {
  readCandidates,
  replayExtrasFromContext,
  replayModule,
  replayModuleWith,
  replayRunners,
  replayStoreOf,
} from './index.js';
import { MemoryReplayStore } from './testing/memory-store.js';
import { APP_COMMIT, briefFor, FakeReplayExecutor, mergeCommitOf, REPO, SHIP } from './testing/world.js';

const ROUTES = { 'anthropic-api': { name: 'anthropic-api' } } as unknown as ServiceContext['routes'];

function shipPeople(): People {
  return {
    levelOf: async () => ({ kind: 'level', level: 'ship' }) as never,
    authorize: async (_id: number, _a: ActionName) => ({
      ok: true,
      person: { opaqueId: '0f8b7a52-0b7e-4c47-9d0e-3d4b8e5a6c71', level: 'ship' },
    }),
    stepStart: async () => ({ go: true, level: 'ship' }),
  };
}

/** A context with only what the replay module reads; everything else is absent (it must not be read). */
function ctxWith(o: { people: People; config?: EffectiveConfig | null; items?: number }) {
  const store = new MemoryReplayStore();
  for (let n = 1; n <= (o.items ?? 3); n += 1) {
    const b = briefFor(n);
    store.briefs.set(b.id, b);
    store.candidates.push({
      key: `ASF-${n}`,
      app: 'shop',
      agent: 'core:implementer',
      mergedAt: new Date(T0.getTime() - n * 3_600_000),
      private: false,
      cancelled: false,
      briefId: b.id,
      appCommit: APP_COMMIT,
      mergeCommit: mergeCommitOf(n),
      mergedFiles: ['src/add.sh', 'test/check.sh'],
    });
  }
  const config = o.config === undefined ? { ...keyConfig(), apps: { shop: { repo: REPO } } } : o.config;
  const ctx = {
    store,
    steps: new FakeReplayExecutor(store),
    people: o.people,
    factory: { current: () => config },
    routes: ROUTES,
    config: { deploy: deployConfig(true) },
    sandbox: {},
    proxy: {},
    publisher: { checkout: async () => null },
    budget: { mayStart: () => ({ ok: true }) },
    control: { paused: async () => false },
    clock: { now: () => T0 },
    log: new RecordingLog(),
  } as unknown as ServiceContext;
  return { ctx, store };
}

function registered(m: ReturnType<typeof replayModuleWith>, ctx: ServiceContext): ActionHandler<'replay'> {
  const handlers = new Map<string, unknown>();
  const http: Http = {
    handle<N extends HttpActionName>(name: N, h: ActionHandler<N>) {
      handlers.set(name, h);
    },
  };
  m.register(ctx, http);
  const h = handlers.get('replay');
  if (!h) throw new Error('replay not registered');
  return h as ActionHandler<'replay'>;
}

async function refusal(p: Promise<unknown>): Promise<ApiError> {
  const e = await p.then(
    () => null,
    (x: unknown) => x,
  );
  expect(e).toBeInstanceOf(ApiError);
  return e as ApiError;
}

describe('replayRunners', () => {
  it('is the config’s Runner as a live run fixes it: route, tier, model, harness, meter, cap, time', () => {
    const { ctx } = ctxWith({ people: shipPeople() });
    expect(replayRunners(ctx, keyConfig())).toEqual({
      default: {
        name: 'default',
        route: 'anthropic-api',
        modelTier: 'tier/coding-mid',
        modelId: MODEL,
        harness: { type: 'claude-code', version: '2.1.0' },
        meterMode: 'usage',
        maxBudgetUsd: 6,
        timeoutMs: 45 * 60_000,
      },
    });
  });

  it('is empty when a live run could not start either: no dollar cap, no model ID, route not wired', () => {
    const { ctx } = ctxWith({ people: shipPeople() });
    expect(replayRunners(ctx, keyConfig({}, null))).toEqual({});
    expect(replayRunners(ctx, keyConfig({ tiers: {} }))).toEqual({});
    expect(replayRunners({ ...ctx, routes: {} as ServiceContext['routes'] }, keyConfig())).toEqual({});
  });
});

describe('replayModule', () => {
  it('registers the action and a tick; the default wiring is not the wave-A refusal', async () => {
    expect(replayModule.name).toBe('replay');
    expect(typeof replayModule.tick).toBe('function');
    const { ctx } = ctxWith({ people: shipPeople() });
    const e = await refusal(registered(replayModule, ctx)({ runner: 'next' }, SHIP));
    expect(e.rule).not.toBe('replay-not-built');
  });

  it('a caller below Ship, or a people error, is refused before anything is read or planned', async () => {
    const { ctx, store } = ctxWith({ people: notWiredLaunchParts().people });
    const e = await refusal(registered(replayModuleWith(), ctx)({ runner: 'next' }, SHIP));
    expect([e.code, e.rule]).toEqual(['forbidden', 'level']);
    expect(await store.openReplaySets()).toEqual([]);
  });

  it('with no baseline test command (the owner call) every item is left out and no set is fixed', async () => {
    const { ctx, store } = ctxWith({ people: shipPeople() });
    expect(replayExtrasFromContext(ctx).apps()).toEqual({ shop: { repo: REPO, testCommand: null } });
    const read = await readCandidates(replayStoreOf(ctx.store), replayExtrasFromContext(ctx).apps(), T0);
    expect(read.candidates).toEqual([]);
    expect(read.excluded.map((x) => x.reason)).toEqual(['no-test-command', 'no-test-command', 'no-test-command']);
    const e = await refusal(registered(replayModuleWith(), ctx)({ runner: 'next' }, SHIP));
    expect(e.code).toBe('refused');
    expect(await store.openReplaySets()).toEqual([]);
  });

  it('with a test command the planner is reached; `next` is refused until the config names it', async () => {
    const { ctx, store } = ctxWith({ people: shipPeople() });
    const m = replayModuleWith({ testCommand: (app) => (app === 'shop' ? 'sh test/check.sh' : null) });
    const e = await refusal(registered(m, ctx)({ runner: 'next' }, SHIP));
    expect(e.code).toBe('refused');
    expect(e.rule).toContain('unknown-runner');
    expect(await store.openReplaySets()).toEqual([]);
    // No applied config: no runner is registered.
    const none = ctxWith({ people: shipPeople(), config: null });
    expect((await refusal(registered(m, none.ctx)({ runner: 'next' }, SHIP))).rule).toBe('no-config');
    // The tick with no open set does nothing.
    await m.tick?.(ctx);
    expect(await store.openReplaySets()).toEqual([]);
  });
});

describe('security review 1: the replay Ship check reads the acting person', () => {
  it("a door-bound person's level is theirs; only a call with no person reads the owner", async () => {
    const { replayPeopleOf } = await import('./types.js');
    const asked: number[] = [];
    const people = replayPeopleOf({
      authorize: async (id: number) => {
        asked.push(id);
        return { ok: true, person: { opaqueId: '0b8a2d5e-2f0e-4c1a-9d7e-1f2a3b4c5d6e', level: 'ship' } } as const;
      },
    });
    const base = { door: 'cli', owner: { login: 'octo', id: 7 }, actor: 'service' } as const;
    expect(
      await people.levelOf({ ...base, person: { opaqueId: '0b8a2d5e-2f0e-4c1a-9d7e-1f2a3b4c5d6e', level: 'propose' } }),
    ).toBe('propose');
    expect(asked).toEqual([]);
    expect(await people.levelOf(base)).toBe('ship');
    expect(asked).toEqual([7]);
  });
});

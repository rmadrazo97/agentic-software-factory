// The `replay` module as the service registers it (plan-v0.8 3.6, V8-10): `createReplay` over the
// context, its v0.8 parts read from the applied config at each call. The module takes from the
// context only what `replayDepsFromContext` names, plus the store's replay queries, the step
// executor's replay form, the level read, the locked pack's build sentence and one read-only mirror
// read (the merged change's paths, request V8-1 §3): never a forge write, the tracker or a publish
// (inv-80, structural).
import type { EffectiveConfig } from '@asf/api';
import { git } from '@asf/seams';
import { meterModeOf } from '../budget/facts.js';
import type { Module, ServiceContext } from '../context.js';
import { lockedPack } from '../run/checks.js';
import { runBudgetUsd, selectedRoute } from '../run/key-route.js';
import type { GraderOptions } from './grader.js';
import {
  createReplay,
  INCUMBENT_RUNNER,
  REPLAY_DEFAULT_SET_SIZE,
  type ReplayExtras,
  type ReplayModule,
  replayDepsFromContext,
} from './replay.js';
import { type ReplayAppFacts, type ReplayRunnerFacts, replayPeopleOf, replayStoreOf } from './types.js';

/** The candidate runner's name (plan §4: `runners.next`). */
export const CANDIDATE_RUNNER = 'next';

/**
 * Where an app's baseline test command comes from. The plan names none (onboarding keeps commands
 * in `AGENTS.md`, prose, and "the service reads only" `repo`, `path`, `environment`): an owner call,
 * recorded in `core/.build/notes/V8-F.md`. Until it is made the default is none, so every item is
 * left out (`no-test-command`) and a set is refused (`no-items`): replay fails closed.
 */
export type ReplayTestCommandSource = (app: string, config: EffectiveConfig) => string | null;

export interface ReplayWiring {
  testCommand?: ReplayTestCommandSource;
  grader?: GraderOptions;
}

/**
 * The runners a replay re-runs on, by name, from the applied config as a live run fixes them (route,
 * tier, model, harness, meter mode, dollar cap: inv-67). `default` is the config's Runner; `next`
 * the candidate (`runners.next`, `EffectiveConfig.nextRunner`), absent when the factory declares
 * none (a set for it is then refused `unknown-runner`). Both run on the route the model map selects.
 * A runner the service could not start a live run on (no route wired, no model ID, no dollar cap)
 * is absent too.
 */
export function replayRunners(
  ctx: Pick<ServiceContext, 'routes' | 'config'>,
  config: EffectiveConfig,
): Record<string, ReplayRunnerFacts> {
  const out: Record<string, ReplayRunnerFacts> = {};
  const route = selectedRoute(config);
  if (route === null || ctx.routes[route]?.name !== route) return out;
  const runners: [string, EffectiveConfig['runner'] | undefined][] = [
    [INCUMBENT_RUNNER, config.runner],
    [CANDIDATE_RUNNER, config.nextRunner],
  ];
  for (const [name, runner] of runners) {
    if (!runner) continue;
    const tier = runner.model;
    const modelId = Object.hasOwn(config.models.tiers, tier) ? config.models.tiers[tier] : undefined;
    // The dollar cap a live run of this runner would carry (`runBudgetUsd` reads `config.runner`).
    const maxBudgetUsd = runBudgetUsd({ ...config, runner });
    if (!modelId || maxBudgetUsd === null) continue;
    out[name] = {
      name,
      route,
      modelTier: tier,
      modelId,
      harness: { type: runner.harness.type, version: runner.harness.version },
      meterMode: meterModeOf(ctx.config.deploy, config.models.provider),
      maxBudgetUsd,
      timeoutMs: runner.timeoutMinutes * 60_000,
    };
  }
  return out;
}

/** The parts `replayDepsFromContext` does not take from the context itself. */
export function replayExtrasFromContext(ctx: ServiceContext, w: ReplayWiring = {}): ReplayExtras {
  const testCommand = w.testCommand ?? (() => null);
  return {
    store: replayStoreOf(ctx.store),
    steps: ctx.steps,
    people: replayPeopleOf(ctx.people),
    factoryCommit: () => ctx.factory.current()?.commit ?? null,
    runners() {
      const config = ctx.factory.current();
      return config ? replayRunners(ctx, config) : null;
    },
    apps() {
      const config = ctx.factory.current();
      const out: Record<string, ReplayAppFacts> = {};
      if (!config) return out;
      for (const [name, a] of Object.entries(config.apps)) {
        out[name] = { repo: { owner: a.repo.owner, name: a.repo.name }, testCommand: testCommand(name, config) };
      }
      return out;
    },
    deny() {
      return [...(ctx.factory.current()?.policy.deny ?? [])];
    },
    // Request V8-1 §3: the merged change's paths from the app's mirror (plumbing, read-only).
    async mergedFiles(repo, mergeCommit) {
      if (!/^[0-9a-f]{40}$/.test(mergeCommit)) return [];
      const { gitDir } = await ctx.forge.mirror({ owner: repo.owner, name: repo.name });
      const r = await git(['diff-tree', '--no-commit-id', '--name-only', '-r', '-z', `${mergeCommit}^`, mergeCommit], {
        gitDir,
      });
      return r.stdout.split('\0').filter((p) => p !== '');
    },
    setSize: () => REPLAY_DEFAULT_SET_SIZE,
    // The locked pack's fixed build sentence; no lock (or an unloadable one) fails the run `infra`.
    async stdin() {
      const config = ctx.factory.current();
      if (!config) throw new Error('replay: no applied config');
      const locked = await lockedPack(ctx, config);
      if ('rules' in locked) throw new Error('replay: no locked pack');
      return locked.pack.stdin.build;
    },
  };
}

/** The module: the action (Ship level) and one replay run per tick, behind live work. */
export function replayModuleWith(w: ReplayWiring = {}): Module {
  let replay: ReplayModule | null = null;
  return {
    name: 'replay',
    register(ctx, http) {
      const r = createReplay(replayDepsFromContext(ctx, replayExtrasFromContext(ctx, w)), w.grader);
      replay = r;
      http.handle('replay', (input, caller) => r.invoke(input, caller));
    },
    async tick() {
      await replay?.tick();
    },
  };
}

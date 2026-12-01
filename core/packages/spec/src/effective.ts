// Builds the `EffectiveConfig` (api) from a tree that passed all five layers. Only enforced
// leaves appear in it. A ceiling no policy sets adds no constraint, so the effective ceiling is
// the setting it would bound; v0.5's `ceilings.tools` is the exception (unset allows no tool), and
// the raise caps fall back to the built-in default. v0.6: the sandbox ceilings read fail closed when
// unset (`vm`, `none`, no host), and `lane.sandbox` is the default Runner's block narrowed to them
// (sandbox.ts). v0.7: `runner.limits.maxBudgetUsd` when the default runner states it, and
// `policy.ceilings.maxBudgetUsd` when a policy sets it; unset stays unset (no key-route run starts:
// fail closed, never the setting it bounds). The model map's prices and monthly cap on a key route.
// v0.8 (plan-v0.8 §4, 3.5): `policy.levels` when a policy sets them (absent: no level from teams),
// each app's `credentials` when set (absent: none), `policy.history` always (the built-in default
// `aggregates`; anything but `none` or `aggregates` reads `none`, fail closed), and `nextRunner`,
// the candidate runner `runners.next`, when the factory declares one.
import type {
  CorePack,
  EffectiveConfig,
  EffectiveLevels,
  EffectivePolicy,
  EffectiveRunner,
  HistoryMode,
  LockedPack,
  PolicySpec,
  Repo,
  Tier,
} from '@asf/api';
import { HISTORY_MODES, RAISE_DEFAULTS } from '@asf/api';
import { DEFAULT_APP_TRIGGERS } from './combine/table.js';
import type { CombinedPolicy } from './combine.js';
import { policiesInForce, toCombined, treePolicy } from './combine.js';
import type { Factory, Lane, Runner } from './generated/factory.js';
import { toEffectiveModelMap } from './model-map.js';
import type { ModelMapV07 } from './model-route.js';
import { effectiveSandbox, effectiveSandboxCeilings } from './sandbox.js';
import { laneKind, parseGitHubUrl, V01_POLICY, V01_REQUEST_LANE, V05_TOOLS, V08_NEXT_RUNNER } from './subset-table.js';
import type { Tree } from './tree.js';

/** Thrown when the tree lacks what the subset layer guarantees: a bug, never user input. */
export class EffectiveConfigError extends Error {}

function need<T>(value: T | undefined | null, what: string): T {
  if (value === undefined || value === null) throw new EffectiveConfigError(`validated tree lacks ${what}`);
  return value;
}

function repoOf(value: string, controlRepo: Repo): Repo {
  if (value === '.') return { ...controlRepo };
  return need(parseGitHubUrl(value), `a GitHub repo for ${value}`);
}

/** v0.8: the effective configuration (`EffectiveConfig.nextRunner` is in the api now, request V8-2 §1). */
export type SpecEffectiveConfig = EffectiveConfig;

/** v0.8: the candidate runner of a configuration `SpecApi.load` built, or null when none is declared. */
export function nextRunnerOf(config: EffectiveConfig): EffectiveRunner | null {
  return config.nextRunner ?? null;
}

/** v0.8: the combined history as the service applies it; unknown or `full` reads `none` (fail closed). */
export function effectiveHistory(history: string | null): HistoryMode {
  const h = history ?? 'aggregates';
  return (HISTORY_MODES as readonly string[]).includes(h) ? (h as HistoryMode) : 'none';
}

/** v0.8: `levels.*` as `EffectivePolicy.levels`; a level no policy sets holds nobody. Null: none set. */
export function effectiveLevels(levels: CombinedPolicy['levels']): EffectiveLevels | null {
  if (!levels) return null;
  return { ship: [...(levels.ship ?? [])], build: [...(levels.build ?? [])], propose: [...(levels.propose ?? [])] };
}

function effectiveRunner(runner: Runner, what: string): EffectiveRunner {
  return {
    harness: { type: 'claude-code', version: runner.harness.version },
    model: runner.model,
    maxTurns: need(runner.limits?.maxTurns, `${what} limits.maxTurns`),
    timeoutMinutes: need(runner.limits?.timeoutMinutes, `${what} limits.timeoutMinutes`),
    ...(runner.limits?.maxBudgetUsd !== undefined ? { limits: { maxBudgetUsd: runner.limits.maxBudgetUsd } } : {}),
  };
}

/** What the resolve layer found for packs (resolve/packs.ts). */
export interface EffectivePacks {
  /** The locked `core` entry, or null (no lock: every run fails start check `lock`). */
  pack: LockedPack | null;
  /** The effective `packs.allow`. */
  allow: string[];
  /** The listed core pack policies, looked up in the loaded pack (none before it loads). */
  policies?: readonly PolicySpec[];
  /**
   * v0.5: the loaded pack's implementer `spec.tools` (`PackAgent.tools`). Absent: the pack is not
   * loaded, and `lane.agentTools` is left out (read as none, fail closed).
   */
  agentTools?: readonly string[];
}

/**
 * The effective agent's tools (`EffectiveLane.agentTools`): the pack Agent's list, kept to the
 * names the subset table admits (`raise`) and deduplicated. A local Agent file is refused, so
 * nothing narrows or widens the pack's list here.
 */
export function effectiveAgentTools(tools: readonly string[] | undefined): string[] {
  return [...new Set((tools ?? []).filter((t) => V05_TOOLS.includes(t)))];
}

/**
 * v0.5: `config` with `lane.agentTools` from the loaded pack (`CorePack.agents.implementer.tools`),
 * for a caller that loads the pack after `SpecApi.load` (the service's apply). No pack: none.
 */
export function withPackAgentTools(config: EffectiveConfig, pack: Pick<CorePack, 'agents'> | null): EffectiveConfig {
  return { ...config, lane: { ...config.lane, agentTools: effectiveAgentTools(pack?.agents.implementer.tools) } };
}

export function buildEffectiveConfig(
  tree: Tree,
  commit: string,
  controlRepo: Repo,
  packs: EffectivePacks,
): SpecEffectiveConfig {
  const factory = need(tree.factory, 'factory.yaml').parsed.value as Factory;
  const spec = factory.spec;
  const runner = spec.runners.default;
  const maxTurns = need(runner.limits?.maxTurns, 'limits.maxTurns');
  const timeoutMinutes = need(runner.limits?.timeoutMinutes, 'limits.timeoutMinutes');
  // v0.8: an unset ceiling falls back to the setting it would bound, over both runners.
  const next = spec.runners[V08_NEXT_RUNNER];
  const nextLimit = (k: 'maxTurns' | 'timeoutMinutes') => next?.limits?.[k] ?? 0;

  const lanes = Object.values(spec.lanes);
  const request = need(
    lanes.find((l) => laneKind(l) === 'request'),
    'a request lane',
  );
  const session: Lane | undefined = lanes.find((l) => laneKind(l) === 'session');
  const laneMax = need(request.maxOpenPRs, 'the request lane maxOpenPRs');

  const inForce = policiesInForce(tree);
  if (inForce.length !== 1 || inForce[0]?.fileName !== V01_POLICY) {
    throw new EffectiveConfigError('validated tree lacks exactly the local policy');
  }
  const combined = toCombined(treePolicy(tree, packs.policies ?? []));
  const levels = effectiveLevels(combined.levels);
  const policy: EffectivePolicy = {
    name: V01_POLICY,
    apps: Object.fromEntries(
      [...combined.apps].map(([app, gate]) => [
        app,
        {
          triggers: [...(gate.triggers ?? DEFAULT_APP_TRIGGERS)],
          // v0.8: set only when a policy lists credentials, so an app without any is as before.
          ...(gate.credentials !== null ? { credentials: [...gate.credentials] } : {}),
          // Decision 75: set only when the repo is marked review-optional (absent: required).
          ...(gate.reviews === 'optional' ? { reviews: gate.reviews } : {}),
        },
      ]),
    ),
    ...(levels ? { levels } : {}),
    history: effectiveHistory(combined.history),
    areas: combined.areas
      .filter((a): a is { apps: string[] | null; paths: string[]; maxTier: Tier } => a.maxTier !== null)
      .map((a) => ({ apps: a.apps, paths: a.paths, maxTier: a.maxTier })),
    approveMerge: combined.approveMerge
      ? {
          maxLines: need(combined.approveMerge.maxLines, 'approveMerge.maxLines'),
          require: combined.approveMerge.require,
        }
      : null,
    // v0.5: read for the would-auto-merge report. Decision 68: `mode`, the switch; unset is
    // `report-only` (nothing merges by it, inv-43).
    autoMerge: combined.autoMerge
      ? {
          apps: combined.autoMerge.apps,
          paths: need(combined.autoMerge.paths, 'autoMerge.paths'),
          maxLines: need(combined.autoMerge.maxLines, 'autoMerge.maxLines'),
          require: combined.autoMerge.require,
          ...(combined.autoMerge.mode ? { mode: combined.autoMerge.mode } : {}),
        }
      : null,
    ceilings: {
      maxTurns: combined.ceilings.maxTurns ?? Math.max(maxTurns, nextLimit('maxTurns')),
      timeoutMinutes: combined.ceilings.timeoutMinutes ?? Math.max(timeoutMinutes, nextLimit('timeoutMinutes')),
      // With no ceiling set, the larger lane number, so the service's
      // min(lane, ceiling) never clamps a number that validation accepted.
      maxOpenPRs: combined.ceilings.maxOpenPRs ?? Math.max(laneMax, session?.maxOpenPRs ?? 0),
      models: combined.ceilings.models ?? [...new Set([runner.model, ...(next ? [next.model] : [])])],
      // v0.5: the built-in default sets both caps; the fallback is the same default.
      maxRaisedPerDay: combined.ceilings.maxRaisedPerDay ?? RAISE_DEFAULTS.perDay,
      maxOpenRaised: combined.ceilings.maxOpenRaised ?? RAISE_DEFAULTS.open,
      // Unset: no tool at all, so no raise (plan-v0.5 §13 call 8). Never the setting it bounds.
      tools: combined.ceilings.tools,
      // v0.6 (3.6): the floor and the egress bounds the service's gates read.
      ...effectiveSandboxCeilings(combined.ceilings),
      // v0.7: unset is left out: no key-route run starts (api), never a fallback.
      ...(combined.ceilings.maxBudgetUsd !== null ? { maxBudgetUsd: combined.ceilings.maxBudgetUsd } : {}),
    },
    deny: combined.deny,
    packsAllow: [...packs.allow],
  };

  return {
    commit,
    runner: effectiveRunner(runner, 'runners.default'),
    // v0.8: the candidate runner, for replay only (never live work).
    ...(next ? { nextRunner: effectiveRunner(next, `runners.${V08_NEXT_RUNNER}`) } : {}),
    lane: {
      name: V01_REQUEST_LANE,
      triggers: ['request'],
      agent: 'core:implementer',
      intake: 'core:triage',
      maxOpenPRs: laneMax,
      ...(packs.agentTools ? { agentTools: effectiveAgentTools(packs.agentTools) } : {}),
      // v0.6: the request lane runs on the default runner (v0.1 has one).
      sandbox: effectiveSandbox(runner.sandbox, combined.ceilings),
    },
    attended: session?.maxOpenPRs !== undefined ? { maxOpenPRs: session.maxOpenPRs } : null,
    // v0.3: each app's allowed triggers, copied from the policy (onboarding level 1 is []).
    apps: Object.fromEntries(
      Object.entries(spec.apps ?? {}).map(([name, app]) => [
        name,
        {
          repo: repoOf(app.repo, controlRepo),
          triggers: [...need(policy.apps[name], `apps.${name} in the local policy`).triggers],
        },
      ]),
    ),
    policy,
    models: toEffectiveModelMap(need(tree.models, 'models.yaml').parsed.value as ModelMapV07),
    pack: packs.pack === null ? null : { ...packs.pack },
  };
}

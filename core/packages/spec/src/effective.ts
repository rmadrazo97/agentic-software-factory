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
// v0.8 agentic defence (plan-v0.8-security §5 VS-1; inv-92): `effectiveAlertSources`, the alert
// sources in force: a `DeployConfig.hooks` source of kind `alert` naming an app whose merged
// triggers list `alert`. Log watch is off unless both switches are merged; neither alone starts a
// run. `factory.yaml` lanes stay request and session only (the subset table), so the lane is the
// source's own name for the run's `scan` input.
// v1.x CHT (decision 65): `chat.history` when the factory writes `chat` (default false).
import type {
  CorePack,
  EffectiveAppSkill,
  EffectiveConfig,
  EffectiveLevels,
  EffectivePolicy,
  EffectiveRunner,
  HistoryMode,
  HookAlertCaps,
  HookAuth,
  HooksConfig,
  LockedPack,
  PolicySpec,
  Repo,
  Tier,
} from '@asf/api';
import {
  DEFAULT_DECISION_DOORS,
  HISTORY_MODES,
  HOOK_ALERT_CAPS,
  LOG_WATCH_ALERT_FIELDS,
  orderDecisionDoors,
  RAISE_DEFAULTS,
  REVIEW_FIX_ON_DEFAULT,
} from '@asf/api';
// AU-8: an app's attached skills.
import { effectiveAppSkills } from './app-skills.js';
import { DEFAULT_APP_TRIGGERS } from './combine/table.js';
import type { CombinedPolicy } from './combine.js';
import { autopilotOf, policiesInForce, toCombined, treePolicy } from './combine.js';
import type { Factory, Lane, Runner } from './generated/factory.js';
import { toEffectiveModelMap } from './model-map.js';
import type { ModelMapV07 } from './model-route.js';
import { effectiveSandbox, effectiveSandboxCeilings } from './sandbox.js';
import { laneKind, parseGitHubUrl, V01_POLICY, V01_REQUEST_LANE, V05_TOOLS, V08_NEXT_RUNNER } from './subset-table.js';
import type { ManifestFile, Tree } from './tree.js';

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
  /** v0.8 agentic defence: the locked `security` add-on entry (`resolvePacks`); absent: off. */
  security?: LockedPack<'security'>;
  /** v1.x NPR: the locked `new-product` add-on entry (`resolvePacks`); absent: off. */
  newProduct?: LockedPack<'new-product'>;
  /** AU-19: the locked `visual` add-on entry (`resolvePacks`); absent: off. */
  visual?: LockedPack<'visual'>;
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
  // v1.x TRG: the scan lanes (one `schedule` or `alert` trigger each, with an agent), by name.
  const scanLanes = Object.entries(spec.lanes).flatMap(([name, l]) => {
    const kind = laneKind(l);
    return (kind === 'schedule' || kind === 'alert') && typeof l.agent === 'string'
      ? [[name, { trigger: kind, agent: l.agent }] as const]
      : [];
  });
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
          // v1.x MAP: set only when a policy lists readers; absent stays absent (X1).
          ...(gate.readers !== null ? { readers: [...gate.readers] } : {}),
          // Onboarding level 1: set only when marked (absent: a test baseline, or an older app).
          ...(gate.untested ? { untested: true as const } : {}),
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
    // Issue 24: set only when a local policy declares secret-scan fixtures (absent stays absent).
    ...(combined.secretScan !== null ? { onboarding: { secretScan: combined.secretScan } } : {}),
    // Draft decision 94: set only when a local policy declares CI runners (absent stays absent).
    ...(combined.ciRunners !== null ? { ciRunners: combined.ciRunners } : {}),
    // AU-1: set only when a local policy declares them (absent stays absent: X-1).
    ...(combined.autoAccept !== null ? { autoAccept: combined.autoAccept } : {}),
    ...(combined.acceptFromTracker !== null ? { acceptFromTracker: combined.acceptFromTracker } : {}),
    // GH-115 part 1: always set, in the order of DECISION_DOORS; the default (cli, console) when no
    // local policy sets it. A refused value never gets here (the whole config is refused).
    decisionDoors: orderDecisionDoors(combined.decisionDoors ?? DEFAULT_DECISION_DOORS),
    ...(combined.decisionDoors !== null ? { decisionDoorsSet: true as const } : {}),
    // autonomy AU-3, AU-4: each set only when a local policy sets it (absent stays absent).
    ...(combined.fixSteps !== null ? { fixSteps: combined.fixSteps } : {}),
    // S-M5: the conflict fix budget, set only when a local policy sets it (absent stays absent: X-1).
    ...(combined.conflictSteps !== null ? { conflictSteps: combined.conflictSteps } : {}),
    ...(combined.followUpOnExhausted === true ? { followUpOnExhausted: true as const } : {}),
    ...(combined.reviewAgent !== null
      ? { reviewAgent: { fixOn: combined.reviewAgent.fixOn ?? [...REVIEW_FIX_ON_DEFAULT] } }
      : {}),
    // AU-17: set only when the combined local policies say `learn: true` (absent stays absent: X-1).
    ...(combined.learn === true ? { learn: true as const } : {}),
    // Context auto-merge: set only when the combined local policies say `context.autoMerge: true`
    // (absent stays absent: X-1).
    ...(combined.contextAutoMerge === true ? { context: { autoMerge: true as const } } : {}),
    // Remote MCP door P6: set only when the combined local policies turn `text` or `write` on
    // (absent stays absent: X-1).
    ...(combined.remoteMcpText === true || combined.remoteMcpWrite === true
      ? { remoteMcp: { text: combined.remoteMcpText === true, write: combined.remoteMcpWrite === true } }
      : {}),
    // AU-16: the preset's notes (its settings are already in the fields above), and the merge risk
    // limit; each set only when the local policy sets it (absent stays absent: X-1).
    ...(combined.autopilot === true
      ? { autopilot: autopilotNotes(autopilotOf(tree, inForce[0] as ManifestFile)) }
      : {}),
    ...(combined.autoMergeMaxRisk !== null ? { autoMergeMaxRisk: combined.autoMergeMaxRisk } : {}),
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
    // v0.3: each app's allowed triggers, copied from the policy (an app listed by hand may have []).
    apps: Object.fromEntries(
      Object.entries(spec.apps ?? {}).map(([name, app]) => [
        name,
        {
          repo: repoOf(app.repo, controlRepo),
          triggers: [...need(policy.apps[name], `apps.${name} in the local policy`).triggers],
          // v1.x MAP: the app root (no trailing `/`) and its devcontainer; absent stays absent (X1).
          ...(app.path !== undefined ? { path: app.path.replace(/\/+$/u, '') } : {}),
          ...(app.environment !== undefined ? { environment: app.environment } : {}),
          // AU-12: the app's own limit on runs at once; absent stays absent (X1).
          ...(app.maxParallelRuns !== undefined ? { maxParallelRuns: app.maxParallelRuns } : {}),
          // AU-7: the app's VM toolchains; absent stays absent (X1).
          ...(app.toolchains !== undefined ? { toolchains: structuredClone(app.toolchains) } : {}),
          // AU-8 (issue 14): only when the app gets skills (spec.skills, then its own); absent stays absent (X-1).
          ...appSkillsOf(tree, name),
          // AU-2: the app's own tracker; absent stays absent (X1).
          ...(app.tracker !== undefined ? { tracker: app.tracker } : {}),
          // The app's colour and related apps, as written; absent stays absent (X-1).
          ...(app.display !== undefined ? { display: { ...app.display } } : {}),
          ...(app.related !== undefined ? { related: [...app.related] } : {}),
        },
      ]),
    ),
    policy,
    models: toEffectiveModelMap(need(tree.models, 'models.yaml').parsed.value as ModelMapV07),
    pack: packs.pack === null ? null : { ...packs.pack },
    // v0.8 agentic defence (VS-6): present only with a pinned security pack (X-1: absent by default).
    ...(packs.security || packs.newProduct || packs.visual
      ? {
          addOnPacks: {
            ...(packs.security ? { security: { ...packs.security } } : {}),
            // v1.x NPR (wave 3 wiring): present only with a pinned new-product pack (X-1).
            ...(packs.newProduct ? { 'new-product': { ...packs.newProduct } } : {}),
            // AU-19: present only with a pinned visual pack (X-1).
            ...(packs.visual ? { visual: { ...packs.visual } } : {}),
          },
        }
      : {}),
    // v1.x TRG: only when the factory declares a scan lane; absent stays absent (X1).
    ...(scanLanes.length > 0 ? { scanLanes: Object.fromEntries(scanLanes) } : {}),
    // v1.x CHT (decision 65): only when the factory writes `chat`; absent stays absent (X1), and
    // an unset `history` reads false.
    ...(spec.chat !== undefined ? { chat: { history: spec.chat.history === true } } : {}),
    // Issue 14: the factory-wide skill tier's refs, only when the factory lists one (X-1).
    ...(spec.skills !== undefined && spec.skills.length > 0 ? { skills: [...spec.skills] } : {}),
  };
}

/** AU-8, issue 14: `{ skills }` when the app gets any (`spec.skills`, then its own), else nothing (X-1). */
function appSkillsOf(tree: Tree, app: string): { skills?: EffectiveAppSkill[] } {
  const skills = effectiveAppSkills(tree, app);
  return skills.length > 0 ? { skills } : {};
}

/** v0.8 agentic defence: one alert source in force (both switches merged). */
export interface EffectiveAlertSource {
  /** The source's name: `POST /v1/hooks/<source>`. */
  source: string;
  app: string;
  /** The source's alert lane name (the `scan` input's `lane`). */
  lane: string;
  auth: HookAuth;
  /** The source's caps, `HOOK_ALERT_CAPS` for an absent key. */
  caps: HookAlertCaps;
  /** The source takes exactly the log-watch fields (`LOG_WATCH_ALERT_FIELDS`): its `rule` must be in `rules.yaml`. */
  logWatch: boolean;
}

/** True when `fields` is exactly `LOG_WATCH_ALERT_FIELDS`, each required. */
export function isLogWatchSource(s: { auth?: HookAuth; fields?: Readonly<Record<string, unknown>> }): boolean {
  if (s.fields === undefined) return s.auth === 'token';
  const want = Object.entries(LOG_WATCH_ALERT_FIELDS);
  const got = s.fields;
  if (typeof got !== 'object' || got === null || Object.keys(got).length !== want.length) return false;
  return want.every(([k, spec]) => {
    const g = Object.hasOwn(got, k) ? (got[k] as { kind?: unknown; required?: unknown } | null) : null;
    return g !== null && typeof g === 'object' && g.kind === spec.kind && g.required === true;
  });
}

/**
 * The alert sources in force (inv-92): each `hooks` source of kind `alert` that names an app whose
 * merged triggers (`apps.<app>.triggers`, else `policy.apps.<app>.triggers`) list `alert`. A source
 * without an app or lane, or an app that does not list `alert`, is left out (fail closed). Pure; the
 * hook source's own checks are `@asf/webhooks`' at wiring.
 */
export function effectiveAlertSources(
  config: Pick<EffectiveConfig, 'apps' | 'policy'>,
  hooks: Pick<HooksConfig, 'sources'> | null | undefined,
): EffectiveAlertSource[] {
  const out: EffectiveAlertSource[] = [];
  for (const s of hooks?.sources ?? []) {
    if (s.kind !== 'alert' || typeof s.app !== 'string' || typeof s.lane !== 'string') continue;
    const own = Object.hasOwn(config.apps, s.app) ? config.apps[s.app]?.triggers : undefined;
    const merged = own ?? (Object.hasOwn(config.policy.apps, s.app) ? config.policy.apps[s.app]?.triggers : undefined);
    if (!merged?.includes('alert')) continue;
    out.push({
      source: s.name,
      app: s.app,
      lane: s.lane,
      auth: s.auth ?? 'hmac',
      caps: { ...HOOK_ALERT_CAPS, ...(s.caps ?? {}) },
      logWatch: isLogWatchSource(s),
    });
  }
  return out;
}

// ---- AU-16 ----
/** The preset's notes as the effective configuration keeps them. */
function autopilotNotes(x: { expanded: string[]; missing: string[] }): { expanded: string[]; missing: string[] } {
  return { expanded: [...x.expanded], missing: [...x.missing] };
}
// ---- end AU-16 ----

// plan-ofs WP2b, layer A5: the `EffectiveConfig` built from an OFS tree (`fromOfs`, §5.9), and the
// code half of the service config the tree holds. A copy of S/effective.ts adapted to profile 1: the
// same object the legacy reader builds from the legacy files (P1: the service's inputs are the
// contract; WP2c's parity corpus proves it), every value taken from its §5 home, nothing guessed.
//
// - `policy`: built-in default ⊕ `x-asf.policy` (with the App gates) ⊕ autopilot (§5.2);
//   `policy.name` is the literal `local` (§5.9).
// - `runner`: `workerDefaults` (§5.1); `nextRunner`: `x-asf.nextRunner` verbatim.
// - `lane`: the `development` automation (`x-asf.maxOpenPRs`) with the literal request-lane fields
//   (§5.9); `lane.sandbox` from `networkPolicy` and the runner's `x-asf.isolation` (§5.6).
// - `attended`: the session automation's `x-asf.maxOpenPRs`, null without one.
// - `scanLanes`: every scan automation (enabled or not: a lane without a cron is still a lane, §5.1),
//   `{trigger, agent: the agentRef of its stage's worker}`.
// - `apps.<app>.repo`: the control repo when the repository entry is it, else its GitHub repo.
// - `models`: `x-asf.models`, `plan` derived from `workerDefaults.harness.auth.source` (§5.5).
// - `chat`: present iff the slack integration's `x-asf` has the key `history`.
// - `pack`, `addOnPacks`, `lane.agentTools`: from the caller's pack resolution (`EffectivePacks`), as
//   the legacy builder took them; lock v2 (WP5) and `packFromVendored` (WP4) feed it later.
//
// Absent stays absent everywhere (X-1). `fromOfs` throws only on a tree the guardrails did not
// accept (a bug, never input); `effectiveFromOfs` runs the guardrails first and returns problems.
import type {
  ChatDeployConfig,
  CorePack,
  DeployAskConfig,
  DeploySchedules,
  EffectiveAppSkill,
  EffectiveConfig,
  EffectiveLevels,
  EffectivePolicy,
  EffectiveRunner,
  HistoryMode,
  HookAlertCaps,
  HookAuth,
  HookSourceConfig,
  HooksConfig,
  LockedPack,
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
  RAISE_TOOL,
  REVIEW_FIX_ON_DEFAULT,
} from '@asf/api';
import type { OfsTree } from '@asf/ofs';
import { checkAppSkills, effectiveAppSkills } from './app-skills.js';
import { DEFAULT_APP_TRIGGERS } from './combine/table.js';
import type { CombinedPolicy } from './combine.js';
import { autopilotOf, combinedOf, treePolicy } from './combine.js';
import { type FactoryDiagnostic, hasErrors } from './diagnostics.js';
import { checkGuardrails, webhookAuthOf } from './guardrails.js';
import { toEffectiveModelMap } from './model-map.js';
import type { ModelMapV07 } from './model-route.js';
import { effectiveSandbox, effectiveSandboxCeilings } from './sandbox.js';
import {
  type AsfView,
  defaultRunnerOf,
  isControlRepo,
  modelPlanOf,
  modelsOf,
  nextRunnerOf,
  slackOf,
  stageAgentRef,
  type ViewRunner,
  viewOf,
} from './view.js';

/** Thrown when the tree lacks what the guardrails guarantee: a bug, never user input. */
export class EffectiveConfigError extends Error {}

function need<T>(value: T | undefined | null, what: string): T {
  if (value === undefined || value === null) throw new EffectiveConfigError(`validated tree lacks ${what}`);
  return value;
}

/** §5.9: the literal `EffectivePolicy.name` (`S/effective.ts`'s `V01_POLICY`). */
export const POLICY_NAME = 'local';
/** §5.9: the request lane's literal name (`EffectiveLane.name`). */
export const REQUEST_LANE = 'development';
/** v0.5: the only tool name an agent's `tools` may carry. */
export const AGENT_TOOLS: readonly string[] = [RAISE_TOOL];

/** v0.8: the combined history as the service applies it; unknown or `full` reads `none` (fail closed). */
export function effectiveHistory(history: string | null): HistoryMode {
  const h = history ?? 'aggregates';
  return (HISTORY_MODES as readonly string[]).includes(h) ? (h as HistoryMode) : 'none';
}

/** v0.8: `levels.*` as `EffectivePolicy.levels`; a level the policy does not set holds nobody. Null: none set. */
export function effectiveLevels(levels: CombinedPolicy['levels']): EffectiveLevels | null {
  if (!levels) return null;
  return { ship: [...(levels.ship ?? [])], build: [...(levels.build ?? [])], propose: [...(levels.propose ?? [])] };
}

function effectiveRunner(runner: ViewRunner, what: string): EffectiveRunner {
  return {
    harness: { type: 'claude-code', version: need(runner.harness.version || null, `${what} harness version`) },
    model: runner.model,
    maxTurns: need(runner.limits?.maxTurns, `${what} limits.maxTurns`),
    timeoutMinutes: need(runner.limits?.timeoutMinutes, `${what} limits.timeoutMinutes`),
    ...(runner.limits?.maxBudgetUsd !== undefined ? { limits: { maxBudgetUsd: runner.limits.maxBudgetUsd } } : {}),
  };
}

/** What the caller's pack resolution found (lock v2 and `packFromVendored` from WP4/WP5 on). */
export interface EffectivePacks {
  /** The locked `core` entry, or null (no lock: every run fails start check `lock`). */
  pack: LockedPack | null;
  /** v0.8 agentic defence: the locked `security` add-on entry; absent: off. */
  security?: LockedPack<'security'>;
  /** v1.x NPR: the locked `new-product` add-on entry; absent: off. */
  newProduct?: LockedPack<'new-product'>;
  /** AU-19: the locked `visual` add-on entry; absent: off. */
  visual?: LockedPack<'visual'>;
  /**
   * v0.5: the loaded pack's implementer tools (`PackAgent.tools`). Absent: the pack is not loaded,
   * and `lane.agentTools` is left out (read as none, fail closed).
   */
  agentTools?: readonly string[];
}

/** `EffectiveLane.agentTools`: the pack agent's list, kept to the registered tools and deduplicated. */
export function effectiveAgentTools(tools: readonly string[] | undefined): string[] {
  return [...new Set((tools ?? []).filter((t) => AGENT_TOOLS.includes(t)))];
}

/** v0.5: `config` with `lane.agentTools` from the loaded pack, for a caller that loads it after. */
export function withPackAgentTools(config: EffectiveConfig, pack: Pick<CorePack, 'agents'> | null): EffectiveConfig {
  return { ...config, lane: { ...config.lane, agentTools: effectiveAgentTools(pack?.agents.implementer.tools) } };
}

export interface FromOfsOptions {
  /** The control-repo commit the tree was read at. */
  commit: string;
  /** §5.9: CLI `--control-repo` or the git remote `origin`; service: `host.yaml controlRepo`. */
  controlRepo: Repo;
  packs: EffectivePacks;
}

/**
 * §5.9: the `EffectiveConfig` of a tree that passed every layer (A0-A4). Throws `EffectiveConfigError`
 * only when the tree lacks what those layers guarantee.
 */
export function fromOfs(tree: OfsTree | AsfView, opts: FromOfsOptions): EffectiveConfig {
  const v = 'tree' in tree && 'xa' in tree ? tree : need(viewOf(tree), 'factory.yaml');
  const runner = defaultRunnerOf(v);
  const next = nextRunnerOf(v);
  const maxTurns = need(runner.limits?.maxTurns, 'workerDefaults x-asf.limits.maxTurns');
  const timeoutMinutes = need(runner.limits?.timeoutMinutes, 'workerDefaults x-asf.limits.timeoutMinutes');
  // v0.8: an unset ceiling falls back to the setting it would bound, over both runners.
  const nextLimit = (k: 'maxTurns' | 'timeoutMinutes') => next?.limits?.[k] ?? 0;

  const request = need(
    v.automations.find((a) => a.kind === 'request' && a.name === REQUEST_LANE),
    'the development automation',
  );
  const session = v.automations.find((a) => a.kind === 'session');
  const scanLanes = v.automations.flatMap((a) => {
    if (a.kind !== 'schedule' && a.kind !== 'alert') return [];
    const agent = stageAgentRef(v, a.stage);
    return agent === null ? [] : [[a.name, { trigger: a.kind, agent }] as const];
  });
  const laneMax = need(request.maxOpenPRs, 'the development automation x-asf.maxOpenPRs');

  const combined = combinedOf(v);
  const levels = effectiveLevels(combined.levels);
  const policy: EffectivePolicy = {
    name: POLICY_NAME,
    apps: Object.fromEntries(
      [...combined.apps].map(([app, gate]) => [
        app,
        {
          triggers: [...(gate.triggers ?? DEFAULT_APP_TRIGGERS)],
          ...(gate.credentials !== null ? { credentials: [...gate.credentials] } : {}),
          ...(gate.reviews === 'optional' ? { reviews: gate.reviews } : {}),
          ...(gate.readers !== null ? { readers: [...gate.readers] } : {}),
          // Onboarding level 1: set only when marked.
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
    // Decision 68: `mode`, the switch; unset is `report-only` (nothing merges by it, inv-43).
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
      // With no ceiling set, the larger lane number (request and session lanes), so the service's
      // min(lane, ceiling) never clamps a number that validation accepted.
      maxOpenPRs: combined.ceilings.maxOpenPRs ?? Math.max(laneMax, session?.maxOpenPRs ?? 0),
      models: combined.ceilings.models ?? [...new Set([runner.model, ...(next ? [next.model] : [])])],
      maxRaisedPerDay: combined.ceilings.maxRaisedPerDay ?? RAISE_DEFAULTS.perDay,
      maxOpenRaised: combined.ceilings.maxOpenRaised ?? RAISE_DEFAULTS.open,
      // Unset: no tool at all, so no raise (plan-v0.5 §13 call 8). Never the setting it bounds.
      tools: combined.ceilings.tools,
      ...effectiveSandboxCeilings(combined.ceilings),
      // v0.7: unset is left out: no key-route run starts (api), never a fallback.
      ...(combined.ceilings.maxBudgetUsd !== null ? { maxBudgetUsd: combined.ceilings.maxBudgetUsd } : {}),
    },
    deny: combined.deny,
    // The effective `packs.allow` (resolve/packs.ts `packsAllowOf`): the policy's lines replace the official default.
    packsAllow: [...(treePolicy(v).packs?.allow ?? [])],
    ...(combined.secretScan !== null ? { onboarding: { secretScan: combined.secretScan } } : {}),
    ...(combined.ciRunners !== null ? { ciRunners: combined.ciRunners } : {}),
    ...(combined.autoAccept !== null ? { autoAccept: combined.autoAccept } : {}),
    ...(combined.acceptFromTracker !== null ? { acceptFromTracker: combined.acceptFromTracker } : {}),
    // GH-115 part 1: always set, in the order of DECISION_DOORS; the default (cli, console) when unset.
    decisionDoors: orderDecisionDoors(combined.decisionDoors ?? DEFAULT_DECISION_DOORS),
    ...(combined.decisionDoors !== null ? { decisionDoorsSet: true as const } : {}),
    ...(combined.fixSteps !== null ? { fixSteps: combined.fixSteps } : {}),
    ...(combined.conflictSteps !== null ? { conflictSteps: combined.conflictSteps } : {}),
    ...(combined.followUpOnExhausted === true ? { followUpOnExhausted: true as const } : {}),
    ...(combined.reviewAgent !== null
      ? { reviewAgent: { fixOn: combined.reviewAgent.fixOn ?? [...REVIEW_FIX_ON_DEFAULT] } }
      : {}),
    ...(combined.learn === true ? { learn: true as const } : {}),
    // Context auto-merge: set only when the combined local policies say `context.autoMerge: true`
    // (absent stays absent: X-1).
    ...(combined.contextAutoMerge === true ? { context: { autoMerge: true as const } } : {}),
    // Remote MCP door P6: set only when the combined local policies turn `text` or `write` on
    // (absent stays absent: X-1).
    ...(combined.remoteMcpText === true || combined.remoteMcpWrite === true
      ? { remoteMcp: { text: combined.remoteMcpText === true, write: combined.remoteMcpWrite === true } }
      : {}),
    // Operate from the console (PRD §4.7): only the keys set to true; with none, absent (X-1).
    ...(combined.accessFromGitHub === true || combined.accessRemoteDecisions === true
      ? {
          access: {
            ...(combined.accessFromGitHub === true ? { fromGitHub: true as const } : {}),
            ...(combined.accessRemoteDecisions === true ? { remoteDecisions: true as const } : {}),
          },
        }
      : {}),
    ...(combined.autopilot === true ? { autopilot: autopilotNotes(autopilotOf(v)) } : {}),
    ...(combined.autoMergeMaxRisk !== null ? { autoMergeMaxRisk: combined.autoMergeMaxRisk } : {}),
  };

  const models = need(modelsOf(v), 'x-asf.models');
  const plan = need(modelPlanOf(v), 'workerDefaults.harness.auth');
  const slack = slackOf(v);
  const skills = v.xa.skills;
  const p = opts.packs;

  return {
    commit: opts.commit,
    runner: effectiveRunner(runner, 'workerDefaults'),
    ...(next ? { nextRunner: effectiveRunner(next, 'x-asf.nextRunner') } : {}),
    lane: {
      name: REQUEST_LANE,
      triggers: ['request'],
      agent: 'core:implementer',
      intake: 'core:triage',
      maxOpenPRs: laneMax,
      ...(p.agentTools ? { agentTools: effectiveAgentTools(p.agentTools) } : {}),
      sandbox: effectiveSandbox(runner.sandbox, combined.ceilings),
    },
    attended: session?.maxOpenPRs !== undefined ? { maxOpenPRs: session.maxOpenPRs } : null,
    apps: Object.fromEntries(
      v.apps.map((app) => {
        const f = app.fields;
        return [
          app.name,
          {
            repo: isControlRepo(app.repo, opts.controlRepo) ? { ...opts.controlRepo } : { ...app.repo },
            triggers: [...need(policy.apps[app.name], `the gate of app ${app.name}`).triggers],
            ...(typeof f.path === 'string' ? { path: f.path.replace(/\/+$/u, '') } : {}),
            ...(typeof f.maxParallelRuns === 'number' ? { maxParallelRuns: f.maxParallelRuns } : {}),
            ...(f.toolchains !== undefined ? { toolchains: structuredClone(f.toolchains) } : {}),
            ...appSkillsOf(v, app.name),
            ...(f.tracker !== undefined ? { tracker: f.tracker } : {}),
            ...(f.display !== undefined ? { display: structuredClone(f.display) } : {}),
            ...(Array.isArray(f.related) ? { related: [...(f.related as string[])] } : {}),
          },
        ];
      }),
    ) as EffectiveConfig['apps'],
    policy,
    models: toEffectiveModelMap({
      provider: models.provider,
      plan,
      tiers: models.tiers,
      ...(models.prices !== undefined ? { prices: models.prices } : {}),
      ...(models.monthlyBudgetUsd !== undefined ? { monthlyBudgetUsd: models.monthlyBudgetUsd } : {}),
    } as ModelMapV07),
    pack: p.pack === null ? null : { ...p.pack },
    ...(p.security || p.newProduct || p.visual
      ? {
          addOnPacks: {
            ...(p.security ? { security: { ...p.security } } : {}),
            ...(p.newProduct ? { 'new-product': { ...p.newProduct } } : {}),
            ...(p.visual ? { visual: { ...p.visual } } : {}),
          },
        }
      : {}),
    ...(scanLanes.length > 0 ? { scanLanes: Object.fromEntries(scanLanes) } : {}),
    // §5.9: present iff the slack integration's x-asf has the key `history`; unset reads false.
    ...(slack?.xasf && Object.hasOwn(slack.xasf, 'history') ? { chat: { history: slack.xasf.history === true } } : {}),
    ...(Array.isArray(skills) && skills.length > 0 ? { skills: [...(skills as string[])] } : {}),
  };
}

/** AU-8, issue 14: `{ skills }` when the app gets any (`x-asf.skills`, then its own), else nothing (X-1). */
function appSkillsOf(v: AsfView, app: string): { skills?: EffectiveAppSkill[] } {
  const skills = effectiveAppSkills(v, app);
  return skills.length > 0 ? { skills } : {};
}

/** The preset's notes as the effective configuration keeps them. */
function autopilotNotes(x: { expanded: string[]; missing: string[] }): { expanded: string[]; missing: string[] } {
  return { expanded: [...x.expanded], missing: [...x.missing] };
}

// ---- the code half of the service config (§5.9, §7.1a) ----

/**
 * What the tree holds of today's `DeployConfig` (the settings half; WP6a merges it with `host.yaml`
 * at start, §7.1a). Each key is present only when the tree sets it (absent stays absent).
 */
export interface CodeSettings {
  /** §5.9: `{<automation name>: cron}` for every enabled `schedule/cron_fired` automation. */
  schedules?: DeploySchedules;
  /** §5.9: `{}` iff an enabled `asf/question_asked` automation exists. */
  ask?: DeployAskConfig;
  /** §5.9, §6.6: one source per enabled webhook. `listen` is a host binding (§7.1 row 26). */
  hookSources?: HookSourceConfig[];
  /** §5.9: the team-chat door, verbatim; served only while the host binds its secrets (WP6a). */
  chat?: ChatDeployConfig;
  /** `x-asf.deployment` verbatim (validated from WP6a on). */
  deployment?: Readonly<Record<string, unknown>>;
  /** `x-asf.operations` verbatim (§7.4). */
  operations?: Readonly<Record<string, unknown>>;
  /** The runner's `x-asf.sandbox` (§7.1 row 11, PS). */
  sandbox?: Readonly<Record<string, unknown>>;
  /** `workerDefaults.harness.x-asf.digests` (§7.1 row 17, PS). */
  harnessDigests?: Readonly<Record<string, string>>;
}

/** The webhook `x-asf` keys copied verbatim into a hook source (§6.6). */
const HOOK_KEYS = [
  'app',
  'lane',
  'caps',
  'fields',
  'maxBodyBytes',
  'perHour',
  'windowSeconds',
  'replayRetentionHours',
] as const;

/**
 * §6.6: a webhook as the legacy `DeployConfig.hooks` source, by the auth table A4 enforces
 * (`webhookAuthOf`): a signature is `hmac` (the legacy default, left unwritten), `token` is written.
 * Throws `EffectiveConfigError` on a webhook A4 refuses (`webhook-auth-unsupported`).
 */
export function hookSourceOf(h: AsfView['webhooks'][number]): HookSourceConfig {
  const auth = webhookAuthOf(h);
  if (!auth.ok) throw new EffectiveConfigError(`validated tree has webhook ${h.name} with refused auth: ${auth.why}`);
  const out: Record<string, unknown> = {
    name: h.name,
    kind: h.xasf.kind,
    secret: h.secretName,
    ...(auth.auth === 'token' ? { auth: 'token' } : {}),
  };
  for (const k of HOOK_KEYS) if (h.xasf[k] !== undefined) out[k] = structuredClone(h.xasf[k]);
  return out as unknown as HookSourceConfig;
}

/** The code half of the service config a tree holds (§5.9, §7.1a). */
export function codeSettingsFromOfs(tree: OfsTree | AsfView): CodeSettings {
  const v = 'tree' in tree && 'xa' in tree ? tree : need(viewOf(tree), 'factory.yaml');
  const out: CodeSettings = {};
  const schedules = v.automations.filter((a) => a.enabled && a.kind === 'schedule');
  if (schedules.length > 0) {
    out.schedules = Object.fromEntries(schedules.map((a) => [a.name, a.trigger?.schedule?.cron ?? '']));
  }
  // §5.9 / §6.6 ("enabled = module on"): `{}` iff an enabled ask automation exists. A disabled one
  // is the module switched off, which the service reads only from `false` (absent is on): WP2c.
  const asks = v.automations.filter((a) => a.kind === 'ask');
  if (asks.some((a) => a.enabled)) out.ask = {};
  else if (asks.length > 0) out.ask = false;
  const hooks = v.webhooks.filter((h) => h.enabled);
  if (hooks.length > 0) out.hookSources = hooks.map(hookSourceOf);
  const door = slackOf(v)?.xasf?.door;
  if (door !== undefined) out.chat = structuredClone(door) as ChatDeployConfig;
  const rec = (x: unknown) => (typeof x === 'object' && x !== null && !Array.isArray(x) ? x : undefined);
  const deployment = rec(v.xa.deployment);
  if (deployment) out.deployment = structuredClone(deployment) as Record<string, unknown>;
  const operations = rec(v.xa.operations);
  if (operations) out.operations = structuredClone(operations) as Record<string, unknown>;
  const runnerName = (v.f.workerDefaults as { runner?: string } | undefined)?.runner;
  const runnerDoc = runnerName === undefined ? undefined : v.tree.runners.get(runnerName);
  const sandbox = rec((rec(runnerDoc?.value['x-asf']) as { sandbox?: unknown } | undefined)?.sandbox);
  if (sandbox) out.sandbox = structuredClone(sandbox) as Record<string, unknown>;
  const digests = rec(
    (
      rec((v.f.workerDefaults as { harness?: { 'x-asf'?: unknown } } | undefined)?.harness?.['x-asf']) as
        | { digests?: unknown }
        | undefined
    )?.digests,
  );
  if (digests) out.harnessDigests = structuredClone(digests) as Record<string, string>;
  return out;
}

// ---- v0.8 agentic defence: the alert sources in force (copied verbatim) ----

/** One alert source in force (both switches merged). */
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
 * The alert sources in force (inv-92): each source of kind `alert` that names an app whose merged
 * triggers list `alert`. A source without an app or lane, or an app that does not list `alert`, is
 * left out (fail closed). In profile 1 the sources come from the enabled webhooks
 * (`codeSettingsFromOfs(...).hookSources`); the host binding of each secret is WP6a's third key.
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

// ---- A4 + A5 together ----

export type EffectiveResult =
  | { ok: true; config: EffectiveConfig; settings: CodeSettings; notices: FactoryDiagnostic[] }
  | { ok: false; problems: FactoryDiagnostic[]; notices: FactoryDiagnostic[] };

/**
 * A4 then A5 over a tree that passed A0-A3: the guardrails and the app-skill checks, then `fromOfs`
 * and the code half. Never throws on user input: a refused tree returns its problems.
 */
export function effectiveFromOfs(tree: OfsTree, opts: FromOfsOptions): EffectiveResult {
  const v = viewOf(tree);
  if (!v) return { ok: false, problems: [], notices: [] };
  const skills = checkAppSkills(v);
  const problems = [...checkGuardrails(v), ...skills.problems];
  if (hasErrors(problems)) return { ok: false, problems, notices: skills.notices };
  return { ok: true, config: fromOfs(v, opts), settings: codeSettingsFromOfs(v), notices: skills.notices };
}

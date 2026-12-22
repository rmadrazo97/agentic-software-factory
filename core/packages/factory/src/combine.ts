// plan-ofs WP2b: a copy of S/combine.ts, adapted to profile 1 (§5.2). The one policy in force is
// `x-asf.policy` plus the App gates (view.ts `policySpecOf`), with the autopilot preset expanded,
// combined over the built-in default by the table (combine/table.ts), in the shape the guardrails
// layer and the effective configuration read. There are no pack policies (§8.5) and no
// `spec.policies` list: one governance source (§10 S14).

import type {
  AppReviews,
  AutoAcceptRule,
  AutoMergeMode,
  CiRunnerDeclaration,
  DecisionDoor,
  EgressLevel,
  HistoryLevel,
  IsolationLevel,
  ReviewSeverity,
  RiskLevel,
  SecretScanFixtures,
  Tier,
} from '@asf/api';
import { type AutopilotExpansion, type AutopilotFactoryFacts, expandAutopilot, type PolicySpec } from '@asf/api';
import { type AlertCeilings, type AsfPolicySpec, BUILT_IN_POLICY, combine } from './combine/table.js';
import { type AsfView, policySpecOf, stageAgentRef as stageAgentOf } from './view.js';

export interface CombinedCeilings {
  maxTurns: number | null;
  timeoutMinutes: number | null;
  maxOpenPRs: number | null;
  maxBudgetUsd: number | null;
  /** Null: no policy sets it (no constraint). */
  models: string[] | null;
  /** v0.5: null when no policy sets it, which allows no tool (plan-v0.5 §13 call 8). */
  tools: string[] | null;
  /** v0.5: the raise caps; null only when nothing sets them (the built-in default does). */
  maxRaisedPerDay: number | null;
  maxOpenRaised: number | null;
  /** v0.6: the weakest isolation a Runner may request; null only when nothing sets it (read `vm`). */
  isolation: IsolationLevel | null;
  /** v0.6: the widest egress a Runner may request; null only when nothing sets it (read `none`). */
  egress: EgressLevel | null;
  /** v0.6: the hosts a Runner may list; null when no policy sets it, which allows none. */
  allowHosts: string[] | null;
  /** plan-ofs §6.6, S5: the alert caps' upper bounds; null when the policy sets none. */
  alerts: AlertCeilings | null;
}

/** v0.5: `mergeTiers.autoMerge` as the report reads it; `apps: null` is every app. */
export interface CombinedAutoMerge {
  apps: string[] | null;
  paths: string[] | null;
  maxLines: number | null;
  require: string[];
  /** Decision 68: the switch; null when no policy sets it (`report-only`). */
  mode: AutoMergeMode | null;
}

/** v0.8: one app's combined gate. */
export interface CombinedAppGate {
  /** Intersected over the policies that list the app; null: none sets it (`DEFAULT_APP_TRIGGERS`). */
  triggers: string[] | null;
  /** v0.8: the registry names a run of the app gets; null: none set (no credential). */
  credentials: string[] | null;
  /** Decision 75: the repo's required reviews; null: none set (`required`). */
  reviews: AppReviews | null;
  /** v1.x MAP: the apps whose runs may read this one (`"*"`: all); null: none set (none). */
  readers: string[] | null;
  /** Onboarding level 1: no test baseline; auto-accept and auto-merge refuse the app. */
  untested: boolean;
}

/** v0.8: `levels.*` as combined; a level no policy sets is null (nobody holds it from teams). */
export interface CombinedLevels {
  ship: string[] | null;
  build: string[] | null;
  propose: string[] | null;
}

export interface CombinedPolicy {
  apps: Map<string, CombinedAppGate>;
  /** v0.8: null when no policy sets `levels`. */
  levels: CombinedLevels | null;
  areas: { apps: string[] | null; paths: string[]; maxTier: Tier | null }[];
  approveMerge: { maxLines: number | null; require: string[] } | null;
  /** v0.5: the would-auto-merge report's tier, with decision 68's switch; null: no auto-merge tier. */
  autoMerge: CombinedAutoMerge | null;
  ceilings: CombinedCeilings;
  deny: string[];
  /** v0.8: `dataBoundaries.history`; null only when nothing sets it (the built-in default does). */
  history: HistoryLevel | null;
  /** Issue 24: `onboarding.secretScan`, the fixtures per repo URL; null: none declared. */
  secretScan: Record<string, SecretScanFixtures> | null;
  /** Draft decision 94: `ciRunners`, the declared self-hosted labels per repo URL; null: none declared. */
  ciRunners: Record<string, CiRunnerDeclaration> | null;
  // ---- AU-1 ----
  /** `autoAccept` (local policies only), in order; null: none declared. */
  autoAccept: AutoAcceptRule[] | null;
  /** `acceptFromTracker` (local policies only); null: not set. */
  acceptFromTracker: boolean | null;
  // ---- end AU-1 ----
  /** GH-115 part 1: `decisionDoors` (local policies only), as written; null: not set (the default). */
  decisionDoors: DecisionDoor[] | null;
  // ---- autonomy AU-3, AU-4: null when no local policy sets them (a pack's are dropped) ----
  fixSteps: number | null;
  /** AU-12 (review S-M5): `conflictSteps`; null when no local policy sets it. */
  conflictSteps: number | null;
  followUpOnExhausted: boolean | null;
  reviewAgent: { fixOn: ReviewSeverity[] | null } | null;
  // ---- end AU-3, AU-4 ----
  /** AU-17: `learn`; null when no policy sets it. */
  learn: boolean | null;
  /** Context auto-merge: `context.autoMerge`; null when no policy sets it. */
  contextAutoMerge: boolean | null;
  /** Remote MCP door P6: `remoteMcp.text` and `remoteMcp.write`; each null when no policy sets it. */
  remoteMcpText: boolean | null;
  remoteMcpWrite: boolean | null;
  /** Operate from the console (PRD §4.7): `access.fromGitHub`; null when no policy sets it. */
  accessFromGitHub: boolean | null;
  /** `access.remoteDecisions`; null when no policy sets it. */
  accessRemoteDecisions: boolean | null;
  // ---- AU-16 ----
  /** `autopilot` (local policies only); null: not set. */
  autopilot: boolean | null;
  /** `autoMergeMaxRisk` (local policies only); null: not set (no risk limit). */
  autoMergeMaxRisk: RiskLevel | null;
  // ---- end AU-16 ----
}

/** Projects a combined `PolicySpec` onto the fields the guardrails and effective config read. */
export function toCombined(spec: AsfPolicySpec): CombinedPolicy {
  const am = spec.mergeTiers?.approveMerge;
  const auto = spec.mergeTiers?.autoMerge;
  const c = spec.ceilings ?? {};
  const l = spec.levels;
  return {
    apps: new Map(
      Object.entries(spec.apps ?? {}).map(([app, gate]) => [
        app,
        {
          triggers: gate.triggers ?? null,
          credentials: gate.credentials ?? null,
          reviews: gate.reviews ?? null,
          readers: gate.readers ?? null,
          untested: gate.untested === true,
        },
      ]),
    ),
    levels: l ? { ship: l.ship ?? null, build: l.build ?? null, propose: l.propose ?? null } : null,
    areas: (spec.areas ?? []).map((a) => ({ apps: a.apps ?? null, paths: [...a.paths], maxTier: a.maxTier ?? null })),
    approveMerge: am ? { maxLines: am.maxLines ?? null, require: am.require ?? [] } : null,
    autoMerge: auto
      ? {
          apps: auto.apps ?? null,
          paths: auto.paths ?? null,
          maxLines: auto.maxLines ?? null,
          require: auto.require ?? [],
          mode: auto.mode ?? null,
        }
      : null,
    ceilings: {
      maxTurns: c.maxTurns ?? null,
      timeoutMinutes: c.timeoutMinutes ?? null,
      maxOpenPRs: c.maxOpenPRs ?? null,
      maxBudgetUsd: c.maxBudgetUsd ?? null,
      models: c.models ?? null,
      tools: c.tools ?? null,
      maxRaisedPerDay: c.maxRaisedPerDay ?? null,
      maxOpenRaised: c.maxOpenRaised ?? null,
      isolation: c.isolation ?? null,
      egress: c.egress ?? null,
      allowHosts: c.allowHosts ?? null,
      alerts: c.alerts ? { ...c.alerts } : null,
    },
    deny: spec.dataBoundaries?.deny ?? [],
    history: spec.dataBoundaries?.history ?? null,
    secretScan: spec.onboarding?.secretScan
      ? Object.fromEntries(
          Object.entries(spec.onboarding.secretScan).map(([url, e]) => [
            url,
            { fixtures: [...e.fixtures], reason: e.reason },
          ]),
        )
      : null,
    ciRunners: spec.ciRunners
      ? Object.fromEntries(
          Object.entries(spec.ciRunners).map(([url, e]) => [url, { labels: [...e.labels], reason: e.reason }]),
        )
      : null,
    // AU-1: copied in order (the index a `brief.accepted` row names).
    autoAccept: spec.autoAccept
      ? spec.autoAccept.map((r) => ({
          app: r.app,
          routes: [...r.routes],
          requesters: [...r.requesters],
          expires: r.expires,
          // AU-16: the filters, only when the rule names them.
          ...(r.kinds !== undefined ? { kinds: [...r.kinds] } : {}),
          ...(r.maxRisk !== undefined ? { maxRisk: r.maxRisk } : {}),
        }))
      : null,
    acceptFromTracker: spec.acceptFromTracker ?? null,
    // GH-115 part 1
    decisionDoors: spec.decisionDoors ? [...spec.decisionDoors] : null,
    // autonomy AU-3, AU-4
    fixSteps: spec.fixSteps ?? null,
    conflictSteps: spec.conflictSteps ?? null, // S-M5
    followUpOnExhausted: spec.followUpOnExhausted ?? null,
    reviewAgent: spec.reviewAgent ? { fixOn: spec.reviewAgent.fixOn ? [...spec.reviewAgent.fixOn] : null } : null,
    // AU-17
    learn: spec.learn ?? null,
    contextAutoMerge: spec.context?.autoMerge ?? null,
    // Remote MCP door P6
    remoteMcpText: spec.remoteMcp?.text ?? null,
    remoteMcpWrite: spec.remoteMcp?.write ?? null,
    accessFromGitHub: spec.access?.fromGitHub ?? null,
    accessRemoteDecisions: spec.access?.remoteDecisions ?? null,
    // AU-16
    autopilot: spec.autopilot ?? null,
    autoMergeMaxRisk: spec.autoMergeMaxRisk ?? null,
  };
}

/** §5.2: the policy in force: built-in default ⊕ x-asf policy ⊕ autopilot expansion. */
export function treePolicy(v: AsfView): AsfPolicySpec {
  return combine({ builtIn: BUILT_IN_POLICY, policy: autopilotOf(v).spec as AsfPolicySpec });
}

/** The combined policy in force, projected for the guardrails and the effective configuration. */
export function combinedOf(v: AsfView): CombinedPolicy {
  return toCombined(treePolicy(v));
}

// ---- AU-16 ----
/** What the autopilot preset reads from the tree (apps, scan automations, the security pack). */
export function autopilotFactoryFacts(v: AsfView): AutopilotFactoryFacts {
  const scheduleLanes: { lane: string; agent: string }[] = [];
  for (const a of v.automations) {
    if (a.kind !== 'schedule') continue;
    const agent = stageAgentOf(v, a.stage);
    if (agent !== null) scheduleLanes.push({ lane: a.name, agent });
  }
  const packs = v.xa.packs;
  return {
    apps: v.apps.map((a) => a.name),
    scheduleLanes,
    alertLanes: v.automations.filter((a) => a.kind === 'alert').map((a) => a.name),
    securityPack: typeof packs === 'object' && packs !== null && Object.hasOwn(packs, 'security'),
  };
}

/** The x-asf policy's spec with the autopilot preset expanded (unchanged when it is off). */
export function autopilotOf(v: AsfView): AutopilotExpansion {
  return expandAutopilot(policySpecOf(v) as PolicySpec, autopilotFactoryFacts(v));
}
// ---- end AU-16 ----

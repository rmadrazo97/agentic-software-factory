// The policies in force (local, then the listed core pack policies), combined by the spec's table
// (combine/table.ts), in the shape the guardrails layer and the effective configuration read. One
// implementation of the table serves both this and `SpecApi.combine`, so validation and the
// service cannot disagree.
// AU-16: the autopilot preset, expanded before the combine.

import type {
  AppReviews,
  // AU-1
  AutoAcceptRule,
  AutoMergeMode,
  CiRunnerDeclaration,
  DecisionDoor,
  EgressLevel,
  HistoryLevel,
  IsolationLevel,
  PolicySpec,
  ReviewSeverity,
  // AU-16
  RiskLevel,
  SecretScanFixtures,
  Tier,
} from '@asf/api';
import { type AutopilotExpansion, type AutopilotFactoryFacts, expandAutopilot } from '@asf/api';
import { BUILT_IN_POLICY, combine } from './combine/table.js';
import { CORE_PACK_ALIAS } from './core-pack.js';
import type { Factory } from './generated/factory.js';
import type { Policy } from './generated/policy.js';
import type { ManifestFile, Tree } from './tree.js';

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
  // ---- AU-16 ----
  /** `autopilot` (local policies only); null: not set. */
  autopilot: boolean | null;
  /** `autoMergeMaxRisk` (local policies only); null: not set (no risk limit). */
  autoMergeMaxRisk: RiskLevel | null;
  // ---- end AU-16 ----
}

/** A parsed Policy document's spec as the api's `PolicySpec` (the same fields). */
export function policySpecOf(p: Policy): PolicySpec {
  return p.spec as PolicySpec;
}

/** Projects a combined `PolicySpec` onto the fields the guardrails and effective config read. */
export function toCombined(spec: PolicySpec): CombinedPolicy {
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
    // AU-16
    autopilot: spec.autopilot ?? null,
    autoMergeMaxRisk: spec.autoMergeMaxRisk ?? null,
  };
}

/** The local policy files listed in `spec.policies` (the ones in force). */
export function policiesInForce(tree: Tree): ManifestFile[] {
  const listed = ((tree.factory?.parsed.value as Factory | undefined)?.spec.policies ?? []).filter(
    (r) => !r.includes(':'),
  );
  return listed.map((n) => tree.policies.get(n)).filter((p): p is ManifestFile => p !== undefined);
}

/** The core pack's policies listed in `spec.policies` (`core:<name>`), with their lines. */
export function packPolicyRefs(tree: Tree): { name: string; line: number }[] {
  const f = tree.factory;
  if (!f) return [];
  const prefix = `${CORE_PACK_ALIAS}:`;
  return ((f.parsed.value as Factory).spec.policies ?? []).flatMap((ref, i) =>
    ref.startsWith(prefix) ? [{ name: ref.slice(prefix.length), line: f.parsed.locate(['spec', 'policies', i]) }] : [],
  );
}

/**
 * Every policy in force, by the table and the floor rule: the built-in default, the listed local
 * policies over it, then the listed pack policies (`packs`, already looked up), which only tighten.
 */
export function treePolicy(tree: Tree, packs: readonly PolicySpec[] = []): PolicySpec {
  // AU-16: each local policy with `autopilot: true` as the explicit settings it stands for.
  const local = policiesInForce(tree).map((p) => autopilotOf(tree, p).spec);
  return combine({ builtIn: BUILT_IN_POLICY, local, packs });
}

// ---- AU-16 ----
/** What the autopilot preset reads from `factory.yaml` (apps, scan lanes, the security pack). */
export function autopilotFactoryFacts(tree: Tree): AutopilotFactoryFacts {
  const spec = (tree.factory?.parsed.value as Factory | undefined)?.spec;
  const lanes = Object.entries(spec?.lanes ?? {});
  return {
    apps: Object.keys(spec?.apps ?? {}),
    scheduleLanes: lanes
      .filter(([, l]) => l.triggers.includes('schedule') && typeof l.agent === 'string')
      .map(([lane, l]) => ({ lane, agent: l.agent as string })),
    alertLanes: lanes.filter(([, l]) => l.triggers.includes('alert')).map(([lane]) => lane),
    securityPack: spec?.packs !== undefined && Object.hasOwn(spec.packs, 'security'),
  };
}

/** One local policy file's spec with the autopilot preset expanded (unchanged when it is off). */
export function autopilotOf(tree: Tree, f: ManifestFile): AutopilotExpansion {
  return expandAutopilot(policySpecOf(f.parsed.value as Policy), autopilotFactoryFacts(tree));
}
// ---- end AU-16 ----

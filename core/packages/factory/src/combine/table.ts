// plan-ofs WP2b: a copy of S/combine/table.ts (never moved: the legacy reader keeps its own until
// WP9), adapted to profile 1 (§5.2): built-in defaults ⊕ the one x-asf policy ⊕ the autopilot
// expansion. There are no pack policies (§8.5), so the floor rule's pack branch is gone and every
// block combines by the table. Each row is unchanged:
//   levels.*, areas[].ship/build, apps.<name>.{triggers, readers, credentials},
//   mergeTiers.*.paths, mergeTiers.autoMerge.apps, ceilings.{tools, models, allowHosts},
//   packs.allow                                             intersect
//   areas                                                   union of entries; maxTier most reviewed
//   mergeTiers.*.require, dataBoundaries.deny               union
//   maxLines, ceilings.max*, ceilings.timeoutMinutes        min
//   ceilings.alerts.* (new in profile 1, §6.6)              min
//   ceilings.egress, ceilings.isolation, dataBoundaries.history,
//   mergeTiers.autoMerge.mode, apps.<name>.reviews          min in their order
// A field a policy leaves unset adds no constraint. No field uses max.
//
// The base rule: the x-asf policy replaces the built-in default for the fields it sets (`overlay`);
// the result is then normalised once by the table (lists deduplicated, empties dropped). Two
// policies meet by the table only in tests (`meet`): profile 1 has one governance source (§10 S14).
// The rules that were grants under the floor (a merge tier, readers, credentials, levels,
// `ceilings.tools`/`allowHosts`/`maxBudgetUsd`, `autoMerge.mode`, `reviews: optional`, secret-scan
// fixtures, CI runners, standing accept rules) need no floor any more: only the human-merged
// `x-asf.policy` can set them (S3, packs cannot govern).

import type {
  DecisionDoor,
  EgressLevel,
  HistoryLevel,
  HookAlertCaps,
  IsolationLevel,
  PolicySpec,
  ReviewSeverity,
  RiskLevel,
  Tier,
} from '@asf/api';
import {
  EGRESS_ORDER as API_EGRESS_ORDER,
  ISOLATION_ORDER as API_ISOLATION_ORDER,
  APP_REVIEWS,
  AUTO_MERGE_MODES,
  intersectReaders,
  OFFICIAL_PACK_PREFIX,
  riskRank,
} from '@asf/api';

/** plan-ofs §6.6, S5: `ceilings.alerts`, upper bounds on every webhook's `x-asf.caps`. */
export type AlertCeilings = Partial<HookAlertCaps>;

/**
 * The api's `PolicySpec` with profile 1's one new ceiling (`ceilings.alerts`). The api type stays
 * unchanged (P1): `EffectivePolicy` carries no alert ceiling; the guardrails read it from here.
 */
export type AsfPolicySpec = Omit<PolicySpec, 'ceilings'> & {
  ceilings?: NonNullable<PolicySpec['ceilings']> & { alerts?: AlertCeilings };
};

type Ceilings = NonNullable<AsfPolicySpec['ceilings']>;
type Area = NonNullable<PolicySpec['areas']>[number];
type AppGate = NonNullable<PolicySpec['apps']>[string];
type Levels = NonNullable<PolicySpec['levels']>;
type AutoMerge = NonNullable<NonNullable<PolicySpec['mergeTiers']>['autoMerge']>;
type ApproveMerge = NonNullable<NonNullable<PolicySpec['mergeTiers']>['approveMerge']>;

/** Least permissive first: `min` picks the lowest index. The api's orders (v0.6), one source. */
export const EGRESS_ORDER: readonly EgressLevel[] = API_EGRESS_ORDER;
export const ISOLATION_ORDER: readonly IsolationLevel[] = API_ISOLATION_ORDER;
export const HISTORY_ORDER: readonly HistoryLevel[] = ['none', 'aggregates', 'full'];
/**
 * v0.8: what an app gate with no `triggers` allows (effective.ts). The event kinds need a person to
 * list them (inv-77).
 */
export const DEFAULT_APP_TRIGGERS: readonly string[] = ['request'];

/** Most reviewed first. */
export const TIER_ORDER: readonly Tier[] = ['full-review', 'approve-merge'];

/**
 * The built-in defaults the spec names that a policy field can express ("Built-in defaults with
 * no policy"): egress `package-mirrors`, isolation `vm`, history `aggregates`, official packs only,
 * two raised requests a day with three open. Nothing auto-merges and no approve-merge tier, no
 * readers, no credentials: those are absent.
 */
export const BUILT_IN_POLICY: AsfPolicySpec = {
  ceilings: { egress: 'package-mirrors', isolation: 'vm', maxRaisedPerDay: 2, maxOpenRaised: 3 },
  dataBoundaries: { history: 'aggregates' },
  packs: { allow: [OFFICIAL_PACK_PREFIX] },
};

// ---- primitives (undefined = unset = no constraint) ----

function intersect(a: readonly string[] | undefined, b: readonly string[] | undefined): string[] | undefined {
  if (a === undefined) return b === undefined ? undefined : dedupe(b);
  if (b === undefined) return dedupe(a);
  return dedupe(a.filter((x) => b.includes(x)));
}

function union(a: readonly string[] | undefined, b: readonly string[] | undefined): string[] | undefined {
  if (a === undefined && b === undefined) return undefined;
  return dedupe([...(a ?? []), ...(b ?? [])]);
}

function min(a: number | undefined, b: number | undefined): number | undefined {
  if (a === undefined) return b;
  if (b === undefined) return a;
  return Math.min(a, b);
}

function ordered<T>(order: readonly T[], a: T | undefined, b: T | undefined): T | undefined {
  if (a === undefined) return b;
  if (b === undefined) return a;
  // An unknown value ranks as the least permissive (fail closed).
  const rank = (v: T) => {
    const i = order.indexOf(v);
    return i < 0 ? -1 : i;
  };
  return rank(a) <= rank(b) ? a : b;
}

function dedupe(list: readonly string[]): string[] {
  return [...new Set(list)];
}

/** Drops keys whose value is undefined, and an object left empty. */
function prune<T extends object>(o: T): T | undefined {
  const out = Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;
  return Object.keys(out).length === 0 ? undefined : out;
}

// ---- per block ----

function levels(a: Levels | undefined, b: Levels | undefined): Levels | undefined {
  const pick = (k: keyof Levels) => intersect(a?.[k], b?.[k]);
  return prune({ ship: pick('ship'), build: pick('build'), propose: pick('propose') });
}

function appGate(a: AppGate | undefined, b: AppGate | undefined): AppGate | undefined {
  // v1.x MAP: readers intersect aware of `"*"` (`"*"` ∩ X = X); never widens (MAP-2).
  return prune({
    triggers: intersect(a?.triggers, b?.triggers),
    readers: intersectReaders(a?.readers, b?.readers),
    credentials: intersect(a?.credentials, b?.credentials),
    // Decision 75: `optional` is a grant (unset is `required`): min in `APP_REVIEWS` order.
    reviews: ordered(APP_REVIEWS, a?.reviews, b?.reviews),
    // A restriction: kept when any policy sets it.
    untested: a?.untested === true || b?.untested === true ? true : undefined,
  });
}

function apps(a: PolicySpec['apps'], b: PolicySpec['apps']): PolicySpec['apps'] {
  if (a === undefined && b === undefined) return undefined;
  const out: Record<string, AppGate> = {};
  for (const name of dedupe([...Object.keys(a ?? {}), ...Object.keys(b ?? {})])) {
    const gate = appGate(a?.[name], b?.[name]);
    // An app entry with no field set still says "this app is gated": keep it.
    out[name] = gate ?? {};
  }
  return out;
}

/** An area's identity in the table: its apps and paths, sorted (explain attributes by it too). */
export function areaKey(area: Area): string {
  return JSON.stringify([[...(area.apps ?? ['*'])].sort(), [...area.paths].sort()]);
}

function areas(a: PolicySpec['areas'], b: PolicySpec['areas']): Area[] | undefined {
  if (a === undefined && b === undefined) return undefined;
  const out = new Map<string, Area>();
  for (const area of a ?? []) mergeArea(out, area);
  for (const area of b ?? []) mergeArea(out, area);
  return [...out.values()];
}

function mergeArea(out: Map<string, Area>, area: Area): void {
  const key = areaKey(area);
  const prev = out.get(key);
  if (!prev) {
    out.set(key, copyArea(area));
    return;
  }
  const merged: Area = {
    ...(prev.apps ? { apps: [...prev.apps] } : {}),
    paths: [...prev.paths],
    ...(prune({
      ship: intersect(prev.ship, area.ship),
      build: intersect(prev.build, area.build),
      maxTier: ordered(TIER_ORDER, prev.maxTier, area.maxTier),
    }) ?? {}),
  };
  out.set(key, merged);
}

function copyArea(area: Area): Area {
  return prune({
    apps: area.apps ? dedupe(area.apps) : undefined,
    paths: dedupe(area.paths),
    ship: area.ship ? dedupe(area.ship) : undefined,
    build: area.build ? dedupe(area.build) : undefined,
    maxTier: area.maxTier,
  }) as Area;
}

function autoMerge(a: AutoMerge | undefined, b: AutoMerge | undefined): AutoMerge | undefined {
  if (a === undefined && b === undefined) return undefined;
  return (
    prune({
      apps: intersect(a?.apps, b?.apps),
      paths: intersect(a?.paths, b?.paths),
      maxLines: min(a?.maxLines, b?.maxLines),
      require: union(a?.require, b?.require),
      // Decision 68: the switch, least permissive first.
      mode: ordered(AUTO_MERGE_MODES, a?.mode, b?.mode),
    }) ?? {}
  );
}

function approveMerge(a: ApproveMerge | undefined, b: ApproveMerge | undefined): ApproveMerge | undefined {
  if (a === undefined && b === undefined) return undefined;
  return (
    prune({
      paths: intersect(a?.paths, b?.paths),
      maxLines: min(a?.maxLines, b?.maxLines),
      require: union(a?.require, b?.require),
    }) ?? {}
  );
}

function alerts(a: AlertCeilings | undefined, b: AlertCeilings | undefined): AlertCeilings | undefined {
  return prune({
    perRuleHour: min(a?.perRuleHour, b?.perRuleHour),
    perHour: min(a?.perHour, b?.perHour),
    perDay: min(a?.perDay, b?.perDay),
  });
}

function ceilings(a: Ceilings | undefined, b: Ceilings | undefined): Ceilings | undefined {
  return prune({
    // v0.5: an unset `ceilings.tools` allows no tool (plan-v0.5 §13 call 8).
    tools: intersect(a?.tools, b?.tools),
    models: intersect(a?.models, b?.models),
    egress: ordered(EGRESS_ORDER, a?.egress, b?.egress),
    // v0.6: unset allows no host (effective.ts).
    allowHosts: intersect(a?.allowHosts, b?.allowHosts),
    maxTurns: min(a?.maxTurns, b?.maxTurns),
    // v0.7: unset allows no key-route run (api `ceilings.maxBudgetUsd`).
    maxBudgetUsd: min(a?.maxBudgetUsd, b?.maxBudgetUsd),
    timeoutMinutes: min(a?.timeoutMinutes, b?.timeoutMinutes),
    maxOpenPRs: min(a?.maxOpenPRs, b?.maxOpenPRs),
    maxRaisedPerDay: min(a?.maxRaisedPerDay, b?.maxRaisedPerDay),
    maxOpenRaised: min(a?.maxOpenRaised, b?.maxOpenRaised),
    isolation: ordered(ISOLATION_ORDER, a?.isolation, b?.isolation),
    alerts: alerts(a?.alerts, b?.alerts),
  });
}

type SecretScan = NonNullable<NonNullable<PolicySpec['onboarding']>['secretScan']>;

function onboarding(a: PolicySpec['onboarding'], b: PolicySpec['onboarding']): PolicySpec['onboarding'] | undefined {
  const as = a?.secretScan;
  const bs = b?.secretScan;
  if (as === undefined && bs === undefined) return undefined;
  const out: SecretScan = {};
  for (const url of dedupe([...Object.keys(as ?? {}), ...Object.keys(bs ?? {})])) {
    const x = as?.[url];
    const y = bs?.[url];
    if (x && y) {
      const fixtures = dedupe(x.fixtures.filter((g) => y.fixtures.includes(g)));
      if (fixtures.length > 0) out[url] = { fixtures, reason: x.reason };
    } else {
      const e = (x ?? y) as SecretScan[string];
      out[url] = { fixtures: dedupe(e.fixtures), reason: e.reason };
    }
  }
  return Object.keys(out).length === 0 ? undefined : { secretScan: out };
}

type CiRunners = NonNullable<PolicySpec['ciRunners']>;

/** Draft decision 94: two policies intersect their labels per repo and keep the first reason. */
function ciRunners(a: PolicySpec['ciRunners'], b: PolicySpec['ciRunners']): PolicySpec['ciRunners'] | undefined {
  if (a === undefined && b === undefined) return undefined;
  const out: CiRunners = {};
  for (const url of dedupe([...Object.keys(a ?? {}), ...Object.keys(b ?? {})])) {
    const x = a?.[url];
    const y = b?.[url];
    if (x && y) {
      const labels = dedupe(x.labels.filter((l) => y.labels.includes(l)));
      if (labels.length > 0) out[url] = { labels, reason: x.reason };
    } else {
      const e = (x ?? y) as CiRunners[string];
      out[url] = { labels: dedupe(e.labels), reason: e.reason };
    }
  }
  return Object.keys(out).length === 0 ? undefined : out;
}

// ---- AU-1 ----
type AutoAccept = NonNullable<PolicySpec['autoAccept']>;

/** AU-1: only the rules both hold (equal rules, first policy's order). */
function autoAccept(a: AutoAccept | undefined, b: AutoAccept | undefined): AutoAccept | undefined {
  if (a === undefined) return b === undefined ? undefined : b.map((r) => structuredClone(r));
  if (b === undefined) return a.map((r) => structuredClone(r));
  const key = (r: AutoAccept[number]) =>
    JSON.stringify([
      r.app,
      [...r.routes].sort(),
      [...r.requesters].sort(),
      r.expires,
      // AU-16: a rule's filters are part of what it grants.
      r.kinds === undefined ? null : [...r.kinds].sort(),
      r.maxRisk ?? null,
    ]);
  const theirs = new Set(b.map(key));
  return a.filter((r) => theirs.has(key(r))).map((r) => structuredClone(r));
}

/** True only when both say true (unset adds no constraint). */
function both(a: boolean | undefined, b: boolean | undefined): boolean | undefined {
  if (a === undefined) return b;
  if (b === undefined) return a;
  return a && b;
}
// ---- end AU-1 ----

// ---- autonomy AU-3, AU-4: `fixSteps` (min), `conflictSteps` (min; S-M5), `followUpOnExhausted`
// (false wins) and `reviewAgent` (fixOn intersect). ----
function autonomy(
  a: AsfPolicySpec,
  b: AsfPolicySpec,
): Pick<PolicySpec, 'fixSteps' | 'conflictSteps' | 'followUpOnExhausted' | 'reviewAgent'> {
  const ra = a.reviewAgent;
  const rb = b.reviewAgent;
  const reviewAgent =
    ra === undefined && rb === undefined
      ? undefined
      : (prune({ fixOn: intersect(ra?.fixOn, rb?.fixOn) as ReviewSeverity[] | undefined }) ?? {});
  return (
    prune({
      fixSteps: min(a.fixSteps, b.fixSteps),
      conflictSteps: min(a.conflictSteps, b.conflictSteps),
      followUpOnExhausted: both(a.followUpOnExhausted, b.followUpOnExhausted),
      reviewAgent,
    }) ?? {}
  );
}
// ---- end AU-3, AU-4 ----

/** GH-115 part 1: only the doors both list stay on, in the first policy's order. */
function decisionDoors(a: DecisionDoor[] | undefined, b: DecisionDoor[] | undefined): DecisionDoor[] | undefined {
  if (a === undefined) return b === undefined ? undefined : [...b];
  if (b === undefined) return [...a];
  return a.filter((d) => b.includes(d));
}

/** AU-16: the lower risk wins (fewer merges without an approval). */
function autoMergeMaxRisk(a: RiskLevel | undefined, b: RiskLevel | undefined): RiskLevel | undefined {
  if (a === undefined) return b;
  if (b === undefined) return a;
  return riskRank(a) <= riskRank(b) ? a : b;
}

/** Two policies combined by the table (profile 1 has no pack policies, so no floor). */
export function meet(a: AsfPolicySpec, b: AsfPolicySpec): AsfPolicySpec {
  const mt = prune({
    autoMerge: autoMerge(a.mergeTiers?.autoMerge, b.mergeTiers?.autoMerge),
    approveMerge: approveMerge(a.mergeTiers?.approveMerge, b.mergeTiers?.approveMerge),
  });
  return (
    prune({
      levels: levels(a.levels, b.levels),
      apps: apps(a.apps, b.apps),
      areas: areas(a.areas, b.areas),
      mergeTiers: mt,
      ceilings: ceilings(a.ceilings, b.ceilings),
      dataBoundaries: prune({
        deny: union(a.dataBoundaries?.deny, b.dataBoundaries?.deny),
        history: ordered(HISTORY_ORDER, a.dataBoundaries?.history, b.dataBoundaries?.history),
      }),
      packs: prune({ allow: intersect(a.packs?.allow, b.packs?.allow) }),
      onboarding: onboarding(a.onboarding, b.onboarding),
      ciRunners: ciRunners(a.ciRunners, b.ciRunners),
      autoAccept: autoAccept(a.autoAccept, b.autoAccept),
      acceptFromTracker: both(a.acceptFromTracker, b.acceptFromTracker),
      decisionDoors: decisionDoors(a.decisionDoors, b.decisionDoors),
      ...autonomy(a, b),
      // AU-17: off wins.
      learn: both(a.learn, b.learn),
      // Context auto-merge: off wins.
      context: prune({ autoMerge: both(a.context?.autoMerge, b.context?.autoMerge) }),
      // Remote MCP door P6: off wins per switch.
      remoteMcp: prune({
        text: both(a.remoteMcp?.text, b.remoteMcp?.text),
        write: both(a.remoteMcp?.write, b.remoteMcp?.write),
      }),
      // Operate from the console (PRD §4.7): off wins, per key.
      access: prune({
        fromGitHub: both(a.access?.fromGitHub, b.access?.fromGitHub),
        remoteDecisions: both(a.access?.remoteDecisions, b.access?.remoteDecisions),
      }),
      // AU-16
      autopilot: both(a.autopilot, b.autopilot),
      autoMergeMaxRisk: autoMergeMaxRisk(a.autoMergeMaxRisk, b.autoMergeMaxRisk),
    }) ?? {}
  );
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** `top` replaces `under` for every field it sets; objects merge field by field, lists replace. */
function overlay(under: unknown, top: unknown): unknown {
  if (top === undefined) return structuredClone(under);
  if (!isPlainObject(under) || !isPlainObject(top)) return structuredClone(top);
  const out: Record<string, unknown> = {};
  for (const k of dedupe([...Object.keys(under), ...Object.keys(top)])) {
    const v = overlay(under[k], top[k]);
    if (v !== undefined) out[k] = v;
  }
  return out;
}

/**
 * Profile 1's combine (§5.2): the x-asf policy (`policy`, autopilot already expanded) over the
 * built-in default (its fields replace the default's), normalised by the table. Equal to the legacy
 * `combine({builtIn, local: [policy], packs: []})`.
 */
export function combine(i: { builtIn: AsfPolicySpec; policy: AsfPolicySpec }): AsfPolicySpec {
  const base = overlay(i.builtIn, meet({}, i.policy)) as AsfPolicySpec;
  return meet(base, {});
}

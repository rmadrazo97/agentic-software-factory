// The spec's combine table (docs/factory-as-code, "Reuse and merging") and its floor rule, as one
// pure function (plan-v0.3 §3.5, invariant 25). Every row:
//   levels.*, areas[].ship/build, apps.<name>.{triggers, readers, credentials},
//   mergeTiers.*.paths, mergeTiers.autoMerge.apps, ceilings.{tools, models, allowHosts},
//   packs.allow                                             intersect
//   areas                                                   union of entries; maxTier most reviewed
//   mergeTiers.*.require, dataBoundaries.deny               union
//   maxLines, ceilings.max*, ceilings.timeoutMinutes        min
//   ceilings.egress, ceilings.isolation, dataBoundaries.history,
//   mergeTiers.autoMerge.mode, apps.<name>.reviews          min in their order
// A field a policy leaves unset adds no constraint. No field uses max.
//
// Floor rule: local policies combine with each other by the table, then replace the built-in
// default for the fields they set; pack policies then combine with that result by the table.
// Where the table's "unset adds no constraint" would let a pack *grant* something the base does
// not have (a merge tier, readers, credentials, a level's teams, v0.5's `ceilings.tools`), the
// pack's entry is dropped: a pack policy can only tighten. v0.6: `ceilings.allowHosts` is such a
// grant too (unset allows no host), so a pack can narrow the base's list, never create one; the
// built-in default sets `egress` and `isolation`, so `min` keeps a pack from widening either. The raise caps are numbers the built-in
// default always sets (2 and 3), so `min` keeps a pack from raising either. v0.7:
// `ceilings.maxBudgetUsd` unset starts no key-route run, so it is a grant too: a pack can lower the
// base's cap, never create one (the built-in default sets none). v0.8: an app gate that sets no
// `triggers` allows only `DEFAULT_APP_TRIGGERS` (`request`, effective.ts), not every trigger, so
// under the floor a pack's list is intersected with that default: a pack cannot add an event kind
// (or any trigger) the base does not allow. Levels and credentials were grants already.
// Decision 68: `mergeTiers.autoMerge.mode: low-risk` (the auto-merge switch) is a grant too: a
// pack's `mode` is dropped unless the base sets one, and then only narrows it.
// Decision 75: `apps.<name>.reviews: optional` (the per-repo opt-out of required reviews) is a
// grant too: min in `APP_REVIEWS` order (required < optional); a pack's `reviews` is dropped unless
// the base sets one, and then only narrows it (a pack can put reviews back, never take them off).
// Issue 24: `onboarding.secretScan` (secret-scan fixtures per repo) is a grant a pack never makes:
// under the floor a pack's entries are dropped whole. Two local policies naming the same repo are
// refused by the guardrails layer (`secretFixtureRepoProblems`, case-insensitive URLs); the table
// still intersects their globs and keeps the first reason, so the result never widens either.
// Draft decision 94: `ciRunners` (declared self-hosted CI runner labels per repo) is a grant a pack
// never makes: under the floor a pack's entries are dropped whole. Two local policies naming the
// same repo are refused by the guardrails layer (`ciRunnerRepoProblems`); the table still
// intersects their labels and keeps the first reason, so the result never widens either.
// AU-1: `autoAccept` (standing accept rules) and `acceptFromTracker` are grants a pack never makes:
// under the floor a pack's are dropped. Two local policies that both set one are refused by the
// guardrails layer (`autoAcceptPolicyProblems`); the table keeps only the rules both hold (equal
// rules, first policy's order) and `acceptFromTracker` only when both say true, so it never widens.

import type {
  DecisionDoor,
  EgressLevel,
  HistoryLevel,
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
  // AU-16
  riskRank,
} from '@asf/api';

type Ceilings = NonNullable<PolicySpec['ceilings']>;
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
 * v0.8: what an app gate with no `triggers` allows (effective.ts), and what a pack's list is
 * intersected with under the floor when the base sets none. The event kinds need a person to list
 * them (inv-77).
 */
export const DEFAULT_APP_TRIGGERS: readonly string[] = ['request'];

/** Most reviewed first. */
export const TIER_ORDER: readonly Tier[] = ['full-review', 'approve-merge'];

/**
 * The built-in defaults the spec names that a Policy field can express ("Built-in defaults with
 * no policy"): egress `package-mirrors`, isolation `vm`, history `aggregates`, official packs only,
 * two raised requests a day with three open. Nothing auto-merges and no approve-merge tier, no
 * readers, no credentials: those are absent (a pack cannot add them).
 */
export const BUILT_IN_POLICY: PolicySpec = {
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

/** How a combine treats grants the second policy has and the first lacks. */
type Mode = 'table' | 'floor';

function levels(a: Levels | undefined, b: Levels | undefined, mode: Mode): Levels | undefined {
  if (mode === 'floor' && a === undefined) return undefined;
  const pick = (k: keyof Levels) => (mode === 'floor' && a?.[k] === undefined ? undefined : intersect(a?.[k], b?.[k]));
  return prune({ ship: pick('ship'), build: pick('build'), propose: pick('propose') });
}

function appGate(a: AppGate | undefined, b: AppGate | undefined, mode: Mode): AppGate | undefined {
  // Readers and credentials default to none: a pack can narrow a list the base sets, never add one.
  // v1.x MAP: readers intersect aware of `"*"` (`"*"` ∩ X = X), so a pack's narrowing of a local
  // `"*"` holds instead of emptying the list; it still never widens (MAP-2).
  const grant = (k: 'readers' | 'credentials') =>
    mode === 'floor' && a?.[k] === undefined
      ? undefined
      : k === 'readers'
        ? intersectReaders(a?.readers, b?.readers)
        : intersect(a?.[k], b?.[k]);
  // Triggers: the base's unset list is the default under the floor, never "every trigger" (v0.8).
  const base = mode === 'floor' && b?.triggers !== undefined ? (a?.triggers ?? DEFAULT_APP_TRIGGERS) : a?.triggers;
  return prune({
    triggers: intersect(base, b?.triggers),
    readers: grant('readers'),
    credentials: grant('credentials'),
    // Decision 75: `optional` is a grant (unset is `required`): under the floor a pack can put the
    // base's reviews back, never take them off.
    reviews: mode === 'floor' && a?.reviews === undefined ? undefined : ordered(APP_REVIEWS, a?.reviews, b?.reviews),
    // A restriction: kept when any policy sets it.
    untested: a?.untested === true || b?.untested === true ? true : undefined,
  });
}

function apps(a: PolicySpec['apps'], b: PolicySpec['apps'], mode: Mode): PolicySpec['apps'] {
  if (a === undefined && b === undefined) return undefined;
  const out: Record<string, AppGate> = {};
  for (const name of dedupe([...Object.keys(a ?? {}), ...Object.keys(b ?? {})])) {
    const gate = appGate(a?.[name], b?.[name], mode);
    // An app entry with no field set still says "this app is gated" (every trigger): keep it.
    out[name] = gate ?? {};
  }
  return out;
}

/** An area's identity in the table: its apps and paths, sorted (explain attributes by it too). */
export function areaKey(area: Area): string {
  return JSON.stringify([[...(area.apps ?? ['*'])].sort(), [...area.paths].sort()]);
}

function areas(
  a: PolicySpec['areas'],
  b: PolicySpec['areas'],
  base: Levels | undefined,
  mode: Mode,
): Area[] | undefined {
  if (a === undefined && b === undefined) return undefined;
  const out = new Map<string, Area>();
  for (const area of a ?? []) mergeArea(out, area, 'table');
  for (const raw of b ?? []) {
    // A pack area's ship/build replace the level's teams for its paths: under the floor they may
    // only narrow the base's teams (none set in the base: the area keeps the base's levels).
    const area: Area =
      mode === 'floor'
        ? (prune({
            ...raw,
            ship: raw.ship === undefined || base?.ship === undefined ? undefined : intersect(base.ship, raw.ship),
            build: raw.build === undefined || base?.build === undefined ? undefined : intersect(base.build, raw.build),
          }) as Area)
        : raw;
    mergeArea(out, area, mode);
  }
  return [...out.values()];
}

function mergeArea(out: Map<string, Area>, area: Area, mode: Mode): void {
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
      ship: mode === 'floor' && prev.ship === undefined ? undefined : intersect(prev.ship, area.ship),
      build: mode === 'floor' && prev.build === undefined ? undefined : intersect(prev.build, area.build),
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

function autoMerge(a: AutoMerge | undefined, b: AutoMerge | undefined, mode: Mode): AutoMerge | undefined {
  // A merge tier is a grant: under the floor a pack can narrow the base's tier, never create one.
  if (mode === 'floor' && a === undefined) return undefined;
  if (a === undefined && b === undefined) return undefined;
  return (
    prune({
      apps: intersect(a?.apps, b?.apps),
      paths: intersect(a?.paths, b?.paths),
      maxLines: min(a?.maxLines, b?.maxLines),
      require: union(a?.require, b?.require),
      // Decision 68: the switch, least permissive first. Turning it on is a grant (unset is
      // `report-only`): under the floor a pack can turn the base's switch off, never on.
      mode: mode === 'floor' && a?.mode === undefined ? undefined : ordered(AUTO_MERGE_MODES, a?.mode, b?.mode),
    }) ?? {}
  );
}

function approveMerge(a: ApproveMerge | undefined, b: ApproveMerge | undefined, mode: Mode): ApproveMerge | undefined {
  if (mode === 'floor' && a === undefined) return undefined;
  if (a === undefined && b === undefined) return undefined;
  return (
    prune({
      paths: intersect(a?.paths, b?.paths),
      maxLines: min(a?.maxLines, b?.maxLines),
      require: union(a?.require, b?.require),
    }) ?? {}
  );
}

function ceilings(a: Ceilings | undefined, b: Ceilings | undefined, mode: Mode): Ceilings | undefined {
  return prune({
    // v0.5: an unset `ceilings.tools` allows no tool (plan-v0.5 §13 call 8), so a list is a grant:
    // under the floor a pack can narrow the base's list, never create one (inv-25).
    tools: mode === 'floor' && a?.tools === undefined ? undefined : intersect(a?.tools, b?.tools),
    models: intersect(a?.models, b?.models),
    egress: ordered(EGRESS_ORDER, a?.egress, b?.egress),
    // v0.6: unset allows no host (effective.ts), so a list is a grant, as `tools` (inv-25).
    allowHosts: mode === 'floor' && a?.allowHosts === undefined ? undefined : intersect(a?.allowHosts, b?.allowHosts),
    maxTurns: min(a?.maxTurns, b?.maxTurns),
    // v0.7: unset allows no key-route run (api `ceilings.maxBudgetUsd`), so a number is a grant:
    // under the floor a pack can lower the base's cap, never create one (inv-25).
    maxBudgetUsd: mode === 'floor' && a?.maxBudgetUsd === undefined ? undefined : min(a?.maxBudgetUsd, b?.maxBudgetUsd),
    timeoutMinutes: min(a?.timeoutMinutes, b?.timeoutMinutes),
    maxOpenPRs: min(a?.maxOpenPRs, b?.maxOpenPRs),
    maxRaisedPerDay: min(a?.maxRaisedPerDay, b?.maxRaisedPerDay),
    maxOpenRaised: min(a?.maxOpenRaised, b?.maxOpenRaised),
    isolation: ordered(ISOLATION_ORDER, a?.isolation, b?.isolation),
  });
}

type SecretScan = NonNullable<NonNullable<PolicySpec['onboarding']>['secretScan']>;

function onboarding(
  a: PolicySpec['onboarding'],
  b: PolicySpec['onboarding'],
  mode: Mode,
): PolicySpec['onboarding'] | undefined {
  // A pack policy never declares fixtures: the base's entries stand as they are.
  const bs = mode === 'floor' ? undefined : b?.secretScan;
  const as = a?.secretScan;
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

/** Draft decision 94: a pack policy never declares CI runners; two local policies intersect. */
function ciRunners(
  a: PolicySpec['ciRunners'],
  b: PolicySpec['ciRunners'],
  mode: Mode,
): PolicySpec['ciRunners'] | undefined {
  const bs = mode === 'floor' ? undefined : b;
  if (a === undefined && bs === undefined) return undefined;
  const out: CiRunners = {};
  for (const url of dedupe([...Object.keys(a ?? {}), ...Object.keys(bs ?? {})])) {
    const x = a?.[url];
    const y = bs?.[url];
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

function autoAccept(a: AutoAccept | undefined, b: AutoAccept | undefined, mode: Mode): AutoAccept | undefined {
  // A pack policy never accepts on the owner's behalf: the base's rules stand as they are.
  const bs = mode === 'floor' ? undefined : b;
  if (a === undefined) return bs === undefined ? undefined : bs.map((r) => structuredClone(r));
  if (bs === undefined) return a.map((r) => structuredClone(r));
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
  const theirs = new Set(bs.map(key));
  return a.filter((r) => theirs.has(key(r))).map((r) => structuredClone(r));
}

function acceptFromTracker(a: boolean | undefined, b: boolean | undefined, mode: Mode): boolean | undefined {
  const bs = mode === 'floor' ? undefined : b;
  if (a === undefined) return bs;
  if (bs === undefined) return a;
  return a && bs;
}
// ---- end AU-1 ----
// ---- autonomy AU-3, AU-4 ----
// `fixSteps` (min), `conflictSteps` (min; S-M5), `followUpOnExhausted` (false wins) and `reviewAgent`
// (local policies only) are rules a person merges: a pack policy never sets them (refused by `checkSubset`; under the floor a
// pack's values are dropped whole), so only the base's stand.
function autonomy(
  a: PolicySpec,
  b: PolicySpec,
  mode: Mode,
): Pick<PolicySpec, 'fixSteps' | 'conflictSteps' | 'followUpOnExhausted' | 'reviewAgent'> {
  if (mode === 'floor') {
    return (
      prune({
        fixSteps: a.fixSteps,
        conflictSteps: a.conflictSteps,
        followUpOnExhausted: a.followUpOnExhausted,
        reviewAgent: a.reviewAgent,
      }) ?? {}
    );
  }
  const follow =
    a.followUpOnExhausted === undefined
      ? b.followUpOnExhausted
      : b.followUpOnExhausted === undefined
        ? a.followUpOnExhausted
        : a.followUpOnExhausted && b.followUpOnExhausted;
  const ra = a.reviewAgent;
  const rb = b.reviewAgent;
  const reviewAgent =
    ra === undefined && rb === undefined
      ? undefined
      : (prune({ fixOn: intersect(ra?.fixOn, rb?.fixOn) as ReviewSeverity[] | undefined }) ?? {});
  return (
    prune({
      fixSteps: min(a.fixSteps, b.fixSteps),
      // S-M5: fewer unattended conflict steps wins.
      conflictSteps: min(a.conflictSteps, b.conflictSteps),
      followUpOnExhausted: follow,
      reviewAgent,
    }) ?? {}
  );
}
// ---- end AU-3, AU-4 ----
// ---- GH-115 part 1: `decisionDoors` never widens: between local policies only the doors both list
// stay on (both include `cli`, so it stays), in the first policy's order; a pack policy never sets
// it (refused by `checkSubset`; the floor drops it anyway). ----
function decisionDoors(
  a: DecisionDoor[] | undefined,
  b: DecisionDoor[] | undefined,
  mode: Mode,
): DecisionDoor[] | undefined {
  const bv = mode === 'floor' ? undefined : b;
  if (a === undefined) return bv === undefined ? undefined : [...bv];
  if (bv === undefined) return [...a];
  return a.filter((d) => bv.includes(d));
}
// ---- end GH-115 part 1 ----
// ---- AU-17: `learn` (the learning switch) is min-like: off wins between local policies (`false` and
// `true` give `false`), and a pack policy never switches it (refused by `checkSubset`; the floor drops
// it anyway). ----
function learn(a: boolean | undefined, b: boolean | undefined, mode: Mode): boolean | undefined {
  const bv = mode === 'floor' ? undefined : b;
  if (a === undefined) return bv;
  if (bv === undefined) return a;
  return a && bv;
}
// ---- end AU-17 ----
// ---- AU-16: `autopilot` (true only when both local policies say so) and `autoMergeMaxRisk` (the
// lower risk wins: fewer merges without an approval). A pack policy sets neither (refused by
// `checkSubset`; the floor drops both). ----
function autopilot(a: boolean | undefined, b: boolean | undefined, mode: Mode): boolean | undefined {
  const bv = mode === 'floor' ? undefined : b;
  if (a === undefined) return bv;
  if (bv === undefined) return a;
  return a && bv;
}

function autoMergeMaxRisk(a: RiskLevel | undefined, b: RiskLevel | undefined, mode: Mode): RiskLevel | undefined {
  const bv = mode === 'floor' ? undefined : b;
  if (a === undefined) return bv;
  if (bv === undefined) return a;
  return riskRank(a) <= riskRank(bv) ? a : bv;
}
// ---- end AU-16 ----

/** Two policies combined by the table. `floor`: `b` is a pack policy and `a` the base. */
export function meet(a: PolicySpec, b: PolicySpec, mode: Mode = 'table'): PolicySpec {
  const mt = prune({
    autoMerge: autoMerge(a.mergeTiers?.autoMerge, b.mergeTiers?.autoMerge, mode),
    approveMerge: approveMerge(a.mergeTiers?.approveMerge, b.mergeTiers?.approveMerge, mode),
  });
  return (
    prune({
      levels: levels(a.levels, b.levels, mode),
      apps: apps(a.apps, b.apps, mode),
      areas: areas(a.areas, b.areas, a.levels, mode),
      mergeTiers: mt,
      ceilings: ceilings(a.ceilings, b.ceilings, mode),
      dataBoundaries: prune({
        deny: union(a.dataBoundaries?.deny, b.dataBoundaries?.deny),
        history: ordered(HISTORY_ORDER, a.dataBoundaries?.history, b.dataBoundaries?.history),
      }),
      packs: prune({ allow: intersect(a.packs?.allow, b.packs?.allow) }),
      onboarding: onboarding(a.onboarding, b.onboarding, mode),
      ciRunners: ciRunners(a.ciRunners, b.ciRunners, mode),
      // AU-1
      autoAccept: autoAccept(a.autoAccept, b.autoAccept, mode),
      acceptFromTracker: acceptFromTracker(a.acceptFromTracker, b.acceptFromTracker, mode),
      // GH-115 part 1
      decisionDoors: decisionDoors(a.decisionDoors, b.decisionDoors, mode),
      // autonomy AU-3, AU-4
      ...autonomy(a, b, mode),
      // AU-17
      learn: learn(a.learn, b.learn, mode),
      // Context auto-merge: off wins, as `learn`; a pack policy never sets it.
      context: prune({ autoMerge: learn(a.context?.autoMerge, b.context?.autoMerge, mode) }),
      // Remote MCP door P6: off wins per switch, as `learn`; a pack policy never sets it.
      remoteMcp: prune({
        text: learn(a.remoteMcp?.text, b.remoteMcp?.text, mode),
        write: learn(a.remoteMcp?.write, b.remoteMcp?.write, mode),
      }),
      // AU-16
      autopilot: autopilot(a.autopilot, b.autopilot, mode),
      autoMergeMaxRisk: autoMergeMaxRisk(a.autoMergeMaxRisk, b.autoMergeMaxRisk, mode),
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
 * `SpecApi.combine`: local policies by the table, over the built-in default (local fields replace
 * it), then each pack policy by the table under the floor rule. A pack policy can only tighten.
 */
export function combine(i: {
  builtIn: PolicySpec;
  local: readonly PolicySpec[];
  packs: readonly PolicySpec[];
}): PolicySpec {
  const local = i.local.reduce<PolicySpec>((acc, p) => meet(acc, p, 'table'), {});
  const base = overlay(i.builtIn, local) as PolicySpec;
  // Normalise the base once (dedupe lists, drop empties) so the result's shape does not depend on
  // whether any pack policy was given.
  return i.packs.reduce<PolicySpec>((acc, p) => meet(acc, p, 'floor'), meet(base, {}, 'table'));
}

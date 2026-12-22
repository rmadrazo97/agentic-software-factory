// The v0.1 subset table (plan §9): one row per schema leaf, `enforced`, `refused` or `inert`,
// each with its reason. Container rows (a block, a map entry, a whole document) are optional;
// a container that is refused or inert is reported once and its leaves are not visited.
//
// A row may `narrow`: v0.1 enforces the leaf only for some values (one runner, the `request`
// and `session` lanes, GitHub repos, ...). v0.2 widens one row: the session lane's `maxOpenPRs`
// is enforced (the review budget), no longer inert. v0.3 (plan-v0.3 §3.5, §10 item 5) enforces
// `packs.core` (git and ref, against the lock), `factory.lock`, `packs.allow`, the core pack's
// policies and the pack manifest: no `packs` leaf is inert. Narrowing returns a refusal (rule
// `unsupported-in-v0.1`, kept for every rung so tools can match it), an inert notice, or null to
// keep the row's class.
//
// v0.5 (plan-v0.5 §4): `ceilings.maxRaisedPerDay` and `ceilings.maxOpenRaised` move from inert to
// enforced (the raise caps); `ceilings.tools` moves from refused to enforced for the one name
// `raise` (any other name stays refused); `mergeTiers.autoMerge` moves from refused to a new class,
// `report-only`: it is read for the would-auto-merge report and nothing merges by it
// (`AUTO_MERGE_MODE`, inv-43). A local Agent file stays refused as a whole; a pack Agent's
// `spec.tools` is held to the same one name by `loadPack` (`allowedToolsNarrow`).
//
// v0.6 (plan-v0.6 §3.6, §4): `sandbox.{isolation, egress, allowHosts}` and
// `ceilings.{isolation, egress, allowHosts}` move from refused to enforced. The E2B adapter
// delivers `vm` (every Runner value is met: stronger is always allowed); the guardrails layer holds
// a Runner to its ceilings; the run's Envoy enforces egress (mirrors read-only, `allowHosts` as
// tunnels, default deny); the gates refuse `open` on private code or a credential. A listed host
// is a public DNS name: no IP literal, single label or local-only name (`allowHostsNarrow`, the
// same refusals `buildEgressPlan` makes, inv-53).
//
// v0.7 (plan-v0.7 §4, 3.1 to 3.4): `limits.maxBudgetUsd` and `ceilings.maxBudgetUsd` move from
// refused to enforced (the run's dollar cap at the proxy, under its ceiling; a pack policy can only
// lower the ceiling, never create one: combine/table.ts). The model map gains `prices` and
// `monthlyBudgetUsd` (read on a key route, optional since decision 59; inert with `plan: seat`), `provider` widens to
// `anthropic` and `openrouter`, and `plan` selects the route (model-route.ts): `plan: seat` holds
// only while `'seat'` is in `MODEL_ROUTES`, then fails with `route-seat-removed` (V7-11).
//
// v0.8 (plan-v0.8 §4, 3.5, 3.6): refused → enforced: `levels.{ship,build,propose}` (host teams,
// read by the service's people module), `apps.*.credentials` (the deployment's credential registry,
// each name bound to host, method and path), the three polled event kinds in `apps.*.triggers`
// (`ONBOARD_TRIGGERS`; `backlog`, `schedule`, `alert` stay refused: `REFUSED_APP_TRIGGERS`),
// `dataBoundaries.history` `none` or `aggregates` (`full` stays refused; the built-in default
// `aggregates` reaches `EffectivePolicy.history`) and `runners.next`, the candidate runner
// `replay --runner next` measures (any other runner name stays refused). `ceilings.models` bounds
// both runners. A pack policy can only narrow levels, triggers and credentials (combine/table.ts).
// `areas[].ship`/`build` stay refused. v1.x MAP (wave 2 wiring): `apps.*.path` and `apps.*.readers`
// are enforced by MAP's rows (`MAP_SUBSET_ROWS`) now that the service enforces them: the checkout
// leaves out other apps' roots (`service/src/mounts.ts`), publish refuses `outside-app`, and the
// tier matches app-relative paths. `apps.*.environment` stays refused: no sandbox adapter boots an
// app's devcontainer yet (an open owner call, `core/.build/notes/v1x-map-npr.md`). The sre agent
// is read by loadPack (`agents/sre.md`), not by these rows. `mergeTiers.autoMerge` stays
// `report-only`.
//
// v0.8 agentic defence (plan-v0.8-security §4): `alert` joins `apps.*.triggers` (`APP_TRIGGERS`). It
// starts work only while `DeployConfig.hooks` (the deployment's file, not a `.factory/` row) has a
// source naming the app (inv-X-1, X-3). The dependency watch (`DeployConfig.depWatch`) reads
// `security-update` in the same list: an app without it is not watched. `dataBoundaries` now also
// names what the watch sends: public-registry package names and versions, to `api.osv.dev` only
// (`depWatch.osv: false` refuses the host).
//
// v1.x TRG (V1x contracts design D4): the lane and Policy trigger narrowings also admit `schedule`
// (`APP_TRIGGERS`, `LANE_TRIGGERS`), one trigger per lane. A `schedule` or `alert` lane is a scan
// lane: any number of them, each its own name, with no intake. Admitting `schedule` switches nothing
// on (inv-X-1, X-3): a `schedule` lane fires only with `DeployConfig.schedules[<lane>]`, and the
// run-time gate (`REFUSED_APP_TRIGGERS`) keeps refusing it until the clock is wired. `backlog` stays
// refused.
//
// Decision 68: `mergeTiers.autoMerge.mode` (new leaf), enforced: the auto-merge switch, off
// (`report-only`) by default. A pack repo's policy cannot set `low-risk` (refused by `checkSubset`; the
// combine table's floor drops it anyway); the block's other leaves stay `report-only` (they bound the tier).
//
// Decision 75: `apps.*.reviews` (new leaf), enforced: the per-repo opt-out of required reviews,
// `required` by default. A pack repo's policy cannot set `optional` (refused by `checkSubset`; the
// combine table's floor drops it anyway).
//
// `apps.*.untested` (new leaf), enforced: onboarding level 1 marks an app with no test baseline;
// auto-accept and auto-merge refuse it. A restriction: the combine keeps it if any policy sets it.
//
// Issue 24: `onboarding.secretScan.<repo URL>.{fixtures, reason}` (new block), enforced: onboarding's
// secret-scan fixtures, keyed by repo because a repo being onboarded is not an app yet (its name may
// have no `apps` entry anywhere). Each glob passes `fixtureGlobProblem`; a pack repo's policy cannot
// declare any (refused by `checkSubset`; the combine table's floor drops them anyway).
//
// Draft decision 94: `ciRunners.<repo URL>.{labels, reason}` (new block), enforced: the self-hosted
// runner labels rule 4 of the CI credential check accepts in that repo's workflows, keyed by repo
// like `onboarding.secretScan` (an onboarding repo is not an app yet). Each label passes
// `ciRunnerLabelProblem`; a pack repo's policy cannot declare any (refused by `checkSubset`; the
// combine table's floor drops them anyway).
//
// AU-1 (issue #20): `autoAccept[].{app, routes, requesters, expires}` and `acceptFromTracker` (new
// leaves), enforced: the service accepts a matching draft on the owner's behalf, or the owner's
// accept on the item's issue. A rule names a configured app and a real date; a pack repo's policy
// cannot declare either (refused by `checkSubset`; the combine table's floor drops them anyway).
//
// GH-115 part 1: `decisionDoors` (new leaf), enforced: the doors on which the owner may decide,
// always with `cli`. A bad value is refused (`decisionDoorsNarrow`); a pack repo's policy cannot set
// it (refused by `checkSubset`; the combine table's floor drops it anyway).
//
// v1.x CHT (decision 65): `factory:spec.chat.history` is enforced (default false): it reaches
// `EffectiveConfig.chat` only when written, and the team chat door reads it.
//
// The unclassified-leaf test (subset-table.test.ts) walks every schema and fails on a leaf with
// no row, a row with no schema node, or a duplicate. Widening a later rung = changing rows here.
import {
  ADD_ON_PACKS,
  APP_TRIGGERS,
  AUTO_MERGE_MODE,
  appTrackerKeyPrefix,
  ciRunnerLabelProblem,
  // GH-115 part 1
  DECISION_DOORS_RULE,
  decisionDoorsProblem,
  fixtureGlobProblem,
  HISTORY_MODES,
  // AU-1
  isCalendarDate,
  MAP_SUBSET_ROWS,
  ONBOARD_TRIGGERS,
  RAISE_TOOL,
  relatedAppsProblem,
  TRG_LANE_TRIGGERS,
  type TrgLaneTrigger,
} from '@asf/api';
import { LOADED_ADD_ON_PACKS } from './core-pack.js';
import type { Factory, Lane } from './generated/factory.js';
import type { ModelMapV07 } from './model-route.js';
import {
  MODEL_ID_RULE,
  modelIdProblem,
  onKeyRoute,
  onSeatPlan,
  selectRoute,
  USD_RULE,
  usdProblem,
} from './model-route.js';
import type { DocPath } from './parse.js';
import type { SchemaPath } from './schema-walk.js';

/**
 * `report-only` (v0.5): the leaf is accepted and read, but only to report; it changes no decision
 * (`mergeTiers.autoMerge`: "would auto-merge"). `validate` notes it once per block.
 */
export type SubsetClass = 'enforced' | 'refused' | 'inert' | 'report-only';

export interface SubsetValue {
  readonly value: unknown;
  /** Concrete keys the row's `*` segments matched, outermost first. */
  readonly keys: readonly string[];
  readonly docPath: DocPath;
  /** The tree's Factory manifest, for rows that depend on another field (the lane kind). */
  readonly factory: Factory | null;
  /** v0.7: the tree's model map, for rows that depend on its provider or plan. Absent: none. */
  readonly models?: ModelMapV07 | null;
}

export type Narrowing =
  /** `rule`: the problem's rule; absent, `unsupported-in-v0.1`. */
  | { readonly refuse: string; readonly fix?: string; readonly at?: DocPath; readonly rule?: string }
  | { readonly inert: string }
  | null;

export interface SubsetRow {
  readonly path: SchemaPath;
  readonly class: SubsetClass;
  /** Enforced: what enforces it. Refused and inert: why. */
  readonly reason: string;
  readonly narrow?: (v: SubsetValue) => Narrowing;
}

// ---- reasons ----
const ENVELOPE = 'envelope: checked by the schema layer';
const ONE_RUNNER = 'v0.8 runs two runners: `default`, and `next`, the candidate replay measures';
const NEXT_RUNNER =
  'the candidate runner `replay --runner next` measures beside default; held to the same rows and ceilings, it never runs live work';
const ISOLATION =
  'the sandbox adapter delivers vm or the run fails closed (isolation-unavailable); a Runner may not be weaker than ceilings.isolation';
const EGRESS =
  "the run's proxy is the only way out: none, the deployment's read-only package mirrors, or open (refused on private code or a credential); bounded by ceilings.egress";
const ALLOW_HOSTS =
  "CONNECT tunnels to port 443 on these hosts only, through the run's proxy; each must be in ceilings.allowHosts (unset: none)";
const CEILING_ISOLATION =
  'the weakest isolation a Runner may request; combined by min (vm < gvisor < container); a pack policy cannot weaken it';
const CEILING_EGRESS =
  'the widest egress a Runner may request; combined by min (none < package-mirrors < open); a pack policy cannot widen it';
const CEILING_ALLOW_HOSTS =
  'the hosts a Runner may list in allowHosts, intersected; unset allows none, and a pack policy cannot grant any';
const RUN_BUDGET =
  "the run's dollar cap on a key route, recorded and reported when reached, never a stop (decision 59: record-only); at most ceilings.maxBudgetUsd; route seat counts no dollars";
const CEILING_BUDGET =
  'the most a Runner may set as limits.maxBudgetUsd; combined by min; a pack policy can lower it, never create one; required on a key route';
const PRICES =
  "the provider's list or contract price per model, nothing else (decision 42): prices the calls of that model the proxy records; optional on a key route (decision 59: no row, no dollars), ignored with plan seat";
const MONTHLY =
  'the monthly figure in USD the month is reported against: notices at 80% and 100%, nothing held or stopped (decision 59); optional on a key route, ignored with plan seat';
const SEAT_IGNORES = 'ignored with plan seat: route seat counts no dollars';
const LOCAL_AGENT = 'v0.1 loads no local Agent file: lanes use the built-in core:implementer';
const PACK_MANIFEST = 'loadPack reads pack.yaml first: v0.3 loads one pack, core';
const LOCK = 'factory.lock pins packs.core: resolve checks it against factory.yaml; apply fetches that commit and hash';
const LEVELS =
  "the people module: a person's level from these host teams ('*': the linked organisation's members; writers: the control repository's writers), read again at each step start; a person in none is a non-member; absent, the owner is Ship, writers Build and readers Propose (decision 60); a pack policy can only narrow a list";
const AREA_LEVELS = 'v0.8 reads levels per factory: an area cannot replace the teams of a level';
const AUTO_MERGE = `read for the would-auto-merge report; with mode ${AUTO_MERGE_MODE} (the default) nothing merges without the owner's approval`;
const AUTO_MERGE_SWITCH =
  'the auto-merge switch (decision 68): report-only (the default), or low-risk, where the service merges a run whose change is in this tier once every check and blocker passes again right before the merge; every other tier stays report-only; a pack policy cannot turn it on; autonomy AU-5: agent-reviewed, as low-risk and also the review agent approved the head, no check-weakening flag, accepted by the owner or a rule';
// ---- autonomy AU-3, AU-4, AU-5 ----
const FIX_STEPS_REASON =
  'autonomy AU-3: fix steps per run for red checks, and as many again for change requests (0 to 5); absent, one shared budget of 2 that fails checks; a pack policy cannot set it';
// S-M5
const CONFLICT_STEPS_REASON =
  'autonomy AU-12: conflict fix steps per run (0 to 5); conflict fixes run only when this, fixSteps or autopilot is set; a pack policy cannot set it';
const FOLLOW_UP_REASON =
  'autonomy AU-3: a change request past the review budget hands over to a follow-up item from the pull request head, the run cancelled with reason review; a pack policy cannot set it';
const REVIEW_AGENT_REASON =
  'autonomy AU-4: an independent read-only review agent after verify, posted as a comment review; a request for changes with a finding in fixOn (default high, medium) starts a fix step within the review budget; a pack policy cannot set it';
// ---- end AU-3, AU-4, AU-5 ----
const APP_REVIEWS_REASON =
  "required reviews on the app's repo (decision 75): required (the default), or optional, where the CI credential check accepts a default branch with no required review (still a pull request, required status checks, no force-push or deletion, CODEOWNERS) and low-risk auto-merge may merge; a pack policy cannot set optional";
const APP_UNTESTED_REASON =
  'onboarding level 1 (no build and test baseline): requests run, but no auto-accept rule accepts a brief and auto-merge never merges for the app; any policy can set it, none can clear it for another';
const RAISE_CAP = 'the raise admission caps, counted under the raise lock (built-in default 2 a day, 3 open)';
const SECRET_FIXTURES =
  "onboarding's secret scan (issue 24): a finding in a declared fixture path of the repo is counted as a fixture and does not block; private keys, live payment keys, files secret by name, .env*, a secrets folder at any depth, *.pem and *.key (any case) always block; a glob must name a test folder, a test file word before a literal extension, a literal file, or a fully literal folder chain with a literal extension; a pack policy cannot declare fixtures";
const CI_RUNNERS =
  "declared CI runners (draft decision 94): the CI credential check accepts these self-hosted labels in the repo's workflows as well as GitHub-hosted ubuntu-*, macos-* and windows-*; any other label, a runner group or an expression fails; for a runner that gives each job a fresh, throwaway VM, which the owner declares and the factory does not verify; a pack policy cannot declare runners";
// ---- AU-1 ----
const AUTO_ACCEPT =
  "standing accept rules (AU-1, issue 20): the service accepts a draft brief that matches a rule's app, route and requester before its expiry, on the owner's behalf, and records the rule and its commit; never onboarding, program, private, open questions, below level 2, cross-app or a non-owner author; a pack policy cannot declare rules";
const ACCEPT_FROM_TRACKER =
  "accept from the tracker (AU-1): the owner's /accept comment or factory:accept label on the item's issue, checked against the owner's forge account, accepts the latest draft; a pack policy cannot set it";
/** AU-1: the rule a refused standing accept rule is reported under. */
export const AUTO_ACCEPT_RULE = 'policy.auto-accept';

/** AU-1: a rule names an app the factory lists (when it lists any). */
export const autoAcceptAppNarrow = (v: SubsetValue): Narrowing => {
  const apps = v.factory?.spec.apps;
  if (apps === undefined || typeof v.value !== 'string' || Object.hasOwn(apps, v.value)) return null;
  return {
    refuse: `the standing accept rule names the app ${JSON.stringify(v.value)}, which factory.yaml does not list`,
    fix: 'Name an app from factory.yaml apps, or remove the rule.',
    rule: AUTO_ACCEPT_RULE,
  };
};

/** AU-1: `expires` is a real calendar date. */
export const autoAcceptExpiresNarrow = (v: SubsetValue): Narrowing => {
  if (typeof v.value === 'string' && isCalendarDate(v.value)) return null;
  return {
    refuse: `the standing accept rule expires on ${JSON.stringify(v.value)}, which is not a calendar date`,
    fix: 'Write the date as YYYY-MM-DD, such as 2027-01-31.',
    rule: AUTO_ACCEPT_RULE,
  };
};
// ---- end AU-1 ----
// ---- GH-115 part 1: the owner's decision doors ----
const DECISION_DOORS_REASON =
  'GH-115: the doors on which the owner may decide (accept, adjust, cancel); must include cli; absent: cli and console; read and shown only (no door decides by it yet); a pack policy cannot set it';

/**
 * GH-115: `decisionDoors` is a list of distinct names from `DECISION_DOORS` that includes `cli`.
 * Anything else is refused with one problem naming why, so the value never applies (the service
 * keeps the last applied config, and with it the doors it had).
 */
export const decisionDoorsNarrow = (v: SubsetValue): Narrowing => {
  const why = decisionDoorsProblem(v.value);
  if (why === null) return null;
  return {
    refuse: why,
    fix: 'List distinct doors from cli, console, mcp and chat, with cli among them, such as [cli, console].',
    rule: DECISION_DOORS_RULE,
  };
};
// ---- end GH-115 part 1 ----
// ---- AU-16 ----
const AUTOPILOT_REASON =
  'AU-16: true expands, where the policy does not set them, into low-risk standing accept rules, acceptFromTracker, the review agent, agent-reviewed auto-merge (on the auto-merge tier, or a tier of every path up to 100 lines inside an approve-merge tier), autoMergeMaxRisk low and the watch and scan triggers factory.yaml has; factory explain shows the expansion; a pack policy cannot set it';
const AUTO_MERGE_MAX_RISK_REASON =
  "AU-16: above this effective risk a merge needs one approval (/approve on the pull request or the item's issue by the owner or a Ship member, for the current head, or GitHub's own); a pack policy cannot set it";
// ---- end AU-16 ----

// v1.x MAP (wave 2 wiring): `path` and `readers` are MAP's own rows; `environment` stays refused.
const NO_ENVIRONMENT =
  "no sandbox adapter boots an app's devcontainer yet: environment stays refused until one does (MAP)";
// AU-12
const APP_PARALLEL_RUNS =
  'the worker starts no run of the app while that many of its runs are running or waiting (the next waits in the queue)';
// AU-7 (plan-autonomy §3): the app's VM toolchains.
const TOOLCHAINS =
  "the local VM's toolchains, installed by `factory vm toolchain sync` with every download checked against vm/toolchains.lock and shown in `factory status`; one VM holds one Node major and one Rust version, so apps must agree; absent: Node 24 LTS with corepack";
/** AU-7: the toolchain block of another app that declares a different `key` (one VM holds one). */
function toolchainConflict(v: SubsetValue, key: 'node' | 'rust' | 'postgres'): Narrowing {
  const self = v.keys[0];
  for (const [name, app] of Object.entries(v.factory?.spec.apps ?? {})) {
    const other = app.toolchains?.[key];
    if (name !== self && other !== undefined && other !== v.value) {
      return {
        refuse: `apps ${self} and ${name} want ${key} ${String(v.value)} and ${String(other)}: one VM holds one`,
        fix: `Declare the same ${key} in both apps, or drop it from one.`,
        rule: 'toolchain-conflict',
      };
    }
  }
  return null;
}
const rustComponentsNarrow = (v: SubsetValue): Narrowing => {
  const app = v.keys[0];
  const rust = app === undefined ? undefined : v.factory?.spec.apps?.[app]?.toolchains?.rust;
  return rust === undefined && (v.value as unknown[]).length > 0
    ? { refuse: 'rustComponents needs rust in the same block', fix: 'Add rust: <x.y.z>, or drop rustComponents.' }
    : null;
};
// AU-2 (proposed decision 87).
const APP_TRACKER =
  "the app's own tracker: issues polls the app repo's issues on the deployment's tracker label (keys <APP>-<n>) and files the app's requests there; needs DeployConfig.tracker and the App's issues permission on the app repo";
/** AU-2: the app's derived key prefix must exist and be unique among the apps with a tracker. */
function appTrackerNarrow(v: SubsetValue): Narrowing {
  const app = v.keys[0] ?? '';
  const prefix = appTrackerKeyPrefix(app);
  if (prefix === null) {
    return {
      refuse: `app ${app} gives no usable tracker key prefix`,
      fix: 'Rename the app, or remove apps.<name>.tracker.',
      rule: 'tracker-key-prefix',
    };
  }
  const others = Object.entries(v.factory?.spec.apps ?? {}).filter(
    ([name, a]) => name !== app && a.tracker !== undefined && appTrackerKeyPrefix(name) === prefix,
  );
  if (others.length > 0) {
    return {
      refuse: `apps ${[app, ...others.map(([n]) => n)].sort().join(' and ')} share the tracker key prefix ${prefix}`,
      fix: 'Keep apps.<name>.tracker on one of them.',
      rule: 'tracker-key-prefix',
    };
  }
  return null;
}
// An app's colour and related apps, as code.
const APP_DISPLAY = "text for people: the app's colour in the doors (the console, the CLI); it decides nothing";
const APP_DISPLAY_NAME =
  "text for people: the app's name in the doors (the console, the CLI), masked when served; it decides nothing";
const APP_RELATED =
  'other apps of this factory that share context with this one for planning; two-way (one side is enough); shown in config';
/** The rule a refused `apps.<app>.related` is reported under. */
export const APP_RELATED_RULE = 'app-related';
/** `apps.<app>.related` names listed apps, never the app itself, each once. */
function appRelatedNarrow(v: SubsetValue): Narrowing {
  const self = v.keys[0] ?? '';
  const p = relatedAppsProblem(self, v.value as string[], new Set(Object.keys(v.factory?.spec.apps ?? {})));
  return p === null ? null : { refuse: p.message, fix: p.fix, at: [p.index], rule: APP_RELATED_RULE };
}
const mapRow = (path: string): SubsetRow => {
  const row = MAP_SUBSET_ROWS.find((r) => r.path === path);
  if (!row) throw new Error(`MAP row ${path} missing`);
  return { path: row.path as SchemaPath, class: row.class, reason: row.reason, narrow: row.narrow };
};
const CREDENTIALS =
  "the deployment's credential registry: a run of the app gets only these names, each bound to host, method and path at its proxy; an unregistered name fails apply; a pack policy can only narrow the list";
const APP_TRIGGERS_REASON = `the run-time gate: an app starts work only on a listed trigger (${APP_TRIGGERS.join(', ')}; session always; alert only while a hook source names the app; schedule only once the v1.x clock is on; security-update also lets the dependency watch read the app); a pack policy can only narrow the list`;
const HISTORY =
  'none: no history analysis; aggregates (the built-in default): onboarding computes history statistics by fixed tools, and runs get shallow checkouts';
const CHAT_HISTORY =
  'the team chat door (only while DeployConfig.chat is set): false, the default, works through /factory in DMs only with the minimal Slack scopes; true, the install asks for the channel history scopes and the door reads mentions in the channels its bot is in';
const CONTEXT_AUTO_MERGE_REASON =
  'context auto-merge: true lets the factory merge the curator own context-only pull requests (AGENTS.md, context/**) with no person, under every guard; absent or false: a person merges them';
const REMOTE_MCP_REASON =
  'remote MCP door: text true answers the /session read tools in full (masked); write true adds request, answer, pause, resume, retry, kill and close; absent or false: three read tools with fields only';
const PACK_TRUST =
  'the resolve layer refuses a packs.core URL outside packs.allow; local lines replace the official default, pack policies intersect';
const RAISE_ONLY = `v0.5 registers one tool, ${RAISE_TOOL}: a build or fix step carries it only when the agent's tools and ceilings.tools both list it`;

/** v0.5: the only tool name a Policy's `ceilings.tools` or a pack Agent's `spec.tools` may list. */
export const V05_TOOLS: readonly string[] = [RAISE_TOOL];

export const V01_TRIGGERS = ['request', 'session'] as const;
export const V01_HARNESS = 'claude-code';
/** The api's `EffectiveLane.name`: the request lane's name in v0.1. */
export const V01_REQUEST_LANE = 'development';
export const V01_AGENT = 'core:implementer';
export const V01_INTAKE = 'core:triage';
export const V01_POLICY = 'local';
/** v0.3: the one pack alias (core) and the manifest API a pack must require. */
export const V03_PACK = 'core';
export const V03_PACK_API = 'asf.dev/v1alpha1';

/** v1.x TRG: `schedule` and `alert` lanes are scan lanes (step kind `scan`). */
export type LaneKind = 'request' | 'session' | TrgLaneTrigger | 'other';

export function laneKind(lane: Lane | undefined): LaneKind {
  const t = lane?.triggers ?? [];
  if (t.length === 1 && t[0] === 'request') return 'request';
  if (t.length === 1 && t[0] === 'session') return 'session';
  if (t.length === 1 && (TRG_LANE_TRIGGERS as readonly string[]).includes(t[0] as string))
    return t[0] as TrgLaneTrigger;
  return 'other';
}

/** v1.x TRG: a scan lane's name, the key of `DeployConfig.schedules` (`LaneNameSchema`). */
const SCAN_LANE_NAME = /^[a-z][a-z0-9-]{0,31}$/;
const isScanLane = (k: LaneKind): k is TrgLaneTrigger => (TRG_LANE_TRIGGERS as readonly string[]).includes(k);

function laneOf(v: SubsetValue): Lane | undefined {
  const name = v.keys[0];
  return name === undefined ? undefined : v.factory?.spec.lanes[name];
}

const GITHUB_REPO =
  /^https:\/\/github\.com\/([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}))\/([A-Za-z0-9._-]{1,100}?)(?:\.git)?\/?$/;

/** `https://github.com/<owner>/<name>[.git]` → its parts; null for any other URL. */
export function parseGitHubUrl(url: string): { owner: string; name: string } | null {
  const m = GITHUB_REPO.exec(url);
  if (!m) return null;
  const name = m[2] as string;
  if (name === '.' || name === '..') return null;
  return { owner: m[1] as string, name };
}

// ---- narrowing ----

const harnessType = (v: SubsetValue): Narrowing =>
  v.value === V01_HARNESS
    ? null
    : { refuse: `harness type ${String(v.value)}: v0.1 runs only ${V01_HARNESS}`, fix: `Set type: ${V01_HARNESS}.` };

const policiesList = (v: SubsetValue): Narrowing => {
  const list = v.value as string[];
  for (const [i, ref] of list.entries()) {
    if (ref.includes(':')) {
      if (ref.startsWith(`${V03_PACK}:`)) continue; // a core pack policy: applied with the pack (v0.3)
      return {
        refuse: `pack policy ${ref}: v0.3 applies policies of the ${V03_PACK} pack only`,
        fix: 'Remove it.',
        at: [i],
      };
    }
    if (ref !== V01_POLICY) {
      return {
        refuse: `policy ${ref}: v0.1 reads only .factory/policies/${V01_POLICY}.yaml`,
        fix: `Rename the policy to ${V01_POLICY}.`,
        at: [i],
      };
    }
  }
  return null;
};

const laneEntry = (v: SubsetValue): Narrowing => {
  const name = v.keys[0] as string;
  const kind = laneKind(v.value as Lane);
  if (kind === 'other') return null; // the triggers row says why
  if (isScanLane(kind)) {
    // v1.x TRG: any number of scan lanes, each named like a `DeployConfig.schedules` key.
    return SCAN_LANE_NAME.test(name)
      ? null
      : {
          refuse: `the ${kind} lane is named ${name}: a scan lane's name is ${SCAN_LANE_NAME.source}`,
          fix: 'Rename the lane.',
        };
  }
  const lanes = Object.entries(v.factory?.spec.lanes ?? {});
  const first = lanes.find(([, l]) => laneKind(l) === kind)?.[0];
  if (first !== name) {
    return { refuse: `a second ${kind} lane: v0.1 has at most one`, fix: `Merge it into lane ${first ?? ''}.` };
  }
  if (kind === 'request' && name !== V01_REQUEST_LANE) {
    return {
      refuse: `the request lane is named ${name}: v0.1 names it ${V01_REQUEST_LANE}`,
      fix: `Rename the lane to ${V01_REQUEST_LANE}.`,
    };
  }
  return null;
};

const laneTriggers = (v: SubsetValue): Narrowing => {
  const list = v.value as string[];
  for (const [i, t] of list.entries()) {
    if (!(V01_TRIGGERS as readonly string[]).includes(t) && !(TRG_LANE_TRIGGERS as readonly string[]).includes(t)) {
      const event = (ONBOARD_TRIGGERS as readonly string[]).includes(t);
      return {
        refuse: event
          ? `trigger ${t}: a lane starts work only on request or session; the service's maintenance lane runs the event kinds an app's policy lists`
          : `trigger ${t}: v0.1 starts work only on request (and session for factory start)`,
        fix: event ? `Remove the trigger; list it in the local policy's apps.<name>.triggers.` : 'Remove the trigger.',
        at: [i],
      };
    }
  }
  if (list.length > 1) {
    if (list.every((t) => (V01_TRIGGERS as readonly string[]).includes(t))) {
      return {
        refuse: 'one lane with both request and session: v0.1 keeps them in separate lanes',
        fix: 'Split it into a request lane and a session lane.',
      };
    }
    // v1.x TRG: one trigger per lane.
    return {
      refuse: `a lane with ${list.length} triggers: one trigger per lane`,
      fix: 'Split it into one lane per trigger.',
    };
  }
  return null;
};

const laneRef = (field: 'agent' | 'intake', expected: string) => {
  return (v: SubsetValue): Narrowing => {
    const kind = laneKind(laneOf(v));
    if (kind === 'session') {
      return {
        refuse: `a session lane with ${field}: v0.1 sessions run the owner's own agent (factory start)`,
        fix: `Remove ${field}.`,
      };
    }
    if (isScanLane(kind) && field === 'intake') {
      // v1.x TRG: a scan accepts nothing, so it has no intake; its agent is checked by resolve.
      return {
        refuse: `a ${kind} lane with intake: a scan lane has no intake (it accepts nothing)`,
        fix: 'Remove intake.',
      };
    }
    if (kind === 'request' && v.value !== expected) {
      return {
        refuse: `${field} ${String(v.value)}: v0.1's request lane uses ${expected}`,
        fix: `Set ${field}: ${expected}.`,
      };
    }
    return null;
  };
};

const appRepo = (v: SubsetValue): Narrowing =>
  v.value === '.' || parseGitHubUrl(v.value as string)
    ? null
    : {
        refuse: 'v0.1 works on GitHub repos only: https://github.com/<owner>/<name>',
        fix: 'Use . or a GitHub repo URL.',
      };

/**
 * v0.8: `apps.*.triggers` admits `ONBOARD_TRIGGERS`; v0.8 agentic defence: and `alert`; v1.x TRG:
 * and `schedule` (`APP_TRIGGERS`; it starts work only once the clock is on). `backlog` stays refused.
 */
export const appTriggersNarrow = (v: SubsetValue): Narrowing => {
  const list = v.value as string[];
  const i = list.findIndex((t) => !(APP_TRIGGERS as readonly string[]).includes(t));
  if (i < 0) return null;
  const t = list[i] as string;
  return {
    refuse:
      t === 'backlog'
        ? `trigger ${t}: an app does not start work on backlog (it needs a backlog)`
        : `trigger ${t}: an app starts work only on ${APP_TRIGGERS.join(', ')}`,
    fix: 'Remove the trigger.',
    at: [i],
  };
};

/** v0.8: `dataBoundaries.history` is `none` or `aggregates`; `full` stays refused. */
export const historyNarrow = (v: SubsetValue): Narrowing =>
  (HISTORY_MODES as readonly unknown[]).includes(v.value)
    ? null
    : {
        refuse: `history: ${String(v.value)}: runs never query git history (v0.8 has ${HISTORY_MODES.join(' and ')})`,
        fix: 'Use aggregates or none, or remove it.',
      };

/** v0.8: the runners beside `default`: `next` only. */
export const V08_NEXT_RUNNER = 'next';
const runnerName = (v: SubsetValue): Narrowing =>
  v.keys[0] === V08_NEXT_RUNNER
    ? null
    : {
        refuse: `runner ${v.keys[0] ?? ''}: v0.8 runs default and ${V08_NEXT_RUNNER} only`,
        fix: `Remove it, or name the candidate runner ${V08_NEXT_RUNNER}.`,
      };

/** `ceilings.tools` and a pack Agent's `spec.tools`: `raise` only (v0.5). */
export const allowedToolsNarrow = (v: SubsetValue): Narrowing => {
  const i = (v.value as string[]).findIndex((t) => !V05_TOOLS.includes(t));
  return i < 0
    ? null
    : {
        refuse: `tool ${(v.value as string[])[i]}: v0.5 registers only ${V05_TOOLS.join(', ')}`,
        fix: 'Remove the tool.',
        at: [i],
      };
};

// Forms `inet_aton` (and so many resolvers) read as an IPv4 address: 1.2.3.4, 127.1, 0x7f.1, 2130706433.
const INET_ATON = /^(?:0x[0-9a-f]*|[0-9]+)(?:\.(?:0x[0-9a-f]*|[0-9]+)){0,3}\.?$/i;
// Names that only ever mean "this machine" or "this network", whatever DNS says.
const LOCAL_SUFFIXES = ['localhost', 'local', 'internal', 'home.arpa', 'in-addr.arpa', 'ip6.arpa', 'lan'];

/**
 * v0.6: why `host` cannot be an `allowHosts` entry, or null. The schema already holds it to a
 * lowercase DNS name of at most 253 characters (no wildcard, port, path or user part); this refuses
 * what that pattern still lets through and the proxy's plan refuses too (inv-53): an IP literal,
 * a single label, a local-only name.
 */
export function allowHostProblem(host: string): string | null {
  if (INET_ATON.test(host) || /^[0-9]+$/.test(host.slice(host.lastIndexOf('.') + 1))) return 'an IP literal';
  if (!host.includes('.')) return 'a single label';
  if (LOCAL_SUFFIXES.some((s) => host === s || host.endsWith(`.${s}`))) return 'a local-only name';
  return null;
}

/** `sandbox.allowHosts` and `ceilings.allowHosts`: public DNS names only (v0.6). */
export const allowHostsNarrow = (v: SubsetValue): Narrowing => {
  const list = v.value as string[];
  for (const [i, host] of list.entries()) {
    const why = allowHostProblem(host);
    if (why) {
      return {
        refuse: `host ${host} is ${why}: the proxy tunnels only to public DNS names`,
        fix: 'Use the public DNS name of the host.',
        at: [i],
      };
    }
  }
  return null;
};

/** Issue 24: the rule a refused secret-scan fixture is reported under. */
export const SECRET_FIXTURE_RULE = 'onboarding.secret-fixture';

/** Issue 24: `onboarding.secretScan.*.fixtures`: each glob allowed by `fixtureGlobProblem`. */
export const secretFixturesNarrow = (v: SubsetValue): Narrowing => {
  const list = v.value as string[];
  for (const [i, glob] of list.entries()) {
    const why = fixtureGlobProblem(glob);
    if (why) {
      return {
        refuse: `secret-scan fixture ${JSON.stringify(glob)} is refused: ${why}`,
        fix: 'Name the folders or files that hold test fixtures, such as **/*.test.ts or test/fixtures/**.',
        at: [i],
        rule: SECRET_FIXTURE_RULE,
      };
    }
  }
  return null;
};

/** Issue 24: `onboarding.secretScan`: one entry per repo (GitHub names compare case-insensitively). */
const secretScanNarrow = (v: SubsetValue): Narrowing => {
  const seen = new Set<string>();
  for (const url of Object.keys((v.value ?? {}) as Record<string, unknown>)) {
    const k = url.toLowerCase();
    if (seen.has(k)) {
      return {
        refuse: `secret-scan fixtures name the repo ${url} twice (GitHub names compare case-insensitively)`,
        fix: 'Keep one entry per repo.',
        at: [url],
        rule: SECRET_FIXTURE_RULE,
      };
    }
    seen.add(k);
  }
  return null;
};

/** Draft decision 94: the rule a refused CI runner declaration is reported under. */
export const CI_RUNNER_RULE = 'ci-runners.label';

/** Draft decision 94: `ciRunners`: one entry per repo (GitHub names compare case-insensitively). */
const ciRunnersNarrow = (v: SubsetValue): Narrowing => {
  const seen = new Set<string>();
  for (const url of Object.keys((v.value ?? {}) as Record<string, unknown>)) {
    const k = url.toLowerCase();
    if (seen.has(k)) {
      return {
        refuse: `CI runners name the repo ${url} twice (GitHub names compare case-insensitively)`,
        fix: 'Keep one entry per repo.',
        at: [url],
        rule: CI_RUNNER_RULE,
      };
    }
    seen.add(k);
  }
  return null;
};

/** Draft decision 94: `ciRunners.*.labels`: each label allowed by `ciRunnerLabelProblem`, once in any case. */
export const ciRunnerLabelsNarrow = (v: SubsetValue): Narrowing => {
  const list = v.value as string[];
  const seen = new Set<string>();
  for (const [i, label] of list.entries()) {
    const why = seen.has(label.toLowerCase())
      ? 'it is listed twice (labels compare case-insensitively)'
      : ciRunnerLabelProblem(label);
    seen.add(label.toLowerCase());
    if (why) {
      return {
        refuse: `CI runner label ${JSON.stringify(label)} is refused: ${why}`,
        fix: 'Declare the label only your own runner has, such as asf-ci.',
        at: [i],
        rule: CI_RUNNER_RULE,
      };
    }
  }
  return null;
};

// v0.8 agentic defence (VS-6): `security` (an `ADD_ON_PACKS` alias) is loaded too: its lock entry
// pins it; `alert` and `schedule` runs read its agents and skills (`loadAddOnPack`: text, never a
// policy), and issue 14 lets `spec.skills` and `apps.<app>.skills` attach its skills (text only).
// v1.x wave 1 fix (correctness review 5): an add-on the service does not load yet is refused.
const packAlias = (v: SubsetValue): Narrowing =>
  v.keys[0] === V03_PACK || LOADED_ADD_ON_PACKS.includes(String(v.keys[0]))
    ? null
    : (ADD_ON_PACKS as readonly string[]).includes(String(v.keys[0]))
      ? {
          refuse: `pack ${v.keys[0]}: the service does not load this add-on pack yet (its module is not wired)`,
          fix: 'Remove the pack.',
        }
      : { refuse: `pack ${v.keys[0]}: v0.3 loads one pack, ${V03_PACK}`, fix: 'Remove the pack.' };

const modelProvider = (v: SubsetValue): Narrowing => {
  const r = selectRoute(String(v.value), 'api');
  return r.ok ? null : { refuse: r.refuse, fix: r.fix, rule: r.rule };
};

/** v0.7: the plan selects the route; `seat` only while it is in `MODEL_ROUTES` (model-route.ts). */
const modelPlan = (v: SubsetValue): Narrowing => {
  const provider = v.models?.provider;
  if (provider !== undefined && !selectRoute(provider, 'api').ok) return null; // the provider row says why
  const r = selectRoute(provider ?? 'anthropic', String(v.value));
  return r.ok ? null : { refuse: r.refuse, fix: r.fix, rule: r.rule };
};

/** A tier's model on a key route: a concrete model ID of the provider (route-key refuses the rest). */
const tierModel = (v: SubsetValue): Narrowing => {
  const m = v.models;
  if (!m || !onKeyRoute(m)) return null; // a plan no route takes is refused by its own row
  const why = modelIdProblem(m.provider, String(v.value));
  return why
    ? { refuse: `model ${String(v.value)} is ${why}`, fix: 'Use the concrete model ID.', rule: MODEL_ID_RULE }
    : null;
};

const seatIgnores = (v: SubsetValue): Narrowing => (onSeatPlan(v.models) ? { inert: SEAT_IGNORES } : null);

const priceModel = (v: SubsetValue): Narrowing => {
  const m = v.models;
  const id = v.keys[0] ?? '';
  const why = m && onKeyRoute(m) ? modelIdProblem(m.provider, id) : null;
  return why
    ? {
        refuse: `a price row for ${id}, which is ${why}`,
        fix: 'Key the row by a concrete model ID.',
        rule: MODEL_ID_RULE,
      }
    : null;
};

const usd = (v: SubsetValue): Narrowing => {
  const why = usdProblem(v.value);
  return why ? { refuse: `${String(v.value)} ${why}`, fix: 'Round it to six decimals.', rule: USD_RULE } : null;
};

const monthly = (v: SubsetValue): Narrowing => seatIgnores(v) ?? usd(v);

const fixedValue = (what: string, expected: string) => {
  return (v: SubsetValue): Narrowing =>
    v.value === expected
      ? null
      : { refuse: `${what} ${String(v.value)}: v0.1 supports only ${expected}`, fix: `Set ${what}: ${expected}.` };
};

// ---- rows ----

/** A runner's leaves (`default`, and v0.8's `next` through `runners.*`: the entry row refuses other names). */
function runnerRows(base: string): SubsetRow[] {
  const r = (leaf: string, c: SubsetClass, reason: string, narrow?: SubsetRow['narrow']): SubsetRow => ({
    path: `${base}.${leaf}`,
    class: c,
    reason,
    ...(narrow ? { narrow } : {}),
  });
  return [
    r('harness.type', 'enforced', 'the harness adapter of v0.1', harnessType),
    r('harness.version', 'enforced', 'a step starts only if the harness reports this exact version (start check)'),
    r('model', 'enforced', 'resolved through .factory/models.yaml; bounded by ceilings.models'),
    r('sandbox', 'enforced', 'the sandbox block: isolation, egress and allowHosts, each bounded by its ceiling'),
    r('sandbox.isolation', 'enforced', ISOLATION),
    r('sandbox.egress', 'enforced', EGRESS),
    r('sandbox.allowHosts', 'enforced', ALLOW_HOSTS, allowHostsNarrow),
    r('limits.maxTurns', 'enforced', '--max-turns of every step; bounded by ceilings.maxTurns'),
    r('limits.maxBudgetUsd', 'enforced', RUN_BUDGET, usd),
    r('limits.timeoutMinutes', 'enforced', 'the run wall clock; bounded by ceilings.timeoutMinutes'),
  ];
}

function refusedAll(schema: string, leaves: readonly string[], reason: string): SubsetRow[] {
  return [
    { path: `${schema}:`, class: 'refused', reason },
    ...leaves.map((l): SubsetRow => ({ path: `${schema}:${l}`, class: 'refused', reason })),
  ];
}

export const SUBSET_TABLE: readonly SubsetRow[] = [
  // ---- factory.yaml ----
  { path: 'factory:apiVersion', class: 'enforced', reason: ENVELOPE },
  { path: 'factory:kind', class: 'enforced', reason: ENVELOPE },
  { path: 'factory:metadata.name', class: 'enforced', reason: ENVELOPE },
  {
    path: 'factory:spec.packs.*',
    class: 'enforced',
    reason:
      'packs.core: the pinned core pack (lock, packs.allow, commit and tree hash); packs.security (v0.8 agentic defence): the add-on pack of alert runs, pinned the same way',
    narrow: packAlias,
  },
  {
    path: 'factory:spec.packs.*.git',
    class: 'enforced',
    reason: 'the pack source: must pass packs.allow and equal the lock (resolve layer)',
  },
  {
    path: 'factory:spec.packs.*.ref',
    class: 'enforced',
    reason: 'the pack tag or commit: must equal the lock (resolve layer); apply fetches the locked commit',
  },
  // AU-11: a pack pinned from a folder of its repository (the factory repo's packs/core).
  {
    path: 'factory:spec.packs.*.path',
    class: 'enforced',
    reason: "the pack's folder in its repo: must equal the lock (resolve layer); the lock hashes that subtree only",
  },
  {
    path: 'factory:spec.policies',
    class: 'enforced',
    reason: 'local (.factory/policies/local.yaml) and the core pack policies, combined by the table',
    narrow: policiesList,
  },
  ...runnerRows('factory:spec.runners.default'),
  { path: 'factory:spec.runners.*', class: 'enforced', reason: `${ONE_RUNNER}; ${NEXT_RUNNER}`, narrow: runnerName },
  ...runnerRows('factory:spec.runners.*'),
  {
    path: 'factory:spec.lanes.*',
    class: 'enforced',
    reason: 'one request lane (development) and at most one session lane',
    narrow: laneEntry,
  },
  {
    path: 'factory:spec.lanes.*.triggers',
    class: 'enforced',
    reason: 'request starts intake; session is the factory start slice',
    narrow: laneTriggers,
  },
  {
    path: 'factory:spec.lanes.*.agent',
    class: 'enforced',
    reason: `the request lane runs ${V01_AGENT}`,
    narrow: laneRef('agent', V01_AGENT),
  },
  {
    path: 'factory:spec.lanes.*.intake',
    class: 'enforced',
    reason: `the request lane's intake is ${V01_INTAKE}`,
    narrow: laneRef('intake', V01_INTAKE),
  },
  {
    // v0.2: the session lane's number binds too (it was inert in v0.1). Both are checked against
    // ceilings.maxOpenPRs by the guardrails layer.
    path: 'factory:spec.lanes.*.maxOpenPRs',
    class: 'enforced',
    reason:
      'request lane: the queue holds a run while the lane has this many open pull requests; ' +
      'session lane: this many ready session pull requests hold a review slot',
  },
  {
    path: 'factory:spec.apps.*.repo',
    class: 'enforced',
    reason: 'the repo a run checks out and publishes to',
    narrow: appRepo,
  },
  // v1.x MAP (wave 2 wiring): the app root is enforced (MAP's row: the checkout, `outside-app`, the
  // tier); the environment stays refused until a sandbox adapter boots it.
  mapRow('factory:spec.apps.*.path'),
  { path: 'factory:spec.apps.*.environment', class: 'refused', reason: NO_ENVIRONMENT },
  // AU-12: two runs of one app do not start at once (`service/src/run/checks.ts`). Absent: today.
  { path: 'factory:spec.apps.*.maxParallelRuns', class: 'enforced', reason: APP_PARALLEL_RUNS },
  // AU-7 (plan-autonomy §3): the app's VM toolchains. Read by `factory vm toolchain sync` and the
  // status probe; a run never changes them (factory.yaml is an always-human path). Absent: the VM's
  // default, Node 24 LTS.
  { path: 'factory:spec.apps.*.toolchains', class: 'enforced', reason: TOOLCHAINS },
  {
    path: 'factory:spec.apps.*.toolchains.node',
    class: 'enforced',
    reason: `${TOOLCHAINS}: the Node major`,
    narrow: (v) => toolchainConflict(v, 'node'),
  },
  {
    path: 'factory:spec.apps.*.toolchains.rust',
    class: 'enforced',
    reason: `${TOOLCHAINS}: the Rust release`,
    narrow: (v) => toolchainConflict(v, 'rust'),
  },
  {
    path: 'factory:spec.apps.*.toolchains.rustComponents',
    class: 'enforced',
    reason: `${TOOLCHAINS}: rustup components`,
    narrow: rustComponentsNarrow,
  },
  { path: 'factory:spec.apps.*.toolchains.packages', class: 'enforced', reason: `${TOOLCHAINS}: apt packages` },
  // Issue #5: the Postgres server binaries for the app's tests (no system server; a step starts its
  // own on a unix socket). Carried to the VM as the `postgresql-<major>` apt package.
  {
    path: 'factory:spec.apps.*.toolchains.postgres',
    class: 'enforced',
    reason: `${TOOLCHAINS}: the Postgres major (server binaries only; each step starts its own server on a unix socket)`,
    narrow: (v) => toolchainConflict(v, 'postgres'),
  },
  // AU-8 (issue 14): skills attached to one app; resolved and checked by `app-skills.ts` (local
  // SKILL.md form and size, core pack only, at most APP_SKILLS_MAX). Absent: no skill text (X-1).
  {
    path: 'factory:spec.apps.*.skills',
    class: 'enforced',
    reason: "the app's skills: their text joins its spec, build, fix, verify and review steps (text only)",
  },
  // Issue 14: the factory-wide tier, every app's (checked by `app-skills.ts` like an app's list).
  {
    path: 'factory:spec.skills',
    class: 'enforced',
    reason: "every app's skills: their text joins each app's spec, build, fix, verify and review steps (text only)",
  },
  // AU-2 (proposed decision 87): the app's own tracker; its key prefix must be usable and unique.
  { path: 'factory:spec.apps.*.tracker', class: 'enforced', reason: APP_TRACKER, narrow: appTrackerNarrow },
  // An app's colour (text for people) and its related apps (listed apps, never itself, each once).
  { path: 'factory:spec.apps.*.display', class: 'enforced', reason: APP_DISPLAY },
  { path: 'factory:spec.apps.*.display.color', class: 'enforced', reason: APP_DISPLAY },
  { path: 'factory:spec.apps.*.display.name', class: 'enforced', reason: APP_DISPLAY_NAME },
  { path: 'factory:spec.apps.*.related', class: 'enforced', reason: APP_RELATED, narrow: appRelatedNarrow },
  // v1.x CHT (decision 65): the factory's code chooses whether the team chat door reads channels.
  // Absent: history off (X1: `EffectiveConfig.chat` stays absent, and nothing reads it while
  // `DeployConfig.chat` is unset).
  { path: 'factory:spec.chat', class: 'enforced', reason: CHAT_HISTORY },
  { path: 'factory:spec.chat.history', class: 'enforced', reason: CHAT_HISTORY },

  // ---- policies/<name>.yaml ----
  { path: 'policy:apiVersion', class: 'enforced', reason: ENVELOPE },
  { path: 'policy:kind', class: 'enforced', reason: ENVELOPE },
  { path: 'policy:metadata.name', class: 'enforced', reason: 'equals the file name (resolve layer)' },
  { path: 'policy:spec.levels', class: 'enforced', reason: LEVELS },
  { path: 'policy:spec.levels.ship', class: 'enforced', reason: LEVELS },
  { path: 'policy:spec.levels.build', class: 'enforced', reason: LEVELS },
  { path: 'policy:spec.levels.propose', class: 'enforced', reason: LEVELS },
  { path: 'policy:spec.apps.*.triggers', class: 'enforced', reason: APP_TRIGGERS_REASON, narrow: appTriggersNarrow },
  // v1.x MAP (wave 2 wiring): readers are enforced (MAP-1 mounts, MAP-2 the combine floor; absent: none).
  mapRow('policy:spec.apps.*.readers'),
  { path: 'policy:spec.apps.*.credentials', class: 'enforced', reason: CREDENTIALS },
  { path: 'policy:spec.apps.*.reviews', class: 'enforced', reason: APP_REVIEWS_REASON },
  { path: 'policy:spec.apps.*.untested', class: 'enforced', reason: APP_UNTESTED_REASON },
  { path: 'policy:spec.areas[].apps', class: 'enforced', reason: 'scopes the area to these apps (tier function)' },
  { path: 'policy:spec.areas[].paths', class: 'enforced', reason: 'paths the area covers (tier function)' },
  { path: 'policy:spec.areas[].ship', class: 'refused', reason: AREA_LEVELS },
  { path: 'policy:spec.areas[].build', class: 'refused', reason: AREA_LEVELS },
  {
    path: 'policy:spec.areas[].maxTier',
    class: 'enforced',
    reason: 'caps the merge tier of a change touching the area',
  },
  { path: 'policy:spec.mergeTiers.autoMerge', class: 'report-only', reason: AUTO_MERGE },
  { path: 'policy:spec.mergeTiers.autoMerge.apps', class: 'report-only', reason: AUTO_MERGE },
  { path: 'policy:spec.mergeTiers.autoMerge.paths', class: 'report-only', reason: AUTO_MERGE },
  { path: 'policy:spec.mergeTiers.autoMerge.maxLines', class: 'report-only', reason: AUTO_MERGE },
  { path: 'policy:spec.mergeTiers.autoMerge.require', class: 'report-only', reason: AUTO_MERGE },
  {
    path: 'policy:spec.mergeTiers.autoMerge.mode',
    class: 'enforced',
    reason: AUTO_MERGE_SWITCH,
  },
  { path: 'policy:spec.mergeTiers.approveMerge.maxLines', class: 'enforced', reason: 'tier function: size bound' },
  { path: 'policy:spec.mergeTiers.approveMerge.require', class: 'enforced', reason: 'tier function: required checks' },
  { path: 'policy:spec.ceilings.tools', class: 'enforced', reason: RAISE_ONLY, narrow: allowedToolsNarrow },
  {
    path: 'policy:spec.ceilings.models',
    class: 'enforced',
    reason: 'guardrails layer: the tiers both runners (default and next) may use',
  },
  { path: 'policy:spec.ceilings.egress', class: 'enforced', reason: CEILING_EGRESS },
  {
    path: 'policy:spec.ceilings.allowHosts',
    class: 'enforced',
    reason: CEILING_ALLOW_HOSTS,
    narrow: allowHostsNarrow,
  },
  { path: 'policy:spec.ceilings.maxTurns', class: 'enforced', reason: 'guardrails layer: runner limits' },
  { path: 'policy:spec.ceilings.maxBudgetUsd', class: 'enforced', reason: CEILING_BUDGET },
  { path: 'policy:spec.ceilings.timeoutMinutes', class: 'enforced', reason: 'guardrails layer: runner limits' },
  { path: 'policy:spec.ceilings.maxOpenPRs', class: 'enforced', reason: 'guardrails layer: lane review budgets' },
  { path: 'policy:spec.ceilings.maxRaisedPerDay', class: 'enforced', reason: `${RAISE_CAP}; 0 pauses raising` },
  { path: 'policy:spec.ceilings.maxOpenRaised', class: 'enforced', reason: RAISE_CAP },
  { path: 'policy:spec.ceilings.isolation', class: 'enforced', reason: CEILING_ISOLATION },
  {
    path: 'policy:spec.dataBoundaries.deny',
    class: 'enforced',
    reason:
      'kept out of every checkout and refused in every change; the dependency watch sends nothing of a repo but public-registry package names and versions, to api.osv.dev only',
  },
  { path: 'policy:spec.dataBoundaries.history', class: 'enforced', reason: HISTORY, narrow: historyNarrow },
  { path: 'policy:spec.onboarding', class: 'enforced', reason: SECRET_FIXTURES },
  { path: 'policy:spec.onboarding.secretScan', class: 'enforced', reason: SECRET_FIXTURES, narrow: secretScanNarrow },
  {
    path: 'policy:spec.onboarding.secretScan.*.fixtures',
    class: 'enforced',
    reason: SECRET_FIXTURES,
    narrow: secretFixturesNarrow,
  },
  { path: 'policy:spec.onboarding.secretScan.*.reason', class: 'enforced', reason: SECRET_FIXTURES },
  // Draft decision 94
  { path: 'policy:spec.ciRunners', class: 'enforced', reason: CI_RUNNERS, narrow: ciRunnersNarrow },
  { path: 'policy:spec.ciRunners.*.labels', class: 'enforced', reason: CI_RUNNERS, narrow: ciRunnerLabelsNarrow },
  { path: 'policy:spec.ciRunners.*.reason', class: 'enforced', reason: CI_RUNNERS },
  // autonomy AU-3, AU-4
  { path: 'policy:spec.fixSteps', class: 'enforced', reason: FIX_STEPS_REASON },
  { path: 'policy:spec.conflictSteps', class: 'enforced', reason: CONFLICT_STEPS_REASON }, // S-M5
  { path: 'policy:spec.followUpOnExhausted', class: 'enforced', reason: FOLLOW_UP_REASON },
  { path: 'policy:spec.reviewAgent', class: 'enforced', reason: REVIEW_AGENT_REASON },
  { path: 'policy:spec.reviewAgent.fixOn', class: 'enforced', reason: REVIEW_AGENT_REASON },
  // AU-17: the learning switch (a local policy only; `checkSubset` refuses it in a pack policy).
  {
    path: 'policy:spec.learn',
    class: 'enforced',
    reason:
      'AU-17: true records fixed-field lessons per app, lets the curator propose context/lessons.md for a person to merge, and shows rule suggestions; absent or false: off',
  },
  // Context auto-merge (a local policy only; `checkSubset` refuses it in a pack policy).
  { path: 'policy:spec.context', class: 'enforced', reason: CONTEXT_AUTO_MERGE_REASON },
  { path: 'policy:spec.context.autoMerge', class: 'enforced', reason: CONTEXT_AUTO_MERGE_REASON },
  // Remote MCP door P6 (a local policy only; `checkSubset` refuses it in a pack policy).
  { path: 'policy:spec.remoteMcp', class: 'enforced', reason: REMOTE_MCP_REASON },
  { path: 'policy:spec.remoteMcp.text', class: 'enforced', reason: REMOTE_MCP_REASON },
  { path: 'policy:spec.remoteMcp.write', class: 'enforced', reason: REMOTE_MCP_REASON },
  { path: 'policy:spec.packs', class: 'enforced', reason: PACK_TRUST },
  { path: 'policy:spec.packs.allow', class: 'enforced', reason: PACK_TRUST },
  // AU-1
  { path: 'policy:spec.autoAccept', class: 'enforced', reason: AUTO_ACCEPT },
  { path: 'policy:spec.autoAccept[].app', class: 'enforced', reason: AUTO_ACCEPT, narrow: autoAcceptAppNarrow },
  { path: 'policy:spec.autoAccept[].routes', class: 'enforced', reason: AUTO_ACCEPT },
  { path: 'policy:spec.autoAccept[].requesters', class: 'enforced', reason: AUTO_ACCEPT },
  { path: 'policy:spec.autoAccept[].expires', class: 'enforced', reason: AUTO_ACCEPT, narrow: autoAcceptExpiresNarrow },
  { path: 'policy:spec.acceptFromTracker', class: 'enforced', reason: ACCEPT_FROM_TRACKER },
  // GH-115 part 1
  { path: 'policy:spec.decisionDoors', class: 'enforced', reason: DECISION_DOORS_REASON, narrow: decisionDoorsNarrow },
  // AU-16: the autopilot preset, the merge risk limit and a rule's classification filters.
  { path: 'policy:spec.autopilot', class: 'enforced', reason: AUTOPILOT_REASON },
  { path: 'policy:spec.autoMergeMaxRisk', class: 'enforced', reason: AUTO_MERGE_MAX_RISK_REASON },
  { path: 'policy:spec.autoAccept[].kinds', class: 'enforced', reason: AUTO_ACCEPT },
  { path: 'policy:spec.autoAccept[].maxRisk', class: 'enforced', reason: AUTO_ACCEPT },

  // ---- agents/<name>.md, a pack's pack.yaml, factory.lock ----
  // A pack's agents and skills are read by loadPack (pack/load.ts), not by these rows: local
  // Agent files stay refused.
  ...refusedAll(
    'agent',
    ['apiVersion', 'kind', 'metadata.name', 'spec.extends', 'spec.description', 'spec.runner', 'spec.skills'],
    LOCAL_AGENT,
  ),
  {
    // v0.5: never reached in a local Agent file (the `agent:` row refuses the file); loadPack holds
    // a pack Agent's tools to this narrowing.
    path: 'agent:spec.tools',
    class: 'enforced',
    reason: `a pack Agent's tools, read by loadPack: ${RAISE_TOOL} only (local Agent files stay refused)`,
    narrow: allowedToolsNarrow,
  },
  { path: 'pack:', class: 'enforced', reason: PACK_MANIFEST },
  { path: 'pack:apiVersion', class: 'enforced', reason: ENVELOPE },
  { path: 'pack:kind', class: 'enforced', reason: ENVELOPE },
  {
    path: 'pack:metadata.name',
    class: 'enforced',
    reason: `the pack alias; v0.3 loads only ${V03_PACK}`,
    narrow: fixedValue('metadata.name', V03_PACK),
  },
  { path: 'pack:spec.description', class: 'enforced', reason: 'one line, shown by factory install' },
  {
    path: 'pack:spec.requires.api',
    class: 'enforced',
    reason: 'the manifest API the pack is written for',
    narrow: fixedValue('requires.api', V03_PACK_API),
  },
  { path: 'lock:', class: 'enforced', reason: LOCK },
  { path: 'lock:lockVersion', class: 'enforced', reason: ENVELOPE },
  ...(['git', 'ref', 'commit', 'contentHash', 'path'] as const).map(
    (leaf): SubsetRow => ({ path: `lock:packs.*.${leaf}`, class: 'enforced', reason: LOCK }),
  ),

  // ---- .factory/models.yaml (deployment config) ----
  {
    path: 'models:provider',
    class: 'enforced',
    reason: 'the one model provider: anthropic (route anthropic-api, or seat) or openrouter (route openrouter)',
    narrow: modelProvider,
  },
  {
    path: 'models:plan',
    class: 'enforced',
    reason: 'with the provider, selects the route: api is a per-token key held at the proxy; seat until it is removed',
    narrow: modelPlan,
  },
  {
    path: 'models:tiers.*',
    class: 'enforced',
    reason:
      'the model ID per tier; write-once at apply; on a key route a concrete model (a price row records its dollars)',
    narrow: tierModel,
  },
  { path: 'models:prices', class: 'enforced', reason: PRICES, narrow: seatIgnores },
  { path: 'models:prices.*', class: 'enforced', reason: PRICES, narrow: priceModel },
  ...(['input', 'output', 'cacheRead', 'cacheWrite', 'maxCallUsd'] as const).map(
    (leaf): SubsetRow => ({ path: `models:prices.*.${leaf}`, class: 'enforced', reason: PRICES, narrow: usd }),
  ),
  { path: 'models:monthlyBudgetUsd', class: 'enforced', reason: MONTHLY, narrow: monthly },
];

const byPath = new Map(SUBSET_TABLE.map((r) => [r.path, r]));

export function subsetRow(path: SchemaPath): SubsetRow | undefined {
  return byPath.get(path);
}

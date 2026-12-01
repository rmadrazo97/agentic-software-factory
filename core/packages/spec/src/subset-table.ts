// The v0.1 subset table (plan §9): one row per schema leaf, `enforced`, `refused` or `inert`,
// each with its reason. Container rows (a block, a map entry, a whole document) are optional;
// a container that is refused or inert is reported once and its leaves are not visited.
//
// A row may `narrow`: v0.1 enforces the leaf only for some values (one runner, the `request`
// and `session` lanes, GitHub repos, ...). v0.2 widens one row: the session lane's `maxOpenPRs`
// is enforced (the review budget), no longer inert. Narrowing returns a refusal (rule
// `unsupported-in-v0.1`), an inert notice, or null to keep the row's class.
//
// The unclassified-leaf test (subset-table.test.ts) walks every schema and fails on a leaf with
// no row, a row with no schema node, or a duplicate. Widening a later rung = changing rows here.
import type { Factory, Lane } from './generated/factory.js';
import type { DocPath } from './parse.js';
import type { SchemaPath } from './schema-walk.js';

export type SubsetClass = 'enforced' | 'refused' | 'inert';

export interface SubsetValue {
  readonly value: unknown;
  /** Concrete keys the row's `*` segments matched, outermost first. */
  readonly keys: readonly string[];
  readonly docPath: DocPath;
  /** The tree's Factory manifest, for rows that depend on another field (the lane kind). */
  readonly factory: Factory | null;
}

export type Narrowing =
  | { readonly refuse: string; readonly fix?: string; readonly at?: DocPath }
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
const ONE_RUNNER = 'v0.1 runs one runner, `default`';
const SANDBOX =
  'the poc-vm sandbox delivers neither isolation nor egress control; an explicit sandbox block is refused (decision 55)';
const NO_DOLLARS = 'no dollar count on route seat';
const LOCAL_AGENT = 'v0.1 loads no local Agent file: lanes use the built-in core:implementer';
const NO_PACK = 'v0.1 loads no pack: packs.core resolves to the built-in pack';
const NO_LOCK = 'factory.lock is not read in v0.1: packs.core resolves to the built-in pack';
const PACK_CORE =
  'packs.core resolves to the built-in pack; its git and ref are not fetched and factory.lock is not read';
const LEVELS = 'a second level-holder; v0.1 has one owner (decision 47)';
const AUTO_MERGE = 'v0.1 has no auto-merge tier; everything else gets approve-merge or full review';
const NO_RAISE = 'no raise action exists in v0.1';
const NO_CREDENTIALS = 'v0.1 runs get no credentials and no cross-app reads';
const NO_PACK_TRUST = 'v0.1 fetches no pack, so there is no pack source to trust';
const NO_TOOLS = 'v0.1 registers no tools or MCP servers for runs';

export const V01_TRIGGERS = ['request', 'session'] as const;
export const V01_HARNESS = 'claude-code';
export const V01_PROVIDER = 'anthropic';
export const V01_PLAN = 'seat';
/** The api's `EffectiveLane.name`: the request lane's name in v0.1. */
export const V01_REQUEST_LANE = 'development';
export const V01_AGENT = 'core:implementer';
export const V01_INTAKE = 'core:triage';
export const V01_POLICY = 'local';

export type LaneKind = 'request' | 'session' | 'other';

export function laneKind(lane: Lane | undefined): LaneKind {
  const t = lane?.triggers ?? [];
  if (t.length === 1 && t[0] === 'request') return 'request';
  if (t.length === 1 && t[0] === 'session') return 'session';
  return 'other';
}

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
      return { refuse: `pack policy ${ref}: v0.1 applies no pack policy`, fix: 'Remove it.', at: [i] };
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
    if (!(V01_TRIGGERS as readonly string[]).includes(t)) {
      return {
        refuse: `trigger ${t}: v0.1 starts work only on request (and session for factory start)`,
        fix: 'Remove the trigger.',
        at: [i],
      };
    }
  }
  if (list.length > 1) {
    return {
      refuse: 'one lane with both request and session: v0.1 keeps them in separate lanes',
      fix: 'Split it into a request lane and a session lane.',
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

const policyTriggers = (v: SubsetValue): Narrowing => {
  const i = (v.value as string[]).findIndex((t) => t !== 'request');
  return i < 0
    ? null
    : {
        refuse: `trigger ${(v.value as string[])[i]}: v0.1 starts work only on request`,
        fix: 'Remove the trigger.',
        at: [i],
      };
};

const history = (v: SubsetValue): Narrowing =>
  v.value === 'full'
    ? { refuse: 'history: full: v0.1 runs get no git history', fix: 'Use aggregates or none, or remove it.' }
    : null;

const packAlias = (v: SubsetValue): Narrowing =>
  v.keys[0] === 'core'
    ? null
    : { refuse: `pack ${v.keys[0]}: v0.1 fetches no pack; only core, which is built in`, fix: 'Remove the pack.' };

const fixedValue = (what: string, expected: string) => {
  return (v: SubsetValue): Narrowing =>
    v.value === expected
      ? null
      : { refuse: `${what} ${String(v.value)}: v0.1 supports only ${expected}`, fix: `Set ${what}: ${expected}.` };
};

// ---- rows ----

function runnerRows(base: string, cls: 'enforced' | 'refused'): SubsetRow[] {
  const r = (leaf: string, c: SubsetClass, reason: string, narrow?: SubsetRow['narrow']): SubsetRow =>
    cls === 'refused'
      ? { path: `${base}.${leaf}`, class: 'refused', reason: ONE_RUNNER }
      : { path: `${base}.${leaf}`, class: c, reason, ...(narrow ? { narrow } : {}) };
  return [
    r('harness.type', 'enforced', 'the harness adapter of v0.1', harnessType),
    r('harness.version', 'enforced', 'a step starts only if the harness reports this exact version (start check)'),
    r('model', 'enforced', 'resolved through .factory/models.yaml; bounded by ceilings.models'),
    r('sandbox', 'refused', SANDBOX),
    r('sandbox.isolation', 'refused', SANDBOX),
    r('sandbox.egress', 'refused', SANDBOX),
    r('sandbox.allowHosts', 'refused', SANDBOX),
    r('limits.maxTurns', 'enforced', '--max-turns of every step; bounded by ceilings.maxTurns'),
    r('limits.maxBudgetUsd', 'refused', NO_DOLLARS),
    r('limits.timeoutMinutes', 'enforced', 'the run wall clock; bounded by ceilings.timeoutMinutes'),
  ];
}

function refusedAll(schema: string, leaves: readonly string[], reason: string): SubsetRow[] {
  return [
    { path: `${schema}:`, class: 'refused', reason },
    ...leaves.map((l): SubsetRow => ({ path: `${schema}:${l}`, class: 'refused', reason })),
  ];
}

function inertAll(schema: string, leaves: readonly string[], reason: string): SubsetRow[] {
  return [
    { path: `${schema}:`, class: 'inert', reason },
    ...leaves.map((l): SubsetRow => ({ path: `${schema}:${l}`, class: 'inert', reason })),
  ];
}

export const SUBSET_TABLE: readonly SubsetRow[] = [
  // ---- factory.yaml ----
  { path: 'factory:apiVersion', class: 'enforced', reason: ENVELOPE },
  { path: 'factory:kind', class: 'enforced', reason: ENVELOPE },
  { path: 'factory:metadata.name', class: 'enforced', reason: ENVELOPE },
  { path: 'factory:spec.packs.*', class: 'inert', reason: PACK_CORE, narrow: packAlias },
  { path: 'factory:spec.packs.*.git', class: 'inert', reason: PACK_CORE },
  { path: 'factory:spec.packs.*.ref', class: 'inert', reason: PACK_CORE },
  {
    path: 'factory:spec.policies',
    class: 'enforced',
    reason: 'exactly [local]: v0.1 reads .factory/policies/local.yaml',
    narrow: policiesList,
  },
  ...runnerRows('factory:spec.runners.default', 'enforced'),
  { path: 'factory:spec.runners.*', class: 'refused', reason: ONE_RUNNER },
  ...runnerRows('factory:spec.runners.*', 'refused'),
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
  { path: 'factory:spec.apps.*.path', class: 'refused', reason: 'v0.1 checks out whole repos (no monorepo subfolder)' },
  { path: 'factory:spec.apps.*.environment', class: 'refused', reason: 'v0.1 boots no app environment' },

  // ---- policies/<name>.yaml ----
  { path: 'policy:apiVersion', class: 'enforced', reason: ENVELOPE },
  { path: 'policy:kind', class: 'enforced', reason: ENVELOPE },
  { path: 'policy:metadata.name', class: 'enforced', reason: 'equals the file name (resolve layer)' },
  { path: 'policy:spec.levels', class: 'refused', reason: LEVELS },
  { path: 'policy:spec.levels.ship', class: 'refused', reason: LEVELS },
  { path: 'policy:spec.levels.build', class: 'refused', reason: LEVELS },
  { path: 'policy:spec.levels.propose', class: 'refused', reason: LEVELS },
  {
    path: 'policy:spec.apps.*.triggers',
    class: 'enforced',
    reason: 'the run-time gate: an app starts work only on a listed trigger',
    narrow: policyTriggers,
  },
  { path: 'policy:spec.apps.*.readers', class: 'refused', reason: NO_CREDENTIALS },
  { path: 'policy:spec.apps.*.credentials', class: 'refused', reason: NO_CREDENTIALS },
  { path: 'policy:spec.areas[].apps', class: 'enforced', reason: 'scopes the area to these apps (tier function)' },
  { path: 'policy:spec.areas[].paths', class: 'enforced', reason: 'paths the area covers (tier function)' },
  { path: 'policy:spec.areas[].ship', class: 'refused', reason: LEVELS },
  { path: 'policy:spec.areas[].build', class: 'refused', reason: LEVELS },
  {
    path: 'policy:spec.areas[].maxTier',
    class: 'enforced',
    reason: 'caps the merge tier of a change touching the area',
  },
  { path: 'policy:spec.mergeTiers.autoMerge', class: 'refused', reason: AUTO_MERGE },
  { path: 'policy:spec.mergeTiers.autoMerge.apps', class: 'refused', reason: AUTO_MERGE },
  { path: 'policy:spec.mergeTiers.autoMerge.paths', class: 'refused', reason: AUTO_MERGE },
  { path: 'policy:spec.mergeTiers.autoMerge.maxLines', class: 'refused', reason: AUTO_MERGE },
  { path: 'policy:spec.mergeTiers.autoMerge.require', class: 'refused', reason: AUTO_MERGE },
  { path: 'policy:spec.mergeTiers.approveMerge.maxLines', class: 'enforced', reason: 'tier function: size bound' },
  { path: 'policy:spec.mergeTiers.approveMerge.require', class: 'enforced', reason: 'tier function: required checks' },
  { path: 'policy:spec.ceilings.tools', class: 'refused', reason: NO_TOOLS },
  { path: 'policy:spec.ceilings.models', class: 'enforced', reason: 'guardrails layer: runner tiers' },
  { path: 'policy:spec.ceilings.egress', class: 'refused', reason: SANDBOX },
  { path: 'policy:spec.ceilings.allowHosts', class: 'refused', reason: SANDBOX },
  { path: 'policy:spec.ceilings.maxTurns', class: 'enforced', reason: 'guardrails layer: runner limits' },
  { path: 'policy:spec.ceilings.maxBudgetUsd', class: 'refused', reason: NO_DOLLARS },
  { path: 'policy:spec.ceilings.timeoutMinutes', class: 'enforced', reason: 'guardrails layer: runner limits' },
  { path: 'policy:spec.ceilings.maxOpenPRs', class: 'enforced', reason: 'guardrails layer: lane review budgets' },
  { path: 'policy:spec.ceilings.maxRaisedPerDay', class: 'inert', reason: NO_RAISE },
  { path: 'policy:spec.ceilings.maxOpenRaised', class: 'inert', reason: NO_RAISE },
  { path: 'policy:spec.ceilings.isolation', class: 'refused', reason: SANDBOX },
  {
    path: 'policy:spec.dataBoundaries.deny',
    class: 'enforced',
    reason: 'kept out of every checkout and refused in every change',
  },
  {
    path: 'policy:spec.dataBoundaries.history',
    class: 'enforced',
    reason: 'v0.1 checkouts carry no history, which meets none and aggregates',
    narrow: history,
  },
  { path: 'policy:spec.packs', class: 'refused', reason: NO_PACK_TRUST },
  { path: 'policy:spec.packs.allow', class: 'refused', reason: NO_PACK_TRUST },

  // ---- agents/<name>.md, a pack's pack.yaml, factory.lock ----
  ...refusedAll(
    'agent',
    [
      'apiVersion',
      'kind',
      'metadata.name',
      'spec.extends',
      'spec.description',
      'spec.runner',
      'spec.skills',
      'spec.tools',
    ],
    LOCAL_AGENT,
  ),
  ...refusedAll('pack', ['apiVersion', 'kind', 'metadata.name', 'spec.description', 'spec.requires.api'], NO_PACK),
  ...inertAll('lock', ['lockVersion', 'packs.*.git', 'packs.*.ref', 'packs.*.commit', 'packs.*.contentHash'], NO_LOCK),

  // ---- .factory/models.yaml (deployment config) ----
  {
    path: 'models:provider',
    class: 'enforced',
    reason: 'the one provider of route seat',
    narrow: fixedValue('provider', V01_PROVIDER),
  },
  { path: 'models:plan', class: 'enforced', reason: 'the plan of route seat', narrow: fixedValue('plan', V01_PLAN) },
  { path: 'models:tiers.*', class: 'enforced', reason: 'the model ID per tier; write-once at apply' },
];

const byPath = new Map(SUBSET_TABLE.map((r) => [r.path, r]));

export function subsetRow(path: SchemaPath): SubsetRow | undefined {
  return byPath.get(path);
}

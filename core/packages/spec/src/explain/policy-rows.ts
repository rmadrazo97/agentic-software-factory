// The combined policy as explain rows, in `EffectivePolicy`'s coordinates: `mergeTiers` and
// `dataBoundaries` are flattened the way the effective configuration flattens them
// (`policy.approveMerge.*`, `policy.deny`, `policy.packsAllow`), and the full spec's other fields
// follow the same style (`policy.autoMerge.*`, `policy.history`, `policy.levels.*`).
import type { PolicySpec, Tier } from '@asf/api';
import { DEFAULT_DECISION_DOORS, orderDecisionDoors } from '@asf/api';
import { areaKey } from '../combine/table.js';
import type { AttributedPolicy, PolicySeg } from './attribute.js';
import type { ExplainBound, ExplainOrigin, RowList } from './rows.js';

type Ceilings = NonNullable<PolicySpec['ceilings']>;
export type CeilingKey = keyof Ceilings;

/**
 * Schema order. `EffectivePolicy.ceilings` carries `tools`, `models`, `maxTurns`, `timeoutMinutes`,
 * `maxOpenPRs`, (v0.5) the two raise caps and (v0.6) `isolation`, `egress`, `allowHosts`.
 */
const CEILING_KEYS: readonly CeilingKey[] = [
  'tools',
  'models',
  'egress',
  'allowHosts',
  'maxTurns',
  'maxBudgetUsd',
  'timeoutMinutes',
  'maxOpenPRs',
  'maxRaisedPerDay',
  'maxOpenRaised',
  'isolation',
];

/** A value a ceiling falls back to when no policy sets it (the setting it would bound). */
export interface Fallback {
  /**
   * Null: the effective value when no policy sets it allows nothing (v0.5 `ceilings.tools`); an
   * empty list for v0.6's `ceilings.allowHosts` (no host).
   */
  readonly value: number | string[] | null;
  readonly origin: ExplainOrigin;
}

export interface PolicyRowsOptions {
  /** `policy` for the factory's combined policy; `policy/<name>` for a pack repo's own policies. */
  readonly prefix: string;
  /**
   * The factory's effective policy (`EffectiveConfig.policy`): an app gate with no triggers allows
   * `request`, absent blocks read as empty or null, unset ceilings fall back, and the policy name
   * is shown. Off for a pack repo's policy, which is explained as written.
   */
  readonly effective?: {
    readonly fallbacks: Partial<Record<CeilingKey, Fallback>>;
    /** The one local policy in force, its name and the line of `metadata.name`. */
    readonly name: { value: string; origin: ExplainOrigin } | null;
    /** `packs.allow` as the resolve layer checked it. */
    readonly packsAllow: string[];
  };
}

/** The ceiling that bounds a setting, when a policy (or the built-in default) sets one. */
export function boundOf(policy: PolicySpec, key: CeilingKey): ExplainBound | undefined {
  const value = policy.ceilings?.[key];
  if (value === undefined) return undefined;
  return { by: `policy.ceilings.${key}`, value: Array.isArray(value) ? [...value] : value };
}

type Area = NonNullable<PolicySpec['areas']>[number];

/**
 * Areas in the effective configuration's order: those with a `maxTier` first (the only ones
 * `EffectivePolicy.areas` keeps, in combine order), then the rest.
 */
function orderedAreas(areas: readonly Area[]): Area[] {
  return [...areas.filter((a) => a.maxTier !== undefined), ...areas.filter((a) => a.maxTier === undefined)];
}

export function addPolicyRows(rows: RowList, policy: AttributedPolicy, o: PolicyRowsOptions): void {
  const p = policy.spec;
  const at = (...segs: PolicySeg[]) => policy.origin(segs);
  const path = (rest: string) => `${o.prefix}.${rest}`;
  const eff = o.effective;

  if (eff?.name) rows.add(path('name'), eff.name.value, eff.name.origin);

  // v0.8: `EffectivePolicy.levels` reads a level no policy sets as no team (when any level is set).
  for (const k of ['ship', 'build', 'propose'] as const) {
    rows.add(path(`levels.${k}`), p.levels?.[k] ?? (eff && p.levels ? [] : undefined), at('levels', k) ?? at('levels'));
  }

  for (const [app, gate] of Object.entries(p.apps ?? {})) {
    if (gate.triggers !== undefined) rows.add(path(`apps.${app}.triggers`), gate.triggers, at('apps', app, 'triggers'));
    // An app listed with no triggers allows every trigger; v0.1 has one, `request`.
    else if (eff) rows.add(path(`apps.${app}.triggers`), ['request'], at('apps', app));
    rows.add(path(`apps.${app}.readers`), gate.readers, at('apps', app, 'readers'));
    rows.add(path(`apps.${app}.credentials`), gate.credentials, at('apps', app, 'credentials'));
    // Decision 75: shown only where a policy sets it (unset is `required`).
    rows.add(path(`apps.${app}.reviews`), gate.reviews, at('apps', app, 'reviews'));
    // Onboarding level 1: shown only where a policy marks the app.
    rows.add(path(`apps.${app}.untested`), gate.untested, at('apps', app, 'untested'));
  }

  const areas = orderedAreas(p.areas ?? []);
  if (areas.length === 0 && eff) rows.add(path('areas'), [], at('areas') ?? 'built-in');
  areas.forEach((area, i) => {
    const id = { area: areaKey(area) };
    const a = (rest: string) => path(`areas[${i}].${rest}`);
    rows.add(a('apps'), area.apps ?? null, at('areas', id, 'apps') ?? at('areas', id));
    rows.add(a('paths'), area.paths, at('areas', id, 'paths'));
    rows.add(a('maxTier'), area.maxTier as Tier | undefined, at('areas', id, 'maxTier'));
    rows.add(a('ship'), area.ship, at('areas', id, 'ship'));
    rows.add(a('build'), area.build, at('areas', id, 'build'));
  });

  const approve = p.mergeTiers?.approveMerge;
  if (approve) {
    const am = (k: string) => at('mergeTiers', 'approveMerge', k);
    rows.add(path('approveMerge.paths'), approve.paths, am('paths'));
    rows.add(path('approveMerge.maxLines'), approve.maxLines, am('maxLines'));
    rows.add(
      path('approveMerge.require'),
      approve.require ?? (eff ? [] : undefined),
      am('require') ?? at('mergeTiers', 'approveMerge'),
    );
  } else if (eff) {
    // No approve-merge tier: everything is full review (the built-in default).
    rows.add(path('approveMerge'), null, 'built-in');
  }
  const auto = p.mergeTiers?.autoMerge;
  if (auto) {
    // v0.5 (report only): as `EffectivePolicy.autoMerge` reads it, `apps` omitted is every app (null).
    const tier = at('mergeTiers', 'autoMerge');
    const am = (k: string) => at('mergeTiers', 'autoMerge', k);
    rows.add(path('autoMerge.apps'), auto.apps ?? (eff ? null : undefined), am('apps') ?? tier);
    rows.add(path('autoMerge.paths'), auto.paths, am('paths'));
    rows.add(path('autoMerge.maxLines'), auto.maxLines, am('maxLines'));
    rows.add(path('autoMerge.require'), auto.require ?? (eff ? [] : undefined), am('require') ?? tier);
    // AU-16: the switch's mode (the autopilot preset may set it), where a policy sets it.
    rows.add(path('autoMerge.mode'), auto.mode, am('mode'));
  } else if (eff) {
    // No auto-merge tier (the built-in default): every report holds `no-auto-merge-tier`.
    rows.add(path('autoMerge'), null, 'built-in');
  }

  for (const k of CEILING_KEYS) {
    const set = p.ceilings?.[k];
    const fb = eff?.fallbacks[k];
    if (set !== undefined) rows.add(path(`ceilings.${k}`), set, at('ceilings', k));
    else if (fb) rows.add(path(`ceilings.${k}`), fb.value, fb.origin);
  }

  const deny = p.dataBoundaries?.deny;
  rows.add(path('deny'), deny ?? (eff ? [] : undefined), at('dataBoundaries', 'deny') ?? 'built-in');
  rows.add(path('history'), p.dataBoundaries?.history, at('dataBoundaries', 'history'));
  rows.add(
    path('packsAllow'),
    eff ? eff.packsAllow : p.packs?.allow,
    at('packs', 'allow') ?? (eff ? 'built-in' : null),
  );

  // autonomy AU-3, AU-4: the fix budget, the hand-over and the review agent, where a policy sets them.
  rows.add(path('fixSteps'), p.fixSteps, at('fixSteps'));
  rows.add(path('conflictSteps'), p.conflictSteps, at('conflictSteps')); // S-M5
  rows.add(path('followUpOnExhausted'), p.followUpOnExhausted, at('followUpOnExhausted'));
  if (p.reviewAgent) {
    rows.add(
      path('reviewAgent.fixOn'),
      p.reviewAgent.fixOn ?? (eff ? ['high', 'medium'] : undefined),
      at('reviewAgent', 'fixOn') ?? at('reviewAgent'),
    );
  }
  // AU-17: the learning switch, shown only where a policy sets it (unset is off).
  rows.add(path('learn'), p.learn, at('learn'));
  // Context auto-merge: shown only where a policy sets it (unset is off: a person merges).
  rows.add(path('context.autoMerge'), p.context?.autoMerge, at('context', 'autoMerge') ?? at('context'));
  // Remote MCP door P6: shown only where a policy sets them (unset is off: fields only, no writes).
  rows.add(path('remoteMcp.text'), p.remoteMcp?.text, at('remoteMcp', 'text') ?? at('remoteMcp'));
  rows.add(path('remoteMcp.write'), p.remoteMcp?.write, at('remoteMcp', 'write') ?? at('remoteMcp'));

  // Issue 24: onboarding's secret-scan fixtures, per repo, where a policy declares them.
  for (const [url, entry] of Object.entries(p.onboarding?.secretScan ?? {})) {
    const e = (rest: string) => path(`onboarding.secretScan.${url}.${rest}`);
    rows.add(e('fixtures'), entry.fixtures, at('onboarding', 'secretScan', url, 'fixtures'));
    rows.add(e('reason'), entry.reason, at('onboarding', 'secretScan', url, 'reason'));
  }

  // Draft decision 94: the declared self-hosted CI runners, per repo, where a policy declares them.
  for (const [url, entry] of Object.entries(p.ciRunners ?? {})) {
    const e = (rest: string) => path(`ciRunners.${url}.${rest}`);
    rows.add(e('labels'), entry.labels, at('ciRunners', url, 'labels'));
    rows.add(e('reason'), entry.reason, at('ciRunners', url, 'reason'));
  }

  // ---- AU-1: standing accept rules, in order (the index a `brief.accepted` row names) ----
  (p.autoAccept ?? []).forEach((rule, i) => {
    const r = (rest: string) => path(`autoAccept[${i}].${rest}`);
    const origin = at('autoAccept');
    rows.add(r('app'), rule.app, origin);
    rows.add(r('routes'), rule.routes, origin);
    rows.add(r('requesters'), rule.requesters, origin);
    rows.add(r('expires'), rule.expires, origin);
    // AU-16: the rule's filters, when it names them.
    rows.add(r('kinds'), rule.kinds, origin);
    rows.add(r('maxRisk'), rule.maxRisk, origin);
  });
  rows.add(path('acceptFromTracker'), p.acceptFromTracker, at('acceptFromTracker'));
  // GH-115 part 1: the decision doors, as written, or the default (cli, console) for the factory's
  // effective policy, in the order of DECISION_DOORS.
  rows.add(
    path('decisionDoors'),
    p.decisionDoors !== undefined ? orderDecisionDoors(p.decisionDoors) : eff ? [...DEFAULT_DECISION_DOORS] : undefined,
    at('decisionDoors') ?? (eff ? 'built-in' : null),
  );
  // AU-16: the preset switch and the merge risk limit, where a policy sets them (or the preset does).
  rows.add(path('autopilot'), p.autopilot, at('autopilot'));
  rows.add(path('autoMergeMaxRisk'), p.autoMergeMaxRisk, at('autoMergeMaxRisk'));
  // ---- end AU-1 ----
}

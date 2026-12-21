// plan-ofs WP2b, layer A4: the guardrails of S/guardrails.ts ported in meaning to profile 1, plus the
// cross-field rules of §10 that involve only code values. Settings are checked against the combined
// policy (built-in default ⊕ x-asf.policy ⊕ autopilot), never clamped (S5). The legacy rule ids are
// kept verbatim.
//
// Ported (S/guardrails.ts):
// - a runner's model tier outside `ceilings.models`, or a limit above its ceiling: the default runner
//   is `workerDefaults` (harness.model, x-asf.limits), the next runner is `x-asf.nextRunner`;
// - an automation's `x-asf.maxOpenPRs` above `ceilings.maxOpenPRs` (every lane, as before);
// - the sandbox: the runner's `x-asf.isolation` weaker than `ceilings.isolation`, the egress derived
//   from `networkPolicy` (§5.6) wider than `ceilings.egress`, an `allowedHosts` entry
//   `ceilings.allowHosts` does not list (unset: none allowed);
// - a policy naming an app no repository lists (areas, autoMerge.apps, readers); policy paths
//   written under an app root; two apps on the same repo and path;
// - a runner's tier missing from `x-asf.models.tiers`;
// - `mergeTiers.autoMerge.mode: agent-reviewed` without the review agent (S15).
// Gone with the legacy layout: `guardrail.app-ungated` (an App holds its own gate), the two-policy
// rules for autoAccept/acceptFromTracker (one governance source, S14) and `readers-widened` (no pack
// policy can grant readers: packs cannot govern, S3).
//
// From the legacy subset rows that refuse a value the copied code relies on: one entry per repo for
// `onboarding.secretScan` and `ciRunners` (case-insensitive, S14), `decisionDoors`, and the model
// route the derived plan selects with its model ids and prices (model-route.ts).
//
// New in profile 1:
// - `network-policy-required` (§5.6, S6): factory.yaml must state `networkPolicy` (it may be null);
// - `guardrail.model-auth` (§5.5): `workerDefaults.harness.auth` must be written (no plan is guessed);
// - `guardrail.alert-caps` (§6.6, S5): a webhook's caps at most `HOOK_ALERT_CAPS` and the combined
//   `ceilings.alerts`;
// - S27, the code-only refinements of the service config (§7.1a): `liveSteps > 1` only in local mode,
//   local mode needs `clientWork: false`, every enabled schedule's cron passes the service's rule (at
//   most once an hour) and at most `SCHEDULES_MAX` schedules are enabled;
// - `guardrail.app-related`: an app's `related` names listed apps, never the app itself, each once.
// - `guardrail.levels-removed` (sign in with GitHub §5.5): GitHub's five repo roles replace
//   `levels`, so `levels` with `access.fromGitHub: true` is refused with the fix. With the switch off an
//   old config's `levels` loads as before (the live owner unchanged); the service paths that read them go
//   in a later step.
import {
  appRootKey,
  DECISION_DOORS_RULE,
  decisionDoorsProblem,
  HOOK_ALERT_CAPS,
  type HookAlertCaps,
  isKeyRoute,
  policyPathUnderRoot,
  relatedAppsProblem,
  SCHEDULES_MAX,
  TOKEN_AUTH_KINDS,
} from '@asf/api';
import type { OfsDoc } from '@asf/ofs';
import type { AsfPolicySpec } from './combine/table.js';
import { type CombinedPolicy, combinedOf } from './combine.js';
import { cronProblem } from './cron.js';
import type { FactoryCode, FactoryDiagnostic } from './diagnostics.js';
import { modelIdProblem, pricesFit, selectRoute } from './model-route.js';
import { problem, quote } from './problems.js';
import { effectiveSandboxCeilings, egressWithin, hostsOutside, isolationWithin } from './sandbox.js';
import {
  type AsfView,
  hasNetworkPolicy,
  modelPlanOf,
  modelsOf,
  repoUrl,
  runnerDocOf,
  runnersOf,
  stageAgentRef,
  type ViewAutomation,
  type ViewRunner,
  type ViewWebhook,
} from './view.js';

const FACTORY = 'factory.yaml';
/** The rule ids of the legacy subset rows ported here (S/subset-table.ts). */
export const SECRET_FIXTURE_RULE = 'onboarding.secret-fixture';
export const CI_RUNNER_RULE = 'ci-runners.label';
/** The model-route rules (S/model-route.ts `MODEL_ID_RULE`, `USD_RULE`). */
const MODEL_ID_RULE = 'model-map.model-id';
const USD_RULE = 'usd-six-decimals';
/** Sign in with GitHub (§5.5): the rule `levels` with `access.fromGitHub: true` names. */
export const LEVELS_REMOVED_RULE = 'guardrail.levels-removed';
/** AU-5: the rule `mergeTiers.autoMerge.mode: agent-reviewed` names when no review agent is on. */
export const AGENT_REVIEWED_RULE = 'guardrail.automerge-agent-reviewed';

/** The policy's place in factory.yaml. */
const P = ['x-asf', 'policy'] as const;
/** Where "the policy" is written, for messages. */
const FROM = 'x-asf.policy';

/** Who sets a sandbox ceiling: the x-asf policy, or the built-in default when it does not. */
function setBy(v: AsfView, key: 'isolation' | 'egress' | 'allowHosts'): string {
  const c = (v.xa.policy as { ceilings?: Record<string, unknown> } | undefined)?.ceilings;
  return c !== undefined && c[key] !== undefined ? FROM : 'the built-in default';
}

/** Where each field of a runner is written: the default runner is spread over three places. */
interface RunnerSite {
  name: string;
  runner: ViewRunner;
  model: [string, (string | number)[]];
  limit: (k: string) => [string, (string | number)[]];
}

function sitesOf(v: AsfView): RunnerSite[] {
  return runnersOf(v).map(({ name, runner }) =>
    name === 'default'
      ? {
          name: 'workerDefaults',
          runner,
          model: [FACTORY, ['workerDefaults', 'harness', 'model']],
          limit: (k) => [FACTORY, ['workerDefaults', 'x-asf', 'limits', k]],
        }
      : {
          name: 'x-asf.nextRunner',
          runner,
          model: [FACTORY, ['x-asf', 'nextRunner', 'model']],
          limit: (k) => [FACTORY, ['x-asf', 'nextRunner', 'limits', k]],
        },
  );
}

function docOf(v: AsfView, file: string): OfsDoc | null {
  if (file === FACTORY) return v.factory;
  const m = /^automations\/([^/]+)\/automation\.md$/.exec(file);
  if (m) return v.tree.automations.get(m[1] as string) ?? null;
  const r = /^runners\/([^/]+)\.yaml$/.exec(file);
  if (r) return v.tree.runners.get(r[1] as string) ?? null;
  const w = /^webhooks\/([^/]+)\.yaml$/.exec(file);
  if (w) return v.tree.webhooks.get(w[1] as string) ?? null;
  return null;
}

function at(v: AsfView, file: string, path: (string | number)[]): number | null {
  return docOf(v, file)?.locate(path) ?? null;
}

function ceilingProblems(v: AsfView, combined: CombinedPolicy): FactoryDiagnostic[] {
  const out: FactoryDiagnostic[] = [];
  const c = combined.ceilings;
  const over = (
    [file, path]: [string, (string | number)[]],
    what: string,
    value: number,
    ceiling: number | null,
    code: FactoryCode,
  ) => {
    if (ceiling !== null && value > ceiling) {
      out.push(
        problem(
          code,
          file,
          at(v, file, path),
          `${what} is ${value}, above the ceiling ${ceiling} set by ${FROM}`,
          `Lower it to ${ceiling} or less, or raise the ceiling in ${FROM}.`,
        ),
      );
    }
  };
  for (const site of sitesOf(v)) {
    const { runner, name } = site;
    if (c.models !== null && !c.models.includes(runner.model)) {
      out.push(
        problem(
          'guardrail.ceiling-models',
          site.model[0],
          at(v, ...site.model),
          `${name} uses ${quote(runner.model)}, which ceilings.models in ${FROM} does not allow`,
          'Use a tier listed in ceilings.models, or add the tier there.',
        ),
      );
    }
    const l = runner.limits ?? {};
    if (l.maxTurns !== undefined) {
      over(site.limit('maxTurns'), `${name} maxTurns`, l.maxTurns, c.maxTurns, 'guardrail.ceiling-max-turns');
    }
    if (l.timeoutMinutes !== undefined) {
      over(
        site.limit('timeoutMinutes'),
        `${name} timeoutMinutes`,
        l.timeoutMinutes,
        c.timeoutMinutes,
        'guardrail.ceiling-timeout',
      );
    }
    if (l.maxBudgetUsd !== undefined) {
      over(
        site.limit('maxBudgetUsd'),
        `${name} maxBudgetUsd`,
        l.maxBudgetUsd,
        c.maxBudgetUsd,
        'guardrail.ceiling-budget',
      );
    }
    out.push(...sandboxProblems(v, site, combined));
  }
  for (const a of v.automations) {
    if (a.maxOpenPRs !== undefined) {
      const file = `automations/${a.name}/automation.md`;
      over(
        [file, ['x-asf', 'maxOpenPRs']],
        `automation ${quote(a.name)} maxOpenPRs`,
        a.maxOpenPRs,
        c.maxOpenPRs,
        'guardrail.ceiling-max-open-prs',
      );
    }
  }
  return out;
}

function sandboxProblems(v: AsfView, site: RunnerSite, combined: CombinedPolicy): FactoryDiagnostic[] {
  const sandbox = site.runner.sandbox;
  if (!sandbox) return [];
  const out: FactoryDiagnostic[] = [];
  const isDefault = site.name === 'workerDefaults';
  const runnerFile = runnerDocOf(v);
  // Where each sandbox field is written: the default runner's in the runner file and networkPolicy.
  const isoSite: [string, (string | number)[]] = isDefault
    ? [runnerFile ? `runners/${runnerFile.name}.yaml` : FACTORY, runnerFile ? ['x-asf', 'isolation'] : []]
    : [FACTORY, ['x-asf', 'nextRunner', 'sandbox', 'isolation']];
  const egressSite: [string, (string | number)[]] = isDefault
    ? [FACTORY, ['networkPolicy']]
    : [FACTORY, ['x-asf', 'nextRunner', 'sandbox', 'egress']];
  const hostPath = (i: number): (string | number)[] =>
    isDefault ? ['networkPolicy', 'allowedHosts', i] : ['x-asf', 'nextRunner', 'sandbox', 'allowHosts', i];
  const name = isDefault ? 'the run sandbox' : site.name;
  const ceil = effectiveSandboxCeilings(combined.ceilings);
  if (sandbox.isolation !== undefined && !isolationWithin(sandbox.isolation, ceil.isolation)) {
    out.push(
      problem(
        'guardrail.ceiling-isolation',
        isoSite[0],
        at(v, ...isoSite),
        `${name} isolation ${quote(sandbox.isolation)} is weaker than the ceiling ${quote(ceil.isolation)} set by ${setBy(v, 'isolation')}`,
        `Use ${quote(ceil.isolation)} or stronger, or set ceilings.isolation in ${FROM}.`,
      ),
    );
  }
  if (sandbox.egress !== undefined && !egressWithin(sandbox.egress, ceil.egress)) {
    out.push(
      problem(
        'guardrail.ceiling-egress',
        egressSite[0],
        at(v, ...egressSite),
        `${name} egress ${quote(sandbox.egress)} is wider than the ceiling ${quote(ceil.egress)} set by ${setBy(v, 'egress')}`,
        isDefault
          ? `Narrow networkPolicy to ${quote(ceil.egress)} (plan-ofs §5.6), or set ceilings.egress in ${FROM}.`
          : `Use ${quote(ceil.egress)} or narrower, or set ceilings.egress in ${FROM}.`,
      ),
    );
  }
  const hosts = sandbox.allowHosts ?? [];
  for (const host of hostsOutside(hosts, combined.ceilings.allowHosts)) {
    out.push(
      problem(
        'guardrail.ceiling-allow-hosts',
        FACTORY,
        v.factory.locate(hostPath(hosts.indexOf(host))),
        combined.ceilings.allowHosts === null
          ? `${name} allows host ${quote(host)}, but ${FROM} sets no ceilings.allowHosts (none allowed)`
          : `${name} allows host ${quote(host)}, which ceilings.allowHosts in ${setBy(v, 'allowHosts')} does not list`,
        `Remove the host, or list it in ceilings.allowHosts in ${FROM}.`,
      ),
    );
  }
  return out;
}

function appProblems(v: AsfView): FactoryDiagnostic[] {
  const out: FactoryDiagnostic[] = [];
  const names = new Set(v.apps.map((a) => a.name));
  const spec = treePolicySource(v);
  const unknown = (path: (string | number)[], app: string) => {
    if (!names.has(app)) {
      out.push(
        problem(
          'guardrail.app-unknown',
          FACTORY,
          v.factory.locate(path),
          `the policy names app ${quote(app)}, which no repositories[].x-asf.apps lists`,
          'List the app under its repository or remove it from the policy.',
        ),
      );
    }
  };
  (spec.areas ?? []).forEach((area, i) => {
    (area.apps ?? []).forEach((app, j) => {
      unknown([...P, 'areas', i, 'apps', j], app);
    });
  });
  (spec.mergeTiers?.autoMerge?.apps ?? []).forEach((app, j) => {
    unknown([...P, 'mergeTiers', 'autoMerge', 'apps', j], app);
  });
  // v1.x MAP: every reader but `"*"` is a listed app.
  for (const app of v.apps) {
    const readers = Array.isArray(app.fields.readers) ? (app.fields.readers as string[]) : [];
    readers.forEach((r, j) => {
      if (r !== '*') unknown(['repositories', app.repoIndex, 'x-asf', 'apps', app.name, 'readers', j], r);
    });
  }
  // v1.x MAP (security review w23 finding 1): area and auto-merge paths are read relative to the
  // app root once an app has one; a path that starts with that root was written repo-relative.
  const pathOf = (app: string) => v.apps.find((a) => a.name === app)?.fields.path as string | undefined;
  const rooted = (path: string, only: readonly string[] | undefined) =>
    (only ?? [...names]).find((a) => names.has(a) && policyPathUnderRoot(path, pathOf(a)));
  const underRoot = (where: (string | number)[], path: string, app: string) =>
    out.push(
      problem(
        'guardrail.policy-path-app-root',
        FACTORY,
        v.factory.locate(where),
        `path ${quote(path)} starts with app ${quote(app)}'s root ${quote(pathOf(app) ?? '')}; policy paths are relative to the app root`,
        `Write it relative to the app root (drop the leading ${quote(pathOf(app) ?? '')}).`,
      ),
    );
  (spec.areas ?? []).forEach((area, i) => {
    (area.paths ?? []).forEach((path, j) => {
      const app = rooted(path, area.apps);
      if (app !== undefined) underRoot([...P, 'areas', i, 'paths', j], path, app);
    });
  });
  const auto = spec.mergeTiers?.autoMerge;
  (auto?.paths ?? []).forEach((path, j) => {
    const app = rooted(path, auto?.apps);
    if (app !== undefined) underRoot([...P, 'mergeTiers', 'autoMerge', 'paths', j], path, app);
  });
  // An app name is the key of every gate and of EffectiveConfig.apps: one name, one app (two
  // repositories listing the same name would otherwise merge, the last one winning).
  const named = new Map<string, number>();
  for (const app of v.apps) {
    const first = named.get(app.name);
    if (first !== undefined) {
      out.push(
        problem(
          'guardrail.app-name-duplicate',
          FACTORY,
          v.factory.locate(['repositories', app.repoIndex, 'x-asf', 'apps', app.name]),
          `app ${quote(app.name)} is listed under repositories[${first}] and repositories[${app.repoIndex}]; app names are unique`,
          'Rename one of the apps.',
        ),
      );
    } else {
      named.set(app.name, app.repoIndex);
    }
  }
  // An app's related apps name listed apps, never the app itself, each once (two-way in meaning).
  for (const app of v.apps) {
    const related = Array.isArray(app.fields.related) ? (app.fields.related as string[]) : [];
    const p = relatedAppsProblem(app.name, related, names);
    if (p !== null) {
      out.push(
        problem(
          'guardrail.app-related',
          FACTORY,
          v.factory.locate(['repositories', app.repoIndex, 'x-asf', 'apps', app.name, 'related', p.index]),
          p.message,
          p.fix,
        ),
      );
    }
  }
  // v1.x MAP (wave 2 wiring): roots are keyed by repo and path; the same repo and root twice is refused.
  const seen = new Map<string, string>();
  for (const app of v.apps) {
    const key = appRootKey(repoUrl(app.repo), app.fields.path as string | undefined);
    const first = seen.get(key);
    if (first !== undefined) {
      out.push(
        problem(
          'guardrail.app-repo-duplicate',
          FACTORY,
          v.factory.locate(['repositories', app.repoIndex, 'x-asf', 'apps', app.name]),
          `apps ${quote(first)} and ${quote(app.name)} name the same repo and path`,
          'Keep one app per repo and path.',
        ),
      );
    } else {
      seen.set(key, app.name);
    }
  }
  return out;
}

/** The x-asf policy as written (before the default and autopilot), for the place-bound checks. */
function treePolicySource(v: AsfView): AsfPolicySpec {
  const p = v.xa.policy;
  return (typeof p === 'object' && p !== null ? p : {}) as AsfPolicySpec;
}

function modelProblems(v: AsfView): FactoryDiagnostic[] {
  const out: FactoryDiagnostic[] = [];
  const models = modelsOf(v);
  const tiers = models?.tiers ?? {};
  for (const site of sitesOf(v)) {
    if (!Object.hasOwn(tiers, site.runner.model)) {
      out.push(
        problem(
          'guardrail.model-unmapped',
          site.model[0],
          at(v, ...site.model),
          `${site.name} uses ${quote(site.runner.model)}, which x-asf.models.tiers does not map to a model ID`,
          `Add ${quote(site.runner.model)} to x-asf.models.tiers.`,
        ),
      );
    }
  }
  const plan = modelPlanOf(v);
  if (plan === null) {
    out.push(
      problem(
        'guardrail.model-auth',
        FACTORY,
        v.factory.locate(['workerDefaults', 'harness']),
        'workerDefaults.harness.auth is not written: the model route (seat or key) is derived from it and never guessed',
        'Write auth: {source: environment} for the seat route, or auth: {source: secret, secretName: <NAME>} for a key route.',
      ),
    );
    return out;
  }
  if (!models) return out; // the model-unmapped problems above already name the missing map
  const route = selectRoute(models.provider, plan);
  if (!route.ok) {
    out.push(
      problem(
        route.rule as FactoryCode,
        FACTORY,
        v.factory.locate(['x-asf', 'models', 'provider']),
        route.refuse,
        route.fix,
      ),
    );
    return out;
  }
  if (!isKeyRoute(route.route)) return out;
  // v0.7 (S/subset.ts keyRouteRequirements, decision 59): a key route needs the run's dollar cap on
  // every runner and its ceiling in the policy (a pack cannot set one; profile 1 has none anyway).
  for (const site of sitesOf(v)) {
    if (site.runner.limits?.maxBudgetUsd !== undefined) continue;
    const where = site.name === 'workerDefaults' ? 'workerDefaults.x-asf.limits' : 'x-asf.nextRunner.limits';
    out.push(
      problem(
        'required-in-v0.1',
        site.model[0],
        at(v, site.limit('maxBudgetUsd')[0], site.limit('maxBudgetUsd')[1].slice(0, -1)) ?? at(v, ...site.model),
        `${where}.maxBudgetUsd is required on route ${route.route}: the run's dollar cap, reported when reached`,
        `Set ${where}.maxBudgetUsd.`,
      ),
    );
  }
  if (treePolicySource(v).ceilings?.maxBudgetUsd === undefined) {
    out.push(
      problem(
        'required-in-v0.1',
        FACTORY,
        v.factory.locate([...P, 'ceilings']) ?? v.factory.locate([...P]) ?? v.factory.locate(['x-asf']),
        `x-asf.policy.ceilings.maxBudgetUsd is required on route ${route.route}: the ceiling of the run's dollar cap`,
        'Set x-asf.policy.ceilings.maxBudgetUsd.',
      ),
    );
  }
  // A key route: every tier and price row names a concrete model of the provider, and the prices
  // parse by the api's own rule set (so `toEffectiveModelMap` never meets a row it refuses).
  for (const [tier, id] of Object.entries(tiers)) {
    const why = modelIdProblem(models.provider, id);
    if (why) {
      out.push(
        problem(
          MODEL_ID_RULE,
          FACTORY,
          v.factory.locate(['x-asf', 'models', 'tiers', tier]),
          `tier ${quote(tier)}: ${quote(id)} is ${why}`,
          'Name a concrete model ID.',
        ),
      );
    }
  }
  if (models.prices !== undefined) {
    for (const id of Object.keys(models.prices)) {
      const why = modelIdProblem(models.provider, id);
      if (why) {
        out.push(
          problem(
            MODEL_ID_RULE,
            FACTORY,
            v.factory.locate(['x-asf', 'models', 'prices', id]),
            `price row ${quote(id)} is ${why}`,
            'Key each price row by a concrete model ID.',
          ),
        );
      }
    }
    if (!pricesFit(models.provider, models.prices)) {
      out.push(
        problem(
          USD_RULE,
          FACTORY,
          v.factory.locate(['x-asf', 'models', 'prices']),
          'x-asf.models.prices does not parse by the price rules (positive dollars with at most six decimals, one row per concrete model)',
          'Fix the price rows.',
        ),
      );
    }
  }
  return out;
}

/** S14: one entry per repo in `onboarding.secretScan` and `ciRunners` (case-insensitive URLs). */
function oneEntryPerRepo(v: AsfView): FactoryDiagnostic[] {
  const out: FactoryDiagnostic[] = [];
  const spec = treePolicySource(v);
  const check = (
    map: Record<string, unknown> | undefined,
    path: (string | number)[],
    code: FactoryCode,
    what: string,
  ) => {
    const seen = new Set<string>();
    for (const url of Object.keys(map ?? {})) {
      const k = url.toLowerCase();
      if (seen.has(k)) {
        out.push(
          problem(
            code,
            FACTORY,
            v.factory.locate([...path, url]),
            `${what} name the repo ${url} twice (GitHub names compare case-insensitively)`,
            'Keep one entry per repo.',
          ),
        );
      }
      seen.add(k);
    }
  };
  check(spec.onboarding?.secretScan, [...P, 'onboarding', 'secretScan'], SECRET_FIXTURE_RULE, 'secret-scan fixtures');
  check(spec.ciRunners, [...P, 'ciRunners'], CI_RUNNER_RULE, 'CI runners');
  return out;
}

/**
 * S15 (AU-5): `agent-reviewed` merges only what the review agent approved, so a policy that sets it
 * with no `reviewAgent` (and no autopilot, which switches the review agent on) would never merge
 * anything: refused, naming it.
 */
function agentReviewedProblems(v: AsfView): FactoryDiagnostic[] {
  const spec = treePolicySource(v);
  if (spec.mergeTiers?.autoMerge?.mode !== 'agent-reviewed') return [];
  if (spec.reviewAgent !== undefined || spec.autopilot === true) return [];
  return [
    problem(
      AGENT_REVIEWED_RULE,
      FACTORY,
      v.factory.locate([...P, 'mergeTiers', 'autoMerge', 'mode']),
      'mergeTiers.autoMerge.mode agent-reviewed needs the review agent: x-asf.policy sets no reviewAgent',
      'Add reviewAgent: {} to x-asf.policy, or set mode to low-risk or report-only.',
    ),
  ];
}

/** GH-115: `decisionDoors` is a list of distinct doors that includes `cli` (the legacy subset row). */
function decisionDoorProblems(v: AsfView): FactoryDiagnostic[] {
  const spec = treePolicySource(v);
  if (spec.decisionDoors === undefined) return [];
  const why = decisionDoorsProblem(spec.decisionDoors);
  return why
    ? [
        problem(
          DECISION_DOORS_RULE as FactoryCode,
          FACTORY,
          v.factory.locate([...P, 'decisionDoors']),
          why,
          'List distinct doors from cli, console, mcp and chat, with cli.',
        ),
      ]
    : [];
}

/**
 * Sign in with GitHub (§5.5): with `access.fromGitHub: true` GitHub is the only access list, so a
 * `levels` block is refused, never silently ignored. Off (absent or false): not checked, today's rule.
 */
function levelsRemovedProblems(v: AsfView): FactoryDiagnostic[] {
  const spec = treePolicySource(v);
  if (spec.access?.fromGitHub !== true || spec.levels === undefined) return [];
  return [
    problem(
      LEVELS_REMOVED_RULE,
      FACTORY,
      v.factory.locate([...P, 'levels']),
      `${FROM}.levels was removed: with access.fromGitHub true, GitHub's repo roles decide who may act`,
      `Delete levels from ${FROM}, and give each person a role on the app's repo (or the control repo) on GitHub. Until the role gates ship (sign-in plan items 6 to 9), only the owner may act with access.fromGitHub true, so leave it off until then.`,
    ),
  ];
}

const CAP_KEYS = ['perRuleHour', 'perHour', 'perDay'] as const;

/**
 * S5 (§6.6): every webhook's caps at most `HOOK_ALERT_CAPS` (decision 78: a source may lower a cap,
 * never raise it) and at most the combined `ceilings.alerts`. Checked, never clamped.
 */
function alertCapProblems(v: AsfView, combined: CombinedPolicy): FactoryDiagnostic[] {
  const out: FactoryDiagnostic[] = [];
  for (const h of v.webhooks) {
    // Caps bound alert sources only (a forge source has none, SV/webhooks).
    if (h.xasf.kind !== 'alert') continue;
    const written = (h.xasf.caps ?? {}) as Partial<HookAlertCaps>;
    const file = `webhooks/${h.name}.yaml`;
    // An absent cap is the HOOK_ALERT_CAPS default, so a ceiling below it bounds the source too.
    const caps = { ...HOOK_ALERT_CAPS, ...written } as HookAlertCaps;
    for (const k of CAP_KEYS) {
      const value = caps[k];
      const ceiling = combined.ceilings.alerts?.[k];
      const bound = Math.min(HOOK_ALERT_CAPS[k], ceiling ?? HOOK_ALERT_CAPS[k]);
      if (value > bound) {
        const by =
          ceiling !== undefined && ceiling < HOOK_ALERT_CAPS[k] ? `ceilings.alerts.${k} in ${FROM}` : 'decision 78';
        const set = written[k] !== undefined;
        out.push(
          problem(
            'guardrail.alert-caps',
            file,
            set ? h.doc.locate(['x-asf', 'caps', k]) : h.doc.locate(['x-asf']),
            set
              ? `webhook ${quote(h.name)} caps.${k} is ${value}, above ${bound} (${by})`
              : `webhook ${quote(h.name)} has no caps.${k}, so it takes the default ${value}, above ${bound} (${by})`,
            `Set x-asf.caps.${k} to ${bound} or less.`,
          ),
        );
      }
    }
    // SV/webhooks resolveCaps: the caps nest, perRuleHour <= perHour <= perDay (defaults filled in).
    if (caps.perRuleHour > caps.perHour || caps.perHour > caps.perDay) {
      out.push(
        problem(
          'guardrail.alert-caps',
          file,
          h.doc.locate(['x-asf', 'caps']) ?? h.doc.locate(['x-asf']),
          `webhook ${quote(h.name)} caps must nest, perRuleHour <= perHour <= perDay (absent ones read their defaults ${HOOK_ALERT_CAPS.perRuleHour}, ${HOOK_ALERT_CAPS.perHour}, ${HOOK_ALERT_CAPS.perDay})`,
          'Lower perRuleHour or perHour, or raise the larger cap (within its bound).',
        ),
      );
    }
  }
  return out;
}

/** §6.6: the webhook auth table; the signature scheme decides the kind, and token is alert only. */
const SCHEME_KIND: Readonly<Record<string, string>> = {
  'asf-alert-hmac-sha256': 'alert',
  'github-hmac-sha256': 'github',
};

/** The legacy `auth` of a webhook (§6.6), or the reason it is refused. */
export function webhookAuthOf(h: ViewWebhook): { ok: true; auth: 'hmac' | 'token' } | { ok: false; why: string } {
  const kind = h.xasf.kind;
  if (h.authMode === 'signature') {
    const scheme = h.signatureScheme;
    const want = scheme === undefined ? undefined : SCHEME_KIND[scheme];
    if (want === undefined) {
      return { ok: false, why: `signatureScheme ${quote(scheme ?? '(none)')} is not one profile 1 verifies` };
    }
    if (want !== kind)
      return {
        ok: false,
        why: `signatureScheme ${quote(scheme)} signs a ${want} source, but x-asf.kind is ${quote(kind)}`,
      };
    return { ok: true, auth: 'hmac' };
  }
  if (h.authMode === 'token') {
    if (!(TOKEN_AUTH_KINDS as readonly unknown[]).includes(kind)) {
      return {
        ok: false,
        why: `authMode token is for alert sources only (a forge always signs), and x-asf.kind is ${quote(kind)}`,
      };
    }
    return { ok: true, auth: 'token' };
  }
  return {
    ok: false,
    why: `authMode ${quote(h.authMode ?? '(none)')} is refused (a URL token leaks into logs and proxies)`,
  };
}

function webhookAuthProblems(v: AsfView): FactoryDiagnostic[] {
  return v.webhooks.flatMap((h) => {
    const r = webhookAuthOf(h);
    if (r.ok) return [];
    return [
      problem(
        'webhook-auth-unsupported',
        `webhooks/${h.name}.yaml`,
        h.doc.locate(['authMode']) ?? 1,
        `webhook ${quote(h.name)}: ${r.why}`,
        'Use authMode: signature with signatureScheme asf-alert-hmac-sha256 (kind alert) or github-hmac-sha256 (kind github), or authMode: token for an alert source.',
      ),
    ];
  });
}

const AUTOMATION = (a: { name: string }) => `automations/${a.name}/automation.md`;
const REQUEST_LANE = 'development';

/**
 * §6.2, §6.6: the lanes fromOfs reads, so that nothing is dropped silently:
 * - every automation's lane matches its trigger (a mismatch is no legacy lane);
 * - exactly one request automation, named development; at most one session and one ask;
 * - `enabled: false` only on scan and ask automations;
 * - every scan automation's stage is staffed by a worker with an x-asf.agentRef (the lane's agent).
 */
function laneProblems(v: AsfView): FactoryDiagnostic[] {
  const out: FactoryDiagnostic[] = [];
  const lane = (a: ViewAutomation, message: string, fix: string, path: (string | number)[] = ['x-asf', 'lane']) =>
    out.push(problem('guardrail.automation-lane', AUTOMATION(a), a.doc.locate(path) ?? 1, message, fix));
  for (const a of v.automations) {
    if (a.kind === 'other') {
      const key = `${a.trigger?.provider ?? '?'}/${a.trigger?.event ?? '?'}`;
      const xl = (a.doc.value['x-asf'] as { lane?: unknown } | undefined)?.lane;
      lane(
        a,
        `automation ${quote(a.name)}: lane ${quote(xl ?? '(none)')} with trigger ${quote(key)} is no lane profile 1 runs`,
        'Pair the lane with its trigger (§6.6): request with asf/request_received, session with asf/session_started, ask with asf/question_asked, scan with schedule/cron_fired or webhook/received.',
      );
    }
    if (a.kind === 'request' && a.name !== REQUEST_LANE) {
      lane(
        a,
        `automation ${quote(a.name)} is a request lane; profile 1 has exactly one, named ${REQUEST_LANE}`,
        `Rename it to ${REQUEST_LANE}, or delete it.`,
      );
    }
    if ((a.kind === 'request' || a.kind === 'session') && !a.enabled) {
      out.push(
        problem(
          'automation-enabled-unsupported',
          AUTOMATION(a),
          a.doc.locate(['enabled']) ?? 1,
          `automation ${quote(a.name)}: enabled: false is allowed only on scan and ask automations`,
          a.kind === 'session' ? 'Delete the session automation to switch the lane off.' : 'Delete the enabled line.',
        ),
      );
    }
    if ((a.kind === 'schedule' || a.kind === 'alert') && stageAgentRef(v, a.stage) === null) {
      lane(
        a,
        `automation ${quote(a.name)}: the worker of stage ${quote(a.stage ?? '(none)')} has no x-asf.agentRef, so the scan lane has no agent`,
        "Set x-asf.agentRef on the stage's worker (such as security:scanner), or target a staffed scan stage.",
        ['stage'],
      );
    }
  }
  for (const kind of ['session', 'ask'] as const) {
    const all = v.automations.filter((a) => a.kind === kind);
    for (const a of all.slice(1)) {
      lane(
        a,
        `a second ${kind} automation (${quote(a.name)}); profile 1 allows at most one`,
        `Keep one ${kind} automation.`,
      );
    }
  }
  return out;
}

/**
 * The values fromOfs needs and no schema requires (the legacy `required-in-v0.1` rows): the
 * development automation and its maxOpenPRs, the runners' limits and harness version, and the
 * merge tiers' size fields. Without them A5 would have nothing to copy (§5.9: never guessed).
 */
function requiredProblems(v: AsfView): FactoryDiagnostic[] {
  const out: FactoryDiagnostic[] = [];
  const req = (file: string, line: number | null, message: string, fix: string) =>
    out.push(problem('required-in-v0.1', file, line ?? 1, message, fix));
  const dev = v.automations.find((a) => a.kind === 'request' && a.name === REQUEST_LANE);
  if (!dev) {
    req(
      FACTORY,
      1,
      `the request lane is missing: profile 1 needs automations/${REQUEST_LANE}/automation.md (lane request, trigger asf/request_received)`,
      `Add automations/${REQUEST_LANE}/automation.md.`,
    );
  } else if (dev.maxOpenPRs === undefined) {
    req(
      AUTOMATION(dev),
      dev.doc.locate(['x-asf']) ?? dev.doc.locate(['stage']),
      `automation ${quote(dev.name)} has no x-asf.maxOpenPRs`,
      'Set x-asf.maxOpenPRs.',
    );
  }
  for (const site of sitesOf(v)) {
    if (!site.runner.harness?.version) {
      const where =
        site.name === 'workerDefaults' ? 'workerDefaults.harness.x-asf.version' : 'x-asf.nextRunner.harness.version';
      req(FACTORY, at(v, ...site.model), `${where} is required: the exact harness version runs`, `Set ${where}.`);
    }
    for (const k of ['maxTurns', 'timeoutMinutes'] as const) {
      if (typeof site.runner.limits?.[k] !== 'number') {
        const [file, path] = site.limit(k);
        req(
          file,
          at(v, file, path.slice(0, -2)) ?? at(v, ...site.model),
          `${site.name === 'workerDefaults' ? 'workerDefaults.x-asf.limits' : 'x-asf.nextRunner.limits'}.${k} is required`,
          `Set ${k}.`,
        );
      }
    }
  }
  const tiers = treePolicySource(v).mergeTiers;
  const need = (has: boolean, path: (string | number)[], what: string) => {
    if (!has)
      req(
        FACTORY,
        v.factory.locate(path),
        `x-asf.policy.mergeTiers.${what} is required when the tier is written`,
        `Set ${what}.`,
      );
  };
  if (tiers?.approveMerge)
    need(
      typeof tiers.approveMerge.maxLines === 'number',
      [...P, 'mergeTiers', 'approveMerge'],
      'approveMerge.maxLines',
    );
  if (tiers?.autoMerge) {
    need(Array.isArray(tiers.autoMerge.paths), [...P, 'mergeTiers', 'autoMerge'], 'autoMerge.paths');
    need(typeof tiers.autoMerge.maxLines === 'number', [...P, 'mergeTiers', 'autoMerge'], 'autoMerge.maxLines');
  }
  return out;
}

/** S27 (§7.1a): the service-config refinements that involve only code values. */
function codeRefinementProblems(v: AsfView): FactoryDiagnostic[] {
  const out: FactoryDiagnostic[] = [];
  const deployment = (v.xa.deployment ?? {}) as { mode?: unknown; clientWork?: unknown };
  const operations = (v.xa.operations ?? {}) as { liveSteps?: unknown };
  const local = deployment.mode === 'local';
  // Decision 93 (SV/config.ts `liveStepsProblem`): more than one live step needs one Lima VM per
  // slot, which only local mode has. The slot count is a host binding, checked at start.
  if (typeof operations.liveSteps === 'number' && operations.liveSteps > 1 && !local) {
    out.push(
      problem(
        'guardrail.live-steps-mode',
        FACTORY,
        v.factory.locate(['x-asf', 'operations', 'liveSteps']),
        'x-asf.operations.liveSteps above 1 runs in local mode only, one Lima VM per slot (decision 93)',
        'Set it to 1 or delete the line, or run in local mode (x-asf.deployment.mode: local).',
      ),
    );
  }
  // Decisions 47, 80 (SV/local-mode.ts): local mode is never for client work, and an unstated value
  // is refused.
  if (local && deployment.clientWork !== false) {
    out.push(
      problem(
        'guardrail.local-client-work',
        FACTORY,
        v.factory.locate(['x-asf', 'deployment', 'clientWork']),
        deployment.clientWork === true
          ? 'x-asf.deployment.clientWork is true: local mode is never for client work (decisions 47, 80)'
          : 'x-asf.deployment.clientWork must be false: local mode is for the owner’s own work only, and an unstated value is refused (decisions 47, 80)',
        'Set x-asf.deployment.clientWork: false.',
      ),
    );
  }
  // §6.6: the cron of every enabled schedule (a disabled one never fires, as a lane without a cron
  // today), and at most SCHEDULES_MAX enabled ones.
  // Keyed on the trigger, not the lane: a schedule with a wrong lane is still a schedule (and also
  // refused by guardrail.automation-lane).
  const schedules = v.automations.filter(
    (a) => a.enabled && a.trigger?.provider === 'schedule' && a.trigger.event === 'cron_fired',
  );
  for (const a of schedules) {
    const cron = a.trigger?.schedule?.cron ?? '';
    const why = cronProblem(cron);
    if (why) {
      out.push(
        problem(
          'guardrail.schedule-cron',
          `automations/${a.name}/automation.md`,
          a.doc.locate(['triggers', 0, 'schedule', 'cron']),
          `automation ${quote(a.name)} cron ${quote(cron)} is refused: ${why}`,
          'Write five fields in UTC with one number for the minute (at most once an hour), such as "0 3 * * *".',
        ),
      );
    }
  }
  if (schedules.length > SCHEDULES_MAX) {
    out.push(
      problem(
        'guardrail.schedules-max',
        `automations/${(schedules[SCHEDULES_MAX] as { name: string }).name}/automation.md`,
        1,
        `${schedules.length} schedule automations are enabled; at most ${SCHEDULES_MAX}`,
        'Disable or delete schedule automations (enabled: false).',
      ),
    );
  }
  return out;
}

/** §5.6, S6: factory.yaml must state `networkPolicy` (`null` is allowed: open egress, written explicitly). */
function networkPolicyProblems(v: AsfView): FactoryDiagnostic[] {
  if (hasNetworkPolicy(v)) return [];
  return [
    problem(
      'network-policy-required',
      FACTORY,
      1,
      'factory.yaml has no networkPolicy: profile 1 needs the run sandbox egress written (an unset grant grants nothing, and no default is guessed)',
      'Add networkPolicy: {} (no egress), {x-asf: {packageMirrors: true}} (package mirrors) or null (open).',
    ),
  ];
}

/** Layer A4 over a tree that passed A0-A3: every refusal, sorted by file and line. */
export function checkGuardrails(v: AsfView): FactoryDiagnostic[] {
  const combined = combinedOf(v);
  const out = [
    ...networkPolicyProblems(v),
    ...ceilingProblems(v, combined),
    ...appProblems(v),
    ...modelProblems(v),
    ...oneEntryPerRepo(v),
    ...agentReviewedProblems(v),
    ...decisionDoorProblems(v),
    ...levelsRemovedProblems(v),
    ...alertCapProblems(v, combined),
    ...codeRefinementProblems(v),
    ...webhookAuthProblems(v),
    ...laneProblems(v),
    ...requiredProblems(v),
  ];
  return out.sort((a, b) =>
    a.file !== b.file ? (a.file < b.file ? -1 : 1) : (a.line ?? 0) - (b.line ?? 0) || (a.code < b.code ? -1 : 1),
  );
}

// Layer 4, guardrails: the spec invariants of docs/factory-as-code ("Settings and guardrails")
// that v0.1 can check from the files alone. Settings are checked against the combined local
// policies, never clamped:
// - a runner's model tier outside `ceilings.models`, or a limit above its ceiling;
// - a lane's `maxOpenPRs` above `ceilings.maxOpenPRs`: the request lane's queue bound and, from
//   v0.2, the session lane's review budget (plan-v0.2 §3.2 step 2);
// - an app in `Factory.apps` with no `Policy.apps` entry, or a policy naming an unlisted app;
// - a runner's model tier missing from `.factory/models.yaml` (a run uses only the mapped model);
// - two apps on the same repo and path (v0.1 could not tell their runs apart).
// - v0.6 (plan-v0.6 §3.6): a runner's `sandbox.isolation` weaker than `ceilings.isolation`, its
//   `sandbox.egress` wider than `ceilings.egress`, or an `allowHosts` entry `ceilings.allowHosts`
//   does not list (unset: none allowed). Unset runner fields take the spec defaults narrowed to
//   the ceilings (sandbox.ts), so only a stated value can fail here.
// Pack trust is the resolve layer's.
// v0.5: `mergeTiers.autoMerge.apps` is held to listed apps like the areas (below). `ceilings.tools`
// is narrowed to `raise` by the subset layer. The pack Agent's `tools` is not checked against it
// here: the two lists gate the launch together (a build or fix step carries `raise` only when
// both list it), so a pack that lists `raise` under a policy that does not is no error, only no
// tool (plan-v0.5 §13 call 8). The raise caps need no guardrail: they bound no other setting, and
// a pack policy can only lower them (combine/table.ts).

import { appRootKey, type PolicySpec, policyPathUnderRoot, readersWidening, type SpecProblem } from '@asf/api';
import type { CombinedPolicy } from './combine.js';
import { policiesInForce, toCombined, treePolicy } from './combine.js';
import type { Factory, Sandbox } from './generated/factory.js';
import type { ModelMap } from './generated/models.js';
import type { Policy } from './generated/policy.js';
import { problem, quote } from './problems.js';
import { effectiveSandboxCeilings, egressWithin, hostsOutside, isolationWithin } from './sandbox.js';
import { AUTO_ACCEPT_RULE, CI_RUNNER_RULE, SECRET_FIXTURE_RULE } from './subset-table.js';
import type { ManifestFile, Tree } from './tree.js';

function policyNames(files: readonly ManifestFile[]): string {
  return files.map((f) => f.path).join(', ') || 'no policy';
}

/** Who sets a sandbox ceiling: the policies in force, or the built-in default when none does. */
type SetBy = (key: 'isolation' | 'egress' | 'allowHosts') => string;

function ceilingProblems(
  f: ManifestFile,
  factory: Factory,
  combined: CombinedPolicy,
  from: string,
  setBy: SetBy,
): SpecProblem[] {
  const out: SpecProblem[] = [];
  const c = combined.ceilings;
  const over = (path: (string | number)[], what: string, value: number, ceiling: number | null, rule: string) => {
    if (ceiling !== null && value > ceiling) {
      out.push(
        problem(
          'guardrails',
          rule,
          f.path,
          f.parsed.locate(path),
          `${what} is ${value}, above the ceiling ${ceiling} set by ${from}`,
          `Lower it to ${ceiling} or less, or raise the ceiling in a local policy.`,
        ),
      );
    }
  };
  for (const [name, runner] of Object.entries(factory.spec.runners)) {
    const base = ['spec', 'runners', name];
    if (c.models !== null && !c.models.includes(runner.model)) {
      out.push(
        problem(
          'guardrails',
          'guardrail.ceiling-models',
          f.path,
          f.parsed.locate([...base, 'model']),
          `runner ${quote(name)} uses ${quote(runner.model)}, which ceilings.models in ${from} does not allow`,
          'Use a tier listed in ceilings.models, or add the tier there.',
        ),
      );
    }
    out.push(...sandboxProblems(f, name, runner.sandbox, combined, setBy));
    const l = runner.limits ?? {};
    if (l.maxTurns !== undefined) {
      over(
        [...base, 'limits', 'maxTurns'],
        `runner ${quote(name)} maxTurns`,
        l.maxTurns,
        c.maxTurns,
        'guardrail.ceiling-max-turns',
      );
    }
    if (l.timeoutMinutes !== undefined) {
      over(
        [...base, 'limits', 'timeoutMinutes'],
        `runner ${quote(name)} timeoutMinutes`,
        l.timeoutMinutes,
        c.timeoutMinutes,
        'guardrail.ceiling-timeout',
      );
    }
    if (l.maxBudgetUsd !== undefined) {
      over(
        [...base, 'limits', 'maxBudgetUsd'],
        `runner ${quote(name)} maxBudgetUsd`,
        l.maxBudgetUsd,
        c.maxBudgetUsd,
        'guardrail.ceiling-budget',
      );
    }
  }
  for (const [name, lane] of Object.entries(factory.spec.lanes)) {
    if (lane.maxOpenPRs !== undefined) {
      over(
        ['spec', 'lanes', name, 'maxOpenPRs'],
        `lane ${quote(name)} maxOpenPRs`,
        lane.maxOpenPRs,
        c.maxOpenPRs,
        'guardrail.ceiling-max-open-prs',
      );
    }
  }
  return out;
}

function sandboxProblems(
  f: ManifestFile,
  name: string,
  sandbox: Sandbox | undefined,
  combined: CombinedPolicy,
  setBy: SetBy,
): SpecProblem[] {
  if (!sandbox) return [];
  const out: SpecProblem[] = [];
  const base = ['spec', 'runners', name, 'sandbox'];
  const ceil = effectiveSandboxCeilings(combined.ceilings);
  if (sandbox.isolation !== undefined && !isolationWithin(sandbox.isolation, ceil.isolation)) {
    out.push(
      problem(
        'guardrails',
        'guardrail.ceiling-isolation',
        f.path,
        f.parsed.locate([...base, 'isolation']),
        `runner ${quote(name)} isolation ${quote(sandbox.isolation)} is weaker than the ceiling ${quote(ceil.isolation)} set by ${setBy('isolation')}`,
        `Use ${quote(ceil.isolation)} or stronger, or set ceilings.isolation in a local policy.`,
      ),
    );
  }
  if (sandbox.egress !== undefined && !egressWithin(sandbox.egress, ceil.egress)) {
    out.push(
      problem(
        'guardrails',
        'guardrail.ceiling-egress',
        f.path,
        f.parsed.locate([...base, 'egress']),
        `runner ${quote(name)} egress ${quote(sandbox.egress)} is wider than the ceiling ${quote(ceil.egress)} set by ${setBy('egress')}`,
        `Use ${quote(ceil.egress)} or narrower, or set ceilings.egress in a local policy.`,
      ),
    );
  }
  const hosts = sandbox.allowHosts ?? [];
  const outside = hostsOutside(hosts, combined.ceilings.allowHosts);
  for (const host of outside) {
    out.push(
      problem(
        'guardrails',
        'guardrail.ceiling-allow-hosts',
        f.path,
        f.parsed.locate([...base, 'allowHosts', hosts.indexOf(host)]),
        combined.ceilings.allowHosts === null
          ? `runner ${quote(name)} allows host ${quote(host)}, but no policy sets ceilings.allowHosts (none allowed)`
          : `runner ${quote(name)} allows host ${quote(host)}, which ceilings.allowHosts in ${setBy('allowHosts')} does not list`,
        'Remove the host, or list it in ceilings.allowHosts in a local policy.',
      ),
    );
  }
  return out;
}

function appProblems(f: ManifestFile, factory: Factory, inForce: readonly ManifestFile[]): SpecProblem[] {
  const out: SpecProblem[] = [];
  const apps = factory.spec.apps ?? {};
  const gated = new Set(inForce.flatMap((p) => Object.keys((p.parsed.value as Policy).spec.apps ?? {})));
  for (const name of Object.keys(apps)) {
    if (!gated.has(name)) {
      out.push(
        problem(
          'guardrails',
          'guardrail.app-ungated',
          f.path,
          f.parsed.locate(['spec', 'apps', name]),
          `app ${quote(name)} has no apps entry in a local policy (${policyNames(inForce)})`,
          `Add apps.${name}.triggers to the local policy.`,
        ),
      );
    }
  }
  const unknown = (p: ManifestFile, path: (string | number)[], app: string) => {
    if (!Object.hasOwn(apps, app)) {
      out.push(
        problem(
          'guardrails',
          'guardrail.app-unknown',
          p.path,
          p.parsed.locate(path),
          `the policy names app ${quote(app)}, which factory.yaml spec.apps does not list`,
          'List the app in factory.yaml or remove it from the policy.',
        ),
      );
    }
  };
  for (const p of inForce) {
    const spec = (p.parsed.value as Policy).spec;
    for (const app of Object.keys(spec.apps ?? {})) unknown(p, ['spec', 'apps', app], app);
    (spec.areas ?? []).forEach((area, i) => {
      (area.apps ?? []).forEach((app, j) => {
        unknown(p, ['spec', 'areas', i, 'apps', j], app);
      });
    });
    (spec.mergeTiers?.autoMerge?.apps ?? []).forEach((app, j) => {
      unknown(p, ['spec', 'mergeTiers', 'autoMerge', 'apps', j], app);
    });
    // v1.x MAP: every reader but `"*"` is a listed app.
    for (const [app, gate] of Object.entries(spec.apps ?? {})) {
      (gate.readers ?? []).forEach((r, j) => {
        if (r !== '*') unknown(p, ['spec', 'apps', app, 'readers', j], r);
      });
    }
    // v1.x MAP (fix round, security review w23 finding 1): area and auto-merge paths are read
    // relative to the app root once an app has one. A path that starts with that root was
    // written repo-relative: it would silently stop matching (`apps/web/apps/web/...`).
    const rootOf = (app: string) => String(apps[app]?.path ?? '');
    const rooted = (path: string, only: readonly string[] | undefined) =>
      (only ?? Object.keys(apps)).find((a) => Object.hasOwn(apps, a) && policyPathUnderRoot(path, apps[a]?.path));
    const underRoot = (at: (string | number)[], path: string, app: string) =>
      out.push(
        problem(
          'guardrails',
          'guardrail.policy-path-app-root',
          p.path,
          p.parsed.locate(at),
          `path ${quote(path)} starts with app ${quote(app)}'s root ${quote(rootOf(app))}; policy paths are relative to the app root`,
          `Write it relative to the app root (drop the leading ${quote(rootOf(app))}).`,
        ),
      );
    (spec.areas ?? []).forEach((area, i) => {
      (area.paths ?? []).forEach((path, j) => {
        const app = rooted(path, area.apps);
        if (app !== undefined) underRoot(['spec', 'areas', i, 'paths', j], path, app);
      });
    });
    const auto = spec.mergeTiers?.autoMerge;
    (auto?.paths ?? []).forEach((path, j) => {
      const app = rooted(path, auto?.apps);
      if (app !== undefined) underRoot(['spec', 'mergeTiers', 'autoMerge', 'paths', j], path, app);
    });
  }
  const seen = new Map<string, string>();
  for (const [name, app] of Object.entries(apps)) {
    // v1.x MAP (wave 2 wiring): roots are keyed by repo and path (two apps of one monorepo, each its
    // own root, now that the service enforces roots); the same repo and root twice is still refused.
    const key = appRootKey(app.repo, app.path);
    const first = seen.get(key);
    if (first !== undefined) {
      out.push(
        problem(
          'guardrails',
          'guardrail.app-repo-duplicate',
          f.path,
          f.parsed.locate(['spec', 'apps', name, 'repo']),
          `apps ${quote(first)} and ${quote(name)} name the same repo and path`,
          'Keep one app per repo and path.',
        ),
      );
    } else {
      seen.set(key, name);
    }
  }
  return out;
}

function modelProblems(f: ManifestFile, factory: Factory, models: ManifestFile | null): SpecProblem[] {
  if (!models) return []; // a missing model map is refused by the subset layer
  const tiers = (models.parsed.value as ModelMap).tiers;
  return Object.entries(factory.spec.runners)
    .filter(([, r]) => !Object.hasOwn(tiers, r.model))
    .map(([name, r]) =>
      problem(
        'guardrails',
        'guardrail.model-unmapped',
        f.path,
        f.parsed.locate(['spec', 'runners', name, 'model']),
        `runner ${quote(name)} uses ${quote(r.model)}, which ${models.path} does not map to a model ID`,
        `Add ${quote(r.model)} to tiers in ${models.path}.`,
      ),
    );
}

/**
 * Layer 4 over a factory tree that passed layers 1 and 2. `packs`: the listed core pack policies
 * when the pack is loaded (v0.3); their ceilings bind the settings too.
 */
export function checkGuardrails(tree: Tree, packs: readonly PolicySpec[] = []): SpecProblem[] {
  const f = tree.factory;
  if (tree.mode !== 'factory' || !f) return [];
  const factory = f.parsed.value as Factory;
  const inForce = policiesInForce(tree);
  const combined = toCombined(treePolicy(tree, packs));
  const from = packs.length > 0 ? `${policyNames(inForce)} and the core pack policies` : policyNames(inForce);
  const setBy: SetBy = (key) =>
    inForce.some((p) => (p.parsed.value as Policy).spec.ceilings?.[key] !== undefined) ||
    packs.some((p) => p.ceilings?.[key] !== undefined)
      ? from
      : 'the built-in default';
  return [
    ...ceilingProblems(f, factory, combined, from, setBy),
    ...appProblems(f, factory, inForce),
    ...readersProblems(f, tree, combined, packs),
    ...modelProblems(f, factory, tree.models),
    ...secretFixtureRepoProblems(inForce),
    // Draft decision 94
    ...ciRunnerRepoProblems(inForce),
    // AU-1
    ...autoAcceptPolicyProblems(inForce),
    // autonomy AU-5
    ...agentReviewedProblems(inForce),
  ];
}

// ---- AU-1 ----
/**
 * One local policy holds the standing accept rules (and `acceptFromTracker`): a rule's index is its
 * place in that one file, so a `brief.accepted` row names it without doubt. Two policies in force
 * that both set one are refused (the combine would keep only what both say).
 */
function autoAcceptPolicyProblems(inForce: readonly ManifestFile[]): SpecProblem[] {
  const out: SpecProblem[] = [];
  for (const field of ['autoAccept', 'acceptFromTracker'] as const) {
    const setting = inForce.filter((p) => (p.parsed.value as Policy).spec[field] !== undefined);
    for (const p of setting.slice(1)) {
      out.push(
        problem(
          'guardrails',
          AUTO_ACCEPT_RULE,
          p.path,
          p.parsed.locate(['spec', field]),
          `${field} is set in ${(setting[0] as ManifestFile).path} too`,
          `Keep ${field} in one local policy.`,
        ),
      );
    }
  }
  return out;
}
// ---- end AU-1 ----

// ---- autonomy AU-5 ----
/** AU-5: the rule `mergeTiers.autoMerge.mode: agent-reviewed` names when no review agent is on. */
export const AGENT_REVIEWED_RULE = 'guardrail.automerge-agent-reviewed';

/**
 * AU-5: `agent-reviewed` merges only what the review agent approved, so a policy that sets it with
 * no `reviewAgent` in any local policy in force would never merge anything: refused, naming it.
 */
function agentReviewedProblems(inForce: readonly ManifestFile[]): SpecProblem[] {
  const reviewAgent = inForce.some(
    (p) =>
      (p.parsed.value as Policy).spec.reviewAgent !== undefined ||
      // AU-16: the autopilot preset switches the review agent on where no policy sets it.
      (p.parsed.value as Policy).spec.autopilot === true,
  );
  if (reviewAgent) return [];
  return inForce
    .filter((p) => (p.parsed.value as Policy).spec.mergeTiers?.autoMerge?.mode === 'agent-reviewed')
    .map((p) =>
      problem(
        'guardrails',
        AGENT_REVIEWED_RULE,
        p.path,
        p.parsed.locate(['spec', 'mergeTiers', 'autoMerge', 'mode']),
        'mergeTiers.autoMerge.mode agent-reviewed needs the review agent: no policy in force sets reviewAgent',
        'Add reviewAgent: {} to the policy, or set mode to low-risk or report-only.',
      ),
    );
}
// ---- end AU-5 ----

/**
 * Issue 24: one local policy per repo's secret-scan fixtures. Two policies in force naming the same
 * repo URL (GitHub names compare case-insensitively) are refused: which globs and reason hold would
 * otherwise depend on the combine (it intersects and keeps the first reason). One file naming a
 * repo twice is refused by the subset row.
 */
function secretFixtureRepoProblems(inForce: readonly ManifestFile[]): SpecProblem[] {
  const out: SpecProblem[] = [];
  const first = new Map<string, string>();
  for (const p of inForce) {
    const seenHere = new Set<string>();
    for (const url of Object.keys((p.parsed.value as Policy).spec.onboarding?.secretScan ?? {})) {
      const k = url.toLowerCase();
      if (seenHere.has(k)) continue;
      seenHere.add(k);
      const other = first.get(k);
      if (other === undefined) {
        first.set(k, p.path);
        continue;
      }
      out.push(
        problem(
          'guardrails',
          SECRET_FIXTURE_RULE,
          p.path,
          p.parsed.locate(['spec', 'onboarding', 'secretScan', url]),
          `secret-scan fixtures for ${quote(url)} are declared in ${other} too`,
          'Declare a repo’s fixtures in one local policy.',
        ),
      );
    }
  }
  return out;
}

/**
 * Draft decision 94: one local policy per repo's CI runners. Two policies in force naming the same
 * repo URL (case-insensitively) are refused, as `secretFixtureRepoProblems` does for fixtures.
 */
function ciRunnerRepoProblems(inForce: readonly ManifestFile[]): SpecProblem[] {
  const out: SpecProblem[] = [];
  const first = new Map<string, string>();
  for (const p of inForce) {
    const seenHere = new Set<string>();
    for (const url of Object.keys((p.parsed.value as Policy).spec.ciRunners ?? {})) {
      const k = url.toLowerCase();
      if (seenHere.has(k)) continue;
      seenHere.add(k);
      const other = first.get(k);
      if (other === undefined) {
        first.set(k, p.path);
        continue;
      }
      out.push(
        problem(
          'guardrails',
          CI_RUNNER_RULE,
          p.path,
          p.parsed.locate(['spec', 'ciRunners', url]),
          `CI runners for ${quote(url)} are declared in ${other} too`,
          'Declare a repo’s CI runners in one local policy.',
        ),
      );
    }
  }
  return out;
}

/**
 * v1.x MAP-2, the check of record: every reader grant in force is one the local (human-merged)
 * policies make. Empty by construction of the combine (`intersectReaders` under the floor rule).
 */
function readersProblems(
  f: ManifestFile,
  tree: Tree,
  combined: CombinedPolicy,
  packs: readonly PolicySpec[],
): SpecProblem[] {
  if (packs.length === 0) return [];
  const local = toCombined(treePolicy(tree, []));
  const localApps = Object.fromEntries([...local.apps].map(([n, g]) => [n, { readers: g.readers ?? undefined }]));
  const effective = Object.fromEntries([...combined.apps].map(([n, g]) => [n, { readers: g.readers ?? [] }]));
  return readersWidening(localApps, effective).map((w) =>
    problem(
      'guardrails',
      'guardrail.readers-widened',
      f.path,
      null,
      `app ${quote(w.app)} grants reader ${quote(w.reader)} that no local policy grants`,
      'Grant readers in a local policy only; a pack policy can narrow them, never set them.',
    ),
  );
}

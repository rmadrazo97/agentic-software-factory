// Layer 5, subset: refuses what v0.1 cannot enforce (rule `unsupported-in-v0.1`), notes what it
// ignores (inert) and (v0.5) what it reads for a report only (`report-only`), and requires what v0.1 needs but the full spec leaves optional
// (`required-in-v0.1`). Driven by the subset table; a leaf with no row is refused (fail closed).
import type { SpecProblem } from '@asf/api';
import { isKeyRoute } from '@asf/api';
// AU-8: skills in tiers.
import { checkAppSkills } from './app-skills.js';
import { policiesInForce } from './combine.js';
import type { Factory } from './generated/factory.js';
import type { Policy } from './generated/policy.js';
import type { ModelMapV07 } from './model-route.js';
import { modelIdProblem, routeOfMap, TIER_UNPRICED_RULE } from './model-route.js';
import type { DocPath } from './parse.js';
import type { SpecNotice } from './problems.js';
import { notice, problem, quote, REQUIRED_RULE, UNSUPPORTED_RULE } from './problems.js';
import { walkDocument } from './schema-walk.js';
import { laneKind, subsetRow, V01_POLICY, V08_NEXT_RUNNER } from './subset-table.js';
import type { ManifestFile, Tree } from './tree.js';

export interface SubsetFindings {
  problems: SpecProblem[];
  notices: SpecNotice[];
}

function label(f: ManifestFile, docPath: DocPath): string {
  return docPath.length === 0 ? f.path : `'${docPath.join('.')}'`;
}

function walkFile(f: ManifestFile, factory: Factory | null, models: ModelMapV07 | null, out: SubsetFindings): void {
  walkDocument(f.kind, f.parsed.value, (n) => {
    const row = subsetRow(n.schemaPath);
    if (!row) {
      if (!n.leaf) return true;
      out.problems.push(
        problem(
          'subset',
          UNSUPPORTED_RULE,
          f.path,
          f.parsed.locate(n.docPath),
          `${label(f, n.docPath)} is not classified for v0.1 (${n.schemaPath})`,
          'Remove it; the subset table must classify the field first.',
        ),
      );
      return false;
    }
    const narrowed = row.narrow?.({ value: n.value, keys: n.keys, docPath: n.docPath, factory, models }) ?? null;
    if (narrowed && 'refuse' in narrowed) {
      out.problems.push(
        problem(
          'subset',
          narrowed.rule ?? UNSUPPORTED_RULE,
          f.path,
          f.parsed.locate([...n.docPath, ...(narrowed.at ?? [])]),
          `${label(f, n.docPath)}: ${narrowed.refuse}`,
          narrowed.fix ?? 'Remove it.',
        ),
      );
      return false;
    }
    if (narrowed && 'inert' in narrowed) {
      out.notices.push(
        notice(f.path, f.parsed.locate(n.docPath), 'inert-in-v0.1', `${label(f, n.docPath)}: ${narrowed.inert}`),
      );
      return false;
    }
    if (row.class === 'refused') {
      out.problems.push(
        problem(
          'subset',
          UNSUPPORTED_RULE,
          f.path,
          f.parsed.locate(n.docPath),
          `${label(f, n.docPath)} is not supported: ${row.reason}`,
          'Remove it; v0.1 cannot enforce it.',
        ),
      );
      return false;
    }
    if (row.class === 'report-only') {
      // Accepted and read (the leaves are classified too); noted once, on the block.
      if (!n.leaf) {
        out.notices.push(
          notice(f.path, f.parsed.locate(n.docPath), 'report-only', `${label(f, n.docPath)}: ${row.reason}`),
        );
      }
      return true;
    }
    if (row.class === 'inert') {
      out.notices.push(
        notice(f.path, f.parsed.locate(n.docPath), 'inert-in-v0.1', `${label(f, n.docPath)}: ${row.reason}`),
      );
      return false;
    }
    return true;
  });
}

function required(f: ManifestFile | string, path: DocPath, message: string, fix: string): SpecProblem {
  if (typeof f === 'string') return problem('subset', REQUIRED_RULE, f, null, message, fix);
  return problem('subset', REQUIRED_RULE, f.path, f.parsed.locate(path), message, fix);
}

/**
 * v0.7 (plan-v0.7 3.1 to 3.4): what a key route needs before anything starts on it. Decision 59
 * (record-only budgets): `prices` and `monthlyBudgetUsd` are optional; a tier whose model has no
 * price row is a notice (its calls are recorded without dollars), not a problem. The factory still
 * needs the default runner's `limits.maxBudgetUsd` and a local policy's `ceilings.maxBudgetUsd` (a
 * pack policy cannot create one): the run's cap, reported when reached. On `seat` nothing here
 * applies (until V7-11 removes it).
 */
function keyRouteRequirements(tree: Tree, notices: SpecNotice[]): SpecProblem[] {
  const m = tree.models;
  const map = (m?.parsed.value as ModelMapV07 | undefined) ?? null;
  const route = routeOfMap(map);
  if (!m || !map || route === null || !isKeyRoute(route)) return [];
  const out: SpecProblem[] = [];
  const onKey = `route ${route}`;
  for (const [tier, id] of Object.entries(map.tiers)) {
    if (modelIdProblem(map.provider, id) !== null || (map.prices && Object.hasOwn(map.prices, id))) continue; // the tier row says why
    notices.push(
      notice(
        m.path,
        m.parsed.locate(['tiers', tier]),
        'report-only',
        `tier ${quote(tier)} uses ${quote(id)}, which has no price row (${TIER_UNPRICED_RULE}): its calls and tokens are recorded, without dollars`,
      ),
    );
  }
  const f = tree.factory;
  // v0.8: the candidate runner too: replay prints its worst case from this cap before it starts.
  const runners: Factory['spec']['runners'] | undefined = f ? (f.parsed.value as Factory).spec.runners : undefined;
  for (const name of ['default', V08_NEXT_RUNNER]) {
    const r = runners?.[name];
    if (!f || (name !== 'default' && r === undefined) || r?.limits?.maxBudgetUsd !== undefined) continue;
    out.push(
      required(
        f,
        ['spec', 'runners', name],
        `runners.${name}.limits.maxBudgetUsd is required on ${onKey}: the run's dollar cap, reported when reached`,
        `Set limits.maxBudgetUsd on the ${name} runner.`,
      ),
    );
  }
  const local = policiesInForce(tree);
  if (
    f &&
    local.length > 0 &&
    !local.some((p) => (p.parsed.value as Policy).spec.ceilings?.maxBudgetUsd !== undefined)
  ) {
    const first = local[0] as ManifestFile;
    const ceilings = (first.parsed.value as Policy).spec.ceilings;
    out.push(
      required(
        first,
        ceilings ? ['spec', 'ceilings'] : ['spec'],
        `ceilings.maxBudgetUsd is required on ${onKey}: the ceiling of the run's dollar cap, and a pack policy cannot set one`,
        'Set ceilings.maxBudgetUsd in the local policy.',
      ),
    );
  }
  return out;
}

function requirements(tree: Tree, notices: SpecNotice[]): SpecProblem[] {
  const out: SpecProblem[] = [...keyRouteRequirements(tree, notices)];
  if (!tree.models) {
    out.push(
      required(
        `${tree.base}models.yaml`,
        [],
        'the model map .factory/models.yaml is missing',
        'Add it with provider, plan and tiers (setup writes it).',
      ),
    );
  }
  const f = tree.factory;
  if (!f) return out;
  const spec = (f.parsed.value as Factory).spec;
  // Another local name instead of `local` is refused by the `spec.policies` row; pack policies
  // alone (no local one) are not enough: the local policy gates every app.
  if (!(spec.policies ?? []).some((r) => !r.includes(':'))) {
    out.push(
      required(
        f,
        spec.policies ? ['spec', 'policies'] : ['spec'],
        `the local policy is required: spec.policies must list ${V01_POLICY}`,
        `Set policies: [${V01_POLICY}] and add .factory/policies/${V01_POLICY}.yaml.`,
      ),
    );
  }
  // v0.8: the candidate runner `next` needs the same limits (replay runs it with them).
  for (const name of ['default', V08_NEXT_RUNNER]) {
    const runner = spec.runners[name];
    if (!runner) continue;
    for (const key of ['maxTurns', 'timeoutMinutes'] as const) {
      if (runner.limits?.[key] === undefined) {
        out.push(
          required(
            f,
            ['spec', 'runners', name],
            `runners.${name}.limits.${key} is required in v0.1`,
            `Set limits.${key} on the ${name} runner.`,
          ),
        );
      }
    }
  }
  const request = Object.entries(spec.lanes).find(([, l]) => laneKind(l) === 'request');
  if (!request) {
    out.push(
      required(
        f,
        ['spec', 'lanes'],
        'v0.1 needs one request lane',
        'Add lanes.development with triggers: [request], agent: core:implementer, intake: core:triage, maxOpenPRs.',
      ),
    );
  } else {
    const [name, lane] = request;
    for (const key of ['intake', 'maxOpenPRs'] as const) {
      if (lane[key] === undefined) {
        out.push(
          required(f, ['spec', 'lanes', name], `the request lane needs ${key} in v0.1`, `Set ${key} on lane ${name}.`),
        );
      }
    }
  }
  // v0.8 (plan-v0.8 §1, 3.4): an install before its first onboarding lists `apps: {}` explicitly;
  // `factory onboard` adds the first app. Absent stays refused (no implicit "this repo" app).
  if (spec.apps === undefined) {
    out.push(
      required(
        f,
        spec.apps ? ['spec', 'apps'] : ['spec'],
        'v0.1 needs at least one app listed in spec.apps',
        'Add apps.<name>.repo (use . for this repo).',
      ),
    );
  }
  const local = tree.policies.get(V01_POLICY);
  const tiers = local ? (local.parsed.value as Policy).spec.mergeTiers : undefined;
  const approve = tiers?.approveMerge;
  if (local && approve && approve.maxLines === undefined) {
    out.push(
      required(
        local,
        ['spec', 'mergeTiers', 'approveMerge'],
        'approveMerge needs maxLines in v0.1',
        'Set mergeTiers.approveMerge.maxLines.',
      ),
    );
  }
  // v0.5: the report reads an auto-merge tier with a size bound and its paths. An unset field adds
  // no constraint in the full spec, which here would report every path or size as in scope.
  const auto = tiers?.autoMerge;
  for (const key of ['paths', 'maxLines'] as const) {
    if (local && auto && auto[key] === undefined) {
      out.push(
        required(
          local,
          ['spec', 'mergeTiers', 'autoMerge'],
          `autoMerge needs ${key} in v0.5`,
          `Set mergeTiers.autoMerge.${key}.`,
        ),
      );
    }
  }
  return out;
}

/** Layer 5 over a tree that passed layers 1 and 2. */
export function checkSubset(tree: Tree): SubsetFindings {
  const out: SubsetFindings = { problems: [], notices: [] };
  if (tree.mode === 'pack') {
    // A pack repo: its manifest and its policies (v0.3 applies the core pack's policies). Its
    // agents and skills are read by loadPack, which holds them to the CorePack layout.
    if (tree.pack) walkFile(tree.pack, null, null, out);
    for (const p of tree.policies.values()) {
      walkFile(p, null, null, out);
      out.problems.push(...packSwitchProblems(p));
    }
    return out;
  }
  const factory = (tree.factory?.parsed.value as Factory | undefined) ?? null;
  const models = (tree.models?.parsed.value as ModelMapV07 | undefined) ?? null;
  for (const m of tree.manifests) walkFile(m, factory, models, out);
  // AU-8 (issues 14, 29): a local skill is loaded when an app lists it (`apps.<app>.skills`) and is
  // checked then; a folder no app lists is accepted and noted as not loaded (the service never reads it).
  const skills = checkAppSkills(tree);
  out.problems.push(...skills.problems);
  out.notices.push(...skills.notices);
  out.problems.push(...requirements(tree, out.notices));
  return out;
}

/**
 * Decision 68: a pack's policy cannot turn the auto-merge switch on; decision 75: nor mark a repo
 * review-optional; issue 24: nor declare secret-scan fixtures. The combine table's floor drops both anyway; refusing them here says so to the
 * pack's author instead of ignoring them.
 */
function packSwitchProblems(f: ManifestFile): SpecProblem[] {
  const spec = (f.parsed.value as Policy | undefined)?.spec;
  const out: SpecProblem[] = [];
  // autonomy AU-5: `agent-reviewed` turns the switch on too.
  if (spec?.mergeTiers?.autoMerge?.mode === 'low-risk' || spec?.mergeTiers?.autoMerge?.mode === 'agent-reviewed') {
    out.push(
      problem(
        'subset',
        UNSUPPORTED_RULE,
        f.path,
        f.parsed.locate(['spec', 'mergeTiers', 'autoMerge', 'mode']),
        `mergeTiers.autoMerge.mode ${spec.mergeTiers.autoMerge.mode} is not supported in a pack policy: only the factory policy, merged by a person, turns auto-merge on`,
        'Remove mode, or set it to report-only.',
      ),
    );
  }
  // Decision 75: only the factory's own policy marks a repo review-optional.
  for (const [app, gate] of Object.entries(spec?.apps ?? {})) {
    if (gate?.reviews !== 'optional') continue;
    out.push(
      problem(
        'subset',
        UNSUPPORTED_RULE,
        f.path,
        f.parsed.locate(['spec', 'apps', app, 'reviews']),
        `apps.${app}.reviews optional is not supported in a pack policy: only the factory policy, merged by a person, relaxes required reviews`,
        'Remove reviews, or set it to required.',
      ),
    );
  }
  // Issue 24: only the factory's own policy declares secret-scan fixtures.
  if (spec?.onboarding !== undefined) {
    out.push(
      problem(
        'subset',
        UNSUPPORTED_RULE,
        f.path,
        f.parsed.locate(['spec', 'onboarding']),
        'onboarding is not supported in a pack policy: only the factory policy, merged by a person, declares secret-scan fixtures',
        'Remove onboarding.',
      ),
    );
  }
  // Draft decision 94: only the factory's own policy declares self-hosted CI runners.
  if (spec?.ciRunners !== undefined) {
    out.push(
      problem(
        'subset',
        UNSUPPORTED_RULE,
        f.path,
        f.parsed.locate(['spec', 'ciRunners']),
        'ciRunners is not supported in a pack policy: only the factory policy, merged by a person, declares self-hosted CI runners',
        'Remove ciRunners.',
      ),
    );
  }
  // ---- AU-1: only the factory's own policy accepts on the owner's behalf ----
  for (const field of ['autoAccept', 'acceptFromTracker'] as const) {
    if (spec?.[field] === undefined) continue;
    out.push(
      problem(
        'subset',
        UNSUPPORTED_RULE,
        f.path,
        f.parsed.locate(['spec', field]),
        `${field} is not supported in a pack policy: only the factory policy, merged by a person, accepts briefs on the owner's behalf`,
        `Remove ${field}.`,
      ),
    );
  }
  // ---- end AU-1 ----
  // GH-115 part 1: only the factory's own policy says on which doors the owner decides.
  if (spec?.decisionDoors !== undefined) {
    out.push(
      problem(
        'subset',
        UNSUPPORTED_RULE,
        f.path,
        f.parsed.locate(['spec', 'decisionDoors']),
        'decisionDoors is not supported in a pack policy: only the factory policy, merged by a person, says on which doors the owner decides',
        'Remove decisionDoors.',
      ),
    );
  }
  // ---- autonomy AU-3, AU-4: rules a person merges; a pack policy sets none of them ----
  // S-M5: `conflictSteps` too (a pack never turns on unattended conflict merges).
  for (const key of ['fixSteps', 'conflictSteps', 'followUpOnExhausted', 'reviewAgent'] as const) {
    if (spec?.[key] === undefined) continue;
    out.push(
      problem(
        'subset',
        UNSUPPORTED_RULE,
        f.path,
        f.parsed.locate(['spec', key]),
        `${key} is not supported in a pack policy: only the factory policy, merged by a person, sets it`,
        `Remove ${key}.`,
      ),
    );
  }
  // ---- end AU-3, AU-4 ----
  // AU-17: only the factory's own policy switches learning on or off.
  if (spec?.learn !== undefined) {
    out.push(
      problem(
        'subset',
        UNSUPPORTED_RULE,
        f.path,
        f.parsed.locate(['spec', 'learn']),
        'learn is not supported in a pack policy: only the factory policy, merged by a person, switches learning on',
        'Remove learn.',
      ),
    );
  }
  // Context auto-merge: only the factory's own policy lets context pull requests merge with no person.
  if (spec?.context !== undefined) {
    out.push(
      problem(
        'subset',
        UNSUPPORTED_RULE,
        f.path,
        f.parsed.locate(['spec', 'context']),
        'context is not supported in a pack policy: only the factory policy, merged by a person, sets how context updates merge',
        'Remove context.',
      ),
    );
  }
  // Remote MCP door P6: only the factory's own policy widens what the public listener serves.
  if (spec?.remoteMcp !== undefined) {
    out.push(
      problem(
        'subset',
        UNSUPPORTED_RULE,
        f.path,
        f.parsed.locate(['spec', 'remoteMcp']),
        'remoteMcp is not supported in a pack policy: only the factory policy, merged by a person, says what the remote MCP door serves',
        'Remove remoteMcp.',
      ),
    );
  }
  // ---- AU-16: only the factory's own policy turns the autopilot on or sets the merge risk limit ----
  for (const field of ['autopilot', 'autoMergeMaxRisk'] as const) {
    if (spec?.[field] === undefined) continue;
    out.push(
      problem(
        'subset',
        UNSUPPORTED_RULE,
        f.path,
        f.parsed.locate(['spec', field]),
        `${field} is not supported in a pack policy: only the factory policy, merged by a person, sets it`,
        `Remove ${field}.`,
      ),
    );
  }
  // ---- end AU-16 ----
  return out;
}

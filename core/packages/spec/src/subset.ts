// Layer 5, subset: refuses what v0.1 cannot enforce (rule `unsupported-in-v0.1`), notes what it
// ignores (inert) and (v0.5) what it reads for a report only (`report-only`), and requires what v0.1 needs but the full spec leaves optional
// (`required-in-v0.1`). Driven by the subset table; a leaf with no row is refused (fail closed).
import type { SpecProblem } from '@asf/api';
import type { Factory } from './generated/factory.js';
import type { Policy } from './generated/policy.js';
import type { DocPath } from './parse.js';
import type { SpecNotice } from './problems.js';
import { notice, problem, REQUIRED_RULE, UNSUPPORTED_RULE } from './problems.js';
import { walkDocument } from './schema-walk.js';
import { laneKind, subsetRow, V01_POLICY } from './subset-table.js';
import type { ManifestFile, Tree } from './tree.js';

export interface SubsetFindings {
  problems: SpecProblem[];
  notices: SpecNotice[];
}

function label(f: ManifestFile, docPath: DocPath): string {
  return docPath.length === 0 ? f.path : `'${docPath.join('.')}'`;
}

function walkFile(f: ManifestFile, factory: Factory | null, out: SubsetFindings): void {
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
    const narrowed = row.narrow?.({ value: n.value, keys: n.keys, docPath: n.docPath, factory }) ?? null;
    if (narrowed && 'refuse' in narrowed) {
      out.problems.push(
        problem(
          'subset',
          UNSUPPORTED_RULE,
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

function requirements(tree: Tree): SpecProblem[] {
  const out: SpecProblem[] = [];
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
  const limits = spec.runners.default.limits;
  for (const key of ['maxTurns', 'timeoutMinutes'] as const) {
    if (limits?.[key] === undefined) {
      out.push(
        required(
          f,
          ['spec', 'runners', 'default'],
          `runners.default.limits.${key} is required in v0.1`,
          `Set limits.${key} on the default runner.`,
        ),
      );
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
  if (Object.keys(spec.apps ?? {}).length === 0) {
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
    if (tree.pack) walkFile(tree.pack, null, out);
    for (const p of tree.policies.values()) walkFile(p, null, out);
    return out;
  }
  const factory = (tree.factory?.parsed.value as Factory | undefined) ?? null;
  for (const m of tree.manifests) walkFile(m, factory, out);
  for (const skill of tree.skills.values()) {
    out.problems.push(
      problem(
        'subset',
        UNSUPPORTED_RULE,
        skill.path,
        1,
        `local skill ${skill.name} is not supported: no local skill is loaded (the core pack's skills are)`,
        'Remove the skill folder.',
      ),
    );
  }
  out.problems.push(...requirements(tree));
  return out;
}

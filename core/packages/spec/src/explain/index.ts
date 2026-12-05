// `SpecApi.explain` (v0.4 §3.3): every effective value with its origin and the ceiling that bounds
// it. Local and pure like `load`: the CLI runs it on the person's checkout, and nothing else is
// read (`service.yaml` and the `OTEL_*` variables never are). The values come from the same
// layers `load` runs; for an accepted tree the rows are exactly `EffectiveConfig`'s leaves, each
// checked against the configuration `buildEffectiveConfig` returns.
import type {
  EffectiveConfig,
  ExplainOptions,
  ExplainResult,
  ExplainRow,
  PolicySpec,
  Repo,
  SpecProblem,
} from '@asf/api';
// AU-8: skills per app and step.
import { appSkillRowsOf } from '../app-skills.js';
import { packPolicyRefs } from '../combine.js';
import { EffectiveConfigError } from '../effective.js';
import type { Factory } from '../generated/factory.js';
import type { SpecNotice } from '../problems.js';
import { readTree } from '../tree.js';
import { validateFactory } from '../validate.js';
import { buildRows } from './build.js';
import type { ExplainValue } from './rows.js';
import { filterTarget, toValue } from './rows.js';

export type { ExplainChange } from './diff.js';
export { diffExplainRows } from './diff.js';
export { filterTarget } from './rows.js';

export interface ExplainReport {
  /** Every value, under the full spec (rows for fields this rung refuses included). */
  rows: ExplainRow[];
  /** What `load` would refuse; empty when the tree is accepted. */
  problems: SpecProblem[];
  notices: SpecNotice[];
  /** The effective configuration, when the tree is accepted and is a factory (not a pack repo). */
  config: EffectiveConfig | null;
}

/** Stands in for the control repo when the caller gives none; its name never reaches a row. */
const UNKNOWN_CONTROL_REPO: Repo = { owner: 'control-repo', name: 'unknown' };
const NO_COMMIT = '0'.repeat(40);

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/**
 * `EffectiveConfig`'s leaves by dotted path (the rows' coordinates). `commit` is left out (explain
 * reads files, not a commit); an app's repo is one value, `owner/name`, via `repo`. A list of
 * scalars is one leaf, a list of objects is indexed, null is a leaf, an empty object has none.
 */
export function flattenEffective(
  config: EffectiveConfig,
  repo: (app: string, r: Repo) => string = (_app, r) => `${r.owner}/${r.name}`,
): Map<string, ExplainValue> {
  const out = new Map<string, ExplainValue>();
  const visit = (v: unknown, path: string): void => {
    if (v === undefined) return;
    const leaf = toValue(v);
    if (leaf !== undefined) {
      out.set(path, leaf);
      return;
    }
    if (Array.isArray(v)) {
      v.forEach((item, i) => {
        visit(item, `${path}[${i}]`);
      });
      return;
    }
    if (isPlainObject(v)) for (const [k, child] of Object.entries(v)) visit(child, `${path}.${k}`);
  };
  const { commit: _commit, apps, ...rest } = config;
  for (const [k, v] of Object.entries(rest)) visit(v, k);
  for (const [name, app] of Object.entries(apps)) {
    out.set(`apps.${name}.repo`, repo(name, app.repo));
    visit(app.triggers, `apps.${name}.triggers`);
    // AU-8 (issue 14): the skills that reach each step kind (refs, never the text).
    for (const [step, refs] of appSkillRowsOf((app.skills ?? []).map((s) => s.ref))) {
      out.set(`apps.${name}.skills.${step}`, refs);
    }
  }
  return out;
}

function same(a: ExplainValue, b: ExplainValue): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Explains a tree under the full spec: rows for every value it states (and the defaults and
 * fallbacks the service fills in), with the problems `load` would report. Parse and schema
 * problems leave no rows: the data is not typed.
 */
export function explainTree(files: ReadonlyMap<string, Buffer | null>, opts: ExplainOptions = {}): ExplainReport {
  const read = readTree(files);
  if (read.problems.length > 0) {
    const report = validateFactory(files);
    return { rows: [], problems: report.problems, notices: report.notices, config: null };
  }
  const given = opts.packPolicies ?? [];
  // A map (request V4-3) is looked up by the listed names, as `load` does: a missing one is a problem.
  const isMap = given instanceof Map;
  const packPolicies: PolicySpec[] = isMap
    ? packPolicyRefs(read.tree).flatMap((r) => {
        const s = (given as ReadonlyMap<string, PolicySpec>).get(r.name);
        return s ? [s] : [];
      })
    : [...(given as readonly PolicySpec[])];
  const report = validateFactory(
    files,
    { commit: NO_COMMIT, controlRepo: opts.controlRepo ?? UNKNOWN_CONTROL_REPO },
    isMap ? { packPolicies: given as ReadonlyMap<string, PolicySpec> } : { packPolicySpecs: packPolicies },
  );
  const rows = buildRows(read.tree, { packPolicies, ...(opts.controlRepo ? { controlRepo: opts.controlRepo } : {}) });
  return { rows: rows.list(), problems: report.problems, notices: report.notices, config: report.config };
}

/**
 * The accepted factory's rows: exactly `EffectiveConfig`'s leaves, in the order the files state
 * them. A leaf with no row, or a row whose value differs from the configuration, is a bug in this
 * module (never input): it throws, like `buildEffectiveConfig`.
 */
function effectiveRows(
  report: ExplainReport,
  config: EffectiveConfig,
  files: ReadonlyMap<string, Buffer | null>,
  opts: ExplainOptions,
): ExplainRow[] {
  const dotApps = new Set<string>();
  const factory = readTree(files).tree.factory?.parsed.value as Factory | undefined;
  for (const [name, app] of Object.entries(factory?.spec.apps ?? {})) if (app.repo === '.') dotApps.add(name);
  const leaves = flattenEffective(config, (app, r) =>
    !opts.controlRepo && dotApps.has(app) ? '.' : `${r.owner}/${r.name}`,
  );
  const byPath = new Map(report.rows.map((r) => [r.path, r]));
  for (const [path, value] of leaves) {
    const row = byPath.get(path);
    if (!row) throw new EffectiveConfigError(`explain: no row for ${path}`);
    if (!same(row.value, value)) throw new EffectiveConfigError(`explain: ${path} differs from the effective config`);
  }
  return report.rows.filter((r) => leaves.has(r.path));
}

/** `SpecApi.explain`: problems as `load` would answer them, else the rows under `target`. */
export function explain(
  files: ReadonlyMap<string, Buffer | null>,
  target?: string,
  opts: ExplainOptions = {},
): ExplainResult {
  const report = explainTree(files, opts);
  if (report.problems.length > 0) return { ok: false, problems: report.problems };
  // A pack repo has no effective configuration: its manifest, agents and policies as written.
  const rows = report.config ? effectiveRows(report, report.config, files, opts) : report.rows;
  return { ok: true, rows: filterTarget(rows, target) };
}

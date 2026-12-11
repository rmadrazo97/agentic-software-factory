// Rule 4 of the CI credential check (plan §11): what a workflow at the protected head may do.
// Pure: one file's text in, `file:line rule fix` failures out. Fails closed: anything this
// reader cannot classify (bad YAML, aliases, an expression where a runner label belongs) fails.
// Draft decision 94: a runner label passes when it is GitHub-hosted (`HOSTED_RUNNER_LABEL_RE`) or
// one the owner declared for the repo (`Policy.ciRunners`); any other literal label fails too.
import { ciRunnerLabelProblem, HOSTED_RUNNER_LABEL_RE } from '@asf/api';
import { isMap, isPair, isScalar, isSeq, LineCounter, type Node, parseDocument, visit, type YAMLMap } from 'yaml';

export interface CheckFailure {
  file: string;
  line: number | null;
  rule: string;
  fix: string;
}

export const WORKFLOW_FIX = {
  'workflow-unparsable': 'make the file valid YAML with `on` and `jobs` maps, without anchors, aliases or merge keys',
  'workflow-trigger':
    'trigger only on push and pull_request, or move the job to a workflow that runs only on schedule, workflow_dispatch, release, tags or named branches',
  'workflow-secret': 'use no secret other than secrets.GITHUB_TOKEN in a workflow that runs on pull requests',
  'workflow-secrets-inherit': 'remove `secrets: inherit`',
  'workflow-permissions-missing': 'add a top-level `permissions: { contents: read }` block',
  'workflow-permissions-write': 'set every permission to read or none (or use `read-all`)',
  'workflow-self-hosted':
    "run on GitHub-hosted runners (ubuntu-*, macos-*, windows-*) or declare the self-hosted label in the owner's Policy (ciRunners, decision 94); then use the declared label alone or [self-hosted, <declared>], not default labels like linux",
  'workflow-environment': 'remove `environment` from jobs that run on pull requests',
  'workflow-external-reusable': 'call only reusable workflows from this repository (`uses: ./.github/workflows/...`)',
} as const;
export type WorkflowRule = keyof typeof WORKFLOW_FIX;

/** Triggers that make a workflow out of scope when they are its only triggers. */
const OUT_OF_SCOPE_TRIGGERS = new Set(['schedule', 'workflow_dispatch', 'release']);
const ALLOWED_TRIGGERS = new Set(['push', 'pull_request']);
const GLOB_CHARS = /[*?[\]!+]/;

interface Trigger {
  name: string;
  value: Node | null;
  line: number | null;
}

/** True for a file GitHub runs as a workflow: `.github/workflows/<name>.yml|yaml` (top level only). */
export function isWorkflowPath(path: string): boolean {
  return /^\.github\/workflows\/[^/]+\.ya?ml$/.test(path);
}

/**
 * `declared`: the self-hosted runner labels the owner declared for this repo (`Policy.ciRunners`,
 * draft decision 94), compared case-insensitively. Empty (the default): only GitHub-hosted labels.
 * Defence in depth: a declared label validation would refuse (`self-hosted`, a default runner label
 * such as `linux`, a hosted name, an expression) is dropped here, so an unvalidated config can never
 * make `runs-on: self-hosted` pass.
 */
export function checkWorkflow(file: string, text: string, declared: readonly string[] = []): CheckFailure[] {
  const runners = new Set(
    declared.map((l) => l.trim().toLowerCase()).filter((l) => l !== '' && ciRunnerLabelProblem(l) === null),
  );
  const lc = new LineCounter();
  const doc = parseDocument(text, { lineCounter: lc, uniqueKeys: true, merge: false });
  const fail = (rule: WorkflowRule, line: number | null): CheckFailure => ({
    file,
    line,
    rule,
    fix: WORKFLOW_FIX[rule],
  });
  const lineOf = (n: Node | null | undefined): number | null => (n?.range ? lc.linePos(n.range[0]).line : null);

  if (doc.errors.length > 0) return [fail('workflow-unparsable', doc.errors[0]?.linePos?.[0].line ?? null)];
  let aliasLine: number | null | undefined;
  visit(doc, {
    Alias(_k, n) {
      aliasLine = lineOf(n);
      return visit.BREAK;
    },
    Node(_k, n) {
      if (n.anchor) {
        aliasLine = lineOf(n);
        return visit.BREAK;
      }
      return undefined;
    },
  });
  if (aliasLine !== undefined) return [fail('workflow-unparsable', aliasLine)];
  const root = doc.contents;
  if (!isMap(root)) return [fail('workflow-unparsable', 1)];

  const triggers = readTriggers(root, lineOf);
  if (!triggers || triggers.length === 0) return [fail('workflow-unparsable', lineOf(pairKey(root, 'on')) ?? 1)];
  if (triggers.every(isOutOfScope)) return [];

  const out: CheckFailure[] = [];
  for (const t of triggers) if (!ALLOWED_TRIGGERS.has(t.name)) out.push(fail('workflow-trigger', t.line));

  const perms = pairOf(root, 'permissions');
  if (!perms) out.push(fail('workflow-permissions-missing', 1));
  else if (!isReadOnly(perms.value as Node | null))
    out.push(fail('workflow-permissions-write', lineOf(perms.key as Node)));

  const jobs = pairOf(root, 'jobs')?.value;
  if (!isMap(jobs)) return [...out, fail('workflow-unparsable', lineOf(pairKey(root, 'jobs')) ?? 1)];
  for (const jobPair of jobs.items) {
    const job = jobPair.value;
    if (!isMap(job)) {
      out.push(fail('workflow-unparsable', lineOf(jobPair.key as Node)));
      continue;
    }
    for (const p of job.items) {
      const k = scalarString(p.key as Node);
      const v = p.value as Node | null;
      const line = lineOf(p.key as Node);
      if (k === 'runs-on' && !isAllowedRunner(v, runners, job)) out.push(fail('workflow-self-hosted', line));
      if (k === 'environment') out.push(fail('workflow-environment', line));
      if (k === 'uses' && !(isScalar(v) && typeof v.value === 'string' && v.value.startsWith('./'))) {
        out.push(fail('workflow-external-reusable', line));
      }
      if (k === 'secrets' && isScalar(v) && String(v.value).trim().toLowerCase() === 'inherit') {
        out.push(fail('workflow-secrets-inherit', line));
      }
      if (k === 'permissions' && !isReadOnly(v)) out.push(fail('workflow-permissions-write', line));
    }
  }

  // Every secret reference anywhere in the file (keys and values; `if:` values are expressions).
  visit(doc, {
    Scalar(key, n, path) {
      if (typeof n.value !== 'string') return;
      const parent = path[path.length - 1];
      const isIf = key === 'value' && isPair(parent) && scalarString(parent.key as Node) === 'if';
      if (hasForeignSecret(n.value, isIf)) out.push(fail('workflow-secret', lineOf(n)));
    },
  });

  return dedupe(out);
}

function pairOf(map: YAMLMap, key: string) {
  return map.items.find((p) => isPair(p) && scalarString(p.key as Node) === key);
}

function pairKey(map: YAMLMap, key: string): Node | null {
  return (pairOf(map, key)?.key as Node | undefined) ?? null;
}

function scalarString(n: Node | null | undefined): string | null {
  if (!isScalar(n)) return null;
  return typeof n.value === 'string' ? n.value : String(n.value);
}

function readTriggers(root: YAMLMap, lineOf: (n: Node | null | undefined) => number | null): Trigger[] | null {
  // YAML 1.2 reads `on` as a string key; a 1.1 reader would make it `true`, so accept both.
  const on = root.items.find((p) => {
    const k = p.key as Node;
    return isScalar(k) && (k.value === 'on' || k.value === true);
  });
  if (!on) return null;
  const v = on.value as Node | null;
  if (isScalar(v) && typeof v.value === 'string') return [{ name: v.value, value: null, line: lineOf(v) }];
  if (isSeq(v)) {
    const out: Trigger[] = [];
    for (const item of v.items) {
      if (!isScalar(item) || typeof item.value !== 'string') return null;
      out.push({ name: item.value, value: null, line: lineOf(item as Node) });
    }
    return out;
  }
  if (isMap(v)) {
    const out: Trigger[] = [];
    for (const p of v.items) {
      const name = scalarString(p.key as Node);
      if (name === null) return null;
      out.push({ name, value: (p.value as Node | null) ?? null, line: lineOf(p.key as Node) });
    }
    return out;
  }
  return null;
}

/** schedule, workflow_dispatch, release, or a push limited to tags or literal branches outside `factory/**`. */
function isOutOfScope(t: Trigger): boolean {
  if (OUT_OF_SCOPE_TRIGGERS.has(t.name)) return true;
  if (t.name !== 'push' || !isMap(t.value)) return false;
  const filters = new Map<string, Node | null>();
  for (const p of t.value.items) {
    const k = scalarString(p.key as Node);
    if (k !== null) filters.set(k, (p.value as Node | null) ?? null);
  }
  if (filters.has('branches-ignore')) return false;
  const branches = filters.get('branches');
  if (branches === undefined) return filters.has('tags') || filters.has('tags-ignore');
  const names = literalList(branches ?? null);
  return names !== null && names.length > 0 && names.every((b) => !GLOB_CHARS.test(b) && !isFactoryName(b));
}

function isFactoryName(branch: string): boolean {
  return branch === 'factory' || branch.startsWith('factory/');
}

function literalList(n: Node | null): string[] | null {
  if (isScalar(n) && typeof n.value === 'string') return [n.value];
  if (!isSeq(n)) return null;
  const out: string[] = [];
  for (const item of n.items) {
    if (!isScalar(item) || typeof item.value !== 'string') return null;
    out.push(item.value);
  }
  return out;
}

/** `read-all`, `{}`, or a map whose every value is `read` or `none`. */
function isReadOnly(n: Node | null): boolean {
  if (isScalar(n)) return n.value === 'read-all';
  if (!isMap(n)) return false;
  return n.items.every((p) => {
    const v = p.value as Node | null;
    return isScalar(v) && (v.value === 'read' || v.value === 'none');
  });
}

// AU-9: the one expression a runner label may be, a matrix key read whole.
const MATRIX_LABEL = /^\$\{\{\s*matrix\.([A-Za-z_][A-Za-z0-9_-]*)\s*\}\}$/;

/**
 * A runner the check accepts: literal labels only, each GitHub-hosted or declared (`runners`,
 * lower-cased). The literal `self-hosted` counts as declared only beside a declared label in the
 * same list (`[self-hosted, asf-ci]`); alone it fails. Groups and expressions fail closed, except
 * (AU-9) a label that is exactly `${{ matrix.<name> }}` where every value the job's matrix gives
 * `<name>` is itself such a literal label (`matrix.<name>` a literal list, and any `include` entry
 * that sets it a literal too).
 */
function isAllowedRunner(n: Node | null, runners: ReadonlySet<string>, job?: YAMLMap): boolean {
  const labels = literalList(n);
  if (!labels || labels.length === 0) return false;
  const besideDeclared = labels.some((l) => runners.has(l.trim().toLowerCase()));
  return labels.every((l) => {
    const m = MATRIX_LABEL.exec(l);
    if (m?.[1] && job) {
      const values = matrixValues(job, m[1]);
      return values !== null && values.length > 0 && values.every((v) => isAllowedLabel(v, runners, false));
    }
    return isAllowedLabel(l, runners, besideDeclared);
  });
}

/** GitHub-hosted by name, or declared; `self-hosted` only when `besideDeclared`. */
function isAllowedLabel(l: string, runners: ReadonlySet<string>, besideDeclared: boolean): boolean {
  const t = l.trim();
  if (t === '' || t.includes('${{')) return false;
  if (HOSTED_RUNNER_LABEL_RE.test(t)) return true;
  const k = t.toLowerCase();
  if (k === 'self-hosted') return besideDeclared;
  return runners.has(k);
}

/**
 * AU-9: every value `strategy.matrix.<key>` can take, or null when one is not a literal string
 * (an expression matrix, a non-string item, an `include` entry that is not a map). `exclude` only
 * removes combinations, so it is not read.
 */
function matrixValues(job: YAMLMap, key: string): string[] | null {
  const strategy = pairOf(job, 'strategy')?.value as Node | null | undefined;
  if (!isMap(strategy)) return null;
  const matrix = pairOf(strategy, 'matrix')?.value as Node | null | undefined;
  if (!isMap(matrix)) return null;
  const out: string[] = [];
  const own = pairOf(matrix, key);
  if (own) {
    const list = own.value as Node | null;
    if (!isSeq(list)) return null;
    const values = literalList(list);
    if (values === null) return null;
    out.push(...values);
  }
  const include = pairOf(matrix, 'include')?.value as Node | null | undefined;
  if (include !== undefined && include !== null) {
    if (!isSeq(include)) return null;
    for (const entry of include.items) {
      if (!isMap(entry)) return null;
      const set = pairOf(entry, key);
      if (!set) continue;
      const v = set.value as Node | null;
      if (!isScalar(v) || typeof v.value !== 'string') return null;
      out.push(v.value);
    }
  }
  return out;
}

const SECRET_WORD = /\bsecrets\b/gi;
const GITHUB_TOKEN_REF = /^\s*(?:\.\s*GITHUB_TOKEN\b|\[\s*(['"])GITHUB_TOKEN\1\s*\])/i;

/** A `secrets` reference other than `secrets.GITHUB_TOKEN`, inside `${{ }}` (or anywhere in an `if:`). */
export function hasForeignSecret(value: string, wholeIsExpression: boolean): boolean {
  const exprs = wholeIsExpression ? [value] : [...value.matchAll(/\$\{\{([\s\S]*?)\}\}/g)].map((m) => m[1] ?? '');
  // An unclosed `${{` cannot be read: treat the rest as an expression.
  const open = value.lastIndexOf('${{');
  if (!wholeIsExpression && open >= 0 && value.indexOf('}}', open) < 0) exprs.push(value.slice(open + 3));
  for (const e of exprs) {
    for (const m of e.matchAll(SECRET_WORD)) {
      const rest = e.slice((m.index ?? 0) + m[0].length);
      if (!GITHUB_TOKEN_REF.test(rest)) return true;
    }
  }
  return false;
}

function dedupe(list: CheckFailure[]): CheckFailure[] {
  const seen = new Set<string>();
  return list.filter((f) => {
    const k = `${f.file}:${f.line}:${f.rule}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

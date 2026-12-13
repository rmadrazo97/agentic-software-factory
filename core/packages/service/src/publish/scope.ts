// Write scopes (plan-v0.3 §3.1 step 5, §3.2, §3.4 step 3; invariant 9 extended). A `spec` step
// may change only its own spec files and an `onboard` step only `AGENTS.md` files; any other
// changed path (an edit, an add or a deletion) is `forbidden-path`, and no pull request opens.
// The forbidden classes and the deny list still apply inside a scope (`export.ts` checks them
// first). Scopes are matched raw and case-sensitively with `matchGlobWhole`: an allow list, so a
// case or Unicode variant of an allowed name is outside it (the safe direction).
import {
  type ItemRoute,
  matchGlobWhole,
  outsideWriteScope,
  type RunStepKind,
  STEP_LIMITS,
  type StepKind,
  specDir,
  specPath,
  WorkItemKeySchema,
} from '@asf/api';
import { MODE_EXEC, MODE_FILE, type TreeChange } from './git-objects.js';

export interface WriteScope {
  readonly kind: StepKind;
  /** Narrowed globs (`matchGlobWhole`); a path must match one of these and `STEP_WRITE_SCOPE[kind]`. */
  readonly globs: readonly string[];
  /** The changed files' lines, all together, at most this (`too-large`); null: no cap. */
  readonly linesMax: number | null;
}

/**
 * The write scope of a step, or null when its kind has none (build, fix, undo: the forbidden paths
 * bound them). A `spec` step's scope is narrowed to the run's own spec folder, and by route to
 * the files §3.1 and §3.2 name: `specs/<key>/SPEC.md` (Spec), `specs/<key>/<n>-<slug>.md`
 * (Program). A `fix` on route Program gets the Program spec scope too (lifecycle review L3,
 * behind `review/fix.ts`'s pre-check): its pull request holds specs only, so a fix can never put
 * code into it. An unexpected key gives an empty scope: every change is refused.
 */
export function writeScopeFor(kind: RunStepKind, key: string, route: ItemRoute | null): WriteScope | null {
  if (kind === 'spec' || (kind === 'fix' && route === 'program')) {
    // The contract's `spec` scope (`specs/**`) bounds both kinds; `fix` has none of its own.
    const scopeKind: StepKind = 'spec';
    if (!WorkItemKeySchema.safeParse(key).success) return { kind: scopeKind, globs: [], linesMax: null };
    const globs =
      route === 'spec' ? [specPath(key)] : route === 'program' ? [`${specDir(key)}/*-*.md`] : [`${specDir(key)}/*.md`];
    return { kind: scopeKind, globs, linesMax: null };
  }
  if (kind === 'onboard') return { kind, globs: ['AGENTS.md', '**/AGENTS.md'], linesMax: STEP_LIMITS.agentsMdLinesMax };
  return null;
}

/** True when `path` is inside the scope: both the contract's scope and the narrowed globs. */
export function inWriteScope(scope: WriteScope, path: string): boolean {
  return !outsideWriteScope(scope.kind, path) && scope.globs.some((g) => matchGlobWhole(g, path));
}

/** Lines in `content`: a final line break ends the last line, it does not start another. */
export function countLines(content: Buffer): number {
  if (content.length === 0) return 0;
  let n = 0;
  for (const b of content) if (b === 0x0a) n += 1;
  return content[content.length - 1] === 0x0a ? n : n + 1;
}

export type ScopeRefusal = { check: 'forbidden-path' | 'too-large'; paths: string[]; classes: string[] };

/**
 * Checks git's diff of a scoped step. Every changed path must be in scope, and every path that
 * still exists must be a regular file (a link or submodule in scope could stand for any other
 * path). Then the changed files' lines, all together, must stay within `linesMax`.
 */
export async function checkWriteScope(
  scope: WriteScope,
  changes: readonly TreeChange[],
  content: (c: TreeChange) => Promise<Buffer>,
): Promise<ScopeRefusal | null> {
  const paths = new Set<string>();
  const classes = new Set<string>();
  for (const c of changes) {
    const path = c.path as string;
    if (!inWriteScope(scope, path)) {
      paths.add(path);
      classes.add('outside-write-scope');
    } else if (c.status !== 'D' && c.newMode !== MODE_FILE && c.newMode !== MODE_EXEC) {
      paths.add(path);
      classes.add('write-scope-not-a-file');
    }
  }
  if (paths.size > 0) return { check: 'forbidden-path', paths: [...paths].sort(), classes: [...classes].sort() };
  if (scope.linesMax === null) return null;
  let lines = 0;
  const written: string[] = [];
  for (const c of changes) {
    if (c.status === 'D') continue;
    lines += countLines(await content(c));
    written.push(c.path as string);
  }
  if (lines > scope.linesMax) return { check: 'too-large', paths: written.sort(), classes: ['write-scope-lines'] };
  return null;
}

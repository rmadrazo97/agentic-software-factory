// Write scopes (plan-v0.3 §3.1 step 5, §3.2, §3.4 step 3; invariant 9 extended). A `spec` step
// may change only its own spec files and an `onboard` step only `AGENTS.md` files, plus the
// context seed (`ONBOARD_CONTEXT_SEED`), which it may only add; any other changed path (an edit,
// an add or a deletion) is `forbidden-path`, and no pull request opens.
// The forbidden classes and the deny list still apply inside a scope (`export.ts` checks them
// first). Scopes are matched raw and case-sensitively with `matchGlobWhole`: an allow list, so a
// case or Unicode variant of an allowed name is outside it (the safe direction).
import {
  type ItemRoute,
  matchGlobWhole,
  ONBOARD_CONTEXT_SEED,
  outsideWriteScope,
  type RunStepKind,
  STEP_LIMITS,
  type StepKind,
  specDir,
  specPath,
  WorkItemKeySchema,
} from '@asf/api';
import { git } from '@asf/seams';
import { MODE_EXEC, MODE_FILE, type TreeChange } from './git-objects.js';

export interface WriteScope {
  readonly kind: StepKind;
  /** Narrowed globs (`matchGlobWhole`); a path must match one of these and `STEP_WRITE_SCOPE[kind]`. */
  readonly globs: readonly string[];
  /** The changed files' lines, all together, at most this (`too-large`); null: no cap. */
  readonly linesMax: number | null;
  /**
   * Files the step may only add, each at most `linesMax` lines and `bytesMax` bytes (`too-large`),
   * left out of the sum above: the onboard step's context seed. A path in `existing` (the app had
   * it, in any letter case, at the run's app commit) may not be changed or removed at all
   * (`forbidden-path`); any other may be written again, so a redo can rewrite its own seed. Publish
   * fills `existing` (`seedExisting`); absent, every seed path counts as existing (fail closed).
   */
  readonly addOnly?: {
    readonly paths: readonly string[];
    readonly linesMax: number;
    readonly bytesMax: number;
    readonly existing?: readonly string[];
  };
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
  if (kind === 'onboard')
    return {
      kind,
      globs: ['AGENTS.md', '**/AGENTS.md', ...ONBOARD_CONTEXT_SEED],
      linesMax: STEP_LIMITS.agentsMdLinesMax,
      addOnly: {
        paths: ONBOARD_CONTEXT_SEED,
        linesMax: STEP_LIMITS.contextSeedLinesMax,
        bytesMax: STEP_LIMITS.contextSeedBytesMax,
      },
    };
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
 * path); an `addOnly` path must not be one the app had. Then the changed files' lines, all together, must stay
 * within `linesMax`, and each `addOnly` file within its own cap.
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
    } else if (isAddOnly(scope, path) && (scope.addOnly?.existing ?? scope.addOnly?.paths ?? []).includes(path)) {
      // An app's own context file is never changed or removed by the step that seeds it.
      paths.add(path);
      classes.add('write-scope-add-only');
    }
  }
  if (paths.size > 0) return { check: 'forbidden-path', paths: [...paths].sort(), classes: [...classes].sort() };
  let lines = 0;
  const written: string[] = [];
  const overlong: string[] = [];
  for (const c of changes) {
    if (c.status === 'D') continue;
    const path = c.path as string;
    if (scope.addOnly && isAddOnly(scope, path)) {
      const body = await content(c);
      if (countLines(body) > scope.addOnly.linesMax || body.length > scope.addOnly.bytesMax) overlong.push(path);
      continue;
    }
    if (scope.linesMax === null) continue;
    lines += countLines(await content(c));
    written.push(path);
  }
  if (overlong.length > 0) return { check: 'too-large', paths: overlong.sort(), classes: ['write-scope-lines'] };
  if (scope.linesMax !== null && lines > scope.linesMax)
    return { check: 'too-large', paths: written.sort(), classes: ['write-scope-lines'] };
  return null;
}

/**
 * The paths of `paths` that `commit` holds in any letter case (`Context/Product.md` stands for
 * `context/product.md`): the app's own, never written by a seed. Unreadable: all of them.
 */
export async function seedExisting(gitDir: string, commit: string, paths: readonly string[]): Promise<string[]> {
  const ls = async (treeish: string): Promise<string[] | null> => {
    const r = await git(['ls-tree', '-z', '--name-only', treeish], { gitDir, check: false });
    return r.code === 0 ? r.stdoutBuffer.toString('utf8').split('\0').filter(Boolean) : null;
  };
  const root = await ls(commit);
  if (root === null) return [...paths];
  const held = new Set<string>();
  for (const dir of new Set(paths.map((p) => p.split('/')[0] as string))) {
    for (const name of root.filter((n) => n.toLowerCase() === dir.toLowerCase())) {
      const inner = await ls(`${commit}:${name}`);
      // A file (not a folder) named like the folder holds no seed; a tree we cannot read: fail closed.
      if (inner === null) {
        const isTree = await git(['cat-file', '-t', `${commit}:${name}`], { gitDir, check: false });
        if (isTree.code !== 0 || isTree.stdoutBuffer.toString().trim() === 'tree') return [...paths];
        continue;
      }
      for (const n of inner) held.add(`${dir}/${n}`.toLowerCase());
    }
  }
  return paths.filter((p) => held.has(p.toLowerCase()));
}

function isAddOnly(scope: WriteScope, path: string): boolean {
  return scope.addOnly?.paths.includes(path) ?? false;
}

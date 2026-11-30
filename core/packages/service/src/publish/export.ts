// Export (§7 steps 1–5): the step's tree from the parent's tree and the worktree entries, built
// with plumbing in the scratch repo, then checked on git's own diff of the two trees.
//   3. Every entry replaces or adds its path; a parent path missing from the worktree is deleted,
//      except kept paths (denied, submodules, nested `.git`, unexportable), which stay as they are.
//   4. `forbidden-path` if the change touches a denied path, `.claude/**`, `.mcp.json`,
//      `.factory/**`, `.github/**`, any `CODEOWNERS`, `.gitmodules`, a nested `.git`, or a
//      submodule (gitlink) — compared raw and case/Unicode-folded.
//   5. `hidden-text` if an instruction or skill file gains invisible or bidi characters or `<!--`.
import { type ForbiddenClass, findHiddenText } from '@asf/api';
import { forbiddenClassFolded, hasGitSegment, isDenied, isHiddenTextScopeFolded } from './fold.js';
import {
  type BlobReader,
  blobId,
  buildTree,
  diffTrees,
  MODE_EXEC,
  MODE_FILE,
  MODE_GITLINK,
  MODE_LINK,
  type Scratch,
  type TreeChange,
  treeOf,
  writeBlob,
} from './git-objects.js';
import { type ExportableEntry, type KeptReason, keptCollision, keptIndex, type ParentView } from './parent.js';
import { symlinkResolved, type WorktreeEntry } from './tar-reader.js';

export type ExportRefusal = {
  ok: false;
  check: 'forbidden-path' | 'hidden-text' | 'bad-tar';
  /** Offending paths (worktree data: mask before display). */
  paths: string[];
  /** Forbidden classes hit, for tests and operators. */
  classes: string[];
};

export type ExportResult =
  | { ok: true; tree: string; parentTree: string; changes: TreeChange[]; changedPaths: string[] }
  | ExportRefusal;

export interface ExportInput {
  scratch: Scratch;
  reader: BlobReader;
  parentCommit: string;
  parent: ParentView;
  entries: readonly WorktreeEntry[];
  deny: readonly string[];
}

const KEPT_CLASS: Record<KeptReason, ForbiddenClass | 'submodule' | 'unexportable'> = {
  denied: 'denied',
  submodule: 'submodule',
  'nested-git': 'nested-git',
  unexportable: 'unexportable',
};

class Refusals {
  readonly paths = new Set<string>();
  readonly classes = new Set<string>();
  add(path: string, cls: string): void {
    this.paths.add(path);
    this.classes.add(cls);
  }
  get any(): boolean {
    return this.paths.size > 0;
  }
  result(check: ExportRefusal['check']): ExportRefusal {
    return { ok: false, check, paths: [...this.paths].sort(), classes: [...this.classes].sort() };
  }
}

export async function exportTree(i: ExportInput): Promise<ExportResult> {
  const { scratch, parent, deny } = i;
  const idx = keptIndex(parent.kept);

  // Step 4, before anything is built: entries that can only exist because the step made them.
  const pre = new Refusals();
  let unexportable = false;
  for (const e of i.entries) {
    if (isDenied(e.path, deny)) pre.add(e.path, 'denied');
    else if (hasGitSegment(e.path)) pre.add(e.path, 'nested-git');
    const kept = keptCollision(idx, e.path, e.kind === 'directory');
    if (kept === 'unexportable') unexportable = true;
    else if (kept) pre.add(e.path, KEPT_CLASS[kept]);
    if (e.kind === 'symlink') {
      const before = parent.exportable.get(e.path);
      if (before?.linkTarget !== e.target) {
        const to = symlinkResolved(e.path, e.target);
        const cls = to === '.' ? null : forbiddenClassFolded(to, deny);
        if (cls) pre.add(e.path, `symlink-to-${cls}`);
        else if (to !== '.' && keptCollision(idx, to, true)) pre.add(e.path, 'symlink-to-kept');
      }
    }
  }
  if (pre.any) return pre.result('forbidden-path');
  if (unexportable) return { ok: false, check: 'bad-tar', paths: [], classes: ['unexportable'] };

  // Step 3: removes and adds against the exportable part of the parent.
  const present = new Set<string>();
  const adds: { mode: string; id: string; path: string }[] = [];
  const newContent = new Map<string, Buffer>();
  for (const e of i.entries) {
    if (e.kind === 'directory') continue;
    present.add(e.path);
    const content = e.kind === 'file' ? e.content : Buffer.from(e.target, 'utf8');
    const mode = e.kind === 'symlink' ? MODE_LINK : e.executable ? MODE_EXEC : MODE_FILE;
    const id = blobId(content, scratch.format);
    const before: ExportableEntry | undefined = parent.exportable.get(e.path);
    if (before && before.mode === mode && before.id === id) continue;
    const written = await writeBlob(scratch.gitDir, content);
    if (written !== id) throw new Error('blob id mismatch');
    adds.push({ mode, id, path: e.path });
    newContent.set(e.path, content);
  }
  const removes = [...parent.exportable.keys()].filter((p) => !present.has(p));

  const parentTree = await treeOf(scratch.gitDir, i.parentCommit);
  const tree =
    adds.length === 0 && removes.length === 0
      ? parentTree
      : await buildTree(scratch.gitDir, scratch.format, i.parentCommit, removes, adds);
  if (tree === parentTree) return { ok: true, tree, parentTree, changes: [], changedPaths: [] };

  // Step 4 again, on git's own diff: what the commit would really change.
  const changes = await diffTrees(scratch.gitDir, parentTree, tree);
  const post = new Refusals();
  for (const c of changes) {
    if (c.path === null) return { ok: false, check: 'bad-tar', paths: [], classes: ['not-utf8'] };
    if (c.oldMode === MODE_GITLINK || c.newMode === MODE_GITLINK) post.add(c.path, 'submodule');
    const cls = forbiddenClassFolded(c.path, deny);
    if (cls) post.add(c.path, cls);
    if (parent.kept.has(c.path)) post.add(c.path, `kept-${parent.kept.get(c.path)}`);
  }
  if (post.any) return post.result('forbidden-path');

  // Step 5: hidden text added to instruction and skill files.
  const hidden = new Refusals();
  for (const c of changes) {
    const path = c.path as string;
    if (c.status === 'D' || !isHiddenTextScopeFolded(path)) continue;
    const after = newContent.get(path) ?? (await i.reader.read(c.newId));
    const before = /^0+$/u.test(c.oldId) || c.oldMode === MODE_GITLINK ? null : await i.reader.read(c.oldId);
    if (findHiddenText(addedLines(before, after)).length > 0) hidden.add(path, 'hidden-text');
  }
  if (hidden.any) return hidden.result('hidden-text');

  const changedPaths = changes.map((c) => c.path as string);
  return { ok: true, tree, parentTree, changes, changedPaths };
}

/** Lines of `after` not in `before` (as a multiset), joined by `\n`. */
export function addedLines(before: Buffer | null, after: Buffer): string {
  const afterLines = after.toString('utf8').split('\n');
  if (!before) return afterLines.join('\n');
  const counts = new Map<string, number>();
  for (const l of before.toString('utf8').split('\n')) counts.set(l, (counts.get(l) ?? 0) + 1);
  const out: string[] = [];
  for (const l of afterLines) {
    const n = counts.get(l) ?? 0;
    if (n > 0) counts.set(l, n - 1);
    else out.push(l);
  }
  return out.join('\n');
}

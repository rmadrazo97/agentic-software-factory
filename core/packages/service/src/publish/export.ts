// Export (§7 steps 1–5): the step's tree from the parent's tree and the worktree entries, built
// with plumbing in the scratch repo, then checked on git's own diff of the two trees.
//   3. Every entry replaces or adds its path; a parent path missing from the worktree is deleted,
//      except kept paths (denied, submodules, nested `.git`, unexportable), which stay as they are.
//   4. `forbidden-path` if the change touches a denied path, `.claude/**`, `.mcp.json`,
//      `.factory/**`, `.github/**`, any `CODEOWNERS`, `.gitmodules`, a nested `.git`, or a
//      submodule (gitlink) — compared raw and case/Unicode-folded.
//      A symlink is resolved segment by segment through the new tree's other links (`links.ts`):
//      it may not leave the tree, loop, or reach or pass through a forbidden or kept path. Two
//      paths that fold to one name (`Agents.md` beside `AGENTS.md`) are refused: on a macOS or
//      Windows checkout one silently overwrites the other.
//      A changed path reached through a link that stands at a guardrail path (upstream's
//      `.claude -> cfg` makes `cfg/settings.json` harness config) is refused the same way.
//      v0.3: a step kind with a write scope (`scope.ts`) may change nothing outside it.
//   5. `hidden-text` if an instruction, skill or (v0.3) spec file gains invisible or bidi characters, a bare
//      CR, `<!--` or a Markdown comment. The scope includes every path an in-scope symlink
//      resolves to (`CLAUDE.md -> docs/notes.md` puts `docs/notes.md` in scope), and a link that
//      newly points somewhere makes all of its target's text count as added.
import { type ForbiddenClass, findHiddenText } from '@asf/api';
import { foldPath, forbiddenClassFolded, hasGitSegment, isDenied, isHiddenTextScopeFolded } from './fold.js';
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
import { type LinkResolution, resolveLink, sameResolution } from './links.js';
import {
  type ExportableEntry,
  type KeptIndex,
  type KeptReason,
  keptCollision,
  keptIndex,
  type ParentView,
} from './parent.js';
import { checkWriteScope, type WriteScope } from './scope.js';
import type { WorktreeEntry } from './tar-reader.js';

export type ExportRefusal = {
  ok: false;
  check: 'forbidden-path' | 'hidden-text' | 'bad-tar' | 'too-large';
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
  /** v0.3: the step's write scope (`writeScopeFor`); null or absent: none beyond step 4. */
  scope?: WriteScope | null;
  /** The repo's app roots (`appRootsOf`): each one's `context/**` is checked for hidden text. */
  appRoots?: readonly string[];
}

const KEPT_CLASS: Record<KeptReason, ForbiddenClass | 'submodule' | 'unexportable' | 'other-app'> = {
  denied: 'denied',
  // v1.x MAP: a path of an app the run may not read was never checked out; writing it is refused.
  'other-app': 'other-app',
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
  const links = linkMap(i.entries);
  const parentLinks = parentLinkMap(parent);
  const resolved = new Map<string, LinkResolution>();
  for (const e of i.entries) {
    if (isDenied(e.path, deny)) pre.add(e.path, 'denied');
    else if (hasGitSegment(e.path)) pre.add(e.path, 'nested-git');
    const kept = keptCollision(idx, e.path, e.kind === 'directory');
    if (kept === 'unexportable') unexportable = true;
    else if (kept) pre.add(e.path, KEPT_CLASS[kept]);
    if (e.kind === 'symlink') {
      const now = resolveLink(e.path, e.target, links);
      resolved.set(e.path, now);
      // A link that resolves exactly as it did in the parent is upstream's, not the step's.
      const was = parentLinks.get(e.path);
      if (sameResolution(was === undefined ? null : resolveLink(e.path, was, parentLinks), now)) continue;
      const cls = linkProblem(now, idx, deny);
      if (cls) pre.add(e.path, cls);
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
  const guarded = guardedLinkTargets(i.entries, resolved);
  for (const c of changes) {
    if (c.path === null) return { ok: false, check: 'bad-tar', paths: [], classes: ['not-utf8'] };
    if (c.oldMode === MODE_GITLINK || c.newMode === MODE_GITLINK) post.add(c.path, 'submodule');
    const cls = forbiddenClassFolded(c.path, deny);
    if (cls) post.add(c.path, cls);
    if (parent.kept.has(c.path)) post.add(c.path, `kept-${parent.kept.get(c.path)}`);
    for (const [to, guard] of guarded) if (within(c.path, to)) post.add(c.path, `via-link-${guard}`);
  }
  for (const path of foldCollisions(changes, i.entries, parent)) post.add(path, 'case-collision');
  if (post.any) return post.result('forbidden-path');

  if (i.scope) {
    const out = await checkWriteScope(
      i.scope,
      changes,
      async (c) => newContent.get(c.path as string) ?? i.reader.read(c.newId),
    );
    if (out) return { ok: false, ...out };
  }

  // Step 5: hidden text added to instruction and skill files, and to what their links reach.
  const scope = hiddenTextScope(i.entries, resolved, i.appRoots ?? []);
  const files = new Map<string, Buffer>();
  for (const e of i.entries) if (e.kind === 'file') files.set(e.path, e.content);
  const hidden = new Refusals();
  for (const c of changes) {
    const path = c.path as string;
    if (c.status === 'D' || !scope.covers(path)) continue;
    const after = newContent.get(path) ?? (await i.reader.read(c.newId));
    const before = /^0+$/u.test(c.oldId) || c.oldMode === MODE_GITLINK ? null : await i.reader.read(c.oldId);
    if (findHiddenText(addedLines(before, after)).length > 0) hidden.add(path, 'hidden-text');
  }
  // A link at an instruction path that now points somewhere new makes its target's whole text
  // new instruction text, even when the target itself did not change.
  for (const [linkPath, to] of scope.retargeted(parentLinks)) {
    for (const [path, content] of files) {
      if (!within(path, to)) continue;
      if (findHiddenText(content.toString('utf8')).length > 0) hidden.add(linkPath, 'hidden-text');
    }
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

function linkMap(entries: readonly WorktreeEntry[]): Map<string, string> {
  const m = new Map<string, string>();
  for (const e of entries) if (e.kind === 'symlink') m.set(e.path, e.target);
  return m;
}

function parentLinkMap(parent: ParentView): Map<string, string> {
  const m = new Map<string, string>();
  for (const [path, e] of parent.exportable) if (e.linkTarget !== undefined) m.set(path, e.linkTarget);
  return m;
}

/**
 * Where links that stand at a guardrail path lead (`.claude -> cfg`, `.mcp.json -> conf/m.json`):
 * the harness or forge reads what is there as its own config, so a change there is a change to
 * the guardrail. Upstream's links count too: a link the step left alone still leads there.
 */
function guardedLinkTargets(
  entries: readonly WorktreeEntry[],
  resolved: ReadonlyMap<string, LinkResolution>,
): [string, ForbiddenClass][] {
  const out: [string, ForbiddenClass][] = [];
  for (const e of entries) {
    if (e.kind !== 'symlink') continue;
    const cls = forbiddenClassFolded(e.path, []);
    const r = resolved.get(e.path);
    if (cls && r?.ok) out.push([r.path, cls]);
  }
  return out;
}

/** The refusal class of a link's resolution: escaping, looping, or reaching a guarded path. */
function linkProblem(r: LinkResolution, idx: KeptIndex, deny: readonly string[]): string | null {
  if (!r.ok) return r.problem;
  if (r.path !== '') {
    const cls = forbiddenClassFolded(r.path, deny);
    if (cls) return `symlink-to-${cls}`;
  }
  // Standing on a kept path (a denied folder, a submodule, a kept link) at any point of the walk.
  for (const p of r.via) if (p !== '' && keptCollision(idx, p, true)) return 'symlink-to-kept';
  return null;
}

/** True when `path` is `root` or below it (folded; `''` is the repo root). */
function within(path: string, root: string): boolean {
  if (root === '') return true;
  const p = foldPath(path);
  const r = foldPath(root);
  return p === r || p.startsWith(`${r}/`);
}

interface HiddenTextScope {
  covers(path: string): boolean;
  /** In-scope links whose resolution is new in this step: link path → the path it reaches. */
  retargeted(parentLinks: ReadonlyMap<string, string>): [string, string][];
}

function hiddenTextScope(
  entries: readonly WorktreeEntry[],
  resolved: ReadonlyMap<string, LinkResolution>,
  appRoots: readonly string[],
): HiddenTextScope {
  const reached: [string, string][] = [];
  for (const e of entries) {
    if (e.kind !== 'symlink' || !isHiddenTextScopeFolded(e.path, appRoots)) continue;
    const r = resolved.get(e.path);
    if (r?.ok) reached.push([e.path, r.path]);
  }
  return {
    covers: (path) => isHiddenTextScopeFolded(path, appRoots) || reached.some(([, to]) => within(path, to)),
    retargeted: (parentLinks) =>
      reached.filter(([linkPath]) => {
        const was = parentLinks.get(linkPath);
        const now = resolved.get(linkPath);
        return (
          now === undefined || !sameResolution(was === undefined ? null : resolveLink(linkPath, was, parentLinks), now)
        );
      }),
  };
}

function withAncestors(paths: Iterable<string>): Set<string> {
  const out = new Set<string>();
  for (const p of paths) {
    const segs = p.split('/');
    for (let n = 1; n <= segs.length; n++) out.add(segs.slice(0, n).join('/'));
  }
  return out;
}

function foldGroups(paths: Iterable<string>): Map<string, Set<string>> {
  const groups = new Map<string, Set<string>>();
  for (const p of withAncestors(paths)) {
    const f = foldPath(p);
    const g = groups.get(f) ?? new Set<string>();
    g.add(p);
    groups.set(f, g);
  }
  return groups;
}

/**
 * Changed paths (or their folders) that share a folded name with another path of the new tree,
 * where that pair is new in this step. Upstream's own collisions are left as they are.
 */
function foldCollisions(
  changes: readonly TreeChange[],
  entries: readonly WorktreeEntry[],
  parent: ParentView,
): string[] {
  const now = foldGroups([...entries.filter((e) => e.kind !== 'directory').map((e) => e.path), ...parent.kept.keys()]);
  const before = foldGroups([...parent.exportable.keys(), ...parent.kept.keys()]);
  const out: string[] = [];
  for (const c of changes) {
    if (c.status === 'D' || c.path === null) continue;
    for (const p of withAncestors([c.path])) {
      const group = now.get(foldPath(p));
      if (!group || group.size < 2) continue;
      const old = before.get(foldPath(p));
      if ([...group].some((m) => !old?.has(m))) {
        out.push(c.path);
        break;
      }
    }
  }
  return out;
}

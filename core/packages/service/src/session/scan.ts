// The hand-over check (v0.2 §3.5 step 2, invariant 20): a session head's diff against its merge
// base with the default branch, scanned with v0.1's publish rules (§7 steps 4 and 5), folded as
// publish folds them. Plumbing only, in the mirror, with no working tree: nothing is checked out
// and no attribute, filter or external diff runs. Missing or odd data is a hit, never a pass.
import { findHiddenText, type HandoverCheck, hasHiddenPathCodePoint } from '@asf/api';
import { git } from '@asf/seams';
import { addedLines } from '../publish/export.js';
import { foldPath, forbiddenClassFolded, hasGitSegment, isHiddenTextScopeFolded } from '../publish/fold.js';
import {
  diffTrees,
  lsTree,
  MODE_EXEC,
  MODE_FILE,
  MODE_GITLINK,
  MODE_LINK,
  type TreeChange,
} from '../publish/git-objects.js';
import { resolveLink } from '../publish/links.js';

export type SessionScan = { ok: true; changed: number } | { ok: false; check: HandoverCheck; paths: string[] };

const REGULAR = new Set([MODE_FILE, MODE_EXEC]);
const ABSENT = '000000';

function isZero(id: string): boolean {
  return /^0+$/u.test(id);
}

async function blob(gitDir: string, id: string): Promise<Buffer> {
  return (await git(['cat-file', 'blob', id], { gitDir })).stdoutBuffer;
}

/** The single merge base of two commits; null when they share no history. */
export async function mergeBase(gitDir: string, a: string, b: string): Promise<string | null> {
  const r = await git(['merge-base', a, b], { gitDir, check: false });
  const out = r.stdout.trim();
  return r.code === 0 && /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/u.test(out) ? out : null;
}

export async function commitInMirror(gitDir: string, commit: string): Promise<boolean> {
  return (await git(['cat-file', '-e', `${commit}^{commit}`], { gitDir, check: false })).code === 0;
}

/** True when `path` is `root` or below it, folded (`''` is the repo root). */
function within(path: string, root: string): boolean {
  if (root === '') return true;
  const p = foldPath(path);
  const r = foldPath(root);
  return p === r || p.startsWith(`${r}/`);
}

class Hits {
  private readonly set = new Set<string>();
  add(path: string): void {
    this.set.add(path);
  }
  get any(): boolean {
    return this.set.size > 0;
  }
  list(): string[] {
    return [...this.set].sort();
  }
}

/**
 * Scans `head` against `base` (the merge base). Forbidden first (denied, harness config,
 * `.factory`, `.github`, `CODEOWNERS`, `.gitmodules`, nested `.git`, gitlinks, and changed links
 * that escape, loop or reach one of those), then hidden text added to instruction and skill
 * files or to what an instruction-scope link at the head reaches. Throws when git cannot read it
 * (the caller refuses as `unreadable`).
 */
export async function scanSessionDiff(
  gitDir: string,
  base: string,
  head: string,
  deny: readonly string[],
  /** The repo's app roots (`appRootsOf`): each one's `context/**` is scanned too. */
  appRoots: readonly string[] = [],
): Promise<SessionScan> {
  // Review m2: the App publishes the history, not only the net diff (invariant 9).
  const history = await scanSessionHistory(gitDir, base, head, deny);
  if (history !== null) return history;
  const changes = await diffTrees(gitDir, base, head);
  const unreadable = changes.filter((c) => c.path === null);
  if (unreadable.length > 0) return { ok: false, check: 'unreadable', paths: [] };
  const changed = changes as (TreeChange & { path: string })[];

  const tree = await lsTree(gitDir, head);
  if (tree.some((e) => e.path === null)) return { ok: false, check: 'unreadable', paths: [] };
  const entries = new Map(tree.map((e) => [e.path as string, e]));
  const links = new Map<string, string>();
  for (const [path, e] of entries)
    if (e.mode === MODE_LINK) links.set(path, (await blob(gitDir, e.id)).toString('utf8'));

  // §7 step 4.
  const forbidden = new Hits();
  for (const c of changed) {
    if (c.oldMode === MODE_GITLINK || c.newMode === MODE_GITLINK) forbidden.add(c.path);
    if (forbiddenClassFolded(c.path, deny) !== null || hasGitSegment(c.path)) forbidden.add(c.path);
    if (c.newMode === MODE_LINK) {
      const r = resolveLink(c.path, links.get(c.path) ?? '/', links);
      if (!r.ok) forbidden.add(c.path);
      else if (r.via.some((p) => p !== '' && (forbiddenClassFolded(p, deny) !== null || hasGitSegment(p))))
        forbidden.add(c.path);
    }
  }
  if (forbidden.any) return { ok: false, check: 'forbidden-path', paths: forbidden.list() };

  // §7 step 5. The scope: instruction and skill paths, and whatever an in-scope link reaches.
  const reached: string[] = [];
  const hidden = new Hits();
  for (const [path, target] of links) {
    if (!isHiddenTextScopeFolded(path, appRoots)) continue;
    const r = resolveLink(path, target, links);
    if (!r.ok) {
      hidden.add(path);
      continue;
    }
    reached.push(r.path);
    // A link at an instruction path that is new or retargeted makes its target's whole text new.
    const c = changed.find((x) => x.path === path);
    if (c && c.newMode === MODE_LINK) {
      const target = entries.get(r.path);
      if (!target || !REGULAR.has(target.mode)) hidden.add(path);
      else if (findHiddenText((await blob(gitDir, target.id)).toString('utf8')).length > 0) hidden.add(path);
    }
  }
  const inScope = (p: string) => isHiddenTextScopeFolded(p, appRoots) || reached.some((root) => within(p, root));
  for (const c of changed) {
    if (hasHiddenPathCodePoint(c.path)) {
      hidden.add(c.path);
      continue;
    }
    if (c.newMode === ABSENT || isZero(c.newId) || !inScope(c.path)) continue;
    if (!REGULAR.has(c.newMode)) continue; // links are handled above; gitlinks were refused
    const after = await blob(gitDir, c.newId);
    const before = REGULAR.has(c.oldMode) && !isZero(c.oldId) ? await blob(gitDir, c.oldId) : null;
    if (findHiddenText(addedLines(before, after)).length > 0) hidden.add(c.path);
  }
  if (hidden.any) return { ok: false, check: 'hidden-text', paths: hidden.list() };
  return { ok: true, changed: changed.length };
}

/** The most commits a hand-over publishes; a longer range refuses (`unreadable`): squash it first. */
export const MAX_HANDOVER_COMMITS = 1000;
/** Git's empty tree: what a root commit in the range is diffed against. */
const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';

/** A forbidden path of §7 step 4 (no link resolution: links are judged at the head). */
function forbiddenChange(c: TreeChange & { path: string }, deny: readonly string[]): boolean {
  return (
    c.oldMode === MODE_GITLINK ||
    c.newMode === MODE_GITLINK ||
    forbiddenClassFolded(c.path, deny) !== null ||
    hasGitSegment(c.path)
  );
}

/**
 * Review m2: every commit in `base..head` against its parents, for §7 step 4's forbidden paths. A
 * commit that adds a workflow and a later one that removes it leaves a clean net diff, but the App
 * would still publish that history. A merge commit hits only on a path it changed against every
 * parent (its own change); what a parent brought in is either scanned as its own commit in the
 * range or already on the default branch. Null when the history is clean.
 */
async function scanSessionHistory(
  gitDir: string,
  base: string,
  head: string,
  deny: readonly string[],
): Promise<SessionScan | null> {
  const r = await git(['rev-list', '--parents', `--max-count=${MAX_HANDOVER_COMMITS + 1}`, `${base}..${head}`], {
    gitDir,
  });
  const lines = r.stdout.split('\n').filter((l) => l !== '');
  if (lines.length > MAX_HANDOVER_COMMITS) return { ok: false, check: 'unreadable', paths: [] };
  const hits = new Hits();
  for (const line of lines) {
    const [commit, ...parents] = line.split(' ') as [string, ...string[]];
    const sides = parents.length === 0 ? [EMPTY_TREE] : parents;
    const perParent: Set<string>[] = [];
    for (const parent of sides) {
      const changes = await diffTrees(gitDir, parent, commit);
      if (changes.some((c) => c.path === null)) return { ok: false, check: 'unreadable', paths: [] };
      perParent.push(
        new Set(
          (changes as (TreeChange & { path: string })[]).filter((c) => forbiddenChange(c, deny)).map((c) => c.path),
        ),
      );
    }
    const [first, ...rest] = perParent;
    const own = [...(first ?? [])].filter((p) => rest.every((set) => set.has(p)));
    for (const p of own) hits.add(p);
  }
  return hits.any ? { ok: false, check: 'forbidden-path', paths: hits.list() } : null;
}

// Which files of the tree under measurement may change a count without changing code, and what
// to do with them. Pure: it works on `git ls-tree` listings (path -> mode and object id).
//
// - **Stripped** (removed from every tree before any tool runs): the tools' own config files at
//   any depth and the ratchet's config folder. The tools get the merge base's config by explicit
//   path, so a nested or edited config in the head can move nothing ("discovery off", code
//   health §1), whether or not the tool can switch its discovery off.
// - **Protected** (in the head, replaced by the merge base's version, or removed when the merge
//   base has none): ignore files and manifests, which tools read to choose files and settings
//   (`.gitignore`, a tool's ignore file, `package.json`). So a head cannot hide files from the
//   count (plan-v0.5 3.4 step 2: "the ignore files from the merge base").

/** A `git ls-tree -r` entry. */
export interface TreeEntry {
  mode: string;
  oid: string;
}
export type Tree = ReadonlyMap<string, TreeEntry>;

export const STRIPPED_NAMES = ['biome.json', 'biome.jsonc', '.biome.json', '.biome.jsonc', '.jscpd.json'] as const;
export const STRIPPED_PREFIX = '.github/code-health/';

export const PROTECTED_NAMES = [
  '.gitignore',
  '.ignore',
  '.gitattributes',
  '.eslintignore',
  '.prettierignore',
  '.jscpdignore',
  '.editorconfig',
  'package.json',
] as const;

const SYMLINK = '120000';
const GITLINK = '160000';

function basename(path: string): string {
  const i = path.lastIndexOf('/');
  return i < 0 ? path : path.slice(i + 1);
}

export function isStripped(path: string): boolean {
  return path.startsWith(STRIPPED_PREFIX) || (STRIPPED_NAMES as readonly string[]).includes(basename(path));
}

export function isProtected(path: string): boolean {
  return !isStripped(path) && (PROTECTED_NAMES as readonly string[]).includes(basename(path));
}

/** Paths to delete from a tree before measuring it. */
export function strippedPaths(tree: Tree): string[] {
  return [...tree.entries()]
    .filter(([p, e]) => e.mode !== GITLINK && isStripped(p))
    .map(([p]) => p)
    .sort();
}

export interface OverlayPlan {
  /** Protected paths to check out from the merge base into the head tree. */
  restore: string[];
  /** Protected paths only the head has: deleted from the head tree. */
  remove: string[];
  /**
   * Restore paths whose parent is not a folder in the head (a file or symlink stands there).
   * Writing them could leave the tree; the ratchet is red instead.
   */
  unsafe: string[];
}

function ancestors(path: string): string[] {
  const segs = path.split('/');
  const out: string[] = [];
  for (let i = 1; i < segs.length; i++) out.push(segs.slice(0, i).join('/'));
  return out;
}

/** How to give the head tree the merge base's protected files. Empty when the head changed none. */
export function overlayPlan(base: Tree, head: Tree): OverlayPlan {
  const restore: string[] = [];
  const remove: string[] = [];
  const unsafe: string[] = [];
  for (const [path, b] of base) {
    if (b.mode === GITLINK || !isProtected(path)) continue;
    const h = head.get(path);
    if (h && h.mode === b.mode && h.oid === b.oid) continue;
    if (ancestors(path).some((a) => head.has(a))) unsafe.push(path);
    else restore.push(path);
  }
  for (const [path, h] of head) {
    if (h.mode === GITLINK || !isProtected(path) || base.has(path)) continue;
    remove.push(path);
  }
  return { restore: restore.sort(), remove: remove.sort(), unsafe: unsafe.sort() };
}

export function overlayChanges(plan: OverlayPlan): boolean {
  return plan.restore.length + plan.remove.length + plan.unsafe.length > 0;
}

/** True for a symlink entry: never read as a source file. */
export function isSymlink(e: TreeEntry): boolean {
  return e.mode === SYMLINK;
}

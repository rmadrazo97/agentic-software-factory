// plan-ofs WP6b (§9): `Forge.readProtectedTree`'s plumbing, shared by every forge. Lists one folder
// of a commit with `git ls-tree -r` over its tree object (never a working tree; a path is never
// followed on disk) and reads each regular file by object id. A symbolic link (120000) or a
// submodule (160000) anywhere under the folder refuses the read: profile 1 reads no link (A0).
import { git, revParse } from './git.js';

/** One file of a protected tree: its path relative to the prefix, git's mode and its bytes. */
export interface ProtectedTreeEntry {
  readonly path: string;
  readonly mode: string;
  readonly bytes: Buffer;
}

export interface ProtectedTree {
  /** The commit the tree was read at. */
  readonly commit: string;
  /** Every regular file under the prefix, in git's order. */
  readonly entries: readonly ProtectedTreeEntry[];
}

/** Bounds on one read (the tree is hostile data until it validates; A0's own limits are lower). */
export const PROTECTED_TREE_LIMITS = { maxEntries: 2000, maxBytes: 8 * 1024 * 1024 } as const;

/** Why a protected tree was not read: a link or submodule, too large, or a malformed listing. */
export class ProtectedTreeRefused extends Error {
  override readonly name = 'ProtectedTreeRefused';
  constructor(
    readonly code: 'symlink' | 'gitlink' | 'too-large' | 'invalid',
    message: string,
  ) {
    super(message);
  }
}

const FILE_MODES = new Set(['100644', '100755']);

/** A folder prefix: `''` (the root) or safe segments ending in `/` (`.factory/`). */
export function isTreePrefix(prefix: string): boolean {
  if (prefix === '') return true;
  if (!prefix.endsWith('/') || prefix.startsWith('/') || prefix.includes('\0') || prefix.includes('\\')) return false;
  return prefix
    .slice(0, -1)
    .split('/')
    .every((s) => s !== '' && s !== '.' && s !== '..');
}

/**
 * The files under `prefix` at `commit` in `gitDir`. A missing folder is an empty tree. Throws
 * `ProtectedTreeRefused` for a link, a submodule or a read past the limits.
 */
export async function readTreeAt(gitDir: string, commit: string, prefix: string): Promise<ProtectedTreeEntry[]> {
  if (!isTreePrefix(prefix)) throw new ProtectedTreeRefused('invalid', 'not a folder prefix');
  if ((await revParse(gitDir, commit)) !== commit) throw new ProtectedTreeRefused('invalid', 'commit not readable');
  let treeish = commit;
  if (prefix !== '') {
    const spec = `${commit}:${prefix.slice(0, -1)}`;
    const kind = await git(['cat-file', '-t', spec], { gitDir, check: false });
    if (kind.code !== 0) return [];
    const k = kind.stdout.trim();
    if (k === 'blob') throw new ProtectedTreeRefused('invalid', 'the prefix is a file');
    if (k !== 'tree') throw new ProtectedTreeRefused('gitlink', 'the prefix is not a folder');
    // A link at the prefix itself lists as a blob of mode 120000 in its parent: check the parent.
    const id = await git(['rev-parse', '--verify', '--quiet', spec], { gitDir, check: false });
    treeish = id.stdout.trim();
    if (id.code !== 0 || treeish === '') throw new ProtectedTreeRefused('invalid', 'the prefix is not readable');
  }
  const listed = await git(['ls-tree', '-r', '-l', '-z', '--full-tree', treeish], { gitDir, check: false });
  if (listed.code !== 0) throw new ProtectedTreeRefused('invalid', 'the folder is not readable');
  const rows: { mode: string; sha: string; size: number; path: string }[] = [];
  for (const rec of listed.stdoutBuffer.toString('utf8').split('\0')) {
    if (rec === '') continue;
    const tab = rec.indexOf('\t');
    if (tab < 0) throw new ProtectedTreeRefused('invalid', 'malformed listing');
    const [mode, type, sha, size] = rec.slice(0, tab).trim().split(/ +/);
    const path = rec.slice(tab + 1);
    if (!mode || !type || !sha || size === undefined || path === '') {
      throw new ProtectedTreeRefused('invalid', 'malformed listing');
    }
    if (mode === '120000') throw new ProtectedTreeRefused('symlink', 'a symbolic link is under the folder');
    if (mode === '160000' || type === 'commit')
      throw new ProtectedTreeRefused('gitlink', 'a submodule is under the folder');
    if (type !== 'blob' || !FILE_MODES.has(mode) || !/^\d+$/.test(size)) {
      throw new ProtectedTreeRefused('invalid', 'an entry is not a regular file');
    }
    rows.push({ mode, sha, size: Number(size), path });
  }
  if (rows.length > PROTECTED_TREE_LIMITS.maxEntries) throw new ProtectedTreeRefused('too-large', 'too many files');
  if (rows.reduce((n, r) => n + r.size, 0) > PROTECTED_TREE_LIMITS.maxBytes) {
    throw new ProtectedTreeRefused('too-large', 'too many bytes');
  }
  const out: ProtectedTreeEntry[] = [];
  for (const r of rows) {
    const blob = await git(['cat-file', 'blob', r.sha], { gitDir, check: false });
    if (blob.code !== 0 || blob.stdoutBuffer.length !== r.size) {
      throw new ProtectedTreeRefused('invalid', 'a file is not readable');
    }
    out.push({ path: r.path, mode: r.mode, bytes: blob.stdoutBuffer });
  }
  return out;
}

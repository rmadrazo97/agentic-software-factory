// Reads a locked pack's tree from a bare mirror with git plumbing only (plan-v0.3 §3.5): the
// listing every entry is hashed from, and the bytes of the files `loadPack` may read. Nothing in
// the tree is checked out, imported, built or executed; blobs are read by object id, so a symlink
// or a path is never followed on disk.
import { isPackPath, PACK_READ_PATHS, type PackTreeEntry } from '@asf/api';
import { git, revParse } from '@asf/seams';
import { PackRefused } from '../context.js';

/** A full git object id (SHA-1 or SHA-256). A lock naming anything else is never fetched. */
export const OBJECT_ID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

/** Bounds on what is read for `loadPack` (the pack is hostile data until its hash matches). */
export interface PackTreeLimits {
  /** Entries in the whole tree. */
  maxEntries: number;
  /** Files under `PACK_READ_PATHS`. */
  maxReadFiles: number;
  /** Bytes of those files, summed. */
  maxReadBytes: number;
}

export const DEFAULT_PACK_TREE_LIMITS: PackTreeLimits = {
  maxEntries: 20_000,
  maxReadFiles: 500,
  maxReadBytes: 4 * 1024 * 1024,
};

export interface PackTree {
  /** Every entry of the tree (`git ls-tree -r`), in git's order: what the content hash covers. */
  readonly entries: readonly PackTreeEntry[];
  /** The regular files under `PACK_READ_PATHS`, by path. */
  readonly files: ReadonlyMap<string, Buffer>;
}

/** Regular files only: a symlink (`120000`) or a submodule (`160000`) is never read. */
const FILE_MODES = new Set(['100644', '100755']);

/** Whether `loadPack` may read `path` (`pack.yaml`, or anything under `agents/`, `skills/`, `kit/`). */
export function isPackReadPath(path: string): boolean {
  return PACK_READ_PATHS.some((p) => (p.endsWith('/') ? path.startsWith(p) : path === p));
}

interface ListedEntry extends PackTreeEntry {
  readonly type: string;
  readonly size: number | null;
}

function parseListing(raw: Buffer): ListedEntry[] {
  const out: ListedEntry[] = [];
  for (const rec of raw.toString('utf8').split('\0')) {
    if (rec === '') continue;
    const tab = rec.indexOf('\t');
    if (tab < 0) throw new PackRefused('invalid');
    const [mode, type, blobSha, size] = rec.slice(0, tab).trim().split(/ +/);
    const path = rec.slice(tab + 1);
    if (!mode || !type || !blobSha || size === undefined || path === '') throw new PackRefused('invalid');
    out.push({ mode, type, blobSha, path, size: size === '-' ? null : Number(size) });
  }
  return out;
}

/**
 * The tree of `commit` in `gitDir`. Refuses `fetch` when the mirror does not hold exactly that
 * commit (a moved or dropped tag, a ref name or a tag object in the lock), `invalid` when the
 * tree breaks a limit or has a symlink or submodule where `loadPack` reads.
 */
export async function readPackTree(
  gitDir: string,
  commit: string,
  limits: PackTreeLimits = DEFAULT_PACK_TREE_LIMITS,
  /**
   * AU-11: the pack's folder inside the repo (the lock's `path`); absent: the repo root. Its tree
   * is listed by object, so a link along the path is never followed: git resolves `commit:path`
   * through tree objects only, and a path that is not a folder is refused.
   */
  path?: string,
  /**
   * plan-ofs WP6b: which files to read (default: `loadPack`'s `PACK_READ_PATHS`, as before). The
   * upstream re-verification reads the pack's `ofs/` and `x-asf/` output instead.
   */
  readPath: (path: string) => boolean = isPackReadPath,
): Promise<PackTree> {
  if (!OBJECT_ID.test(commit)) throw new PackRefused('fetch');
  if (path !== undefined && !isPackPath(path)) throw new PackRefused('invalid');
  let found: string | null;
  try {
    found = await revParse(gitDir, commit);
  } catch {
    throw new PackRefused('fetch');
  }
  if (found !== commit) throw new PackRefused('fetch');

  let treeish = commit;
  if (path !== undefined) {
    // AU-11: the subtree's own object id; anything but a tree (a file, a link, nothing) refuses.
    const kind = await git(['cat-file', '-t', `${commit}:${path}`], { gitDir, check: false });
    if (kind.code !== 0) throw new PackRefused('fetch');
    if (kind.stdoutBuffer.toString('utf8').trim() !== 'tree') throw new PackRefused('invalid');
    const id = await git(['rev-parse', '--verify', '--quiet', `${commit}:${path}`], { gitDir, check: false });
    treeish = id.stdoutBuffer.toString('utf8').trim();
    if (id.code !== 0 || !OBJECT_ID.test(treeish)) throw new PackRefused('fetch');
  }
  const listed = await git(['ls-tree', '-r', '-l', '-z', '--full-tree', treeish], { gitDir, check: false });
  if (listed.code !== 0) throw new PackRefused('fetch');
  const entries = parseListing(listed.stdoutBuffer);
  if (entries.length > limits.maxEntries) throw new PackRefused('invalid');

  const read = entries.filter((e) => readPath(e.path));
  if (read.length > limits.maxReadFiles) throw new PackRefused('invalid');
  let total = 0;
  for (const e of read) {
    if (e.type !== 'blob' || !FILE_MODES.has(e.mode) || e.size === null || !Number.isSafeInteger(e.size)) {
      throw new PackRefused('invalid');
    }
    total += e.size;
  }
  if (total > limits.maxReadBytes) throw new PackRefused('invalid');

  const files = new Map<string, Buffer>();
  for (const e of read) {
    const blob = await git(['cat-file', 'blob', e.blobSha], { gitDir, check: false });
    if (blob.code !== 0 || blob.stdoutBuffer.length !== e.size) throw new PackRefused('fetch');
    files.set(e.path, blob.stdoutBuffer);
  }
  return {
    entries: entries.map(({ mode, path, blobSha }) => ({ mode, path, blobSha })),
    files,
  };
}

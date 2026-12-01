// A pack's content hash (plan-v0.3 §3.5, invariant 24): `sha256:<hex>` over the tree's entries,
// sorted by path (bytewise, as git sorts), one `<mode> <path> <blob-sha>\n` line each. The same
// function serves `factory install` and the service's apply, so the two cannot disagree.
//
// Only regular files are hashed. A symlink or submodule entry is refused (thrown): a checkout
// could follow a link out of the pack, and a submodule's content is not in the tree.
import { createHash } from 'node:crypto';
import type { PackTreeEntry } from '@asf/api';

/** Regular file modes (`git ls-tree -r`). */
export const PACK_FILE_MODES = ['100644', '100755'] as const;

const BLOB_SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

/** The entries cannot be hashed (fail closed: nothing is applied or locked). */
export class PackTreeError extends Error {
  override readonly name = 'PackTreeError';
}

function checkPath(path: string): void {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what is refused.
  const bad = path.length === 0 || path.startsWith('/') || /[\u0000-\u001f\u007f\\]/.test(path);
  if (bad || path.split('/').some((s) => s === '' || s === '.' || s === '..')) {
    throw new PackTreeError(`pack tree: unsafe path ${JSON.stringify(path.slice(0, 80))}`);
  }
}

export function treeHash(entries: readonly PackTreeEntry[]): string {
  const seen = new Set<string>();
  for (const e of entries) {
    checkPath(e.path);
    if (!(PACK_FILE_MODES as readonly string[]).includes(e.mode)) {
      throw new PackTreeError(`pack tree: ${e.path} has mode ${e.mode}; only regular files are allowed`);
    }
    if (!BLOB_SHA.test(e.blobSha)) throw new PackTreeError(`pack tree: ${e.path} has no valid blob SHA`);
    if (seen.has(e.path)) throw new PackTreeError(`pack tree: ${e.path} is listed twice`);
    seen.add(e.path);
  }
  const sorted = [...entries].sort((a, b) => Buffer.compare(Buffer.from(a.path, 'utf8'), Buffer.from(b.path, 'utf8')));
  const hash = createHash('sha256');
  for (const e of sorted) hash.update(`${e.mode} ${e.path} ${e.blobSha}\n`, 'utf8');
  return `sha256:${hash.digest('hex')}`;
}

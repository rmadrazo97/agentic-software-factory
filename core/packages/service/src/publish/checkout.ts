// The checkout tar (§3 step 3): the app at a commit minus `dataBoundaries.deny`, read from the
// mirror with plumbing. Submodules, nested `.git` entries, symlinks leaving the tree and
// unexportable paths are left out too; export keeps every one of them from the parent.
//
// v0.2 §3.3, the protected overlay (invariant 5 extended): a session review checks out a head the
// person pushed, whose `.claude/**` or `.mcp.json` could steer the verify step. With an overlay,
// every path the overlay globs match (raw or folded) is dropped from `commit`'s view and the
// protected head's matching paths are added instead: delete, then add, so a harness-config file
// the protected head lacks is absent.
import type { Readable } from 'node:stream';
import { matchAny } from '@asf/api';
import tar from 'tar-stream';
import { matchAnyFolded } from './fold.js';
import { BlobReader, commitExists, MODE_EXEC, MODE_LINK } from './git-objects.js';
import { classifyParent, type ExportableEntry, type PathExclusion } from './parent.js';

export class CheckoutError extends Error {
  override readonly name = 'CheckoutError';
  constructor(readonly code: 'commit-missing' | 'overlay-conflict') {
    super(`checkout refused: ${code}`);
  }
}

/** Paths under `globs` come from `commit` (the protected head) instead of the checked-out commit. */
export interface CheckoutOverlay {
  commit: string;
  globs: readonly string[];
}

const SHA_RE = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/u;

/** A tar stream of the exportable part of `commit`. Entries are sorted by path. */
export async function checkoutTar(
  gitDir: string,
  commit: string,
  deny: readonly string[],
  overlay?: CheckoutOverlay,
  /** v1.x MAP: the run's app view (`mounts.ts` `appExclusion`); absent or null: every path. */
  exclude?: PathExclusion | null,
): Promise<Readable> {
  if (!(await isCommit(gitDir, commit))) throw new CheckoutError('commit-missing');
  if (overlay && !(await isCommit(gitDir, overlay.commit))) throw new CheckoutError('commit-missing');
  const reader = new BlobReader(gitDir);
  let exportable: Map<string, ExportableEntry>;
  try {
    exportable = (await classifyParent(gitDir, commit, deny, reader, exclude)).exportable;
    if (overlay) {
      const prot = (await classifyParent(gitDir, overlay.commit, deny, reader, exclude)).exportable;
      exportable = overlayEntries(exportable, prot, overlay.globs);
    }
  } catch (err) {
    reader.close();
    throw err;
  }
  const pack = tar.pack();
  const paths = [...exportable.keys()].sort();
  (async () => {
    try {
      for (const path of paths) {
        const e = exportable.get(path);
        if (!e) continue;
        if (e.mode === MODE_LINK) {
          await entry(pack, { name: path, type: 'symlink', linkname: e.linkTarget ?? '' });
        } else {
          const content = await reader.read(e.id);
          await entry(pack, { name: path, type: 'file', mode: e.mode === MODE_EXEC ? 0o755 : 0o644 }, content);
        }
      }
      pack.finalize();
    } finally {
      reader.close();
    }
  })().catch((err: unknown) => pack.destroy(err instanceof Error ? err : new Error('checkout failed')));
  return pack as unknown as Readable;
}

async function isCommit(gitDir: string, commit: string): Promise<boolean> {
  return SHA_RE.test(commit) && (await commitExists(gitDir, commit));
}

/**
 * `base` without every path the globs match, plus `protectedView`'s paths they match. Folded
 * matching on the drop side too, so `.Claude/settings.json` cannot stay beside the protected
 * `.claude/settings.json`. A path that would sit below a kept file or link (or above one) is a
 * conflict: the checkout is refused rather than built with a guess.
 */
export function overlayEntries(
  base: ReadonlyMap<string, ExportableEntry>,
  protectedView: ReadonlyMap<string, ExportableEntry>,
  globs: readonly string[],
): Map<string, ExportableEntry> {
  const covered = (path: string): boolean => matchAny(globs, path) || matchAnyFolded(globs, path);
  const out = new Map<string, ExportableEntry>();
  for (const [path, e] of base) if (!covered(path)) out.set(path, e);
  for (const [path, e] of protectedView) if (covered(path)) out.set(path, e);
  for (const path of out.keys()) {
    const segs = path.split('/');
    for (let i = 1; i < segs.length; i++) {
      if (out.has(segs.slice(0, i).join('/'))) throw new CheckoutError('overlay-conflict');
    }
  }
  return out;
}

function entry(pack: tar.Pack, header: Parameters<tar.Pack['entry']>[0], content?: Buffer): Promise<void> {
  return new Promise((resolve, reject) => {
    const cb = (err?: Error | null): void => (err ? reject(err) : resolve());
    if (content) pack.entry(header, content, cb);
    else pack.entry(header, cb);
  });
}

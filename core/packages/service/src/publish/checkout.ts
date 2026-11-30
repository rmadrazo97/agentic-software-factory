// The checkout tar (§3 step 3): the app at a commit minus `dataBoundaries.deny`, read from the
// mirror with plumbing. Submodules, nested `.git` entries, symlinks leaving the tree and
// unexportable paths are left out too; export keeps every one of them from the parent.
import type { Readable } from 'node:stream';
import tar from 'tar-stream';
import { BlobReader, commitExists, MODE_EXEC, MODE_LINK } from './git-objects.js';
import { classifyParent } from './parent.js';

export class CheckoutError extends Error {
  override readonly name = 'CheckoutError';
  constructor(readonly code: 'commit-missing') {
    super(`checkout refused: ${code}`);
  }
}

/** A tar stream of the exportable part of `commit`. Entries are sorted by path. */
export async function checkoutTar(gitDir: string, commit: string, deny: readonly string[]): Promise<Readable> {
  if (!/^[0-9a-f]{40}(?:[0-9a-f]{24})?$/u.test(commit) || !(await commitExists(gitDir, commit))) {
    throw new CheckoutError('commit-missing');
  }
  const reader = new BlobReader(gitDir);
  let view: Awaited<ReturnType<typeof classifyParent>>;
  try {
    view = await classifyParent(gitDir, commit, deny, reader);
  } catch (err) {
    reader.close();
    throw err;
  }
  const pack = tar.pack();
  const paths = [...view.exportable.keys()].sort();
  (async () => {
    try {
      for (const path of paths) {
        const e = view.exportable.get(path);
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

function entry(pack: tar.Pack, header: Parameters<tar.Pack['entry']>[0], content?: Buffer): Promise<void> {
  return new Promise((resolve, reject) => {
    const cb = (err?: Error | null): void => (err ? reject(err) : resolve());
    if (content) pack.entry(header, content, cb);
    else pack.entry(header, cb);
  });
}

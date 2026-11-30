// Small tar helpers for tests, fakes and contract suites. Not a hardened parser: the publish
// step (WP-13) has its own strict reader that refuses hostile entries.
import type { Readable } from 'node:stream';
import tar from 'tar-stream';

export type TarEntry =
  | { path: string; type: 'file'; content: Buffer; mode?: number }
  | { path: string; type: 'symlink'; linkTarget: string }
  | { path: string; type: 'directory'; mode?: number }
  | { path: string; type: 'other'; tarType: string };

/** A tar stream of `entries`, in order. */
export function tarFromEntries(entries: readonly TarEntry[]): Readable {
  const pack = tar.pack();
  (async () => {
    for (const e of entries) {
      await new Promise<void>((resolve, reject) => {
        const cb = (err?: Error | null) => (err ? reject(err) : resolve());
        if (e.type === 'file') pack.entry({ name: e.path, mode: e.mode ?? 0o644 }, e.content, cb);
        else if (e.type === 'symlink') pack.entry({ name: e.path, type: 'symlink', linkname: e.linkTarget }, cb);
        else if (e.type === 'directory') pack.entry({ name: e.path, type: 'directory', mode: e.mode ?? 0o755 }, cb);
        else reject(new Error(`cannot pack ${e.tarType}`));
      });
    }
    pack.finalize();
  })().catch((err: unknown) => pack.destroy(err as Error));
  return pack as unknown as Readable;
}

/** A tar stream of plain files, `path → content`. */
export function tarFromFiles(files: Record<string, string | Buffer>): Readable {
  return tarFromEntries(
    Object.entries(files).map(([path, c]) => ({
      path,
      type: 'file' as const,
      content: Buffer.isBuffer(c) ? c : Buffer.from(c),
    })),
  );
}

/** Reads a whole tar stream into entries. Paths lose a leading `./` and a trailing `/`. */
export async function readTar(stream: Readable): Promise<TarEntry[]> {
  const extract = tar.extract();
  const out: TarEntry[] = [];
  const done = new Promise<void>((resolve, reject) => {
    extract.on('entry', (header, body, next) => {
      const chunks: Buffer[] = [];
      body.on('data', (c: unknown) => {
        chunks.push(c as Buffer);
      });
      body.on('end', () => {
        const path = header.name.replace(/^\.\//, '').replace(/\/$/, '');
        if (path === '' || path === '.') {
          next();
          return;
        }
        if (header.type === 'file' || header.type === 'contiguous-file') {
          out.push({ path, type: 'file', content: Buffer.concat(chunks), mode: header.mode ?? 0o644 });
        } else if (header.type === 'symlink') {
          out.push({ path, type: 'symlink', linkTarget: header.linkname ?? '' });
        } else if (header.type === 'directory') {
          out.push({ path, type: 'directory', mode: header.mode ?? 0o755 });
        } else {
          out.push({ path, type: 'other', tarType: String(header.type) });
        }
        next();
      });
      body.on('error', reject);
    });
    extract.on('finish', resolve);
    extract.on('error', reject);
    stream.on('error', reject);
  });
  stream.pipe(extract);
  await done;
  return out;
}

/** Collects a stream into a buffer (for tests). */
export async function streamToBuffer(s: Readable): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const c of s) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c as string));
  return Buffer.concat(chunks);
}

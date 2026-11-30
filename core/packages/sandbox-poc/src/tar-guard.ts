// Re-packs a tar stream for `put`, refusing what must not reach the sandbox: absolute or escaping
// paths, `.git` (the runner makes its own), hard links, devices, FIFOs. Owners and special mode
// bits are dropped. The runner's tar runs as the run user regardless (defence in depth).
import type { Readable } from 'node:stream';
import { SandboxError } from '@asf/seams';
import tar from 'tar-stream';

type HeaderArgument = Partial<tar.Header> & { name: string };
/** One entry's body as `extract` yields it (tar-stream does not export the type). */
type EntryStream = tar.Extract extends AsyncIterable<infer S> ? S : never;

/** Why an entry is refused, or null. `name` is the raw tar name. */
export function refuseEntry(name: string, type: string | null | undefined): string | null {
  if (!['file', 'contiguous-file', 'directory', 'symlink'].includes(type ?? 'file')) {
    return `entry type ${String(type)} is not allowed`;
  }
  const path = cleanName(name);
  if (path === null) return 'unsafe path';
  if (path.split('/').includes('.git')) return 'a .git path is not allowed';
  return null;
}

/** `./a/b/` → `a/b`; null when absolute, empty, escaping, or holding `.`, `..`, `\` or NUL. */
export function cleanName(name: string): string | null {
  const p = name.replace(/^\.\//, '').replace(/\/$/, '');
  if (p.length === 0 || p.startsWith('/') || p.includes('\\') || p.includes('\0')) return null;
  const segs = p.split('/');
  if (segs.some((s) => s === '' || s === '.' || s === '..')) return null;
  return p;
}

/** A validated copy of `src`. The returned stream errors with `SandboxError('bad-tar')` on a refused entry. */
export function guardTar(src: Readable): Readable {
  const extract = tar.extract();
  const pack = tar.pack();
  src.on('error', (e: Error) => extract.destroy(e));
  src.pipe(extract as unknown as NodeJS.WritableStream);
  const add = (header: HeaderArgument, body?: EntryStream) =>
    new Promise<void>((resolve, reject) => {
      const done = (err?: Error | null) => (err ? reject(err) : resolve());
      if (body) body.pipe(pack.entry(header, done));
      else pack.entry(header, done);
    });
  (async () => {
    for await (const entry of extract) {
      const h = entry.header;
      const problem = refuseEntry(h.name, h.type);
      const name = cleanName(h.name);
      if (problem !== null || name === null) {
        entry.resume();
        throw new SandboxError('bad-tar', `refused tar entry: ${problem ?? 'unsafe path'}`);
      }
      const mode = (h.mode ?? 0o644) & 0o777;
      if (h.type === 'directory') {
        entry.resume();
        await add({ name, type: 'directory', mode: mode | 0o700 });
      } else if (h.type === 'symlink') {
        entry.resume();
        await add({ name, type: 'symlink', linkname: h.linkname ?? '' });
      } else {
        await add({ name, type: 'file', mode, size: h.size ?? 0 }, entry);
      }
    }
    pack.finalize();
  })().catch((err: unknown) => {
    extract.destroy(null);
    pack.destroy(err instanceof SandboxError ? err : new SandboxError('bad-tar', 'unreadable tar'));
  });
  return pack as unknown as Readable;
}

// The strict worktree-tar reader (§7 step 2, invariant 11). The tar comes from the sandbox and
// is hostile data: it is read as bytes into memory, never extracted onto the host. Refused:
// absolute paths, `.`/`..`/empty segments, backslashes, control characters, paths that are not
// valid UTF-8, hard links, devices, FIFOs, unknown entry types, symlinks whose target leaves the
// tree, entries below a symlink, duplicates, a missing end-of-archive marker, and anything over
// the size caps. A symlink is kept as a link (its target becomes the blob).
import { posix } from 'node:path';
import type { Readable } from 'node:stream';
import tar from 'tar-stream';

export interface TarLimits {
  /** Entries of any kind. */
  maxEntries: number;
  /** One file's content. */
  maxFileBytes: number;
  /** Sum of every file's content. */
  maxTotalBytes: number;
  /** A path or a symlink target, in UTF-8 bytes. */
  maxPathBytes: number;
}

export const DEFAULT_TAR_LIMITS: TarLimits = {
  maxEntries: 100_000,
  maxFileBytes: 50 * 1024 * 1024,
  maxTotalBytes: 256 * 1024 * 1024,
  maxPathBytes: 4096,
};

export type WorktreeEntry =
  | { kind: 'file'; path: string; executable: boolean; content: Buffer }
  | { kind: 'symlink'; path: string; target: string }
  /** Kept only so the export can see a directory placed where a submodule or a kept path is. */
  | { kind: 'directory'; path: string };

export type TarRefusal = {
  ok: false;
  check: 'bad-tar' | 'too-large';
  /** A fixed code naming the rule (never tar text). */
  rule: string;
  /** The offending path when it is printable, else empty. Hostile data: mask before display. */
  paths: string[];
  /** Issue #73: for a `too-large` rule, the count reached (bytes or entries) and its cap. */
  size?: { got: number; limit: number };
};

export type TarReadResult = { ok: true; entries: WorktreeEntry[] } | TarRefusal;

class Refused extends Error {
  constructor(readonly refusal: TarRefusal) {
    super(refusal.rule);
  }
}

const refusal = (
  check: TarRefusal['check'],
  rule: string,
  path?: string,
  size?: { got: number; limit: number },
): TarRefusal => ({
  ok: false,
  check,
  rule,
  paths: path !== undefined ? [path] : [],
  ...(size ? { size } : {}),
});

function hasControl(s: string): boolean {
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x20 || c === 0x7f) return true;
  }
  return false;
}

/** Null when `path` is a clean repo-relative path, else the rule it breaks. */
export function pathProblem(path: string, maxBytes: number): string | null {
  if (path.length === 0) return 'empty-path';
  if (path.startsWith('/')) return 'absolute-path';
  if (path.includes('\\')) return 'backslash';
  if (hasControl(path)) return 'control-character';
  if (path.includes('\uFFFD')) return 'not-utf8';
  if (Buffer.byteLength(path, 'utf8') > maxBytes) return 'path-too-long';
  for (const seg of path.split('/')) {
    if (seg === '' || seg === '.') return 'empty-segment';
    if (seg === '..') return 'dot-dot';
    if (Buffer.byteLength(seg, 'utf8') > 255) return 'segment-too-long';
  }
  return null;
}

/** Null when a symlink at `path` pointing at `target` stays inside the tree. */
export function symlinkProblem(path: string, target: string, maxBytes: number): string | null {
  if (target.length === 0) return 'symlink-empty';
  if (target.startsWith('/')) return 'symlink-absolute';
  if (target.includes('\\')) return 'symlink-backslash';
  if (hasControl(target) || target.includes('\uFFFD')) return 'symlink-control-character';
  if (Buffer.byteLength(target, 'utf8') > maxBytes) return 'symlink-too-long';
  const resolved = posix.normalize(posix.join(posix.dirname(path), target));
  if (resolved === '..' || resolved.startsWith('../') || resolved.startsWith('/')) return 'symlink-escapes';
  return null;
}

/** Where a symlink at `path` points, repo-relative (call only after `symlinkProblem` is null). */
export function symlinkResolved(path: string, target: string): string {
  return posix.normalize(posix.join(posix.dirname(path), target)).replace(/\/$/u, '');
}

/** Normalises a tar name: drops leading `./` and one trailing `/`. Null for the root entry. */
function entryName(raw: string): string | null {
  let name = raw;
  while (name.startsWith('./')) name = name.slice(2);
  if (name === '' || name === '.') return null;
  if (name.endsWith('/')) name = name.slice(0, -1);
  return name;
}

type HeaderType = tar.Header['type'];

function kindOf(type: HeaderType): 'file' | 'symlink' | 'directory' | null {
  if (type === 'file' || type === 'contiguous-file') return 'file';
  if (type === 'symlink') return 'symlink';
  if (type === 'directory') return 'directory';
  return null;
}

/**
 * Reads the whole worktree tar. Resolves (never rejects) with the entries or a refusal; on a
 * refusal it stops reading at once and destroys `source`.
 */
export function readWorktreeTar(source: Readable, limits: TarLimits = DEFAULT_TAR_LIMITS): Promise<TarReadResult> {
  // Headers, long names and padding: generous, but bounded, on top of the content cap.
  const maxStreamBytes = limits.maxTotalBytes + limits.maxEntries * 3 * 512 + 1024 * 1024;
  const entries: WorktreeEntry[] = [];
  const seen = new Set<string>();
  let totalBytes = 0;
  let streamBytes = 0;
  let tail = Buffer.alloc(0);

  return new Promise<TarReadResult>((resolve) => {
    let settled = false;
    const extract = tar.extract();
    const finish = (r: TarReadResult): void => {
      if (settled) return;
      settled = true;
      if (!r.ok) extract.destroy();
      resolve(r);
    };
    const fail = (err: unknown): void => {
      finish(err instanceof Refused ? err.refusal : refusal('bad-tar', 'malformed'));
    };

    extract.on('entry', (header, body, next) => {
      try {
        const name = entryName(header.name);
        const kind = kindOf(header.type);
        if (kind === null) throw new Refused(refusal('bad-tar', `entry-type-${header.type ?? 'unknown'}`));
        if (name === null) {
          if (kind !== 'directory') throw new Refused(refusal('bad-tar', 'empty-path'));
          body.resume();
          body.on('end', () => next());
          return;
        }
        const problem = pathProblem(name, limits.maxPathBytes);
        if (problem) throw new Refused(refusal('bad-tar', problem));
        if (seen.has(name)) throw new Refused(refusal('bad-tar', 'duplicate-path', name));
        seen.add(name);
        if (seen.size > limits.maxEntries) {
          throw new Refused(
            refusal('too-large', 'too-many-entries', undefined, { got: seen.size, limit: limits.maxEntries }),
          );
        }
        const size = header.size ?? 0;
        if (kind !== 'file' && size !== 0) throw new Refused(refusal('bad-tar', 'non-file-with-content', name));
        if (size > limits.maxFileBytes) {
          throw new Refused(refusal('too-large', 'file-too-large', name, { got: size, limit: limits.maxFileBytes }));
        }
        totalBytes += size;
        if (totalBytes > limits.maxTotalBytes) {
          throw new Refused(
            refusal('too-large', 'total-too-large', name, { got: totalBytes, limit: limits.maxTotalBytes }),
          );
        }

        if (kind === 'symlink') {
          const target = header.linkname ?? '';
          const sp = symlinkProblem(name, target, limits.maxPathBytes);
          if (sp) throw new Refused(refusal('bad-tar', sp, name));
          entries.push({ kind: 'symlink', path: name, target });
        } else if (kind === 'directory') {
          entries.push({ kind: 'directory', path: name });
        }
        if (kind !== 'file') {
          body.resume();
          body.on('end', () => next());
          return;
        }
        const chunks: Buffer[] = [];
        let got = 0;
        body.on('data', (c: unknown) => {
          const b = c as Buffer;
          got += b.length;
          chunks.push(b);
        });
        body.on('end', () => {
          if (got !== size) {
            fail(new Refused(refusal('bad-tar', 'short-entry', name)));
            return;
          }
          const executable = ((header.mode ?? 0o644) & 0o111) !== 0;
          entries.push({ kind: 'file', path: name, executable, content: Buffer.concat(chunks) });
          next();
        });
      } catch (err) {
        fail(err);
      }
    });
    extract.on('finish', () => {
      if (settled) return;
      if (streamBytes < 1024 || tail.some((b) => b !== 0)) {
        finish(refusal('bad-tar', 'no-end-marker'));
        return;
      }
      finish(shapeProblem(entries) ?? { ok: true, entries });
    });
    extract.on('error', fail);

    // Feed the parser by hand (the source may be a Node or a streamx stream), stopping at once on
    // a refusal; leaving the loop early destroys the source.
    (async () => {
      for await (const c of source as AsyncIterable<unknown>) {
        if (settled) return;
        const chunk = Buffer.isBuffer(c) ? c : Buffer.from(c as Uint8Array);
        streamBytes += chunk.length;
        if (streamBytes > maxStreamBytes) {
          finish(refusal('too-large', 'stream-too-large', undefined, { got: streamBytes, limit: maxStreamBytes }));
          return;
        }
        tail = Buffer.concat([tail.subarray(-1024), chunk.subarray(-1024)]).subarray(-1024);
        if (!extract.write(chunk)) {
          await new Promise<void>((resolveDrain) => {
            extract.once('drain', resolveDrain);
            extract.once('close', resolveDrain);
          });
        }
      }
      if (!settled) extract.end(undefined);
    })().catch(() => fail(new Refused(refusal('bad-tar', 'stream-error'))));
  });
}

/** Entries that cannot coexist in one tree: below a symlink or below a file. */
function shapeProblem(entries: readonly WorktreeEntry[]): TarRefusal | null {
  const kinds = new Map(entries.map((e) => [e.path, e.kind]));
  for (const e of entries) {
    const segs = e.path.split('/');
    for (let i = 1; i < segs.length; i++) {
      const ancestor = segs.slice(0, i).join('/');
      const k = kinds.get(ancestor);
      if (k === 'symlink') return refusal('bad-tar', 'below-symlink', e.path);
      if (k === 'file') return refusal('bad-tar', 'below-file', e.path);
    }
  }
  return null;
}

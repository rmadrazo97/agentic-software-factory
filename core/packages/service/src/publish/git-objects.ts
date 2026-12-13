// Plumbing-only git for export and checkout (§7): `read-tree`, `hash-object`, `update-index
// --index-info`, `write-tree`, `commit-tree`, `ls-tree`, `diff-tree`, `cat-file`. No working
// tree, no hooks, no user or system config (seams' `git`). Objects are written into a private
// bare scratch repo that borrows the mirror's objects through `objects/info/alternates`, so
// nothing is ever written into the mirror and the scratch is thrown away after each publish.
import { type ChildProcessByStdio, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { Readable, Writable } from 'node:stream';
import { GIT_ENV, GIT_SAFE_ARGS, git } from '@asf/seams';

export type ObjectFormat = 'sha1' | 'sha256';

export const MODE_FILE = '100644';
export const MODE_EXEC = '100755';
export const MODE_LINK = '120000';
export const MODE_GITLINK = '160000';

const strictUtf8 = new TextDecoder('utf-8', { fatal: true });

/** Decodes git path bytes; null when they are not valid UTF-8 (such a path is never touched). */
export function decodePath(bytes: Buffer): string | null {
  try {
    return strictUtf8.decode(bytes);
  } catch {
    return null;
  }
}

export async function objectFormat(gitDir: string): Promise<ObjectFormat> {
  const out = (await git(['rev-parse', '--show-object-format'], { gitDir })).stdout.trim();
  if (out !== 'sha1' && out !== 'sha256') throw new Error('unknown object format');
  return out;
}

/** The blob ID git would give `content` (no filters), computed in process. */
export function blobId(content: Buffer, format: ObjectFormat): string {
  return createHash(format === 'sha1' ? 'sha1' : 'sha256')
    .update(`blob ${content.length}\0`)
    .update(content)
    .digest('hex');
}

export function zeroId(format: ObjectFormat): string {
  return '0'.repeat(format === 'sha1' ? 40 : 64);
}

export interface Scratch {
  gitDir: string;
  format: ObjectFormat;
  cleanup(): Promise<void>;
}

/** A fresh bare repo whose object store falls back to the mirror's (read-only use of the mirror). */
export async function createScratch(mirrorGitDir: string, root?: string): Promise<Scratch> {
  const format = await objectFormat(mirrorGitDir);
  const dir = await mkdtemp(join(root ?? tmpdir(), 'asf-publish-'));
  const gitDir = join(dir, 'scratch.git');
  try {
    await git(['init', '-q', '--bare', '--template=', `--object-format=${format}`, gitDir]);
    await writeFile(join(gitDir, 'objects', 'info', 'alternates'), `${resolve(mirrorGitDir, 'objects')}\n`, {
      mode: 0o600,
    });
  } catch (err) {
    await rm(dir, { recursive: true, force: true });
    throw err;
  }
  return { gitDir, format, cleanup: () => rm(dir, { recursive: true, force: true }) };
}

export async function commitExists(gitDir: string, commit: string): Promise<boolean> {
  const r = await git(['cat-file', '-e', `${commit}^{commit}`], { gitDir, check: false });
  return r.code === 0;
}

export async function treeOf(gitDir: string, commit: string): Promise<string> {
  return (await git(['rev-parse', '--verify', `${commit}^{tree}`], { gitDir })).stdout.trim();
}

export interface TreeEntry {
  mode: string;
  id: string;
  /** Null when the stored path is not valid UTF-8. */
  path: string | null;
}

/** Every non-tree entry of `commit`'s tree (`ls-tree -r -z --full-tree`); with `dir` (`a/b/`), only those below it. */
export async function lsTree(gitDir: string, commit: string, dir?: string): Promise<TreeEntry[]> {
  const below = dir === undefined ? [] : ['--', dir];
  const env = { GIT_LITERAL_PATHSPECS: '1' };
  const out = (await git(['ls-tree', '-r', '-z', '--full-tree', commit, ...below], { gitDir, env })).stdoutBuffer;
  const entries: TreeEntry[] = [];
  let at = 0;
  while (at < out.length) {
    const end = out.indexOf(0, at);
    const rec = out.subarray(at, end < 0 ? out.length : end);
    at = end < 0 ? out.length : end + 1;
    const tab = rec.indexOf(0x09);
    if (tab < 0) continue;
    const [mode, , id] = rec.subarray(0, tab).toString('latin1').split(' ');
    entries.push({ mode: mode as string, id: id as string, path: decodePath(rec.subarray(tab + 1)) });
  }
  return entries;
}

export async function writeBlob(gitDir: string, content: Buffer): Promise<string> {
  return (await git(['hash-object', '-w', '--no-filters', '--stdin'], { gitDir, input: content })).stdout.trim();
}

/**
 * The tree of `parentCommit` with `removes` taken out and `adds` put in (removals first, so a
 * file can replace a directory and back). Untouched parent entries are never re-serialised.
 */
export async function buildTree(
  gitDir: string,
  format: ObjectFormat,
  parentCommit: string,
  removes: readonly string[],
  adds: readonly { mode: string; id: string; path: string }[],
): Promise<string> {
  const tmp = await mkdtemp(join(tmpdir(), 'asf-publish-index-'));
  const env = { GIT_INDEX_FILE: join(tmp, 'index') };
  try {
    await git(['read-tree', parentCommit], { gitDir, env });
    const zero = zeroId(format);
    const lines: Buffer[] = [];
    for (const p of removes) lines.push(Buffer.from(`0 ${zero}\t${p}\0`, 'utf8'));
    for (const a of adds) lines.push(Buffer.from(`${a.mode} ${a.id}\t${a.path}\0`, 'utf8'));
    if (lines.length > 0)
      await git(['update-index', '-z', '--index-info'], { gitDir, env, input: Buffer.concat(lines) });
    return (await git(['write-tree'], { gitDir, env })).stdout.trim();
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}

export interface TreeChange {
  oldMode: string;
  newMode: string;
  oldId: string;
  newId: string;
  /** A, M, D or T (type change). */
  status: string;
  /** Null when not valid UTF-8 (cannot happen for paths the export wrote). */
  path: string | null;
}

/** `diff-tree -r --no-renames` between two trees: git's own view of what changed. */
export async function diffTrees(gitDir: string, a: string, b: string): Promise<TreeChange[]> {
  const out = (await git(['diff-tree', '-r', '-z', '--no-renames', '--raw', a, b], { gitDir })).stdoutBuffer;
  const changes: TreeChange[] = [];
  let at = 0;
  while (at < out.length) {
    const metaEnd = out.indexOf(0, at);
    if (metaEnd < 0) break;
    const meta = out.subarray(at, metaEnd).toString('latin1');
    const pathEnd = out.indexOf(0, metaEnd + 1);
    const pathBytes = out.subarray(metaEnd + 1, pathEnd < 0 ? out.length : pathEnd);
    at = pathEnd < 0 ? out.length : pathEnd + 1;
    const [oldMode, newMode, oldId, newId, status] = meta.replace(/^:/u, '').split(' ');
    changes.push({
      oldMode: oldMode as string,
      newMode: newMode as string,
      oldId: oldId as string,
      newId: newId as string,
      status: (status ?? '').charAt(0),
      path: decodePath(pathBytes),
    });
  }
  return changes;
}

export async function commitTree(gitDir: string, tree: string, parent: string, message: string): Promise<string> {
  return (await git(['commit-tree', tree, '-p', parent, '-F', '-'], { gitDir, input: message })).stdout.trim();
}

/** A long-lived `git cat-file --batch` for reading many blobs in order. */
export class BlobReader {
  private readonly child: ChildProcessByStdio<Writable, Readable, null>;
  private buf = Buffer.alloc(0);
  private waiter: (() => void) | null = null;
  private ended = false;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(gitDir: string) {
    this.child = spawn('git', [...GIT_SAFE_ARGS, '--git-dir', gitDir, 'cat-file', '--batch'], {
      env: { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: tmpdir(), ...GIT_ENV },
      stdio: ['pipe', 'pipe', 'ignore'],
    });
    this.child.stdout.on('data', (c: Buffer) => {
      this.buf = Buffer.concat([this.buf, c]);
      this.wake();
    });
    this.child.stdout.on('end', () => {
      this.ended = true;
      this.wake();
    });
    this.child.on('error', () => {
      this.ended = true;
      this.wake();
    });
  }

  private wake(): void {
    const w = this.waiter;
    this.waiter = null;
    w?.();
  }

  private async need(n: number): Promise<void> {
    while (this.buf.length < n) {
      if (this.ended) throw new Error('cat-file ended early');
      await new Promise<void>((r) => {
        this.waiter = r;
      });
    }
  }

  /** The object's content; throws when it is missing or not a blob. */
  read(id: string): Promise<Buffer> {
    const next = this.queue.then(() => this.readOne(id));
    this.queue = next.catch(() => undefined);
    return next;
  }

  private async readOne(id: string): Promise<Buffer> {
    if (!/^[0-9a-f]{40}(?:[0-9a-f]{24})?$/u.test(id)) throw new Error('bad object id');
    this.child.stdin.write(`${id}\n`);
    let nl = this.buf.indexOf(0x0a);
    while (nl < 0) {
      await this.need(this.buf.length + 1);
      nl = this.buf.indexOf(0x0a);
    }
    const head = this.buf.subarray(0, nl).toString('latin1').split(' ');
    this.buf = this.buf.subarray(nl + 1);
    if (head[1] !== 'blob') throw new Error('not a blob');
    const size = Number(head[2]);
    await this.need(size + 1);
    const content = Buffer.from(this.buf.subarray(0, size));
    this.buf = this.buf.subarray(size + 1);
    return content;
  }

  close(): void {
    this.child.stdin.end();
    this.child.kill();
  }
}

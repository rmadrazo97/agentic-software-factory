// One reader for every private local file (review m3): the service config and the secrets it
// names, the CLI's files, the Slack door's files. The checks are made on the open descriptor, so
// the file checked is the file read (no time-of-check race):
//   1. open with O_NOFOLLOW (a symlink is refused) and O_NONBLOCK (a FIFO cannot hang the reader);
//   2. fstat: a regular file, mode within 0600, owned by this user, not too large;
//   3. read from that descriptor, never more than the cap;
//   4. the parent folder is owned by this user and writable by no one else (so nobody else can
//      swap the file between two reads).
import { constants } from 'node:fs';
import { open, stat } from 'node:fs/promises';
import { dirname } from 'node:path';

export type PrivateFileProblem =
  | 'missing'
  | 'symlink'
  | 'not-a-file'
  | 'mode'
  | 'owner'
  | 'too-large'
  | 'folder'
  | 'unreadable';

/** Why a private file was refused. Messages name the path and the rule, never the content. */
export class PrivateFileError extends Error {
  override readonly name = 'PrivateFileError';
  constructor(
    readonly problem: PrivateFileProblem,
    readonly path: string,
    message: string,
  ) {
    super(message);
  }
}

export interface ReadPrivateFileOptions {
  /** Largest file read (default 64 KiB). */
  maxBytes?: number;
  /** The user that must own the file and its folder; default this process's uid (none on Windows). */
  uid?: number | null;
}

export const PRIVATE_FILE_MAX_BYTES = 64 * 1024;

function errnoOf(e: unknown): string | undefined {
  return (e as NodeJS.ErrnoException | null)?.code;
}

function currentUid(): number | null {
  return typeof process.getuid === 'function' ? process.getuid() : null;
}

/** Reads a private file with every check above; throws `PrivateFileError`. */
export async function readPrivateFileChecked(path: string, o: ReadPrivateFileOptions = {}): Promise<Buffer> {
  const max = o.maxBytes ?? PRIVATE_FILE_MAX_BYTES;
  const uid = o.uid === undefined ? currentUid() : o.uid;
  const flags = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK | (constants.O_NOCTTY ?? 0);
  let fh: Awaited<ReturnType<typeof open>>;
  try {
    fh = await open(path, flags);
  } catch (e) {
    const code = errnoOf(e);
    if (code === 'ENOENT') throw new PrivateFileError('missing', path, `file not found: ${path}`);
    if (code === 'ELOOP' || code === 'EMLINK')
      throw new PrivateFileError('symlink', path, `${path} is not a regular file (a symlink)`);
    throw new PrivateFileError('unreadable', path, `cannot open ${path}`);
  }
  try {
    const st = await fh.stat();
    if (!st.isFile()) throw new PrivateFileError('not-a-file', path, `${path} is not a regular file`);
    if ((st.mode & 0o777 & ~0o600) !== 0) {
      throw new PrivateFileError('mode', path, `${path} has mode 0${(st.mode & 0o777).toString(8)}, wider than 0600`);
    }
    if (uid !== null && st.uid !== uid) throw new PrivateFileError('owner', path, `${path} is not owned by this user`);
    if (st.size > max) throw new PrivateFileError('too-large', path, `file too large: ${path}`);
    const buf = Buffer.alloc(max + 1);
    let n = 0;
    while (n <= max) {
      const { bytesRead } = await fh.read(buf, n, max + 1 - n, n);
      if (bytesRead === 0) break;
      n += bytesRead;
    }
    if (n > max) throw new PrivateFileError('too-large', path, `file too large: ${path}`);
    await checkFolder(dirname(path), uid);
    return buf.subarray(0, n);
  } finally {
    await fh.close();
  }
}

/** The folder holding a private file: a folder owned by this user that no one else can write. */
async function checkFolder(dir: string, uid: number | null): Promise<void> {
  let st: Awaited<ReturnType<typeof stat>>;
  try {
    st = await stat(dir);
  } catch {
    throw new PrivateFileError('folder', dir, `cannot read folder ${dir}`);
  }
  if (!st.isDirectory()) throw new PrivateFileError('folder', dir, `not a folder: ${dir}`);
  if ((st.mode & 0o022) !== 0) {
    throw new PrivateFileError('folder', dir, `${dir} is writable by others; run: chmod 700 ${dir}`);
  }
  if (uid !== null && st.uid !== uid) throw new PrivateFileError('folder', dir, `${dir} is not owned by this user`);
}

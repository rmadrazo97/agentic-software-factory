// Local 0600 files under ~/.config/asf (plan §3, §10). Readers refuse a file whose mode is wider
// than 0600 or that is not a regular file; writers create the file 0600 in a 0700 folder and
// replace it atomically, so a token never sits in a file other users can read, even briefly.
import { randomBytes } from 'node:crypto';
import { lstat, mkdir, open, readFile, rename, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { LOCAL_DIR_MODE, LOCAL_FILE_MODE, LOCAL_FILES } from '@asf/api';

export class LocalFileError extends Error {
  override readonly name = 'LocalFileError';
  constructor(
    readonly rule: 'mode-too-wide' | 'not-a-file' | 'unreadable',
    message: string,
  ) {
    super(message);
  }
}

export type LocalFileName = Exclude<keyof typeof LOCAL_FILES, 'dir'>;

export function localPath(homeDir: string, name: LocalFileName | 'dir'): string {
  return join(homeDir, LOCAL_FILES[name]);
}

function modeText(mode: number): string {
  return `0${(mode & 0o777).toString(8)}`;
}

/** Reads a 0600 file. Null when absent; a typed error when its mode is wider or it is not a regular file. */
export async function readPrivateFile(path: string): Promise<string | null> {
  let st: Awaited<ReturnType<typeof lstat>>;
  try {
    st = await lstat(path);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw new LocalFileError('unreadable', `cannot read ${path}`);
  }
  // lstat, not stat: a symlink could point the reader at a file whose mode we never checked.
  if (!st.isFile()) throw new LocalFileError('not-a-file', `${path} is not a regular file`);
  if ((st.mode & 0o777 & ~LOCAL_FILE_MODE) !== 0) {
    throw new LocalFileError(
      'mode-too-wide',
      `${path} has mode ${modeText(st.mode)}, wider than ${modeText(LOCAL_FILE_MODE)}; refusing to read it`,
    );
  }
  return readFile(path, 'utf8');
}

/** Writes `content` to `path` as a fresh 0600 file (temp file + rename), creating the folder 0700. */
export async function writePrivateFile(path: string, content: string): Promise<void> {
  const dir = dirname(path);
  await mkdir(dir, { recursive: true, mode: LOCAL_DIR_MODE });
  const tmp = join(dir, `.${randomBytes(8).toString('hex')}.tmp`);
  // 'wx' refuses an existing path (no following a planted symlink); the mode applies at creation.
  const fh = await open(tmp, 'wx', LOCAL_FILE_MODE);
  try {
    await fh.writeFile(content, 'utf8');
    // The umask can only narrow the mode, but set it explicitly so the result never depends on it.
    await fh.chmod(LOCAL_FILE_MODE);
  } finally {
    await fh.close();
  }
  try {
    await rename(tmp, path);
  } catch (e) {
    await rm(tmp, { force: true });
    throw e;
  }
}

export async function removePrivateFile(path: string): Promise<boolean> {
  try {
    await lstat(path);
  } catch {
    return false;
  }
  await rm(path, { force: true });
  return true;
}

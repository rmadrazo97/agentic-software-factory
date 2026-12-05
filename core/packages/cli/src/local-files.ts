// Local 0600 files under ~/.config/asf (plan §3, §10). Readers refuse a file whose mode is wider
// than 0600 or that is not a regular file; writers create the file 0600 in a 0700 folder and
// replace it atomically, so a token never sits in a file other users can read, even briefly.
import { randomBytes } from 'node:crypto';
import { chmod, lstat, mkdir, open, rename, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import {
  instanceConfigDir,
  instanceLocalFile,
  LOCAL_DIR_MODE,
  LOCAL_FILE_MODE,
  type LOCAL_FILES,
  PrivateFileError,
  type PrivateFileProblem,
  readPrivateFileChecked,
} from '@asf/api';

export class LocalFileError extends Error {
  override readonly name = 'LocalFileError';
  constructor(
    readonly rule: 'mode-too-wide' | 'not-a-file' | 'unreadable' | 'wrong-owner' | 'folder',
    message: string,
  ) {
    super(message);
  }
}

export type LocalFileName = Exclude<keyof typeof LOCAL_FILES, 'dir'>;

/** AU-11: `instance` (absent: `default`, today's folder) picks the instance's own folder. */
export function localPath(homeDir: string, name: LocalFileName | 'dir', instance?: string): string {
  if (name === 'dir') return join(homeDir, instanceConfigDir(instance));
  return join(homeDir, instanceLocalFile(name, instance));
}

const RULE_OF: Readonly<Record<Exclude<PrivateFileProblem, 'missing'>, LocalFileError['rule']>> = {
  symlink: 'not-a-file',
  'not-a-file': 'not-a-file',
  mode: 'mode-too-wide',
  owner: 'wrong-owner',
  'too-large': 'unreadable',
  folder: 'folder',
  unreadable: 'unreadable',
};

/**
 * Reads a 0600 file through the shared checked reader (review m3: the checks are made on the open
 * descriptor, symlinks and FIFOs are refused, the owner and folder are checked). Null when absent.
 */
export async function readPrivateFile(path: string): Promise<string | null> {
  try {
    return (await readPrivateFileChecked(path)).toString('utf8');
  } catch (e) {
    if (!(e instanceof PrivateFileError)) throw e;
    if (e.problem === 'missing') return null;
    const rule = RULE_OF[e.problem];
    const msg = rule === 'mode-too-wide' ? `${e.message}; refusing to read it` : e.message;
    throw new LocalFileError(rule, msg);
  }
}

/** Writes `content` to `path` as a fresh 0600 file (temp file + rename), creating the folder 0700. */
export async function writePrivateFile(path: string, content: string): Promise<void> {
  const dir = dirname(path);
  await mkdir(dir, { recursive: true, mode: LOCAL_DIR_MODE });
  // mkdir's mode does not narrow a folder that already exists.
  await chmod(dir, LOCAL_DIR_MODE);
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

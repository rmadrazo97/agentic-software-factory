// The door's local files (plan §3, inv 2): `slack.yaml` and the API token, both 0600 on the host.
// A file whose mode is wider than 0600, that is not a regular file (a symlink included) or that
// another user owns is refused, and the door does not start. Errors name the file and the field,
// never a value: the file holds tokens.
import { lstat, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  API_URL_ENV,
  DEFAULT_PORTS,
  LOCAL_FILE_MODE,
  LOCAL_FILES,
  LOOPBACK_HOST,
  type SlackDoorConfig,
  SlackDoorConfigSchema,
} from '@asf/api';
import { parseYamlLite, YamlLiteError } from './yaml-lite.js';

export type ConfigErrorRule =
  | 'missing'
  | 'not-a-file'
  | 'mode-too-wide'
  | 'wrong-owner'
  | 'unreadable'
  | 'parse'
  | 'invalid'
  | 'empty-token';

export class SlackConfigError extends Error {
  override readonly name = 'SlackConfigError';
  constructor(
    readonly rule: ConfigErrorRule,
    message: string,
  ) {
    super(message);
  }
}

function modeText(mode: number): string {
  return `0${(mode & 0o777).toString(8)}`;
}

/** Reads a file that must be a regular 0600 (or narrower) file owned by this user. */
export async function readPrivateFile(path: string): Promise<string> {
  let st: Awaited<ReturnType<typeof lstat>>;
  try {
    // lstat, not stat: a symlink could point the door at a file whose mode was never checked.
    st = await lstat(path);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') throw new SlackConfigError('missing', `${path} does not exist`);
    throw new SlackConfigError('unreadable', `cannot read ${path}`);
  }
  if (!st.isFile()) throw new SlackConfigError('not-a-file', `${path} is not a regular file`);
  if ((st.mode & 0o777 & ~LOCAL_FILE_MODE) !== 0) {
    throw new SlackConfigError(
      'mode-too-wide',
      `${path} has mode ${modeText(st.mode)}, wider than ${modeText(LOCAL_FILE_MODE)}; refusing to start (chmod 600 it)`,
    );
  }
  const uid = typeof process.getuid === 'function' ? process.getuid() : null;
  if (uid !== null && st.uid !== uid) throw new SlackConfigError('wrong-owner', `${path} is owned by another user`);
  try {
    return await readFile(path, 'utf8');
  } catch {
    throw new SlackConfigError('unreadable', `cannot read ${path}`);
  }
}

/** Parses `slack.yaml`: flat `key: value` lines, the four fields of `SlackDoorConfigSchema`. */
export function parseSlackConfig(text: string, path: string = LOCAL_FILES.slack): SlackDoorConfig {
  let raw: unknown;
  try {
    raw = parseYamlLite(text);
  } catch (e) {
    const where = e instanceof YamlLiteError ? `line ${e.line} (${e.rule})` : 'unknown position';
    throw new SlackConfigError('parse', `${path}: not valid at ${where}`);
  }
  const parsed = SlackDoorConfigSchema.safeParse(raw);
  if (!parsed.success) {
    // Field names only: a zod issue may quote the received value.
    const fields = [...new Set(parsed.error.issues.map((i) => (i.path.length ? i.path.join('.') : '(file)')))];
    throw new SlackConfigError(
      'invalid',
      `${path}: invalid or unexpected field(s): ${fields.join(', ')} (expected workspaceId, userId, botToken, appToken)`,
    );
  }
  return parsed.data;
}

export async function loadSlackConfig(path: string): Promise<SlackDoorConfig> {
  return parseSlackConfig(await readPrivateFile(path), path);
}

export async function loadApiToken(path: string): Promise<string> {
  const token = (await readPrivateFile(path)).trim();
  if (!token) throw new SlackConfigError('empty-token', `${path} holds no API token`);
  return token;
}

export interface DoorPaths {
  slackConfig: string;
  apiToken: string;
}

export function doorPaths(homeDir: string): DoorPaths {
  return { slackConfig: join(homeDir, LOCAL_FILES.slack), apiToken: join(homeDir, LOCAL_FILES.apiToken) };
}

/** The loopback API URL: `ASF_API_URL` when set (`factory up` sets it for a non-default port), else the default. */
export function apiBaseUrl(env: NodeJS.ProcessEnv): string {
  return env[API_URL_ENV] || `http://${LOOPBACK_HOST}:${DEFAULT_PORTS.api}`;
}

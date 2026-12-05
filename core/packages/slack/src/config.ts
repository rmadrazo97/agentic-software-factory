// The door's local files (plan §3, inv 2): `slack.yaml` and the door's own API token
// (`api-token-slack`, review m2), both 0600 on the host.
// A file whose mode is wider than 0600, that is not a regular file (a symlink included) or that
// another user owns is refused, and the door does not start. Errors name the file and the field,
// never a value: the file holds tokens.
import { join } from 'node:path';
import {
  API_URL_ENV,
  DEFAULT_PORTS,
  INSTANCE_ENV,
  instanceLocalFile,
  isInstanceName,
  LOCAL_FILES,
  LOOPBACK_HOST,
  PrivateFileError,
  type PrivateFileProblem,
  readPrivateFileChecked,
  type SlackDoorConfig,
  SlackDoorConfigSchema,
} from '@asf/api';
import { parseYamlLite, YamlLiteError } from './yaml-lite.js';

export type ConfigErrorRule =
  | 'missing'
  | 'not-a-file'
  | 'mode-too-wide'
  | 'wrong-owner'
  | 'folder'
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

const RULE_OF: Readonly<Record<PrivateFileProblem, ConfigErrorRule>> = {
  missing: 'missing',
  symlink: 'not-a-file',
  'not-a-file': 'not-a-file',
  mode: 'mode-too-wide',
  owner: 'wrong-owner',
  'too-large': 'unreadable',
  folder: 'folder',
  unreadable: 'unreadable',
};

/**
 * Reads a file that must be a regular 0600 (or narrower) file owned by this user, in a folder no
 * one else can write: the shared checked reader (review m3), checks made on the open descriptor.
 */
export async function readPrivateFile(path: string): Promise<string> {
  try {
    return (await readPrivateFileChecked(path)).toString('utf8');
  } catch (e) {
    if (!(e instanceof PrivateFileError)) throw new SlackConfigError('unreadable', `cannot read ${path}`);
    const rule = RULE_OF[e.problem];
    const msg =
      rule === 'mode-too-wide'
        ? `${e.message}; refusing to start (chmod 600 it)`
        : rule === 'missing'
          ? `${path} does not exist`
          : e.message;
    throw new SlackConfigError(rule, msg);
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
      `${path}: invalid or unexpected field(s): ${fields.join(', ')} (expected workspaceId, userId, botToken, appToken, and optionally acceptUrl)`,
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
  /** The Slack door's own API token (review m2), never the CLI's: the service knows the door by it. */
  apiToken: string;
}

/**
 * AU-11 (#18): `instance` (from `ASF_INSTANCE`, which `poc.sh` sets for a named instance) picks that
 * instance's folder; absent or `default`: ~/.config/asf, as before.
 */
export function doorPaths(homeDir: string, instance?: string): DoorPaths {
  if (instance !== undefined && !isInstanceName(instance)) {
    throw new SlackConfigError('invalid', `${INSTANCE_ENV} is not an instance name`);
  }
  return {
    slackConfig: join(homeDir, instanceLocalFile('slack', instance)),
    apiToken: join(homeDir, instanceLocalFile('slackApiToken', instance)),
  };
}

/** The loopback API URL: `ASF_API_URL` when set (`factory up` sets it for a non-default port), else the default. */
export function apiBaseUrl(env: NodeJS.ProcessEnv): string {
  return env[API_URL_ENV] || `http://${LOOPBACK_HOST}:${DEFAULT_PORTS.api}`;
}

// v1.x CHT (wave 2 wiring): `slack-team.yaml`, the team door's own 0600 file (`LOCAL_FILES.slackTeam`).
// Flat `key: value` lines; names, IDs and file paths only, never a token value (the bot and app tokens
// stay in their 0600 registry files, which this door reads at start):
//
//   workspaceId: T…            the one workspace (DeployConfig.chat.workspace)
//   origin: https://…          the accept page's origin (DeployConfig.accept.url): link and accept pages
//   history: false             decision 65: `factory.yaml` `chat.history` as applied (default false)
//   channels: C…,G…            optional: with history on, the only channels read (decision 73)
//   botTokenFile: /…           the `install.botToken` registry entry's file (written by the install)
//   appTokenFile: /…           the `install.appToken` registry entry's file (made by hand, `connections:write`)
//
// The deploy renders it next to `slack.yaml` when `DeployConfig.chat` is set; an apply that changes
// `chat.history` re-renders it and restarts the door (the gate and the listener read it at start).
import { isAbsolute } from 'node:path';
import { SlackTeamChannelIdSchema, SlackWorkspaceIdSchema } from '@asf/api';
import { readPrivateFile, SlackConfigError } from './config.js';
import { parseYamlLite, YamlLiteError } from './yaml-lite.js';

export interface SlackTeamConfig {
  workspaceId: string;
  origin: string;
  history: boolean;
  channels: string[];
  botTokenFile: string;
  appTokenFile: string;
}

const KEYS = ['workspaceId', 'origin', 'history', 'channels', 'botTokenFile', 'appTokenFile'] as const;
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]']);

function bad(path: string, fields: string[]): SlackConfigError {
  return new SlackConfigError(
    'invalid',
    `${path}: invalid or unexpected field(s): ${fields.join(', ')} (expected ${KEYS.join(', ')})`,
  );
}

/** Parses `slack-team.yaml`; field names only in errors (a value may be a pasted token). */
export function parseSlackTeamConfig(text: string, path: string): SlackTeamConfig {
  let raw: unknown;
  try {
    raw = parseYamlLite(text);
  } catch (e) {
    const where = e instanceof YamlLiteError ? `line ${e.line} (${e.rule})` : 'unknown position';
    throw new SlackConfigError('parse', `${path}: not valid at ${where}`);
  }
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) throw bad(path, ['(file)']);
  const r = raw as Record<string, unknown>;
  const wrong: string[] = Object.keys(r).filter((k) => !(KEYS as readonly string[]).includes(k));
  const workspaceId = r.workspaceId;
  if (!SlackWorkspaceIdSchema.safeParse(workspaceId).success) wrong.push('workspaceId');
  let origin = '';
  try {
    const u = new URL(String(r.origin));
    const ok = u.protocol === 'https:' || (u.protocol === 'http:' && LOOPBACK.has(u.hostname));
    if (!ok || u.username || u.password || u.search || u.hash || (u.pathname !== '/' && u.pathname !== '')) {
      wrong.push('origin');
    } else origin = u.origin;
  } catch {
    wrong.push('origin');
  }
  const history = r.history === undefined ? false : r.history;
  if (typeof history !== 'boolean') wrong.push('history');
  const channelsRaw = r.channels === undefined || r.channels === null ? '' : r.channels;
  const channels =
    typeof channelsRaw === 'string' && channelsRaw.trim() !== '' ? channelsRaw.split(',').map((c) => c.trim()) : [];
  if (typeof channelsRaw !== 'string' || channels.some((c) => !SlackTeamChannelIdSchema.safeParse(c).success)) {
    wrong.push('channels');
  }
  for (const k of ['botTokenFile', 'appTokenFile'] as const) {
    if (typeof r[k] !== 'string' || !isAbsolute(r[k] as string)) wrong.push(k);
  }
  if (wrong.length > 0) throw bad(path, [...new Set(wrong)]);
  return {
    workspaceId: workspaceId as string,
    origin,
    history: history as boolean,
    channels,
    botTokenFile: r.botTokenFile as string,
    appTokenFile: r.appTokenFile as string,
  };
}

export async function loadSlackTeamConfig(path: string): Promise<SlackTeamConfig> {
  return parseSlackTeamConfig(await readPrivateFile(path), path);
}

/** A token file's value (one line, 0600), checked for its kind's prefix (`xoxb-`, `xapp-`). */
export async function readTokenFile(path: string, prefix: 'xoxb-' | 'xapp-'): Promise<string> {
  const v = (await readPrivateFile(path)).trim();
  if (!v.startsWith(prefix) || /\s/.test(v)) {
    throw new SlackConfigError('invalid', `${path} does not hold a ${prefix}… token (run the install first)`);
  }
  return v;
}

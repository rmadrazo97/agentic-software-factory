// Local file locations and loopback defaults shared by the service, CLI, launcher and Slack door.
// Paths are relative to the user's home. Every file here is 0600 in a 0700 folder.

export const LOCAL_FILES = {
  /** Folder for every file below. */
  dir: '.config/asf',
  /** Service config (plan §3). Read only by the service and `factory up`. */
  serviceConfig: '.config/asf/service.yaml',
  /** The CLI door's loopback API bearer token. Read by the service, the CLI and the launcher (session-token HMAC key). */
  apiToken: '.config/asf/api-token',
  /**
   * The Slack door's own API bearer token (review m2). The service tells doors apart by the token
   * a call carries, never by a header, so the Slack door cannot pass for the CLI.
   */
  slackApiToken: '.config/asf/api-token-slack',
  /**
   * GH-115 part 2: the web console server's own API bearer token. The service tells the `console`
   * door apart by this token only. The console server holds this file and never the CLI's
   * `apiToken`: setup writes the two to different files.
   */
  consoleApiToken: '.config/asf/api-token-console',
  /**
   * The 8-hour GitHub user access token from device flow. Read only by the CLI; sent to the loopback
   * service only: in the body of `accept`, and (v0.8, after `factory login`) as `USER_TOKEN_HEADER`.
   */
  userToken: '.config/asf/user-token',
  /**
   * v0.8 (3.5): present after `factory login` (removed by `factory logout`): this CLI acts as the
   * signed-in person, so every call carries the cached user token. Absent: the CLI is the owner's and
   * the token goes in `accept`'s body only, as before. Holds no secret.
   */
  actAsPerson: '.config/asf/act-as-person',
  /** Slack door config. Read only by the Slack door. */
  slack: '.config/asf/slack.yaml',
  /**
   * v1.x CHT: the team door's config (workspace, channels, origin and the registry files of its
   * tokens; no token values), rendered by `factory up` only when `DeployConfig.chat` is set.
   */
  slackTeam: '.config/asf/slack-team.yaml',
  /**
   * v1.x fix-cht-shd (security review w23 finding 3): the team chat door's own API bearer token.
   * The service honours it only while `DeployConfig.chat` is set, and only on the team routes and
   * the link actions: the team door process never holds a token that acts as the owner.
   */
  slackTeamApiToken: '.config/asf/api-token-slack-team',
  /**
   * v1.x fix-cht-shd (security review w23 finding 5): the per-machine key `factory shadow` MACs each
   * take record under (64 hex characters, made on the first prep). Outside every take folder.
   */
  shadowTakeKey: '.config/asf/shadow-take.key',
} as const;

/** Required file mode for every file in `LOCAL_FILES`; readers refuse a wider mode. */
export const LOCAL_FILE_MODE = 0o600;
export const LOCAL_DIR_MODE = 0o700;

/** Listeners bind loopback only (invariant 1). */
export const LOOPBACK_HOST = '127.0.0.1';
/** Default ports; `service.yaml` may override, and doors then read `ASF_API_URL`. */
/** v1.x ACC: `accept` is the accept page's port, bound only when `DeployConfig.accept` is present. */
export const DEFAULT_PORTS = { api: 7461, mcp: 7462, accept: 7463 } as const;
/** Environment variable a door may set to reach a non-default API URL (loopback only). */
export const API_URL_ENV = 'ASF_API_URL';

// ---- AU-11: named instances (#18) ----
// Several factories on one machine. Instance `default` is today's install, unchanged: the folders
// above, VM `asf`, ports 7461-7463. Any other instance keeps every file of the same name in its
// own folders (`instanceConfigDir`, `instanceDataDir`), its own VM `asf-<name>`, user services and
// a port block chosen by setup (`instancePortBlock`).

/** The instance today's single install is. */
export const DEFAULT_INSTANCE = 'default';
/** Names the instance for the CLI, `poc.sh` and setup (`--instance <name>` wins over it). */
export const INSTANCE_ENV = 'ASF_INSTANCE';
/**
 * An instance name: lower-case letters, digits and inner hyphens, at most 16 characters (it becomes
 * part of a VM name, user-service names and a unix-socket path, which macOS caps at 104 bytes).
 */
export const INSTANCE_NAME_RE = /^[a-z](?:[a-z0-9-]{0,14}[a-z0-9])?$/;
export function isInstanceName(name: string): boolean {
  return INSTANCE_NAME_RE.test(name);
}
/** The folder (under `~/.config/asf`) holding every instance but `default`. */
export const INSTANCES_DIR = '.config/asf/instances';

/** The config folder of an instance, relative to the home folder (`LOCAL_FILES.dir` for `default`). */
export function instanceConfigDir(instance: string = DEFAULT_INSTANCE): string {
  return instance === DEFAULT_INSTANCE ? LOCAL_FILES.dir : `${INSTANCES_DIR}/${instance}`;
}

/** The data folder (mirrors, logs, run files, Postgres) of an instance, relative to home. */
export function instanceDataDir(instance: string = DEFAULT_INSTANCE): string {
  return instance === DEFAULT_INSTANCE ? '.local/share/asf' : `.local/share/asf/instances/${instance}`;
}

/** A `LOCAL_FILES` entry of an instance, relative to home (the entry itself for `default`). */
export function instanceLocalFile(name: Exclude<keyof typeof LOCAL_FILES, 'dir'>, instance?: string): string {
  const file = LOCAL_FILES[name];
  if (instance === undefined || instance === DEFAULT_INSTANCE) return file;
  return `${instanceConfigDir(instance)}/${file.slice(LOCAL_FILES.dir.length + 1)}`;
}

/** Port blocks start at the default API port and step by 10: block 0 is instance `default`'s. */
export const PORT_BLOCK_BASE = DEFAULT_PORTS.api;
export const PORT_BLOCK_STEP = 10;
/** How many blocks setup tries before it gives up (7461 to 8451). */
export const PORT_BLOCK_COUNT = 100;
/**
 * The ports of block `n`: three TCP listeners (API, MCP, accept page) and the number naming the
 * Postgres unix socket, which is never a TCP port of any block. Block 0's `pg` is 7463, today's
 * socket number, kept so the default install is unchanged.
 */
export function instancePortBlock(n: number): { api: number; mcp: number; accept: number; pg: number } {
  const api = PORT_BLOCK_BASE + PORT_BLOCK_STEP * n;
  return { api, mcp: api + 1, accept: api + 2, pg: n === 0 ? DEFAULT_PORTS.accept : api + 3 };
}
// ---- end AU-11 ----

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

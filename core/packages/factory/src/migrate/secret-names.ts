// plan-ofs §11.1 step 4 (WP2c): the names, uses and hosts of the host secret bindings that
// `factory migrate` derives from the legacy secret file paths. Pure: names only, never a value.

/** The binding uses of plan-ofs §7.3, plus `door-console` and `page` (asked in the WP2c PR, §16). */
export const SECRET_USES = [
  'run',
  'model',
  'hook',
  'sandbox',
  'dump',
  'github-app',
  'oauth-app',
  'slack-bot',
  'slack-app',
  'slack-oauth',
  'door-cli',
  'door-slack',
  'door-slack-team',
  'door-console',
  'page',
] as const;
export type SecretUse = (typeof SECRET_USES)[number];

/** A binding name: what code may name (`^[A-Z][A-Z0-9_]*$`, §7.3). */
export const SECRET_NAME_RE = /^[A-Z][A-Z0-9_]*$/;

/** The fixed rows of the §11.1 table (and the two this PR adds). */
export const FIXED_SECRET_NAMES = {
  modelKey: { name: 'ANTHROPIC_API_KEY', use: 'model' },
  openrouterKey: { name: 'OPENROUTER_API_KEY', use: 'model' },
  githubAppPrivateKey: { name: 'GITHUB_APP_PRIVATE_KEY', use: 'github-app' },
  apiTokenPath: { name: 'ASF_DOOR_CLI_TOKEN', use: 'door-cli' },
  slackApiTokenPath: { name: 'ASF_DOOR_SLACK_TOKEN', use: 'door-slack' },
  slackTeamApiTokenPath: { name: 'ASF_DOOR_SLACK_TEAM_TOKEN', use: 'door-slack-team' },
  // Not in §11.1's table (asked in the PR): the console server's own door token (GH-115 part 2).
  consoleApiTokenPath: { name: 'ASF_DOOR_CONSOLE_TOKEN', use: 'door-console' },
  e2bApiKey: { name: 'E2B_API_KEY', use: 'sandbox' },
  dumpCredentials: { name: 'ASF_DUMP_CREDENTIALS', use: 'dump' },
  // Not in §11.1's table (asked in the PR): `deploy.pages.{ours,client}.file`.
  pagesOurs: { name: 'ASF_PAGES_OURS_TOKEN', use: 'page' },
  pagesClient: { name: 'ASF_PAGES_CLIENT_TOKEN', use: 'page' },
  // slack.yaml holds the Slack DM door's tokens inline (row 40); they move to their own files.
  slackDoorBot: { name: 'ASF_SLACK_DOOR_BOT_TOKEN', use: 'slack-bot' },
  slackDoorApp: { name: 'ASF_SLACK_DOOR_APP_TOKEN', use: 'slack-app' },
} as const satisfies Record<string, { name: string; use: SecretUse }>;

/** `npm-read` → `NPM_READ`: a registry or source name as the upper-case part of a binding name. */
export function upperName(name: string): string {
  return name.toUpperCase().replace(/[^A-Z0-9]+/g, '_');
}

/** §11.1: credential entry `<name>` (a run credential) → `<NAME_UPPER>_TOKEN`, use `run`. */
export function runCredentialSecretName(name: string): string {
  return `${upperName(name)}_TOKEN`;
}

/** §11.1: hook source `<name>` → `<NAME_UPPER>_HOOK_SECRET`, use `hook`. */
export function hookSecretName(source: string): string {
  return `${upperName(source)}_HOOK_SECRET`;
}

/**
 * A service-secret registry entry that no hook source names (`github-app`, `oauth-app`, `slack-*`
 * kinds, used by `accept.oauthClient` and `chat.install.*`) → `<NAME_UPPER>`. Not in §11.1's table
 * (asked in the PR).
 */
export function serviceSecretName(name: string): string {
  return upperName(name);
}

/** The binding use of a legacy service-secret registry kind (`SERVICE_SECRET_KINDS` in @asf/api). */
export const SERVICE_SECRET_USE: Readonly<Record<string, SecretUse>> = {
  'github-app': 'github-app',
  'oauth-app': 'oauth-app',
  'slack-oauth-client': 'slack-oauth',
  'slack-bot-token': 'slack-bot',
  'slack-app-token': 'slack-app',
  'hook-secret': 'hook',
};

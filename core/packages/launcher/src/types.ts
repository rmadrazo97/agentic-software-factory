// Public shapes of `factory start` (plan §10, attended slice). The CLI (WP-7) parses the
// command line, builds `StartDeps` from its API client and token file, and maps the outcome
// to an exit code. Nothing here is a service action: the launcher only reads the API.
import type { ApiClient } from '@asf/api';

/** Agents `factory start --agent` can open in v0.1. Model access lists more; they come later. */
export const LAUNCHER_AGENTS = ['claude'] as const;
export type LauncherAgent = (typeof LAUNCHER_AGENTS)[number];

/** A session token lives this long by default (the token kind allows at most 8 hours; review m6). */
export const DEFAULT_SESSION_TTL_MS = 4 * 60 * 60 * 1000;

/** The own-count warning starts at this many open session pull requests (plan §10, solo default). */
export const OWN_COUNT_WARNING = 2;

export interface StartOptions {
  /** The work item, `ASF-<n>`. */
  key: string;
  /** `--agent`. Only `claude` in v0.1. */
  agent: string;
  /**
   * `--reviewed <commit>`: the takeover flag of the full design. Takeover (opening from a run's
   * `factory/**` branch after its check) arrives in v0.2, so any value is refused.
   */
  reviewed?: string;
}

/** The subset of the API client the launcher calls (all read-only). */
export type LauncherApi = Pick<ApiClient, 'status' | 'needsYou' | 'config'>;

export interface StartDeps {
  api: LauncherApi;
  /** The loopback API token (`LOCAL_FILES.apiToken`): only the HMAC key of the session token. */
  apiToken: string;
  /** Fixed kit start text (`CorePack.sessionKitText`), written to `--append-system-prompt-file`. */
  kitText: string;
  /** The MCP door, `http://127.0.0.1:<mcp port>/mcp`. Default: the default port. */
  mcpUrl?: string;
  /** The folder `factory start` runs in: a checkout of the item's app. */
  cwd: string;
  /** The host environment. The child gets it minus the clear list. */
  env: Readonly<Record<string, string | undefined>>;
  now: () => Date;
  /** One line of output for the person (never a token value, never brief text). */
  out: (line: string) => void;
  /** Session token lifetime; default `DEFAULT_SESSION_TTL_MS`, at most `SESSION_TOKEN_MAX_MS` (8 hours). */
  sessionTtlMs?: number;
  /** Where the 0600 MCP config and kit files go (a private folder is made inside). Default: the OS temp folder. */
  tmpDir?: string;
}

export const START_REFUSALS = [
  'unsupported-agent',
  'takeover-v0.2',
  'service-unavailable',
  'no-item',
  'no-accepted-brief',
  'live-run',
  'unknown-app',
  'not-app-checkout',
  'no-default-branch',
  'factory-branch',
  'worktree-conflict',
  'no-agent-binary',
  'bad-mcp-url',
  'git-failed',
] as const;
export type StartRefusalCode = (typeof START_REFUSALS)[number];

export class StartRefused extends Error {
  constructor(
    readonly code: StartRefusalCode,
    message: string,
  ) {
    super(message);
    this.name = 'StartRefused';
  }
}

export type StartOutcome =
  | { ok: true; worktree: string; branch: string; created: boolean; exitCode: number | null; signal: string | null }
  | { ok: false; code: StartRefusalCode; message: string };

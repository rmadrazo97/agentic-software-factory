// Public shapes of `factory start` (plan §10, attended slice). The CLI (WP-7) parses the
// command line, builds `StartDeps` from its API client and token file, and maps the outcome
// to an exit code. Nothing here is a service action: the launcher only reads the API.
import type { ApiClient, TakeoverHit } from '@asf/api';

/** Agents `factory start --agent` can open in v0.1. Model access lists more; they come later. */
export const LAUNCHER_AGENTS = ['claude'] as const;
export type LauncherAgent = (typeof LAUNCHER_AGENTS)[number];

/** The own-count warning starts at this many open session pull requests (plan §10, solo default). */
export const OWN_COUNT_WARNING = 2;

export interface StartOptions {
  /** The work item, `ASF-<n>`. */
  key: string;
  /** `--agent`. Only `claude` in v0.1. */
  agent: string;
  /**
   * `--reviewed <commit>`: open exactly this commit of a failed or cancelled run's branch, after
   * the person read the takeover check's hits on the forge (v0.2 §3.6 step 5). A full SHA that is
   * on the fetched run branch, after its merge base. Refused when there is nothing to take over.
   */
  reviewed?: string;
}

/** The subset of the API client the launcher calls (all read-only). */
/**
 * What the launcher calls. `takeover` (CLI door only) records a passed takeover check so the
 * session's read-only `/session` brief read may serve the ended item's brief (v0.2 review M1
 * kept under OAuth); it starts, resumes and writes no run.
 */
export type LauncherApi = Pick<ApiClient, 'status' | 'needsYou' | 'config' | 'takeover'>;

export interface StartDeps {
  api: LauncherApi;
  /**
   * @deprecated v0.3 §3.6: the session token is retired and the MCP config holds no secret. The
   * launcher never reads this field; it stays optional only so v0.2 callers still compile.
   */
  apiToken?: string;
  /** Fixed kit start text (`CorePack.sessionKitText`), written to `--append-system-prompt-file`. */
  kitText: string;
  /**
   * The MCP door on loopback, e.g. `http://127.0.0.1:<mcp port>/mcp`. Default: the default port.
   * Only its origin is used: the session's config always names the read-only `/session` endpoint.
   */
  mcpUrl?: string;
  /** The folder `factory start` runs in: a checkout of the item's app. */
  cwd: string;
  /** The host environment. The child gets it minus the clear list. */
  env: Readonly<Record<string, string | undefined>>;
  /** Unused since v0.3 (no token to date); kept so v0.2 callers still compile. */
  now: () => Date;
  /** One line of output for the person (never a token value, never brief text). */
  out: (line: string) => void;
  /** Where the 0600 MCP config and kit files go (a private folder is made inside). Default: the OS temp folder. */
  tmpDir?: string;
}

export const START_REFUSALS = [
  'unsupported-agent',
  'bad-reviewed',
  'reviewed-without-takeover',
  'takeover-hits',
  'takeover-head-moved',
  'takeover-not-on-branch',
  'takeover-no-merge-base',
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

/** The CLI's exit code for a takeover check with hits (v0.2 §3.6 step 4). */
export const TAKEOVER_HITS_EXIT_CODE = 3;

/** One takeover hit as printed (`path  class`); `note` says why when it is not the path's own class. */
export interface StartHit extends TakeoverHit {
  note?: string;
}

/** What a `takeover-hits` refusal carries: the hits and the commit they were found at. */
export interface TakeoverHitsDetail {
  hits: StartHit[];
  commit: string;
}

export class StartRefused extends Error {
  constructor(
    readonly code: StartRefusalCode,
    message: string,
    readonly detail?: TakeoverHitsDetail,
  ) {
    super(message);
    this.name = 'StartRefused';
  }
}

/** Where the session branch came from: v0.1's default branch, an existing session branch, or a takeover. */
export type StartFrom = 'base' | 'session' | 'takeover';

export type StartOutcome =
  | {
      ok: true;
      worktree: string;
      branch: string;
      created: boolean;
      /** What the worktree was opened from; `commit` is set for a takeover. */
      from: StartFrom;
      commit?: string;
      exitCode: number | null;
      signal: string | null;
    }
  | { ok: false; code: StartRefusalCode; message: string; hits?: StartHit[]; commit?: string };

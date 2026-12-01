// Service-internal contracts (plan §4 "Service-internal contracts", wave 0). Every cross-module
// call between WP-10 (core), WP-11 (intake), WP-12 (runs), WP-13 (publish) and WP-14
// (review, gates) goes through these types, so each module can be built and unit-tested with
// stubs of the others. Doors (CLI, Slack, MCP) never import this file: they use `@asf/api`.
//
// Who implements what:
//   ServiceConfig, AppliedConfig, Http, startService ......... WP-10 (config.ts, apply.ts, http.ts, wiring.ts)
//   HealthReporter ........................................... WP-10 (health.ts)
//   StepExecutor, RunControl, StepInputSource ............... WP-12 (run/)
//   Publisher ................................................ WP-13 (publish/)
//   Gates .................................................... WP-14 (gates/)
//   Module ................................................... each of WP-10..14 exports one
import type { Readable } from 'node:stream';
import type {
  ActionInput,
  ActionOutput,
  Actor,
  CorePack,
  DoorKind,
  EffectiveConfig,
  HttpActionName,
  Mask,
  PublishCheck,
  Repo,
  RunReason,
  SessionInput,
  SpecApi,
  SpecProblem,
  StepInput,
  StepInputSource,
  StepKind,
  StepReport,
  Store,
  TierReason,
} from '@asf/api';
import type { Clock, Forge, Harness, HarnessResult, ModelRoute, Pr, Sandbox, Telemetry } from '@asf/seams';

// ---- configuration ----

/**
 * `~/.config/asf/service.yaml` (0600; plan §3), validated by WP-10's `config.ts`. Holds paths to
 * secrets, never a secret: the App key and API token are read from their files when needed.
 */
export interface ServiceConfig {
  /** The repo whose protected head holds `.factory/`. */
  controlRepo: Repo;
  /** The only requester and acceptor (decision 47). Decisions use the numeric ID. */
  owner: { login: string; id: number };
  githubApp: { appId: number; clientId: string; privateKeyPath: string };
  /**
   * The identity-only GitHub client of the CLI's device flow (review M1): no permissions, so its
   * token proves who signed in and nothing else. Without it every accept is refused.
   */
  identityApp?: { clientId: string; kind: 'github-app' | 'oauth-app' };
  /** A unix-socket Postgres URL (dev-pg.sh form); loopback only. */
  postgres: { url: string };
  /** The VM `ssh` target and key for `sandbox-poc`. */
  vm: { sshTarget: string; sshKeyPath: string; sshConfigPath?: string };
  /** Loopback ports (listeners bind 127.0.0.1 only: invariant 1). */
  ports: { api: number; mcp: number };
  /** Runs started per UTC day (default 10). */
  dailyRunCap: number;
  /** The root-owned pinned harness binary inside the VM, e.g. `/opt/asf/harness/<version>/claude`. */
  harnessBinaryPath: string;
  /** ISO date the owner confirmed extra usage is off; null refuses every run (invariant 1). */
  extraUsageOffConfirmedAt: string | null;
  /** The API bearer token file (0600). Also the session-token HMAC key. */
  apiTokenPath: string;
  /** The Slack door's own API token file (0600; review m2). Absent: the Slack door cannot call. */
  slackApiTokenPath?: string;
  /** Names this process in `runs.claimed_by`. */
  workerId: string;
  environment: 'production' | 'pilot' | 'local';
}

/** The applied `.factory/` (WP-10 `apply.ts`). Every reader fails closed on `null`. */
export interface AppliedConfig {
  /** The last valid applied configuration; null until one applies. */
  current(): EffectiveConfig | null;
  /**
   * Reads the three files at the control repo's protected head and applies them if valid; on a
   * bad commit keeps the last valid version and records `lastFailedCommit` (and its problems).
   * Refuses a commit that changes a tier's model ID.
   */
  refresh(): Promise<{ applied: boolean; commit: string; problems: SpecProblem[] }>;
  /** Problems of the last failed commit, for `config` and `status`. */
  lastProblems(): SpecProblem[];
}

// ---- HTTP ----

/** Who called an action. v0.1: always the owner, through the door named in `x-asf-door`. */
export interface Caller {
  door: Exclude<DoorKind, 'mcp'>;
  owner: { login: string; id: number };
  /** `owner:<id>@<door>`, for the run log. */
  actor: Actor;
}

/**
 * An action handler. Validated input in, output out (WP-10 validates both with the catalogue
 * and masks nothing further: handlers return masked text). Throw `ApiError` to refuse.
 */
export type ActionHandler<N extends HttpActionName> = (
  input: ActionInput<N>,
  caller: Caller,
) => Promise<ActionOutput<N>>;

/**
 * The route table WP-10 builds from the catalogue. Each HTTP action has exactly one handler,
 * from the module named in `ACTION_OWNERS`; WP-10 refuses to start otherwise. WP-10 checks the
 * bearer token and refuses an action the calling door does not hold (`doorHolds`).
 */
export interface Http {
  handle<N extends HttpActionName>(name: N, handler: ActionHandler<N>): void;
}

/** Which module registers which action. */
export const ACTION_OWNERS = {
  request: 'intake',
  accept: 'intake',
  needsYou: 'intake',
  status: 'run',
  kill: 'run',
  pause: 'run',
  resume: 'run',
  retry: 'run',
  config: 'core',
} as const satisfies Record<HttpActionName, ModuleName>;

export type ModuleName = 'core' | 'intake' | 'run' | 'publish' | 'review';

/** A service module (WP-10..14 each export one). `tick` runs from the loop, one at a time, never concurrently with itself. */
export interface Module {
  readonly name: ModuleName;
  register(ctx: ServiceContext, http: Http): void;
  tick?(ctx: ServiceContext): Promise<void>;
  /** Called once at start-up, after migrations and before the first tick (e.g. restart recovery). */
  start?(ctx: ServiceContext): Promise<void>;
}

// ---- steps (WP-12) ----

export interface RunStepRequest {
  kind: StepKind;
  workItemId: string;
  /** Absent only for triage (no run row: decision 23). */
  runId?: string;
  /** Fixed pack sentence, or triage's framed masked request (`CorePack.triageStdin`). */
  stdinText: string;
  /**
   * What `get_step_input` serves while the step runs (build, fix, verify). Held in memory by the
   * executor against the step's run-token hash; never written to argv, env or a file.
   * Absent for triage, which has no tool.
   */
  input?: Exclude<StepInput, SessionInput>;
  /** The app at `commit` (minus `dataBoundaries.deny`) put into the worktree; absent: empty folder (triage). */
  checkout?: { repo: Repo; commit: string };
  /** Wall-clock budget for this step: what is left of `timeoutMinutes` for the run. */
  budgetMs: number;
}

export interface RunStepResult {
  stepId: string;
  /** Parsed by the harness; `structured` not yet validated or masked (the caller does both). */
  result: HarnessResult;
  timedOut: boolean;
  /** True when `RunControl.kill` or `pause(…, killLive)` ended the step. */
  killed: boolean;
  wallMs: number;
  /**
   * The worktree tar (build and fix; also after a timeout or kill, so what exists is published).
   * Fully buffered: the sandbox is already destroyed. Hostile data: only `Publisher` reads it.
   */
  worktree?: Readable;
}

/**
 * Runs one step in one sandbox lifetime (§3 "How one build step runs"): holds the sandbox slot,
 * creates the step row and a run token, checks the harness version against the pin and runs
 * preflight (refusals throw `StartRefused`), puts the checkout, execs `launch`'s plan, gets the
 * worktree, destroys the sandbox, ends the step row. Never publishes.
 */
export interface StepExecutor {
  runStep(i: RunStepRequest): Promise<RunStepResult>;
  /**
   * Runs `publish` (the publish of a step that has ended) as live work of the run (isolation
   * review 5): a `kill` or `pause(…, killLive)` that lands meanwhile aborts `signal` and waits
   * for `publish` to return before it cancels the run, so once the kill returns nothing more is
   * pushed or opened. The publisher checks `signal` before each outside effect.
   */
  holdLive<T>(
    i: { runId: string; workItemId: string; stepId: string },
    publish: (signal: AbortSignal) => Promise<T>,
  ): Promise<T>;
}

/** A start check failed (version, preflight, sandbox). The run does not start; no step output exists. */
export class StartRefused extends Error {
  override readonly name = 'StartRefused';
  constructor(
    readonly check: 'harness-version' | 'preflight' | 'sandbox-refused',
    readonly rules: string[],
  ) {
    super(`start refused: ${check}`);
  }
}

/**
 * The factory was paused before a run's step could start (invariant 16): no step row exists and
 * nothing ran. Triage is not refused this way (intake checks the flag itself before it starts).
 */
export class StepPaused extends Error {
  override readonly name = 'StepPaused';
  constructor() {
    super('step refused: the factory is paused');
  }
}

/** Run-level and factory-level kill switch (WP-12; invariant 16). */
export interface RunControl {
  /** Cancels the run (and its item) with `reason`; ends its live step (sandbox destroyed). Idempotent. */
  kill(runId: string, reason: Extract<RunReason, 'killed' | 'expired' | 'closed'>, actor: Actor): Promise<void>;
  /** Blocks claims; with `killLive`, also ends the live step and cancels its run. */
  pause(reason: string, killLive: boolean, actor: Actor): Promise<void>;
  resume(actor: Actor): Promise<void>;
  /** Whether the factory is paused (claims blocked). */
  paused(): Promise<boolean>;
}

// ---- publish (WP-13) ----

export type PublishResult =
  | { kind: 'published'; commit: string; changedPaths: string[]; prNumber: number; branch: string }
  /** The worktree equals the parent tree: nothing pushed, no PR opened or updated. */
  | { kind: 'unchanged' }
  /** §7 refused it (forbidden path, hidden text, hostile tar, size, moved head). Nothing pushed. */
  | { kind: 'refused'; check: PublishCheck; paths: string[] };

/** Optional input to `publishStep`. */
export interface PublishExtras {
  /**
   * The step's validated `StepReport` (build and fix; absent after a timeout or a bad output).
   * The publisher masks it into the PR body under "Agent's claim (not verified)" (§6).
   */
  report?: StepReport | null;
  /**
   * Aborted when a kill lands during the publish (`StepExecutor.holdLive`). Checked with the run
   * state before the push and before the pull request: an aborted publish throws `run-ended`.
   */
  signal?: AbortSignal;
}

/**
 * Export and publish (§7). Plumbing only in a bare scratch clone of the mirror; never a host
 * working tree; never trusts sandbox git objects. Writes `head_sha`, `pr_number`, the step's
 * `commit_sha` and the `publish.*` log rows itself.
 */
export interface Publisher {
  /** The checkout tar for a step: the app at `commit` minus `deny` (`dataBoundaries.deny`). */
  checkout(i: { repo: Repo; commit: string; deny: readonly string[] }): Promise<Readable>;
  publishStep(runId: string, stepId: string, worktree: Readable, extras?: PublishExtras): Promise<PublishResult>;
}

// ---- gates (WP-14) ----

export interface CiCheckResult {
  passed: boolean;
  /** Tree SHA of `.github` at the protected head; null when it could not be read (fails closed). */
  treeSha: string | null;
  failures: { file: string; line: number | null; rule: string; fix: string }[];
}

export interface TierDecision {
  tier: 'approve-merge' | 'full-review';
  reasons: TierReason[];
}

export interface Gates {
  /** The CI credential check of §11 for one app, cached per `.github` tree SHA. Fails closed. */
  ciCheck(app: string): Promise<CiCheckResult>;
  /** The merge tier of a PR (§12). Missing data gives full review. Pure apart from its inputs. */
  tier(i: {
    app: string;
    pr: Pr;
    checks: { name: string; status: string }[];
    config: EffectiveConfig;
    diffTruncated: boolean;
  }): TierDecision;
}

// ---- health (WP-10) ----

export type FactoryHealth = Extract<ActionOutput<'status'>, { kind: 'factory' }>['health'];

/** Factory health for `status` (WP-12 reads it; WP-10's `health.ts` owns the checks). */
export interface HealthReporter {
  /** Health now: Postgres and config read live; VM, pin and CI check from the last probe. */
  report(): Promise<FactoryHealth>;
}

// ---- the context ----

/** Logging for operators: codes, IDs and numbers only (invariant 15). Never text, never a token. */
export interface ServiceLogger {
  info(event: string, fields?: Record<string, string | number | boolean | null>): void;
  warn(event: string, fields?: Record<string, string | number | boolean | null>): void;
  error(event: string, fields?: Record<string, string | number | boolean | null>): void;
}

export interface ServiceContext {
  readonly config: ServiceConfig;
  readonly store: Store;
  readonly forge: Forge;
  readonly sandbox: Sandbox;
  readonly harness: Harness;
  readonly route: ModelRoute;
  readonly telemetry: Telemetry;
  readonly spec: SpecApi;
  readonly pack: CorePack;
  readonly clock: Clock;
  readonly mask: Mask;
  readonly steps: StepExecutor;
  readonly publisher: Publisher;
  readonly control: RunControl;
  readonly factory: AppliedConfig;
  readonly gates: Gates;
  /** Served to the MCP door (`get_step_input`). */
  readonly stepInputs: StepInputSource;
  /** The host environment preflight checks (`process.env` in main; a fixture in tests). */
  readonly hostEnv: Readonly<Record<string, string | undefined>>;
  readonly log: ServiceLogger;
  readonly health: HealthReporter;
  /**
   * The URL the agent's MCP client is given for `get_step_input`: the MCP door's bound address
   * once it listens (so a test can bind port 0), the configured port before that.
   */
  mcpUrl(): string;
}

/** The adapters `startService` takes; `main.ts` passes real ones, tests pass the seams fakes. */
export interface ServiceAdapters {
  forge: Forge;
  sandbox: Sandbox;
  harness: Harness;
  route: ModelRoute;
  telemetry?: Telemetry;
  clock?: Clock;
  hostEnv?: Readonly<Record<string, string | undefined>>;
  /** For tests: the API token instead of reading `apiTokenPath`. */
  apiToken?: string;
  /** For tests: the Slack door's token instead of reading `slackApiTokenPath` (null: none). */
  slackApiToken?: string | null;
}

export interface RunningService {
  readonly apiUrl: string;
  readonly mcpUrl: string;
  readonly ctx: ServiceContext;
  /** Runs one loop iteration now (tests drive the loop instead of waiting). */
  tick(): Promise<void>;
  stop(): Promise<void>;
}

/** The only entry (WP-10). Binds loopback only; runs migrations check, restart recovery, then the loop. */
export type StartService = (config: ServiceConfig, adapters: ServiceAdapters) => Promise<RunningService>;

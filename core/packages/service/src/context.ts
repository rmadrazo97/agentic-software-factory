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
//
// v0.2 (plan-v0.2 §5), wave B:
//   SessionLane, Handover, the session-review tick ........... V2-4 (session/)
//   Reviewer ................................................. V2-5 (review/)
//   overlayProtected in the checkout; run-less verify steps .. V2-7 (run/, publish/ checkout tar)
//   wiring the three into ServiceContext ..................... V2-9 (main.ts, wiring.ts)
import type { Readable } from 'node:stream';
import {
  type ActionInput,
  type ActionOutput,
  type Actor,
  type CorePack,
  type DoorKind,
  type EffectiveConfig,
  FORBIDDEN_PATHS,
  type HandoverCheck,
  type HttpActionName,
  type Mask,
  type PublishCheck,
  type Repo,
  type RunReason,
  type RunStartFrom,
  type SessionInput,
  type SpecApi,
  type SpecProblem,
  type StepInput,
  type StepInputSource,
  type StepKind,
  type StepReport,
  type Store,
  type TierReason,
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
  /**
   * Review M3: seconds between session-lane polls (slot statuses, session review briefs). Default
   * 60; the config file allows 30 to 3600. The loop itself runs every 2 seconds.
   */
  sessionPollSeconds?: number;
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

/** v0.2: `session` is V2-4's module (the session-review tick); V2-9 places it in `MODULE_ORDER`. */
export type ModuleName = 'core' | 'intake' | 'run' | 'publish' | 'review' | 'session';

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
  /**
   * The app at `commit` (minus `dataBoundaries.deny`) put into the worktree; absent: empty folder (triage).
   *
   * v0.2 (§3.3), a run-less `verify` step (a session review): `runId` is absent, `commit` is the
   * reviewed session head (the executor stores it as the step's `commit_sha` through
   * `startStep({ commitSha })`), and `overlayProtected` is `SESSION_VERIFY_OVERLAY`: every path
   * matching one of those globs (`matchGlob` semantics) is deleted from the checkout and the
   * protected head's version added instead, so a file the protected head lacks is absent.
   * Preflight then compares the worktree with the protected head (not with `run.appCommit`, as
   * there is no run), and holds unchanged. Set only for run-less verify steps.
   */
  checkout?: { repo: Repo; commit: string; overlayProtected?: readonly string[] };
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
  /**
   * The checkout tar for a step: the app at `commit` minus `deny` (`dataBoundaries.deny`).
   * v0.2: with `overlayProtected`, paths matching those globs come from the protected head
   * (the default branch head) instead of `commit`, delete then add (see `RunStepRequest.checkout`).
   */
  checkout(i: {
    repo: Repo;
    commit: string;
    deny: readonly string[];
    overlayProtected?: readonly string[];
  }): Promise<Readable>;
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

// ---- session lane, hand-over, review (v0.2 §3; V2-4, V2-5) ----

/**
 * The globs a session review's checkout takes from the protected head (v0.2 §3.3, invariant 5
 * extended): the harness-config class of v0.1 §7 step 4, at any depth, which is exactly what
 * preflight compares (`run/executor.ts` `harnessConfigHashes`). `.claude/**` and `.mcp.json` at
 * the root are inside it.
 */
export const SESSION_VERIFY_OVERLAY: readonly string[] = FORBIDDEN_PATHS['harness-config'];

/** One open, non-draft session pull request in the lane (v0.2 §3.1, §3.2). */
export interface SessionLanePr {
  /** As `Forge.listOpenPRs` returned it (title untrusted: mask before showing). */
  pr: Pr;
  /** The item key from head branch `session/<key>` (head confirmed by `listBranches`); null otherwise. */
  itemKey: string | null;
  slot: 'held' | 'waiting';
  /** 0 when `held`; for the n-th waiting pull request (by number), n. */
  ahead: number;
}

/**
 * The `session` lane of one app now: a pure function of forge state and the applied config
 * (nothing is stored). Counted: open, non-draft pull requests not authored by the App and
 * authored by the configured owner. v0.2 close-out (review m3): the lane number binds the whole
 * lane, across apps: every app's lane pull requests are ordered by app name, then number, and the
 * first `max` hold a slot. One app (v0.2's ring 0) is exactly §3.2's order. `held` and `waiting`
 * count this app's pull requests; `ahead` is the place in the whole lane's queue.
 */
export interface SessionLaneSnapshot {
  app: string;
  /** `min(attended.maxOpenPRs, ceilings.maxOpenPRs)` of the applied config; 0 with no `attended` lane. */
  max: number;
  held: number;
  waiting: number;
  /** Ordered by pull request number. */
  prs: SessionLanePr[];
}

/**
 * V2-4 (`session/`). Throws when the lane number or the pull request list cannot be read: the
 * caller then grants no slot and changes no status (fail closed, invariant 16). Readers: the
 * session-review tick (V2-4), `needsYou` (V2-6).
 */
export interface SessionLane {
  /**
   * `reads` (review M3): where the open pull requests and branches come from, so one tick or one
   * `needsYou` reads each repository once and shares it (`session/lane.ts` `laneReads`). Absent:
   * the forge, read now.
   */
  snapshot(app: string, reads?: LaneReads): Promise<SessionLaneSnapshot>;
}

/** The two forge reads a lane snapshot is built from (review M3: shared within one tick or one answer). */
export type LaneReads = Pick<Forge, 'listOpenPRs' | 'listBranches'>;

/** Where a new run starts (v0.2 §3.5 step 1). `commit` becomes the run's `appCommit`. */
export interface HandoverStart {
  startFrom: RunStartFrom;
  /** The default branch head (`base`) or the session pull request head, read once. */
  commit: string;
  /** The session pull request (`session-head`); null for `base`. */
  sessionPr: number | null;
}

/**
 * The session head failed the hand-over check (v0.2 §3.5 step 2). Nothing may be created: the
 * caller logs `handover.refused` (`check`, `sessionPr`, `paths.length`) and throws `ApiError`
 * `refused` with rule `SESSION_HEAD_REFUSAL_RULES[check]`. `paths` are repo paths for the log
 * count only; never put them in a message.
 */
export class HandoverRefused extends Error {
  override readonly name = 'HandoverRefused';
  constructor(
    readonly check: HandoverCheck,
    readonly sessionPr: number | null,
    readonly paths: readonly string[] = [],
  ) {
    super(`hand-over refused: ${check}`);
  }
}

/**
 * V2-4 (`session/`). Used by `accept` (V2-6) and `retry` (V2-7) before they create a run. Finds
 * the item's session pull request (§3.1: open, owner-authored, not the App's, head branch exactly
 * `session/<key>` confirmed by `listBranches`, draft or ready) whose author is `requesterId`;
 * with one, scans its diff against the merge base (forbidden paths with the app's
 * `dataBoundaries.deny`, hidden text) and returns `session-head`; without one, the default branch
 * head and `base`. Throws `HandoverRefused` on a failed scan or unreadable data, never guessing a
 * base. Changes only the start commit: the run still reads the stored brief snapshot (inv 13).
 */
export interface Handover {
  resolveStart(i: { key: string; app: string; requesterId: number }): Promise<HandoverStart>;
}

/**
 * V2-5 (`review/`): the v0.1 verify step behind one call, for a run pull request (`runId` set,
 * the v0.1 path) and for a slotted session pull request (no `runId`: a run-less `verify` step on
 * `pr.headSha`, checkout with `SESSION_VERIFY_OVERLAY`). Runs the step, posts the review brief
 * comment and sets `factory/verify` on the reviewed head by the v0.1 rule. Never merges. Posts
 * nothing when the head moved during the step. `briefId` is the item's accepted brief.
 * The session-review tick (V2-4) decides whether to call it (slot, 2-minute rule, attempts,
 * checks finished, daily cap, pause) and logs `session.review`.
 */
export interface Reviewer {
  reviewHead(i: {
    workItemId: string;
    runId?: string;
    repo: Repo;
    pr: Pr;
    briefId: string;
    /**
     * Session reviews (V2-4 request, V2-9): the caller's own "is this head still wanted" check,
     * called after the step and just before `factory/verify` and the comment are written. False,
     * or a throw, posts nothing (the slot was lost during the step: §3.3).
     */
    stillWanted?: () => Promise<boolean>;
    /**
     * Session reviews (review m7): called right after the review brief comment was posted, with
     * its verdict, so the caller records the brief before anything else can fail or restart.
     */
    onPosted?: (verdict: 'pass' | 'concerns' | 'fail') => Promise<void>;
  }): Promise<ReviewHeadResult>;
}

/**
 * Why `reviewHead` made no step (review M2): the session tick backs off that head, logs the
 * reason, and after a few tries gives the head up with a visible status instead of retrying it
 * first forever. Fixed codes only.
 */
export const NOT_REVIEWED_REASONS = [
  'not-ready',
  'no-config',
  'app-ambiguous',
  'no-item',
  'no-accepted-brief',
  'checks-pending',
  'no-merge-base',
  'refused',
  'paused',
  'unreadable',
] as const;
export type NotReviewedReason = (typeof NOT_REVIEWED_REASONS)[number];

export interface ReviewHeadResult {
  /** The review brief comment was posted on `pr.headSha`. */
  posted: boolean;
  /** What `factory/verify` was set to on that head; null when it was not set. */
  statusSet: 'success' | 'failure' | null;
  /** The step's verdict when `posted` (for the `session.review` row); null otherwise. */
  verdict: 'pass' | 'concerns' | 'fail' | null;
  /** Review M2: set when no step ran, saying why. */
  reason?: NotReviewedReason;
}

/** A v0.2 service part that is not wired yet. Every call fails, so a caller fails closed. */
export class NotWired extends Error {
  override readonly name = 'NotWired';
  constructor(readonly part: 'sessionLane' | 'handover' | 'reviewer') {
    super(`${part} is not wired`);
  }
}

/**
 * Placeholders for the three v0.2 parts until V2-9 wires the real ones (and for test contexts
 * that do not use them): each method rejects with `NotWired`. `SessionLane` failing means no slot
 * and no status change; `Handover` failing means no run (callers map it to `unreadable`).
 */
export function notWiredSessionParts(): Pick<ServiceContext, 'sessionLane' | 'handover' | 'reviewer'> {
  return {
    sessionLane: { snapshot: () => Promise.reject(new NotWired('sessionLane')) },
    handover: { resolveStart: () => Promise.reject(new NotWired('handover')) },
    reviewer: { reviewHead: () => Promise.reject(new NotWired('reviewer')) },
  };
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
  /** v0.2: the `session` lane's review slots (V2-4). */
  readonly sessionLane: SessionLane;
  /** v0.2: where `accept` and `retry` start a run (V2-4). */
  readonly handover: Handover;
  /** v0.2: the verify step and review brief of a pull request head (V2-5). */
  readonly reviewer: Reviewer;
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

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
//
// v0.3 (plan-v0.3 §5), wave B:
//   PackSource, Recovery (and the `recovery` module) ......... V3-13 (packs/, recovery/)
//   Parked; the step sequence per route; writeScope, kitFiles  V3-10 (run/)
//   ControlPublisher, Programs, the `onboard` module ......... V3-14 (onboard/, program/)
//   `answer`, accept from a waiting run ...................... V3-9 (intake/)
//   ActionInvoker, OAuth config, wiring the six .............. V3-15 (main.ts, wiring.ts, config.ts)
//
// v0.4 (plan-v0.4 §5), wave B:
//   Exporter (the export tick and the row-to-attrs mapper) .. V4-6 (observe/export*.ts)
//   Digests .................................................. V4-7 (observe/digest*.ts)
//   Retention, the `observe` module .......................... V4-8 (observe/{retention,index}.ts)
//   wiring the three, the observe timers, health's export .... V4-9 (wiring.ts, health.ts, loop.ts, config.ts)
//
// v0.5 (plan-v0.5 §5), wave B:
//   Raises (RaiseSink, the evidence check, the expiry sweep), the `raise` module, `close`
//   ........................................................ V5-6 (raise/, run/)
//   Gates.autoMergeReport and its two call points ........... V5-7 (gates/, review/)
//   wiring `raises`, the evidence and expiry ticks, the door's `raises`  V5-11 (wiring.ts, main.ts, loop.ts)
//
// v0.6 (plan-v0.6 §5), wave B:
//   EgressModule (`plan`, `collect`), the `open` and isolation-floor gates ... V6-8 (egress/, gates/)
//   Reaper, the step order with proxy and harness host, proxy loss .......... V6-9 (reaper/, run/)
//   wiring `proxy`, `harnessHosts`, `egress`, `reaper`, the reaper timer ..... V6-11 (wiring.ts, main.ts, loop.ts)
import type { Readable } from 'node:stream';
import {
  type AcceptVia,
  type ActionInput,
  type ActionInvoker,
  type ActionOutput,
  type Actor,
  type AddOnPackContents,
  type AnswerStepInput,
  type AppTrackerLabelState,
  type AutoMergeBlocker,
  type BuildInput,
  type ConfigView,
  type CorePack,
  type DeployConfig,
  type DepWatchStore,
  type DigestView,
  type DoorKind,
  type EffectiveConfig,
  type EffectiveLane,
  FORBIDDEN_PATHS,
  type HandoverCheck,
  type HttpActionName,
  type IsoWeek,
  type ItemOrigin,
  type LockedPack,
  type Mask,
  type McpAuthMode,
  type MeterMode,
  type ModelRouteName,
  type OnboardReport,
  type PackRefusal,
  type PagedKeys,
  type PublishCheck,
  type RaiseSink,
  type Redactor,
  type ReplayRun,
  type Repo,
  type RunReason,
  type RunStartFrom,
  type SandboxToolSink,
  type ScanInput,
  type SessionInput,
  type SpecApi,
  type SpecProblem,
  type SpecQuestion,
  type StartClass,
  type StepInput,
  type StepInputSource,
  type StepKind,
  type StepReport,
  type Store,
  type TierReason,
  type TriggerStore,
  type VisualStore,
} from '@asf/api';
import type {
  AdvisorySource,
  Clock,
  DependencyScanner,
  DumpStore,
  EgressPlan,
  Forge,
  Harness,
  HarnessHost,
  HarnessResult,
  Meter,
  ModelRoutes,
  Pr,
  ProxyHandle,
  Proxy as ProxySeam,
  Refusal,
  RoutePrep,
  Sandbox,
  SandboxHandle,
  TarEntry,
  Telemetry,
  Tracker,
  UsageRecord,
} from '@asf/seams';
import type { ActingPerson, HeartbeatScript, LaunchAdapters, People } from './launch-context.js';
import type { RegistryMeta } from './watch/registry.js';

export type { ActionInvoker, InvokeCaller } from '@asf/api';
// v0.8 (plan-v0.8 §5): `People`, `HeartbeatScript`, the replay form, `notWiredLaunchParts`.
export * from './launch-context.js';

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
  vm: {
    sshTarget: string;
    sshKeyPath: string;
    sshConfigPath?: string;
    /** Decision 93: slots 2..N, one Lima VM each (each its own key; the ssh config file is shared). */
    slots?: { sshTarget: string; sshKeyPath: string }[];
  };
  /** Loopback ports (listeners bind 127.0.0.1 only: invariant 1). */
  ports: { api: number; mcp: number };
  /** Runs started per UTC day (default 10; AU-11: 1000 in local mode). */
  dailyRunCap: number;
  /**
   * Decision 93: steps live at once (`run.maxLiveSteps`). Parsed as 1 when absent; more needs local
   * mode and as many slot VMs (`vm` plus `vm.slots`; `liveStepsProblem` in `config.ts`).
   */
  run?: { maxLiveSteps: number };
  /** The root-owned pinned harness binary inside the VM, e.g. `/opt/asf/harness/<version>/claude`. */
  harnessBinaryPath: string;
  /** ISO date the owner confirmed extra usage is off; null refuses every run (invariant 1). */
  extraUsageOffConfirmedAt: string | null;
  /** The API bearer token file (0600). Also the session-token HMAC key. */
  apiTokenPath: string;
  /** The Slack door's own API token file (0600; review m2). Absent: the Slack door cannot call. */
  slackApiTokenPath?: string;
  /**
   * v1.x fix-cht-shd: the team chat door's own API token file (0600), read only while
   * `DeployConfig.chat` is set (then required: the start refuses naming `chat door`).
   */
  slackTeamApiTokenPath?: string;
  /**
   * GH-115 part 2: the web console server's own API token file (0600). Absent or missing: nothing
   * passes as the `console` door. The console server holds this file, never `apiTokenPath`.
   */
  consoleApiTokenPath?: string;
  /** Names this process in `runs.claimed_by`. */
  workerId: string;
  /**
   * Review M3: seconds between session-lane polls (slot statuses, session review briefs). Default
   * 60; the config file allows 30 to 3600. The loop itself runs every 2 seconds.
   */
  sessionPollSeconds?: number;
  environment: 'production' | 'pilot' | 'local';
  /**
   * v0.3 §3.6: the MCP door's authorization server, named in its protected-resource metadata
   * (ring 0: GitHub, `https://github.com/login/oauth`, with the App's client ID). Absent
   * (`poc-setup.sh --no-oauth`): OAuth is off and the door refuses every non-run bearer.
   */
  oauth?: { issuer: string; clientId: string; mode?: McpAuthMode };
  /**
   * Remote MCP door (spec 3.1): the public listener a normal Claude chat reaches through the tunnel.
   * `url` is the https origin (the door serves `<url>/mcp`), `clientId` the remote door App's (never
   * the factory App, the sign-in App or `oauth.clientId`), `port` its loopback port, `origins` the
   * exact `Origin` values it accepts. No secret: the App's client secret stays in the owner's
   * connector. Needs `oauth` with GitHub's issuer, `mode: direct`. Absent: no second listener.
   */
  mcp?: { public?: { url: string; clientId: string; port: number; origins: string[] } };
  /**
   * v0.3 §3.5: the pack cache folder (files keyed by content hash, rebuilt from the forge).
   * Default `~/.cache/asf/packs`. Holds no secret.
   */
  packCacheDir?: string;
  /** AU-11 (#18): the forge's bare mirrors; absent: ~/.local/share/asf/mirrors (instance `default`). */
  mirrorRoot?: string;
  /**
   * Spike S3 (plan-v0.3 §12) has not been run; each answer is configurable here and defaults to
   * the safer outcome. `settingsMayLoadMidRun` (S3-1, default `S3_SETTINGS_MAY_LOAD_MID_RUN`,
   * true): publish byte-compares `.claude/**` after every step. `mcpAuthMode` (S3-2, default
   * `S3_DEFAULT_MCP_AUTH_MODE`, `direct`): set `proxy` only after S3-2 failed.
   */
  spikeS3?: { settingsMayLoadMidRun?: boolean; mcpAuthMode?: McpAuthMode };
  /**
   * v0.4 §3.1 step 9: whether trace export is on, and the `deployment.environment.name` it sends
   * (default `environment`). Nothing else: the endpoint and headers come from the four standard
   * `OTEL_*` variables, go to the adapter's constructor in `wiring.ts` only, and are never logged,
   * shown, stored or put in a run's environment (invariant 33). Absent: export off.
   */
  telemetry?: { enabled: boolean; environment?: 'production' | 'pilot' | 'local' };
  /**
   * v0.6 §5: the sandbox adapter and the proxy (E2B Embed, the pinned Envoy, the seat port, the
   * mirrors). Paths and pins only, never a secret. Absent (a v0.5 config): no sandbox and no proxy
   * are configured, so a v0.6 run fails closed (`isolation-unavailable`, `proxy-required`); V6-11
   * parses it from `service.yaml`.
   */
  deploy?: DeployConfig;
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
  /**
   * plan-ofs WP7a (§7.1a): the applied `x-asf.operations` of the current OFS version (`{}` when it
   * sets none); null on a legacy install, whose readers use the service config as before. Optional
   * so a test's stub config need not have it (absent reads as legacy).
   */
  operations?(): Readonly<Record<string, unknown>> | null;
}

// ---- HTTP ----

/**
 * Who called an action. v0.1: always the owner, through the door whose API token matched.
 * v0.3: also `mcp`, an owner OAuth session the MCP door verified, calling through
 * `ActionInvoker` (never `accept`: the invoker refuses it for every door but `cli`).
 */
export interface Caller {
  door: DoorKind;
  owner: { login: string; id: number };
  /** `owner:<id>@<door>`, for the run log. */
  actor: Actor;
  /**
   * `InvokeCaller.sessionUserId`: set only for a call from the MCP door's read-only `/session`
   * endpoint (the verified owner's forge ID). `getStepInput { key }` honours a takeover marker
   * (`store.findTakeover`) only then; the HTTP API never sets it.
   */
  sessionUserId?: number;
  /**
   * v0.8 (3.5; request ahead-v08-people 6): the person behind the call after `people.authorize`
   * (opaque ID and the level read just now). Absent: v0.7's single-owner path.
   */
  person?: ActingPerson;
  /**
   * Inbox `whoami`: the forge user the call's user token named, verified just now. Absent: the
   * door's own token (the owner's credential; on the console, nobody signed in).
   */
  user?: { login: string; id: number };
  /**
   * v1.x ACC (V1x contracts design §3): `page` for an `accept` the accept page makes in-process in
   * a forge session (ACC-1); recorded as `brief.accepted.via`. Absent for every door call: no new
   * door kind (`DOOR_KINDS` stays three, ADR-0003).
   */
  via?: AcceptVia;
  /**
   * AU-1 (plan-autonomy §4.2): the CLI sent `AGENT_SHELL_HEADER` (it runs in an agent session). Read on
   * `request` only, where the item's origin becomes `owner-agent`. Self-reported: an honesty signal.
   */
  agentShell?: boolean;
  /**
   * Remote MCP door P6: the call came through the public listener (`InvokeCaller.remote`). Read on
   * `request` only, where the item's origin becomes `other`, which no standing accept rule (nor the
   * autopilot) ever matches: a person accepts it (spec 5.3). `request` also refuses a design from it
   * and ends its issue with `REMOTE_TRACKER_LINE`.
   */
  remote?: true;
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
  // GH-115 part 3: the owner's adjust (`intake/adjust.ts`) and cancel (`items/cancel.ts`).
  adjust: 'intake',
  cancel: 'intake',
  status: 'run',
  kill: 'run',
  pause: 'run',
  resume: 'run',
  retry: 'run',
  config: 'core',
  // v0.3: `answer` is V3-9's (intake), `getStepInput` over HTTP (`factory brief`) is V3-10's
  // (run, beside `step-inputs.ts`), `onboard` is V3-14's `onboard` module.
  answer: 'intake',
  getStepInput: 'run',
  onboard: 'onboard',
  // The takeover marker (v0.2 review M1 under OAuth): beside `getStepInput`, which honours it.
  takeover: 'run',
  // v0.4 §3.2: the `observe` module (V4-8's `observe/index.ts`, over V4-7's `Digests`).
  digest: 'observe',
  // v0.5 §5: the `raise` module (V5-6's `raise/index.ts`, over `store.closeRaised`).
  close: 'raise',
  // v0.8 §5: the `replay` module (V8-10's `replay/index.ts`).
  replay: 'replay',
  // Inbox reads: who the caller is (`whoami.ts`) beside `config`, finished requests beside `status`.
  whoami: 'core',
  history: 'run',
} as const satisfies Record<HttpActionName, ModuleName>;

/**
 * v0.2: `session` is V2-4's module (the session-review tick); V2-9 places it in `MODULE_ORDER`.
 * v0.3: `recovery` is V3-13's (`Recovery.sweep` at start-up and on each tick, before `run`
 * claims); `onboard` is V3-14's (the `onboard` action; both pull requests merged → `done`).
 * V3-15 places both in `MODULE_ORDER`.
 * v0.4: `observe` is V4-8's (the `digest` action; the export, expiry and prune timers run apart
 * from the loop, V4-9).
 * v0.5: `raise` is V5-6's (the `close` action; the evidence check and the daily expiry, ticked by
 * V5-11's wiring through `ServiceContext.raises`).
 */
export type ModuleName =
  | 'core'
  | 'intake'
  | 'run'
  | 'publish'
  | 'review'
  | 'session'
  | 'recovery'
  | 'onboard'
  | 'observe'
  | 'raise'
  // v0.6: `egress` (V6-8: the plan and the denial collector; no action, no tick) and `reaper`
  // (V6-9: its sweep runs at start and every `REAPER_INTERVAL_MS`, apart from the loop, V6-11).
  | 'egress'
  | 'reaper'
  // v0.8: `replay` (V8-10: the `replay` action; replays wait behind live work).
  | 'replay';

/** A service module (WP-10..14 each export one). `tick` runs from the loop, one at a time, never concurrently with itself. */
export interface Module {
  readonly name: ModuleName;
  register(ctx: ServiceContext, http: Http): void;
  tick?(ctx: ServiceContext): Promise<void>;
  /** Called once at start-up, after migrations and before the first tick (e.g. restart recovery). */
  start?(ctx: ServiceContext): Promise<void>;
  /** Decision 93: awaited by the loop's stop after its last tick (the run module's detached runs). */
  stop?(): Promise<void>;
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
  /**
   * GH-118: triage only, the step's turns for a long request (`triageTurnsFor`; `isTriageTurns`).
   * Absent: the fixed `STEP_LIMITS.triageTurns`.
   */
  triageTurns?: number;
  /**
   * v0.3 §3.4 step 3: fixed pack files (the `onboard` scripts, `CorePack.onboardScripts`) written
   * into the step's harness folder (`STEP_DIRS.harness`) under `pathRel` before exec: beside the
   * worktree, never in it, never exported. The agent reaches them at `HARNESS_DIR_FROM_CWD/<pathRel>`
   * (`OnboardInput.scriptsDir`). `pathRel` must not collide with the harness's own files.
   */
  kitFiles?: readonly { pathRel: string; content: string; mode: number }[];
  /**
   * Autonomy AU-4: the review agent's step. Only with `kind: 'verify'` and a run: the step keeps
   * verify's read-only tools, turns, input and stdin sentence, and takes the locked pack's review
   * kit (`CorePack.autonomy.review`) and the review verdict's output schema instead. A locked pack
   * without the review kit refuses it (`preflight: no-kit-text`).
   */
  reviewAgent?: true;
  /**
   * GH-104 spec 2: verify's turn budget (`verifyTurnsFor` of the diff), set on every verify-kind
   * request `runVerifyStep` makes. The executor launches verify with it (absent: 30); other kinds
   * ignore it.
   */
  maxTurns?: number;
  /**
   * v0.3 §3.1 step 5, §3.4 step 3: the step's write scope (`STEP_WRITE_SCOPE[kind]`, possibly
   * narrowed, e.g. to the run's `specDir(key)`), passed on to publish: any changed path outside it
   * refuses `forbidden-path`. Absent: no scope beyond the forbidden paths (build, fix).
   */
  writeScope?: readonly string[];
}

/**
 * v0.8 (plan §5 "RunStepRequest gains the replay form"; request ahead-v08-replay 5, inv-80): one
 * build step of a replay run, from the stored brief. No work item, no publish, no `raise`, no
 * branch: `replay` is the planned `ReplayRun`, whose literals say so. The executor (V8-9, `run/**`)
 * must, for this form: read the run row named by `runId` (trigger `replay`, `replay_set_id` =
 * `replay.setId`); mint a run token whose MCP tools exclude `raise`; serve `input` only on
 * `get_step_input`; check out `replay.start.appCommit` minus `replay.deny` and the applied deny
 * lists (never the merge commit); start class `background`, meter budget at most
 * `replay.maxBudgetUsd`; never call `holdLive`, the publisher or the forge; return the worktree.
 * Until V8-9 builds it the executor refuses the form (`preflight`, rule `replay-not-built`).
 */
export interface ReplayStepRequest extends Omit<RunStepRequest, 'workItemId' | 'input' | 'kitFiles' | 'writeScope'> {
  workItemId: null;
  runId: string;
  kind: 'build';
  input: BuildInput;
  replay: ReplayRun;
}

/**
 * v0.8 agentic defence (TRG-4, VS-6): the one `scan` step of an `alert` run. No work item, no
 * publish, no branch; the app at the run's `appCommit` minus `dataBoundaries.deny` and the paths an
 * alert run never mounts (`withheldFromAlertRun`). No credential and model-only egress (inv-90).
 */
export interface AlertStepRequest extends Omit<RunStepRequest, 'workItemId' | 'input' | 'kitFiles' | 'writeScope'> {
  workItemId: null;
  runId: string;
  kind: 'scan';
  input: ScanInput;
  alert: true;
}

/**
 * v1.x ASK (wave 1): the one `ask` step of an `ask` run. No work item, checkout, publish or branch:
 * its worktree is the mount (`AGENTS.md` and `context/**` at each readable repo's protected commit,
 * ASK-1); no credential and nothing reachable but the model (ASK-5).
 */
export interface AskStepRequest
  extends Omit<RunStepRequest, 'workItemId' | 'input' | 'kitFiles' | 'writeScope' | 'checkout'> {
  workItemId: null;
  runId: string;
  kind: 'ask';
  input: AnswerStepInput;
  mount: readonly TarEntry[];
  ask: true;
}

/** What `StepExecutor.runStep` takes: an item's step, a replay step, an alert or schedule run's scan step, or an ask run's step (narrow on `workItemId`, then `kind`). */
export type AnyStepRequest = RunStepRequest | ReplayStepRequest | AlertStepRequest | AskStepRequest;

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
  /**
   * AU-19: true when this `triage` or `spec` step was offered the `visual` pack's skills and the
   * `visuals` output field (`visualOutputJsonSchema`); the caller splits the field off before its
   * usual validation (`splitVisuals`). Absent: not offered, and the output is validated as before.
   */
  visualsOffered?: true;
  /**
   * AU-16: true when this `triage` step was asked for `kind` and `risk` (`withClassification`); the
   * caller splits them off before the draft's strict validation (`splitClassification`).
   */
  classificationOffered?: true;
  /**
   * True when this `triage` step's schema had `assumptions`: the caller then takes the field, and
   * refuses it otherwise. Decided once, from the pack text the step started with, because the pack in
   * use can change while the step runs.
   */
  assumptionsOffered?: true;
  /**
   * AU-20: true when this `triage`, `spec` or `verify` step was offered the `visual:explain` skill
   * and the `explain` output field; the caller splits it off before its usual validation
   * (`splitExplain`). Absent: not offered, and the output is validated as before.
   */
  explainOffered?: true;
}

/**
 * Runs one step in one sandbox lifetime (§3 "How one build step runs"): holds the sandbox slot,
 * creates the step row and a run token, checks the harness version against the pin and runs
 * preflight (refusals throw `StartRefused`), puts the checkout, execs `launch`'s plan, gets the
 * worktree, destroys the sandbox, ends the step row. Never publishes.
 */
export interface StepExecutor {
  /** v0.8: also the replay form (`ReplayStepRequest`); see there. */
  runStep(i: AnyStepRequest): Promise<RunStepResult>;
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
    // v0.6 (request V6-9): the sandbox gates, the egress plan and the proxy (`SandboxStartRefused`).
    readonly check:
      | 'harness-version'
      | 'preflight'
      | 'sandbox-refused'
      | 'isolation-floor'
      | 'egress-open-private'
      | 'limits-over-ceiling'
      | 'proxy-refused'
      // v1.x MAP: a reader app's protected head could not be read, or over the reader cap.
      | 'reader-unavailable',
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
  /**
   * v0.8 (3.1, inv-83): whether an app kill (`kill --app`) blocks `app` now. The block is read from
   * the run log, so it survives a restart, until `resume` (every app) or `resume --app`. Throws when
   * the log cannot be read: a caller then starts nothing for any app (fail closed). Every starter
   * checks it: the worker's claim, triage, the item and event polls, the review fix and replay.
   * The run module's control always has it; it is optional only so a test's stub control need not.
   */
  appKilled?(app: string): Promise<boolean>;
}

// ---- publish (WP-13) ----

export type PublishResult =
  | {
      kind: 'published';
      commit: string;
      changedPaths: string[];
      prNumber: number;
      branch: string;
      notesPutBack?: number;
    }
  /**
   * The worktree equals the parent tree: nothing pushed, no PR opened or updated. `notesPutBack` (above
   * too): the step changed that many notes only the service writes, and they were put back.
   */
  | { kind: 'unchanged'; notesPutBack?: number }
  /** §7 refused it (forbidden path, hidden text, hostile tar, size, moved head). Nothing pushed. */
  | { kind: 'refused'; check: PublishCheck; paths: string[] }
  /** Only with `PublishExtras.tree`: the result is another tree. */
  | { kind: 'other-tree' };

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
  /**
   * AU-12: a conflict fix. The step's checkout was `commit`, the merge of `base` into the run's
   * head (`publish/merge.ts`). The publisher makes that merge again itself (a different commit is
   * refused), refuses conflict markers left in `conflicted` (`conflict-unresolved`), and pushes a
   * commit whose parents are the run's head and `base`.
   */
  merge?: { commit: string; base: string; conflicted: readonly string[] };
  /**
   * V1 plan, item 7: the git tree the branch must have (an undo's accepted result). Any other is
   * `other-tree`: nothing is pushed, and no pull request is opened for a commit pushed before.
   */
  tree?: string;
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
    /**
     * v1.x MAP: the run's apps. With app roots in the config, the checkout leaves out the roots
     * of other apps that do not grant them the read (MAP-1); publish uses the same view. Absent
     * or MAP off: every path (as before).
     */
    apps?: readonly string[];
    /**
     * v1.x fix round (correctness review w23 finding 6): false for a read no publish follows (a
     * reader mount, a write-scope or evidence read): the deny list and app view saved for
     * `repo@commit` (invariant 10) stay the worktree checkout's. Absent: remembered, as before.
     */
    remember?: boolean;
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

/**
 * v0.5 3.6: "would auto-merge", report only (`AUTO_MERGE_MODE`, inv-43). `would` holds exactly when
 * `blockers` is empty; blockers are listed each once, in `AUTO_MERGE_BLOCKERS` order.
 */
export interface AutoMergeReport {
  would: boolean;
  blockers: AutoMergeBlocker[];
}

/** `Gates.autoMergeReport`'s input: service-computed facts, plus the `factory/verify` status among `checks`. */
export interface AutoMergeReportInput {
  app: string;
  /** Null when the pull request could not be read (`data-unavailable`). */
  pr: Pr | null;
  /** Checks and statuses on the head, merged; null when they could not be read (`data-unavailable`). */
  checks: { name: string; status: string }[] | null;
  /** The Policy to judge by (only `policy.autoMerge` is read); null when none could be read. */
  config: EffectiveConfig | null;
  diffTruncated: boolean;
  /** The tier `Gates.tier` chose for this head. Taken as given: the report never computes or lowers it. */
  tier: TierDecision;
  /** The item's origin (`WorkItem.origin ?? 'person'`); `agent` always blocks (inv-38). */
  origin: ItemOrigin;
  /** False for a session pull request (`not-a-run`). */
  isRun: boolean;
}

/**
 * The wave-A placeholder of `Gates.autoMergeReport` (V5-0), until V5-7 builds it, and for test
 * gates that never reach it: never `would`, `data-unavailable` (fail closed; report only anyway).
 */
export function notBuiltAutoMergeReport(): AutoMergeReport {
  return { would: false, blockers: ['data-unavailable'] };
}

export interface Gates {
  /**
   * The CI credential check of §11 for one app, cached per `.github` tree SHA. Fails closed.
   * v0.3 §3.4 step 2 (request V3-10): `repo` is an onboarding run's new repo, for an app the
   * applied config does not list yet (the caller read it from the item's request text). When the
   * config lists the app, `repo` must be its repo (else a failure, rule `repo-mismatch`). Without
   * `repo`, an app the config does not list fails `unknown-app`, as before.
   */
  ciCheck(app: string, repo?: Repo): Promise<CiCheckResult>;
  /** The merge tier of a PR (§12). Missing data gives full review. Pure apart from its inputs. */
  tier(i: {
    app: string;
    pr: Pr;
    checks: { name: string; status: string }[];
    config: EffectiveConfig;
    diffTruncated: boolean;
  }): TierDecision;
  /**
   * v0.5 3.6 (V5-7): the report-only auto-merge evaluation, pure. Called when the tier is chosen
   * and again at merge; the caller stores it with `store.setAutoMergeReport`. A model's output
   * (the verify status) can add a blocker and remove none (inv-42); a green status the Policy does
   * not list removes nothing; `diff-coverage` is built in, listed or not (inv-46); a dependency
   * manifest always blocks. It decides nothing: the merge path stays v0.1's (inv-43). V5-7 may
   * pass it through to `@asf/code-health`'s `autoMergeReport` (a `Pr` is structurally its input).
   */
  autoMergeReport(i: AutoMergeReportInput): AutoMergeReport;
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

/** The service parts that may be placeholders until their wave wires them. */
export type WirablePart =
  | 'sessionLane'
  | 'handover'
  | 'reviewer'
  | 'packSource'
  | 'recovery'
  | 'parked'
  | 'controlPublisher'
  | 'programs'
  | 'invoker'
  | 'exporter'
  | 'digests'
  | 'retention'
  | 'raises'
  // v0.6.
  | 'proxy'
  | 'egress'
  | 'reaper';

/** A service part that is not wired yet. Every call fails, so a caller fails closed. */
export class NotWired extends Error {
  override readonly name = 'NotWired';
  constructor(readonly part: WirablePart) {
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

// ---- v0.3: packs, recovery, parked runs, onboarding, Program, the invoker (plan-v0.3 §5) ----

/**
 * The pack was not applied (§3.5, invariant 24). The caller logs `pack.refused { check }`, keeps
 * the last valid version and caches nothing. `check`: `not-allowed` (URL fails `packs.allow`),
 * `fetch` (the locked commit could not be fetched), `hash` (the tree hash differs from the lock),
 * `invalid` (`loadPack` refused the files).
 */
export class PackRefused extends Error {
  override readonly name = 'PackRefused';
  constructor(readonly check: PackRefusal) {
    super(`pack refused: ${check}`);
  }
}

/**
 * V3-13 (`packs/`). Fetches the locked pack with `Forge.mirror` at `l.commit` (never a moving
 * ref), hashes its tree (`SpecApi.treeHash`), compares with `l.contentHash`, loads it with
 * `loadPack` (files only: nothing from the tree is imported, built or executed) and caches it by
 * hash. Throws `PackRefused`. A run reads the pack of its own `factory_commit`'s lock.
 */
export interface PackSource {
  /**
   * `allow`: the `packs.allow` of the configuration the lock came from (`EffectivePolicy
   * .packsAllow`). Apply and the run start check pass the same list (review v0.3-security M2).
   */
  load(l: LockedPack, allow?: readonly string[]): Promise<CorePack>;
  /**
   * v0.8 agentic defence (VS-6): the pinned `security` add-on pack, by the same checks (allow,
   * commit, tree hash), read by `loadAddOnPack` (text only). Absent: no add-on pack can load.
   */
  loadSecurity?(l: LockedPack<'security'>, allow?: readonly string[]): Promise<AddOnPackContents>;
  /** The `security` pack `loadSecurity` last loaded for exactly this lock entry, or null (sync). */
  loadedSecurity?(l: LockedPack<'security'>): AddOnPackContents | null;
  /**
   * v1.x NPR (wave 3 wiring): the pinned `new-product` pack by the same checks (allow, commit, tree
   * hash), its skill read by `loadAddOnPack` and its skill's Markdown files (`packs/new-product.ts`).
   * Absent: the pack cannot load (a pinned version is refused at apply).
   */
  loadNewProduct?(l: LockedPack<'new-product'>, allow?: readonly string[]): Promise<NewProductContents>;
  /**
   * AU-19: the pinned `visual` pack by the same checks (allow, commit, tree hash), its skills read
   * by `loadAddOnPack` (text only). Absent: the pack cannot load (a pinned version is refused at apply).
   */
  loadVisual?(l: LockedPack<'visual'>, allow?: readonly string[]): Promise<AddOnPackContents>;
}

/** v1.x NPR (wave 3 wiring): the pinned new-product pack as a `spec` step reads it (`packs/new-product.ts`). */
export interface NewProductContents {
  /** The skill, as `loadAddOnPack` reads it (text only). */
  readonly pack: AddOnPackContents;
  /** The skill folder's Markdown files but `SKILL.md`, by path inside the folder. */
  readonly files: Readonly<Record<string, string>>;
}

/**
 * V3-13 (`recovery/`): the only restart handling (§3.3). At start-up and on each tick, for every
 * `running` run with no step live in this process: end the stale step `killed` and `destroy`
 * every sandbox `Sandbox.list(runId)` returns; requeue (`store.requeueRun`) when `attempts <
 * MAX_ATTEMPTS` and the forge branch head equals `head_sha` (or neither exists), else fail it
 * `interrupted` (a moved branch fails closed). A run-less `verify` step found `running` is failed
 * as in v0.2. An unreadable head or store means no requeue (invariant 16).
 */
export interface Recovery {
  sweep(): Promise<{ requeued: number; failed: number }>;
}

/**
 * V3-10 (`run/`): parks a run whose `spec` step returned questions (§3.1 step 2): masks them,
 * stores them (`store.parkRun` with `answer`, expiring after `ANSWER_WAIT_EXPIRY_DAYS`); the
 * sandbox is already gone (a step is one sandbox lifetime). Refuses a second round: the caller
 * fails the run `harness` instead of calling this twice.
 */
export interface Parked {
  park(runId: string, stepId: string, q: SpecQuestion[]): Promise<void>;
}

/**
 * V3-14 (`onboard/`): writes the control-repo pull request of an onboarding run (§3.4 step 4) on
 * `controlBranch(key, runId)`, from `SpecApi.renderOnboarding` (validated fields only: the agent
 * writes nothing under `.factory/`), opened before the app-repo pull request. Never merges.
 * Stores the number in `runs.control_pr_number`. Refuses (throws) with a secret finding.
 */
export interface ControlPublisher {
  publishOnboarding(runId: string, r: OnboardReport): Promise<{ pr: Pr }>;
}

/**
 * V3-14 (`program/`): on the merge of a Program run's pull request (§3.2), one child item per spec
 * (`store.createChildItems`: `triaged`, route `brief`, `parent_id`, the requester's). Idempotent
 * per run: a second call returns the same keys and writes nothing. Each child needs its own accept.
 */
export interface Programs {
  /**
   * Fix round (security review m1): each child's brief comes from the merged spec files, read at
   * `mergeSha` (the squash commit, when the service merged) or else at the protected head (a
   * merge by hand: the forge names no commit). Throws a refusal whose `permanent` is true when no
   * child can ever be made (the files are missing, invalid or carry hidden text).
   */
  spawn(runId: string, mergeSha?: string | null): Promise<{ keys: string[] }>;
}

/**
 * Placeholders for the six v0.3 parts until V3-15 wires the real ones (and for test contexts that
 * do not use them): each method rejects with `NotWired`. The invoker rejects every call, `accept`
 * included, so nothing reaches a handler through it.
 */
export function notWiredFullLineParts(): Pick<
  ServiceContext,
  'packSource' | 'recovery' | 'parked' | 'controlPublisher' | 'programs' | 'invoker'
> {
  return {
    packSource: { load: () => Promise.reject(new NotWired('packSource')) },
    recovery: { sweep: () => Promise.reject(new NotWired('recovery')) },
    parked: { park: () => Promise.reject(new NotWired('parked')) },
    controlPublisher: { publishOnboarding: () => Promise.reject(new NotWired('controlPublisher')) },
    programs: { spawn: () => Promise.reject(new NotWired('programs')) },
    invoker: { call: () => Promise.reject(new NotWired('invoker')) },
  };
}

// ---- v0.4: observation (plan-v0.4 §3.1 to §3.5, §5) ----

/**
 * V4-6 (`observe/export*.ts`, `createExporter(ctx)`): one export tick (3.1 step 2). Reads up to
 * `EXPORT_BATCH_MAX` rows after the cursor (`store.exportBatch`), maps each through
 * `exportRuleFor` and the run's fixed columns to the `Telemetry` calls, then `flush()`. Moves the
 * cursor on success, on a permanent failure (counted in `export.failed`) and on an empty batch;
 * backs off to 15 minutes on a retryable one. Runs on its own timer, outside every run
 * transaction; never awaited by the loop that drives runs. **Never throws** (invariant 32): a
 * failure is a count and at most one log row per streak.
 */
export interface Exporter {
  /** `sent`: spans the backend accepted this tick; `backlog`: rows still after the cursor. */
  tick(): Promise<{ sent: number; backlog: number }>;
}

/**
 * V4-7 (`observe/digest*.ts`, `createDigests(ctx)`): the weekly digest of `week` (3.2), from
 * `store.digestRows`, the item table and the forge mirror (reverts), never traces. Stores nothing.
 * `reader` is the caller (the doors' owner); it adds no person field: `DigestView` has none.
 */
export interface Digests {
  build(week: IsoWeek, reader: Caller): Promise<DigestView>;
}

/**
 * V4-8 (`observe/retention.ts`): one sweep (3.4, 3.5). Deletes expired text
 * (`store.deleteExpiredTexts`), redacts old brief bodies (`store.redactBriefs`, skipping a live
 * run's), prunes the run log when due (`store.pruneLog`), and writes `text.expired` when text or
 * briefs changed. Idempotent: a second sweep at the same time changes nothing.
 */
export interface Retention {
  sweep(): Promise<{ texts: number; briefs: number; logRows: number }>;
}

/**
 * Placeholders for the three v0.4 parts until V4-9 wires the real ones (and for test contexts that
 * do not use them): each method rejects with `NotWired`. The export tick is not started at all.
 */
export function notWiredObservationParts(): Pick<ServiceContext, 'exporter' | 'digests' | 'retention'> {
  return {
    exporter: { tick: () => Promise.reject(new NotWired('exporter')) },
    digests: { build: () => Promise.reject(new NotWired('digests')) },
    retention: { sweep: () => Promise.reject(new NotWired('retention')) },
  };
}

// ---- v0.5: raise (plan-v0.5 §3.1 to §3.3, §5) ----

/**
 * V5-6 (`raise/`, `createRaises(ctx)`): agent requests. **No method throws**: a failure is a
 * refusal, a count or a retry on the next tick.
 * - `raise` (`RaiseSink`, behind the MCP door's `raise` tool): resolves the token to its running
 *   step (`store.findRunningStepByTokenHash`), checks 3.1 step 3 in order from the step and the
 *   effective config (never from the door or the harness), scans and masks the payload, and calls
 *   `store.admitRaise` with the pure decision bound in. Answers `{key}` or `{refused}`; a token
 *   with no running step is `not-allowed` (the door answers `not-running` before reaching it).
 * - `checkEvidence`: one due check at a time (`store.pendingEvidence`), by kind (3.2): a fresh
 *   sandbox at the protected head with no harness, token, MCP config or environment; the run log;
 *   `Forge.readProtected`. Stopped by pause and kill; a check cut short counts a try
 *   (`evidenceInterrupted`) and after `EVIDENCE_TRIES` is `unverified`. Sets the label once.
 * - `sweep`: the daily tick, `store.expireRaised` at `now − RAISED_EXPIRY_DAYS`.
 */
export interface Raises extends RaiseSink {
  checkEvidence(): Promise<void>;
  sweep(): Promise<{ expired: number }>;
}

/**
 * The placeholder until V5-11 wires the real part (and for test contexts that do not use it). It
 * never throws, as `Raises` promises: every raise is refused `not-allowed` (no item is made), the
 * evidence check does nothing and the sweep expires nothing. Fail closed: nothing is admitted.
 */
export function notWiredRaiseParts(): Pick<ServiceContext, 'raises'> {
  return {
    raises: {
      raise: async () => ({ refused: 'not-allowed' }),
      checkEvidence: async () => {},
      sweep: async () => ({ expired: 0 }),
    },
  };
}

// ---- v0.6: sandbox and egress (plan-v0.6 §3.3 to §3.6, §5) ----

/**
 * One repository a run mounts, and whether it is private. `null`: unknown (unreadable), which the
 * `open` gate reads as private (fail closed, inv-52).
 */
export interface RepoFacts {
  repo: Repo;
  private: boolean | null;
}

/** `EgressModule.plan`'s input. */
export interface EgressPlanRequest {
  runId: string;
  lane: EffectiveLane;
  route: RoutePrep;
  repos: readonly RepoFacts[];
  /**
   * The credential names the app lists (`apps.<app>.credentials`, v0.8); `null`: unknown. Any
   * credential, or null, refuses `open` (3.6). Always `[]` in v0.6 configurations.
   */
  appCredentials: readonly string[] | null;
  deploy: DeployConfig;
  /**
   * v0.7 (3.5, inv-69): the MCP door the microVM may reach (its port, `MCP_PATH`), for a step with a
   * run token whose harness runs in the microVM; null or absent: no service path at all.
   */
  mcp?: { port: number; path: string } | null;
}

/**
 * V6-8 (`egress/`, `createEgress(ctx)`): the run's egress.
 * - `plan`: pure. Runs the gates of 3.6 first, as refusals with `START_CHECKS` codes
 *   (`egress-open-private` when `lane.sandbox.egress` is `open` and a repo is private or unknown, or
 *   the app lists a credential or that is unknown), then `buildEgressPlan` (`@asf/proxy`) over the
 *   lane's `sandbox` (absent: `DEFAULT_EFFECTIVE_SANDBOX`), `deploy.sandbox.mirrors` and, when
 *   `route.harnessHost` is `seat-box`, `route.passThroughHosts` (else no seat plan). `inject` is
 *   always `[]` (`INJECTION_MODE`, inv-54); the model and login hosts appear only under `seat`.
 * - `collect`: reads `proxy.denials(h)`, labels each host (`deniedHostLabel`), marks `internal`
 *   destinations (the service, Postgres, the host, the metadata address, other sandboxes) and
 *   stores the new counts with `store.addDenials`. **Never throws** (a failure is logged and
 *   retried on the next call); nothing is killed (security).
 */
export interface EgressModule {
  plan(i: EgressPlanRequest): EgressPlan | Refusal[];
  collect(h: ProxyHandle, runId: string): Promise<void>;
}

/**
 * V6-9 (`reaper/`): one sweep (runtime 7, inv-55). Lists `sandbox.list()` and `proxy.list()`,
 * compares them with `store.liveSteps()` and destroys every sandbox and stops every proxy that no
 * `running` step owns, writing `sandbox.reaped {kind}` for each. A live step's pair is untouched.
 * An unreadable store reaps nothing (fail closed: it never guesses ownership).
 */
export interface Reaper {
  /** `harnesses`: steps a harness host still held with no `running` row, killed (review M2). */
  sweep(): Promise<{ sandboxes: number; proxies: number; harnesses: number }>;
}

/**
 * Where a step's harness can run (3.4): `seat-box` on the `seat` route (candidate A), `sandbox`
 * in v0.7. A missing host fails the step closed. Wiring (V6-11) builds the seat box's from
 * `@asf/seat-box`'s `createSeatBox(...).host`.
 */
export type HarnessHosts = Readonly<Partial<Record<HarnessHost['name'], HarnessHost>>>;

/**
 * Candidate A's tools (3.4; request V6-9 §2): `startStep` binds a step's run token to its microVM
 * for the four `factory` tools (the run module's `ExecutorOptions.seatTools`); `tools` is the sink
 * the MCP door serves them from (`McpDoorOptions.tools`). Wiring builds both with
 * `createSeatBox(...)` (V6-11); absent, a step with a run token on the seat box is refused.
 */
export interface SeatTools {
  startStep(i: { runToken: string; handle: SandboxHandle; kind: StepKind; env: Record<string, string> }): {
    end: () => void;
  };
  readonly tools: SandboxToolSink;
}

/**
 * Placeholders for the four v0.6 parts until V6-11 wires the real ones (and for test contexts that
 * do not use them). `proxy.start` rejects `NotWired`, so no v0.6 step can start; `stop`, `list` and
 * `denials` are empty and idempotent. No harness host. `egress.plan` refuses every run
 * (`proxy-refused`); `collect` does nothing (it never throws). The reaper reaps nothing.
 */
export function notWiredSandboxParts(): Pick<ServiceContext, 'proxy' | 'harnessHosts' | 'egress' | 'reaper'> {
  return {
    proxy: {
      adapter: 'not-wired',
      start: () => Promise.reject(new NotWired('proxy')),
      stop: async () => {},
      list: async () => [],
      onExit: () => {},
      denials: async () => [],
    },
    harnessHosts: {},
    egress: {
      plan: () => [{ rule: 'proxy-refused', message: 'egress is not wired' }],
      collect: async () => {},
    },
    reaper: { sweep: async () => ({ sandboxes: 0, proxies: 0, harnesses: 0 }) },
  };
}

// ---- v0.7: the budget (plan-v0.7 3.2 to 3.4, §5) ----

/**
 * What `Budget.mayStart` reads of a start, all derived by the service (never by a run): the route,
 * the class (`START_CLASSES`, 3.3), whether this is a run start or a step start of a running run,
 * the tier's model (a tier with no price row starts nothing, inv-61), and the meter mode the run
 * would get (`DeployConfig.meter.usage[provider]`).
 */
export interface RunFacts {
  route: ModelRouteName;
  kind: 'run' | 'step';
  startClass: StartClass;
  modelId: string;
  meterMode: MeterMode;
}

/**
 * V7-5 (`budget/`, `createBudget(ctx)`): spend counted at the proxy, the run and month caps, the
 * provider-limit check (inv-58 to inv-61, inv-68). Only key routes are metered; on `seat` (until
 * V7-11) `preflight` checks nothing and `mayStart` admits every start.
 * - `preflight`: at service start and at each run start, on a key route: the month under the tier,
 *   the provider limit against the month by meter mode, a dedicated key (3.4); every refusal at once.
 * - `mayStart`: every run start (80% and 100% of the UTC month) and step start (100%); `unpriced`
 *   when the tier's model has no price row.
 * - `meterFor`: the step's `Meter` (`Proxy.start`'s `ModelBinding.meter`); triage has `runId` null.
 * - `price`: one record, in dollars, with the price row in force at `at` (`priceCall`, `@asf/api`).
 * - `sweep`: the day and month notices, and the budget queue's 14-day expiry.
 */
export interface Budget {
  preflight(): Refusal[];
  /**
   * v0.7 review fix C3: `month-unknown` when the month is not known yet (never loaded, stale, a
   * new month not yet loaded): retryable, never read as 100% (the start waits; a running run's
   * next step is never failed for it).
   */
  mayStart(run: RunFacts, now: Date): { ok: true } | { ok: false; reason: 'budget' | 'unpriced' | 'month-unknown' };
  meterFor(step: { runId: string | null; stepId: string }): Meter;
  price(r: UsageRecord, at: Date): number;
  sweep(now: Date): Promise<void>;
  /**
   * v0.7 review fix C3: loads the month now (a start that got `month-unknown` waits on it once).
   * Absent: nothing to load.
   */
  refresh?(now?: Date): Promise<void>;
  /**
   * v0.7 review fix S3/C4: count mode's harness-reported dollars of one step (triage included),
   * capped and stored as evidence, counted in the month at once. Absent: not counted.
   */
  addReported?(step: { runId: string | null; stepId: string }, usd: number): Promise<void>;
  /** v0.7 review fix C10: the provider check's "Needs you" lines (a check older than 35 days). */
  needsYou?(now?: Date): string[];
  /**
   * v0.7 (request V7-8 §2): `ConfigView.budget` without `notices` (the `config` action reads those
   * from the store): null on `seat` or with no applied config. Absent: the `config` view has none.
   */
  view?(now?: Date): ConfigView['budget'];
}

/** Thrown by the placeholder budget's `price` and by its meter's `admit` (fail closed). */
export class BudgetNotWired extends Error {
  override readonly name = 'BudgetNotWired';
  constructor() {
    super('the budget is not wired (V7-5, V7-10)');
  }
}

/**
 * The placeholder until V7-5 and V7-10 wire the real budget (and for test contexts that do not use
 * it). Fail closed on key routes, unchanged on `seat`: `preflight` has nothing to check, a `seat`
 * start passes (plan 3.4) and a key-route start is refused `unpriced`; a meter's `admit` throws (the
 * proxy then refuses every call), `record` and `close` do nothing; `price` throws; `sweep` sends nothing.
 */
export function notWiredBudget(): Budget {
  const meter: Meter = {
    admit: () => Promise.reject(new BudgetNotWired()),
    record: async () => {},
    close: async () => {},
  };
  return {
    preflight: () => [],
    mayStart: (run) => (run.route === 'seat' ? { ok: true } : { ok: false, reason: 'unpriced' }),
    meterFor: () => meter,
    price: () => {
      throw new BudgetNotWired();
    },
    sweep: async () => {},
  };
}

// ---- health (WP-10) ----

export type FactoryHealth = Extract<ActionOutput<'status'>, { kind: 'factory' }>['health'];

/** Factory health for `status` (WP-12 reads it; WP-10's `health.ts` owns the checks). */
export interface HealthReporter {
  /** Health now: Postgres and config read live; VM, pin and CI check from the last probe. */
  report(): Promise<FactoryHealth>;
  /**
   * Decision 93: each slot VM as last probed (VM, rule, toolchains); null or absent with one slot.
   */
  slots?(): { slot: number; vm: 'ok' | 'fail' | 'unknown'; rule?: string; toolchains: string[] | null }[] | null;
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
  /**
   * v0.7 (plan-v0.7 §5; was `route: ModelRoute`): the wired routes by name. A run uses the route its
   * row names (fixed at its start, inv-67); a missing route fails the step closed.
   */
  readonly routes: ModelRoutes;
  readonly telemetry: Telemetry;
  readonly spec: SpecApi;
  /**
   * The pack for triage and session reviews only (V3-15 choice 1): the applied locked pack, or
   * the built-in one before any lock applies. A run's steps never read it: the executor gives
   * them the locked pack's kit and stdin (`lockedPack`), and `step.started` names the pack used.
   */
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
  /** v0.3: the locked core pack, fetched, hashed and loaded (V3-13). */
  readonly packSource: PackSource;
  /** v0.3: the crash sweep, the only restart handling (V3-13). */
  readonly recovery: Recovery;
  /** v0.3: parks a run on its questions (V3-10). */
  readonly parked: Parked;
  /** v0.3: the control-repo pull request of an onboarding run (V3-14). */
  readonly controlPublisher: ControlPublisher;
  /** v0.3: a merged Program run's children (V3-14). */
  readonly programs: Programs;
  /**
   * v0.3: catalogue actions called in-process as a door (the MCP door's tools). `accept` with a
   * door other than `cli` throws `ApiError` `forbidden` (rule `door`) before any handler (§3.8).
   */
  readonly invoker: ActionInvoker;
  /** v0.4: the export tick (V4-6). */
  readonly exporter: Exporter;
  /** v0.4: the weekly digest (V4-7). */
  readonly digests: Digests;
  /** v0.4: text expiry and run-log pruning (V4-8). */
  readonly retention: Retention;
  /** v0.5: agent requests: the `raise` tool's sink, the evidence check and the daily expiry (V5-6). */
  readonly raises: Raises;
  /** v0.6: one proxy per run, two listeners (C5; `EnvoyRunner` in wiring, V6-11). */
  readonly proxy: ProxySeam;
  /** v0.6: where a step's harness runs (3.4; only `seat-box` in v0.6). */
  readonly harnessHosts: HarnessHosts;
  /** v0.6: the run's egress plan and its denial collector (V6-8). */
  readonly egress: EgressModule;
  /** v0.6: orphaned sandboxes and proxies (V6-9). */
  readonly reaper: Reaper;
  /** v0.7: spend, caps, the month and the provider limit (V7-5; `notWiredBudget` until wired). */
  readonly budget: Budget;
  /** v0.8: the tracker door (3.2): items live in the client's tracker (inv-70). */
  readonly tracker: Tracker;
  /**
   * Issue #35: each app tracker's poll label (`apps.<app>.tracker: issues`), for `factory status`.
   * Absent: no app trackers are wired (no `deploy.tracker`); empty: none configured.
   */
  readonly appTrackerLabels?: () => { app: string; repo: Repo; state: AppTrackerLabelState }[];
  /** v0.8: where the nightly `age`-encrypted dump goes (3.1, inv-82). */
  readonly dumpStore: DumpStore;
  /** v0.8: people's levels from host teams and their opaque IDs (3.5, inv-78). */
  readonly people: People;
  /** v0.8: the heartbeat script (3.4), `@asf/heartbeat` itself. */
  readonly heartbeat: HeartbeatScript;
  /**
   * v0.8 agentic defence (plan-v0.8-security §4): the alert path's and the watch's ports. Absent
   * (or a port absent): that module is off. VS-6 wires them; nothing reads them while off.
   */
  readonly defence?: DefencePorts;
  // ---- v1.x PRS (wave 3) ----
  /**
   * The redactor in front of triage (`wiring.redactorFor`), set only while `DeployConfig.redactor`
   * is. Absent: the built-in mask alone, as v0.8 (inv-X-1). Triage asks it before any model reads
   * an item's text; `ok: false` leaves the item queued (PRS-2).
   */
  readonly redactor?: Redactor;
  // ---- end v1.x PRS ----
  /**
   * AU-19: the item visuals a `triage` or `spec` step returned while the `visual` pack was attached
   * (`item_visuals`). Absent: visuals are dropped (logged), never stored.
   */
  readonly visuals?: VisualStore;
  /**
   * The URL the agent's MCP client is given for `get_step_input`: the MCP door's bound address
   * once it listens (so a test can bind port 0), the configured port before that.
   */
  mcpUrl(): string;
}

/**
 * v0.8 agentic defence: the store's own ports (`PgStore.triggers`, `.depWatch`, `.pagedKeys`) and
 * the watch's two adapters (`@asf/advisory-osv`). Each absent: its module is off (inv-X-1).
 */
export interface DefencePorts {
  readonly triggers?: TriggerStore;
  readonly depWatch?: DepWatchStore;
  readonly pagedKeys?: PagedKeys;
  /** OSV at `api.osv.dev` (`depWatch.osv: false`: absent). */
  readonly advisories?: AdvisorySource;
  /** OSV-Scanner, pinned and sandboxed (DW-1's fallback). */
  readonly dependencyScanner?: DependencyScanner;
  /**
   * Decision 82: read-only publish-time lookups at the public npm registry and PyPI (the
   * post-install lockfile check). Absent: every lookup is unknown, so a run that adds a version
   * fails the check (fail closed).
   */
  readonly registry?: RegistryMeta;
}

/** The adapters `startService` takes; `main.ts` passes real ones, tests pass the seams fakes. */
export interface ServiceAdapters extends LaunchAdapters {
  forge: Forge;
  sandbox: Sandbox;
  harness: Harness;
  /** v0.7: the wired model routes (was `route`); `{ seat: SEAT_ROUTE }` until V7-10 wires the key routes. */
  routes: ModelRoutes;
  telemetry?: Telemetry;
  clock?: Clock;
  hostEnv?: Readonly<Record<string, string | undefined>>;
  /** For tests: the API token instead of reading `apiTokenPath`. */
  apiToken?: string;
  /** For tests: the Slack door's token instead of reading `slackApiTokenPath` (null: none). */
  slackApiToken?: string | null;
  /** v1.x fix-cht-shd, for tests: the team chat door's token instead of reading `slackTeamApiTokenPath`. */
  slackTeamApiToken?: string | null;
  /** GH-115 part 2, for tests: the console door's token instead of reading `consoleApiTokenPath` (null: none). */
  consoleApiToken?: string | null;
  /** v0.6: the run proxy (`EnvoyRunner` in `main.ts`; `FakeProxy` or `NodeProxy` in tests). Absent: not wired. */
  proxy?: ProxySeam;
  /** v0.6: harness hosts (the seat box in `main.ts`). Absent: none. */
  harnessHosts?: HarnessHosts;
  /** v0.6: candidate A's tool binding and the MCP door's sink (`createSeatBox` in wiring). Absent: none. */
  seatTools?: SeatTools;
  /** v0.7: the budget (`createBudget`, V7-5). Absent: `notWiredBudget()` (fail closed on key routes). */
  budget?: Budget;
  /** v0.8 agentic defence: the alert path's and the watch's ports (`DefencePorts`). Absent: off. */
  defence?: DefencePorts;
}

/** v0.8 agentic defence: one app's watch run as a caller sees it (`watch/watch.ts`' report, in part). */
export interface DepWatchSummary {
  readonly app: string;
  readonly failed: boolean;
  readonly opened: readonly string[];
  readonly occurrences: number;
  readonly packages: number;
  readonly notWatched: number;
  readonly notChecked: number;
  readonly started: number;
  readonly waiting: number;
}

export interface RunningService {
  readonly apiUrl: string;
  readonly mcpUrl: string;
  /**
   * Remote MCP door (spec 3.1): the public listener's loopback `/mcp` URL (the tunnel's target), or
   * null when `mcp.public` is absent and no second port is bound.
   */
  readonly mcpPublicUrl?: string | null;
  readonly ctx: ServiceContext;
  /**
   * v0.8 (3.1): the operations parts (`ops/index.ts`): the session-hook socket and the minute tick.
   * `tick` runs one pass now (tests drive it instead of the timer).
   */
  readonly ops: { tick(): Promise<void> };
  /**
   * v0.8 agentic defence (VS-6): the hooks route's address (null: off), and the watch run now
   * (`factory-admin depwatch`, every watched app) or its daily tick (tests drive these by hand).
   */
  readonly defence: {
    readonly hooksUrl: string | null;
    watch(): Promise<readonly DepWatchSummary[]>;
    tick(): Promise<readonly DepWatchSummary[]>;
  };
  /**
   * v1.x wave 1: the accept page's origin (null: `DeployConfig.accept` absent, nothing bound) and one
   * clock tick now (tests; with `DeployConfig.schedules` absent it fires nothing and writes nothing).
   */
  readonly accept?: { readonly url: string | null };
  readonly schedules?: { tick(): Promise<{ fired: number; baseline: number; skipped: number }> };
  /** Runs one loop iteration now (tests drive the loop instead of waiting). */
  tick(): Promise<void>;
  stop(): Promise<void>;
}

/** The only entry (WP-10). Binds loopback only; runs migrations check, restart recovery, then the loop. */
export type StartService = (config: ServiceConfig, adapters: ServiceAdapters) => Promise<RunningService>;

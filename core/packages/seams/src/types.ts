// Seam types (plan §4). Full-design shapes: later adapters (E2B, k8s, OpenCode, key route,
// OTel) implement these unchanged. A change here is its own pull request by the wave-0 owner.
// Each seam has a contract suite in `./contract` and a reference fake in `./fakes`.
import type { Readable } from 'node:stream';
import type { Repo, StepKind } from '@asf/api';

export type { Repo, StepKind } from '@asf/api';

// ---- sandbox (C4) ----

export type Isolation = 'vm' | 'gvisor' | 'container';
/** What an adapter delivers. `poc-vm` counts as none of the three (decision 55). */
export type Delivered = Isolation | 'poc-vm';
export type Egress = 'none' | 'package-mirrors' | 'open';

export interface ProxySpec {
  url: string;
  caPem: string;
}

/** A fail-closed refusal. `rule` is a code; `message` fixed text; `path` when a file is the cause. */
export interface Refusal {
  rule: string;
  message: string;
  path?: string;
}

/** IDs match `[A-Za-z0-9-]+` (the runner's argument rule). */
export interface SandboxHandle {
  id: string;
  runId: string;
  stepId: string;
}

export interface ExecReq {
  argv: string[];
  /** Exactly the child's environment: nothing is inherited or added. */
  env: Record<string, string>;
  /** Relative to the step folder (e.g. `STEP_DIRS.worktree`). */
  cwdRel: string;
  stdin?: string;
  /** Enforced inside the sandbox too (the in-VM `timeout`), so it holds if the service dies. */
  timeoutMs: number;
}

export interface ExecRes {
  /** Null when killed by a signal (timeout included). */
  exitCode: number | null;
  /** At most `EXEC_STDOUT_CAP_BYTES` (cut, never failed). */
  stdout: string;
  /** At most `EXEC_STDERR_CAP_BYTES`. Never logged (invariant 15). */
  stderr: string;
  timedOut: boolean;
}

/**
 * The sandbox seam. Invariants (sandbox contract):
 * - every `exec` ends by killing every process the run user owns, timeout or not;
 * - `destroy` ends every process of the run and removes the step folder; idempotent;
 * - `getFiles` returns the worktree as tar data: tracked and untracked files, no `.git`, no
 *   ignored files, symlinks as links; the service treats it as hostile data.
 */
export interface Sandbox {
  readonly adapter: string;
  delivers(): { isolation: Delivered; egress: Egress };
  /** Throws `SandboxRefused` (with every refusal) when a fail-closed check fails. */
  create(
    runId: string,
    stepId: string,
    opts: { image?: string; size?: string; proxy?: ProxySpec },
  ): Promise<SandboxHandle>;
  /**
   * Extracts a tar stream into `destRel` of the step folder. When `destRel` is
   * `STEP_DIRS.worktree`, the sandbox also runs `git init` and makes a base commit there.
   */
  putFiles(h: SandboxHandle, tar: Readable, destRel: string): Promise<void>;
  exec(h: SandboxHandle, req: ExecReq): Promise<ExecRes>;
  /** A tar stream of the worktree at `srcRel`. */
  getFiles(h: SandboxHandle, what: { kind: 'worktree'; srcRel: string }): Promise<Readable>;
  /** Ends every process of the run and removes the folder. Idempotent. */
  destroy(h: SandboxHandle): Promise<void>;
  /** Live handles, of one run or all (the reaper and restart recovery). */
  list(runId?: string): Promise<SandboxHandle[]>;
}

// ---- harness (C4) ----

export interface LaunchPlan {
  argv: string[];
  env: Record<string, string>;
  stdin: string;
  /**
   * Files the service writes to the step's harness folder (`STEP_DIRS.harness`) before exec.
   * `pathRel` is relative to that folder; argv refers to them as `HARNESS_DIR_FROM_CWD/<pathRel>`.
   */
  files: { pathRel: string; content: string; mode: number }[];
}

export type HarnessErrorCode = 'max-turns' | 'plan-limit' | 'bad-output' | 'crash';

/** Parsed harness output. No free text: `structured` is validated and masked by the service. */
export interface HarnessResult {
  ok: boolean;
  turns: number;
  structured?: unknown;
  reportedCostUsd?: number;
  permissionDenials: number;
  errorCode?: HarnessErrorCode;
}

export interface PreflightInput {
  /** The service's own environment (the variables a run would inherit on a naive start). */
  hostEnv: Record<string, string | undefined>;
  /** Path → sha256 hex of harness config files (`.claude/**`, `.mcp.json`) at the protected head. */
  protectedFiles: Map<string, string>;
  /** Path → sha256 hex of the same files in the worktree about to run. */
  worktreeFiles: Map<string, string>;
}

export interface LaunchInput {
  kind: StepKind;
  modelId: string;
  /** Used for build and fix; triage and verify use their fixed turns (`STEP_TOOLS`). */
  maxTurns: number;
  /** Absent only for triage. */
  mcp?: { url: string; token: string };
  /** The step's output JSON Schema (`stepOutputJsonSchema(kind)`). */
  outputSchema: object;
  /** Fixed kit text from the pack (`CorePack.kitText[kind]`). */
  kitText: string;
  /** Fixed sentence, or triage's masked request. The only place it may appear is `LaunchPlan.stdin`. */
  stdinText: string;
  /**
   * v0.5 §3.1 step 1: also allow the `raise` tool (`RAISE_TOOL_ID` added to `--allowedTools`; the
   * `factory` MCP server already serves it to the run token). Only for `build` and `fix`: a harness
   * throws for any other kind. The run module sets it only when the effective agent's `tools` and
   * `ceilings.tools` both hold `raise`; absent or false: no raise tool. The service checks the same
   * again on every call, so a fooled harness changes nothing.
   */
  raise?: boolean;
}

/**
 * The harness seam. Invariants (harness contract): argv inside the closed set of §6; the
 * environment holds only `HARNESS_ENV_KEYS`; stdin text and tokens appear nowhere else
 * (the MCP token only in the MCP config file); one refusal per clear-list variable set.
 */
export interface Harness {
  readonly type: string;
  /** Variables that refuse a start (`CLAUDE_CLEAR_LIST` for `claude-code`). */
  readonly clearList: readonly string[];
  /** The harness version in the sandbox (`--version`). */
  version(sb: Sandbox, h: SandboxHandle): Promise<string>;
  preflight(i: PreflightInput): Refusal[];
  launch(i: LaunchInput): LaunchPlan;
  /** Never throws: anything unparseable is `{ ok: false, errorCode: 'bad-output' }`. */
  parseResult(stdout: string): HarnessResult;
}

// ---- forge (C9) ----

export interface Pr {
  number: number;
  /** The PR title as the forge holds it (untrusted: mask before showing). */
  title: string;
  headRef: string;
  headSha: string;
  baseSha: string;
  state: 'open' | 'closed' | 'merged';
  draft: boolean;
  authorId: number;
  files: string[];
  additions: number;
  deletions: number;
  /** Null while the forge is computing it: callers treat null as "not mergeable" (fail closed). */
  mergeable: boolean | null;
}

export type ForgeCheckStatus = 'pending' | 'success' | 'failure' | 'neutral';
export type ReviewState = 'approved' | 'changes_requested' | 'commented';

export interface Review {
  id: number;
  authorId: number;
  state: ReviewState;
  commitSha: string;
  body: string;
}

export interface BranchRules {
  requiresPR: boolean;
  approvals: number;
  codeOwnerReview: boolean;
  /** Null when the forge does not say (treated as "can bypass": fail closed). */
  appCanBypass: boolean | null;
  /**
   * v0.5 §5: the status checks the default branch's rulesets require, by name (e.g. `code-health`,
   * `diff-coverage`). Null when the forge does not say (an unreadable ruleset, spike S5-2): the
   * onboarding gap then reads "check by hand", never "required".
   */
  requiredChecks: string[] | null;
}

/**
 * The forge seam. Invariants (forge contract): the mirror is bare with hooks off; `push` only to
 * `factory/**`, never forced, failing closed on a moved head; `merge` (squash) only on the
 * expected head; reviews carry the author's numeric ID and commit.
 */
export interface Forge {
  /** A bare mirror, fetched now, `core.hooksPath=/dev/null`. The service runs plumbing only in it. */
  mirror(r: Repo): Promise<{ gitDir: string }>;
  defaultBranch(r: Repo): Promise<{ name: string; sha: string }>;
  /** Files at the default branch head; null for a missing path. `commit` is that head. */
  readProtected(r: Repo, paths: string[]): Promise<{ commit: string; files: Map<string, Buffer | null> }>;
  /**
   * Pushes `commit` (an object in `gitDir`) to `branch`. Refuses (`ForgeError`) a branch outside
   * `factory/**` (`refused-branch`), a head other than `expectHead` (null: must not exist) (`head-moved`),
   * and a non-fast-forward (`not-fast-forward`). Never forces.
   */
  push(r: Repo, gitDir: string, commit: string, branch: string, expectHead: string | null): Promise<void>;
  /** Opens a PR from `branch` to the default branch, or updates the open one's title and body. */
  openOrUpdatePR(r: Repo, i: { branch: string; title: string; body: string }): Promise<Pr>;
  getPR(r: Repo, n: number): Promise<Pr>;
  listOpenPRs(r: Repo): Promise<Pr[]>;
  listBranches(r: Repo): Promise<{ name: string; sha: string; authorId: number | null }[]>;
  /** Check runs and commit statuses on `sha`, merged, the latest per name. */
  checks(r: Repo, sha: string): Promise<{ name: string; status: ForgeCheckStatus }[]>;
  setStatus(
    r: Repo,
    sha: string,
    context: string,
    state: 'pending' | 'success' | 'failure',
    description: string,
  ): Promise<void>;
  reviews(r: Repo, n: number): Promise<Review[]>;
  /** Squash-merges only if the head is `expectHeadSha` (`head-mismatch` otherwise). */
  merge(r: Repo, n: number, expectHeadSha: string, title: string): Promise<{ sha: string }>;
  comment(r: Repo, n: number, body: string): Promise<void>;
  /**
   * v0.3 §3.3 (request V3-11): the bodies of the comments the App itself wrote on PR `n`, oldest
   * first; never another author's (a person or another App), so a pasted stamp cannot stand for
   * the factory's own comment. Used to find stamped comments before posting one again.
   */
  ownComments(r: Repo, n: number): Promise<string[]>;
  /** One `GET /user` with the person's token. Throws `ForgeError('bad-token')` on any failure. Never stores the token. */
  verifyUserSession(userToken: string): Promise<{ login: string; id: number }>;
  installation(r: Repo): Promise<{ permissions: Record<string, string>; ownerId: number; private: boolean }>;
  branchRules(r: Repo, branch: string): Promise<BranchRules>;
  /** Tries to create `ref` outside `factory/**` as the App; `refused` is the safe answer. A created ref is deleted again. */
  probeRefCreate(r: Repo, ref: string): Promise<'refused' | 'created'>;
}

// ---- model route (C10) ----

export interface ModelRoute {
  readonly name: string;
  /** False for `seat` (spend recorded as "seat, uncounted"). */
  readonly countsSpend: boolean;
  prepare(run: { runId: string }): Promise<{ env: Record<string, string>; proxy?: ProxySpec }>;
}

// ---- telemetry (C11) ----
// Only telemetry's allow-listed fields (telemetry: "Attribute allow-list"). No names, emails,
// text, URLs or paths. v0.1 shipped the type and `noopTelemetry`. v0.4 (plan-v0.4 §3.1, §5): every
// span is built from `run_log` rows by the export tick, which passes each row's ID (`logId`, the
// derived span ID) and time (`at`, the span is backdated to it), and the run's fixed columns
// (`run`) so every span carries the trace-level allow-list without the adapter looking anything
// up (request ahead-v04-otlp item 1). `@asf/api`'s `ATTRIBUTE_ALLOW_LIST` (re-exported here) is
// the list; the adapter drops and counts anything else.

export interface RunAttrs {
  runId: string;
  workItemKey: string;
  app: string;
  agent: string;
  lane: string;
  trigger: string;
  harness: string;
  providerPlan: string;
  appCommit: string;
  factoryCommit: string;
  /**
   * Opaque requester ID: the owner's `person_ids` UUID (`StoreQueries.opaqueId`); never a name,
   * login, email or forge ID. v0.4: absent for anyone else (request V4-6): no ID is passed.
   */
  requesterId?: string;
  environment: 'production' | 'pilot' | 'local';
  /** Set on `endRun` only. */
  outcome?: 'done' | 'failed' | 'cancelled';
  reason?: string;
  /** v0.4: when the row was written; the span is backdated to it. Default: the clock's now. */
  at?: Date;
  /** v0.4: the `run_log` row the span is built from (derived span ID, plan 3.1 step 3). */
  logId?: number;
}

/** v0.4: the run's fixed columns, joined by the export mapper to every row of the run. */
export type RunFields = Omit<RunAttrs, 'outcome' | 'reason' | 'at' | 'logId'>;

export interface StepAttrs {
  /**
   * v0.4: absent for a run-less step (triage, a session review's `verify`): it goes on the day's
   * `factory` trace with `session.id` set from `workItemKey` (plan 3.1 step 4).
   */
  runId?: string;
  /** v0.4: the item key of a run-less step (`session.id`). */
  workItemKey?: string;
  stepId: string;
  kind: StepKind;
  startedAt: Date;
  endedAt: Date;
  exitCode: number | null;
  timedOut: boolean;
  /** 1 when a `build` or `fix` step's `run_steps.commit_sha` is set, else 0 (plan 3.1 step 4). */
  commitsExported: number;
  /** v0.4: the `step.ended` row. The step's span ID derives from `stepId`, not from this. */
  logId?: number;
  /** v0.4: the run's fixed columns (absent for a run-less step). */
  run?: RunFields;
}

/** One per step on `seat`, from the harness result: marked evidence, not truth (no proxy log). */
export interface GenAttrs {
  /** v0.4: absent for a run-less step's generation, like `StepAttrs.runId`. */
  runId?: string;
  /** v0.4: a run-less step's item key (`session.id`), like `StepAttrs.workItemKey` (request V4-2). */
  workItemKey?: string;
  stepId: string;
  /** Absent when no model is known (request V4-2): never invented. */
  model?: string;
  turns: number;
  reportedCostUsd?: number;
  source: 'harness-result' | 'proxy';
  inputTokens?: number;
  outputTokens?: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  /** v0.4: the `step.ended` row's time. */
  at?: Date;
  /** v0.4: the `step.ended` row (span ID `log:<id>`; the step span uses `step:<id>`). */
  logId?: number;
  /** v0.4: the run's fixed columns. */
  run?: RunFields;
}

export interface EventAttrs {
  /** A telemetry security event name, e.g. `gate.refused`, `publish.refused`, `merge.decision`, `kill_switch`. */
  event: string;
  runId?: string;
  stepId?: string;
  decision?: string;
  reason?: string;
  /** Fixed codes, registered names, hosts and counts only. */
  extras?: Record<string, string | number | boolean>;
  /** v0.4: when the row was written. */
  at?: Date;
  /** v0.4: the `run_log` row (span ID `log:<id>`). */
  logId?: number;
  /** v0.4: a run-less event's work item (`session.id` on the `factory` trace). */
  workItemKey?: string;
  /** v0.4: the run's fixed columns. */
  run?: RunFields;
}

/** What one `flush` sent: spans accepted, and spans the backend or the adapter refused (counted lost). */
export interface FlushResult {
  sent: number;
  rejected: number;
}

export interface Telemetry {
  /** The five calls never throw and never block: they only build and buffer. */
  startRun(a: RunAttrs): void;
  step(a: StepAttrs): void;
  generation(a: GenAttrs): void;
  event(a: EventAttrs): void;
  endRun(a: RunAttrs): void;
  /**
   * v0.4: sends what the five calls buffered, then empties the buffer whatever happens (the export
   * tick rebuilds from the log on retry). Rejects with `ExportFailed` only, whose message names
   * the status and never the endpoint, a header or the response. Nothing the backend answers acts
   * (invariant 37): only a partial success's rejected-span count is read.
   */
  flush(): Promise<FlushResult>;
}

// ---- clock ----

/** The service's only time source, so tests drive expiry, limits and the daily cap. */
export interface Clock {
  now(): Date;
  sleep(ms: number): Promise<void>;
}

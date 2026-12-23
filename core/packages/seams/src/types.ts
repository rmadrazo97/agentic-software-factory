// Seam types (plan §4). Full-design shapes: later adapters (E2B, k8s, OpenCode, key route,
// OTel) implement these unchanged. A change here is its own pull request by the wave-0 owner.
// Each seam has a contract suite in `./contract` and a reference fake in `./fakes`.
import type { Readable } from 'node:stream';
import type {
  AnswerClass,
  ForgeAdvisory,
  ForgeEvent,
  ForgeReviewEvent,
  GitHubRole,
  ItemComment,
  KeyRouteName,
  MeterMode,
  ModelRefusal,
  OrgRoster,
  Repo,
  RepoPermission,
  RunStepKind,
  StepKind,
} from '@asf/api';
import type { LockfileRef } from './advisory.js';
import type { ProtectedTree } from './protected-tree.js';

export type {
  AnswerClass,
  ForgeAdvisory,
  ForgeEvent,
  ForgeReviewEvent,
  ForgeTeam,
  KeyRouteName,
  MeterMode,
  ModelAccount,
  ModelRefusal,
  ModelRouteName,
  OpenRouterRouteConfig,
  OrgRoster,
  PriceRow,
  Prices,
  Repo,
  RepoPermission,
  SpikeResult,
  StartClass,
  StepKind,
} from '@asf/api';

// ---- forge: a person's access to one repository ----

/**
 * What `Forge.permission` answers for one person on one repository.
 * - `permission`: decision 60's field, unchanged (GitHub's legacy `permission`: `maintain` folds
 *   into `write`, `triage` into `read`). What today's level paths read.
 * - `roleName`: GitHub sign-in (plan item 5, decision github-signin §5.5): the person's base role
 *   among GitHub's five, or `null` for no role. A custom role counts as its base role. GitHub: from
 *   the answer's `user.permissions` booleans, never from `role_name` (a custom role's own name) or
 *   `permission` (it folds two roles away). On a public repository GitHub answers `read` for any
 *   account (spike §1), so `read` is given only when the collaborator check answers 204, and a 404
 *   is `null`; a check that failed throws (fail closed). Nothing reads it until `access.fromGitHub`
 *   is on (plan item 6 onward).
 */
export interface RepoAccess {
  readonly permission: RepoPermission;
  readonly roleName: GitHubRole | null;
}

// ---- sandbox (C4) ----

export type Isolation = 'vm' | 'gvisor' | 'container';
/**
 * What an adapter delivers. `poc-vm` counts as none of the three (decision 55). v0.6: `poc-vm`
 * stays until V6-12 deletes `sandbox-poc` (it must compile through waves A to D).
 */
export type Delivered = Isolation | 'poc-vm';
export type Egress = 'none' | 'package-mirrors' | 'open';

/**
 * Where a sandbox (or the seat box) reaches its run's proxy: `http://<address>:<port>` with an
 * explicit port and no credentials, and the per-sandbox CA (PEM; empty when no TLS is ended).
 */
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
    /**
     * Decision 93: `slot` is the sandbox slot the caller holds (1-based; absent: 1). An adapter
     * with one place for steps ignores it; local mode's slot sandbox runs the step in that slot's VM.
     */
    opts: { image?: string; size?: string; proxy?: ProxySpec; slot?: number },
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

/**
 * v0.6 (plan-v0.6 §5): whether an adapter's network boundary is real. `simulated`: a local process
 * (`FakeSandbox`, the fake E2B server) that cannot close the network; the boundary group of
 * `egressContract` is then reported as skipped, never as passed (inv-48). Only `real` runs it.
 */
export type Boundary = 'real' | 'simulated';

// ---- egress (C5, v0.6 plan §3.3, §5) ----

/**
 * One credential the proxy adds for one registered host (identity 3). Bound to `host`, the listed
 * `methods` and requests whose normalised path starts with `pathPrefix`. `header` is the header the
 * secret is written to (over any the sandbox sent); `secretRef` names the secret in `Proxy.start`'s
 * map. The secret value is never in this record. Built and tested, never wired in v0.6
 * (`INJECTION_MODE = 'off'`, inv-54): every service plan has `inject: []`.
 */
export interface InjectRule {
  host: string;
  methods: string[];
  pathPrefix: string;
  header: string;
  secretRef: string;
}

/**
 * What one run may reach, per listener (plan-v0.6 §3.3). Pure data from `buildEgressPlan`; the
 * Envoy renderer and the reference proxy read only this. `sandbox` never holds a seat host and has
 * no `passThrough` (inv-51); `seat` is null when the route has no seat box.
 * - `mirrors`: TLS ended with the per-sandbox CA, `GET` and `HEAD` only, the sandbox's
 *   `Authorization`, `Cookie` and `Proxy-Authorization` removed (security 4: read-only).
 * - `tunnels`: `allowHosts`, a `CONNECT` tunnel to port 443, host match only.
 * - `open`: a tunnel to 443 for any public host (only after the `open` gate); private, link-local
 *   and metadata ranges are still denied after resolution.
 * - `seat.passThrough`: the model and login hosts, on the seat listener only (decision 47).
 * Everything else is a `403`, logged as a denial.
 */
export interface EgressPlan {
  runId: string;
  sandbox: { mirrors: string[]; tunnels: string[]; open: boolean; inject: InjectRule[] };
  seat: { passThrough: string[] } | null;
  /**
   * v0.7 (plan-v0.7 §5, 3.1): the key route's rule on the sandbox listener: the model host, `POST`,
   * exact paths, the key injected from `secretRef` (never with `seat`: `buildEgressPlan` refuses
   * both, inv-64). Absent or null: no model rule, no key anywhere. `Proxy.start` refuses a plan
   * with a rule and no `ModelBinding`, or a binding and no rule.
   */
  model?: ModelRule | null;
  /**
   * v0.7 (3.5, call 6; inv-69): the one service path the sandbox may reach, the MCP door (`POST`,
   * `path` only, nothing injected), when the harness runs in the microVM. Absent or null: none.
   */
  mcp?: { port: number; path: string } | null;
}

/** A running proxy: the sandbox listener and (with a seat plan) the seat listener, two ports. */
export interface ProxyHandle {
  id: string;
  runId: string;
  sandbox: ProxySpec;
  seat: ProxySpec | null;
}

/** One denied destination of a run and how often it was asked for. `host` is hostile data. */
export interface ProxyDenial {
  host: string;
  port: number;
  count: number;
}

/**
 * The proxy seam (C5): one process per run with two listeners (plan-v0.6 §3.1, call 3). Invariants
 * (`proxyContract`): default deny; mirrors read-only; an injected secret reaches only its rule and
 * appears in no handle, log, denial or error (inv-52, inv-54); `stop` idempotent.
 */
export interface Proxy {
  readonly adapter: string;
  /**
   * v0.7 review fix W2: true when this adapter can carry a model rule (the key, the meter, the
   * request guard). Absent or false: a key-route step is refused at `start`, and service start-up
   * says so (`EnvoyRunner`, until spikes T-1 and ID-1).
   */
  readonly carriesModelRule?: boolean;
  /**
   * Throws `ProxyRefused` (every refusal at once) when the plan or a secret fails its checks.
   * v0.7 (plan-v0.7 §5): `model` binds `plan.model` to the step's meter and route; required exactly
   * when the plan has a model rule (see `ModelBinding`). Adapters before V7-4 take two arguments
   * and refuse any plan with a model rule.
   */
  start(plan: EgressPlan, secrets: Record<string, string>, model?: ModelBinding): Promise<ProxyHandle>;
  /**
   * v0.7 (plan-v0.7 3.1 "Lease", identity 7; request V7-6 #3): a renewed lease reaches the running
   * proxy: each named secret's value is replaced (Envoy: the SDS file rewritten). Only names the
   * proxy already holds; throws `ProxyRefused` on an unknown name or an unusable value and changes
   * nothing then. Absent: the proxy keeps the value it started with until it stops.
   */
  renew?(h: ProxyHandle, secrets: Record<string, string>): Promise<void>;
  /**
   * v0.7 (review fix S6; identity 9): the lease ended or lapsed. The proxy drops every secret it
   * holds for `h` and refuses (403, nothing forwarded) every later request that would carry one,
   * on metered and unmetered paths alike, while the proxy itself may live on (a quarantined
   * sandbox keeps its proxy). Idempotent; an unknown handle is a no-op. Absent: `stop` is the only end.
   */
  revoke?(h: ProxyHandle): Promise<void>;
  /** Idempotent. */
  stop(h: ProxyHandle): Promise<void>;
  /** Live proxies, of one run or all (the reaper and restart recovery). */
  list(runId?: string): Promise<ProxyHandle[]>;
  /** `cb` runs once when the proxy exits by itself (a crash); not after `stop`. */
  onExit(h: ProxyHandle, cb: () => void): void;
  denials(h: ProxyHandle): Promise<ProxyDenial[]>;
}

/** The seat listener as the seat box reaches it (`DeployConfig.proxy.seatPort`; inv-48). */
export interface SeatListener {
  /** The address the seat box reaches the listener on (an IP literal or a host name). */
  host: string;
  port: number;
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
  /**
   * Used for build and fix; verify uses it within its bounded range (`STEP_TOOLS.verify.maxTurns`,
   * 30 to 60; anything else is refused); triage and the other fixed kinds use their fixed turns.
   */
  maxTurns: number;
  /**
   * GH-118: triage only, its turns for a long request (`isTriageTurns`: from
   * `STEP_LIMITS.triageTurns` to `STEP_LIMITS.triageTurnsMax`). Absent: the fixed `triageTurns`.
   * A harness throws when it is set on another kind or out of range.
   */
  triageTurns?: number;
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
  /**
   * v0.6 §3.4 (inv-51): where the harness runs. `seat-box`: candidate A's step table
   * (`SEAT_BOX_STEP_TOOLS`): an empty `--tools` list for every kind and `--allowedTools` of
   * `factory` MCP tool IDs only (the kind's sandbox tools, `get_step_input`, and `raise` per the
   * flag above). Absent or `sandbox`: `STEP_TOOLS`, the v0.5 in-sandbox path, until V6-12.
   * `harnessSeatContract` checks it (V6-7 runs it on `harness-claude`).
   */
  harnessHost?: 'sandbox' | 'seat-box';
  /**
   * v0.7 (plan-v0.7 3.5; request V7-7 #1): a key-route launch in the run's microVM; only with
   * `harnessHost: 'sandbox'` (a harness throws otherwise). The harness checks `env` is exactly the
   * route's variables (`KEY_ROUTE_ENV_KEYS`, the credential a placeholder) and builds the whole closed
   * environment from it: the run module adds nothing to the plan's `env`. Absent: a seat or v0.5 launch.
   */
  route?: KeyRouteLaunch;
}

/** v0.7 (3.5): what a key-route launch hands the harness (`LaunchInput.route`). */
export interface KeyRouteLaunch {
  /** The run's key route, fixed at its start (inv-67). */
  name: KeyRouteName;
  /** `KeyRoutePrep.env` as the route returned it: exactly the route's variables. */
  env: Record<string, string>;
  /** The run proxy's sandbox listener (`ProxyHandle.sandbox.url`): the microVM's only way out. */
  proxyUrl: string;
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
  /**
   * The harness version where the harness runs (`--version`). v0.6 (plan-v0.6 §5): the harness is
   * no longer in the `Sandbox`, so this runs on a `HarnessHost` (was `version(sb, h)`); the v0.5
   * in-sandbox path passes `sandboxHarnessHost(sb, h)`.
   */
  version(host: HarnessHost, runId: string, stepId: string): Promise<string>;
  preflight(i: PreflightInput): Refusal[];
  launch(i: LaunchInput): LaunchPlan;
  /** Never throws: anything unparseable is `{ ok: false, errorCode: 'bad-output' }`. */
  parseResult(stdout: string): HarnessResult;
  /**
   * v0.7 (3.5, inv-66; request V7-7 #3): the `sandbox` harness host over one live microVM, with
   * `digest` (the binary's hash in that microVM). The run module asks for it right after `create`,
   * hashes before any worktree byte arrives, and compares with `DeployConfig.harness.digests`.
   * Absent: the harness cannot run in a microVM by itself (a deployment may still wire a fixed
   * `sandbox` host); no host at all refuses every key-route step.
   */
  sandboxHost?(sb: Sandbox, h: SandboxHandle): HarnessHost;
}

/**
 * Where the harness binary runs (plan-v0.6 §3.4). Only `seat-box` is built in v0.6; `sandbox` is
 * v0.7's (and the v0.5 in-VM path's bridge, `sandboxHarnessHost`).
 *
 * `exec` writes `plan.files` into the step's harness folder (`STEP_DIRS.harness`) first, then runs
 * `plan.argv` with the step's worktree folder as cwd (in the seat box: an empty one), so the
 * step-folder layout and `LaunchPlan` are unchanged. `kill` ends every process of the step and
 * removes its folders, harness folder (and so the run token) included; it is idempotent and is also
 * the normal end of a step. A running `exec` returns once `kill` has ended it.
 */
export interface HarnessHost {
  readonly name: 'sandbox' | 'seat-box';
  /**
   * True where the owner's login is (the seat box; decision 47's exception row stays open). v0.7:
   * the `sandbox` host (the harness inside the microVM, 3.5) holds none: false.
   */
  readonly holdsLogin: boolean;
  /**
   * v0.7 (plan-v0.7 §5, 3.5; inv-66): `sha256:<hex>` of the harness binary where it will run,
   * hashed right after `create` and before any worktree byte arrives. The run module compares it
   * with `DeployConfig.harness.digests[version]`; a mismatch refuses the step. Absent: the host
   * cannot prove its binary, so no key-route step starts on it (fail closed).
   */
  digest?(runId: string, stepId: string): Promise<string>;
  exec(runId: string, stepId: string, plan: LaunchPlan, timeoutMs: number): Promise<ExecRes>;
  kill(runId: string, stepId: string): Promise<void>;
  /**
   * Steps the host still holds, of one run or all (restart recovery and the reaper, review M2: a
   * step a crashed service left would refuse every later start). Absent: the host keeps nothing
   * past `kill` (the in-sandbox host, which `destroy` ends).
   */
  list?(runId?: string): Promise<{ runId: string; stepId: string }[]>;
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
  /**
   * Item 3b: the commit on the default branch the merge made, whoever merged (the service, or a
   * person by hand). Absent or null: not merged; a forge that does not say leaves it out, so a merged
   * pull request never carries null. Never the forge's trial merge of an open pull request (GitHub's
   * `merge_commit_sha` before the merge).
   */
  mergeSha?: string | null;
  /**
   * Context auto-merge (review hardening): the branch the pull request targets (GitHub's
   * `base.ref`). Absent: the forge did not say (a reader that needs it refuses).
   */
  baseRef?: string;
  /**
   * Context auto-merge (review hardening): `owner/name` of the repository the head branch lives in
   * (GitHub's `head.repo.full_name`; a fork's differs from the base repo's). Absent: the forge did
   * not say, or the fork was deleted (a reader that needs it refuses).
   */
  headRepo?: string;
}

/** Issue #64: a closed pull request, as `Forge.closedPRs` lists it (no title, no files). */
export interface ClosedPr {
  number: number;
  /** The head when it was merged or closed. */
  headSha: string;
  merged: boolean;
}

export type ForgeCheckStatus = 'pending' | 'success' | 'failure' | 'neutral';

/**
 * Item 3b: one failure a CI tool wrote on a check run: which test, where, and why. Every string is
 * untrusted text (the change under test writes it): mask, cut and label it as data before use. A
 * message at the limit was cut before any mask, so its end may be half a secret the mask cannot see:
 * drop the last word, with any digits and spaces just before it (a card number written in groups).
 */
export interface FailureAnnotation {
  /** The check's name, as `checks` gives it. */
  check: string;
  path: string;
  line: number | null;
  /** Often the test's name; null when the tool gave none. */
  title: string | null;
  message: string;
}

/**
 * `dismissed`: an approval or a request for changes that was withdrawn. The forge keeps the review (its
 * ID and commit) but not which of the two it was. It is still its author's latest decision, so the
 * author has none that stands: an earlier review of theirs does not come back (as GitHub counts).
 */
export type ReviewState = 'approved' | 'changes_requested' | 'commented' | 'dismissed';

export interface Review {
  id: number;
  authorId: number;
  state: ReviewState;
  commitSha: string;
  body: string;
  /**
   * Console reviews (RV-3): the author's login, when the forge gave one, for a card's history. A
   * label only: every decision reads `authorId`, never this.
   */
  authorLogin?: string;
  /** Console reviews (RV-3): when the review was submitted, when the forge gave a time. */
  submittedAt?: Date;
  /** Console reviews (RV-3): the review's web page, when the forge gave one. */
  url?: string;
}

/** Console reviews (RV-3): the two reviews a person may submit from the console. Never a COMMENT. */
export type ReviewSubmitEvent = 'APPROVE' | 'REQUEST_CHANGES';

/**
 * Console reviews (RV-3): what `submitReview` sends. `token` is the person's own review-client
 * token, used for this one call and never kept; `commitSha` is the head the person saw (GitHub:
 * `commit_id`); `body` is the person's note, sent as written.
 */
export interface ReviewSubmission {
  token: string;
  event: ReviewSubmitEvent;
  commitSha: string;
  body?: string;
}

/**
 * Remote MCP door (spec 5.2): the client a user token must come from for `verifyUserSession`.
 * `identity` (the default) is the sign-in client the CLI, the console and the loopback door take.
 * `remote-door` is the remote door App a normal Claude chat signs in with; it is taken only on the
 * public listener. Neither kind passes as the other, and neither is a review token.
 */
export type UserSessionClient = 'identity' | 'remote-door';

export interface BranchRules {
  requiresPR: boolean;
  /**
   * The fewest approvals on the head the forge asks for before a merge. On GitHub, a rule that wants
   * the most recent push approved by someone other than its pusher counts as at least 1, whatever
   * the configured count (issue #35).
   */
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
  /**
   * Decision 75: whether the default branch's rules block a force-push (`non_fast_forward`) and the
   * branch's deletion (`deletion`). Absent or null: the forge does not say, read as not blocked
   * (fail closed). The §11 check reads them for a repo marked `apps.<name>.reviews: optional`.
   */
  blocksForcePush?: boolean | null;
  blocksDeletion?: boolean | null;
}

/**
 * The forge seam. Invariants (forge contract): the mirror is bare with hooks off; `push` only to
 * `factory/**`, never forced, failing closed on a moved head; `merge` (squash) only on the
 * expected head; reviews carry the author's numeric ID and commit.
 */
export interface Forge {
  /** A bare mirror, fetched now, `core.hooksPath=/dev/null`. The service runs plumbing only in it. */
  mirror(r: Repo): Promise<{ gitDir: string }>;
  /**
   * #4: the mirror, holding `commit` (a full SHA) even when no branch reaches it (a commit only a
   * tag reaches, or one whose branch was deleted). Fetched by SHA; when the forge refuses that,
   * through `refs/tags/<tag>` if `tag` is given. No ref of the mirror is added or moved, and no
   * branch is fetched when the mirror already holds the commit. `ForgeError('not-found')` when the
   * commit is still missing (a bad SHA or tag name, or the forge serves neither).
   */
  mirrorCommit(r: Repo, commit: string, o?: { tag?: string }): Promise<{ gitDir: string }>;
  defaultBranch(r: Repo): Promise<{ name: string; sha: string }>;
  /** Files at the default branch head; null for a missing path. `commit` is that head. */
  readProtected(r: Repo, paths: string[]): Promise<{ commit: string; files: Map<string, Buffer | null> }>;
  /**
   * plan-ofs WP6b (§9): every regular file under the folder `prefix` (`.factory/`) at the default
   * branch head, or at `at` (a full commit SHA: the restart fallback reads the applied commit). Paths
   * are relative to `prefix`; a missing folder is an empty list. Built on `mirror()` and
   * `git ls-tree -r`; a symbolic link (120000) or a submodule (160000) under the folder refuses the
   * read (`ProtectedTreeRefused`), and so does an unknown `at` (`ForgeError` `not-found`).
   */
  readProtectedTree(r: Repo, prefix: string, at?: string): Promise<ProtectedTree>;
  /**
   * plan-ofs WP6b (§8.1): the commit `refs/tags/<tag>` of `r` points at upstream now (an annotated
   * tag peeled to its commit), asked of the forge itself, never of a mirror's copy. `ForgeError`
   * `not-found` for a bad tag name or a tag the repo does not have.
   */
  resolveTag(r: Repo, tag: string): Promise<string>;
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
  /**
   * Issue #64: the closed pull requests (merged or not) whose head is `branch` in `r` itself, newest
   * first: number, head SHA at merge or close, and whether it was merged. A squash merge leaves the
   * branch head outside the default branch's history, so this is how a reader tells a merged
   * branch from one that never had a pull request. Throws `ForgeError` on failure, never answers
   * empty for "unknown". GitHub: `GET /pulls?state=closed&head=<owner>:<branch>`.
   */
  closedPRs(r: Repo, branch: string): Promise<ClosedPr[]>;
  /**
   * Check runs and commit statuses on `sha`, merged, the latest per name. Autonomy review fixes
   * (S-L6): a `factory/*` name (`factory/verify`, `factory/review-slot`) is read only from what the
   * factory's own App wrote; anyone else's row under that prefix is dropped first (an App identity
   * that cannot be read fails the call).
   */
  checks(r: Repo, sha: string): Promise<{ name: string; status: ForgeCheckStatus }[]>;
  /**
   * Item 3b: the failure annotations on the failed check runs of `sha` (the rows `checks` gives as
   * `failure`), in the forge's order. Warnings and notices are left out first, then
   * `FAILURE_ANNOTATION_LIMITS` cuts the list of all the checks together. Empty: no tool wrote one.
   * Optional: a forge without it gives a fix the check names only. Throws `ForgeError` on failure,
   * never answers empty for "unknown".
   */
  failureAnnotations?(r: Repo, sha: string): Promise<FailureAnnotation[]>;
  setStatus(
    r: Repo,
    sha: string,
    context: string,
    state: 'pending' | 'success' | 'failure',
    description: string,
  ): Promise<void>;
  reviews(r: Repo, n: number): Promise<Review[]>;
  /**
   * Squash-merges only if the head is `expectHeadSha` (`head-mismatch` otherwise). `title` is the
   * squash commit's subject. `message`, when given, is its body, whatever the repo's default squash
   * message setting; absent, the forge's own default body is used (GitHub: the repo's setting).
   */
  merge(r: Repo, n: number, expectHeadSha: string, title: string, message?: string): Promise<{ sha: string }>;
  comment(r: Repo, n: number, body: string): Promise<void>;
  /**
   * plan-ofs WP7a (§7.4): closes open PR `n`, unmerged, when its head is the branch `expectHeadRef`
   * (a `factory/**` branch) of `r` itself and the App opened it (the service's own stop and resume
   * pull requests); any other is refused (`refused-branch`: a fork's head, another branch, another
   * author). A PR already closed or merged is left as it is. Optional: a forge without it closes
   * nothing, and its caller keeps the PR recorded as open (fail closed).
   */
  closePR?(r: Repo, n: number, expectHeadRef: string): Promise<void>;
  /**
   * Autonomy AU-4: posts a review of kind COMMENT on PR `n` at `commitSha` as the App: never an
   * approval or a request for changes (the App's review counts for no branch rule and no owner
   * decision). Optional: a forge without it gets a plain `comment` instead.
   */
  postReview?(r: Repo, n: number, i: { commitSha: string; body: string }): Promise<void>;
  /**
   * Console reviews (RV-3): the twin of `verifyUserSession` for the review client (a separate
   * GitHub App that submits a person's review). One `GET /user` with the person's review token,
   * no retry; the token shape is checked first. Throws `ForgeError('bad-token')` on any failure,
   * and when the token is of any other client: the identity client, the factory App, another App,
   * a missing client header, or any OAuth scope. A review token is never accepted as identity, and
   * an identity token never as a review token. Never stores, logs or puts the token in an error.
   * Optional: a forge without it has no console reviews (the caller refuses: fail closed).
   */
  verifyReviewSession?(reviewToken: string): Promise<{ login: string; id: number }>;
  /**
   * Console reviews (RV-3): submits the person's review of PR `n` at `i.commitSha` with their own
   * review token (GitHub: `POST /repos/{o}/{r}/pulls/{n}/reviews` with `commit_id`). Besides
   * `verifyReviewSession`'s `GET /user`, the only call made with a person's token. No retry. The
   * review then appears in `reviews` as the person's, with `id` and `url` as answered here.
   * It makes no client check of its own: the caller runs `verifyReviewSession` on the same token
   * first, in the same action, and refuses on any failure there. A token of another client may get
   * `bad-token` or `not-accessible` here (GitHub cannot tell it from a missing installation).
   * Throws `ForgeError`: `bad-token` (token refused), `review-rejected` (the forge said no: a closed
   * pull request, a commit not in it, the person's own pull request), `not-accessible` (the review
   * client cannot reach the repo: on GitHub, the review App is not installed there), `not-found`,
   * `rate-limited`, `unavailable`. Never stores, logs or puts the token or the body in an error.
   * Optional: a forge without it has no console reviews (the caller refuses: fail closed).
   */
  submitReview?(r: Repo, n: number, i: ReviewSubmission): Promise<{ id: number; url: string }>;
  /**
   * v0.3 §3.3 (request V3-11): the bodies of the comments the App itself wrote on PR `n`, oldest
   * first; never another author's (a person or another App), so a pasted stamp cannot stand for
   * the factory's own comment. Used to find stamped comments before posting one again.
   */
  ownComments(r: Repo, n: number): Promise<string[]>;
  /**
   * One `GET /user` with the person's token. Throws `ForgeError('bad-token')` on any failure. Never
   * stores the token. `o.client` names the client the token must come from (default `identity`).
   * Remote MCP door (spec 5.2): with `remote-door`, the forge must name that client and report no
   * scope, and the token is refused when no remote door client is configured. A token of one client
   * is refused when the other is asked for, and any other `client` value is refused without a call.
   */
  verifyUserSession(userToken: string, o?: { client?: UserSessionClient }): Promise<{ login: string; id: number }>;
  installation(r: Repo): Promise<{ permissions: Record<string, string>; ownerId: number; private: boolean }>;
  branchRules(r: Repo, branch: string): Promise<BranchRules>;
  /** Tries to create `ref` outside `factory/**` as the App; `refused` is the safe answer. A created ref is deleted again. */
  probeRefCreate(r: Repo, ref: string): Promise<'refused' | 'created'>;

  // v0.8 (plan-v0.8 §5): five reads. Each throws `ForgeError` on failure, never answers empty for
  // "unknown": a caller reads a throw as the worst case (no level, no owner, no event; fail closed).

  /**
   * The organisation's members and the teams named in `only` (each with member IDs, child teams
   * included), one consistent snapshot (3.5: `levels.*` name teams; request ahead-v08-people 3:
   * `only` so a large organisation is not listed on every action). An unknown slug is absent; any
   * failure throws, never a partial roster. GitHub: organisation members (read).
   */
  teams(org: string, only: readonly string[]): Promise<OrgRoster>;
  /**
   * The raw `CODEOWNERS` text at `ref` (GitHub's order: `.github/`, root, `docs/`), or null when no
   * file exists (3.4: the no-owner rule; null means nobody is named).
   */
  codeowners(r: Repo, ref: string): Promise<string | null>;
  /** Review events by persons on pull request `n`: user ID, kind, time; no body (heartbeat 7). */
  reviewEvents(r: Repo, n: number): Promise<ForgeReviewEvent[]>;
  /**
   * Completed check runs and pull request openings or updates since `since`, oldest first (3.6:
   * `sre`'s poll). Free text in them is never copied into an item (inv-81).
   */
  events(r: Repo, since: Date): Promise<ForgeEvent[]>;
  /** Open security alerts (3.6: `security-update`). */
  advisories(r: Repo): Promise<ForgeAdvisory[]>;
  /**
   * v0.8 agentic defence: the lockfiles at `ref` whose base name is in `LOCKFILE_TABLE`, at most
   * `LOCKFILE_MAX_DEPTH` folders deep, sorted by path; each with the table's ecosystem (never the
   * repo's word for it). Throws `ForgeError` (a 403 or 404 included): the caller counts every
   * lockfile of the repo "not watched".
   */
  lockfiles(r: Repo, ref: string): Promise<LockfileRef[]>;
  /**
   * v0.8 (decision 60): user `userId`'s permission on `r` (organisation base permission, teams and
   * outside collaborators included, as the forge resolves it). An unknown user is `none`; any other
   * failure throws (a caller reads a throw as no level). GitHub: repository metadata (read).
   * GitHub sign-in, plan item 5: `roleName` beside it (see `RepoAccess`).
   */
  permission(r: Repo, userId: number): Promise<RepoAccess>;
  /**
   * v1.x ASK (V1x contracts design §3; spike ASK-S1): whether the forge user may read repo `r`.
   * True only when the forge names a read role or higher for `user.login` *and* the user it
   * answers for has the numeric ID `user.id`. Never cached: a revoked person stops reading at once.
   * Throws `ForgeError('unavailable')` when the forge cannot say (the caller refuses: fail closed).
   * GitHub: `GET /repos/{o}/{r}/collaborators/{login}/permission`.
   */
  canRead(r: Repo, user: { login: string; id: number }): Promise<boolean>;
  /**
   * AU-2 (proposed decision 87): comments on pull request `n`'s conversation created at or after
   * `since`, oldest first, with the forge's record of each author (a comment through any App, ours
   * included, or by a bot is no person). Bodies are untrusted text, capped. Optional: a forge without
   * it gives no pull request follow-ups. Throws `ForgeError` on failure.
   */
  prComments?(r: Repo, n: number, since: Date): Promise<ItemComment[]>;
  /**
   * Security & access screen (spec SA §4.2): the people who hold a role on `r`, each with GitHub's
   * base role (as `RepoAccess.roleName`: a custom role counts as its base role, never folded like
   * `permission`), unordered, at most `COLLABORATORS_LIMIT` of them; `more` is true when the forge holds more
   * than it listed. Only real collaborators: on a public repository an account that can merely
   * read it is not listed. No e-mail, avatar, team or pending invitation. Throws `ForgeError` on
   * failure, never answers empty for "unknown". Optional: a forge without it lists nobody, and its
   * caller shows the repo as unreadable (fail closed). GitHub: `GET /repos/{o}/{r}/collaborators`
   * (`affiliation=all`), with the App's installation token.
   */
  collaborators?(r: Repo): Promise<Collaborators>;
}

/** One person `Forge.collaborators` lists: forge user ID, login, and base role on the repo. */
export interface Collaborator {
  readonly id: number;
  readonly login: string;
  readonly roleName: GitHubRole;
}

/** What `Forge.collaborators` answers for one repository. */
export interface Collaborators {
  readonly people: readonly Collaborator[];
  /** True when the list was cut at `COLLABORATORS_LIMIT`. */
  readonly more: boolean;
}

// ---- model route (C10) ----

/**
 * What a route prepares for one run (plan-v0.6 §5; was `{ env; proxy? }`). `passThroughHosts`: the
 * model and login hosts the harness needs, put on the seat listener only (`EgressPlan.seat`);
 * `harnessHost`: where the harness runs (v0.6's `seat` route: `seat-box`). v0.7 (plan-v0.7 §5):
 * `model`, a key route's rule for the proxy (absent or null on `seat`). V7-11 removes
 * `passThroughHosts`.
 */
export interface RoutePrep {
  env: Record<string, string>;
  passThroughHosts: string[];
  harnessHost: 'sandbox' | 'seat-box';
  model?: ModelRule | null;
}

/**
 * A key route's preparation: the harness environment (the base URL and a fixed placeholder, never
 * a key: identity 3), the proxy's one `ModelRule`, the harness inside the microVM, no seat host.
 */
export interface KeyRoutePrep extends RoutePrep {
  passThroughHosts: [];
  harnessHost: 'sandbox';
  model: ModelRule;
}

/**
 * The proxy's model rule (plan-v0.7 §5, 3.1; inv-59, inv-62, inv-65). The key is bound to one host,
 * `POST` and exact paths: the path before `?` must equal one byte for byte, never as a prefix, so
 * `/v1/messages/batches` (no `usage`, bills later) never carries the key. Every header in `strip`
 * (lower case; an entry ending in `*` is a name prefix, e.g. `x-openrouter-*`, V7-0) is removed
 * from each request before the proxy writes `header` = `valuePrefix` +
 * the secret named `secretRef` (an SDS resource; never the value). `maxOpenCalls` is the overshoot
 * bound (cost 2).
 */
export interface ModelRule {
  host: string;
  methods: ['POST'];
  /** Exact paths, each an admitted (metered) call. */
  paths: string[];
  /**
   * (request ahead-v07-anthropic §1) Exact paths that carry the key but are never admitted as a
   * call: token counting, only if spike KR-2 shows the harness needs it. Empty by default.
   */
  unmeteredPaths: string[];
  header: 'x-api-key' | 'authorization';
  valuePrefix: '' | 'Bearer ';
  secretRef: string;
  strip: string[];
  /**
   * (V7-0, from route-anthropic's rule) Values removed from a comma-separated request header, in
   * both meter modes with no body read: each value starting with one of `prefixes` (any case). The
   * Anthropic route strips the server-side-fallback and fast-mode betas (security 6, decision 42).
   */
  stripValues: { header: string; prefixes: string[] }[];
  /**
   * (v0.7 review fix S1) Default deny for a comma-separated request header: a header named here
   * keeps only the values that start with one of `prefixes` (any case); with none left it is
   * removed. Both key routes list `anthropic-beta` with the metered allowlist (betas whose cost is
   * all in the four token counts at the row's price), so no server tool, remote MCP server, files,
   * skills, 1M-context or other priced beta reaches the provider, in either meter mode.
   */
  keepValues: { header: string; prefixes: string[] }[];
  /** The tier's concrete model ID(s) (OpenRouter: the slug and its helpers). */
  models: string[];
  mode: MeterMode;
  maxOpenCalls: 4;
}

/**
 * One record per model call (plan-v0.7 §5), written by the proxy at call end. `runId` null: triage
 * (no run row). `model` null in count mode (no body is read). IDs come from the proxy's own
 * configuration (`ModelBinding`), never from a request; `seq` from `Meter.admit`.
 */
export interface UsageRecord {
  runId: string | null;
  stepId: string;
  seq: number;
  model: string | null;
  provider: string | null;
  /** The answer's HTTP status; 0 when the call was forwarded and no answer arrived. */
  status: number;
  input: number | null;
  output: number | null;
  cacheRead: number | null;
  cacheWrite: number | null;
  /**
   * (V7-0) True when the proxy ended the call because `checkAnswer` failed (another model or
   * provider): the meter ends the step by the kill path (3.2). Absent: false.
   */
  drift?: boolean;
  /**
   * (v0.7 review fix C2) The route's class of the answer (`KeyRoute.classifyAnswer` on the status
   * and, for a non-2xx, the error body), set by the proxy on every answered call. `budget`, `auth`
   * and `queue` end the step and queue the run (plan 3.1 "Errors, never retried elsewhere").
   * Absent: not classified (no answer, or an older proxy).
   */
  answer?: AnswerClass;
}

/**
 * The service's meter as the proxy sees it (plan-v0.7 §5, 3.2), one per step (`Budget.meterFor`).
 * It listens where no sandbox can reach it (v0.6 inv-48).
 * - `admit`: at call start; refuses at the run's cap (`run-cap`, `call-cap`) or at `MAX_OPEN_CALLS`
 *   open (`open-calls`: the proxy answers 429). Never looks at the month. A throw or an unreachable
 *   meter refuses the call (fail closed). Returns the call's `seq`.
 * - `record`: at call end; never throws; `(stepId, seq)` twice counts once.
 * - `close`: at step end; prices every call admitted and never recorded at the highest `maxCallUsd`.
 */
export interface Meter {
  admit(stepId: string): Promise<{ ok: true; seq: number } | { ok: false; reason: ModelRefusal }>;
  record(r: UsageRecord): Promise<void>;
  close(stepId: string): Promise<void>;
}

/** What a usage reader makes of one answer body (request ahead-v07-anthropic §1). */
export interface UsageReading {
  /** The answering model; a fallback-served answer names a model never equal to a pin. */
  model: string | null;
  /** The answering upstream (OpenRouter names it; Anthropic answers name none: null). */
  provider: string | null;
  input: number | null;
  output: number | null;
  cacheRead: number | null;
  cacheWrite: number | null;
  /** True only when the body ended with its final usage (a whole JSON body, or a stream's last usage event). */
  complete: boolean;
}

/** An incremental reader, fed an answer body as it streams through the proxy (spike T-1). Never throws. */
export interface UsageReader {
  push(chunk: string | Uint8Array): void;
  /** Called once, at body end or when either side cut the stream. */
  finish(): UsageReading;
}

/**
 * Usage mode's request check (the proxy reads the body): the asked model, or a refusal. `body`,
 * when present, is the request body to forward instead (route `openrouter`: its routing fields
 * stripped and its own pin set); absent, the body goes as sent.
 */
export type RequestCheck =
  | { ok: true; model: string; body?: Record<string, unknown> }
  | { ok: false; reason: ModelRefusal; detail: string };

/** The `seat` route (decision 47's exception; V7-11 deletes it). No key, spend uncounted, the seat box. */
export interface SeatRoute {
  readonly name: 'seat';
  /** False: spend recorded as "seat, uncounted". */
  readonly countsSpend: false;
  prepare(run: { runId: string; modelId?: string }): Promise<RoutePrep>;
}

/**
 * A key route (plan-v0.7 §5, 3.1): `anthropic-api` or `openrouter`. It holds no key: `checkKey`
 * checks a value's shape once at load (fixed text, never the value), and `prepare` names the SDS
 * secret. The proxy (V7-4) runs `checkRequest` (usage mode), `usageReader` and `checkAnswer`, so
 * `packages/proxy` needs no vendor format; the service runs `classifyAnswer` on a non-2xx.
 */
export interface KeyRoute {
  readonly name: KeyRouteName;
  /** True; V7-11 removes the field with `seat`. */
  readonly countsSpend: true;
  checkKey(value: string): Refusal | null;
  /** Refuses (throws) a model the route does not pin or that is not concrete. */
  prepare(run: { runId: string; modelId: string }): Promise<KeyRoutePrep>;
  /** False when the answer names another model (or provider) than the asked one: `drift`. */
  checkAnswer(asked: string, r: UsageRecord): boolean;
  checkRequest(body: unknown): RequestCheck;
  usageReader(contentType: string | undefined): UsageReader;
  classifyAnswer(status: number, body: unknown): AnswerClass;
}

/** A model route: `seat` until V7-11, then key routes only. Narrow on `name` (or `countsSpend`). */
export type ModelRoute = SeatRoute | KeyRoute;

/** v0.7: the routes a service is wired with, by name. A run whose route is missing fails closed. */
export type ModelRoutes = Readonly<{ seat?: SeatRoute } & { [K in KeyRouteName]?: KeyRoute }>;

/**
 * What the proxy needs beyond the plan for a model rule (V7-0, plan-v0.7 §5 `Proxy.start(plan,
 * secrets, meter)`): the step's meter, the route whose reader and checks it applies, and the IDs it
 * writes on every record (from the service, never from a request: 3.2).
 */
export interface ModelBinding {
  meter: Meter;
  route: KeyRoute;
  runId: string | null;
  stepId: string;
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
  kind: RunStepKind;
  startedAt: Date;
  endedAt: Date;
  exitCode: number | null;
  timedOut: boolean;
  /** 1 when a `build`, `fix` or `undo` step's `run_steps.commit_sha` is set, else 0 (plan 3.1 step 4). */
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
  /**
   * v0.7, `source: 'proxy'` only: the call's `model_calls.seq`; with `stepId` its identity (span
   * `anon:call:<stepId>:<seq>`). Required for a proxy generation: one without it is dropped and counted.
   */
  seq?: number;
  /** v0.7, proxy only: `model_calls.priced`. Absent is false; `trust: truth` only when true. */
  priced?: boolean;
  /** v0.7, proxy only: `model_calls.usd`, the ledger's stored dollars (micros / 1e6). Never a harness figure. */
  costUsd?: number;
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

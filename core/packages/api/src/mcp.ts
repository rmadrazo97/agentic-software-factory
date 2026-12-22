// The MCP door's contract with the service (plan §10). `@asf/mcp` (WP-9) is a transport: it
// checks the bearer token's kind and form, then asks the service for the input. The service
// (WP-12) implements `StepInputSource`; wiring (WP-10) starts the door with it.
import { z } from 'zod';
import type { ActionInput, ActionName, ActionOutput, OptionalActionInput, OptionalActionOutput } from './actions.js';
import type { DoorKind } from './door.js';
import type { DoorAuthOutcome } from './events.js';
import type { AlertRaiseInput, RaiseInput, RaiseRefusal } from './raise.js';
import type { RemoteMcpPolicy } from './remote-mcp.js';
import type { SessionInput, StepInput } from './steps.js';

export interface StepInputSource {
  /**
   * The input of the step whose run-token hash is `tokenHash`, only while that step is
   * `running`; null otherwise (wrong token, other step, ended step). Triage has no token.
   * v0.2 (§3.3): also serves a run-less `verify` step (a session review): its `VerifyInput` is
   * built from the item's accepted brief and the step's `commit_sha` (the head), with `baseSha`
   * the merge base of that head with the default branch.
   */
  forRunToken(tokenHash: string): Promise<Exclude<StepInput, SessionInput> | null>;
  /**
   * The item's accepted brief as a session input; null when the item has no accepted brief, or
   * has ended (`merged`, `failed`, `cancelled`: v0.1 review m6). One exception (v0.2 close-out,
   * review M1): with `takeoverRunId` (a verified takeover token), a `failed` or `cancelled` item
   * is served while that run is still its latest run and itself `failed` or `cancelled`; a
   * takeover token is served nothing in any other case.
   */
  forSession(key: string, o?: { takeoverRunId?: string | null }): Promise<SessionInput | null>;
  /**
   * Issue #12: the ID of the step holding the run-token hash `tokenHash`, while the source holds
   * its input; null otherwise. Read only to name the step in `McpDoorOptions.onRunCall`. Absent:
   * the door reports a null step.
   */
  stepIdFor?(tokenHash: string): string | null;
}

/** Issue #12: how a run token's tool call ended, as `McpDoorOptions.onRunCall` is told it. */
export const MCP_RUN_CALL_OUTCOMES = ['ok', 'refused', 'error'] as const;
export type McpRunCallOutcome = (typeof MCP_RUN_CALL_OUTCOMES)[number];

/**
 * Issue #12: one tool call by a run token, for the service log. Fixed fields only: never the
 * arguments, the answer, the token or its hash.
 */
export interface McpRunCall {
  /** The served tool's listed name; `unknown` when the call named none (never the caller's text). */
  tool: string;
  /** `ok`: an answer; `refused`: the door, the step or the sink refused; `error`: an action error. */
  outcome: McpRunCallOutcome;
  /** The refusal or error code, when it is one the door knows; null for `ok` and anything else. */
  code: string | null;
  /** The step holding the token when the call came (`StepInputSource.stepIdFor`); null if unknown. */
  stepId: string | null;
}

/** v0.5 §5: what the raising agent learns: the item key, or the refusal code. Never the evidence result. */
export type RaiseAnswer = { key: string } | { refused: RaiseRefusal };

/**
 * v0.5 §3.1, §5: the `raise` tool's sink (`McpDoorOptions.raises`), implemented by the service's
 * `raise` module (`ServiceContext.raises`). The door serves the tool on `/mcp` to run tokens only:
 * it checks the token's kind and form, parses the input with `RaiseInputSchema` (a failure is the
 * door's `malformed`, nothing reflected) and passes the token's hash. The service does every check
 * of 3.1 step 3 again from the token's step: a running `build` or `fix` step whose run may raise
 * (else `not-allowed`), whatever the door or the harness listed. A token with no running step is
 * the door's `not-running`. Must not throw for a refusal; a thrown error is the door's `unavailable`.
 */
export interface RaiseSink {
  /** v0.8 agentic defence: an `alert` run's scan step may send `AlertRaiseInput` (evidence `alert`). */
  raise(tokenHash: string, input: RaiseInput | AlertRaiseInput): Promise<RaiseAnswer>;
}

/**
 * Calls one catalogue action in the service process as a door (v0.3 §5, `ActionInvoker` in the
 * service's `context.ts`). The service implements it with the same handlers as the HTTP API and
 * refuses `accept` from every door but `cli` (`ApiError` `forbidden`, rule `door`), so the MCP
 * `accept` tool can never be wired through to it by mistake (§3.8). Throws `ApiError` to refuse.
 */
export interface ActionInvoker {
  call<N extends ActionName>(n: N, input: ActionInput<N>, caller: InvokeCaller): Promise<ActionOutput<N>>;
}

/** Who calls through the `ActionInvoker`. */
export interface InvokeCaller {
  door: DoorKind;
  /**
   * Set by the MCP door on its read-only `/session` endpoint only: the verified owner's forge ID
   * (`verifyUser`, compared with `ownerId`). `getStepInput { key }` honours a takeover marker
   * (`takeover`, `store.findTakeover`) only for such a caller whose ID recorded it; absent on
   * `/mcp` and on every other door (no marker is honoured there).
   */
  sessionUserId?: number;
  /**
   * v0.8 (3.5): the forge user the door verified for this call (the MCP door's OAuth session). The
   * service acts as that person at the level read from the host teams now; absent: the call is the
   * configured owner's (the in-process doors of the owner).
   */
  user?: VerifiedUser;
  /**
   * Remote MCP door (spec 5.3): set only by the MCP door's public listener (`McpDoorOptions.public`),
   * always with `user`. The call came from the internet, through the remote door App's token. Both
   * layers restrict it: the door lists and dispatches only `MCP_PUBLIC_TOOLS` and applies
   * `remoteView`, and the service refuses any action outside that set when `remote` is set. Absent on
   * `/mcp` and `/session` of the loopback listener and on every other door. Optional, so it fails
   * open if a path drops it: P3 tests that every public-listener call carries it.
   */
  remote?: true;
  /**
   * v1.x ACC: set only by the service's own accept page, calling `accept` in-process on the `cli`
   * door in a forge session (ACC-1); recorded as `brief.accepted.via`. Ignored on any other action.
   */
  via?: 'page';
}

/** A forge user as `Forge.verifyUserSession` reports it. */
export interface VerifiedUser {
  login: string;
  id: number;
}

/**
 * Spike S3 question 2 (plan-v0.3 §12) has not been run. `direct`: the door's protected-resource
 * metadata names the authorization server (GitHub, with the App's client ID) and the door forwards
 * nothing; if `claude` cannot sign in that way, sign-in fails and nothing is reachable (closed).
 * `proxy`: §3.6's fallback, the SDK's proxy provider forwards authorize and token calls to GitHub;
 * the door still issues nothing. The owner switches to `proxy` only after S3-2 fails.
 */
export const MCP_AUTH_MODES = ['direct', 'proxy'] as const;
export type McpAuthMode = (typeof MCP_AUTH_MODES)[number];
export const S3_DEFAULT_MCP_AUTH_MODE: McpAuthMode = 'direct';

/** The door's OAuth resource-server settings (v0.3 §3.6). The door is never an identity provider. */
export interface McpOAuthOptions {
  /** The authorization server's issuer URL, named in the protected-resource metadata (ring 0: GitHub). */
  issuer: string;
  /** This door's resource identifier (its `/mcp` URL), named in the metadata. */
  resource: string;
  /** The App's OAuth client ID the person's agent signs in with (pre-registered: GitHub has no DCR). */
  clientId?: string;
  /** S3-2's outcome; default `S3_DEFAULT_MCP_AUTH_MODE`. */
  mode?: McpAuthMode;
}

/**
 * Remote MCP door (spec 1, 4, 5): the public listener a normal Claude chat reaches through the
 * tunnel, from the host file's `mcp.public` block. It is a resource server only: no `/authorize`,
 * `/token`, `/register` or consent page. Absent: no second listener, and the loopback door behaves
 * exactly as without it.
 */
export interface McpPublicOptions {
  /**
   * The public https origin (`HostConfig.mcp.public.url`, no path). The door serves `<url>/mcp`, the
   * protected-resource metadata names `<url>/mcp` and the console links of `remoteView` start with it.
   * The Host header must be this host (or this host with `:443`); never built from a request.
   */
  url: string;
  /** Loopback port of the public listener (`MCP_PUBLIC_DEFAULT_PORT`); bound on `McpDoorOptions.host`. */
  port: number;
  /**
   * Exact `Origin` values accepted, compared with `===` only (never a pattern); any other `Origin` is
   * `bad-origin`. Empty: every `Origin` is refused.
   */
  origins: readonly string[];
  /**
   * The issuer the metadata names: `MCP_PUBLIC_ISSUER`, the only one the host file accepts with
   * `mcp.public` (a loopback fake issuer in tests only).
   */
  issuer: string;
  /**
   * Checks a bearer of the remote door App (`Forge.verifyUserSession` asked for that client by name):
   * the forge must name that client and report no scope. Throws on any failure. Its own cache,
   * refused list and budget (`MCP_PUBLIC_VERIFY_PER_MINUTE`), apart from `McpDoorOptions.verifyUser`.
   * The ID is compared with `McpDoorOptions.ownerId` on every call; `anyPerson` is not asked.
   */
  verifyUser: (token: string) => Promise<VerifiedUser>;
  /**
   * This listener's `door.auth` hook, as `McpDoorOptions.onAuth` (the same outcomes; a 429 is
   * reported `unavailable`). Never the token, its hash or a non-owner's identity. Must not throw.
   */
  onAuth?: (outcome: DoorAuthOutcome) => void;
  /**
   * P6 (spec 3.2, 5.3): the applied local policy's `remoteMcp` switches and whether `mcp` is a
   * decision door (`remoteMcpPolicyOf`), asked on every list and every call. Absent, or a throw:
   * `REMOTE_MCP_OFF` (three read tools, fields only). `ask` is served only with both switches and
   * `McpDoorOptions.ask` on. The service checks the same policy again (`remoteMcpActions`).
   */
  policy?: () => RemoteMcpPolicy;
}

export interface McpDoorOptions {
  /** Always `127.0.0.1`. */
  host: string;
  port: number;
  /**
   * The API token. v0.1/v0.2: the HMAC key of session tokens; v0.3 retires session tokens (the
   * door refuses `asfs.` with `session-token-retired`), so it keys nothing new. Never logged.
   */
  apiToken: string;
  source: StepInputSource;
  now: () => Date;
  /**
   * v0.3 §3.6: checks an OAuth bearer with `Forge.verifyUserSession` (one `GET /user`); throws on
   * any failure. The door caches a result 60 s in memory under the token's SHA-256, compares the
   * ID with `ownerId` on every call, and never stores, logs or passes the token on (it is never an
   * accept `userToken`). Absent: OAuth is off and every non-run bearer is refused (`no-token`).
   */
  verifyUser?: (token: string) => Promise<VerifiedUser>;
  /** v0.3: the owner's forge ID; an OAuth caller with any other ID is refused (`not-owner`). */
  ownerId?: number;
  /**
   * v0.8 (3.5, "CLI and MCP serve every level-holder"): asked on every call; while it answers true
   * (the applied Policy sets `levels`) any verified forge user is served and the service authorizes
   * each tool call at that person's level, read from the host teams now (a non-member is refused
   * there). False or absent: v0.3's owner-only door (`ownerId` compared, `not-owner`). Every tool call
   * carries the verified user either way (`InvokeCaller.user`).
   */
  anyPerson?: () => boolean;
  /** v0.3: the catalogue actions behind the tools (every action but `accept`). Absent: no action tools. */
  invoke?: ActionInvoker;
  /** v0.3: the protected-resource metadata (RFC 9728). Absent with `verifyUser`: refuse every OAuth bearer. */
  oauth?: McpOAuthOptions;
  /**
   * Remote MCP door (spec 4, 5): the public listener. Absent: no second port is bound and nothing
   * changes. Present: it serves `MCP_PUBLIC_TOOLS` only, answered through `remoteView`, to the owner's
   * remote door token only (never a run token, never `/session`), and calls the invoker with
   * `InvokeCaller.remote`, on which the service refuses anything else too (both layers restrict).
   * Needs `ownerId` and `invoke`.
   */
  public?: McpPublicOptions;
  /**
   * v0.3 §3.6 (request V3-5): told the outcome of each request's bearer check, for the `door.auth`
   * event (invariant 27): `ok` for an owner session, else the refusal (`no-token`; `bad-token` for
   * a malformed, forge-refused or expired token; `not-owner`; `session-token-retired`;
   * `bad-origin`; `unavailable`). Never the token, its hash or a non-owner's identity. A run
   * token the door accepts is not reported (its step is logged already). Must not throw.
   */
  onAuth?: (outcome: DoorAuthOutcome) => void;
  /**
   * Issue #12: told each tool call a run token makes on `/mcp` (`get_step_input`, `raise`, the
   * sandbox tools, or one the door does not serve): the tool, the outcome and code, and the step.
   * Never the arguments, the answer or the token. Called in a microtask after the answer is
   * decided, so the answer never waits for it; a throw or a rejection is ignored. A call that threw
   * is reported as `error` with no code.
   */
  onRunCall?: (call: McpRunCall) => void;
  /**
   * v0.5 §5: the `raise` tool's sink. Absent: the tool is not listed (a call is an unknown tool).
   * Never served on `/session` nor to an OAuth owner session: only a run token can raise, and the
   * service answers only for a running `build` or `fix` step.
   */
  raises?: RaiseSink;
  /**
   * v0.6 §5 (3.4): the four sandbox tools' sink (`sh`, `read`, `write`, `edit`). Absent: the tools
   * are not listed. Served on `/mcp` to run tokens only (never `/session`, never an OAuth owner
   * session): the door checks the token's kind and form, hashes it (`hashRunToken`) and passes the
   * raw arguments; the sink validates them again and decides everything else from the token's step.
   */
  tools?: SandboxToolSink;
  /**
   * v1.x ACC: the accept page's link for an item key (`AcceptHandover.url`: the origin and the key,
   * nothing else, ACC-3), while `DeployConfig.accept` is set; null or absent: no link (v0.3's hand-over).
   */
  acceptLink?: (key: string) => string | null;
  /**
   * v1.x ASK (wave 1): the `ask` tool's handler (the service's optional action, in process). Absent:
   * the tool is not listed (X-1: v0.8's tools).
   */
  ask?: (input: OptionalActionInput<'ask'>, caller: InvokeCaller) => Promise<OptionalActionOutput<'ask'>>;
  /** Whether `ask` is on now (the pinned core pack holds `core:answer`); false: the tool is not listed. */
  askOn?: () => boolean;
  /**
   * plan-ofs WP7c (§7.6): the `settings_propose` tool's handler (the service's optional action, in
   * process), for an owner session on `/mcp` only (never `/session`, never a run token). Absent:
   * the tool is not listed (X-1).
   */
  settingsPropose?: (
    input: OptionalActionInput<'settingsPropose'>,
    caller: InvokeCaller,
  ) => Promise<OptionalActionOutput<'settingsPropose'>>;
  /** Whether `settingsPropose` is served now (the applied tree is OFS); false: the tool is not listed. */
  settingsOn?: () => boolean;
  /**
   * plan-ofs WP7b: the `operations` tool's handler (the service's optional action, in process), to
   * an owner on `/mcp` only. Absent: the tool is not listed (X-1).
   */
  operations?: (
    input: OptionalActionInput<'operations'>,
    caller: InvokeCaller,
  ) => Promise<OptionalActionOutput<'operations'>>;
  /** Whether `operations` is served now (the applied tree is OFS); false: the tool is not listed. */
  operationsOn?: () => boolean;
  /**
   * Decision 93: the `slots` tool's handler (the service's optional action, in process), to an owner
   * on `/mcp` only. Absent (one sandbox slot): the tool is not listed (X-1).
   */
  slots?: (input: OptionalActionInput<'slots'>, caller: InvokeCaller) => Promise<OptionalActionOutput<'slots'>>;
}

// ---- v0.6 (plan-v0.6 §3.4, §5; request ahead-v06-seatbox 2): the four sandbox tools ----

/** Longest `sh` call, and the default when none is given. */
export const SH_TIMEOUT_MAX_S = 600;
export const SH_TIMEOUT_DEFAULT_S = 120;
/** Largest file `read` returns, `write` accepts and `edit` works on. */
export const FILE_MAX_BYTES = 256 * 1024;
/** `sh` output returned to the model; longer output is cut (flagged), never an error. */
export const SH_STDOUT_MAX_BYTES = 256 * 1024;
export const SH_STDERR_MAX_BYTES = 64 * 1024;
/** `sh` argv limits: words, and bytes over all words. */
export const SH_ARGV_MAX_WORDS = 256;
export const SH_ARGV_MAX_BYTES = 64 * 1024;
/** Longest path a tool accepts, in bytes. */
export const TOOL_PATH_MAX_BYTES = 1024;

const toolPath = z.string().min(1).max(TOOL_PATH_MAX_BYTES);

/**
 * `sh`: one argv, run in the run's microVM. No shell string: the argv is the program and its words
 * (a word may name a shell; inside the microVM that is the agent's own business). No environment
 * field: the environment is the step's, fixed by the service.
 */
export const ShInputSchema = z
  .object({
    argv: z.array(z.string()).min(1).max(SH_ARGV_MAX_WORDS),
    /** Relative to the worktree; default the worktree itself. */
    cwd: toolPath.optional(),
    stdin: z.string().max(FILE_MAX_BYTES).optional(),
    timeoutS: z.number().int().min(1).max(SH_TIMEOUT_MAX_S).optional(),
  })
  .strict();
export const ReadInputSchema = z
  .object({ path: toolPath, offset: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).optional() })
  .strict();
export const WriteInputSchema = z.object({ path: toolPath, content: z.string() }).strict();
export const EditInputSchema = z
  .object({ path: toolPath, oldText: z.string().min(1), newText: z.string(), replaceAll: z.boolean().optional() })
  .strict();

export type ShInput = z.infer<typeof ShInputSchema>;
export type ReadInput = z.infer<typeof ReadInputSchema>;
export type WriteInput = z.infer<typeof WriteInputSchema>;
export type EditInput = z.infer<typeof EditInputSchema>;

/** The input schema of each sandbox tool, by name (the door lists them; the sink parses again). */
export const SANDBOX_TOOL_INPUT_SCHEMAS = {
  sh: ShInputSchema,
  read: ReadInputSchema,
  write: WriteInputSchema,
  edit: EditInputSchema,
} as const;

export interface ShOutput {
  /** Null when a signal or the timeout ended the command. */
  exitCode: number | null;
  timedOut: boolean;
  stdout: string;
  stderr: string;
  stdoutCut: boolean;
  stderrCut: boolean;
}
export interface ReadOutput {
  content: string;
  /** UTF-8 bytes of `content`. */
  bytes: number;
  /** The file holds more than was returned. */
  cut: boolean;
}
export interface WriteOutput {
  bytes: number;
}
export interface EditOutput {
  replacements: number;
}

/** Refusal codes of the sandbox tools; the MCP door answers `refused: <code>` and nothing more. */
export const SANDBOX_TOOL_REFUSALS = [
  /** No running step holds this token (wrong token, a session token, an ended step). */
  'not-running',
  /** The step kind may not call this tool (`verify` calling `sh`). */
  'not-allowed',
  'bad-input',
  /** Not a plain relative path inside the worktree (`..`, absolute, control characters, `.git`). */
  'bad-path',
  /** A symlink on the path leaves the worktree. */
  'outside-worktree',
  'not-found',
  'too-large',
  /** `edit` on a file that is not valid UTF-8 text. */
  'not-text',
  'no-match',
  'not-unique',
  /** The sandbox failed (not the caller's fault); no detail is given. */
  'unavailable',
] as const;
export type SandboxToolRefusal = (typeof SANDBOX_TOOL_REFUSALS)[number];

export type ToolResult<T> = { ok: true; value: T } | { ok: false; refusal: SandboxToolRefusal };

/**
 * What the MCP door calls for the four tools (plan-v0.6 §5: `SandboxToolSink.{sh, read, write,
 * edit}(tokenHash, input)`). `tokenHash` is the SHA-256 hex of the bearer run token the door
 * already checked for kind and form; `input` is the raw tool arguments (validated again here).
 * The sink resolves token → running step → its microVM handle, checks `SANDBOX_TOOLS_BY_KIND`,
 * and **never throws**: a failure is a refusal code (inv-56).
 */
export interface SandboxToolSink {
  sh(tokenHash: string, input: unknown): Promise<ToolResult<ShOutput>>;
  read(tokenHash: string, input: unknown): Promise<ToolResult<ReadOutput>>;
  write(tokenHash: string, input: unknown): Promise<ToolResult<WriteOutput>>;
  edit(tokenHash: string, input: unknown): Promise<ToolResult<EditOutput>>;
  /**
   * v0.7 (plan-v0.7 3.5, inv-69): whether the step of `tokenHash` is bound to a microVM here (a
   * seat-box step). The door lists and serves the four tools only to a step the sink serves; a throw
   * or any answer but `true` serves nothing. Absent: v0.6's behaviour (every running step of a kind
   * that may call them), for a seat-only deployment.
   */
  serves?(tokenHash: string): boolean | Promise<boolean>;
}

/** v0.3 §3.6: the endpoint the launcher's `--mcp-config` names. It lists only tools with `readOnlyHint`. */
export const MCP_SESSION_PATH = '/session';
/** RFC 9728 protected-resource metadata, served by the door (never an authorization server of ours). */
export const MCP_PROTECTED_RESOURCE_PATH = '/.well-known/oauth-protected-resource';
/** How long a verified OAuth bearer is trusted before `verifyUser` is asked again (v0.3 §3.6). */
export const MCP_USER_CACHE_MS = 60_000;

/**
 * Refusal codes the MCP door answers with (as an MCP tool error); no other detail is given.
 * v0.3: `not-owner` (a valid forge session of someone else), `session-token-retired` (an `asfs.`
 * token), `bad-origin` (a request with an `Origin` header or a non-loopback `Host`).
 */
export const MCP_REFUSALS = [
  'no-token',
  'malformed',
  'bad-signature',
  'expired',
  'too-long',
  'not-running',
  'no-brief',
  'not-owner',
  'session-token-retired',
  'bad-origin',
] as const;
export type McpRefusal = (typeof MCP_REFUSALS)[number];

/**
 * Fault codes the door answers with (same form, `refused: <code>`) when the source fails or
 * answers badly: not the caller's fault, and no detail is given either.
 */
export const MCP_FAULTS = ['unavailable'] as const;
export type McpFault = (typeof MCP_FAULTS)[number];

export interface McpDoor {
  readonly url: string;
  close(): Promise<void>;
}

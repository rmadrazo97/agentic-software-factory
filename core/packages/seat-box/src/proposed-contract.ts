// Proposed contract (v0.6 plan §5), defined here until V6-0 applies it to `seams` and `api`.
// The exact diff is in `core/.build/requests/ahead-v06-seatbox.md`. Every name below moves
// unchanged; this package then imports them from `@asf/seams` / `@asf/api` instead.
import { type ExecRes, type LaunchPlan, MCP_SERVER_NAME, type StepKind } from '@asf/seams';
import { z } from 'zod';

// ---- seams/src/types.ts ----

/**
 * Where the harness binary runs (plan §3.4). Only `seat-box` exists in v0.6; `sandbox` is v0.7's.
 *
 * `exec` writes `plan.files` into the step's harness folder first, then runs `plan.argv` with the
 * worktree folder as cwd (the step-folder layout of `STEP_DIRS`, so `LaunchPlan` is unchanged).
 * `kill` ends every process of the step and removes its folders, harness folder included; it is
 * idempotent and also the normal end of a step. A running `exec` returns once `kill` has ended it.
 */
export interface HarnessHost {
  readonly name: 'sandbox' | 'seat-box';
  /** True for `seat-box`: the owner's login is on that machine (decision 47 stays open). */
  readonly holdsLogin: boolean;
  exec(runId: string, stepId: string, plan: LaunchPlan, timeoutMs: number): Promise<ExecRes>;
  kill(runId: string, stepId: string): Promise<void>;
}

/** The seat listener: the run's Envoy listener for the seat box only (`DeployConfig.proxy.seatPort`). */
export interface SeatListener {
  /** The address the seat box reaches the listener on (an IP literal or a host name). */
  host: string;
  port: number;
}

/** `Sandbox.create` refusal codes this package adds to `SANDBOX_CREATE_RULES`. */
export const SEAT_CREATE_RULES = {
  /** No `opts.proxy`: in seat-box mode the microVM's one destination must be named (plan: `proxyRequired`). */
  proxyRequired: 'proxy-required',
  /** `opts.proxy` is the seat listener's port: the microVM would get the seat box's unread tunnel (inv-48). */
  seatListener: 'seat-listener',
  /** `opts.proxy.url` is not `http(s)://host:port` with an explicit port and no credentials. */
  badProxy: 'bad-proxy',
} as const;

// ---- api/src/mcp.ts ----

/** The four run-token tools of candidate A (plan §3.4). Each call is one or more `Sandbox` verbs. */
export const SANDBOX_TOOLS = ['sh', 'read', 'write', 'edit'] as const;
export type SandboxToolName = (typeof SANDBOX_TOOLS)[number];

/** The tool IDs as `claude` sees them (in `--allowedTools`). */
export const SANDBOX_TOOL_IDS: Readonly<Record<SandboxToolName, string>> = {
  sh: `mcp__${MCP_SERVER_NAME}__sh`,
  read: `mcp__${MCP_SERVER_NAME}__read`,
  write: `mcp__${MCP_SERVER_NAME}__write`,
  edit: `mcp__${MCP_SERVER_NAME}__edit`,
};

/** Which sandbox tools a step kind may call: `verify` reads only, triage has no MCP at all. */
export const SANDBOX_TOOLS_BY_KIND: Readonly<Record<StepKind, readonly SandboxToolName[]>> = {
  triage: [],
  build: SANDBOX_TOOLS,
  fix: SANDBOX_TOOLS,
  verify: ['read'],
};

/** Longest `sh` call (plan: `SH_TIMEOUT_MAX_S = 600`), and the default when none is given. */
export const SH_TIMEOUT_MAX_S = 600;
export const SH_TIMEOUT_DEFAULT_S = 120;
/** Largest file `read` returns, `write` accepts and `edit` works on (plan: `FILE_MAX_BYTES`). */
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
 * `sh`: one argv, run in the run's microVM. No shell string: the argv is the program and its
 * words (a word may name a shell; inside the microVM that is the agent's own business). No
 * environment field: the environment is the step's, fixed by the service.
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
 * What the MCP door calls for the four tools (plan §5: `SandboxToolSink.{sh, read, write, edit}`).
 * `tokenHash` is the SHA-256 hex of the bearer run token the door already checked for kind and
 * form; `input` is the raw tool arguments (validated again here). Never throws.
 */
export interface SandboxToolSink {
  sh(tokenHash: string, input: unknown): Promise<ToolResult<ShOutput>>;
  read(tokenHash: string, input: unknown): Promise<ToolResult<ReadOutput>>;
  write(tokenHash: string, input: unknown): Promise<ToolResult<WriteOutput>>;
  edit(tokenHash: string, input: unknown): Promise<ToolResult<EditOutput>>;
}

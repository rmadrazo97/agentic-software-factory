// The `claude` contract (plan §6, invariant 3). Shared by harness-claude (via seams), the
// launcher and the harness contract suite, so the closed argv set has one definition.
// *(S0)* marks a value spike S0 must confirm; change it here only, as a wave-0 change.
import type { StepKind } from './steps.js';
import { STEP_LIMITS } from './steps.js';

export const CLAUDE_HARNESS_TYPE = 'claude-code';

/** The MCP server name in every generated `--mcp-config`, and the one tool it serves. */
export const MCP_SERVER_NAME = 'factory';
export const GET_STEP_INPUT_TOOL = 'get_step_input';
/** The tool's name as `claude` sees it (in `--allowedTools`). */
export const GET_STEP_INPUT_TOOL_ID = `mcp__${MCP_SERVER_NAME}__${GET_STEP_INPUT_TOOL}`;
/**
 * v0.5 §3.1 step 1: the second tool on the run-token MCP endpoint. `STEP_TOOLS` is unchanged: the
 * tool is added per launch (`LaunchInput.raise`), and only to `build` and `fix` steps whose
 * effective agent's `tools` and `ceilings.tools` both hold `raise` (an absent `ceilings.tools`
 * allows nothing, §13 call 8). The service checks the same again when the tool is called.
 */
export const RAISE_TOOL = 'raise' as const;
/** The `raise` tool's name as `claude` sees it (in `--allowedTools`). */
export const RAISE_TOOL_ID = `mcp__${MCP_SERVER_NAME}__${RAISE_TOOL}` as const;
/**
 * The only step kinds that may carry the `raise` tool; a harness throws for any other (v0.5 §5
 * seams). v1.x (V1x design D3): `ask` (a gap in certified context) and `scan` (a finding of a
 * schedule or alert lane). `RAISE_TOOL_ID` stays out of `STEP_TOOLS`: it is added per launch, as
 * v0.5, when the agent's `tools` and `ceilings.tools` both hold `raise`. One gate.
 */
export const RAISE_STEP_KINDS = ['build', 'fix', 'ask', 'scan'] as const satisfies readonly StepKind[];
/** True for `build`, `fix`, `ask` and `scan`. */
export function isRaiseStepKind(kind: StepKind): boolean {
  return (RAISE_STEP_KINDS as readonly StepKind[]).includes(kind);
}

/** HTTP path of the MCP door (streamable HTTP transport) on its loopback port. */
export const MCP_PATH = '/mcp';

/** *(S0 question 1)* The permission mode for every step. Never `bypassPermissions`. */
export const CLAUDE_PERMISSION_MODE = 'dontAsk';
/** *(S0 question 1)* Nobody answers prompts: anything that would prompt is denied. */
export const CLAUDE_PERMISSION_PROMPTS = 'none';

/**
 * A step kind's turns: fixed (a number), `limits` (the launch's `maxTurns`, from the item's
 * `limits.maxTurns`), or bounded (GH-104 spec 2: the launch's `maxTurns`, which must be an integer
 * from `min` to `max`; anything else is refused, never clamped).
 */
export type StepTurns = number | 'limits' | { readonly min: number; readonly max: number };

/** Per step kind: `--tools`, `--allowedTools` (null: flag absent), whether the `factory` MCP server is configured, turns. */
export const STEP_TOOLS: Readonly<
  Record<
    StepKind,
    { tools: readonly string[]; allowedTools: readonly string[] | null; mcp: boolean; maxTurns: StepTurns }
  >
> = {
  triage: { tools: [], allowedTools: null, mcp: false, maxTurns: STEP_LIMITS.triageTurns },
  build: {
    tools: ['Read', 'Grep', 'Glob', 'Edit', 'Write', 'Bash'],
    allowedTools: ['Read', 'Grep', 'Glob', 'Edit', 'Write', 'Bash', GET_STEP_INPUT_TOOL_ID],
    mcp: true,
    maxTurns: 'limits',
  },
  fix: {
    tools: ['Read', 'Grep', 'Glob', 'Edit', 'Write', 'Bash'],
    allowedTools: ['Read', 'Grep', 'Glob', 'Edit', 'Write', 'Bash', GET_STEP_INPUT_TOOL_ID],
    mcp: true,
    maxTurns: 'limits',
  },
  verify: {
    tools: ['Read', 'Grep', 'Glob'],
    allowedTools: ['Read', 'Grep', 'Glob', GET_STEP_INPUT_TOOL_ID],
    mcp: true,
    // GH-104 spec 2: grows with the diff (`verifyTurnsFor`), within this range.
    maxTurns: { min: STEP_LIMITS.verifyTurns, max: STEP_LIMITS.verifyTurnsMax },
  },
  /** v0.3 §3.1: writes `specs/<key>/**` only (`STEP_WRITE_SCOPE`); no shell; 40 turns *(ours)*. */
  spec: {
    tools: ['Read', 'Grep', 'Glob', 'Edit', 'Write'],
    allowedTools: ['Read', 'Grep', 'Glob', 'Edit', 'Write', GET_STEP_INPUT_TOOL_ID],
    mcp: true,
    maxTurns: STEP_LIMITS.specTurns,
  },
  /** v0.3 §3.4 step 3: build's tools (it runs the pack's fixed scripts); writes `AGENTS.md` only. */
  onboard: {
    tools: ['Read', 'Grep', 'Glob', 'Edit', 'Write', 'Bash'],
    allowedTools: ['Read', 'Grep', 'Glob', 'Edit', 'Write', 'Bash', GET_STEP_INPUT_TOOL_ID],
    mcp: true,
    maxTurns: 'limits',
  },
  /** v1.x ASK (ASK-5): read tools over the mount only; writes nothing (`STEP_WRITE_SCOPE.ask` is empty). */
  ask: {
    tools: ['Read', 'Grep', 'Glob'],
    allowedTools: ['Read', 'Grep', 'Glob', GET_STEP_INPUT_TOOL_ID],
    mcp: true,
    maxTurns: STEP_LIMITS.askTurns,
  },
  /** v1.x TRG (TRG-4): read, maybe raise, never write (`STEP_WRITE_SCOPE.scan` is empty). */
  scan: {
    tools: ['Read', 'Grep', 'Glob'],
    allowedTools: ['Read', 'Grep', 'Glob', GET_STEP_INPUT_TOOL_ID],
    mcp: true,
    maxTurns: STEP_LIMITS.scanTurns,
  },
  /**
   * v1.x CUR: read tools only; the proposal is the step's output (`CandidateSchema`), which the
   * service guards and publishes itself (`STEP_WRITE_SCOPE['context-review']` bounds that file).
   */
  'context-review': {
    tools: ['Read', 'Grep', 'Glob'],
    allowedTools: ['Read', 'Grep', 'Glob', GET_STEP_INPUT_TOOL_ID],
    mcp: true,
    maxTurns: STEP_LIMITS.contextReviewTurns,
  },
};

/**
 * GH-118: a triage step's turns as the service may ask for them (`LaunchInput.triageTurns`): an
 * integer from `STEP_LIMITS.triageTurns` to `STEP_LIMITS.triageTurnsMax`. A harness refuses any other.
 */
export function isTriageTurns(n: unknown): n is number {
  return (
    typeof n === 'number' && Number.isInteger(n) && n >= STEP_LIMITS.triageTurns && n <= STEP_LIMITS.triageTurnsMax
  );
}

// ---- v0.6 (plan-v0.6 §3.4, §5): containment candidate A on `seat` ----

/**
 * The four run-token tools of candidate A (3.4; spike PoC-3). Each call is one or more `Sandbox`
 * verbs in the run's microVM; paths outside the worktree are refused (inv-56).
 */
export const SANDBOX_TOOLS = ['sh', 'read', 'write', 'edit'] as const;
export type SandboxToolName = (typeof SANDBOX_TOOLS)[number];

/** The tool IDs as `claude` sees them (in `--allowedTools`). */
export const SANDBOX_TOOL_IDS: Readonly<Record<SandboxToolName, string>> = {
  sh: `mcp__${MCP_SERVER_NAME}__sh`,
  read: `mcp__${MCP_SERVER_NAME}__read`,
  write: `mcp__${MCP_SERVER_NAME}__write`,
  edit: `mcp__${MCP_SERVER_NAME}__edit`,
};

/**
 * Which sandbox tools a step kind may call (the sink checks it again on every call). `verify`
 * reads only (owner call 4: no search tool); triage has no MCP at all; `spec` writes but has no
 * shell (as its v0.3 tools); `onboard` runs the pack's scripts, so it has `sh`.
 */
export const SANDBOX_TOOLS_BY_KIND: Readonly<Record<StepKind, readonly SandboxToolName[]>> = {
  triage: [],
  build: SANDBOX_TOOLS,
  fix: SANDBOX_TOOLS,
  verify: ['read'],
  spec: ['read', 'write', 'edit'],
  onboard: SANDBOX_TOOLS,
  /** v1.x: `ask` and `scan` read only, as `verify`. */
  ask: ['read'],
  scan: ['read'],
  /** v1.x CUR: reads only; its one-file proposal is output, not a write. */
  'context-review': ['read'],
};

/**
 * The step table for a harness in the seat box (3.4, inv-51): an **empty `--tools` allow-list**
 * for every kind (so a built-in tool a later CLI adds stays off; never a deny-list), and
 * `--allowedTools` holding only `factory` MCP tool IDs: `get_step_input`, the kind's sandbox
 * tools, and v0.5's `raise` per launch (`LaunchInput.raise`, build and fix only). Triage is
 * unchanged (no tools, no MCP). `STEP_TOOLS` stays the in-sandbox table (the v0.5 path) until
 * V6-12; `stepToolsFor` picks by harness host.
 */
export const SEAT_BOX_STEP_TOOLS: Readonly<
  Record<
    StepKind,
    { tools: readonly string[]; allowedTools: readonly string[] | null; mcp: boolean; maxTurns: StepTurns }
  >
> = Object.fromEntries(
  Object.entries(STEP_TOOLS).map(([kind, row]) => [
    kind,
    {
      tools: [],
      allowedTools: row.mcp
        ? [GET_STEP_INPUT_TOOL_ID, ...SANDBOX_TOOLS_BY_KIND[kind as StepKind].map((t) => SANDBOX_TOOL_IDS[t])]
        : null,
      mcp: row.mcp,
      maxTurns: row.maxTurns,
    },
  ]),
) as unknown as typeof STEP_TOOLS;

/**
 * *(spike PoC-4)* The hosts the `seat` route passes through on the seat listener only: the model
 * API and the login refresh (decision 47: nothing read or added). PoC-4 records the real list; a
 * host missing here fails the harness closed (its request is denied), it never widens the sandbox.
 */
export const SEAT_PASS_THROUGH_HOSTS = ['api.anthropic.com', 'console.anthropic.com'] as const;

/** Where the harness runs (`HarnessHost.name`). */
export const HARNESS_HOSTS = ['sandbox', 'seat-box'] as const;
export type HarnessHostName = (typeof HARNESS_HOSTS)[number];

/** The step table for a harness host: `seat-box` is candidate A's; `sandbox` is v0.5's `STEP_TOOLS`. */
export function stepToolsFor(host: HarnessHostName): typeof STEP_TOOLS {
  return host === 'seat-box' ? SEAT_BOX_STEP_TOOLS : STEP_TOOLS;
}

/**
 * Spike S3 question 1 (plan-v0.3 §12; PoC-2), not run yet: do hooks or settings a step writes
 * mid-run load in that same `claude` process, despite `--setting-sources user` and a deny rule on
 * `.claude/**`? Until the owner records "no" in `core/spikes/s3/RESULTS.md`, assume they may:
 * the safer answer. Then publish also refuses a step whose `.claude/**` bytes (tracked, untracked
 * and ignored files of the worktree) differ from its checkout, and the run user's home is reset
 * after every step (the runner already does). Set to `false` only on a recorded "no".
 */
export const S3_SETTINGS_MAY_LOAD_MID_RUN = true;

/** Boolean flags every step argv carries. */
export const CLAUDE_STEP_SWITCHES = ['-p', '--no-session-persistence', '--strict-mcp-config'] as const;

/** Valued flags every step argv carries, with their fixed value where there is one (null: per step). */
export const CLAUDE_STEP_OPTIONS = {
  '--output-format': 'json',
  '--permission-mode': CLAUDE_PERMISSION_MODE,
  '--permission-prompts': CLAUDE_PERMISSION_PROMPTS,
  '--setting-sources': 'user',
  '--mcp-config': null,
  '--append-system-prompt-file': null,
  '--max-turns': null,
  '--model': null,
  '--json-schema': null,
  '--tools': null,
  '--allowedTools': null,
} as const;

/** Flags never passed, by any step or by the launcher (§6). Also any flag not in the closed set. */
export const CLAUDE_NEVER_FLAGS = [
  '--bare',
  '--dangerously-skip-permissions',
  '--allow-dangerously-skip-permissions',
  '--resume',
  '-r',
  '--continue',
  '-c',
  '--fork-session',
  '--add-dir',
  '--settings',
  '--agents',
  '--agent',
  '--plugin-dir',
  '--plugin-url',
  '--system-prompt',
  '--system-prompt-file',
  '--permission-prompt-tool',
] as const;
/**
 * Values never passed to `--permission-mode`: `bypassPermissions` (§6), `auto` (classifier
 * approval), and the modes that prompt or plan (`manual`, `plan`, `default`). Only `dontAsk` and
 * S0's fallback `acceptEdits` fit §6.
 */
export const CLAUDE_NEVER_PERMISSION_MODES = ['bypassPermissions', 'auto', 'manual', 'plan', 'default'] as const;

/**
 * Variables that move billing or identity silently (model access). A run refuses to start if any
 * is set on the host (one refusal each); the launcher clears them from the child and prints them.
 */
export const CLAUDE_CLEAR_LIST = [
  'ANTHROPIC_API_KEY',
  'ANTHROPIC_AUTH_TOKEN',
  'ANTHROPIC_BASE_URL',
  'CLAUDE_CODE_OAUTH_TOKEN',
  'CLAUDE_CODE_USE_BEDROCK',
  'CLAUDE_CODE_USE_VERTEX',
  'CLAUDE_CODE_USE_FOUNDRY',
  'OPENAI_API_KEY',
  'CODEX_API_KEY',
  'GEMINI_API_KEY',
  'OPENROUTER_API_KEY',
] as const;

/** *(S0 question 3)* The auto-update switch set in every step's environment. */
export const CLAUDE_AUTOUPDATE_ENV = { DISABLE_AUTOUPDATER: '1' } as const;

/** The only variables a step's environment may hold (§6): `HOME`, `PATH`, `LANG` and the auto-update switch. */
export const HARNESS_ENV_KEYS = ['HOME', 'PATH', 'LANG', ...Object.keys(CLAUDE_AUTOUPDATE_ENV)] as readonly string[];

/** `claude --version` prints e.g. `2.1.332 (Claude Code)`; the pin is the leading semver. */
export const CLAUDE_VERSION_RE = /^\s*(\d+\.\d+\.\d+)(?:[\s(]|$)/;
export function parseClaudeVersion(stdout: string): string | null {
  return CLAUDE_VERSION_RE.exec(stdout)?.[1] ?? null;
}

/** Flags the launcher (`factory start`) passes to the owner's interactive `claude` (§10). No `-p`, no permission flag. */
export const LAUNCHER_FLAGS = ['--mcp-config', '--strict-mcp-config', '--append-system-prompt-file'] as const;

/**
 * v0.2 close-out (review M4): added after `LAUNCHER_FLAGS` when `factory start` opens a taken-over
 * run's commit. Only the person's own user settings load: the worktree's project and local
 * settings (`.claude/settings*.json`), whose hooks, status line and helpers would run commands on
 * open, do not. The takeover check also flags any changed file those settings name.
 */
export const LAUNCHER_TAKEOVER_FLAGS = ['--setting-sources', 'user'] as const;

/** The generated `--mcp-config` file for a step with MCP (`token` is a run or session token). */
export function mcpConfigFor(i: { url: string; token: string } | null): { mcpServers: Record<string, unknown> } {
  if (!i) return { mcpServers: {} };
  return {
    mcpServers: {
      [MCP_SERVER_NAME]: { type: 'http', url: i.url, headers: { Authorization: `Bearer ${i.token}` } },
    },
  };
}

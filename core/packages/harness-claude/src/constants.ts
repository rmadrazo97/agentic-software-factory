// The `claude` contract of plan §6 as this adapter uses it.
//
// These values mirror `@asf/api/src/harness.ts` (the single definition). Adapters may import
// only `@asf/seams`, which does not yet re-export them (request `.build/requests/4.md`); until
// it does, this file is the local copy. `harnessContract` compares every argv this adapter
// builds against the api values, so a drift fails the contract tests.
//
// *(S0)* marks a value spike S0 must confirm. Those are defaults of `ClaudeHarnessOptions`.

export type StepKind = 'triage' | 'build' | 'fix' | 'verify';
export const STEP_KINDS: readonly StepKind[] = ['triage', 'build', 'fix', 'verify'];

export const CLAUDE_HARNESS_TYPE = 'claude-code';

/** The MCP server name in every generated `--mcp-config`, and the one tool it serves. */
export const MCP_SERVER_NAME = 'factory';
export const GET_STEP_INPUT_TOOL_ID = `mcp__${MCP_SERVER_NAME}__get_step_input`;

/** Where the pinned, root-owned harness lives in the VM: `<root>/<version>/claude` (§3). */
export const HARNESS_ROOT = '/opt/asf/harness';

/**
 * *(S0 question 1)* Permission modes this adapter will pass. `dontAsk` (the default) denies every
 * tool not in `--allowedTools`; `acceptEdits` is S0's fallback. Nothing else is accepted, and
 * `bypassPermissions` never is (§6).
 */
export const CLAUDE_PERMISSION_MODES = ['dontAsk', 'acceptEdits'] as const;
export type ClaudePermissionMode = (typeof CLAUDE_PERMISSION_MODES)[number];
export const DEFAULT_PERMISSION_MODE: ClaudePermissionMode = 'dontAsk';
/** Values never passed to `--permission-mode`, whatever the configuration says. */
export const NEVER_PERMISSION_MODES = ['bypassPermissions', 'auto', 'manual', 'plan', 'default'] as const;
/** Nobody answers prompts in a step: anything that would prompt is denied. Not configurable. */
export const CLAUDE_PERMISSION_PROMPTS = 'none';

/** *(S0 question 3)* The auto-update switch set in every step's environment. */
export const DEFAULT_AUTOUPDATE_ENV: Readonly<Record<string, string>> = { DISABLE_AUTOUPDATER: '1' };

/** Built-in tools a step may use: read and search, plus edit and shell for build and fix. */
const READ_TOOLS = ['Read', 'Grep', 'Glob'] as const;
const EDIT_TOOLS = [...READ_TOOLS, 'Edit', 'Write', 'Bash'] as const;

export interface StepTools {
  /** `--tools`: the built-in tools that exist at all (empty: none). */
  tools: readonly string[];
  /** `--allowedTools`: what runs without a prompt; null leaves the flag out (triage). */
  allowedTools: readonly string[] | null;
  /** Whether the `factory` MCP server is configured (else the MCP config is empty). */
  mcp: boolean;
  /** Fixed turns, or `limits` for the item's `limits.maxTurns`. */
  maxTurns: number | 'limits';
}

/** The step table of §6. Triage: no tool, no MCP, 2 turns. Verify: read-only, 30 turns. */
export const CLAUDE_STEP_TOOLS: Readonly<Record<StepKind, StepTools>> = {
  triage: { tools: [], allowedTools: null, mcp: false, maxTurns: 2 },
  build: { tools: EDIT_TOOLS, allowedTools: [...EDIT_TOOLS, GET_STEP_INPUT_TOOL_ID], mcp: true, maxTurns: 'limits' },
  fix: { tools: EDIT_TOOLS, allowedTools: [...EDIT_TOOLS, GET_STEP_INPUT_TOOL_ID], mcp: true, maxTurns: 'limits' },
  verify: { tools: READ_TOOLS, allowedTools: [...READ_TOOLS, GET_STEP_INPUT_TOOL_ID], mcp: true, maxTurns: 30 },
};

/**
 * Tools no step lists: network fetch and search (S0 question 1 checks `WebFetch` is denied),
 * subagents and skills (they would widen the tool set), notebooks.
 */
export const NEVER_TOOLS = ['WebFetch', 'WebSearch', 'Task', 'Agent', 'Skill', 'NotebookEdit'] as const;

/** Flags never passed (§6). Any flag outside the closed set is also never passed. */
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
 * Variables that move billing or identity silently. A run refuses to start if any is set on the
 * host (one refusal each), and none ever reaches a step's environment.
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

/** Names of the files `launch` asks the service to write to the step's harness folder. */
export const HARNESS_FILES = { mcpConfig: 'mcp.json', kit: 'kit.md' } as const;

/** Refusal rule of the pin check; the same code as the `harness-version` start check. */
export const HARNESS_VERSION_RULE = 'harness-version';

/** `claude --version` prints e.g. `2.1.332 (Claude Code)`; the pin is the leading semver. */
const CLAUDE_VERSION_RE = /^\s*(\d+\.\d+\.\d+)(?:[\s(]|$)/;
export function parseClaudeVersion(stdout: string): string | null {
  return CLAUDE_VERSION_RE.exec(stdout)?.[1] ?? null;
}

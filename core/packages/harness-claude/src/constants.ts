// The `claude` contract of plan §6 as this adapter uses it.
//
// The shared values come from `@asf/api/src/harness.ts` (the single definition) through
// `@asf/seams`, the only package an adapter may import. What is the adapter's own (the
// permission-mode allow-list, its table types, file names) is defined here. `constants.test.ts`
// pins the §6 values literally, so a change in api still fails a test here.
//
// *(S0)* marks a value spike S0 must confirm. Those are defaults of `ClaudeHarnessOptions`.

import {
  stepToolsFor as apiStepToolsFor,
  CLAUDE_AUTOUPDATE_ENV,
  CLAUDE_NEVER_PERMISSION_MODES,
  CLAUDE_PERMISSION_MODE,
  type HarnessHostName,
  S3_SETTINGS_MAY_LOAD_MID_RUN,
  SANDBOX_TOOLS_BY_KIND,
  SEAT_BOX_STEP_TOOLS,
  STEP_TOOLS,
  type StepKind,
} from '@asf/seams';

export type { HarnessHostName, StepKind } from '@asf/seams';
export {
  CLAUDE_CLEAR_LIST,
  CLAUDE_HARNESS_TYPE,
  CLAUDE_NEVER_FLAGS,
  CLAUDE_PERMISSION_PROMPTS,
  GET_STEP_INPUT_TOOL_ID,
  HARNESS_HOSTS,
  isRaiseStepKind,
  // GH-118: the range of a long request's triage turns (`LaunchInput.triageTurns`).
  isTriageTurns,
  MCP_SERVER_NAME,
  parseClaudeVersion,
  // v0.5 §3.1 step 1: the `raise` tool as `claude` sees it, added to `--allowedTools` per launch
  // (`LaunchInput.raise`) and only for `RAISE_STEP_KINDS` (request V5-3: from api through seams).
  RAISE_STEP_KINDS,
  RAISE_TOOL_ID,
  // v0.6 §3.4: candidate A's four run-token tools, as `claude` sees them.
  SANDBOX_TOOL_IDS,
  SANDBOX_TOOLS_BY_KIND,
  STEP_KINDS,
} from '@asf/seams';

/** Where the pinned, root-owned harness lives in the VM: `<root>/<version>/claude` (§3). */
export const HARNESS_ROOT = '/opt/asf/harness';

/**
 * *(S0 question 1)* Permission modes this adapter will pass. `dontAsk` (the default) denies every
 * tool not in `--allowedTools`; `acceptEdits` is S0's fallback. Nothing else is accepted, and
 * `bypassPermissions` never is (§6).
 */
export const CLAUDE_PERMISSION_MODES = ['dontAsk', 'acceptEdits'] as const;
export type ClaudePermissionMode = (typeof CLAUDE_PERMISSION_MODES)[number];
/** The api default; typed here so a default outside the allow-list fails to compile. */
export const DEFAULT_PERMISSION_MODE: ClaudePermissionMode = CLAUDE_PERMISSION_MODE;
/** Values never passed to `--permission-mode`, whatever the configuration says. */
export const NEVER_PERMISSION_MODES = CLAUDE_NEVER_PERMISSION_MODES;

/** *(S0 question 3)* The auto-update switch set in every step's environment. */
export const DEFAULT_AUTOUPDATE_ENV: Readonly<Record<string, string>> = CLAUDE_AUTOUPDATE_ENV;

export interface StepTools {
  /** `--tools`: the built-in tools that exist at all (empty: none). */
  tools: readonly string[];
  /** `--allowedTools`: what runs without a prompt; null leaves the flag out (triage). */
  allowedTools: readonly string[] | null;
  /** Whether the `factory` MCP server is configured (else the MCP config is empty). */
  mcp: boolean;
  /**
   * Fixed turns, `limits` for the item's `limits.maxTurns`, or a range (verify, GH-104 spec 2): the
   * launch's `maxTurns`, refused unless an integer from `min` to `max`.
   */
  maxTurns: number | 'limits' | { readonly min: number; readonly max: number };
}

/**
 * The step table of §6 for the harness in the sandbox (v0.5's path, until V6-12). Triage: no tool,
 * no MCP, 2 turns. Verify: read-only, 30 to 60 turns.
 */
export const CLAUDE_STEP_TOOLS: Readonly<Record<StepKind, StepTools>> = STEP_TOOLS;

/**
 * v0.6 §3.4 (inv-51): the step table for the harness in the seat box (candidate A). `--tools` is
 * empty for every kind; `--allowedTools` holds `get_step_input` and the kind's sandbox tools
 * (`SANDBOX_TOOLS_BY_KIND`) only, plus `raise` per launch. Turns and MCP as `CLAUDE_STEP_TOOLS`.
 */
export const CLAUDE_SEAT_STEP_TOOLS: Readonly<Record<StepKind, StepTools>> = SEAT_BOX_STEP_TOOLS;

/** The step table for a harness host (api's `stepToolsFor`). */
export function stepToolsFor(host: HarnessHostName): Readonly<Record<StepKind, StepTools>> {
  return apiStepToolsFor(host);
}

/**
 * Tools no step lists: network fetch and search (S0 question 1 checks `WebFetch` is denied),
 * subagents and skills (they would widen the tool set), notebooks.
 */
export const NEVER_TOOLS = ['WebFetch', 'WebSearch', 'Task', 'Agent', 'Skill', 'NotebookEdit'] as const;

/** Names of the files `launch` asks the service to write to the step's harness folder. */
export const HARNESS_FILES = { mcpConfig: 'mcp.json', kit: 'kit.md' } as const;

/**
 * Built-in tools that can change files in the worktree. A step that has none of them (triage,
 * verify) cannot write `.claude/**`, so the post-step byte compare (S3-1) skips it.
 */
export const WRITING_TOOLS = ['Edit', 'Write', 'Bash', 'NotebookEdit'] as const;

/** v0.6: the sandbox tools that can change files in the worktree (candidate A). */
export const WRITING_SANDBOX_TOOLS = ['sh', 'write', 'edit'] as const;

/**
 * Whether a step kind can write files (build, fix, spec, onboard), wherever its harness runs: its
 * in-sandbox `--tools` hold a writing tool, or its seat-box sandbox tools do. Host-independent on
 * purpose, so the post-step compare never depends on which table launched the step.
 */
export function stepMayWrite(kind: StepKind): boolean {
  return (
    CLAUDE_STEP_TOOLS[kind].tools.some((t) => (WRITING_TOOLS as readonly string[]).includes(t)) ||
    SANDBOX_TOOLS_BY_KIND[kind].some((t) => (WRITING_SANDBOX_TOOLS as readonly string[]).includes(t))
  );
}

/**
 * Spike S3 question 1 (plan-v0.3 §12), not run yet: may hooks or settings a step writes mid-run
 * load in that same `claude` process, despite `--setting-sources user`? The default is api's
 * `S3_SETTINGS_MAY_LOAD_MID_RUN` (true, the safer answer), through seams (request V3-3 #1);
 * `constants.test.ts` pins it. Overridden only by `ClaudeHarnessOptions.settingsMayLoadMidRun`
 * on a recorded "no".
 */
export const DEFAULT_SETTINGS_MAY_LOAD_MID_RUN: boolean = S3_SETTINGS_MAY_LOAD_MID_RUN;

/** Refusal rule of the pin check; the same code as the `harness-version` start check. */
export const HARNESS_VERSION_RULE = 'harness-version';

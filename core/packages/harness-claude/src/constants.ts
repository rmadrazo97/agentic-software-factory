// The `claude` contract of plan §6 as this adapter uses it.
//
// The shared values come from `@asf/api/src/harness.ts` (the single definition) through
// `@asf/seams`, the only package an adapter may import. What is the adapter's own (the
// permission-mode allow-list, its table types, file names) is defined here. `constants.test.ts`
// pins the §6 values literally, so a change in api still fails a test here.
//
// *(S0)* marks a value spike S0 must confirm. Those are defaults of `ClaudeHarnessOptions`.

import {
  CLAUDE_AUTOUPDATE_ENV,
  CLAUDE_NEVER_PERMISSION_MODES,
  CLAUDE_PERMISSION_MODE,
  MCP_SERVER_NAME,
  S3_SETTINGS_MAY_LOAD_MID_RUN,
  STEP_TOOLS,
  type StepKind,
} from '@asf/seams';

export type { StepKind } from '@asf/seams';
export {
  CLAUDE_CLEAR_LIST,
  CLAUDE_HARNESS_TYPE,
  CLAUDE_NEVER_FLAGS,
  CLAUDE_PERMISSION_PROMPTS,
  GET_STEP_INPUT_TOOL_ID,
  MCP_SERVER_NAME,
  parseClaudeVersion,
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
  /** Fixed turns, or `limits` for the item's `limits.maxTurns`. */
  maxTurns: number | 'limits';
}

/** The step table of §6. Triage: no tool, no MCP, 2 turns. Verify: read-only, 30 turns. */
export const CLAUDE_STEP_TOOLS: Readonly<Record<StepKind, StepTools>> = STEP_TOOLS;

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

/** Whether a step kind's `--tools` include a tool that can write files (build, fix, spec, onboard). */
export function stepMayWrite(kind: StepKind): boolean {
  return CLAUDE_STEP_TOOLS[kind].tools.some((t) => (WRITING_TOOLS as readonly string[]).includes(t));
}

/**
 * Spike S3 question 1 (plan-v0.3 §12), not run yet: may hooks or settings a step writes mid-run
 * load in that same `claude` process, despite `--setting-sources user`? The default is api's
 * `S3_SETTINGS_MAY_LOAD_MID_RUN` (true, the safer answer), through seams (request V3-3 #1);
 * `constants.test.ts` pins it. Overridden only by `ClaudeHarnessOptions.settingsMayLoadMidRun`
 * on a recorded "no".
 */
export const DEFAULT_SETTINGS_MAY_LOAD_MID_RUN: boolean = S3_SETTINGS_MAY_LOAD_MID_RUN;

/**
 * v0.5 §3.1 step 1: the `raise` tool as `claude` sees it, added to `--allowedTools` per launch
 * (`LaunchInput.raise`) and only for these kinds. Defined here because `@asf/seams` does not
 * re-export api's `RAISE_TOOL_ID` and `RAISE_STEP_KINDS` yet (request V5-3); `constants.test.ts`
 * pins the literals and `harnessRaiseContract` compares them with api's.
 */
export const RAISE_TOOL_ID = `mcp__${MCP_SERVER_NAME}__raise` as const;
export const RAISE_STEP_KINDS = ['build', 'fix'] as const satisfies readonly StepKind[];

export function isRaiseStepKind(kind: StepKind): boolean {
  return (RAISE_STEP_KINDS as readonly StepKind[]).includes(kind);
}

/** Refusal rule of the pin check; the same code as the `harness-version` start check. */
export const HARNESS_VERSION_RULE = 'harness-version';

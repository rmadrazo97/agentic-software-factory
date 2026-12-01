// `launch`: the closed argv of §6 for one step (invariants 3 and 6). Pure: no I/O.
// The brief never enters argv, env or a file: `stdinText` goes to stdin only, the step's input
// arrives through `get_step_input`, and the MCP token sits only in the 0600 MCP config file.
// v0.6 §3.4 (inv-51): `LaunchInput.harnessHost` picks the step table. `seat-box` (candidate A):
// an empty `--tools` allow-list and `factory` MCP tool IDs only; the plan is otherwise the same.
import { HARNESS_DIR_FROM_CWD, type LaunchInput, type LaunchPlan } from '@asf/seams';
import {
  CLAUDE_PERMISSION_PROMPTS,
  CLAUDE_STEP_TOOLS,
  HARNESS_FILES,
  HARNESS_HOSTS,
  type HarnessHostName,
  isRaiseStepKind,
  MCP_SERVER_NAME,
  RAISE_TOOL_ID,
  STEP_KINDS,
  type StepKind,
  type StepTools,
  stepToolsFor,
} from './constants.js';
import { HarnessLaunchError } from './errors.js';
import type { ResolvedOptions } from './options.js';

// Model IDs and aliases: `claude-opus-4-1-20250805`, `us.anthropic.claude-…`, `sonnet[1m]`.
// Never starting with `-`, so a model ID cannot become a flag.
const MODEL_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:/@[\]-]{0,199}$/;
// Run and session tokens (`asfr_…`, `asfs.<key>.<expiry>.<mac>`): bearer-safe characters only.
const TOKEN_RE = /^[A-Za-z0-9._~+/=-]{8,512}$/;
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);

function kindOf(kind: unknown): StepKind {
  if (!(STEP_KINDS as readonly unknown[]).includes(kind)) throw new HarnessLaunchError('bad-kind', 'unknown step kind');
  return kind as StepKind;
}

/**
 * The step table for where the harness runs: absent is v0.5's in-sandbox table (until V6-12);
 * anything but a known host name is a caller's bug and the step does not run.
 */
function tableFor(host: unknown): Readonly<Record<StepKind, StepTools>> {
  if (host === undefined) return stepToolsFor('sandbox');
  if (!(HARNESS_HOSTS as readonly unknown[]).includes(host)) {
    throw new HarnessLaunchError('bad-host', 'unknown harness host');
  }
  return stepToolsFor(host as HarnessHostName);
}

/** The step's turns: fixed for triage, verify and spec; the item's limit for build, fix and onboard. */
function turnsFor(kind: StepKind, maxTurns: number): number {
  const fixed = CLAUDE_STEP_TOOLS[kind].maxTurns;
  if (fixed !== 'limits') return fixed;
  if (!Number.isInteger(maxTurns) || maxTurns < 1) {
    throw new HarnessLaunchError('bad-turns', 'maxTurns must be a positive integer');
  }
  return maxTurns;
}

/**
 * The MCP config file. The service reaches the VM's loopback through `ssh -R`, so the URL must be
 * loopback; anything else would send the run token off the machine.
 */
function mcpConfig(kind: StepKind, mcp: LaunchInput['mcp']): string {
  if (!CLAUDE_STEP_TOOLS[kind].mcp) return JSON.stringify({ mcpServers: {} });
  if (!mcp) throw new HarnessLaunchError('missing-mcp', `${kind} needs an MCP URL and token`);
  let url: URL;
  try {
    url = new URL(mcp.url);
  } catch {
    throw new HarnessLaunchError('bad-mcp-url', 'MCP URL does not parse');
  }
  if (url.protocol !== 'http:' || !LOOPBACK_HOSTS.has(url.hostname) || url.username || url.password) {
    throw new HarnessLaunchError('bad-mcp-url', 'MCP URL must be plain http on loopback');
  }
  if (!TOKEN_RE.test(mcp.token)) throw new HarnessLaunchError('bad-token', 'MCP token has unexpected characters');
  return JSON.stringify({
    mcpServers: {
      [MCP_SERVER_NAME]: { type: 'http', url: mcp.url, headers: { Authorization: `Bearer ${mcp.token}` } },
    },
  });
}

/**
 * `--allowedTools` of the step (null: the flag is left out). v0.5 §3.1 step 1: `raise: true` adds
 * `RAISE_TOOL_ID` once, for `build` and `fix` only; any other kind, or a non-boolean value, is a
 * caller's bug and the step does not run. Nothing else changes: `--tools` lists built-in tools
 * only, and the `factory` MCP server in the config already serves the tool to the run token.
 */
function allowedTools(t: StepTools, kind: StepKind, raise: unknown): readonly string[] | null {
  const base = t.allowedTools;
  if (raise === undefined || raise === false) return base;
  if (raise !== true) throw new HarnessLaunchError('bad-raise', 'raise must be a boolean');
  if (!isRaiseStepKind(kind) || base === null) {
    throw new HarnessLaunchError('bad-raise', `${kind} cannot carry the raise tool`);
  }
  return base.includes(RAISE_TOOL_ID) ? base : [...base, RAISE_TOOL_ID];
}

function schemaArg(schema: unknown): string {
  if (schema === null || typeof schema !== 'object' || Array.isArray(schema)) {
    throw new HarnessLaunchError('bad-schema', 'output schema must be a JSON object');
  }
  return JSON.stringify(schema);
}

/** The argv of one step. Order follows §6; `--allowedTools` is last so its variadic list ends the argv. */
export function buildArgv(opts: ResolvedOptions, i: LaunchInput): string[] {
  const kind = kindOf(i.kind);
  const t = tableFor(i.harnessHost)[kind];
  const allowed = allowedTools(t, kind, i.raise);
  if (typeof i.modelId !== 'string' || !MODEL_ID_RE.test(i.modelId)) {
    throw new HarnessLaunchError('bad-model', 'model ID has unexpected characters');
  }
  const ref = (file: string) => `${HARNESS_DIR_FROM_CWD}/${file}`;
  return [
    opts.binaryPath,
    '-p',
    '--output-format',
    'json',
    '--permission-mode',
    opts.permissionMode,
    '--permission-prompts',
    CLAUDE_PERMISSION_PROMPTS,
    '--setting-sources',
    'user',
    '--no-session-persistence',
    '--strict-mcp-config',
    '--mcp-config',
    ref(HARNESS_FILES.mcpConfig),
    '--append-system-prompt-file',
    ref(HARNESS_FILES.kit),
    '--max-turns',
    String(turnsFor(kind, i.maxTurns)),
    '--model',
    i.modelId,
    '--json-schema',
    schemaArg(i.outputSchema),
    '--tools',
    t.tools.join(','),
    ...(allowed ? ['--allowedTools', allowed.join(',')] : []),
  ];
}

export function buildLaunchPlan(opts: ResolvedOptions, i: LaunchInput): LaunchPlan {
  const argv = buildArgv(opts, i);
  if (typeof i.kitText !== 'string' || typeof i.stdinText !== 'string') {
    throw new HarnessLaunchError('bad-text', 'kit text and stdin text must be strings');
  }
  return {
    argv,
    env: { ...opts.env },
    stdin: i.stdinText,
    files: [
      { pathRel: HARNESS_FILES.mcpConfig, content: mcpConfig(i.kind, i.mcp), mode: 0o600 },
      { pathRel: HARNESS_FILES.kit, content: i.kitText, mode: 0o644 },
    ],
  };
}

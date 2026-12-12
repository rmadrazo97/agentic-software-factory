// `launch`: the closed argv of §6 for one step (invariants 3 and 6). Pure: no I/O.
// The brief never enters argv, env or a file: `stdinText` goes to stdin only, the step's input
// arrives through `get_step_input`, and the MCP token sits only in the 0600 MCP config file.
// v0.6 §3.4 (inv-51): `LaunchInput.harnessHost` picks the step table. `seat-box` (candidate A):
// an empty `--tools` allow-list and `factory` MCP tool IDs only; the plan is otherwise the same.
// v0.7 (3.5): `ClaudeLaunchInput.route` is a key-route launch in the run's microVM (host `sandbox`,
// built-in tools): the route's exact environment, the proxy, and the MCP door through the proxy.
import { HARNESS_DIR_FROM_CWD, type KeyRouteLaunch, type LaunchInput, type LaunchPlan, proxyEnvFor } from '@asf/seams';
import {
  CLAUDE_PERMISSION_PROMPTS,
  CLAUDE_STEP_TOOLS,
  HARNESS_FILES,
  HARNESS_HOSTS,
  type HarnessHostName,
  isRaiseStepKind,
  isTriageTurns,
  MCP_SERVER_NAME,
  RAISE_TOOL_ID,
  STEP_KINDS,
  type StepKind,
  type StepTools,
  stepToolsFor,
} from './constants.js';
import { HarnessLaunchError } from './errors.js';
import { CA_FILE_ENV, KEY_ROUTE_HARNESS_ENV, keyRouteMcpUrlOk, proxyHostOf, routeEnvRefusals } from './key-route.js';
import type { ResolvedOptions } from './options.js';

/** v0.7 (3.5): seams' `KeyRouteLaunch` (request V7-7 #1 landed); kept as names for this package. */
export type { KeyRouteLaunch };

/** `LaunchInput` with v0.7's key route: now the seam's own `LaunchInput`. */
export type ClaudeLaunchInput = LaunchInput;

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

/**
 * The step's turns: fixed for triage, spec, ask, scan and context-review; the item's limit for
 * build, fix and onboard; for verify (GH-104 spec 2) the launch's `maxTurns`, only as an integer
 * within the table's range (anything else is a caller's bug: refused, never clamped).
 * GH-118: triage takes `triageTurns` when set (a long request), only within its fixed ceiling.
 */
function turnsFor(kind: StepKind, maxTurns: number, triageTurns: unknown): number {
  if (triageTurns !== undefined) {
    if (kind !== 'triage' || !isTriageTurns(triageTurns)) {
      throw new HarnessLaunchError('bad-turns', 'triageTurns only for triage, within its ceiling');
    }
    return triageTurns;
  }
  const fixed = CLAUDE_STEP_TOOLS[kind].maxTurns;
  if (typeof fixed === 'number') return fixed;
  if (fixed !== 'limits') {
    if (!Number.isInteger(maxTurns) || maxTurns < fixed.min || maxTurns > fixed.max) {
      throw new HarnessLaunchError(
        'bad-turns',
        `${kind} maxTurns must be an integer from ${fixed.min} to ${fixed.max}`,
      );
    }
    return maxTurns;
  }
  if (!Number.isInteger(maxTurns) || maxTurns < 1) {
    throw new HarnessLaunchError('bad-turns', 'maxTurns must be a positive integer');
  }
  return maxTurns;
}

/** Seat and v0.5 launches: the service reaches the VM's loopback through `ssh -R`. */
function loopbackUrlOk(raw: string): boolean {
  const url = new URL(raw);
  return url.protocol === 'http:' && LOOPBACK_HOSTS.has(url.hostname) && !url.username && !url.password;
}

/**
 * The MCP config file. The URL must pass `urlOk` (loopback, or on a key route the proxy's MCP
 * rule); anything else would send the run token off the machine.
 */
function mcpConfig(kind: StepKind, mcp: LaunchInput['mcp'], urlOk: (url: string) => boolean): string {
  if (!CLAUDE_STEP_TOOLS[kind].mcp) return JSON.stringify({ mcpServers: {} });
  if (!mcp) throw new HarnessLaunchError('missing-mcp', `${kind} needs an MCP URL and token`);
  if (typeof mcp.url !== 'string' || !URL.canParse(mcp.url)) {
    throw new HarnessLaunchError('bad-mcp-url', 'MCP URL does not parse');
  }
  if (!urlOk(mcp.url)) {
    throw new HarnessLaunchError('bad-mcp-url', 'MCP URL must be plain http on loopback or the run proxy');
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
    String(turnsFor(kind, i.maxTurns, i.triageTurns)),
    '--model',
    i.modelId,
    '--json-schema',
    schemaArg(i.outputSchema),
    '--tools',
    t.tools.join(','),
    ...(allowed ? ['--allowedTools', allowed.join(',')] : []),
  ];
}

/**
 * A key-route launch's environment and MCP URL rule (3.5). The route runs only on the `sandbox`
 * host; its environment must be exactly the route's (`routeEnvRefusals`: the credential a
 * placeholder, never `CLAUDE_CODE_OAUTH_TOKEN` or a cloud flag); the proxy URL an IP and port.
 * The closed environment is then: the base (`HOME`, `PATH`, `LANG`, auto-update off), the route's
 * variables, nonessential traffic off, the proxy's CA file, and the proxy variables.
 */
function keyRoute(
  opts: ResolvedOptions,
  i: ClaudeLaunchInput,
): { env: Record<string, string>; urlOk: (url: string) => boolean } {
  const r = i.route as KeyRouteLaunch;
  if (r === null || typeof r !== 'object') throw new HarnessLaunchError('bad-route-env', 'route must be an object');
  if (i.harnessHost !== 'sandbox') {
    throw new HarnessLaunchError('bad-host', 'a key route runs the harness on the sandbox host only');
  }
  const refusals = routeEnvRefusals(r.name, r.env);
  if (refusals.length > 0) {
    throw new HarnessLaunchError('bad-route-env', refusals.map((x) => x.message).join('; '));
  }
  const proxyHost = proxyHostOf(r.proxyUrl);
  if (proxyHost === null) throw new HarnessLaunchError('bad-proxy', 'proxy URL must be http://<IPv4>:<port>');
  return {
    env: {
      ...opts.env,
      ...r.env,
      ...KEY_ROUTE_HARNESS_ENV,
      [CA_FILE_ENV]: opts.proxyCaFile,
      ...proxyEnvFor({ url: r.proxyUrl, caPem: '' }),
    },
    urlOk: (url) => keyRouteMcpUrlOk(url, proxyHost),
  };
}

export function buildLaunchPlan(opts: ResolvedOptions, i: ClaudeLaunchInput): LaunchPlan {
  const argv = buildArgv(opts, i);
  if (typeof i.kitText !== 'string' || typeof i.stdinText !== 'string') {
    throw new HarnessLaunchError('bad-text', 'kit text and stdin text must be strings');
  }
  const { env, urlOk } = i.route === undefined ? { env: { ...opts.env }, urlOk: loopbackUrlOk } : keyRoute(opts, i);
  return {
    argv,
    env,
    stdin: i.stdinText,
    files: [
      { pathRel: HARNESS_FILES.mcpConfig, content: mcpConfig(i.kind, i.mcp, urlOk), mode: 0o600 },
      { pathRel: HARNESS_FILES.kit, content: i.kitText, mode: 0o644 },
    ],
  };
}

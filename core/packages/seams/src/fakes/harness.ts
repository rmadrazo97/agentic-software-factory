// FakeHarness (plan §4): the executable specification of the harness seam. Its `launch` builds
// the same closed argv as the real `claude-code` adapter, but argv[0] is a generated
// `fake-claude.mjs`; it passes `harnessContract`. Scripted behaviour (see fake-claude.ts) is
// passed in FAKE_CLAUDE_SCRIPT, the one variable outside the closed environment, and only when
// a script is set, so the contract runs on an unscripted instance.
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  CLAUDE_AUTOUPDATE_ENV,
  CLAUDE_CLEAR_LIST,
  CLAUDE_HARNESS_TYPE,
  CLAUDE_PERMISSION_MODE,
  CLAUDE_PERMISSION_PROMPTS,
  isKeyRoute,
  isRaiseStepKind,
  isTriageTurns,
  KEY_PLACEHOLDER_RE,
  KEY_ROUTE_CREDENTIAL_ENV,
  KEY_ROUTE_ENV_KEYS,
  mcpConfigFor,
  parseClaudeVersion,
  RAISE_TOOL_ID,
  type StepKind,
  type StepTurns,
  stepToolsFor,
} from '@asf/api';
import { HARNESS_DIR_FROM_CWD } from '../layout.js';
import { proxyEnvFor } from '../proxy-env.js';
import { PREFLIGHT_RULES } from '../rules.js';
import type {
  Harness,
  HarnessHost,
  HarnessResult,
  KeyRouteLaunch,
  LaunchInput,
  LaunchPlan,
  PreflightInput,
  Refusal,
} from '../types.js';
import { FAKE_CLAUDE_ENV, type FakeClaudeBehaviour, fakeClaudeSource } from './fake-claude.js';

export interface FakeClaudeScript {
  behaviour: FakeClaudeBehaviour;
  /** Structured output per step kind (default: a valid minimal output). */
  outputs?: Partial<Record<StepKind, unknown>>;
  /** v0.3: the item key a `spec` step writes under (`specs/<key>/`); default `ASF-1`. */
  key?: string;
  /**
   * v0.5, behaviour `raise`: the `raise` tool input each call sends (default `FAKE_CLAUDE_RAISE_INPUT`),
   * how many calls a build or fix step makes (default 1), and an absolute file (outside the
   * worktree) the answers are appended to, one JSON line each. See `fake-claude.ts`.
   */
  raise?: { input?: Record<string, unknown>; times?: number; answersFile?: string };
  /**
   * v0.6, behaviour `sandbox-tools` (and `hostile`): the calls a build or fix step makes on its
   * `factory` MCP server, in order (`name` one of `sh`, `read`, `write`, `edit`), and an absolute
   * file the answers are appended to, one JSON line each. See `fake-claude.ts`.
   */
  tools?: { calls?: { name: string; arguments: Record<string, unknown> }[]; answersFile?: string };
  /** v0.7: the result's `total_cost_usd` (default 0.01): the harness-reported figure. */
  cost?: number;
  /**
   * v0.7, behaviour `model-loop`: at most `max` model calls (default 100); `keepTrying` keeps
   * calling after a refusal; each status appended to `answersFile` (absolute) as one JSON line.
   */
  loop?: { max?: number; keepTrying?: boolean; answersFile?: string };
}

export interface FakeHarnessOptions {
  /** What `--version` prints (default `2.1.332`). */
  version?: string;
  script?: FakeClaudeScript;
  /** HOME inside the sandbox (default: a temp folder). */
  home?: string;
  path?: string;
}

export const HARNESS_FILES = { mcpConfig: 'mcp.json', kit: 'kit.md', schema: 'schema.json' } as const;

export class FakeHarness implements Harness {
  readonly type = CLAUDE_HARNESS_TYPE;
  readonly clearList: readonly string[] = CLAUDE_CLEAR_LIST;
  /** Absolute path of the generated `fake-claude.mjs`. */
  readonly binPath: string;
  private readonly dir: string;
  private script: FakeClaudeScript | undefined;

  constructor(private readonly opts: FakeHarnessOptions = {}) {
    this.dir = mkdtempSync(join(tmpdir(), 'asf-fake-claude-'));
    this.binPath = join(this.dir, 'fake-claude.mjs');
    writeFileSync(this.binPath, fakeClaudeSource({ nodePath: process.execPath, version: opts.version ?? '2.1.332' }));
    chmodSync(this.binPath, 0o755);
    this.script = opts.script;
  }

  /** Changes the scripted behaviour for later launches (e2e scenarios). */
  setScript(script: FakeClaudeScript | undefined): void {
    this.script = script;
  }

  private env(): Record<string, string> {
    const env: Record<string, string> = {
      HOME: this.opts.home ?? tmpdir(),
      PATH: this.opts.path ?? '/usr/local/bin:/usr/bin:/bin',
      LANG: 'C.UTF-8',
      ...CLAUDE_AUTOUPDATE_ENV,
    };
    if (this.script) env[FAKE_CLAUDE_ENV] = JSON.stringify(this.script);
    return env;
  }

  async version(host: HarnessHost, runId: string, stepId: string): Promise<string> {
    const res = await host.exec(
      runId,
      stepId,
      { argv: [this.binPath, '--version'], env: this.env(), stdin: '', files: [] },
      30_000,
    );
    const v = res.exitCode === 0 ? parseClaudeVersion(res.stdout) : null;
    if (!v) throw new Error('harness version not found');
    return v;
  }

  preflight(i: PreflightInput): Refusal[] {
    const out: Refusal[] = [];
    for (const v of this.clearList) {
      if (i.hostEnv[v] !== undefined)
        out.push({ rule: PREFLIGHT_RULES.clearList, message: `${v} is set; unset it before starting runs` });
    }
    const paths = new Set([...i.protectedFiles.keys(), ...i.worktreeFiles.keys()]);
    for (const p of [...paths].sort()) {
      if (i.protectedFiles.get(p) !== i.worktreeFiles.get(p)) {
        out.push({
          rule: PREFLIGHT_RULES.harnessConfig,
          message: 'harness config differs from the protected branch',
          path: p,
        });
      }
    }
    return out;
  }

  launch(i: LaunchInput): LaunchPlan {
    // v0.6 §3.4: the seat box gets candidate A's table (empty `--tools`, MCP tool IDs only).
    const t = stepToolsFor(i.harnessHost ?? 'sandbox')[i.kind];
    // v0.5 §5: the raise tool only for build and fix; anything else is a caller's bug, refused.
    if (i.raise === true && !isRaiseStepKind(i.kind)) throw new Error(`${i.kind} cannot carry the raise tool`);
    const allowed = t.allowedTools && i.raise === true ? [...t.allowedTools, RAISE_TOOL_ID] : t.allowedTools;
    // GH-118: a long request's triage turns, within the fixed ceiling; anything else is a caller's bug.
    if (i.triageTurns !== undefined && (i.kind !== 'triage' || !isTriageTurns(i.triageTurns)))
      throw new Error('triageTurns only for triage, within its ceiling');
    const turns = i.triageTurns ?? turnsOf(i.kind, t.maxTurns, i.maxTurns);
    const ref = (f: string) => `${HARNESS_DIR_FROM_CWD}/${f}`;
    const argv = [
      this.binPath,
      '-p',
      '--output-format',
      'json',
      '--permission-mode',
      CLAUDE_PERMISSION_MODE,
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
      String(turns),
      '--model',
      i.modelId,
      '--json-schema',
      JSON.stringify(i.outputSchema),
      '--tools',
      t.tools.join(','),
      ...(allowed ? ['--allowedTools', allowed.join(',')] : []),
    ];
    const mcp = t.mcp ? (i.mcp ?? null) : null;
    if (t.mcp && !mcp) throw new Error(`${i.kind} needs an MCP token`);
    return {
      argv,
      env: i.route === undefined ? this.env() : { ...this.env(), ...keyRouteEnv(i) },
      stdin: i.stdinText,
      files: [
        { pathRel: HARNESS_FILES.mcpConfig, content: JSON.stringify(mcpConfigFor(mcp)), mode: 0o600 },
        { pathRel: HARNESS_FILES.kit, content: i.kitText, mode: 0o644 },
      ],
    };
  }

  parseResult(stdout: string): HarnessResult {
    return parseClaudeResult(stdout);
  }

  cleanup(): void {
    rmSync(this.dir, { recursive: true, force: true });
  }
}

const BAD: HarnessResult = { ok: false, turns: 0, permissionDenials: 0, errorCode: 'bad-output' };
const PLAN_LIMIT_RE = /usage limit|limit reached|hit your limit|out of extra usage/i;

/** The reference parse of `claude -p --output-format json` (fixtures in `fixtures/claude`). */
export function parseClaudeResult(stdout: string): HarnessResult {
  let j: unknown;
  try {
    j = JSON.parse(stdout.trim());
  } catch {
    return { ...BAD };
  }
  if (j === null || typeof j !== 'object' || Array.isArray(j)) return { ...BAD };
  const o = j as Record<string, unknown>;
  if (o.type !== 'result' || typeof o.subtype !== 'string') return { ...BAD };
  const turns = typeof o.num_turns === 'number' && Number.isInteger(o.num_turns) && o.num_turns >= 0 ? o.num_turns : 0;
  const permissionDenials = Array.isArray(o.permission_denials) ? o.permission_denials.length : 0;
  const base: HarnessResult = {
    ok: false,
    turns,
    permissionDenials,
    ...(typeof o.total_cost_usd === 'number' && o.total_cost_usd >= 0 ? { reportedCostUsd: o.total_cost_usd } : {}),
  };
  if (o.subtype === 'error_max_turns') return { ...base, errorCode: 'max-turns' };
  if (o.subtype === 'error_max_structured_output_retries') return { ...base, errorCode: 'bad-output' };
  if (o.subtype !== 'success') return { ...base, errorCode: 'crash' };
  if (o.is_error === true) {
    return {
      ...base,
      errorCode: typeof o.result === 'string' && PLAN_LIMIT_RE.test(o.result) ? 'plan-limit' : 'crash',
    };
  }
  let structured: unknown = o.structured_output;
  if (structured === undefined && typeof o.result === 'string') {
    try {
      structured = JSON.parse(o.result);
    } catch {
      structured = undefined;
    }
  }
  if (structured === null || typeof structured !== 'object') return { ...base, errorCode: 'bad-output' };
  return { ...base, ok: true, structured };
}

/**
 * v0.7 (3.5): a key-route launch's added environment, checked as `harnessKeyRouteContract` says:
 * the sandbox host only; exactly the route's variables, its credential the placeholder; never a
 * subscription login or a cloud flag; then nonessential traffic off and the proxy variables.
 */
function keyRouteEnv(i: LaunchInput): Record<string, string> {
  const r = i.route as KeyRouteLaunch;
  if (i.harnessHost !== 'sandbox') throw new Error('a key route runs the harness on the sandbox host only');
  if (!isKeyRoute(r.name)) throw new Error('not a key route');
  const names = Object.keys(r.env).sort();
  if (JSON.stringify(names) !== JSON.stringify([...KEY_ROUTE_ENV_KEYS[r.name]].sort()))
    throw new Error("the route environment is not exactly the route's variables");
  if (!KEY_PLACEHOLDER_RE.test(r.env[KEY_ROUTE_CREDENTIAL_ENV[r.name]] ?? ''))
    throw new Error("the route's credential is not its placeholder");
  if (!/^http:\/\/[0-9.]+:\d{1,5}$/.test(r.proxyUrl)) throw new Error('the proxy URL is not http://<IPv4>:<port>');
  return {
    ...r.env,
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    ...proxyEnvFor({ url: r.proxyUrl, caPem: '' }),
  };
}

/**
 * The launch's turns by the step table, as the real harness reads them (GH-104 spec 2): fixed, the
 * item's limit, or for a bounded kind (verify) the launch's `maxTurns` only as an integer in range.
 */
function turnsOf(kind: StepKind, t: StepTurns, maxTurns: number): number {
  if (typeof t === 'number') return t;
  if (t === 'limits') return maxTurns;
  if (!Number.isInteger(maxTurns) || maxTurns < t.min || maxTurns > t.max) {
    throw new Error(`bad-turns: ${kind} maxTurns must be an integer from ${t.min} to ${t.max}`);
  }
  return maxTurns;
}

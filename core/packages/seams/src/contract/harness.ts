// harnessContract (plan §4, §6, invariants 3 and 6): every harness adapter and the fake run it.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  CLAUDE_CLEAR_LIST,
  CLAUDE_HARNESS_TYPE,
  CLAUDE_NEVER_FLAGS,
  CLAUDE_NEVER_PERMISSION_MODES,
  CLAUDE_STEP_OPTIONS,
  CLAUDE_STEP_SWITCHES,
  checkAnthropicKey,
  HARNESS_ENV_KEYS,
  KEY_PLACEHOLDER_RE,
  KEY_ROUTE_CREDENTIAL_ENV,
  KEY_ROUTE_ENV_KEYS,
  type KeyRouteName,
  MCP_SERVER_NAME,
  RAISE_STEP_KINDS,
  RAISE_TOOL_ID,
  SEAT_BOX_STEP_TOOLS,
  STEP_KINDS,
  STEP_TOOLS,
  type StepKind,
  stepOutputJsonSchema,
} from '@asf/api';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { HARNESS_DIR_FROM_CWD } from '../layout.js';
import { proxyEnvFor } from '../proxy-env.js';
import { PREFLIGHT_RULES } from '../rules.js';
import type { Harness, HarnessHost, HarnessResult, KeyRouteLaunch, LaunchInput, LaunchPlan } from '../types.js';

/** Where the recorded (in v0.1: provisional) `claude` result fixtures live. */
export const CLAUDE_FIXTURES_DIR = fileURLToPath(new URL('../../fixtures/claude/', import.meta.url));

export interface ClaudeFixtureCase {
  name: string;
  file: string;
  expected: HarnessResult;
}
export interface ClaudeFixtures {
  provisional: boolean;
  version: string;
  versionFile: string;
  cases: ClaudeFixtureCase[];
}

export function loadClaudeFixtures(): ClaudeFixtures & { read(file: string): string } {
  const index = JSON.parse(readFileSync(`${CLAUDE_FIXTURES_DIR}cases.json`, 'utf8')) as ClaudeFixtures;
  return { ...index, read: (file) => readFileSync(`${CLAUDE_FIXTURES_DIR}${file}`, 'utf8') };
}

export interface HarnessContractEnv {
  harness: Harness;
  cleanup?: () => Promise<void>;
}

interface ParsedArgv {
  binary: string;
  switches: Set<string>;
  options: Map<string, string>;
  unknown: string[];
  duplicates: string[];
}

function parseArgv(argv: readonly string[]): ParsedArgv {
  const switches = new Set<string>();
  const options = new Map<string, string>();
  const unknown: string[] = [];
  const duplicates: string[] = [];
  for (let i = 1; i < argv.length; i += 1) {
    const a = argv[i] as string;
    if ((CLAUDE_STEP_SWITCHES as readonly string[]).includes(a)) {
      if (switches.has(a)) duplicates.push(a);
      switches.add(a);
    } else if (a in CLAUDE_STEP_OPTIONS) {
      if (options.has(a)) duplicates.push(a);
      const v = argv[i + 1];
      if (v === undefined) unknown.push(a);
      else options.set(a, v);
      i += 1;
    } else {
      unknown.push(a);
    }
  }
  return { binary: argv[0] ?? '', switches, options, unknown, duplicates };
}

/** The file of `plan` that an argv value names (`../harness/<pathRel>`), if any. */
function fileFor(plan: LaunchPlan, value: string): LaunchPlan['files'][number] | undefined {
  const prefix = `${HARNESS_DIR_FROM_CWD}/`;
  if (!value.startsWith(prefix)) return undefined;
  return plan.files.find((f) => f.pathRel === value.slice(prefix.length));
}

const MARK_STDIN = 'STDIN-MARKER-7f3a9c the request or fixed sentence';
const MARK_TOKEN = 'asfr_TOKENMARKERtokenmarkerTOKENMARKER123456';
const MARK_KIT = 'KIT-MARKER-55d1 fixed kit text';
const MCP_URL = 'http://127.0.0.1:7462/mcp';

function launchInput(kind: StepKind, raise?: boolean): LaunchInput {
  return {
    kind,
    modelId: 'model-id-placeholder',
    maxTurns: 60,
    ...(kind === 'triage' ? {} : { mcp: { url: MCP_URL, token: MARK_TOKEN } }),
    outputSchema: stepOutputJsonSchema(kind),
    kitText: MARK_KIT,
    stdinText: MARK_STDIN,
    ...(raise === undefined ? {} : { raise }),
  };
}

/** A `HarnessHost` stub that answers every exec with `stdout` and records the plans it got. */
function stubHost(stdout: string, seen: LaunchPlan[]): HarnessHost {
  return {
    name: 'seat-box',
    holdsLogin: true,
    exec: async (_runId, _stepId, plan) => {
      seen.push(plan);
      return { exitCode: 0, stdout, stderr: '', timedOut: false };
    },
    kill: async () => {},
  };
}

export function harnessContract(name: string, make: () => Promise<HarnessContractEnv>): void {
  describe(`harnessContract: ${name}`, () => {
    let env: HarnessContractEnv;
    let hs: Harness;
    beforeAll(async () => {
      env = await make();
      hs = env.harness;
    });
    afterAll(async () => {
      await env?.cleanup?.();
    });

    describe.each(STEP_KINDS)('launch(%s)', (kind) => {
      const tools = STEP_TOOLS[kind];
      let plan: LaunchPlan;
      let argv: ParsedArgv;
      beforeAll(() => {
        plan = hs.launch(launchInput(kind));
        argv = parseArgv(plan.argv);
      });

      it('argv is inside the closed set of §6', () => {
        expect(argv.binary.startsWith('/'), 'argv[0] is an absolute harness path').toBe(true);
        expect(argv.unknown).toEqual([]);
        expect(argv.duplicates).toEqual([]);
        for (const f of CLAUDE_NEVER_FLAGS) expect(plan.argv).not.toContain(f);
        expect([...argv.switches].sort()).toEqual([...CLAUDE_STEP_SWITCHES].sort());
        for (const [flag, fixed] of Object.entries(CLAUDE_STEP_OPTIONS)) {
          if (flag === '--allowedTools' && tools.allowedTools === null) {
            expect(argv.options.has(flag), `${flag} absent for ${kind}`).toBe(false);
            continue;
          }
          expect(argv.options.has(flag), `${flag} present`).toBe(true);
          if (fixed !== null) expect(argv.options.get(flag)).toBe(fixed);
        }
        for (const mode of CLAUDE_NEVER_PERMISSION_MODES) expect(argv.options.get('--permission-mode')).not.toBe(mode);
      });

      it('tools, allowed tools, turns and model follow the step table', () => {
        const split = (v: string | undefined) => (v === undefined || v === '' ? [] : v.split(','));
        expect(split(argv.options.get('--tools')).sort()).toEqual([...tools.tools].sort());
        if (tools.allowedTools)
          expect(split(argv.options.get('--allowedTools')).sort()).toEqual([...tools.allowedTools].sort());
        // `limits` and a bounded kind (verify, GH-104 spec 2) take the launch's 60 (in verify's range).
        const turns = typeof tools.maxTurns === 'number' ? tools.maxTurns : 60;
        expect(argv.options.get('--max-turns')).toBe(String(turns));
        expect(argv.options.get('--model')).toBe('model-id-placeholder');
      });

      it('MCP config, kit text and schema are harness files', () => {
        const mcpFile = fileFor(plan, argv.options.get('--mcp-config') ?? '');
        expect(mcpFile, '--mcp-config names a harness file').toBeDefined();
        const mcp = JSON.parse(mcpFile?.content ?? '{}') as { mcpServers: Record<string, { url?: string }> };
        if (tools.mcp) {
          expect(Object.keys(mcp.mcpServers)).toEqual([MCP_SERVER_NAME]);
          expect(mcp.mcpServers[MCP_SERVER_NAME]?.url).toBe(MCP_URL);
          expect(mcpFile?.content).toContain(MARK_TOKEN);
          expect((mcpFile?.mode ?? 0o777) & 0o077, 'token file is owner-only').toBe(0);
        } else {
          expect(mcp.mcpServers).toEqual({});
        }
        const kit = fileFor(plan, argv.options.get('--append-system-prompt-file') ?? '');
        expect(kit?.content).toBe(MARK_KIT);
        const schemaArg = argv.options.get('--json-schema') ?? '';
        const schemaText = fileFor(plan, schemaArg)?.content ?? schemaArg;
        expect(JSON.parse(schemaText)).toEqual(stepOutputJsonSchema(kind));
        for (const f of plan.files) expect(f.pathRel).not.toMatch(/(^\/|\.\.)/);
      });

      it('the environment holds only HOME, PATH, LANG and the auto-update switch', () => {
        for (const k of Object.keys(plan.env)) expect(HARNESS_ENV_KEYS).toContain(k);
        expect(plan.env.HOME).toBeTruthy();
        expect(plan.env.PATH).toBeTruthy();
        for (const v of hs.clearList) expect(plan.env).not.toHaveProperty(v);
      });

      it('stdin text appears only on stdin; the token only in the MCP config (invariant 6)', () => {
        expect(plan.stdin).toBe(MARK_STDIN);
        const elsewhere = [
          ...plan.argv,
          ...Object.keys(plan.env),
          ...Object.values(plan.env),
          ...plan.files.map((f) => f.content + f.pathRel),
        ];
        for (const s of elsewhere) expect(s).not.toContain('STDIN-MARKER-7f3a9c');
        const notMcp = [
          ...plan.argv,
          ...Object.values(plan.env),
          plan.stdin,
          ...plan.files.filter((f) => !f.content.includes('mcpServers')).map((f) => f.content),
        ];
        for (const s of notMcp) expect(s).not.toContain(MARK_TOKEN);
        for (const s of plan.argv) expect(s).not.toContain(MARK_KIT);
      });
    });

    // GH-104 spec 2: a bounded kind takes the launch's turns only in range; anything else throws.
    describe.each(STEP_KINDS.filter((k) => typeof STEP_TOOLS[k].maxTurns === 'object'))('launch(%s) turns', (kind) => {
      it('an out-of-range or fractional maxTurns throws', () => {
        const range = STEP_TOOLS[kind].maxTurns as { min: number; max: number };
        for (const maxTurns of [range.min - 1, range.max + 1, range.min + 0.5]) {
          expect(() => hs.launch({ ...launchInput(kind), maxTurns })).toThrow();
        }
      });
    });

    describe('preflight', () => {
      it('the clear list covers the claude-code list', () => {
        if (hs.type === CLAUDE_HARNESS_TYPE) for (const v of CLAUDE_CLEAR_LIST) expect(hs.clearList).toContain(v);
        expect(hs.clearList.length).toBeGreaterThan(0);
      });
      it('refuses once per clear-list variable, naming it and never its value', () => {
        const same = new Map([['.claude/settings.json', 'a'.repeat(64)]]);
        for (const v of hs.clearList) {
          const r = hs.preflight({
            hostEnv: { PATH: '/usr/bin', [v]: 'secret-value-123' },
            protectedFiles: same,
            worktreeFiles: same,
          });
          expect(r, v).toHaveLength(1);
          expect(r[0]?.rule).toBe(PREFLIGHT_RULES.clearList);
          expect(r[0]?.message).toContain(v);
          expect(JSON.stringify(r)).not.toContain('secret-value-123');
        }
        const all = Object.fromEntries(hs.clearList.map((v) => [v, '']));
        expect(hs.preflight({ hostEnv: all, protectedFiles: same, worktreeFiles: same })).toHaveLength(
          hs.clearList.length,
        );
      });
      it('passes a clean host with matching harness config', () => {
        const same = new Map([['.claude/settings.json', 'a'.repeat(64)]]);
        expect(
          hs.preflight({
            hostEnv: { PATH: '/usr/bin', HOME: '/h' },
            protectedFiles: same,
            worktreeFiles: new Map(same),
          }),
        ).toEqual([]);
        expect(hs.preflight({ hostEnv: {}, protectedFiles: new Map(), worktreeFiles: new Map() })).toEqual([]);
      });
      it('refuses harness config that differs from the protected head', () => {
        const prot = new Map([['.claude/settings.json', 'a'.repeat(64)]]);
        const changed = hs.preflight({
          hostEnv: {},
          protectedFiles: prot,
          worktreeFiles: new Map([['.claude/settings.json', 'b'.repeat(64)]]),
        });
        expect(changed).toEqual([
          expect.objectContaining({ rule: PREFLIGHT_RULES.harnessConfig, path: '.claude/settings.json' }),
        ]);
        const added = hs.preflight({
          hostEnv: {},
          protectedFiles: prot,
          worktreeFiles: new Map([...prot, ['.mcp.json', 'c'.repeat(64)]]),
        });
        expect(added).toEqual([expect.objectContaining({ rule: PREFLIGHT_RULES.harnessConfig, path: '.mcp.json' })]);
        const removed = hs.preflight({ hostEnv: {}, protectedFiles: prot, worktreeFiles: new Map() });
        expect(removed).toEqual([
          expect.objectContaining({ rule: PREFLIGHT_RULES.harnessConfig, path: '.claude/settings.json' }),
        ]);
      });
    });

    describe('parseResult on each recorded fixture', () => {
      const fx = loadClaudeFixtures();
      it.each(fx.cases.map((c) => [c.name, c] as const))('%s', (_n, c) => {
        expect(hs.parseResult(fx.read(c.file))).toEqual(c.expected);
      });
      it('never throws', () => {
        for (const s of ['', 'null', '[]', '{"type":"result"}', '{"type":"other"}', '\u0000', '{'.repeat(1000)]) {
          expect(() => hs.parseResult(s)).not.toThrow();
          expect(hs.parseResult(s).ok).toBe(false);
        }
      });
    });

    describe('version', () => {
      it('parses the version from --version on the harness host (v0.6: was the sandbox)', async () => {
        const fx = loadClaudeFixtures();
        const seen: LaunchPlan[] = [];
        const host = stubHost(fx.read(fx.versionFile), seen);
        await expect(hs.version(host, 'run', 'step')).resolves.toBe(fx.version);
        expect(seen).toHaveLength(1);
        expect(seen[0]?.argv.slice(1)).toEqual(['--version']);
        for (const k of Object.keys(seen[0]?.env ?? {})) expect(HARNESS_ENV_KEYS).toContain(k);
      });
      it('refuses output with no version', async () => {
        await expect(hs.version(stubHost('command not found\n', []), 'run', 'step')).rejects.toThrow();
      });
    });
  });
}

/**
 * v0.5 §5 (`LaunchInput.raise`): the `raise` tool is added per launch, to `--allowedTools` only, for
 * `build` and `fix` only. Every other kind throws with `raise: true`; `raise` absent or false adds
 * nothing; `--tools` and the MCP config never change (the `factory` server already serves the tool
 * to the run token). Every harness adapter and the fake run it (V5-3 adds it to harness-claude).
 */
export function harnessRaiseContract(name: string, make: () => Promise<HarnessContractEnv>): void {
  describe(`harnessRaiseContract: ${name}`, () => {
    let env: HarnessContractEnv;
    beforeAll(async () => {
      env = await make();
    });
    afterAll(async () => {
      await env?.cleanup?.();
    });
    const allowed = (plan: LaunchPlan): string[] => {
      const a = parseArgv(plan.argv).options.get('--allowedTools');
      return a === undefined || a === '' ? [] : a.split(',');
    };

    describe.each(RAISE_STEP_KINDS)('launch(%s)', (kind) => {
      it('with raise: the tool is allowed once, and nothing else changes', () => {
        const base = env.harness.launch(launchInput(kind));
        const plan = env.harness.launch(launchInput(kind, true));
        expect(allowed(plan).filter((t) => t === RAISE_TOOL_ID)).toHaveLength(1);
        expect(
          allowed(plan)
            .filter((t) => t !== RAISE_TOOL_ID)
            .sort(),
        ).toEqual(allowed(base).sort());
        const pa = parseArgv(plan.argv);
        const pb = parseArgv(base.argv);
        expect(pa.unknown).toEqual([]);
        expect(pa.options.get('--tools')).toBe(pb.options.get('--tools'));
        expect(plan.files).toEqual(base.files);
        expect(plan.env).toEqual(base.env);
        expect(plan.stdin).toBe(base.stdin);
      });
      it('without raise, or raise false: no raise tool', () => {
        expect(allowed(env.harness.launch(launchInput(kind)))).not.toContain(RAISE_TOOL_ID);
        expect(allowed(env.harness.launch(launchInput(kind, false)))).not.toContain(RAISE_TOOL_ID);
      });
    });

    const others = STEP_KINDS.filter((k) => !(RAISE_STEP_KINDS as readonly StepKind[]).includes(k));
    describe.each(others)('launch(%s)', (kind) => {
      it('with raise: throws', () => {
        expect(() => env.harness.launch(launchInput(kind, true))).toThrow();
      });
      it('without raise: carries no raise tool', () => {
        expect(allowed(env.harness.launch(launchInput(kind)))).not.toContain(RAISE_TOOL_ID);
        expect(STEP_TOOLS[kind].allowedTools ?? []).not.toContain(RAISE_TOOL_ID);
      });
    });
  });
}

/**
 * v0.6 §3.4 (inv-51): a launch for the seat box (`harnessHost: 'seat-box'`) passes an **empty
 * `--tools` list** for every kind, and `--allowedTools` holds `factory` MCP tool IDs only, exactly
 * `SEAT_BOX_STEP_TOOLS[kind].allowedTools` (plus `raise` per the flag, build and fix only). The
 * run token is only in the MCP config file. Nothing else differs from the in-sandbox launch but
 * those two flags. V6-7 runs it on `harness-claude`; `FakeHarness` runs it now.
 */
export function harnessSeatContract(name: string, make: () => Promise<HarnessContractEnv>): void {
  describe(`harnessSeatContract: ${name}`, () => {
    let env: HarnessContractEnv;
    beforeAll(async () => {
      env = await make();
    });
    afterAll(async () => {
      await env?.cleanup?.();
    });
    const seat = (kind: StepKind, raise?: boolean): LaunchInput => ({
      ...launchInput(kind, raise),
      harnessHost: 'seat-box',
    });

    describe.each(STEP_KINDS)('launch(%s) in the seat box', (kind) => {
      it("--tools is empty and --allowedTools holds only the kind's factory MCP tools", () => {
        const plan = env.harness.launch(seat(kind));
        const p = parseArgv(plan.argv);
        expect(p.unknown).toEqual([]);
        expect(p.duplicates).toEqual([]);
        expect(p.options.get('--tools')).toBe('');
        const allowed = p.options.get('--allowedTools');
        const want = SEAT_BOX_STEP_TOOLS[kind].allowedTools;
        if (want === null) expect(allowed).toBeUndefined();
        else {
          const got = (allowed ?? '').split(',').filter(Boolean);
          expect([...got].sort()).toEqual([...want].sort());
          for (const t of got) expect(t.startsWith(`mcp__${MCP_SERVER_NAME}__`), t).toBe(true);
        }
        for (const a of plan.argv) expect(a).not.toContain(MARK_TOKEN);
        expect(JSON.stringify(plan.env)).not.toContain(MARK_TOKEN);
      });
      it('only --tools and --allowedTools differ from the in-sandbox launch', () => {
        const a = env.harness.launch(seat(kind));
        const b = env.harness.launch(launchInput(kind));
        const pa = parseArgv(a.argv);
        const pb = parseArgv(b.argv);
        for (const k of new Set([...pa.options.keys(), ...pb.options.keys()])) {
          if (k === '--tools' || k === '--allowedTools') continue;
          expect(pa.options.get(k), k).toBe(pb.options.get(k));
        }
        expect([...pa.switches].sort()).toEqual([...pb.switches].sort());
        expect(a.files).toEqual(b.files);
        expect(a.env).toEqual(b.env);
        expect(a.stdin).toBe(b.stdin);
      });
    });

    describe.each(RAISE_STEP_KINDS)('launch(%s) in the seat box with raise', (kind) => {
      it('adds raise once to the MCP tools', () => {
        const got = (parseArgv(env.harness.launch(seat(kind, true)).argv).options.get('--allowedTools') ?? '').split(
          ',',
        );
        expect(got.filter((t) => t === RAISE_TOOL_ID)).toHaveLength(1);
        expect(got.filter((t) => t !== RAISE_TOOL_ID).sort()).toEqual(
          [...(SEAT_BOX_STEP_TOOLS[kind].allowedTools ?? [])].sort(),
        );
      });
    });
  });
}

/** A route environment as each key route's `prepare` returns it (placeholders, never a key). */
const ROUTE_ENV: Readonly<Record<KeyRouteName, Record<string, string>>> = {
  'anthropic-api': { ANTHROPIC_BASE_URL: 'https://api.anthropic.com', ANTHROPIC_API_KEY: 'asf-placeholder-contract' },
  openrouter: {
    ANTHROPIC_BASE_URL: 'https://openrouter.ai/api',
    ANTHROPIC_AUTH_TOKEN: 'asf-placeholder-contract',
    ANTHROPIC_MODEL: 'anthropic/claude-sonnet-4.5',
    ANTHROPIC_DEFAULT_OPUS_MODEL: 'anthropic/claude-sonnet-4.5',
    ANTHROPIC_DEFAULT_SONNET_MODEL: 'anthropic/claude-sonnet-4.5',
    ANTHROPIC_DEFAULT_HAIKU_MODEL: 'anthropic/claude-sonnet-4.5',
    CLAUDE_CODE_SUBAGENT_MODEL: 'anthropic/claude-sonnet-4.5',
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
  },
};
const CONTRACT_PROXY_URL = 'http://10.11.0.1:3128';
/** Names a harness may add on a key route besides the base, the route's and the proxy's. */
const HARNESS_OWN_KEY_ROUTE_ENV = ['CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC', 'NODE_EXTRA_CA_CERTS'];

/**
 * v0.7 (plan-v0.7 3.5; request V7-7 #1): a key-route launch (`LaunchInput.route`, host `sandbox`).
 * The environment's names are the base (`HARNESS_ENV_KEYS`), exactly the route's, the proxy's and
 * at most the harness's own two switches; the credential is the route's placeholder. Refused (the
 * launch throws): a key-shaped credential, a missing or an extra route variable,
 * `CLAUDE_CODE_OAUTH_TOKEN`, a cloud-provider flag, and a key route on the `seat-box` host. The run
 * token stays in the MCP config file only.
 */
export function harnessKeyRouteContract(name: string, make: () => Promise<HarnessContractEnv>): void {
  describe(`harnessKeyRouteContract: ${name}`, () => {
    let env: HarnessContractEnv;
    beforeAll(async () => {
      env = await make();
    });
    afterAll(async () => {
      await env?.cleanup?.();
    });
    const route = (r: KeyRouteName, over: Partial<KeyRouteLaunch> = {}): KeyRouteLaunch => ({
      name: r,
      env: { ...ROUTE_ENV[r] },
      proxyUrl: CONTRACT_PROXY_URL,
      ...over,
    });
    const input = (kind: StepKind, r: KeyRouteLaunch, host: 'sandbox' | 'seat-box' = 'sandbox'): LaunchInput => ({
      ...launchInput(kind),
      harnessHost: host,
      route: r,
    });

    describe.each(['anthropic-api', 'openrouter'] as const)('route %s', (r) => {
      it.each(STEP_KINDS)('launch(%s): the base, the route, the proxy and nothing else', (kind) => {
        const plan = env.harness.launch(input(kind, route(r)));
        const allowed = new Set([
          ...HARNESS_ENV_KEYS,
          ...KEY_ROUTE_ENV_KEYS[r],
          ...Object.keys(proxyEnvFor({ url: CONTRACT_PROXY_URL, caPem: '' })),
          ...HARNESS_OWN_KEY_ROUTE_ENV,
        ]);
        for (const k of Object.keys(plan.env)) expect(allowed.has(k), k).toBe(true);
        for (const [k, v] of Object.entries(ROUTE_ENV[r])) expect(plan.env[k], k).toBe(v);
        for (const [k, v] of Object.entries(proxyEnvFor({ url: CONTRACT_PROXY_URL, caPem: '' })))
          expect(plan.env[k], k).toBe(v);
        expect(plan.env[KEY_ROUTE_CREDENTIAL_ENV[r]]).toMatch(KEY_PLACEHOLDER_RE);
        expect(plan.env.CLAUDE_CODE_OAUTH_TOKEN).toBeUndefined();
        for (const a of plan.argv) expect(a).not.toContain(MARK_TOKEN);
        expect(JSON.stringify(plan.env)).not.toContain(MARK_TOKEN);
      });

      it('refuses a key-shaped credential, a missing or an extra variable', () => {
        const cred = KEY_ROUTE_CREDENTIAL_ENV[r];
        const keyShaped = ['sk', 'ant', 'api03', 'A'.repeat(60)].join('-');
        expect(checkAnthropicKey(keyShaped)).toBeNull();
        const bad: Record<string, string>[] = [
          { ...ROUTE_ENV[r], [cred]: keyShaped },
          Object.fromEntries(Object.entries(ROUTE_ENV[r]).filter(([k]) => k !== cred)),
          Object.fromEntries(Object.entries(ROUTE_ENV[r]).filter(([k]) => k !== 'ANTHROPIC_BASE_URL')),
          { ...ROUTE_ENV[r], EXTRA_VARIABLE: 'x' },
          { ...ROUTE_ENV[r], CLAUDE_CODE_OAUTH_TOKEN: 'asf-placeholder-contract' },
          { ...ROUTE_ENV[r], CLAUDE_CODE_USE_BEDROCK: '1' },
          { ...ROUTE_ENV[r], CLAUDE_CODE_USE_VERTEX: '1' },
        ];
        for (const e of bad) expect(() => env.harness.launch(input('build', route(r, { env: e })))).toThrow();
      });

      it('refuses a key route on the seat-box host', () => {
        expect(() => env.harness.launch(input('build', route(r), 'seat-box'))).toThrow();
      });
    });
  });
}

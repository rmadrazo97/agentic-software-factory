// v0.7 (plan-v0.7 3.5; inv-62, inv-66, inv-69's launch side): the harness inside the run's microVM
// on a key route. The launch is the in-sandbox one (built-in tools, `get_step_input`, `raise` per
// launch); only the environment and the MCP URL rule change. The environment is closed: the base,
// the route's exact variables (a placeholder, never a key), nonessential traffic off, the proxy's
// CA file and the proxy variables. Key-shaped fixtures are built by concatenation.
import { CLAUDE_CLEAR_LIST, HARNESS_ENV_KEYS, type LaunchPlan, PREFLIGHT_RULES } from '@asf/seams';
import { describe, expect, it } from 'vitest';
import {
  CLAUDE_STEP_TOOLS,
  GET_STEP_INPUT_TOOL_ID,
  HARNESS_FILES,
  SANDBOX_TOOL_IDS,
  STEP_KINDS,
  type StepKind,
} from './constants.js';
import { HarnessLaunchError } from './errors.js';
import { ClaudeHarness } from './harness.js';
import {
  KEY_ROUTE_CREDENTIAL_ENV,
  KEY_ROUTE_ENV_KEYS,
  KEY_ROUTE_NEVER_ENV,
  PROXY_ENV_KEYS,
  ROUTE_ENV_RULE,
  routeEnvRefusals,
} from './key-route.js';
import type { ClaudeLaunchInput, KeyRouteLaunch } from './launch.js';
import { PROXY_CA_FILE } from './options.js';

const BIN = '/opt/asf/harness/2.1.332/claude';
const SCHEMA = { type: 'object' };
const TOKEN = 'asfr_abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG';
const PROXY = 'http://10.11.0.1:15001';
const MCP = 'http://10.11.0.1:15001/mcp';
const MODEL = 'claude-opus-4-1-20250805';
const SLUG = 'anthropic/claude-opus-4.1';
// A canary shaped like a real key, never a literal in the source.
const CANARY_KEY = ['sk', 'ant', 'api03', 'CANARY'.repeat(8)].join('-');
const CANARY_OR_KEY = ['sk', 'or', 'v1', 'c'.repeat(64)].join('-');

/** What `route-key`'s `prepare` returns (the values are not secrets: placeholders and URLs). */
const ROUTE_ENV: Record<KeyRouteLaunch['name'], Record<string, string>> = {
  'anthropic-api': {
    ANTHROPIC_BASE_URL: 'https://api.anthropic.com',
    ANTHROPIC_API_KEY: 'asf-placeholder-the-key-is-held-at-the-proxy',
  },
  openrouter: {
    ANTHROPIC_BASE_URL: 'https://openrouter.ai/api',
    ANTHROPIC_AUTH_TOKEN: 'asf-placeholder-the-proxy-adds-the-key',
    ANTHROPIC_MODEL: SLUG,
    ANTHROPIC_DEFAULT_OPUS_MODEL: SLUG,
    ANTHROPIC_DEFAULT_SONNET_MODEL: SLUG,
    ANTHROPIC_DEFAULT_HAIKU_MODEL: 'anthropic/claude-3.5-haiku',
    CLAUDE_CODE_SUBAGENT_MODEL: SLUG,
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
  },
};

const hs = new ClaudeHarness({ binaryPath: BIN, home: '/home/asf' });

function route(name: KeyRouteLaunch['name'] = 'anthropic-api', over: Partial<KeyRouteLaunch> = {}): KeyRouteLaunch {
  return { name, env: { ...ROUTE_ENV[name] }, proxyUrl: PROXY, ...over };
}

function input(kind: StepKind, over: Partial<ClaudeLaunchInput> = {}): ClaudeLaunchInput {
  return {
    kind,
    modelId: MODEL,
    maxTurns: 40,
    ...(kind === 'triage' ? {} : { mcp: { url: MCP, token: TOKEN } }),
    outputSchema: SCHEMA,
    kitText: 'Fixed kit text.',
    stdinText: kind === 'triage' ? 'Please add a --json flag' : 'Call get_step_input, then do the work.',
    harnessHost: 'sandbox',
    route: route(),
    ...over,
  };
}

function flag(argv: string[], f: string): string | undefined {
  const n = argv.indexOf(f);
  return n < 0 ? undefined : argv[n + 1];
}

function launchError(i: ClaudeLaunchInput): HarnessLaunchError {
  try {
    hs.launch(i);
  } catch (e) {
    if (e instanceof HarnessLaunchError) return e;
    throw e;
  }
  throw new Error('launch did not throw');
}

/** Every place a launch plan carries text, except the MCP config file's content. */
function visibleText(p: LaunchPlan): string {
  return [
    ...p.argv,
    ...Object.entries(p.env).flat(),
    p.stdin,
    ...p.files.filter((f) => f.pathRel !== HARNESS_FILES.mcpConfig).map((f) => f.content),
  ].join('\n');
}

describe('key-route argv (3.5): the in-sandbox launch, built-in tools, never the seat tools', () => {
  it.each(STEP_KINDS)('%s: argv equals the in-sandbox launch without a route', (kind) => {
    for (const name of ['anthropic-api', 'openrouter'] as const) {
      const keyed = hs.launch(input(kind, { route: route(name) })).argv;
      const plain = hs.launch(
        input(kind, {
          route: undefined,
          ...(kind === 'triage' ? {} : { mcp: { url: 'http://127.0.0.1:7462/mcp', token: TOKEN } }),
        }),
      ).argv;
      expect(keyed).toEqual(plain);
      expect(flag(keyed, '--tools')).toBe(CLAUDE_STEP_TOOLS[kind].tools.join(','));
      const allowed = flag(keyed, '--allowedTools') ?? '';
      for (const id of Object.values(SANDBOX_TOOL_IDS)) expect(allowed.split(',')).not.toContain(id);
    }
  });

  it('build, whole argv', () => {
    expect(hs.launch(input('build')).argv).toMatchInlineSnapshot(`
      [
        "/opt/asf/harness/2.1.332/claude",
        "-p",
        "--output-format",
        "json",
        "--permission-mode",
        "dontAsk",
        "--permission-prompts",
        "none",
        "--setting-sources",
        "user",
        "--no-session-persistence",
        "--strict-mcp-config",
        "--mcp-config",
        "../harness/mcp.json",
        "--append-system-prompt-file",
        "../harness/kit.md",
        "--max-turns",
        "40",
        "--model",
        "claude-opus-4-1-20250805",
        "--json-schema",
        "{"type":"object"}",
        "--tools",
        "Read,Grep,Glob,Edit,Write,Bash",
        "--allowedTools",
        "Read,Grep,Glob,Edit,Write,Bash,mcp__factory__get_step_input",
      ]
    `);
  });

  it('raise is added once for build and fix, refused elsewhere', () => {
    for (const kind of ['build', 'fix'] as const) {
      expect(flag(hs.launch(input(kind, { raise: true })).argv, '--allowedTools')).toBe(
        `Read,Grep,Glob,Edit,Write,Bash,${GET_STEP_INPUT_TOOL_ID},mcp__factory__raise`,
      );
    }
    for (const kind of ['verify', 'spec', 'onboard', 'triage'] as const) {
      expect(launchError(input(kind, { raise: true })).code).toBe('bad-raise');
    }
  });
});

describe('key-route environment snapshots (3.5, inv-62)', () => {
  it('anthropic-api', () => {
    expect(hs.launch(input('build')).env).toMatchInlineSnapshot(`
      {
        "ANTHROPIC_API_KEY": "asf-placeholder-the-key-is-held-at-the-proxy",
        "ANTHROPIC_BASE_URL": "https://api.anthropic.com",
        "CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC": "1",
        "DISABLE_AUTOUPDATER": "1",
        "HOME": "/home/asf",
        "HTTPS_PROXY": "http://10.11.0.1:15001",
        "HTTP_PROXY": "http://10.11.0.1:15001",
        "LANG": "C.UTF-8",
        "NODE_EXTRA_CA_CERTS": "/usr/local/share/ca-certificates/asf-proxy.crt",
        "NO_PROXY": "",
        "PATH": "/usr/local/bin:/usr/bin:/bin",
        "http_proxy": "http://10.11.0.1:15001",
        "https_proxy": "http://10.11.0.1:15001",
        "no_proxy": "",
      }
    `);
  });

  it('openrouter', () => {
    expect(hs.launch(input('build', { route: route('openrouter') })).env).toMatchInlineSnapshot(`
      {
        "ANTHROPIC_AUTH_TOKEN": "asf-placeholder-the-proxy-adds-the-key",
        "ANTHROPIC_BASE_URL": "https://openrouter.ai/api",
        "ANTHROPIC_DEFAULT_HAIKU_MODEL": "anthropic/claude-3.5-haiku",
        "ANTHROPIC_DEFAULT_OPUS_MODEL": "anthropic/claude-opus-4.1",
        "ANTHROPIC_DEFAULT_SONNET_MODEL": "anthropic/claude-opus-4.1",
        "ANTHROPIC_MODEL": "anthropic/claude-opus-4.1",
        "CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC": "1",
        "CLAUDE_CODE_SUBAGENT_MODEL": "anthropic/claude-opus-4.1",
        "DISABLE_AUTOUPDATER": "1",
        "HOME": "/home/asf",
        "HTTPS_PROXY": "http://10.11.0.1:15001",
        "HTTP_PROXY": "http://10.11.0.1:15001",
        "LANG": "C.UTF-8",
        "NODE_EXTRA_CA_CERTS": "/usr/local/share/ca-certificates/asf-proxy.crt",
        "NO_PROXY": "",
        "PATH": "/usr/local/bin:/usr/bin:/bin",
        "http_proxy": "http://10.11.0.1:15001",
        "https_proxy": "http://10.11.0.1:15001",
        "no_proxy": "",
      }
    `);
  });

  it.each(STEP_KINDS)('%s: exactly base + route + harness + proxy names, on both routes', (kind) => {
    for (const name of ['anthropic-api', 'openrouter'] as const) {
      const env = hs.launch(input(kind, { route: route(name) })).env;
      const want = new Set([
        ...HARNESS_ENV_KEYS,
        ...KEY_ROUTE_ENV_KEYS[name],
        'CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC',
        'NODE_EXTRA_CA_CERTS',
        ...PROXY_ENV_KEYS,
      ]);
      expect(new Set(Object.keys(env))).toEqual(want);
    }
  });

  it('inv-66: auto-update is off in every launch (every kind, both routes, seat and v0.5)', () => {
    for (const kind of STEP_KINDS) {
      const plans = [
        hs.launch(input(kind)),
        hs.launch(input(kind, { route: route('openrouter') })),
        hs.launch({ ...input(kind, { route: undefined, harnessHost: 'seat-box' }), ...seatMcp(kind) }),
        hs.launch({ ...input(kind, { route: undefined, harnessHost: undefined }), ...seatMcp(kind) }),
      ];
      for (const p of plans) expect(p.env.DISABLE_AUTOUPDATER).toBe('1');
    }
  });

  it('the CA file is an option (spike KR-2), an absolute path', () => {
    const other = new ClaudeHarness({ binaryPath: BIN, proxyCaFile: '/etc/ssl/certs/ca-certificates.crt' });
    expect(other.launch(input('verify')).env.NODE_EXTRA_CA_CERTS).toBe('/etc/ssl/certs/ca-certificates.crt');
    expect(hs.settings.proxyCaFile).toBe(PROXY_CA_FILE);
    expect(() => new ClaudeHarness({ binaryPath: BIN, proxyCaFile: 'certs/proxy.crt' })).toThrow(
      expect.objectContaining({ code: 'bad-ca-file' }),
    );
  });

  it('a route variable never overrides the base: HOME, PATH, LANG or the auto-update switch is refused', () => {
    for (const name of ['HOME', 'PATH', 'LANG', 'DISABLE_AUTOUPDATER', 'HTTPS_PROXY', 'NODE_EXTRA_CA_CERTS']) {
      const r = route('anthropic-api', { env: { ...ROUTE_ENV['anthropic-api'], [name]: '/tmp/x' } });
      expect(launchError(input('build', { route: r })).code, name).toBe('bad-route-env');
    }
  });
});

function seatMcp(kind: StepKind): Partial<ClaudeLaunchInput> {
  return kind === 'triage' ? {} : { mcp: { url: 'http://127.0.0.1:7462/mcp', token: TOKEN } };
}

describe("the route environment must be exactly the route's (3.5)", () => {
  it('both routes pass as `route-key` returns them', () => {
    expect(routeEnvRefusals('anthropic-api', ROUTE_ENV['anthropic-api'])).toEqual([]);
    expect(routeEnvRefusals('openrouter', ROUTE_ENV.openrouter)).toEqual([]);
  });

  it('a missing variable is refused, by name', () => {
    for (const name of ['anthropic-api', 'openrouter'] as const) {
      for (const k of KEY_ROUTE_ENV_KEYS[name]) {
        const env = { ...ROUTE_ENV[name] };
        delete env[k];
        expect(routeEnvRefusals(name, env), k).toEqual([
          { rule: ROUTE_ENV_RULE, message: `${k} is missing from route ${name}'s environment` },
        ]);
      }
    }
  });

  it("another route's variable, or any other, is refused", () => {
    expect(
      routeEnvRefusals('anthropic-api', { ...ROUTE_ENV['anthropic-api'], ANTHROPIC_AUTH_TOKEN: 'asf-placeholder-x' }),
    ).toEqual([
      { rule: ROUTE_ENV_RULE, message: "ANTHROPIC_AUTH_TOKEN is not part of route anthropic-api's environment" },
    ]);
    expect(
      routeEnvRefusals('openrouter', { ...ROUTE_ENV.openrouter, ANTHROPIC_API_KEY: 'asf-placeholder-x' }),
    ).toHaveLength(1);
    expect(routeEnvRefusals('anthropic-api', { ...ROUTE_ENV['anthropic-api'], OPENAI_API_KEY: 'x' })).toHaveLength(1);
  });

  it('still refuses CLAUDE_CODE_OAUTH_TOKEN and the cloud-provider flags, whatever the route says', () => {
    for (const name of ['anthropic-api', 'openrouter'] as const) {
      for (const k of KEY_ROUTE_NEVER_ENV) {
        expect(routeEnvRefusals(name, { ...ROUTE_ENV[name], [k]: '1' }), k).toEqual([
          { rule: ROUTE_ENV_RULE, message: `${k} is never set on a key route` },
        ]);
      }
    }
    expect(KEY_ROUTE_NEVER_ENV).toEqual([
      'CLAUDE_CODE_OAUTH_TOKEN',
      'CLAUDE_CODE_USE_BEDROCK',
      'CLAUDE_CODE_USE_VERTEX',
      'CLAUDE_CODE_USE_FOUNDRY',
    ]);
    // Every clear-list variable a route does not name stays out.
    for (const k of CLAUDE_CLEAR_LIST) {
      if (KEY_ROUTE_ENV_KEYS['anthropic-api'].includes(k)) continue;
      expect(routeEnvRefusals('anthropic-api', { ...ROUTE_ENV['anthropic-api'], [k]: 'x' }), k).toHaveLength(1);
    }
  });

  it('inv-62: the credential variable holds the placeholder, never a key (and the refusal never shows it)', () => {
    for (const [name, key] of [
      ['anthropic-api', CANARY_KEY],
      ['openrouter', CANARY_OR_KEY],
      ['anthropic-api', `Bearer ${CANARY_KEY}`],
      ['openrouter', 'asf-placeholder-'],
      ['anthropic-api', ''],
    ] as const) {
      const cred = KEY_ROUTE_CREDENTIAL_ENV[name];
      const env = { ...ROUTE_ENV[name], [cred]: key };
      expect(routeEnvRefusals(name, env)).toEqual([
        { rule: ROUTE_ENV_RULE, message: `${cred} is not the route's placeholder` },
      ]);
      const e = launchError(input('build', { route: route(name, { env }) }));
      expect(e.code).toBe('bad-route-env');
      if (key !== '') expect(e.message).not.toContain(key);
    }
  });

  it('the base URL is https, no credentials, no query, no explicit port', () => {
    for (const url of [
      'http://api.anthropic.com',
      'https://user:pw@api.anthropic.com',
      'https://api.anthropic.com/?x=1',
      'https://api.anthropic.com:8443',
      'not a url',
    ]) {
      expect(
        routeEnvRefusals('anthropic-api', { ...ROUTE_ENV['anthropic-api'], ANTHROPIC_BASE_URL: url }),
        url,
      ).toEqual([{ rule: ROUTE_ENV_RULE, message: 'ANTHROPIC_BASE_URL is not an https URL' }]);
    }
  });

  it('model variables are plain IDs; nonessential traffic stays off', () => {
    expect(routeEnvRefusals('openrouter', { ...ROUTE_ENV.openrouter, ANTHROPIC_MODEL: '--dangerously' })).toEqual([
      { rule: ROUTE_ENV_RULE, message: 'ANTHROPIC_MODEL is not a model ID' },
    ]);
    expect(
      routeEnvRefusals('openrouter', { ...ROUTE_ENV.openrouter, CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '0' }),
    ).toEqual([{ rule: ROUTE_ENV_RULE, message: 'CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC must be 1' }]);
    expect(routeEnvRefusals('openrouter', { ...ROUTE_ENV.openrouter, ANTHROPIC_MODEL: 'a\nb' })).toHaveLength(1);
  });

  it('seat or an unknown route is not a key route; a non-map environment is refused', () => {
    expect(routeEnvRefusals('seat', {})).toEqual([{ rule: ROUTE_ENV_RULE, message: 'not a key route' }]);
    expect(routeEnvRefusals('anthropic', ROUTE_ENV['anthropic-api'])).toHaveLength(1);
    expect(routeEnvRefusals('anthropic-api', null)).toHaveLength(1);
    expect(routeEnvRefusals('anthropic-api', ['ANTHROPIC_BASE_URL'])).toHaveLength(1);
    const e = launchError(input('build', { route: { ...route(), name: 'seat' as never } }));
    expect(e.code).toBe('bad-route-env');
  });
});

describe('where a key route runs, and how it reaches out', () => {
  it('only on the sandbox host', () => {
    expect(launchError(input('build', { harnessHost: 'seat-box' })).code).toBe('bad-host');
    expect(launchError(input('build', { harnessHost: undefined })).code).toBe('bad-host');
    expect(launchError(input('build', { route: null as never })).code).toBe('bad-route-env');
  });

  it('the proxy URL is http://<IPv4 or loopback>:<port>, nothing else', () => {
    for (const proxyUrl of [
      'https://10.11.0.1:15001',
      'http://10.11.0.1',
      'http://proxy.internal:15001',
      'http://u:p@10.11.0.1:15001',
      'http://10.11.0.1:15001/path',
      'http://10.11.0.1:15001/?q',
      '',
    ]) {
      expect(launchError(input('verify', { route: route('anthropic-api', { proxyUrl }) })).code, proxyUrl).toBe(
        'bad-proxy',
      );
    }
    expect(
      hs.launch(
        input('verify', {
          route: route('anthropic-api', { proxyUrl: 'http://127.0.0.1:9' }),
          mcp: { url: 'http://127.0.0.1:7/mcp', token: TOKEN },
        }),
      ).env.HTTPS_PROXY,
    ).toBe('http://127.0.0.1:9');
  });

  it('inv-69: the MCP URL is the proxy (or loopback), plain http, path /mcp exactly', () => {
    for (const url of [MCP, 'http://127.0.0.1:7462/mcp', 'http://localhost:7462/mcp']) {
      expect(() => hs.launch(input('build', { mcp: { url, token: TOKEN } })), url).not.toThrow();
    }
    for (const url of [
      'http://10.11.0.2:15001/mcp',
      'https://10.11.0.1:15001/mcp',
      'http://10.11.0.1:15001/mcp/other',
      'http://10.11.0.1:15001/',
      'http://10.11.0.1:15001/mcp?x=1',
      'http://u:p@10.11.0.1:15001/mcp',
      'http://api.anthropic.com/mcp',
      'nope',
    ]) {
      expect(launchError(input('build', { mcp: { url, token: TOKEN } })).code, url).toBe('bad-mcp-url');
    }
  });

  it('a seat or v0.5 launch keeps the loopback-only MCP rule', () => {
    const seat = { ...input('build', { route: undefined, harnessHost: 'seat-box' }) };
    expect(launchError({ ...seat, mcp: { url: MCP, token: TOKEN } }).code).toBe('bad-mcp-url');
    expect(launchError({ ...seat, harnessHost: 'sandbox', mcp: { url: MCP, token: TOKEN } }).code).toBe('bad-mcp-url');
  });
});

describe('inv-62, inv-69: the run token only in the 0600 MCP config; no key anywhere', () => {
  it.each(STEP_KINDS)('%s', (kind) => {
    for (const name of ['anthropic-api', 'openrouter'] as const) {
      const p = hs.launch(input(kind, { route: route(name) }));
      const text = visibleText(p);
      expect(text).not.toContain(TOKEN);
      expect(text).not.toContain(CANARY_KEY);
      expect(text).not.toMatch(/sk-ant-|sk-or-v1-/);
      const cfg = p.files.find((f) => f.pathRel === HARNESS_FILES.mcpConfig);
      expect(cfg?.mode).toBe(0o600);
      if (kind === 'triage') {
        expect(JSON.parse(cfg?.content ?? '')).toEqual({ mcpServers: {} });
      } else {
        expect(JSON.parse(cfg?.content ?? '')).toEqual({
          mcpServers: { factory: { type: 'http', url: MCP, headers: { Authorization: `Bearer ${TOKEN}` } } },
        });
      }
    }
  });
});

describe('preflight is unchanged on a key route', () => {
  it('a clear-list variable on the service host still refuses (the route env is never inherited)', () => {
    const r = hs.preflight({
      hostEnv: { ANTHROPIC_API_KEY: CANARY_KEY, CLAUDE_CODE_OAUTH_TOKEN: 'x' },
      protectedFiles: new Map(),
      worktreeFiles: new Map(),
    });
    expect(r.map((x) => x.rule)).toEqual([PREFLIGHT_RULES.clearList, PREFLIGHT_RULES.clearList]);
    expect(JSON.stringify(r)).not.toContain(CANARY_KEY);
  });
});

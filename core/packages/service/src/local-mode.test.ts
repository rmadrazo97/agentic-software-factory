// Decision 80 (`deploy.mode: local`): each refusal, the local wiring, the default (cloud) path still
// refusing without `deploy.sandbox`, and a local start on fakes (real Postgres; skipped without
// DATABASE_URL) showing local mode in health, `GET /healthz`, `status` and the start-up log line.
import { execFile } from 'node:child_process';
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import {
  createApiClient,
  DEFAULT_EFFECTIVE_SANDBOX,
  LOCAL_MODE_PROTECTIONS_OFF,
  LOCAL_OPEN_PROXY_ADAPTER,
  localModeLine,
  localModeView,
  type Repo,
  type Store,
  stepOutputJsonSchema,
} from '@asf/api';
import { FakeForge, FakeHarness, FakeSandbox } from '@asf/seams/fakes';
import { migrate, openStore } from '@asf/store';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { parseServiceConfig, ServiceConfigError } from './config.js';
import type { RunningService, ServiceConfig, ServiceLogger } from './context.js';
import {
  LOCAL_MODE_RULES,
  localEgressPlan,
  localModeAppProblems,
  localModeStartProblems,
  localModeViewOf,
} from './local-mode.js';
import { ServiceStartError, startService } from './main.js';
import {
  createAdapters,
  DeployWiringError,
  LOCAL_SEAT_ROUTE,
  localModeParts,
  modelRoutesFor,
  NO_DEPLOY_MESSAGE,
  SEAT_ROUTE,
} from './wiring.js';

const OWNER = { login: 'owner', id: 1001 };
const R = LOCAL_MODE_RULES;

const base = (over: Record<string, unknown> = {}) => ({
  controlRepo: { owner: 'owner', name: 'my-app' },
  owner: OWNER,
  githubApp: { appId: 1, clientId: 'Iv1.test', privateKeyPath: '/nonexistent/app.pem' },
  postgres: { url: 'postgresql://asf@localhost/asf?host=/run/pg' },
  vm: { sshTarget: 'asf-ctl@lima-asf', sshKeyPath: '/home/owner/.lima/_config/user' },
  ports: { api: 0, mcp: 0 },
  harnessBinaryPath: '/opt/asf/harness/2.1.7/claude',
  extraUsageOffConfirmedAt: '2026-11-30',
  apiTokenPath: '/nonexistent/api-token',
  ...over,
});
const TRACKER = {
  adapter: 'github-issues',
  repo: { owner: 'owner', name: 'tracker' },
  label: 'factory',
  keyPrefix: 'GH',
};
/** The smallest local block: mode, the explicit "no client work", the owner's own tracker. */
const LOCAL = { mode: 'local', clientWork: false, tracker: TRACKER };
const local = (deploy: Record<string, unknown> = {}, over: Record<string, unknown> = {}) =>
  parseServiceConfig(base({ deploy: { ...LOCAL, ...deploy }, ...over }));
const rules = (c: ServiceConfig) => localModeStartProblems(c).map((p) => p.rule);

/** The v0.6 cloud parts (paths and pins only): what local mode refuses beside it. */
const CLOUD = {
  sandbox: {
    adapter: 'e2b',
    e2bUrl: 'http://127.0.0.1:3000',
    templateId: 'asf-runner',
    templateDigest: 'build-1',
    maxConcurrent: 1,
    mirrors: [],
  },
  proxy: {
    envoyBin: '/opt/asf/envoy/envoy',
    envoyDigest: `sha256:${'a'.repeat(64)}`,
    listenHost: '10.0.0.1',
    seatPort: 7470,
    envoyUser: { uid: 990, gid: 990 },
    runRoot: '/var/lib/asf/envoy',
  },
  seatBox: { sshTarget: 'asf-seat@lima-asf', sshKeyPath: '/home/owner/.config/asf/seat-key' },
};

describe('decision 80: the local block in service.yaml', () => {
  it('mode local may leave out sandbox and proxy (read as null); a cloud block still must name them', () => {
    expect(local().deploy).toMatchObject({ mode: 'local', clientWork: false, sandbox: null, proxy: null });
    const err = (() => {
      try {
        parseServiceConfig(base({ deploy: { tracker: TRACKER } }));
      } catch (e) {
        return e;
      }
      return null;
    })();
    expect(err).toBeInstanceOf(ServiceConfigError);
    expect((err as ServiceConfigError).fields).toEqual(expect.arrayContaining(['deploy.sandbox', 'deploy.proxy']));
    expect(() => parseServiceConfig(base({ deploy: { ...LOCAL, mode: 'laptop' } }))).toThrow(ServiceConfigError);
  });

  it('cloud mode (absent or explicit) has no local problems and no local view', () => {
    for (const c of [
      parseServiceConfig(base()),
      parseServiceConfig(base({ deploy: { ...CLOUD } })),
      parseServiceConfig(base({ deploy: { mode: 'cloud', ...CLOUD } })),
    ]) {
      expect(localModeStartProblems(c)).toEqual([]);
      expect(localModeViewOf(c)).toBeNull();
    }
  });

  it('the smallest local block starts', () => {
    expect(localModeStartProblems(local())).toEqual([]);
    expect(localModeViewOf(local())).toEqual(localModeView());
  });
});

describe('decision 80: each refusal of a local start', () => {
  it('client work: refused unless clientWork is the literal false (absent is unknown, fail closed)', () => {
    const absent = parseServiceConfig(base({ deploy: { mode: 'local', tracker: TRACKER } }));
    expect(rules(absent)).toEqual([R.clientWork]);
    expect(localModeStartProblems(absent)[0]?.message).toContain('must be false');
    const yes = local({ clientWork: true });
    expect(rules(yes)).toEqual([R.clientWork]);
    expect(localModeStartProblems(yes)[0]?.message).toContain('never for client work');
  });

  it('a client organisation is refused (and its control repo is not the owner’s)', () => {
    const c = parseServiceConfig(
      base({ controlRepo: { owner: 'acme', name: 'factory' }, deploy: { ...LOCAL, organisation: 'acme' } }),
    );
    expect(rules(c)).toEqual(expect.arrayContaining([R.organisation, R.controlRepoNotOwned]));
  });

  it('a pilot or production environment is refused', () => {
    expect(rules(local({}, { environment: 'pilot' }))).toEqual([R.environment]);
    expect(rules(local({}, { environment: 'production' }))).toEqual([R.environment]);
  });

  it('a key route is refused with a clear message: seat route only (decision 69)', () => {
    const c = local({ modelKey: { file: '/home/owner/.config/asf/model-key', secretRef: 'anthropic-key' } });
    expect(rules(c)).toEqual([R.keyRoute]);
    expect(localModeStartProblems(c)[0]?.message).toBe(
      'local mode runs the seat route only (decision 69): remove deploy.modelKey',
    );
  });

  it('the cloud sandbox parts are refused: local mode wires the Lima VM', () => {
    const c = parseServiceConfig(base({ deploy: { ...LOCAL, ...CLOUD } }));
    expect(rules(c)).toEqual([R.cloudSandbox]);
    expect(localModeStartProblems(c)[0]?.message).toContain('deploy.sandbox, deploy.proxy, deploy.seatBox');
  });

  it('the GitHub tracker is required, on a repo in the owner’s own account', () => {
    const { tracker: _t, ...noTracker } = LOCAL;
    expect(rules(parseServiceConfig(base({ deploy: noTracker })))).toEqual([R.noTracker]);
    const foreign = local({ tracker: { ...TRACKER, repo: { owner: 'acme', name: 'tracker' } } });
    expect(rules(foreign)).toEqual([R.trackerNotOwned]);
    // The owner's login in another case is still the owner's account (GitHub logins ignore case).
    expect(rules(local({ tracker: { ...TRACKER, repo: { owner: 'OWNER', name: 'tracker' } } }))).toEqual([]);
  });

  it('every problem is reported at once', () => {
    const c = parseServiceConfig(
      base({
        environment: 'pilot',
        deploy: { mode: 'local', modelKey: { file: '/k', secretRef: 'k' }, ...CLOUD, seatBox: undefined },
      }),
    );
    expect(rules(c)).toEqual([R.clientWork, R.environment, R.keyRoute, R.cloudSandbox, R.noTracker]);
  });
});

describe('decision 80: the applied config in local mode', () => {
  const models = { provider: 'anthropic', plan: 'seat' } as const;
  const app = (owner: string) => ({ repo: { owner, name: 'x' } as Repo });

  it('an app outside the owner’s account is refused (possibly client work)', () => {
    const p = localModeAppProblems(local(), { apps: { mine: app('owner'), theirs: app('acme') }, models } as never);
    expect(p.map((x) => x.rule)).toEqual([R.appNotOwned]);
    expect(p[0]?.message).toContain('app theirs');
  });

  it('a model map on a key route is refused; seat passes', () => {
    expect(localModeAppProblems(local(), { apps: { mine: app('owner') }, models } as never)).toEqual([]);
    const api = localModeAppProblems(local(), {
      apps: { mine: app('owner') },
      models: { provider: 'anthropic', plan: 'api' },
    } as never);
    expect(api.map((x) => x.rule)).toEqual([R.routeNotSeat]);
    expect(api[0]?.message).toContain('route anthropic-api');
  });

  it('cloud mode reads neither', () => {
    expect(
      localModeAppProblems(parseServiceConfig(base()), {
        apps: { theirs: app('acme') },
        models: { provider: 'anthropic', plan: 'api' },
      } as never),
    ).toEqual([]);
  });
});

describe('decision 80: the egress plan in local mode', () => {
  const req = {
    runId: 'r1',
    route: { env: {}, passThroughHosts: ['api.anthropic.com'], harnessHost: 'sandbox' as const },
    appCredentials: [] as string[],
    mcp: null,
  };

  it('says what is true: open, nothing listed, nothing injected', () => {
    expect(localEgressPlan(req)).toEqual({
      runId: 'r1',
      sandbox: { mirrors: [], tunnels: [], open: true, inject: [] },
      seat: null,
    });
  });

  it('draft decision 85: keeps the MCP door rule a run-token step asks for (reached through the ssh forward)', () => {
    expect(localEgressPlan({ ...req, mcp: { port: 7462, path: '/mcp' } })).toEqual({
      runId: 'r1',
      sandbox: { mirrors: [], tunnels: [], open: true, inject: [] },
      seat: null,
      mcp: { port: 7462, path: '/mcp' },
    });
  });

  it('refuses a model rule, another harness host, a malformed MCP rule and any app credential', () => {
    const codes = (p: ReturnType<typeof localEgressPlan>) => (Array.isArray(p) ? p.map((r) => r.rule) : []);
    const model = { host: 'api.anthropic.com', paths: ['/v1/messages'], secretRef: 'k' };
    expect(codes(localEgressPlan({ ...req, route: { ...req.route, model } as never }))).toEqual([R.modelRule]);
    expect(codes(localEgressPlan({ ...req, route: { ...req.route, harnessHost: 'seat-box' } }))).toEqual([
      R.harnessHost,
    ]);
    expect(codes(localEgressPlan({ ...req, mcp: { port: 0, path: '/mcp' } }))).toEqual([R.mcpRule]);
    expect(codes(localEgressPlan({ ...req, mcp: { port: 1, path: '/other' } }))).toEqual([R.mcpRule]);
    expect(codes(localEgressPlan({ ...req, appCredentials: ['stripe'] }))).toEqual([R.appCredential]);
    expect(codes(localEgressPlan({ ...req, appCredentials: null }))).toEqual([R.appCredentialsUnknown]);
  });
});

describe('decision 80: wiring', () => {
  let dir: string;
  let keyPath: string;
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'asf-local-mode-'));
    const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    keyPath = join(dir, 'app.pem');
    await writeFile(keyPath, privateKey.export({ type: 'pkcs1', format: 'pem' }));
    await chmod(keyPath, 0o600);
  });
  afterAll(async () => rm(dir, { recursive: true, force: true }));
  const withKey = (deploy: Record<string, unknown> | undefined) =>
    parseServiceConfig(
      base({
        githubApp: { appId: 1, clientId: 'Iv1.test', privateKeyPath: keyPath },
        ports: { api: 7461, mcp: 7462 },
        ...(deploy ? { deploy } : {}),
      }),
    );
  const adapters = (c: ServiceConfig) => createAdapters(c, { mirrorRoot: join(dir, 'mirrors') });

  it('local mode wires the Lima VM (poc-vm, open egress), the open-local proxy, the in-VM sandbox host and route seat', async () => {
    const a = await adapters(withKey(LOCAL));
    expect(a.sandbox.adapter).toBe('poc-vm');
    expect(a.sandbox.delivers()).toEqual({ isolation: 'poc-vm', egress: 'open' });
    expect(a.proxy?.adapter).toBe(LOCAL_OPEN_PROXY_ADAPTER);
    // Draft decision 85: the harness on the `sandbox` host in the VM; no seat-box host, no seat tools.
    expect(a.harnessHosts?.sandbox).toMatchObject({ name: 'sandbox', holdsLogin: true });
    expect(a.harnessHosts?.['seat-box']).toBeUndefined();
    expect(a.seatTools).toBeUndefined();
    expect(a.routes).toEqual({ seat: LOCAL_SEAT_ROUTE });
    expect((await a.routes.seat?.prepare({ runId: 'r1', modelId: 'm' }))?.harnessHost).toBe('sandbox');
    expect(a.tracker).toBeDefined();
  });

  it('draft decision 85: a cloud seat deployment keeps the seat-box route', () => {
    expect(modelRoutesFor({ sandbox: null, proxy: null } as never).routes).toEqual({ seat: SEAT_ROUTE });
    expect(modelRoutesFor({ mode: 'cloud', sandbox: null, proxy: null } as never).routes).toEqual({ seat: SEAT_ROUTE });
    expect(modelRoutesFor(undefined).routes).toEqual({ seat: SEAT_ROUTE });
  });

  it('local mode with a key route, client work or cloud parts never wires anything', async () => {
    for (const [deploy, text] of [
      [{ ...LOCAL, modelKey: { file: '/k', secretRef: 'k' } }, 'seat route only'],
      [{ ...LOCAL, clientWork: true }, 'never for client work'],
      [{ ...LOCAL, ...CLOUD }, 'Lima VM'],
    ] as const) {
      const err = await adapters(withKey(deploy)).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(DeployWiringError);
      expect(String((err as Error).message)).toContain(text);
    }
  });

  it('default mode still refuses without deploy.sandbox: absent, mode absent, and mode cloud', async () => {
    for (const deploy of [
      undefined,
      { sandbox: null, proxy: null, tracker: TRACKER },
      { mode: 'cloud', ...CLOUD, sandbox: null },
    ]) {
      const err = await adapters(withKey(deploy)).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(DeployWiringError);
      expect((err as Error).message).toBe(NO_DEPLOY_MESSAGE);
    }
  });

  it('localModeParts over any VM sandbox: the same parts the e2e suite runs', async () => {
    const vm = new FakeSandbox({ delivers: { isolation: 'poc-vm', egress: 'open' } });
    try {
      const p = localModeParts({ vm });
      const plan = localEgressPlan({
        runId: 'r1',
        route: await LOCAL_SEAT_ROUTE.prepare({ runId: 'r1', modelId: 'm' }),
        appCredentials: [],
        mcp: { port: 7462, path: '/mcp' },
      });
      if (Array.isArray(plan)) throw new Error('refused');
      const h = await p.proxy.start(plan, {});
      const sb = await p.sandbox.create('r1', 's1', { proxy: h.sandbox });
      const host = p.harnessHosts.sandbox;
      if (!host) throw new Error('no sandbox host');
      const res = await host.exec(
        'r1',
        's1',
        {
          argv: ['/bin/sh', '-c', 'cat ../harness/kit.md'],
          env: { PATH: '/usr/bin:/bin' },
          stdin: '',
          files: [{ pathRel: 'kit.md', content: 'kit', mode: 0o644 }],
        },
        10_000,
      );
      expect(res).toMatchObject({ exitCode: 0, stdout: 'kit' });
      expect(sb.stepId).toBe('s1');
      await host.kill('r1', 's1');
      expect(await vm.list('r1')).toEqual([]);
      await p.proxy.stop(h);
      expect(await p.proxy.list()).toEqual([]);
    } finally {
      await vm.cleanup();
    }
  });

  it('draft decision 85: a local build launch gets the built-in tools and the MCP config (the shipped harness)', async () => {
    const a = await adapters(withKey(LOCAL));
    const prep = await a.routes.seat?.prepare({ runId: 'r1', modelId: 'claude-sonnet-4-5' });
    const host = prep ? a.harnessHosts?.[prep.harnessHost] : undefined;
    expect(host?.name).toBe('sandbox');
    const token = `asfr_${'a'.repeat(43)}`;
    const launch = a.harness.launch({
      kind: 'build',
      modelId: 'claude-sonnet-4-5',
      maxTurns: 40,
      mcp: { url: 'http://127.0.0.1:7462/mcp', token },
      outputSchema: stepOutputJsonSchema('build'),
      kitText: 'kit',
      stdinText: 'go',
      harnessHost: host?.name ?? 'seat-box',
    });
    const at = (flag: string) => launch.argv[launch.argv.indexOf(flag) + 1];
    expect(at('--tools')).toBe('Read,Grep,Glob,Edit,Write,Bash');
    expect(at('--allowedTools')).toBe('Read,Grep,Glob,Edit,Write,Bash,mcp__factory__get_step_input');
    expect(at('--mcp-config')).toMatch(/mcp/);
    const mcp = launch.files.find((f) => launch.argv.some((x) => x.endsWith(f.pathRel) && x.includes('mcp')));
    expect(mcp?.mode).toBe(0o600);
    expect(JSON.parse(mcp?.content ?? '{}')).toEqual({
      mcpServers: {
        factory: { type: 'http', url: 'http://127.0.0.1:7462/mcp', headers: { Authorization: `Bearer ${token}` } },
      },
    });
    // The token sits in the MCP config file only, never in argv or env.
    expect(launch.argv.join(' ')).not.toContain(token);
    expect(JSON.stringify(launch.env)).not.toContain(token);
  });
});

// ---- a local start on fakes (real Postgres) ----

const run = promisify(execFile);
const baseUrl = process.env.DATABASE_URL;
const PG_BIN = [process.env.PG_BIN, '/usr/lib/postgresql/16/bin', '/opt/homebrew/opt/postgresql@16/bin'].find(
  (d): d is string => typeof d === 'string' && existsSync(join(d, 'psql')),
);
const psql = (url: string, sql: string) => run(PG_BIN ? join(PG_BIN, 'psql') : 'psql', ['-qAt', '-d', url, '-c', sql]);
const urlFor = (db: string) => {
  const u = new URL(baseUrl ?? '');
  if (u.password) process.env.PGPASSWORD = decodeURIComponent(u.password);
  u.password = '';
  u.pathname = `/${db}`;
  return u.toString();
};
const FIXTURE = fileURLToPath(new URL('../../spec/src/testing/fixtures/v0.1/.factory/', import.meta.url));
const read = (p: string) => readFileSync(join(FIXTURE, p), 'utf8');
const REPO: Repo = { owner: 'owner', name: 'my-app' };
const TOKEN = randomBytes(32).toString('base64url');
const dbName = `asf_local_mode_${randomBytes(5).toString('hex')}`;

describe.skipIf(!baseUrl)('decision 80: startService in local mode (fakes, real Postgres)', () => {
  let dbUrl = '';
  let forge: FakeForge;
  let vm: FakeSandbox;
  let harness: FakeHarness;
  let store: Store;
  let svc: RunningService | null;
  let lines: { level: string; event: string; fields: Record<string, unknown> }[];
  const log: ServiceLogger = {
    info: (event, fields) => lines.push({ level: 'info', event, fields: fields ?? {} }),
    warn: (event, fields) => lines.push({ level: 'warn', event, fields: fields ?? {} }),
    error: (event, fields) => lines.push({ level: 'error', event, fields: fields ?? {} }),
  };

  beforeAll(async () => {
    await psql(urlFor('postgres'), `CREATE DATABASE ${dbName}`);
    dbUrl = urlFor(dbName);
    await migrate({ databaseUrl: dbUrl });
  }, 60_000);
  afterAll(async () => {
    if (baseUrl) await psql(urlFor('postgres'), `DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
  });
  beforeEach(async () => {
    forge = new FakeForge({ owner: OWNER });
    await forge.addRepo(REPO, {
      '.factory/factory.yaml': read('factory.yaml'),
      '.factory/policies/local.yaml': read('policies/local.yaml'),
      '.factory/models.yaml': read('models.yaml'),
      'README.md': 'app\n',
    });
    vm = new FakeSandbox({ delivers: { isolation: 'poc-vm', egress: 'open' } });
    harness = new FakeHarness({ version: '2.1.7' });
    store = await openStore({ databaseUrl: dbUrl });
    svc = null;
    lines = [];
  });
  afterEach(async () => {
    await svc?.stop();
    await store.close();
    await vm.cleanup();
    harness.cleanup();
    await forge.cleanup();
  });

  const cfg = (deploy: Record<string, unknown>) =>
    parseServiceConfig(base({ postgres: { url: dbUrl }, deploy, controlRepo: REPO }));
  const start = (c: ServiceConfig) =>
    startService(
      c,
      { forge, harness, routes: { seat: LOCAL_SEAT_ROUTE }, apiToken: TOKEN, hostEnv: {}, ...localModeParts({ vm }) },
      { loop: { auto: false }, store, log },
    );

  it('starts on the seat route; the log line says which protections are off; health, healthz and status show local mode', async () => {
    svc = await start(cfg(LOCAL));
    const line = lines.find((l) => l.event === 'startup.local_mode');
    expect(line).toMatchObject({
      level: 'warn',
      fields: {
        mode: 'local',
        route: 'seat',
        microVm: false,
        egressProxy: false,
        loginSeparated: false,
        protectionsOff: LOCAL_MODE_PROTECTIONS_OFF.join(','),
      },
    });
    const h = await svc.ctx.health.report();
    expect(h.localMode).toEqual(localModeView());
    // The VM probe ran through the open-local proxy and the in-VM harness bridge.
    expect(h.vm.status).toBe('ok');
    expect(h.harnessPin).toMatchObject({ status: 'ok', found: '2.1.7' });
    const hz = await fetch(`${svc.apiUrl}/healthz`, { headers: { authorization: `Bearer ${TOKEN}` } });
    expect(((await hz.json()) as { localMode?: unknown }).localMode).toEqual(localModeView());
    const s = await createApiClient({ baseUrl: svc.apiUrl, apiToken: TOKEN, door: { kind: 'cli' } }).status({});
    if (s.kind !== 'factory') throw new Error('expected the factory status');
    expect(s.health.localMode).toEqual(localModeView());
    expect(localModeLine(localModeView())).toMatch(/^LOCAL MODE \(seat route; owner's own repos only; off: no microVM/);
    // Local mode's egress: open, recorded, nothing enforced; the lane's sandbox block is untouched.
    expect(
      svc.ctx.egress.plan({
        runId: 'r1',
        lane: { ...(svc.ctx.factory.current()?.lane ?? ({} as never)), sandbox: { ...DEFAULT_EFFECTIVE_SANDBOX } },
        route: await LOCAL_SEAT_ROUTE.prepare({ runId: 'r1' }),
        repos: [{ repo: REPO, private: true }] as never,
        appCredentials: [],
        deploy: svc.ctx.config.deploy as never,
      }),
    ).toMatchObject({ sandbox: { open: true, inject: [] }, seat: null });
  });

  it('refuses to start without clientWork: false, and never on a key route', async () => {
    for (const deploy of [
      { mode: 'local', tracker: TRACKER },
      { ...LOCAL, modelKey: { file: '/k', secretRef: 'k' } },
    ]) {
      const err = await start(cfg(deploy)).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(ServiceStartError);
      expect(err).toMatchObject({ code: 'config' });
      expect(String((err as Error).message)).toMatch(/^local mode: /);
    }
    expect(lines.some((l) => l.event === 'startup.local_mode')).toBe(false);
  });

  it('refuses to start when an applied app is outside the owner’s account', async () => {
    await forge.cleanup();
    forge = new FakeForge({ owner: OWNER });
    await forge.addRepo({ owner: 'acme', name: 'client-app' }, { 'README.md': 'x\n' });
    await forge.addRepo(REPO, {
      '.factory/factory.yaml': read('factory.yaml').replace(
        'my-app: { repo: . }',
        'my-app: { repo: . }\n    theirs: { repo: https://github.com/acme/client-app }',
      ),
      '.factory/policies/local.yaml': read('policies/local.yaml').replace(
        'apps: { my-app: { triggers: [request] } }',
        'apps: { my-app: { triggers: [request] }, theirs: { triggers: [request] } }',
      ),
      '.factory/models.yaml': read('models.yaml'),
    });
    const err = await start(cfg(LOCAL)).catch((e: unknown) => e);
    if (!(err instanceof ServiceStartError)) svc = err as RunningService;
    expect(err).toBeInstanceOf(ServiceStartError);
    expect(err).toMatchObject({ code: 'config' });
    expect(String((err as Error).message)).toContain('app theirs');
  });
});

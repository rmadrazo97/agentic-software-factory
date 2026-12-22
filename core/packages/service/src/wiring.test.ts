import { execFile } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { existsSync } from 'node:fs';
import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { SEAT_PASS_THROUGH_HOSTS } from '@asf/api';
import { noopTelemetry } from '@asf/seams';
import { OtlpCollector } from '@asf/seams/fakes';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { parseServiceConfig } from './config.js';
import type { Module, ServiceContext } from './context.js';
import {
  createAdapters,
  DeployWiringError,
  defaultServiceParts,
  envoyRunnerFor,
  importServiceModule,
  MODULE_EXPORTS,
  type ModuleImporter,
  ModuleWiringError,
  OTLP_HEADERS_FILE_VAR,
  otlpEnvWithHeadersFile,
  reviewClientOf,
  SEAT_ROUTE,
  seatChannel,
  TelemetryConfigError,
  telemetryFromEnv,
  vmChannel,
} from './wiring.js';

let dir: string;
let keyPath: string;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'asf-wp10-wiring-'));
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  keyPath = join(dir, 'app.pem');
  await writeFile(keyPath, privateKey.export({ type: 'pkcs1', format: 'pem' }));
  await chmod(keyPath, 0o600);
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

const config = (privateKeyPath: string) =>
  parseServiceConfig({
    controlRepo: 'octo/my-app',
    owner: { login: 'octo', id: 4242 },
    githubApp: { appId: 12, clientId: 'Iv1.abc123', privateKeyPath },
    postgres: { url: 'postgresql://asf@localhost/asf?host=/run/pg' },
    vm: { sshTarget: 'asf-ctl@lima-asf', sshKeyPath: '/home/octo/.lima/_config/user' },
    harnessBinaryPath: '/opt/asf/harness/2.1.7/claude',
    apiTokenPath: '/home/octo/.config/asf/api-token',
  });

/** v0.6: a deployment with E2B Embed, Envoy and the seat box (paths and pins only; nothing is reached). */
const deploy = () => ({
  sandbox: {
    adapter: 'e2b' as const,
    e2bUrl: 'http://127.0.0.1:3000',
    templateId: 'asf-runner',
    templateDigest: 'build-1',
    maxConcurrent: 1,
    mirrors: ['registry.npmjs.org'],
  },
  proxy: {
    envoyBin: '/opt/asf/envoy/envoy',
    envoyDigest: `sha256:${'a'.repeat(64)}`,
    listenHost: '10.0.0.1',
    seatPort: 7470,
    envoyUser: { uid: 990, gid: 990 },
    runRoot: '/var/lib/asf/envoy',
  },
  seatBox: { sshTarget: 'asf-seat@lima-asf', sshKeyPath: '/home/octo/.config/asf/seat-key' },
});

/** The config with a full `deploy` block (v0.6 refuses to start without one, review M3). */
const deployed = (privateKeyPath: string) =>
  parseServiceConfig({ ...config(privateKeyPath), deploy: deploy(), ports: { api: 7461, mcp: 7462 } });

describe('createAdapters', () => {
  it('maps the config to the E2B microVM, the claude harness and route seat, with no network call', async () => {
    const a = await createAdapters(deployed(keyPath), { mirrorRoot: join(dir, 'mirrors') });
    expect(a.sandbox.adapter).toBe('e2b');
    expect(a.sandbox.delivers()).toEqual({ isolation: 'vm', egress: 'package-mirrors' });
    expect(a.harness.type).toBe('claude-code');
    expect(a.routes).toEqual({ seat: SEAT_ROUTE });
    expect(a.routes.seat?.countsSpend).toBe(false);
    expect(await a.routes.seat?.prepare({ runId: 'r' })).toEqual({
      env: {},
      passThroughHosts: [...SEAT_PASS_THROUGH_HOSTS],
      harnessHost: 'seat-box',
    });
    expect(a.apiToken).toBeUndefined();
  });

  it('the forge and every tracker share one allowance: a limit one meets stops the others, logged once', async () => {
    const cfg = parseServiceConfig({
      ...config(keyPath),
      deploy: {
        ...deploy(),
        tracker: {
          adapter: 'github-issues',
          repo: { owner: 'octo', name: 'tracker' },
          label: 'factory',
          keyPrefix: 'GH',
        },
      },
      ports: { api: 7461, mcp: 7462 },
    });
    const lines: string[] = [];
    const line = (event: string) => void lines.push(event);
    const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
      new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
    const asked: string[] = [];
    vi.stubGlobal('fetch', async (input: unknown) => {
      const { pathname } = new URL(String(input));
      asked.push(pathname);
      if (pathname.endsWith('/installation'))
        return json(200, { id: 1, permissions: { metadata: 'read', issues: 'read' } });
      if (pathname.endsWith('/access_tokens'))
        return json(201, {
          token: 'ghs_test',
          expires_at: new Date(Date.now() + 3600_000).toISOString(),
          permissions: {},
        });
      const reset = String(Math.ceil(Date.now() / 1000) + 600);
      return json(403, {}, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': reset });
    });
    try {
      const a = await createAdapters(cfg, {
        mirrorRoot: join(dir, 'mirrors'),
        log: { info: line, warn: line, error: line },
      });
      const limited = { code: 'rate-limited' };
      await expect(a.tracker?.rawText('GH-1')).rejects.toMatchObject(limited);
      const mark = asked.length;
      expect(mark).toBe(3);
      await expect(a.forge.defaultBranch({ owner: 'octo', name: 'my-app' })).rejects.toMatchObject(limited);
      const app = a.appTracker?.({ owner: 'octo', name: 'my-app' }, 'APP');
      await expect(app?.rawText('APP-1')).rejects.toMatchObject(limited);
      expect(asked.length).toBe(mark);
      expect(lines).toEqual(['forge.limit_reached']);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('without an identity client every user session is refused before any call (review M1)', async () => {
    const a = await createAdapters(deployed(keyPath), { mirrorRoot: join(dir, 'mirrors') });
    await expect(a.forge.verifyUserSession('ghu_ownerDeviceFlowToken0001')).rejects.toMatchObject({
      code: 'bad-token',
    });
  });

  it('remote MCP door: the forge takes mcp.public.clientId as the remote door client, and only with the block', async () => {
    const token = `ghu_${'r'.repeat(36)}`;
    const withDoor = parseServiceConfig({
      ...config(keyPath),
      deploy: deploy(),
      ports: { api: 7461, mcp: 7462 },
      identityApp: { clientId: 'Iv23identity', kind: 'github-app' },
      oauth: { issuer: 'https://github.com/login/oauth', clientId: 'Iv23identity', mode: 'direct' },
      mcp: { public: { url: 'https://factory.example.com', clientId: 'Iv23remoteDoor' } },
    });
    const asked: string[] = [];
    vi.stubGlobal('fetch', async (input: unknown) => {
      asked.push(new URL(String(input)).pathname);
      return new Response(JSON.stringify({ login: 'octo', id: 4242 }), {
        status: 200,
        headers: { 'content-type': 'application/json', 'x-oauth-client-id': 'Iv23remoteDoor' },
      });
    });
    try {
      const a = await createAdapters(withDoor, { mirrorRoot: join(dir, 'mirrors') });
      await expect(a.forge.verifyUserSession(token, { client: 'remote-door' })).resolves.toEqual({
        login: 'octo',
        id: 4242,
      });
      expect(asked).toEqual(['/user']);
      // Without the block no remote door client is set: refused before any call.
      const off = await createAdapters(deployed(keyPath), { mirrorRoot: join(dir, 'mirrors') });
      await expect(off.forge.verifyUserSession(token, { client: 'remote-door' })).rejects.toMatchObject({
        code: 'bad-token',
      });
      expect(asked).toEqual(['/user']);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('RV-7: the forge takes reviewApp.clientId as the review client, and only with the block', async () => {
    const token = `ghu_${'v'.repeat(36)}`;
    const withReview = parseServiceConfig({
      ...config(keyPath),
      deploy: deploy(),
      ports: { api: 7461, mcp: 7462 },
      reviewApp: { clientId: 'Iv23reviewApp', slug: 'factory-reviews-octo' },
    });
    expect(reviewClientOf(withReview)).toBe('Iv23reviewApp');
    const asked: string[] = [];
    vi.stubGlobal('fetch', async (input: unknown) => {
      asked.push(new URL(String(input)).pathname);
      return new Response(JSON.stringify({ login: 'octo', id: 4242 }), {
        status: 200,
        headers: { 'content-type': 'application/json', 'x-oauth-client-id': 'Iv23reviewApp' },
      });
    });
    try {
      const a = await createAdapters(withReview, { mirrorRoot: join(dir, 'mirrors') });
      await expect(a.forge.verifyReviewSession?.(token)).resolves.toEqual({ login: 'octo', id: 4242 });
      expect(asked).toEqual(['/user']);
      // Without the block no review client is set: refused before any call.
      const off = await createAdapters(deployed(keyPath), { mirrorRoot: join(dir, 'mirrors') });
      expect(reviewClientOf(deployed(keyPath))).toBeUndefined();
      await expect(off.forge.verifyReviewSession?.(token)).rejects.toMatchObject({ code: 'bad-token' });
      expect(asked).toEqual(['/user']);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("isolation review 8: the VM channel reads the factory's ssh config, never the owner's ~/.ssh/config", () => {
    const flag = (argv: readonly string[]) => argv[argv.indexOf('-F') + 1];
    const withFile = config(keyPath);
    const factoryFile = vmChannel({
      ...withFile,
      vm: { ...withFile.vm, sshConfigPath: '/home/octo/.config/asf/ssh_config' },
    }).prefix;
    expect(factoryFile).toContain('-F');
    expect(flag(factoryFile)).toBe('/home/octo/.config/asf/ssh_config');
    // No config path: no config file at all (`-F none`), so a `Host *` block cannot apply.
    const none = vmChannel(config(keyPath)).prefix;
    expect(flag(none)).toBe('none');
    expect(none.filter((a) => a === '-F')).toHaveLength(1);
    expect(none.at(-1)).toBe('asf-ctl@lima-asf');
  });

  it('local mode: only the harness exec forwards the MCP port; the tool channel never does', () => {
    const cfg = config(keyPath);
    const harness = vmChannel(cfg);
    expect(harness.execPrefix?.join(' ')).toContain(`-R 127.0.0.1:${cfg.ports.mcp}:127.0.0.1:${cfg.ports.mcp}`);
    const tools = vmChannel(cfg, { mcpForward: false });
    expect(tools.execPrefix ?? tools.prefix).not.toContain('-R');
    expect((tools.execPrefix ?? tools.prefix).join(' ')).not.toContain(String(cfg.ports.mcp));
  });

  it('review M3: without the deploy block the service refuses to start; the PoC VM is never wired', async () => {
    // What setup writes (no `deploy`), and a deploy block with no sandbox: both refuse at start, so
    // no queued run or new item is failed at the isolation floor, and the floor is not relaxed.
    for (const cfg of [
      config(keyPath),
      parseServiceConfig({ ...config(keyPath), deploy: { sandbox: null, proxy: deploy().proxy } }),
    ]) {
      const err = await createAdapters(cfg, { mirrorRoot: join(dir, 'mirrors') }).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(DeployWiringError);
      expect(err).toMatchObject({ code: 'deploy' });
      expect(String((err as Error).message)).toContain('deploy.sandbox');
      expect(String((err as Error).message)).toContain('v0.5 release');
    }
  });

  it('v0.6: deploy.sandbox wires the guarded E2B microVM, Envoy, the seat box and its tools', async () => {
    const base = config(keyPath);
    const cfg = parseServiceConfig({ ...base, deploy: deploy(), ports: { api: 7461, mcp: 7462 } });
    const a = await createAdapters(cfg, { mirrorRoot: join(dir, 'mirrors') });
    // The guarded microVM (candidate A's `seatBox.sandbox`), never the raw adapter.
    expect(a.sandbox.adapter).toBe('e2b');
    expect(a.sandbox.constructor.name).toBe('SeatGuardedSandbox');
    expect(a.sandbox.delivers()).toEqual({ isolation: 'vm', egress: 'package-mirrors' });
    expect(a.proxy?.adapter).toBe('envoy');
    expect(a.harnessHosts?.['seat-box']?.name).toBe('seat-box');
    expect(a.harnessHosts?.['seat-box']?.holdsLogin).toBe(true);
    expect(typeof a.seatTools?.startStep).toBe('function');
    expect(typeof a.seatTools?.tools.sh).toBe('function');
    // Inv-48: the microVM's proxy may not be the seat listener (refused before any VM exists).
    await expect(
      a.sandbox.create('r1', 's1', { proxy: { url: 'http://10.0.0.1:7470', caPem: 'x' } }),
    ).rejects.toMatchObject({ name: 'SandboxRefused' });
  });

  it('v0.6: the seat channel is its own login, the factory ssh config and only the MCP forward', () => {
    const cfg = config(keyPath);
    const ch = seatChannel(
      { ...cfg, ports: { api: 7461, mcp: 7462 } },
      { sshTarget: 'asf-seat@lima-asf', sshKeyPath: '/k' },
    );
    expect(ch.prefix.at(-1)).toBe('asf-seat@lima-asf');
    expect(ch.prefix[ch.prefix.indexOf('-F') + 1]).toBe('none');
    expect(ch.prefix).toContain('ClearAllForwardings=yes');
    expect(ch.execPrefix).toContain('127.0.0.1:7462:127.0.0.1:7462');
  });

  it('v0.6: Envoy never runs as root or as the service user (request V6-5)', () => {
    const p = deploy().proxy;
    expect(() => envoyRunnerFor({ ...p, envoyUser: { uid: 0, gid: 0 } })).toThrow(DeployWiringError);
    expect(() => envoyRunnerFor({ ...p, envoyUser: { uid: 1234, gid: 1234 } }, { serviceUid: 1234 })).toThrow(
      DeployWiringError,
    );
    expect(envoyRunnerFor(p, { serviceUid: 1000 }).adapter).toBe('envoy');
  });

  it('v0.6: an E2B key file wider than 0600 refuses the wiring, naming the field only', async () => {
    const wide = join(dir, 'e2b-key');
    await writeFile(wide, 'e2b_secret_key_value\n');
    await chmod(wide, 0o644);
    const cfg = parseServiceConfig({
      ...config(keyPath),
      deploy: { ...deploy(), sandbox: { ...deploy().sandbox, apiKeyPath: wide } },
    });
    const err = await createAdapters(cfg).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(DeployWiringError);
    expect(String((err as Error).message)).toContain('apiKeyPath');
    expect(String((err as Error).message)).not.toContain('e2b_secret_key_value');
  });

  it('refuses an App key file wider than 0600', async () => {
    const wide = join(dir, 'wide.pem');
    await writeFile(wide, 'not a key');
    await chmod(wide, 0o644);
    await expect(createAdapters(config(wide))).rejects.toMatchObject({ code: 'mode' });
  });
});

// The exporter reads `config.telemetry` when it is built (the other parts read the context later).
describe('the headers file (v0.4 review m4): the ingest key is in no process environment', () => {
  const KEY = 'sk-lf-canary-file-0123456789';
  const HEADERS = `Authorization=Basic%20${KEY},x-langfuse-ingestion-version=4`;
  const headersFile = async (mode: number, content = `${HEADERS}\n`) => {
    const p = join(dir, `otlp-headers-${mode.toString(8)}-${Math.random().toString(36).slice(2)}`);
    await writeFile(p, content);
    await chmod(p, mode);
    return p;
  };

  it('reads the first line of a 0600 file into the headers, in a copy; the variable naming it is dropped', async () => {
    const path = await headersFile(0o600);
    const env = { OTEL_EXPORTER_OTLP_ENDPOINT: 'https://otlp.example.com', [OTLP_HEADERS_FILE_VAR]: path };
    const out = await otlpEnvWithHeadersFile(env);
    expect(out.OTEL_EXPORTER_OTLP_HEADERS).toBe(HEADERS);
    expect(out).not.toHaveProperty(OTLP_HEADERS_FILE_VAR);
    expect(env).not.toHaveProperty('OTEL_EXPORTER_OTLP_HEADERS');
    const w = telemetryFromEnv(out, { environment: 'local' });
    expect(w.settings.enabled).toBe(true);
    // Without the file variable the standard one still works (other launchers).
    expect((await otlpEnvWithHeadersFile({ OTEL_EXPORTER_OTLP_HEADERS: HEADERS })).OTEL_EXPORTER_OTLP_HEADERS).toBe(
      HEADERS,
    );
  });

  it('refuses a file readable by others, an empty file, a missing one, or both ways at once, never quoting the key', async () => {
    const cases: Record<string, string | undefined>[] = [
      { [OTLP_HEADERS_FILE_VAR]: await headersFile(0o644) },
      { [OTLP_HEADERS_FILE_VAR]: await headersFile(0o600, '') },
      { [OTLP_HEADERS_FILE_VAR]: join(dir, 'no-such-headers') },
      { [OTLP_HEADERS_FILE_VAR]: await headersFile(0o600), OTEL_EXPORTER_OTLP_HEADERS: HEADERS },
    ];
    for (const env of cases) {
      const err = await otlpEnvWithHeadersFile(env).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(TelemetryConfigError);
      expect(String((err as Error).message)).not.toContain(KEY);
    }
  });

  const POC_SH = fileURLToPath(new URL('../../../scripts/poc.sh', import.meta.url));
  it.skipIf(!existsSync('/proc/self/environ'))(
    "poc.sh's launch: the process it becomes has the file's path in its environment, not the key",
    async () => {
      const path = await headersFile(0o600);
      const endpoint = await headersFile(0o600, 'https://otlp.example.com/api/public/otel\n');
      // The service stand-in prints its own start environment, as /proc keeps it.
      const script = [
        `source ${JSON.stringify(POC_SH)}`,
        'exec env -i PATH="$PATH" /bin/bash -c "$ASF_OTLP_EXEC" asf-service "$1" "$2" /bin/sh -c \'tr "\\0" "\\n" </proc/self/environ\'',
      ].join('\n');
      const { stdout } = await promisify(execFile)('bash', ['-c', script, 'x', endpoint, path]);
      expect(stdout).toContain(`${OTLP_HEADERS_FILE_VAR}=${path}`);
      expect(stdout).toContain('OTEL_EXPORTER_OTLP_ENDPOINT=https://otlp.example.com/api/public/otel');
      expect(stdout).not.toContain(KEY);
      expect(stdout).not.toContain('OTEL_EXPORTER_OTLP_HEADERS');
    },
  );
});

describe('telemetryFromEnv (v0.4 §3.1 steps 7 to 9, invariant 33)', () => {
  const KEY = 'sk-lf-canary-secret-0123456789';
  const headers = `Authorization=Basic%20${KEY},x-langfuse-ingestion-version=4`;

  it('no endpoint: noopTelemetry and export off (valid), in the service environment', () => {
    const w = telemetryFromEnv({ OTEL_EXPORTER_OTLP_HEADERS: headers }, { environment: 'pilot' });
    expect(w.telemetry).toBe(noopTelemetry);
    expect(w.settings).toEqual({ enabled: false, environment: 'pilot' });
  });

  it('an endpoint: the OTLP adapter with the headers, a fixed resource, and the key nowhere else', async () => {
    const collector = await OtlpCollector.start();
    try {
      const w = telemetryFromEnv(
        {
          OTEL_EXPORTER_OTLP_ENDPOINT: collector.endpoint,
          OTEL_EXPORTER_OTLP_PROTOCOL: 'http/protobuf',
          OTEL_EXPORTER_OTLP_HEADERS: headers,
          OTEL_RESOURCE_ATTRIBUTES: 'deployment.environment.name=pilot,host.name=owner-laptop',
        },
        { environment: 'local' },
      );
      expect(w.telemetry).not.toBe(noopTelemetry);
      expect(w.settings).toEqual({ enabled: true, environment: 'pilot' });
      expect(w.droppedResourceKeys).toBe(1);
      // The settings `ServiceConfig.telemetry` keeps hold no endpoint, header or key.
      expect(JSON.stringify(w.settings)).not.toMatch(/sk-lf|127\.0\.0\.1|Basic/);
      w.telemetry.event({
        event: 'kill_switch',
        decision: 'cancelled',
        reason: 'killed',
        extras: { scope: 'factory' },
      });
      await w.telemetry.flush();
      const req = collector.requests[0];
      expect(req?.headers.authorization).toBe(`Basic ${KEY}`);
      expect(req?.headers['x-langfuse-ingestion-version']).toBe('4');
      expect(Object.keys(req?.resources[0] ?? {}).sort()).toEqual(['deployment.environment.name', 'service.name']);
      expect(req?.raw.toString('latin1')).not.toContain('owner-laptop');
    } finally {
      await collector.close();
    }
  });

  it('set but unusable is refused (never silently off), and the error never quotes a header value', () => {
    const bad = [
      { OTEL_EXPORTER_OTLP_ENDPOINT: 'http://collector.example.com', OTEL_EXPORTER_OTLP_HEADERS: headers },
      { OTEL_EXPORTER_OTLP_ENDPOINT: 'https://x.example.com', OTEL_EXPORTER_OTLP_PROTOCOL: 'grpc' },
      { OTEL_EXPORTER_OTLP_ENDPOINT: 'https://x.example.com', OTEL_EXPORTER_OTLP_HEADERS: `=${KEY}` },
    ];
    for (const env of bad) {
      let err: unknown = null;
      try {
        telemetryFromEnv(env, { environment: 'local' });
      } catch (e) {
        err = e;
      }
      expect(err).toBeInstanceOf(TelemetryConfigError);
      expect(String((err as Error).message)).not.toContain(KEY);
    }
  });

  it('createAdapters takes the exporter given, else noopTelemetry; route seat adds no OTEL_* to a step', async () => {
    const w = telemetryFromEnv({ OTEL_EXPORTER_OTLP_ENDPOINT: 'https://otlp.example.com' }, { environment: 'local' });
    const on = await createAdapters(deployed(keyPath), { mirrorRoot: join(dir, 'mirrors'), telemetry: w.telemetry });
    expect(on.telemetry).toBe(w.telemetry);
    const off = await createAdapters(deployed(keyPath), { mirrorRoot: join(dir, 'mirrors') });
    expect(off.telemetry).toBe(noopTelemetry);
    const env = (await on.routes.seat?.prepare({ runId: 'r' }))?.env ?? {};
    expect(Object.keys(env).filter((k) => k.startsWith('OTEL_'))).toEqual([]);
  });
});

const theCtx = { config: config('/nonexistent/app.pem') } as unknown as ServiceContext;
const ctx = () => theCtx;
const aModule = (name: Module['name']): Module => ({ name, register() {} });
const run = {
  module: aModule('run'),
  steps: { runStep: async () => ({}), holdLive: async () => ({}) },
  control: { kill: async () => {}, pause: async () => {}, resume: async () => {}, paused: async () => false },
  stepInputs: { forRunToken: async () => null, forSession: async () => null },
  parked: { park: async () => {} },
  isLive: () => false,
};
const recovery = { sweep: async () => ({ requeued: 0, failed: 0 }) };
const controlPublisher = { publishOnboarding: async () => ({}) };
const programs = { spawn: async () => ({ keys: [] }) };
const session = {
  module: aModule('session'),
  sessionLane: { snapshot: async () => ({}) },
  handover: { resolveStart: async () => ({}) },
};
const reviewer = { reviewHead: async () => ({}) };
const exporter = { tick: async () => ({ sent: 0, backlog: 0 }) };
const digests = { build: async () => ({}) };
const retention = { sweep: async () => ({ texts: 0, briefs: 0, logRows: 0 }) };
const raises = {
  raise: async () => ({ refused: 'not-allowed' }),
  checkEvidence: async () => {},
  sweep: async () => ({ expired: 0 }),
};
const egress = { plan: () => [], collect: async () => {} };
const reaper = { sweep: async () => ({ sandboxes: 0, proxies: 0, harnesses: 0 }) };
const seatTools = { startStep: () => ({ end: () => {} }), tools: {} };

const runOpts: unknown[] = [];

function importer(over: Record<string, Record<string, unknown>> = {}): ModuleImporter {
  const table: Record<string, Record<string, unknown>> = {
    [MODULE_EXPORTS.intake.path]: { intakeModule: aModule('intake') },
    [MODULE_EXPORTS.run.path]: {
      createRunParts: (c: unknown, opts: unknown) => {
        expect(c).toBe(ctx);
        runOpts.push(opts);
        return run;
      },
    },
    [MODULE_EXPORTS.publish.path]: {
      createPublisher: (c: unknown) => {
        expect(c).toBe(theCtx);
        return { checkout: async () => {}, publishStep: async () => {} };
      },
    },
    [MODULE_EXPORTS.review.path]: {
      createReviewModule: () => aModule('review'),
      createReviewer: (c: unknown) => {
        expect(c).toBe(theCtx);
        return reviewer;
      },
    },
    [MODULE_EXPORTS.session.path]: {
      createSessionParts: (c: unknown) => {
        // A getter, like the run parts: the session parts read the context only when they work.
        expect(c).toBe(ctx);
        return session;
      },
    },
    [MODULE_EXPORTS.gates.path]: {
      createGates: (c: unknown) => {
        expect(c).toBe(theCtx);
        return { ciCheck: async () => {}, tier: () => {}, autoMergeReport: () => {} };
      },
    },
    [MODULE_EXPORTS.recovery.path]: {
      recoveryModule: aModule('recovery'),
      createRecovery: (c: unknown, live: unknown) => {
        // A getter, and the run parts' live check: the sweep never touches a live run.
        expect(c).toBe(ctx);
        expect(live).toBe(run.isLive);
        return recovery;
      },
    },
    [MODULE_EXPORTS.onboard.path]: {
      onboardModule: aModule('onboard'),
      createControlPublisher: () => controlPublisher,
    },
    [MODULE_EXPORTS.program.path]: {
      createPrograms: (d: { specs: unknown }) => {
        expect(d.specs).toBe('spec-source');
        return programs;
      },
      textSpecSource: () => 'spec-source',
    },
    [MODULE_EXPORTS.observe.path]: {
      observeModule: aModule('observe'),
      createExporter: (c: unknown) => {
        expect(c).toBe(theCtx);
        return exporter;
      },
      createDigests: (c: unknown) => {
        expect(c).toBe(theCtx);
        return digests;
      },
      createRetention: (c: unknown) => {
        // A getter: the sweep reads the context when it runs.
        expect(c).toBe(ctx);
        return retention;
      },
    },
    [MODULE_EXPORTS.raise.path]: {
      raiseModule: aModule('raise'),
      createRaises: (c: unknown) => {
        // A getter: a raise, a check or a sweep reads the context when it runs.
        expect(c).toBe(ctx);
        return raises;
      },
    },
    // v0.6: the egress module (its context is read when a method runs) and the reaper (a getter).
    [MODULE_EXPORTS.egress.path]: {
      egressModule: aModule('egress'),
      createEgress: (c: { config: unknown }) => {
        expect(c.config).toBe(theCtx.config);
        return egress;
      },
    },
    [MODULE_EXPORTS.reaper.path]: {
      reaperModule: aModule('reaper'),
      createReaper: (c: unknown) => {
        expect(c).toBe(ctx);
        return reaper;
      },
    },
    // v0.8: the `replay` module (V8-10).
    [MODULE_EXPORTS.replay.path]: { replayModule: aModule('replay') },
    ...over,
  };
  return async (path) => {
    const m = table[path];
    if (!m) throw new Error('not found');
    return m;
  };
}

describe('defaultServiceParts', () => {
  it('assembles WP-11..14 and the v0.2 session parts from their exports', async () => {
    const parts = await defaultServiceParts(importer())(ctx);
    expect(parts.modules.map((m) => m.name)).toEqual([
      'recovery',
      'intake',
      'run',
      'session',
      'review',
      'onboard',
      'observe',
      'raise',
      'egress',
      'reaper',
      'replay',
    ]);
    expect(parts.steps).toBe(run.steps);
    expect(parts.control).toBe(run.control);
    expect(parts.stepInputs).toBe(run.stepInputs);
    expect(parts.sessionLane).toBe(session.sessionLane);
    expect(parts.handover).toBe(session.handover);
    expect(parts.reviewer).toBe(reviewer);
    // v0.3: the six parts, never NotWired placeholders.
    expect(parts.recovery).toBe(recovery);
    expect(parts.parked).toBe(run.parked);
    expect(parts.controlPublisher).toBe(controlPublisher);
    expect(parts.programs).toBe(programs);
    // v0.4: the three observation parts, never NotWired placeholders.
    expect(parts.exporter).toBe(exporter);
    expect(parts.digests).toBe(digests);
    expect(parts.retention).toBe(retention);
    // v0.5: the raise part, never the placeholder.
    expect(parts.raises).toBe(raises);
    // v0.6: egress and the reaper; no seat tools given, so the run parts get no executor option.
    expect(parts.egress).toBe(egress);
    expect(parts.reaper).toBe(reaper);
    expect(runOpts.at(-1)).toEqual({});
  });

  it("v0.6: hands candidate A's tool binding to the run parts (request V6-9 §2)", async () => {
    await defaultServiceParts(importer(), { seatTools: seatTools as never })(ctx);
    expect(runOpts.at(-1)).toEqual({ executor: { seatTools } });
  });

  it('v0.6: fails closed without the egress or reaper module or part', async () => {
    for (const path of [MODULE_EXPORTS.egress.path, MODULE_EXPORTS.reaper.path]) {
      await expect(defaultServiceParts(importer({ [path]: {} }))(ctx)).rejects.toThrow(ModuleWiringError);
    }
    await expect(
      defaultServiceParts(
        importer({ [MODULE_EXPORTS.egress.path]: { egressModule: aModule('egress'), createEgress: () => ({}) } }),
      )(ctx),
    ).rejects.toThrow(/egress does not implement plan, collect/);
  });

  it('v0.5: fails closed without the raise module or the raise part', async () => {
    await expect(
      defaultServiceParts(importer({ [MODULE_EXPORTS.raise.path]: { createRaises: () => raises } }))(ctx),
    ).rejects.toThrow(/does not export raiseModule/);
    await expect(
      defaultServiceParts(importer({ [MODULE_EXPORTS.raise.path]: { raiseModule: aModule('raise') } }))(ctx),
    ).rejects.toThrow(/does not export createRaises/);
    await expect(
      defaultServiceParts(
        importer({ [MODULE_EXPORTS.raise.path]: { raiseModule: aModule('raise'), createRaises: () => ({}) } }),
      )(ctx),
    ).rejects.toThrow(/does not implement raise, checkEvidence, sweep/);
  });

  it('v0.4: fails closed without the exporter, the digests or retention', async () => {
    const observe = {
      observeModule: aModule('observe'),
      createExporter: () => exporter,
      createDigests: () => digests,
      createRetention: () => retention,
    };
    for (const [name, method] of [
      ['createExporter', 'tick'],
      ['createDigests', 'build'],
      ['createRetention', 'sweep'],
    ] as const) {
      const { [name]: _gone, ...without } = observe;
      await expect(defaultServiceParts(importer({ [MODULE_EXPORTS.observe.path]: without }))(ctx)).rejects.toThrow(
        new RegExp(`does not export ${name}`),
      );
      await expect(
        defaultServiceParts(importer({ [MODULE_EXPORTS.observe.path]: { ...observe, [name]: () => ({}) } }))(ctx),
      ).rejects.toThrow(new RegExp(`does not implement ${method}`));
    }
  });

  it('v0.3: fails closed without the recovery, onboard or program parts, or the live check', async () => {
    await expect(defaultServiceParts(importer({ [MODULE_EXPORTS.recovery.path]: {} }))(ctx)).rejects.toThrow(
      /does not export recoveryModule/,
    );
    await expect(
      defaultServiceParts(importer({ [MODULE_EXPORTS.onboard.path]: { onboardModule: aModule('onboard') } }))(ctx),
    ).rejects.toThrow(/does not export createControlPublisher/);
    await expect(
      defaultServiceParts(importer({ [MODULE_EXPORTS.program.path]: { createPrograms: () => programs } }))(ctx),
    ).rejects.toThrow(/does not export textSpecSource/);
    await expect(
      defaultServiceParts(importer({ [MODULE_EXPORTS.run.path]: { createRunParts: () => ({ ...run, isLive: 1 }) } }))(
        ctx,
      ),
    ).rejects.toThrow(/isLive/);
  });

  it('takes a module object as well as a module factory', async () => {
    const parts = await defaultServiceParts(
      importer({
        [MODULE_EXPORTS.review.path]: { createReviewModule: aModule('review'), createReviewer: () => reviewer },
      }),
    )(ctx);
    expect(parts.modules.map((m) => m.name)).toEqual([
      'recovery',
      'intake',
      'run',
      'session',
      'review',
      'onboard',
      'observe',
      'raise',
      'egress',
      'reaper',
      'replay',
    ]);
  });

  it('fails closed on a missing folder, export or method', async () => {
    await expect(defaultServiceParts(importer({ [MODULE_EXPORTS.review.path]: {} }))(ctx)).rejects.toThrow(
      /does not export createReviewModule/,
    );
    await expect(
      defaultServiceParts(importer({ [MODULE_EXPORTS.gates.path]: { createGates: () => ({ tier: () => {} }) } }))(ctx),
    ).rejects.toBeInstanceOf(ModuleWiringError);
    await expect(
      defaultServiceParts(async (p) => {
        if (p === MODULE_EXPORTS.run.path) throw new Error('missing');
        return importer()(p);
      })(ctx),
    ).rejects.toThrow(/could not be loaded/);
  });

  it('v0.2: fails closed without the session parts or the Reviewer (never NotWired placeholders)', async () => {
    await expect(defaultServiceParts(importer({ [MODULE_EXPORTS.session.path]: {} }))(ctx)).rejects.toThrow(
      /does not export createSessionParts/,
    );
    await expect(
      defaultServiceParts(
        importer({ [MODULE_EXPORTS.session.path]: { createSessionParts: () => ({ ...session, handover: {} }) } }),
      )(ctx),
    ).rejects.toThrow(/handover does not implement resolveStart/);
    await expect(
      defaultServiceParts(
        importer({ [MODULE_EXPORTS.session.path]: { createSessionParts: () => ({ ...session, module: {} }) } }),
      )(ctx),
    ).rejects.toThrow(/createSessionParts\(\)\.module is not a Module/);
    await expect(
      defaultServiceParts(importer({ [MODULE_EXPORTS.review.path]: { createReviewModule: aModule('review') } }))(ctx),
    ).rejects.toThrow(/does not export createReviewer/);
    await expect(
      defaultServiceParts(
        importer({
          [MODULE_EXPORTS.review.path]: { createReviewModule: aModule('review'), createReviewer: () => ({}) },
        }),
      )(ctx),
    ).rejects.toThrow(/reviewer does not implement reviewHead/);
  });

  it('serves each module folder by its MODULE_EXPORTS path, and nothing else', async () => {
    const intake = await importServiceModule(MODULE_EXPORTS.intake.path);
    expect((intake.intakeModule as Module | undefined)?.name).toBe('intake');
    await expect(importServiceModule('./wiring.js')).rejects.toThrow(/not a module folder/);
  });

  it('assembles the real WP-11..14 modules and the v0.2 session parts', async () => {
    const parts = await defaultServiceParts()(ctx);
    expect(parts.modules.map((m) => m.name).sort()).toEqual([
      'egress',
      'intake',
      'observe',
      'onboard',
      'raise',
      'reaper',
      'recovery',
      'replay',
      'review',
      'run',
      'session',
    ]);
    expect(typeof parts.egress.plan).toBe('function');
    expect(typeof parts.reaper.sweep).toBe('function');
    expect(typeof parts.sessionLane.snapshot).toBe('function');
    expect(typeof parts.handover.resolveStart).toBe('function');
    expect(typeof parts.reviewer.reviewHead).toBe('function');
    expect(typeof parts.exporter.tick).toBe('function');
    expect(typeof parts.digests.build).toBe('function');
    expect(typeof parts.retention.sweep).toBe('function');
    expect(typeof parts.raises.raise).toBe('function');
  });
});

// `startService` end to end on real Postgres (skipped without DATABASE_URL), with the seams fakes
// for forge, sandbox and harness, and stub WP-11..14 parts. Covers the start-up checks, the
// routes, the `config` action, the protected-head apply on the real store (acceptance: the last
// valid version survives a bad commit; a changed tier ID is refused) and health.
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import {
  ApiError,
  createApiClient,
  DOOR_HEADER,
  type EffectiveConfig,
  type HttpActionName,
  OPTIONAL_ACTIONS,
  type Repo,
  type Store,
  USER_TOKEN_HEADER,
} from '@asf/api';
import { corePack } from '@asf/pack-core';
import type { Telemetry } from '@asf/seams';
import { FakeClock, FakeForge, FakeHarness, FakeSandbox, fakeSeatRoute, RecordingTelemetry } from '@asf/seams/fakes';
import { migrate, openStore } from '@asf/store';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseServiceConfig } from './config.js';
import {
  ACTION_OWNERS,
  type ActionHandler,
  type Module,
  notWiredRaiseParts,
  notWiredSandboxParts,
  type RunningService,
  type ServiceAdapters,
  type ServiceConfig,
  type ServiceLogger,
} from './context.js';
import type { ServiceParts } from './loop.js';
import { main, mcpOAuthOptions, mcpPublicOptions, ServiceStartError, type StartOptions, startService } from './main.js';

const run = promisify(execFile);
const baseUrl = process.env.DATABASE_URL;
if (!baseUrl && process.env.CI) throw new Error('DATABASE_URL must be set in CI');

const PG_BIN = [process.env.PG_BIN, '/usr/lib/postgresql/16/bin', '/opt/homebrew/opt/postgresql@16/bin'].find(
  (d): d is string => typeof d === 'string' && existsSync(join(d, 'psql')),
);
const psql = (url: string, sql: string) => run(PG_BIN ? join(PG_BIN, 'psql') : 'psql', ['-qAt', '-d', url, '-c', sql]);
// The service refuses a password in its Postgres URL; CI's Postgres takes one over TCP, so it
// goes to PGPASSWORD (read by `pg` and `psql`) and no URL here holds it.
const urlFor = (db: string) => {
  const u = new URL(baseUrl ?? '');
  if (u.password) process.env.PGPASSWORD = decodeURIComponent(u.password);
  u.password = '';
  u.pathname = `/${db}`;
  return u.toString();
};

const FIXTURE = fileURLToPath(new URL('../../spec/src/testing/fixtures/v0.1/.factory/', import.meta.url));
const read = (p: string) => readFileSync(join(FIXTURE, p), 'utf8');
const GOOD_FILES = {
  '.factory/factory.yaml': read('factory.yaml'),
  '.factory/policies/local.yaml': read('policies/local.yaml'),
  '.factory/models.yaml': read('models.yaml'),
};
const OWNER = { login: 'owner', id: 1001 };
const REPO: Repo = { owner: 'owner', name: 'my-app' };
const TOKEN = randomBytes(32).toString('base64url');
const SLACK_TOKEN = randomBytes(32).toString('base64url');
const quiet: ServiceLogger = { info() {}, warn() {}, error() {} };

const dbName = `asf_wp10_main_${randomBytes(5).toString('hex')}`;
let dbUrl = '';

describe.skipIf(!baseUrl)('startService', () => {
  beforeAll(async () => {
    await psql(urlFor('postgres'), `CREATE DATABASE ${dbName}`);
    dbUrl = urlFor(dbName);
    await migrate({ databaseUrl: dbUrl });
  }, 60_000);
  afterAll(async () => {
    if (baseUrl) await psql(urlFor('postgres'), `DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
  });

  let forge: FakeForge;
  let sandbox: FakeSandbox;
  let store: Store;
  let svc: RunningService | null;
  let ticks: string[];

  beforeEach(async () => {
    forge = new FakeForge({ owner: OWNER });
    await forge.addRepo(REPO, { ...GOOD_FILES, 'README.md': 'app\n' });
    sandbox = new FakeSandbox();
    store = await openStore({ databaseUrl: dbUrl });
    svc = null;
    ticks = [];
  });
  afterEach(async () => {
    await svc?.stop();
    await store.close();
    await sandbox.cleanup();
    await forge.cleanup();
  });

  const config = (over: Partial<Record<string, unknown>> = {}): ServiceConfig =>
    parseServiceConfig({
      controlRepo: REPO,
      owner: OWNER,
      githubApp: { appId: 1, clientId: 'Iv1.test', privateKeyPath: '/nonexistent/app.pem' },
      postgres: { url: dbUrl },
      vm: { sshTarget: 'asf-ctl@vm', sshKeyPath: '/nonexistent/key' },
      ports: { api: 0, mcp: 0 },
      harnessBinaryPath: '/opt/asf/harness/2.1.7/claude',
      extraUsageOffConfirmedAt: '2026-11-30',
      apiTokenPath: '/nonexistent/api-token',
      ...over,
    });

  /** Stub WP-11..14: every action they own answers `refused`; ticks are recorded. */
  function parts(omit: HttpActionName[] = [], raises?: ServiceParts['raises']): ServiceParts {
    const owned = (name: Module['name']): Module => ({
      name,
      register(_ctx, http) {
        for (const [action, owner] of Object.entries(ACTION_OWNERS) as [HttpActionName, string][]) {
          if (owner !== name || omit.includes(action)) continue;
          const h: ActionHandler<HttpActionName> = async () => {
            throw new ApiError('refused', 'stub', 'stub');
          };
          http.handle(action, h);
        }
      },
      async tick() {
        ticks.push(name);
      },
    });
    return {
      modules: [
        owned('intake'),
        owned('run'),
        owned('session'),
        owned('review'),
        owned('onboard'),
        owned('observe'),
        owned('raise'),
        // v0.8: the `replay` action (V8-10).
        owned('replay'),
      ],
      steps: {
        runStep: async () => Promise.reject(new Error('unused')),
        holdLive: async () => Promise.reject(new Error('unused')),
      },
      control: { kill: async () => {}, pause: async () => {}, resume: async () => {}, paused: async () => false },
      stepInputs: { forRunToken: async () => null, forSession: async () => null },
      publisher: {
        checkout: async () => Promise.reject(new Error('unused')),
        publishStep: async () => Promise.reject(new Error('unused')),
      },
      gates: {
        ciCheck: async () => ({ passed: true, treeSha: 'd'.repeat(40), failures: [] }),
        tier: () => ({ tier: 'full-review', reasons: [] }),
        autoMergeReport: () => ({ would: false, blockers: ['data-unavailable'] }),
      },
      sessionLane: { snapshot: async () => Promise.reject(new Error('unused')) },
      handover: { resolveStart: async () => Promise.reject(new Error('unused')) },
      reviewer: { reviewHead: async () => Promise.reject(new Error('unused')) },
      recovery: { sweep: async () => ({ requeued: 0, failed: 0 }) },
      parked: { park: async () => Promise.reject(new Error('unused')) },
      exporter: { tick: async () => ({ sent: 0, backlog: 0 }) },
      digests: { build: async () => Promise.reject(new Error('unused')) },
      retention: { sweep: async () => ({ texts: 0, briefs: 0, logRows: 0 }) },
      controlPublisher: { publishOnboarding: async () => Promise.reject(new Error('unused')) },
      programs: { spawn: async () => Promise.reject(new Error('unused')) },
      ...notWiredRaiseParts(),
      ...(raises ? { raises } : {}),
      // v0.6: egress and the reaper as `notWiredSandboxParts` has them (no step runs here).
      egress: notWiredSandboxParts().egress,
      reaper: notWiredSandboxParts().reaper,
    };
  }

  const start = async (
    o: {
      version?: string;
      omit?: HttpActionName[];
      cfg?: ServiceConfig;
      clock?: FakeClock;
      real?: boolean;
      telemetry?: Telemetry;
      raises?: ServiceParts['raises'];
      raise?: StartOptions['raise'];
      log?: ServiceLogger;
      consoleApiToken?: string;
      startedWith?: StartOptions['startedWith'];
    } = {},
  ) =>
    startService(
      o.cfg ?? config(),
      {
        forge,
        sandbox,
        harness: new FakeHarness({ version: o.version ?? '2.1.7' }),
        routes: { seat: fakeSeatRoute },
        apiToken: TOKEN,
        slackApiToken: SLACK_TOKEN,
        ...(o.consoleApiToken !== undefined ? { consoleApiToken: o.consoleApiToken } : {}),
        hostEnv: {},
        ...(o.clock ? { clock: o.clock } : {}),
        ...(o.telemetry ? { telemetry: o.telemetry } : {}),
      },
      {
        ...(o.real ? {} : { parts: () => parts(o.omit, o.raises) }),
        loop: { auto: false },
        store,
        log: o.log ?? quiet,
        ...(o.raise ? { raise: o.raise } : {}),
        ...(o.startedWith ? { startedWith: o.startedWith } : {}),
      },
    );
  const cli = (s: RunningService) => createApiClient({ baseUrl: s.apiUrl, apiToken: TOKEN, door: { kind: 'cli' } });

  it('starts on loopback, applies the protected head and serves config with the session kit', async () => {
    svc = await start();
    expect(svc.apiUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    expect(svc.mcpUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/mcp$/);
    // Remote MCP door: no `mcp.public`, no second listener.
    expect(svc.mcpPublicUrl).toBeNull();
    const head = (await forge.defaultBranch(REPO)).sha;
    const view = await cli(svc).config({});
    expect(view).toMatchObject({
      controlRepo: REPO,
      owner: OWNER,
      appliedCommit: head,
      lastFailedCommit: null,
      problems: [],
      apps: [{ name: 'my-app', repo: REPO, url: 'https://github.com/owner/my-app' }],
      runner: { harnessVersion: '2.1.7', modelTier: 'tier/coding-mid', modelId: 'model-id-from-setup' },
      lanes: { development: { maxOpenPRs: 2 }, attended: { maxOpenPRs: 2 } },
      dailyRunCap: 10,
      paused: false,
      // v0.3 (request V3-7 #3): a session is given the read-only `/session` endpoint.
      session: { kitText: corePack.sessionKitText, mcpUrl: svc.mcpUrl.replace(/\/mcp$/, '/session') },
      // No `factory.lock` here and no `oauth` block: no pack, OAuth off.
      pack: null,
      oauth: null,
    });
    // The MCP door is up and refuses a call without a token.
    const mcp = await fetch(svc.mcpUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    });
    expect(mcp.status).toBeGreaterThanOrEqual(400);
  });

  it('a restart that cannot read the control repo keeps the last applied `access.fromGitHub` for the console’s unnamed reads', async () => {
    const consoleApiToken = randomBytes(32).toString('base64url');
    const rule = async (path: string, token: string) => {
      const res = await fetch(`${svc?.apiUrl}${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: '{}',
      });
      return ((await res.json()) as { error?: { rule?: string } }).error?.rule ?? res.status;
    };
    const config1 = async (token: string) => {
      const res = await fetch(`${svc?.apiUrl}/v1/config`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: '{}',
      });
      return (await res.json()) as Record<string, unknown>;
    };
    // The stubs answer `stub`: the call reached its handler.
    for (const [settings, unnamed] of [
      [{ accessFromGitHub: true as const }, 'sign-in-again'],
      [{}, 'stub'],
    ] as const) {
      forge.readProtected = async () => Promise.reject(new Error('down'));
      svc = await start({ consoleApiToken, startedWith: { format: 'ofs', settings } });
      expect(svc.ctx.factory.current()).toBeNull();
      expect(await rule('/v1/status', consoleApiToken)).toBe(unnamed);
      expect(await rule('/v1/config', consoleApiToken)).toBe(200);
      // The console learns the last applied switch; the CLI's answer stays as it was.
      expect((await config1(consoleApiToken)).access).toEqual(unnamed === 'stub' ? undefined : { fromGitHub: true });
      expect((await config1(TOKEN)).access).toBeUndefined();
      expect((await config1(consoleApiToken)).runner).toBeNull();
      expect(await rule('/v1/whoami', consoleApiToken)).toBe(200);
      expect(await rule('/v1/status', TOKEN)).toBe('stub');
      // Once a configuration is applied, its own switch decides, whatever the last one said.
      const factory = svc.ctx.factory;
      for (const [access, now] of [
        [{}, 'stub'],
        [{ access: { fromGitHub: true } }, 'sign-in-again'],
      ] as const) {
        factory.current = () => ({ apps: {}, policy: access }) as unknown as EffectiveConfig;
        expect(await rule('/v1/status', consoleApiToken)).toBe(now);
      }
      await svc.stop();
      svc = null;
    }
  });

  it('switch on: the console’s config gives a person with one app’s role, or none, exactly what its key alone gets', async () => {
    const consoleApiToken = randomBytes(32).toString('base64url');
    svc = await start({ consoleApiToken });
    const applied = svc.ctx.factory.current() as EffectiveConfig;
    svc.ctx.factory.current = () => ({ ...applied, policy: { ...applied.policy, access: { fromGitHub: true } } });
    forge.addUser('ghu_one_app', { login: 'alice', id: 77 });
    forge.addUser('ghu_stranger', { login: 'bob', id: 88 });
    forge.setCollaborator(REPO, { login: 'alice', id: 77 }, 'write');
    const read = async (userToken?: string) => {
      const res = await fetch(`${svc?.apiUrl}/v1/config`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${consoleApiToken}`,
          ...(userToken ? { [USER_TOKEN_HEADER]: userToken } : {}),
        },
        body: '{}',
      });
      return { status: res.status, body: await res.json() };
    };
    const alone = await read();
    expect(alone).toMatchObject({ status: 200, body: { access: { fromGitHub: true } } });
    expect(await read('ghu_one_app')).toEqual(alone);
    expect(await read('ghu_stranger')).toEqual(alone);
  });

  it('health reports Postgres, the harness pin and the VM probe', async () => {
    svc = await start();
    const h = await svc.ctx.health.report();
    expect(h.postgres).toEqual({ status: 'ok' });
    expect(h.vm).toEqual({ status: 'ok' });
    expect(h.harnessPin).toEqual({ status: 'ok', pinned: '2.1.7', found: '2.1.7' });
    expect(h.config.status).toBe('ok');
    expect(h.ciCheck).toEqual([{ app: 'my-app', status: 'ok', failures: [] }]);
    expect(await sandbox.list()).toEqual([]);
  });

  it('starts with a wrong pin but shows it failed', async () => {
    svc = await start({ version: '2.1.9' });
    const h = await svc.ctx.health.report();
    expect(h.harnessPin).toEqual({ status: 'fail', rule: 'harness-version', pinned: '2.1.7', found: '2.1.9' });
  });

  it('keeps the last valid version on a bad commit and refuses a changed tier ID (real store)', async () => {
    svc = await start();
    const good = (await forge.defaultBranch(REPO)).sha;
    const bad = await forge.pushAs(REPO, 'main', { authorId: OWNER.id, files: { '.factory/factory.yaml': 'kind: [' } });
    const afterBad = await cli(svc).config({ refresh: true });
    expect(afterBad.appliedCommit).toBe(good);
    expect(afterBad.lastFailedCommit).toBe(bad);
    expect(afterBad.problems.length).toBeGreaterThan(0);
    expect(svc.ctx.factory.current()?.commit).toBe(good);

    const changed = await forge.pushAs(REPO, 'main', {
      authorId: OWNER.id,
      files: {
        '.factory/factory.yaml': GOOD_FILES['.factory/factory.yaml'],
        '.factory/models.yaml': 'provider: anthropic\nplan: seat\ntiers: { tier/coding-mid: another-model }\n',
      },
    });
    const afterChange = await cli(svc).config({ refresh: true });
    expect(afterChange.appliedCommit).toBe(good);
    expect(afterChange.lastFailedCommit).toBe(changed);
    expect(afterChange.problems.map((p) => p.rule)).toEqual(['model-map.tier-changed']);
    expect(afterChange.runner?.modelId).toBe('model-id-from-setup');
    const state = await store.getFactoryState();
    expect(state).toMatchObject({ appliedCommit: good, lastFailedCommit: changed });
    expect(state.modelMap).toEqual({ 'tier/coding-mid': 'model-id-from-setup' });
    const events = (await store.listLog({})).map((e) => e.event);
    expect(events.filter((e) => e === 'config.refused')).toHaveLength(2);

    const h = await svc.ctx.health.report();
    expect(h.config).toMatchObject({ status: 'fail', rule: 'config-invalid', appliedCommit: good });
  });

  it('re-applies the protected head from the loop once the apply interval passes', async () => {
    const clock = new FakeClock();
    svc = await start({ clock });
    const bad = await forge.pushAs(REPO, 'main', { authorId: OWNER.id, files: { '.factory/models.yaml': 'x: [' } });
    await svc.tick();
    expect((await store.getFactoryState()).lastFailedCommit).not.toBe(bad);
    clock.advance(60_000);
    await svc.tick();
    expect((await store.getFactoryState()).lastFailedCommit).toBe(bad);
    expect(svc.ctx.factory.current()?.commit).not.toBe(bad);
  });

  it('v0.4: the observe parts are wired; export is on only with a real adapter; the digest answers', async () => {
    // Config says on, but no adapter: off (never "on" into noopTelemetry); the cursor follows the log.
    svc = await start({ real: true, cfg: config({ telemetry: { enabled: true } }) });
    expect(svc.ctx.config.telemetry).toEqual({ enabled: false, environment: 'local' });
    expect(await svc.ctx.exporter.tick()).toEqual({ sent: 0, backlog: 0 });
    expect((await svc.ctx.health.report()).export).toEqual({ on: false, backlog: 0, oldestAgeSeconds: null });
    expect(await svc.ctx.retention.sweep()).toEqual({ texts: 0, briefs: 0, logRows: 0 });
    const view = await cli(svc).digest({});
    expect(view.export).toEqual({ on: false, backlog: 0, oldestAgeSeconds: null });
    await svc.stop();
    svc = null;

    // A real adapter and the config on: on. Rows written since are exported from the log.
    const telemetry = new RecordingTelemetry();
    svc = await start({ real: true, cfg: config({ telemetry: { enabled: true, environment: 'pilot' } }), telemetry });
    expect(svc.ctx.config.telemetry).toEqual({ enabled: true, environment: 'pilot' });
    expect(svc.ctx.telemetry).toBe(telemetry);
    expect((await svc.ctx.health.report()).export?.on).toBe(true);
    await svc.ctx.control.pause('test', true, 'owner:1001@cli');
    await svc.ctx.exporter.tick();
    expect(telemetry.calls.flatMap((c) => (c.kind === 'event' ? [c.a.event] : []))).toContain('kill_switch');
    // The tick created the owner's opaque ID (`person.created`, after the batch); the next one sends it.
    await svc.ctx.exporter.tick();
    expect((await svc.ctx.health.report()).export).toEqual({ on: true, backlog: 0, oldestAgeSeconds: null });
  });

  const refuse = (mcpUrl: string, origin: boolean) =>
    fetch(mcpUrl, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        ...(origin ? { origin: 'http://127.0.0.1:9' } : {}),
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
    });
  // AU-12 (#15): read every row after `from`, page by page (one page of 1000 from the start of the
  // shared database stopped seeing new rows once earlier cases had written that many).
  const logAfter = async (from: number) => {
    const out: Awaited<ReturnType<Store['listLog']>> = [];
    for (let afterId = from; ; ) {
      const page = await store.listLog({ afterId, limit: 1000 });
      out.push(...page);
      const last = page.at(-1);
      if (page.length < 1000 || last === undefined) return out;
      afterId = last.id;
    }
  };
  const doorAuthRows = async (from: number) =>
    (await logAfter(from))
      .filter((e) => e.event === 'door.auth')
      .map((e) => e.data as { outcome: string; count?: number });
  const lastLogId = async () => Math.max(0, ...(await logAfter(0)).map((e) => e.id));
  const until = async (ok: () => Promise<boolean>) => {
    for (let i = 0; i < 200 && !(await ok()); i += 1) await new Promise((r) => setTimeout(r, 20));
  };

  it('door.auth: the first refusal per outcome is a row at once; the rest of the window is one counted row (review M1)', async () => {
    // A window longer than the test: only `stop` opens the next one.
    svc = await startService(
      config(),
      {
        forge,
        sandbox,
        harness: new FakeHarness({ version: '2.1.7' }),
        routes: { seat: fakeSeatRoute },
        apiToken: TOKEN,
        slackApiToken: SLACK_TOKEN,
        hostEnv: {},
      },
      { parts: () => parts(), loop: { auto: false }, store, log: quiet, doorAuthWindowMs: 3_600_000 },
    );
    const from = await lastLogId();
    for (let i = 0; i < 4; i += 1) {
      for (const origin of [false, true]) expect((await refuse(svc.mcpUrl, origin)).status).toBeGreaterThanOrEqual(400);
    }
    await until(async () => (await doorAuthRows(from)).length >= 2);
    // Prompt: one row per outcome, in the order the door first refused, each standing for one.
    expect(await doorAuthRows(from)).toEqual([
      { door: 'mcp', outcome: 'no-token', count: 1 },
      { door: 'mcp', outcome: 'bad-origin', count: 1 },
    ]);
    // Stopping writes what the window still held: one row per outcome, nothing lost.
    await svc.stop();
    svc = null;
    const rows = await doorAuthRows(from);
    expect(rows).toHaveLength(4);
    const sum = (o: string) => rows.filter((r) => r.outcome === o).reduce((n, r) => n + (r.count ?? 1), 0);
    expect([sum('no-token'), sum('bad-origin')]).toEqual([4, 4]);
  });

  it('door.auth flood: rows stay bounded, every refusal is counted, the next security event exports in one tick (review M1)', async () => {
    const telemetry = new RecordingTelemetry();
    svc = await startService(
      config({ telemetry: { enabled: true, environment: 'pilot' } }),
      {
        forge,
        sandbox,
        harness: new FakeHarness({ version: '2.1.7' }),
        routes: { seat: fakeSeatRoute },
        apiToken: TOKEN,
        slackApiToken: SLACK_TOKEN,
        hostEnv: {},
        telemetry,
      },
      { loop: { auto: false }, store, log: quiet, doorAuthWindowMs: 3_600_000 },
    );
    // Drain whatever earlier cases left, so the tick below sees this case's rows only.
    for (let i = 0; i < 50 && (await svc.ctx.exporter.tick()).backlog > 0; i += 1);
    const from = await lastLogId();
    const FLOOD = 300;
    await Promise.all(Array.from({ length: FLOOD }, (_, i) => refuse(svc?.mcpUrl ?? '', i % 2 === 0)));
    await until(async () => (await doorAuthRows(from)).length >= 2);
    expect((await doorAuthRows(from)).length).toBe(2);
    // A security event after the flood leaves in the very next tick.
    await svc.ctx.control.pause('test', true, 'owner:1001@cli');
    telemetry.calls.length = 0;
    await svc.ctx.exporter.tick();
    expect(telemetry.calls.flatMap((c) => (c.kind === 'event' ? [c.a.event] : []))).toContain('kill_switch');
    // The digest still builds, and counts the refusals from the rows' `count`, not the rows.
    const view = await cli(svc).digest({});
    expect(view.refusals.find((r) => r.check === 'door-auth')?.count).toBeGreaterThanOrEqual(2);
    await svc.stop();
    svc = null;
    const rows = await doorAuthRows(from);
    expect(rows.length).toBeLessThanOrEqual(4);
    expect(rows.reduce((n, r) => n + (r.count ?? 1), 0)).toBe(FLOOD);
    const now = Date.now();
    const refusals = await store.digestRefusals({ from: new Date(now - 3_600_000), to: new Date(now + 3_600_000) });
    expect(refusals.find((r) => r.check === 'door-auth')?.count).toBeGreaterThanOrEqual(FLOOD);
  });

  it('v0.5: one raise expiry at start-up; the evidence and expiry timers run apart from the loop and stop', async () => {
    const calls: string[] = [];
    const raises: ServiceParts['raises'] = {
      raise: async () => ({ refused: 'not-allowed' }),
      checkEvidence: async () => {
        calls.push('evidence');
      },
      sweep: async () => {
        calls.push('sweep');
        return { expired: 0 };
      },
    };
    // Timers off with the loop: only the start-up sweep.
    svc = await start({ raises });
    expect(calls).toEqual(['sweep']);
    await svc.tick();
    expect(calls).toEqual(['sweep']);
    await svc.stop();
    svc = null;
    calls.length = 0;
    // Timers on: the evidence check ticks on its own; stop ends both.
    svc = await start({ raises, raise: { auto: true, evidenceEveryMs: 5, sweepEveryMs: 60_000 } });
    await new Promise((r) => setTimeout(r, 60));
    expect(calls[0]).toBe('sweep');
    expect(calls.filter((c) => c === 'evidence').length).toBeGreaterThan(1);
    await svc.stop();
    svc = null;
    const after = calls.length;
    await new Promise((r) => setTimeout(r, 30));
    expect(calls.length).toBe(after);
  });

  it('v0.5: the real raise part is wired: the MCP door holds the sink, close is served', async () => {
    svc = await start({ real: true });
    expect(typeof svc.ctx.raises.raise).toBe('function');
    // No such item: the real `close` handler answers through the store.
    await expect(cli(svc).close({ key: 'ASF-404', reason: 'wrong' })).rejects.toMatchObject({ code: 'not-found' });
    expect(await svc.ctx.raises.sweep()).toEqual({ expired: 0 });
  });

  it('V1 plan, item 7: a default start serves `undo` to the CLI', async () => {
    svc = await start();
    await expect(cli(svc).undo?.({ key: 'ASF-404' })).rejects.toMatchObject({
      code: 'not-found',
      message: 'no such item',
    });
  });

  it('SA-5: a default start serves accessChecks to the CLI with the host config’s App facts', async () => {
    // The device-flow probe goes to github.com: answered here, loopback (the API client) passes through.
    const realFetch = globalThis.fetch;
    const probed: string[] = [];
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.startsWith('https://github.com/')) {
        probed.push(url);
        return new Response(JSON.stringify({ error: 'device_flow_disabled' }), { status: 400 });
      }
      return realFetch(input, init);
    }) as typeof fetch;
    try {
      svc = await start({
        cfg: config({
          identityApp: { clientId: 'Iv23liSignIn01', kind: 'github-app', slug: 'factory-signin-demo' },
          reviewApp: { clientId: 'Iv23liReview01', slug: 'factory-review-demo' },
        }),
      });
      const out = await cli(svc).accessChecks?.({});
      expect(out?.signIn).toMatchObject({
        clientId: 'Iv23liSignIn01',
        kind: 'github-app',
        slug: 'factory-signin-demo',
        deviceFlow: 'off',
      });
      expect(out?.reviewApp).toEqual({ clientId: 'Iv23liReview01', slug: 'factory-review-demo', deviceFlow: 'off' });
      expect(out?.mcp).toEqual({ public: null });
      expect(probed).toEqual(['https://github.com/login/device/code', 'https://github.com/login/device/code']);
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  it('RV-7: approve and requestChanges are bound only while the review App is in the host config', async () => {
    const CONSOLE = 'C'.repeat(48);
    const userToken = 'ghu_MainTestOwnerToken0123456789abcdefAB';
    forge.addUser(userToken, { login: forge.owner.login, id: forge.owner.id });
    const call = async (s: RunningService, path: string, extra: Record<string, unknown> = {}) => {
      const res = await fetch(`${s.apiUrl}${path}`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${CONSOLE}`,
          [USER_TOKEN_HEADER]: userToken,
        },
        body: JSON.stringify({
          key: 'ASF-404',
          headSha: 'a'.repeat(40),
          nonce: 'N'.repeat(43),
          userToken,
          reviewToken: userToken,
          ...extra,
        }),
      });
      return { status: res.status, body: (await res.json()) as { error?: Record<string, unknown> } };
    };
    // No review App: neither action is bound; the route answers as no action at all.
    svc = await start({ consoleApiToken: CONSOLE });
    for (const [path, extra] of [
      [OPTIONAL_ACTIONS.approve.path, {}],
      [OPTIONAL_ACTIONS.requestChanges.path, { note: 'Rename the flag.' }],
    ] as const) {
      const out = await call(svc, path, extra);
      expect(out.status).toBe(404);
      expect(out.body.error).toEqual({ code: 'not-found', message: 'no such action' });
    }
    await svc.stop();
    svc = null;
    // With the review App: the handler runs (past the door and the person, the made-up nonce is refused).
    svc = await start({
      consoleApiToken: CONSOLE,
      cfg: config({ reviewApp: { clientId: 'Iv23liReview01', slug: 'factory-review-demo' } }),
    });
    const bound = await call(svc, OPTIONAL_ACTIONS.approve.path);
    expect(bound.body.error).toMatchObject({ code: 'refused', rule: 'bad-nonce' });
  });

  it('SA-7: with access.fromGitHub on, a refused CLI pause is one decision.refused row (per minute) that accessDecisions serves', async () => {
    svc = await start();
    // The legacy fixture cannot set `x-asf.policy.access`: the applied config is read with it on.
    const applied = svc.ctx.factory as { current: () => ReturnType<RunningService['ctx']['factory']['current']> };
    const current = applied.current.bind(applied);
    applied.current = () => {
      const c = current();
      return c ? { ...c, policy: { ...c.policy, access: { fromGitHub: true } } } : c;
    };
    const wren = { login: 'wren', id: 7001 };
    const wrenToken = 'ghu_MainTestWrenToken0123456789abcdefABCD';
    forge.addUser(wrenToken, { ...wren });
    forge.setAccess(REPO, wren.id, { permission: 'write', roleName: 'write' });
    const opaque = (await store.personId(wren.id)).id;
    const before = (await store.listLog({})).filter((e) => e.event === 'decision.refused').length;
    for (let i = 0; i < 2; i++) {
      const res = await fetch(`${svc.apiUrl}/v1/pause`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${TOKEN}`,
          [DOOR_HEADER]: 'cli',
          [USER_TOKEN_HEADER]: wrenToken,
          'content-type': 'application/json',
        },
        body: '{}',
      });
      expect(res.status).toBe(422);
      expect(((await res.json()) as { error?: { rule?: string } }).error?.rule).toBe('role-too-low');
    }
    const rows = (await store.listLog({})).filter((e) => e.event === 'decision.refused');
    // The second refusal within the minute is the service-log line only.
    expect(rows).toHaveLength(before + 1);
    expect(rows.find((e) => e.actor === `person:${opaque}@cli`)).toMatchObject({
      decision: 'refused',
      data: {
        action: 'pause',
        check: 'level-too-low',
        access: { scope: 'control', role: 'write', level: null, source: 'repo-role' },
      },
    });
    const out = await cli(svc).accessDecisions?.({});
    expect(out?.rows).toContainEqual(
      expect.objectContaining({ verb: 'refused', door: 'cli', refused: { action: 'pause', rule: 'level-too-low' } }),
    );
  });

  it('ticks core and then the modules in order', async () => {
    svc = await start();
    await svc.tick();
    expect(ticks).toEqual(['intake', 'run', 'session', 'review', 'onboard', 'observe', 'raise', 'replay']);
  });

  it('refuses accept through the Slack door and logs it', async () => {
    svc = await start();
    const res = await fetch(`${svc.apiUrl}/v1/accept`, {
      method: 'POST',
      // The Slack door's own token (review m2); the header alone would not make it Slack.
      headers: { authorization: `Bearer ${SLACK_TOKEN}`, [DOOR_HEADER]: 'cli', 'content-type': 'application/json' },
      body: JSON.stringify({
        key: 'ASF-1',
        confirmKey: 'ASF-1',
        version: 1,
        sha256: 'a'.repeat(64),
        userToken: 'ghu_x',
      }),
    });
    expect(res.status).toBe(403);
    const rows = (await store.listLog({})).filter((e) => e.event === 'brief.refused');
    expect(rows).toHaveLength(1);
    // v0.8 (call 4): the owner's opaque ID, made at start, never the forge ID.
    const owner = (await store.personId(1001)).id;
    expect(rows[0]).toMatchObject({ data: { check: 'door' }, actor: `person:${owner}@slack`, decision: 'refused' });
  });

  it('wires the real WP-11..14 modules: status carries this health, config this view', async () => {
    svc = await start({ real: true });
    const status = await cli(svc).status({});
    expect(status.kind).toBe('factory');
    if (status.kind !== 'factory') return;
    expect(status.health.postgres).toEqual({ status: 'ok' });
    expect(status.health.vm).toEqual({ status: 'ok' });
    expect(status.health.harnessPin).toEqual({ status: 'ok', pinned: '2.1.7', found: '2.1.7' });
    expect((await cli(svc).config({})).session.mcpUrl).toBe(svc.mcpUrl.replace(/\/mcp$/, '/session'));
    await svc.tick();
  });

  it('v0.2: wires the real SessionLane, Handover and Reviewer (no NotWired placeholder is left)', async () => {
    svc = await start({ real: true });
    const ctx = svc.ctx;
    // The lane reads the forge: the app's lane number from the applied config, no pull request yet.
    const lane = await ctx.sessionLane.snapshot('my-app');
    expect(lane).toMatchObject({ app: 'my-app', held: 0, waiting: 0, prs: [] });
    // No session pull request: a run would start from the default branch head.
    const start0 = await ctx.handover.resolveStart({ key: 'ASF-1', app: 'my-app', requesterId: OWNER.id });
    expect(start0).toEqual({ startFrom: 'base', commit: (await forge.defaultBranch(REPO)).sha, sessionPr: null });
    // The Reviewer fails closed on an item it cannot read: nothing posted, no status.
    const pr = { number: 1, headRef: 'session/ASF-1', headSha: 'e'.repeat(40), baseSha: 'f'.repeat(40) };
    const r = await ctx.reviewer.reviewHead({
      workItemId: '00000000-0000-4000-8000-000000000000',
      repo: REPO,
      pr: {
        ...pr,
        title: 't',
        state: 'open',
        draft: false,
        authorId: OWNER.id,
        files: [],
        additions: 0,
        deletions: 0,
        mergeable: null,
      },
      briefId: '00000000-0000-4000-8000-000000000001',
    });
    expect(r).toEqual({ posted: false, statusSet: null, verdict: null, reason: 'no-item' });
    expect(forge.statusWrites).toEqual([]);
  });

  it('v0.3: wires the six full-line parts (no NotWired placeholder); the invoker refuses accept from mcp', async () => {
    svc = await start({ real: true });
    const ctx = svc.ctx;
    expect(await ctx.recovery.sweep()).toEqual({ requeued: 0, failed: 0 });
    expect(typeof ctx.parked.park).toBe('function');
    expect(typeof ctx.controlPublisher.publishOnboarding).toBe('function');
    // No Program run: refused (typed), never NotWired.
    await expect(ctx.programs.spawn('00000000-0000-4000-8000-000000000000')).rejects.toMatchObject({
      name: 'ProgramRefused',
    });
    // No lock in this repo: no pack applied; the source refuses a URL outside packs.allow.
    await expect(
      ctx.packSource.load({
        alias: 'core',
        git: 'https://github.com/someone/core',
        ref: 'v1.0.0',
        commit: 'a'.repeat(40),
        contentHash: `sha256:${'b'.repeat(64)}`,
      }),
    ).rejects.toMatchObject({ name: 'PackRefused', check: 'not-allowed' });
    // The invoker: the HTTP API's handlers in-process, `accept` only from the CLI (§3.8).
    const view = await ctx.invoker.call('config', {}, { door: 'mcp' });
    expect(view.controlRepo).toEqual(REPO);
    await expect(
      ctx.invoker.call(
        'accept',
        { key: 'ASF-1', confirmKey: 'ASF-1', version: 1, sha256: 'a'.repeat(64), userToken: 'ghu_x' },
        { door: 'mcp' },
      ),
    ).rejects.toMatchObject({ code: 'forbidden', rule: 'door' });
    const refused = (await store.listLog({ limit: 100 })).filter((e) => e.event === 'brief.refused');
    expect(refused.at(-1)).toMatchObject({
      data: { check: 'door' },
      actor: `person:${(await store.personId(1001)).id}@mcp`,
    });
    // Without `oauth` the door takes no owner session: a bearer that is no run token is refused.
    const r = await fetch(svc.mcpUrl, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        authorization: 'Bearer ghu_ownerSession00000000000000000000',
      },
      body: '{}',
    });
    expect(r.status).toBeGreaterThanOrEqual(400);
  });

  it('both MCP doors: a token check GitHub hangs on is an outage after 5 s, never a bad token', async () => {
    const invoker = { call: async () => Promise.reject(new Error('unused')) } as never;
    const oauth = { issuer: 'https://github.com/login/oauth', clientId: 'Iv23liIDENTITY' };
    const cfg = config({ identityApp: { clientId: 'Iv23liIDENTITY' }, oauth });
    const hangs = { verifyUserSession: () => new Promise(() => {}) } as unknown as FakeForge;
    const doors = [
      mcpOAuthOptions(cfg, { forge: hangs }, { invoker }, () => {}).verifyUser,
      mcpPublicOptions(config(PUBLIC_DOOR), { forge: hangs }, () => {}).public?.verifyUser,
    ];
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      for (const verify of doors) {
        const r = expect(verify?.('ghu_x')).rejects.toMatchObject({ code: 'unavailable' });
        await vi.advanceTimersByTimeAsync(5_000);
        await r;
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it('v0.3: the MCP door options follow service.yaml oauth', () => {
    const onAuth = () => {};
    const invoker = { call: async () => Promise.reject(new Error('unused')) } as never;
    expect(mcpOAuthOptions(config(), { forge }, { invoker }, onAuth)).toEqual({ onAuth });
    const identityApp = { clientId: 'Iv23liIDENTITY' };
    const withOAuth = config({
      identityApp,
      oauth: { issuer: 'https://github.com/login/oauth', clientId: 'Iv23liIDENTITY' },
    });
    const o = mcpOAuthOptions(withOAuth, { forge }, { invoker }, onAuth);
    expect(o).toMatchObject({
      ownerId: OWNER.id,
      invoke: invoker,
      onAuth,
      oauth: { issuer: 'https://github.com/login/oauth', clientId: 'Iv23liIDENTITY', mode: 'direct' },
    });
    expect(o.oauth?.resource).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/mcp$/);
    const proxy = config({
      identityApp,
      oauth: { issuer: 'https://github.com/login/oauth', clientId: 'Iv23liIDENTITY' },
      spikeS3: { mcpAuthMode: 'proxy' },
    });
    expect(mcpOAuthOptions(proxy, { forge }, { invoker }, onAuth).oauth?.mode).toBe('proxy');
  });

  // Remote MCP door (spec 3.1, 5): the service side of the public listener.
  const PUBLIC_DOOR = {
    identityApp: { clientId: 'Iv23liIDENTITY' },
    oauth: { issuer: 'https://github.com/login/oauth', clientId: 'Iv23liIDENTITY', mode: 'direct' },
    mcp: { public: { url: 'https://factory.example.com', clientId: 'Iv23liREMOTE', port: 0 } },
  };

  it('remote MCP door: the public options follow mcp.public; bearers go to the forge as the remote door client', async () => {
    const onAuth = () => {};
    expect(mcpPublicOptions(config(), { forge }, onAuth)).toEqual({});
    const o = mcpPublicOptions(config(PUBLIC_DOOR), { forge }, onAuth);
    expect(o.public).toMatchObject({
      url: 'https://factory.example.com',
      port: 0,
      origins: [],
      issuer: 'https://github.com/login/oauth',
      onAuth,
    });
    expect(mcpPublicOptions(config(PUBLIC_DOOR), { forge }, onAuth, 'http://127.0.0.1:9').public?.issuer).toBe(
      'http://127.0.0.1:9',
    );
    const remote = `ghu_${'r'.repeat(36)}`;
    const signIn = `ghu_${'s'.repeat(36)}`;
    forge.addUser(remote, OWNER, { client: 'remote-door' });
    forge.addUser(signIn, OWNER);
    const verify = o.public?.verifyUser ?? (() => Promise.reject(new Error('none')));
    await expect(verify(remote)).resolves.toEqual(OWNER);
    // The sign-in App's token is not the remote door's: refused.
    await expect(verify(signIn)).rejects.toMatchObject({ code: 'bad-token' });
    // P6: the applied policy's switches reach the listener as a function, asked at each list and call.
    expect(o.public).not.toHaveProperty('policy');
    const policy = () => ({ text: true, write: false, mcpDecides: false });
    expect(mcpPublicOptions(config(PUBLIC_DOOR), { forge }, onAuth, undefined, policy).public?.policy).toBe(policy);
    // A config that skipped the parser's rules still cannot start the listener on `proxy`.
    const proxy = { ...config(PUBLIC_DOOR), oauth: { ...config(PUBLIC_DOOR).oauth, mode: 'proxy' } } as ServiceConfig;
    expect(() => mcpPublicOptions(proxy, { forge }, onAuth)).toThrow(ServiceStartError);
  });

  it('remote MCP door: the listener is bound and logged; a public caller reaches the three read actions only', async () => {
    const lines: Record<string, unknown>[] = [];
    const log: ServiceLogger = { ...quiet, info: (event, fields) => void lines.push({ event, ...fields }) };
    svc = await start({ real: true, cfg: config(PUBLIC_DOOR), log });
    const publicUrl = svc.mcpPublicUrl ?? '';
    expect(publicUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/mcp$/);
    expect(publicUrl).not.toBe(svc.mcpUrl);
    expect(lines.find((l) => l.event === 'startup.mcp_public')).toEqual({
      event: 'startup.mcp_public',
      port: Number(new URL(publicUrl).port),
      url: 'https://factory.example.com/mcp',
      origins: 0,
    });
    // The metadata names the configured URL and GitHub; a loopback Host is refused (`bad-origin`).
    const get = (path: string, host: string) =>
      new Promise<{ status: number; body: string }>((resolve, reject) => {
        const req = httpRequest(`${new URL(publicUrl).origin}${path}`, { headers: { host } }, (res) => {
          let body = '';
          res.on('data', (c) => {
            body += c;
          });
          res.on('end', () => resolve({ status: res.statusCode ?? 0, body }));
        });
        req.on('error', reject);
        req.end();
      });
    const meta = await get('/.well-known/oauth-protected-resource/mcp', 'factory.example.com');
    expect(meta.status).toBe(200);
    expect(JSON.parse(meta.body)).toMatchObject({
      resource: 'https://factory.example.com/mcp',
      authorization_servers: ['https://github.com/login/oauth'],
    });
    expect((await get('/.well-known/oauth-protected-resource/mcp', new URL(publicUrl).host)).status).toBe(403);
    // The service's own layer: a `remote` caller reaches whoami, needsYou and status, nothing else.
    const ctx = svc.ctx;
    const remote = { door: 'mcp' as const, user: OWNER, remote: true as const };
    for (const action of ['config', 'request', 'kill', 'pause'] as const) {
      await expect(ctx.invoker.call(action, {} as never, remote), action).rejects.toMatchObject({
        code: 'forbidden',
        rule: 'remote-door',
      });
    }
    await expect(ctx.invoker.call('config', {}, { door: 'mcp', remote: true })).rejects.toMatchObject({
      rule: 'remote-door',
    });
    await expect(ctx.invoker.call('config', {}, { door: 'cli', user: OWNER, remote: true })).rejects.toMatchObject({
      rule: 'remote-door',
    });
    await expect(ctx.invoker.call('status', {}, remote)).resolves.toMatchObject({ kind: 'factory' });
    // Without `remote` the same caller is served as before.
    expect((await ctx.invoker.call('config', {}, { door: 'mcp', user: OWNER })).controlRepo).toEqual(REPO);
  });

  it('refuses to start when an action has no handler', async () => {
    await expect(start({ omit: ['needsYou'] })).rejects.toMatchObject({ name: 'ServiceStartError', code: 'routes' });
  });

  it('refuses to start when Postgres is unreachable', async () => {
    const cfg = config({ postgres: { url: 'postgresql://asf@localhost:1/asf?host=/nonexistent-socket-dir' } });
    await expect(
      startService(
        cfg,
        { forge, sandbox, harness: new FakeHarness(), routes: { seat: fakeSeatRoute }, apiToken: TOKEN },
        { parts: () => parts(), loop: { auto: false }, log: quiet },
      ),
    ).rejects.toBeInstanceOf(ServiceStartError);
  });

  it('stops: the API no longer answers', async () => {
    svc = await start();
    const url = svc.apiUrl;
    await svc.stop();
    await svc.stop();
    svc = null;
    await expect(fetch(`${url}/v1/config`, { method: 'POST' })).rejects.toThrow();
  });
});

// Decision 93 (review of #62): `run.maxLiveSteps` above 1 is refused before anything starts, with its
// reason, by `startService` and by the entry point. The entry point prints
// `start refused (<code>): <message>` with the code `main()` rejects with: `invalid`, from the
// service.yaml loader. No Postgres needed.
describe('decision 93: a run.maxLiveSteps of 2 refuses the start outside local mode or above the slot VMs', () => {
  const MESSAGE =
    'service config invalid: run.maxLiveSteps above 1 runs in local mode only, one Lima VM per slot (decision 93). Set it to 1 or delete the line';
  const NO_SLOT_VM =
    'service config invalid: run.maxLiveSteps is more than the slot VMs in vm and vm.slots: each step at once needs its own slot VM (decision 93). Create them with scripts/poc-setup.sh --slots <n>, or lower it';
  const base = {
    controlRepo: REPO,
    owner: OWNER,
    githubApp: { appId: 1, clientId: 'Iv1.test', privateKeyPath: '/nonexistent/app.pem' },
    postgres: { url: 'postgresql://asf@localhost/asf?host=/nonexistent-socket-dir' },
    vm: { sshTarget: 'asf-ctl@vm', sshKeyPath: '/nonexistent/key' },
    harnessBinaryPath: '/opt/asf/harness/2.1.7/claude',
    apiTokenPath: '/nonexistent/api-token',
  };

  it('startService: ServiceStartError `config`, naming the field and the reason', async () => {
    // The config is checked before any adapter is touched: an empty set proves it.
    const cloud = { ...parseServiceConfig(base), run: { maxLiveSteps: 2 } };
    const err = await startService(cloud, {} as unknown as ServiceAdapters).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ServiceStartError);
    expect(err).toMatchObject({ code: 'config', message: MESSAGE });
    const local = { ...parseServiceConfig({ ...base, deploy: { mode: 'local' } }), run: { maxLiveSteps: 2 } };
    const noSlot = await startService(local, {} as unknown as ServiceAdapters).catch((e: unknown) => e);
    expect(noSlot).toBeInstanceOf(ServiceStartError);
    expect(noSlot).toMatchObject({ code: 'config', message: NO_SLOT_VM });
  });

  it('main(): rejects with code `invalid` (printed `start refused (invalid): …`) and names the field', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'asf-d93-main-'));
    try {
      const p = join(dir, 'service.yaml');
      await writeFile(
        p,
        [
          'controlRepo: owner/my-app',
          'owner: { login: owner, id: 1001 }',
          'githubApp: { appId: 1, clientId: Iv1.test, privateKeyPath: /nonexistent/app.pem }',
          'identityApp: { clientId: Iv23liIDENTITY }',
          "postgres: { url: 'postgresql://asf@localhost/asf?host=/nonexistent-socket-dir' }",
          'vm: { sshTarget: asf-ctl@vm, sshKeyPath: /nonexistent/key }',
          'harnessBinaryPath: /opt/asf/harness/2.1.7/claude',
          'run:',
          '  maxLiveSteps: 2',
          '',
        ].join('\n'),
      );
      await chmod(p, 0o600);
      const err = await main(['--config', p]).catch((e: unknown) => e);
      expect(err).toMatchObject({ name: 'ServiceConfigError', code: 'invalid', fields: ['run.maxLiveSteps'] });
      expect((err as Error).message).toBe(MESSAGE);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

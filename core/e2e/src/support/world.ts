// One scenario's world (plan §15): the real `startService` with the real WP-11..14 modules and
// the real MCP door, on a fresh Postgres database, with FakeForge, FakeHarness and FakeSandbox
// (through `ScriptedSandbox`). The owner talks to it through the real API client (`createApiClient`,
// the CLI's own) or the real CLI bin (`cli.ts`), and through the Slack door (`slack.ts`).
import { randomBytes } from 'node:crypto';
import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  type ApiClient,
  createApiClient,
  type DraftBrief,
  LOCAL_FILES,
  type ReviewBrief,
  type StepReport,
  type Store,
} from '@asf/api';
import type { Clock, Telemetry } from '@asf/seams';
import type { FakeClaudeBehaviour, FakeClaudeScript } from '@asf/seams/fakes';
import { FakeForge, FakeHarness, FakeIdp, FakeSandbox, fakeSeatRoute } from '@asf/seams/fakes';
import {
  parseServiceConfig,
  type RunningService,
  type ServiceLogger,
  startService,
  telemetryFromEnv,
} from '@asf/service';
import { openStore } from '@asf/store';
import { type Database, freshDatabase } from './db.js';
import { corePackFiles, lockText, publishPack } from './pack.js';
import { APP, appFiles, type FactoryOptions, OWNER, PIN, REPO } from './repo.js';
import { ScriptedSandbox } from './sandbox.js';

export const API_TOKEN = `asf-e2e-${randomBytes(24).toString('base64url')}`;
/** The Slack door's own API token: the service tells doors apart by token, never by header. */
export const SLACK_API_TOKEN = `asf-e2e-slack-${randomBytes(24).toString('base64url')}`;
/** A GitHub user token FakeForge's `verifyUserSession` accepts for the owner. */
export const USER_TOKEN = `ghu_${randomBytes(18).toString('hex')}`;

export const BRIEF: DraftBrief = {
  route: 'direct',
  title: 'Add a --json flag to the export command',
  intent: 'The export command prints CSV only; add a --json flag that prints the same rows as JSON.',
  acceptance: ['`export --json` prints a JSON array', 'CSV output is unchanged'],
  questions: [],
};

export const PASSING_REVIEW: ReviewBrief = {
  verdict: 'pass',
  summary: 'The flag is added and tested.',
  acceptance: BRIEF.acceptance.map((criterion) => ({ criterion, met: 'yes', evidence: 'FAKE_CLAUDE.md' })),
  risks: [],
  focus: [],
};

/** v0.3: a triage brief on route `spec` or `program`, with the criterion every fake spec step keeps. */
export function routedBrief(route: 'spec' | 'program', criterion: string): DraftBrief {
  return {
    route,
    title: route === 'spec' ? 'Specify the export formats' : 'Plan the export rework',
    intent:
      route === 'spec'
        ? 'Exports need a written spec before they change: formats, flags and errors.'
        : 'Rework the export command in parts, one specified change each.',
    acceptance: [criterion],
    questions: [],
  };
}

/** A passing review of `criteria`. */
export function passingReview(criteria: readonly string[]): ReviewBrief {
  return {
    verdict: 'pass',
    summary: 'Every criterion is met.',
    acceptance: criteria.map((criterion) => ({ criterion, met: 'yes', evidence: 'FAKE_CLAUDE.md' })),
    risks: [],
    focus: [],
  };
}

export const REPORT: StepReport = {
  summary: 'Added the --json flag.',
  testsRun: [{ command: 'npm test', passed: true }],
};

export interface Outputs {
  triage?: unknown;
  build?: unknown;
  fix?: unknown;
  verify?: unknown;
  spec?: unknown;
  onboard?: unknown;
}

/** Operator log lines (JSON), kept to prove no secret reaches them. */
export function recordingLogger(): ServiceLogger & { lines: string[] } {
  const lines: string[] = [];
  const at = (level: string) => (event: string, fields?: Record<string, unknown>) => {
    lines.push(JSON.stringify({ level, event, ...fields }));
  };
  return { lines, info: at('info'), warn: at('warn'), error: at('error') };
}

export async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const a = s.address();
      const port = typeof a === 'object' && a ? a.port : 0;
      s.close(() => resolve(port));
    });
  });
}

export async function waitFor<T>(
  what: string,
  probe: () => Promise<T | null | undefined | false>,
  timeoutMs = 15_000,
): Promise<T> {
  const until = Date.now() + timeoutMs;
  for (;;) {
    const v = await probe();
    if (v) return v;
    if (Date.now() > until) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 50));
  }
}

/**
 * Real time plus an offset the scenario moves forward (v0.2: the session review's 2-minute rule,
 * a draft's expiry). Sleeps are real. With no `advance` it is the system clock.
 */
export class OffsetClock implements Clock {
  private offsetMs = 0;
  now(): Date {
    return new Date(Date.now() + this.offsetMs);
  }
  sleep(ms: number): Promise<void> {
    return new Promise((r) => setTimeout(r, ms));
  }
  advance(ms: number): void {
    this.offsetMs += ms;
  }
}

export interface WorldOptions extends FactoryOptions {
  /** Extra repo files at the initial commit. */
  files?: Record<string, string>;
  hostEnv?: Record<string, string>;
  /** Arranges the forge before the service starts (its start-up probe caches the CI check). */
  prepare?: (forge: FakeForge) => void | Promise<void>;
  /** v0.3: no pack repo and no `factory.lock` (the first start after v0.2). */
  noLock?: boolean;
  /** v0.3: extra files in the published core pack (e.g. `policies/<name>.yaml`, scenario am). */
  packFiles?: Record<string, string>;
  /** v0.3 §3.6: an `oauth` block naming a loopback fake IdP (the MCP door's owner sessions). */
  oauth?: boolean;
  /**
   * v0.4: the `OTEL_*` variables the service is started with (as `main` reads them), e.g. the
   * collector fake's endpoint. Absent: no endpoint, export off.
   */
  otelEnv?: Record<string, string>;
}

/** The identity App's client ID the fake IdP registers (never the factory App's `Iv1.e2e`). */
export const OAUTH_CLIENT_ID = 'Iv23li.e2e.identity';

export interface StartOverrides {
  sandbox?: ScriptedSandbox;
  hostEnv?: Record<string, string>;
  owner?: { login: string; id: number };
  store?: Store;
  /** New loopback ports (a crashed process may still hold the old ones in this test process). */
  freshPorts?: boolean;
  /** v0.4: the `OTEL_*` variables for this start (default the world's `otelEnv`). */
  otelEnv?: Record<string, string>;
}

export class World {
  readonly forge = new FakeForge({ owner: { ...OWNER } });
  readonly fakeSandbox = new FakeSandbox();
  sandbox = new ScriptedSandbox(this.fakeSandbox);
  readonly harness = new FakeHarness({ version: PIN });
  readonly log = recordingLogger();
  readonly clock = new OffsetClock();
  /** v0.3: the fake authorization server, with `oauth`. */
  idp: FakeIdp | null = null;
  readonly repo = REPO;
  readonly app = APP;
  svc!: RunningService;
  client!: ApiClient;
  /** v0.4: the trace exporter of the last start (`noopTelemetry` without `otelEnv`). */
  telemetry!: Telemetry;
  home!: string;
  private services: RunningService[] = [];
  private cleanups: (() => Promise<unknown>)[] = [];
  private preStops: (() => Promise<unknown>)[] = [];
  private outputs: Outputs = {};
  private ports!: { api: number };

  private constructor(
    readonly db: Database,
    private readonly opts: WorldOptions,
  ) {}

  static async create(tag: string, opts: WorldOptions = {}): Promise<World> {
    const w = new World(await freshDatabase(tag), opts);
    try {
      await w.init();
    } catch (e) {
      await w.close();
      throw e;
    }
    return w;
  }

  private async init(): Promise<void> {
    const lock = this.opts.noLock
      ? undefined
      : lockText(await publishPack(this.forge, { ...corePackFiles(), ...this.opts.packFiles }));
    await this.forge.addRepo(this.repo, {
      ...appFiles({ ...this.opts, ...(lock ? { lock } : {}) }),
      ...this.opts.files,
    });
    this.forge.addUser(USER_TOKEN, { ...OWNER });
    if (this.opts.oauth) {
      this.idp = await FakeIdp.forForge(this.forge, { clientId: OAUTH_CLIENT_ID, now: () => this.clock.now() });
    }
    await this.opts.prepare?.(this.forge);
    this.home = await mkdtemp(join(tmpdir(), 'asf-e2e-home-'));
    await mkdir(join(this.home, LOCAL_FILES.dir), { recursive: true, mode: 0o700 });
    await this.writePrivate(LOCAL_FILES.apiToken, `${API_TOKEN}\n`);
    await this.writePrivate(LOCAL_FILES.slackApiToken, `${SLACK_API_TOKEN}\n`);
    this.ports = { api: await freePort() };
    this.script('edit');
    await this.start();
  }

  async writePrivate(rel: string, text: string): Promise<string> {
    const p = join(this.home, rel);
    await writeFile(p, text, { mode: 0o600 });
    await chmod(p, 0o600);
    return p;
  }

  get store(): Store {
    return this.svc.ctx.store;
  }

  /**
   * Sets the fake agent's behaviour; outputs default to a valid brief, report and passing review.
   * v0.5: `raise` is behaviour `raise`'s tool input, call count and answers file (`support/raise.ts`).
   */
  script(behaviour: FakeClaudeBehaviour, outputs: Outputs = {}, key?: string, raise?: FakeClaudeScript['raise']): void {
    this.outputs = { triage: BRIEF, build: REPORT, verify: PASSING_REVIEW, ...outputs };
    this.harness.setScript({
      behaviour,
      outputs: this.outputs as Record<string, unknown>,
      ...(key ? { key } : {}),
      ...(raise ? { raise } : {}),
    });
  }

  /** Starts a service on this world's database (a restart when one ran before). */
  async start(o: StartOverrides = {}): Promise<RunningService> {
    if (o.sandbox) this.sandbox = o.sandbox;
    if (o.freshPorts) this.ports = { api: await freePort() };
    // v0.4 §3.1 step 9: the adapter by environment, exactly as `main` chooses it.
    const otlp = telemetryFromEnv(o.otelEnv ?? this.opts.otelEnv ?? {}, { environment: 'local' });
    this.telemetry = otlp.telemetry;
    const config = parseServiceConfig({
      controlRepo: this.repo,
      owner: o.owner ?? { ...OWNER },
      githubApp: { appId: 1, clientId: 'Iv1.e2e', privateKeyPath: '/nonexistent/app.pem' },
      postgres: { url: this.db.url },
      vm: { sshTarget: 'asf-ctl@vm', sshKeyPath: '/nonexistent/key' },
      // The API port is fixed up front (the CLI bin finds the service by it); the MCP door binds
      // an ephemeral port and the agent is told the bound address (v0.1 close-out).
      ports: { api: this.ports.api, mcp: 0 },
      harnessBinaryPath: `/opt/asf/harness/${PIN}/claude`,
      extraUsageOffConfirmedAt: '2026-11-30',
      apiTokenPath: join(this.home, LOCAL_FILES.apiToken),
      slackApiTokenPath: join(this.home, LOCAL_FILES.slackApiToken),
      workerId: 'asf-e2e',
      ...(this.idp ? { oauth: { issuer: this.idp.issuer, clientId: OAUTH_CLIENT_ID, mode: 'direct' } } : {}),
      telemetry: otlp.settings,
    });
    const svc = await startService(
      config,
      {
        forge: this.forge,
        sandbox: this.sandbox,
        harness: this.harness,
        route: fakeSeatRoute,
        telemetry: otlp.telemetry,
        clock: this.clock,
        hostEnv: o.hostEnv ?? this.opts.hostEnv ?? { PATH: '/usr/bin:/bin', HOME: this.home },
      },
      // The scenarios tick the loop by hand: the session lane polls on every tick.
      { loop: { auto: false }, sessionPollSeconds: 0, log: this.log, ...(o.store ? { store: o.store } : {}) },
    );
    this.services.push(svc);
    this.svc = svc;
    this.client = createApiClient({ baseUrl: svc.apiUrl, apiToken: API_TOKEN, door: { kind: 'cli' } });
    return svc;
  }

  /** A store this world opens itself (closed at the end), e.g. for a service that will "crash". */
  async openStore(): Promise<Store> {
    const s = await openStore({ databaseUrl: this.db.url });
    this.cleanups.push(() => s.close().catch(() => undefined));
    return s;
  }

  /** One loop iteration: core, intake, run, session, publish, review. */
  tick(): Promise<void> {
    return this.svc.tick();
  }

  /** The owner's `factory request`, then one tick: triage runs. */
  async request(text = 'Add a --json flag to the export command'): Promise<string> {
    const { key } = await this.client.request({ app: this.app, text });
    await this.tick();
    return key;
  }

  async item(key: string) {
    const s = await this.client.status({ key });
    if (s.kind !== 'item') throw new Error('status answered without the item');
    return s;
  }

  /** The owner's `factory accept`: the brief as shown, its hash, the typed key and a user token. */
  async accept(key: string, userToken = USER_TOKEN) {
    const s = await this.item(key);
    if (!s.brief) throw new Error(`${key} has no brief`);
    return this.client.accept({ key, confirmKey: key, version: s.brief.version, sha256: s.brief.sha256, userToken });
  }

  /** request → triage → accept: a queued run. */
  async accepted(text?: string): Promise<{ key: string; runId: string }> {
    const key = await this.request(text);
    const r = await this.accept(key);
    return { key, runId: r.runId };
  }

  /**
   * Several queued runs at once: every request is triaged before the first accept, so no run
   * starts (a tick after an accept would build it).
   */
  async acceptedMany(texts: string[]): Promise<{ key: string; runId: string }[]> {
    const keys: string[] = [];
    for (const t of texts) keys.push(await this.request(t));
    const out: { key: string; runId: string }[] = [];
    for (const key of keys) out.push({ key, runId: (await this.accept(key)).runId });
    return out;
  }

  /** The run's pull request as the forge has it. */
  async pr(key: string) {
    const s = await this.item(key);
    const n = s.run?.prNumber;
    if (!n) throw new Error(`${key} has no pull request`);
    return this.forge.getPR(this.repo, n);
  }

  /** CI reports on the run's current head. */
  async ci(key: string, status: 'success' | 'failure' | 'pending', name = 'ci'): Promise<string> {
    const pr = await this.pr(key);
    this.forge.setCheck(this.repo, pr.headSha, name, status);
    return pr.headSha;
  }

  /** The owner reviews the run's PR on its current head. */
  async review(key: string, state: 'approved' | 'changes_requested', body = '', authorId: number = OWNER.id) {
    const pr = await this.pr(key);
    return this.forge.addReview(this.repo, pr.number, { authorId, state, commitSha: pr.headSha, body });
  }

  /** Every log row of the database, oldest first. */
  async events(): Promise<{ event: string; data: unknown; reason: string | null; actor: string }[]> {
    return (await this.store.listLog({ limit: 1000 })).map((e) => ({
      event: e.event,
      data: e.data,
      reason: e.reason,
      actor: e.actor,
    }));
  }

  /** Branch names in the forge's origin repo. */
  async branches(): Promise<string[]> {
    return (await this.forge.listBranches(this.repo)).map((b) => b.name).sort();
  }

  onClose(fn: () => Promise<unknown>): void {
    this.cleanups.push(fn);
  }

  /** Run first at `close`, together, before any service stops (e.g. a "crashed" service's code unwinding). */
  beforeStop(fn: () => Promise<unknown>): void {
    this.preStops.push(fn);
  }

  async close(): Promise<void> {
    await Promise.all(this.preStops.splice(0).map((f) => f().catch(() => undefined)));
    // A scenario that failed mid-step leaves a tick waiting on it: end every live step first.
    if (this.svc) await this.svc.ctx.control.pause('teardown', true, 'service').catch(() => undefined);
    for (const s of this.services.reverse()) await s.stop().catch(() => undefined);
    for (const c of this.cleanups.reverse()) await c().catch(() => undefined);
    await this.fakeSandbox.cleanup().catch(() => undefined);
    this.harness.cleanup();
    await this.forge.cleanup().catch(() => undefined);
    await this.idp?.close().catch(() => undefined);
    if (this.home) await rm(this.home, { recursive: true, force: true });
    await this.db.drop().catch(() => undefined);
  }
}

/** The reason on an item's move to `failed` (a triage failure has no run to carry it). */
export async function itemFailReason(w: World, key: string): Promise<string | null> {
  const id = (await w.store.getWorkItemByKey(key))?.id;
  const rows = await w.store.listLog({ workItemId: id, limit: 1000 });
  const failed = rows.filter((e) => e.event === 'item.transition' && (e.data as { to: string }).to === 'failed');
  return failed.at(-1)?.reason ?? null;
}

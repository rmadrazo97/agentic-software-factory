// One scenario's world (plan §15): the real `startService` with the real WP-11..14 modules and
// the real MCP door, on a fresh Postgres database, with FakeForge, FakeHarness and FakeSandbox
// (through `ScriptedSandbox`). v0.6 (plan-v0.6 §9): every step behind the reference proxy
// (`NodeProxy`), in the microVM as the shipped seat box guards it (`seatBoxParts`), with candidate
// A's four tools on the MCP door; the harness runs co-located in the microVM by default, or in the
// real seat runner (`seatRunner: true`). The owner talks to it through the real API client (`createApiClient`,
// the CLI's own) or the real CLI bin (`cli.ts`), and through the Slack door (`slack.ts`).
import { randomBytes } from 'node:crypto';
import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { connect, createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  type ApiClient,
  createApiClient,
  type DraftBrief,
  LOCAL_FILES,
  MCP_PUBLIC_ISSUER,
  type Repo,
  type ReviewBrief,
  type StepReport,
  type Store,
} from '@asf/api';
import { NodeProxy, type NodeProxyOptions } from '@asf/proxy/testing';
import type { Clock, HarnessHost, Telemetry } from '@asf/seams';
import type { FakeClaudeBehaviour, FakeClaudeScript } from '@asf/seams/fakes';
import { FakeForge, FakeHarness, FakeIdp, FakeSandbox, FakeTracker, fakeSeatRoute } from '@asf/seams/fakes';
import {
  BUDGET_SWEEP_EVERY_MS,
  budgetFor,
  type Healthz,
  localModeParts,
  modelRoutesFor,
  parseServiceConfig,
  type RunningService,
  type ServiceAdapters,
  type ServiceLogger,
  type StartOptions,
  seatBoxParts,
  startService,
  telemetryFromEnv,
} from '@asf/service';
import { openStore } from '@asf/store';
import { type Database, freshDatabase } from './db.js';
import {
  ColocatedSandboxHost,
  digestsFor,
  type E2eModelAccount,
  fileDigest,
  keyOf,
  MODEL_HOSTS,
  MODEL_IP,
  modelAccount,
  OPENROUTER_ANSWERS_AS,
  OPENROUTER_SECRET_REF,
  openRouterDeploy,
  SECRET_REF,
} from './key-route.js';
import { FakeModelApi } from './model-api.js';
import { corePackFiles, lockText, publishNewProductPack, publishPack, publishSecurityPack } from './pack.js';
import { IDENTITY_CLIENT_ID, PUBLIC_ORIGIN, REMOTE_CLIENT_ID, RemoteDoorIdp } from './remote-mcp.js';
import { APP, appFiles, E2E_ROUTE, type E2eRoute, type FactoryOptions, OWNER, PIN, REPO } from './repo.js';
import { ScriptedSandbox } from './sandbox.js';
import { ColocatedSeatHost, SEAT, SEAT_PORT, type SeatRunnerRig, userModeSeatRunner } from './seat.js';

/** v0.6: the package mirror of every scenario's deployment (the fake mirror of (bg) answers for it). */
export const MIRROR_HOST = 'registry.npmjs.org';

/** v0.6: the scenarios' deployment (paths and pins only; the proxy, microVM and seat box are fakes). */
export const E2E_DEPLOY = {
  sandbox: {
    adapter: 'e2b' as const,
    e2bUrl: 'http://127.0.0.1:1',
    templateId: 'asf-e2e',
    templateDigest: 'build-e2e',
    maxConcurrent: 1,
    mirrors: [MIRROR_HOST],
  },
  proxy: {
    envoyBin: '/nonexistent/envoy',
    envoyDigest: `sha256:${'0'.repeat(64)}`,
    listenHost: '127.0.0.1',
    seatPort: SEAT_PORT,
    envoyUser: { uid: 65534, gid: 65534 },
    runRoot: '/nonexistent/envoy-runs',
  },
  seatBox: { sshTarget: 'asf-seat@vm', sshKeyPath: '/nonexistent/seat-key' },
};

/** v0.7: a key-route deployment builds no seat box (inv-64); the rest is the same as E2E_DEPLOY. */
export function keyRouteDeploy(o: {
  route: Exclude<E2eRoute, 'seat'>;
  keyFile: string;
  /** Route openrouter: the `anthropic-api` key file a key-route deployment also names. */
  anthropicKeyFile?: string;
  digest: string;
  usage: boolean;
  account?: Partial<E2eModelAccount>;
}) {
  const { seatBox: _seatBox, ...rest } = E2E_DEPLOY;
  const provider = o.route === 'openrouter' ? 'openrouter' : 'anthropic';
  return {
    ...rest,
    modelKey: { file: o.anthropicKeyFile ?? o.keyFile, secretRef: SECRET_REF },
    // Review fix W1: route openrouter reads its own key file, under its own name.
    ...(o.route === 'openrouter' ? { openrouterKey: { file: o.keyFile, secretRef: OPENROUTER_SECRET_REF } } : {}),
    modelAccount: modelAccount(o.account),
    harness: digestsFor(o.digest),
    ...(o.usage ? { meter: { usage: { [provider]: true } } } : {}),
    ...(o.route === 'openrouter' ? { openrouter: openRouterDeploy() } : {}),
  };
}

export const API_TOKEN = `asf-e2e-${randomBytes(24).toString('base64url')}`;
/** The Slack door's own API token: the service tells doors apart by token, never by header. */
export const SLACK_API_TOKEN = `asf-e2e-slack-${randomBytes(24).toString('base64url')}`;
/** v1.x fix-cht-shd: the team chat door's own token (read by the service only while `chat` is set). */
export const SLACK_TEAM_API_TOKEN = `asf-e2e-slack-team-${randomBytes(24).toString('base64url')}`;
/** GH-115 part 2: the console server's own token. */
export const CONSOLE_API_TOKEN = `asf-e2e-console-${randomBytes(24).toString('base64url')}`;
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

/**
 * A free loopback port for a service under test. Port 0 hands out ephemeral ports (32768+), so
 * a port probed free here can be taken by another worker's outbound socket before the service
 * binds it (EADDRINUSE). Each Vitest worker instead walks its own slice of 20000-31999, below the
 * ephemeral range, and checks that the port binds; port 0 is the fallback.
 */
let portCursor = 0;
export async function freePort(): Promise<number> {
  const pool = Number(process.env.VITEST_POOL_ID ?? '0') || 0;
  const base = 20000 + (pool % 24) * 500;
  for (let i = 0; i < 500; i++) {
    const port = base + (portCursor++ % 500);
    if (await bindable(port)) return port;
  }
  return probe(0);
}

async function bindable(port: number): Promise<boolean> {
  try {
    return (await probe(port)) === port;
  } catch {
    return false;
  }
}

function probe(port: number): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = createServer();
    s.once('error', reject);
    s.listen(port, '127.0.0.1', () => {
      const a = s.address();
      const got = typeof a === 'object' && a ? a.port : 0;
      s.close(() => resolve(got));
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

const UTC_DAY_MS = 86_400_000;
/** `sameUtcDayMs`'s margin: more than a scenario's own run time. */
const SAME_DAY_MARGIN_MS = 5 * 60 * 1000;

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
   * Remote MCP door (spec 3.1): an `mcp.public` block (GitHub as `oauth.issuer`, the sign-in App,
   * the remote door App) and a loopback fake of GitHub for the remote door App, whose issuer the
   * public listener's metadata names (`StartOptions.mcpPublicIssuer`). Not with `oauth`.
   */
  remoteMcp?: boolean;
  /**
   * v0.4: the `OTEL_*` variables the service is started with (as `main` reads them), e.g. the
   * collector fake's endpoint. Absent: no endpoint, export off.
   */
  otelEnv?: Record<string, string>;
  /** v0.6: the reference proxy's resolver and dialer (default: every name unresolvable). */
  proxy?: Pick<NodeProxyOptions, 'resolve' | 'dial' | 'upstreamTls'>;
  /** v0.6: the harness in the real seat runner (user mode), not co-located in the microVM (scenario bf). */
  seatRunner?: boolean;
  /** v0.6: the fake harness's `HOME` (the seat box's login lives there in scenario bf). */
  harnessHome?: string;
  /** v0.7: usage mode for the route's provider (`deploy.meter.usage`, after spike T-1); default count mode. */
  usage?: boolean;
  /** v0.7: what the deployment records of the provider console (3.4). */
  account?: Partial<E2eModelAccount>;
  /** v0.7: the key file's content (default the route's canary key). */
  keyText?: string;
  /**
   * v0.8 (3.2): the tracker door (`deploy.tracker` on `FakeTracker`); `request` creates the tracker
   * item. On by default (V8-14, inv-70: items live in the tracker); `false` is an install without
   * one, where `request` refuses (`no-tracker`).
   */
  tracker?: boolean;
  /** v0.8: more `deploy` fields (e.g. `dump`, `pages`, `organisation`), beside the route's. */
  deployExtra?: Record<string, unknown>;
  /** v1.x fix-cht-shd: leave the team chat door's API token file out (its X-4 refusal). */
  noTeamToken?: boolean;
  /**
   * The furthest (ms) the scenario moves the world clock forward while it still reads a count of
   * "today (UTC)" over database stamps (the daily run cap). The service takes the day from the
   * world clock, but Postgres stamps rows with real time (`now()`), so a forward offset that
   * carries the world clock past a UTC midnight the database has not reached yet makes every row
   * "yesterday" (scenario v read `dailyRuns.used` 0 when run just before 00:00 UTC). When the
   * offset could cross the next midnight, the world clock starts that far (plus a margin) behind
   * real time, so the service's day never runs ahead of the database's.
   */
  sameUtcDayMs?: number;
  /**
   * Decision 80: `deploy.mode: local` on the seat route: the shipped `localModeParts` over the
   * scripted VM (it delivers what the Lima VM does: `poc-vm`, open egress), no E2B, Envoy or seat box.
   */
  local?: boolean;
  /**
   * v0.8 (correctness review 1, R8 §1): the account that holds the app/control repo and the tracker
   * repo (default the owner's login), e.g. a client organisation named in `deployExtra.organisation`.
   */
  repoOwner?: string;
  /**
   * v0.8 agentic defence (VS-6): the defence adapters beside the store's own ports (the seams
   * fakes: scanner, advisory source, registry), as `ServiceAdapters.defence`.
   */
  defence?: ServiceAdapters['defence'];
  /**
   * v0.8 agentic defence: a log-watch hook source (`deploy.hooks`, token auth) and its registry
   * secret, written as a 0600 file before the start; the route binds a free loopback port.
   */
  hookToken?: string;
  /** Start options of the first start (e.g. the ops tick's recording fetch). */
  startOptions?: Partial<StartOptions>;
}

/** The scenarios' log-watch source (`POST /v1/hooks/logs`) and its registry secret name. */
export const HOOK_SOURCE = 'logs';
export const HOOK_SECRET = 'hook-logs';

/** v0.8: the scenarios' tracker repo (private, in the owner's account) and its door settings. */
export const TRACKER_REPO = { owner: OWNER.login, name: 'tracker' } as const;
export const TRACKER_DEPLOY = {
  adapter: 'github-issues',
  repo: TRACKER_REPO,
  label: 'factory',
  keyPrefix: 'GH',
} as const;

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
  /** v0.6: start options beside the world's own (e.g. the reaper's timer). */
  options?: Partial<StartOptions>;
}

export class World {
  readonly forge = new FakeForge({ owner: { ...OWNER } });
  /** v0.8: the tracker (used unless the world has `tracker: false`). */
  readonly tracker = new FakeTracker({ keyPrefix: 'GH' });
  readonly fakeSandbox: FakeSandbox;
  sandbox: ScriptedSandbox;
  readonly harness: FakeHarness;
  /** v0.6: one reference proxy for every start (a restarted service finds the orphans it left, bh). */
  proxy!: NodeProxy;
  /** v0.6: the `seat-box` host of the last start (v0.7: the `sandbox` host on a key route and in local mode). */
  seatHost!: HarnessHost;
  /** v0.7: the route this world's model map selects. */
  readonly route: E2eRoute;
  /** v0.7: the fake model API behind the proxy (key routes only). */
  modelApi: FakeModelApi | null = null;
  /** v0.7: the world clock's time of the last budget sweep `tick` ran. */
  private lastSweep = Date.now();
  /** v0.7: the key file the deployment names (key routes only). */
  keyFile = '';
  /** Route openrouter: the anthropic-api key file beside its own (review fix W1). */
  anthropicKeyFile = '';
  /** v0.8 agentic defence: the hook source's token file (with `hookToken`). */
  hookTokenFile = '';

  /** v0.6: the real seat runner, with `seatRunner`. */
  seatRunner: SeatRunnerRig | null = null;
  readonly log = recordingLogger();
  readonly clock = new OffsetClock();
  /** v0.3: the fake authorization server, with `oauth`. */
  idp: FakeIdp | null = null;
  /** Remote MCP door: GitHub for the remote door App, with `remoteMcp`. */
  remoteIdp: RemoteDoorIdp | null = null;
  readonly repo: Repo;
  /** v0.8: the tracker repo (private, in `repoOwner`'s account). */
  readonly trackerRepo: Repo;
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
  ) {
    // Decision 80: in local mode the VM fake delivers what the Lima VM does (`poc-vm`, open egress).
    this.fakeSandbox = new FakeSandbox(opts.local ? { delivers: { isolation: 'poc-vm', egress: 'open' } } : {});
    this.sandbox = new ScriptedSandbox(this.fakeSandbox);
    this.harness = new FakeHarness({ version: PIN, ...(opts.harnessHome ? { home: opts.harnessHome } : {}) });
    this.route = opts.route ?? E2E_ROUTE;
    if (opts.local && this.route !== 'seat') throw new Error('local mode runs the seat route only (decision 69)');
    if (opts.sameUtcDayMs !== undefined) {
      const lead = opts.sameUtcDayMs + SAME_DAY_MARGIN_MS;
      if (UTC_DAY_MS - (Date.now() % UTC_DAY_MS) <= lead) this.clock.advance(-lead);
      this.lastSweep = this.clock.now().getTime();
    }
    const account = opts.repoOwner ?? OWNER.login;
    this.repo = account === REPO.owner ? REPO : { owner: account, name: REPO.name };
    this.trackerRepo = account === TRACKER_REPO.owner ? TRACKER_REPO : { owner: account, name: TRACKER_REPO.name };
  }

  /** The model rule's route name on a key route; null on `seat`. */
  get keyRoute(): Exclude<E2eRoute, 'seat'> | null {
    return this.route === 'seat' ? null : this.route;
  }

  /**
   * The reference proxy. On a key route its resolver maps the route's model host (and nothing else
   * it was not given) to a documentation address its dialer sends to the fake API on loopback, it
   * ends TLS with a per-run CA (the harness trusts only that), and the MCP door rule forwards to the
   * door's fixed port. No socket ever goes to a real model host.
   */
  private makeProxy(): NodeProxy {
    const o = this.opts.proxy ?? {};
    const key = this.keyRoute;
    if (!key) return new NodeProxy({ resolve: async () => [], ...o });
    const modelHost = MODEL_HOSTS[key];
    const options: NodeProxyOptions = {
      ...o,
      resolve: async (host: string) => (host === modelHost ? [MODEL_IP] : (o.resolve ?? (async () => []))(host)),
      dial: (address: string, port: number) =>
        address === MODEL_IP
          ? connect({ host: '127.0.0.1', port: this.modelApi?.port ?? 1 })
          : o.dial
            ? o.dial(address, port)
            : connect({ host: '127.0.0.1', port: 1 }),
      endedTls: 'per-run',
      upstreamTls: false,
      // Where the proxy's MCP door rule forwards: the door on loopback, at the plan's door port.
      mcpUpstream: { address: '127.0.0.1' },
    };
    return new NodeProxy(options);
  }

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
      : lockText(
          await publishPack(this.forge, { ...corePackFiles(), ...this.opts.packFiles }),
          this.opts.securityPack ? await publishSecurityPack(this.forge) : undefined,
          // v1.x NPR: the new-product pack, pinned beside core.
          this.opts.newProductPack ? await publishNewProductPack(this.forge) : undefined,
        );
    await this.forge.addRepo(this.repo, {
      ...appFiles({ ...this.opts, ...(lock ? { lock } : {}) }),
      ...this.opts.files,
    });
    // The owner reads their own control repo, as GitHub answers for it.
    this.forge.allowRead(this.repo, OWNER);
    // v0.8 security review 2: the tracker repo exists and is private (the service reads its visibility).
    if (this.opts.tracker !== false)
      await this.forge.addRepo(this.trackerRepo, { 'README.md': 'tracker\n' }, { private: true });
    this.forge.addUser(USER_TOKEN, { ...OWNER });
    if (this.opts.oauth) {
      this.idp = await FakeIdp.forForge(this.forge, { clientId: OAUTH_CLIENT_ID, now: () => this.clock.now() });
    }
    if (this.opts.remoteMcp) {
      if (this.opts.oauth) throw new Error('remoteMcp names GitHub as oauth.issuer: not with oauth');
      this.remoteIdp = await RemoteDoorIdp.start(this.forge, () => this.clock.now());
    }
    await this.opts.prepare?.(this.forge);
    this.home = await mkdtemp(join(tmpdir(), 'asf-e2e-home-'));
    await mkdir(join(this.home, LOCAL_FILES.dir), { recursive: true, mode: 0o700 });
    await this.writePrivate(LOCAL_FILES.apiToken, `${API_TOKEN}\n`);
    await this.writePrivate(LOCAL_FILES.slackApiToken, `${SLACK_API_TOKEN}\n`);
    if (!this.opts.noTeamToken) await this.writePrivate(LOCAL_FILES.slackTeamApiToken, `${SLACK_TEAM_API_TOKEN}\n`);
    this.ports = { api: await freePort() };
    const key = this.keyRoute;
    if (key) {
      this.modelApi = new FakeModelApi({
        kind: key === 'openrouter' ? 'openrouter' : 'anthropic',
        key: keyOf(key),
        answersAs: OPENROUTER_ANSWERS_AS,
      });
      await this.modelApi.start();
      // Review fix W1: one key per file; route openrouter's is its own.
      if (key === 'openrouter') {
        this.anthropicKeyFile = await this.writePrivate('model-key', `${keyOf('anthropic-api')}\n`);
        this.keyFile = await this.writePrivate('openrouter-key', `${this.opts.keyText ?? keyOf(key)}\n`);
      } else this.keyFile = await this.writePrivate('model-key', `${this.opts.keyText ?? keyOf(key)}\n`);
    }
    if (this.opts.hookToken !== undefined)
      this.hookTokenFile = await this.writePrivate('hook-token', this.opts.hookToken);
    this.proxy = this.makeProxy();
    if (this.opts.seatRunner) this.seatRunner = await userModeSeatRunner(this.harness.binPath);
    this.script('edit');
    await this.start(this.opts.startOptions ? { options: this.opts.startOptions } : {});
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
  script(
    behaviour: FakeClaudeBehaviour,
    outputs: Outputs = {},
    key?: string,
    raise?: FakeClaudeScript['raise'],
    tools?: FakeClaudeScript['tools'],
    /** v0.7: `loop` (behaviour `model-loop`) and `cost` (the harness-reported dollars). */
    extra: Pick<FakeClaudeScript, 'loop' | 'cost'> = {},
  ): void {
    this.outputs = { triage: BRIEF, build: REPORT, verify: PASSING_REVIEW, ...outputs };
    this.harness.setScript({
      behaviour,
      outputs: this.outputs as Record<string, unknown>,
      ...(key ? { key } : {}),
      ...(raise ? { raise } : {}),
      ...(tools ? { tools } : {}),
      ...extra,
    });
  }

  /** v0.7: the fake agent calls the model in its build or fix step (`model-loop`), as `claude` does. */
  modelLoop(loop: NonNullable<FakeClaudeScript['loop']>, cost?: number): void {
    this.script('model-loop', {}, undefined, undefined, undefined, { loop, ...(cost !== undefined ? { cost } : {}) });
  }

  /** v0.6: a waiting run to its merge: CI green, verify, the owner's approval on the head. */
  async mergeOnApproval(key: string): Promise<void> {
    await this.ci(key, 'success');
    await this.tick();
    await this.review(key, 'approved');
    await this.tick();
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
      slackTeamApiTokenPath: join(this.home, LOCAL_FILES.slackTeamApiToken),
      workerId: 'asf-e2e',
      ...(this.idp ? { oauth: { issuer: this.idp.issuer, clientId: OAUTH_CLIENT_ID, mode: 'direct' } } : {}),
      ...(this.remoteIdp
        ? {
            identityApp: { clientId: IDENTITY_CLIENT_ID, kind: 'github-app' },
            oauth: { issuer: MCP_PUBLIC_ISSUER, clientId: IDENTITY_CLIENT_ID, mode: 'direct' },
            // Port 0: the listener binds a free port; the tunnel stand-in is told the bound one.
            mcp: { public: { url: PUBLIC_ORIGIN, clientId: REMOTE_CLIENT_ID, port: 0 } },
          }
        : {}),
      telemetry: otlp.settings,
      deploy: await this.deploy(),
    });
    const common = {
      forge: this.forge,
      ...(this.opts.tracker !== false ? { tracker: this.tracker } : {}),
      harness: this.harness,
      telemetry: otlp.telemetry,
      clock: this.clock,
      hostEnv: o.hostEnv ?? this.opts.hostEnv ?? { PATH: '/usr/bin:/bin', HOME: this.home },
      proxy: this.proxy,
      consoleApiToken: CONSOLE_API_TOKEN,
      ...(this.opts.defence ? { defence: this.opts.defence } : {}),
    };
    let adapters: ServiceAdapters;
    if (this.opts.local) {
      // Decision 80: the shipped local parts (open-local proxy, the in-VM `sandbox` host, draft
      // decision 85) and the shipped route map (local mode's seat route).
      const local = localModeParts({ vm: this.sandbox });
      const host = local.harnessHosts.sandbox;
      if (!host) throw new Error('local mode wired no sandbox host');
      this.seatHost = host;
      adapters = { ...common, ...local, routes: modelRoutesFor(config.deploy).routes };
    } else if (this.keyRoute) {
      // v0.7: the shipped route map and budget over this deployment; the harness in the raw microVM
      // (no seat box, inv-64), the step's `sandbox` host colocated there.
      this.seatHost = new ColocatedSandboxHost(this.sandbox, this.harness.binPath);
      adapters = {
        ...common,
        sandbox: this.sandbox,
        routes: modelRoutesFor(config.deploy).routes,
        budget: budgetFor().budget,
        harnessHosts: { sandbox: this.seatHost },
      };
    } else {
      // v0.6: the shipped seat box over the scripted microVM; its guarded sandbox is the service's.
      const seat = seatBoxParts({
        microVm: this.sandbox,
        seatRunner: this.seatRunner?.channel ?? { prefix: ['/bin/false'] },
        seat: SEAT,
        harnessBinary: this.harness.binPath,
      });
      this.seatHost = this.seatRunner ? seat.host : new ColocatedSeatHost(this.sandbox);
      adapters = {
        ...common,
        sandbox: seat.sandbox,
        routes: { seat: fakeSeatRoute },
        harnessHosts: { 'seat-box': this.seatHost },
        seatTools: seat,
      };
    }
    const svc = await startService(
      config,
      adapters,
      // The scenarios tick the loop by hand: the session lane polls on every tick.
      {
        loop: { auto: false },
        sessionPollSeconds: 0,
        log: this.log,
        ...(o.store ? { store: o.store } : {}),
        ...(this.remoteIdp ? { mcpPublicIssuer: this.remoteIdp.issuer } : {}),
        ...o.options,
        // v0.8 agentic defence: the hooks route on a free port, the watch ticked by hand.
        defence: { hooksPort: 0, auto: false, ...o.options?.defence },
      },
    );
    this.services.push(svc);
    this.svc = svc;
    this.client = createApiClient({ baseUrl: svc.apiUrl, apiToken: API_TOKEN, door: { kind: 'cli' } });
    return svc;
  }

  /**
   * signin 0.2: the owner's CLI with their GitHub sign-in (`USER_TOKEN`, the fake forge's owner): the
   * service refuses a decision (adjust, cancel, answer, takeover) on the CLI's API token alone.
   */
  personClient() {
    if (!this.svc) throw new Error('no service');
    return createApiClient({
      baseUrl: this.svc.apiUrl,
      apiToken: API_TOKEN,
      door: { kind: 'cli' },
      userToken: USER_TOKEN,
    });
  }

  /** The deployment block: v0.6's seat deployment, or a key route's (v0.7). */
  async deploy() {
    const tracker = { ...TRACKER_DEPLOY, repo: this.trackerRepo };
    const v08 = {
      ...(this.opts.tracker !== false ? { tracker } : {}),
      ...(this.hookTokenFile ? this.hooksDeploy() : {}),
      ...this.opts.deployExtra,
    };
    // Decision 80: the smallest local block (mode, no client work, the owner's tracker) and the extras.
    if (this.opts.local) return { mode: 'local', clientWork: false, ...v08 };
    const key = this.keyRoute;
    if (!key) return { ...E2E_DEPLOY, ...v08 };
    const routeDeploy = keyRouteDeploy({
      route: key,
      keyFile: this.keyFile,
      ...(this.anthropicKeyFile ? { anthropicKeyFile: this.anthropicKeyFile } : {}),
      digest: await fileDigest(this.harness.binPath),
      usage: this.opts.usage === true || key === 'openrouter',
      ...(this.opts.account ? { account: this.opts.account } : {}),
    });
    return { ...routeDeploy, ...v08 };
  }

  /** v0.8 agentic defence: `deploy.hooks` with one token-auth log-watch source, and its secret. */
  private hooksDeploy() {
    return {
      credentials: [
        {
          name: HOOK_SECRET,
          kind: 'hook-secret',
          file: this.hookTokenFile,
          owner: 'platform',
          rotatesOn: 'on-departure',
          production: false,
        },
      ],
      hooks: {
        // A placeholder port: the start binds a free one (`defence.hooksPort: 0`).
        listen: { host: '127.0.0.1', port: 8790 },
        sources: [
          { name: HOOK_SOURCE, kind: 'alert', auth: 'token', secret: HOOK_SECRET, app: this.app, lane: 'log-watch' },
        ],
      },
    };
  }

  /** v0.8 agentic defence: one POST to the hooks route as the client's tool sends it. */
  async postAlert(
    body: unknown,
    o: { token?: string; source?: string; method?: string; raw?: string } = {},
  ): Promise<number> {
    const url = this.svc.defence.hooksUrl;
    if (!url) throw new Error('the hooks route is not bound');
    const r = await fetch(`${url}/v1/hooks/${o.source ?? HOOK_SOURCE}`, {
      method: o.method ?? 'POST',
      headers: { authorization: `Bearer ${o.token ?? this.opts.hookToken ?? ''}`, 'content-type': 'application/json' },
      ...((o.method ?? 'POST') === 'GET' ? {} : { body: o.raw ?? JSON.stringify(body) }),
    });
    await r.body?.cancel().catch(() => undefined);
    return r.status;
  }

  /** v0.7: the budget sweep now (the timer's job; scenarios tick by hand). */
  async sweep(): Promise<void> {
    this.lastSweep = this.clock.now().getTime();
    await this.svc.ctx.budget.sweep(this.clock.now());
  }

  /** A store this world opens itself (closed at the end), e.g. for a service that will "crash". */
  async openStore(): Promise<Store> {
    const s = await openStore({ databaseUrl: this.db.url });
    this.cleanups.push(() => s.close().catch(() => undefined));
    return s;
  }

  /** One loop iteration: core, intake, run, session, publish, review. */
  async tick(): Promise<void> {
    // v0.7: the budget's own timer sweeps every five minutes apart from the loop; a scenario that
    // moves the clock past that gets the sweep it would have had (the month is reloaded, fail closed).
    if (this.keyRoute) {
      const now = this.clock.now().getTime();
      if (now - this.lastSweep >= BUDGET_SWEEP_EVERY_MS) {
        this.lastSweep = now;
        await this.svc.ctx.budget.sweep(this.clock.now());
      }
    }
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

  /** v0.8 (3.1): `GET /healthz` as a door calls it (its token, loopback). */
  async healthz(): Promise<Healthz> {
    const r = await fetch(`${this.svc.apiUrl}/healthz`, { headers: { authorization: `Bearer ${API_TOKEN}` } });
    if (r.status !== 200) throw new Error(`healthz answered ${r.status}`);
    return (await r.json()) as Healthz;
  }

  /** v0.8: the tracker's clock moved up to the world's (its completions and reopenings land now). */
  syncTracker(): void {
    const behind = Math.floor((this.clock.now().getTime() - this.tracker.now().getTime()) / 1000);
    if (behind > 0) this.tracker.advance(behind);
  }

  /** v0.8 (3.5, call 4): the stored actor of the owner's calls through `door` (opaque, never the forge ID). */
  async ownerActor(door: 'cli' | 'slack' | 'mcp'): Promise<string> {
    return `person:${(await this.store.personId(OWNER.id)).id}@${door}`;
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
    if (this.proxy) for (const h of await this.proxy.list()) await this.proxy.stop(h).catch(() => undefined);
    await this.seatRunner?.cleanup().catch(() => undefined);
    this.harness.cleanup();
    await this.forge.cleanup().catch(() => undefined);
    await this.idp?.close().catch(() => undefined);
    await this.remoteIdp?.close().catch(() => undefined);
    await this.modelApi?.close().catch(() => undefined);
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

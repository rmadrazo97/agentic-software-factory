// Test support for the run module (WP-12): a fresh Postgres database per test file (the real
// store on dev-pg), the seams fakes for sandbox, harness and forge, stub Publisher and Gates
// (WP-13, WP-14), and a recording Http. Test code only.

import { randomBytes } from 'node:crypto';
import { mkdtemp, readdir, readlink, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import type { Readable } from 'node:stream';
import type { DeployConfig } from '@asf/api';
import {
  ACTIONS,
  type ActionInput,
  type ActionOutput,
  type Actor,
  briefSha256,
  type DraftBrief,
  type EffectiveConfig,
  type HttpActionName,
  type LockedPack,
  mask,
  matchAny,
  type OnboardReport,
  ownerActor,
  type Repo,
  type Run,
  type Store,
  unbuiltSpecParts,
  type WorkItem,
} from '@asf/api';
import { corePack } from '@asf/pack-core';
import type { HarnessHost } from '@asf/seams';
import { noopTelemetry, readTar, type TarEntry, tarFromEntries } from '@asf/seams';
import { FakeClock, FakeForge, FakeHarness, FakeProxy, FakeSandbox, fakeRepo, fakeSeatRoute } from '@asf/seams/fakes';
import { migrate, openStore } from '@asf/store';
import pg from 'pg';
import type {
  ActionHandler,
  AppliedConfig,
  Caller,
  CiCheckResult,
  ControlPublisher,
  Gates,
  Http,
  PackSource,
  PublishExtras,
  Publisher,
  PublishResult,
  ServiceConfig,
  ServiceContext,
  ServiceLogger,
} from '../../context.js';
import {
  type Handover,
  type HandoverStart,
  NotWired,
  notBuiltAutoMergeReport,
  notWiredBudget,
  notWiredFullLineParts,
  notWiredLaunchParts,
  notWiredObservationParts,
  notWiredRaiseParts,
  PackRefused,
} from '../../context.js';
import { createEgress } from '../../egress/index.js';
import { doorItem } from '../../items/testing/door-item.js';
import { createPeople } from '../../people/index.js';
import { createReaper } from '../../reaper/index.js';
import { basicHealth, createRunModule, type RunModule, type RunModuleOptions } from '../index.js';
import { ColocatedSeatHost, RecordingStepTools } from './seat-host.js';

const baseUrl = process.env.DATABASE_URL;
if (!baseUrl && process.env.CI) throw new Error('DATABASE_URL must be set in CI');
export const hasDatabase = Boolean(baseUrl);

function urlFor(database: string): string {
  const url = new URL(baseUrl ?? '');
  url.pathname = `/${database}`;
  return url.toString();
}

async function admin(sql: string): Promise<void> {
  const c = new pg.Client({ connectionString: urlFor('postgres') });
  await c.connect();
  try {
    await c.query(sql);
  } finally {
    await c.end();
  }
}

export interface TestDb {
  store: Store;
  /** Runs one statement as the database owner (to set up states the service role cannot). */
  admin(sql: string, params?: unknown[]): Promise<void>;
  drop(): Promise<void>;
}

export async function freshDatabase(tag: string): Promise<TestDb> {
  const name = `asf_wp12_${tag}_${randomBytes(5).toString('hex')}`;
  await admin(`CREATE DATABASE ${name}`);
  const url = urlFor(name);
  await migrate({ databaseUrl: url });
  const store = await openStore({ databaseUrl: url, poolMax: 6 });
  return {
    store,
    async admin(sql: string, params: unknown[] = []) {
      const c = new pg.Client({ connectionString: url });
      await c.connect();
      try {
        await c.query(sql, params);
      } finally {
        await c.end();
      }
    },
    async drop() {
      await store.close().catch(() => undefined);
      await admin(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    },
  };
}

// ---- fixtures ----

export const OWNER = { login: 'owner', id: 1001 } as const; // FakeForge's default owner
export const OWNER_ACTOR: Actor = ownerActor(OWNER.id, 'cli');
export const PIN = '2.1.332'; // FakeHarness's default `--version`
export const MODEL_ID = 'claude-model-mid';
export const SHA_C = 'c'.repeat(40);
export const DAY = 24 * 60 * 60 * 1000;

/** v0.6: a deployment with an E2B adapter and a proxy (paths and pins only; nothing is reached). */
export const DEPLOY: DeployConfig = {
  sandbox: {
    adapter: 'e2b',
    e2bUrl: 'http://127.0.0.1:1',
    templateId: 'asf-template',
    templateDigest: `sha256:${'1'.repeat(64)}`,
    maxConcurrent: 1,
    mirrors: ['registry.npmjs.org'],
  },
  proxy: {
    envoyBin: '/nonexistent/envoy',
    envoyDigest: `sha256:${'2'.repeat(64)}`,
    listenHost: '127.0.0.1',
    seatPort: 7470,
    envoyUser: { uid: 990, gid: 990 },
    runRoot: '/var/lib/asf/envoy',
  },
};

export const BRIEF: DraftBrief = {
  route: 'direct',
  title: 'Add a --json flag to export',
  intent: 'BRIEF-INTENT-MARKER: the export command prints JSON when --json is given.',
  acceptance: ['`export --json` prints valid JSON'],
  questions: [],
};

export const APP_FILES: Record<string, string> = {
  'README.md': '# app\n',
  // v0.3 §3.4 step 6: an app is live only with `AGENTS.md` at its protected head.
  'AGENTS.md': '# Agents\n',
  'src/a.ts': 'export const a = 1;\n',
  '.claude/settings.json': '{"permissions":{}}\n',
};

/** The applied config's locked core pack (v0.3 §3.5); `StubPackSource` serves it. */
export const LOCK: LockedPack = {
  alias: 'core',
  git: 'https://github.com/asf-packs/core',
  ref: 'v0.3.0',
  commit: 'f'.repeat(40),
  contentHash: `sha256:${'a'.repeat(64)}`,
};

export function effectiveConfig(repo: Repo, over: Partial<EffectiveConfig['runner']> = {}): EffectiveConfig {
  return {
    commit: SHA_C,
    pack: LOCK,
    runner: {
      harness: { type: 'claude-code', version: PIN },
      model: 'tier/coding-mid',
      maxTurns: 60,
      timeoutMinutes: 45,
      ...over,
    },
    lane: {
      name: 'development',
      triggers: ['request'],
      agent: 'core:implementer',
      intake: 'core:triage',
      maxOpenPRs: 2,
    },
    attended: null,
    apps: { 'my-app': { repo } },
    policy: {
      decisionDoors: ['cli', 'console'],
      name: 'local',
      apps: { 'my-app': { triggers: ['request'] } },
      areas: [],
      approveMerge: { maxLines: 200, require: ['factory/verify'] },
      ceilings: { maxTurns: 80, timeoutMinutes: 60, maxOpenPRs: 3, models: ['tier/coding-mid'] },
      deny: ['.env*', 'secrets/**'],
    },
    models: { provider: 'anthropic', plan: 'seat', tiers: { 'tier/coding-mid': MODEL_ID } },
  };
}

export function caller(door: 'cli' | 'slack' = 'cli'): Caller {
  return { door, owner: { ...OWNER }, actor: ownerActor(OWNER.id, door) };
}

// ---- recorders and stubs ----

export class RecordingHttp implements Http {
  private readonly handlers = new Map<HttpActionName, ActionHandler<HttpActionName>>();
  handle<N extends HttpActionName>(name: N, handler: ActionHandler<N>): void {
    this.handlers.set(name, handler as unknown as ActionHandler<HttpActionName>);
  }
  /** Calls a handler with validated input and validates its output against the catalogue. */
  async call<N extends HttpActionName>(name: N, input: ActionInput<N>, c: Caller = caller()): Promise<ActionOutput<N>> {
    const h = this.handlers.get(name);
    if (!h) throw new Error(`no handler for ${name}`);
    const parsed = ACTIONS[name].input.parse(input) as ActionInput<N>;
    const out = await (h as unknown as ActionHandler<N>)(parsed, c);
    return ACTIONS[name].output.parse(out) as ActionOutput<N>;
  }
  names(): HttpActionName[] {
    return [...this.handlers.keys()];
  }
}

export class RecordingLog implements ServiceLogger {
  readonly lines: { level: string; event: string; fields?: Record<string, unknown> }[] = [];
  info(event: string, fields?: Record<string, string | number | boolean | null>): void {
    this.lines.push({ level: 'info', event, ...(fields ? { fields } : {}) });
  }
  warn(event: string, fields?: Record<string, string | number | boolean | null>): void {
    this.lines.push({ level: 'warn', event, ...(fields ? { fields } : {}) });
  }
  error(event: string, fields?: Record<string, string | number | boolean | null>): void {
    this.lines.push({ level: 'error', event, ...(fields ? { fields } : {}) });
  }
}

/** WP-13 stand-in: checkout from fixed files; publish records the worktree entries and "opens" a PR. */
export class StubPublisher implements Publisher {
  readonly published: { runId: string; stepId: string; entries: TarEntry[]; extras: PublishExtras | undefined }[] = [];
  /** Files per commit; `default` for any other commit. */
  readonly trees = new Map<string, Record<string, string>>();
  /** Every checkout asked for (v0.2: to see `overlayProtected`). */
  readonly checkouts: { commit: string; overlayProtected: readonly string[] | null }[] = [];
  /** v1.x MAP: every checkout's app view asked, whether remembered, and the paths it held. */
  readonly views: { commit: string; apps: readonly string[] | null; remember: boolean; paths: string[] }[] = [];
  /**
   * v1.x MAP: the app view to apply to a checkout that names its apps (`mounts.appExclusion`, as
   * WP-13 does); null: every path, as before.
   */
  appView: ((repo: Repo, apps: readonly string[]) => ((path: string) => boolean) | null) | null = null;
  /**
   * v0.2: the commit whose files replace the overlay globs' paths (as WP-13's real overlay does with
   * the protected head); null ignores the overlay, as a broken publisher would.
   */
  overlayFrom: string | null = null;
  next: PublishResult['kind'] | { refused: Extract<PublishResult, { kind: 'refused' }>['check'] } = 'published';
  private pr = 0;
  private heads = 0;

  constructor(private readonly store: () => Store) {}

  async checkout(i: {
    repo: Repo;
    commit: string;
    deny: readonly string[];
    overlayProtected?: readonly string[];
    apps?: readonly string[];
    remember?: boolean;
  }): Promise<Readable> {
    let files = this.trees.get(i.commit) ?? APP_FILES;
    const globs = i.overlayProtected ?? [];
    if (globs.length > 0 && this.overlayFrom !== null) {
      const prot = this.trees.get(this.overlayFrom) ?? APP_FILES;
      files = Object.fromEntries([
        ...Object.entries(files).filter(([p]) => !matchAny(globs, p)),
        ...Object.entries(prot).filter(([p]) => matchAny(globs, p)),
      ]);
    }
    const view = this.appView && i.apps ? this.appView(i.repo, i.apps) : null;
    const entries: TarEntry[] = Object.entries(files)
      .filter(([p]) => !i.deny.some((d) => p.startsWith(d.replace(/\*+.*$/, ''))))
      .filter(([p]) => !view?.(p))
      .map(([path, c]) => ({ path, type: 'file', content: Buffer.from(c) }));
    this.checkouts.push({ commit: i.commit, overlayProtected: i.overlayProtected ?? null });
    this.views.push({
      commit: i.commit,
      apps: i.apps ?? null,
      remember: i.remember !== false,
      paths: entries.map((e) => e.path),
    });
    return tarFromEntries(entries);
  }

  async publishStep(runId: string, stepId: string, worktree: Readable, extras?: PublishExtras): Promise<PublishResult> {
    const entries = await readTar(worktree);
    this.published.push({ runId, stepId, entries, extras });
    if (this.next === 'unchanged') return { kind: 'unchanged' };
    if (typeof this.next === 'object') return { kind: 'refused', check: this.next.refused, paths: [] };
    // As WP-13: one pull request per run (updated by later publishes), a new head each time,
    // and the step's `commit_sha`.
    const before = await this.store().getRun(runId);
    if (before?.prNumber == null) this.pr += 1;
    const prNumber = before?.prNumber ?? this.pr;
    this.heads += 1;
    const head = this.heads === 1 ? 'd'.repeat(40) : this.heads.toString(16).padStart(40, 'd');
    // The new head's tree is what was published, so a later step's checkout of it sees it.
    this.trees.set(
      head,
      Object.fromEntries(entries.flatMap((e) => (e.type === 'file' ? [[e.path, e.content.toString('utf8')]] : []))),
    );
    const run = await this.store().updateRun(runId, { prNumber, headSha: head });
    await this.store().setStepCommit(stepId, head);
    return { kind: 'published', commit: head, changedPaths: [], prNumber, branch: run.branch };
  }
}

export class StubGates implements Gates {
  ci: CiCheckResult | 'throw' = { passed: true, treeSha: 'e'.repeat(40), failures: [] };
  calls = 0;
  async ciCheck(_app: string): Promise<CiCheckResult> {
    this.calls += 1;
    if (this.ci === 'throw') throw new Error('forge down');
    return this.ci;
  }
  tier(): ReturnType<Gates['tier']> {
    return { tier: 'full-review', reasons: ['data-unavailable'] };
  }
  autoMergeReport(): ReturnType<Gates['autoMergeReport']> {
    return notBuiltAutoMergeReport();
  }
}

/**
 * V3-13 stand-in for `PackSource`: the fixture pack, stamped with the lock it was asked for, or
 * `next` (a refusal to throw, or a pack stamped with another commit).
 */
export class StubPackSource implements PackSource {
  next: PackRefused | Error | 'wrong-commit' | null = null;
  readonly loads: LockedPack[] = [];
  /** Kit text per kind, so a test can see which pack a step ran with. */
  marker = 'LOCKED-PACK-MARKER';
  async load(l: LockedPack) {
    this.loads.push(l);
    if (this.next instanceof Error) throw this.next;
    const commit = this.next === 'wrong-commit' ? '0'.repeat(40) : l.commit;
    const kitText = Object.fromEntries(
      Object.entries(corePack.kitText).map(([k, v]) => [k, `${v}\n${this.marker}`]),
    ) as typeof corePack.kitText;
    return {
      ...corePack,
      kitText,
      onboardScripts: [
        { pathRel: 'detect', content: '#!/bin/sh\necho detect\n' },
        { pathRel: 'level', content: '#!/bin/sh\necho 1\n' },
      ],
      source: { commit, contentHash: l.contentHash },
    };
  }
}

/**
 * V3-14 stand-in for `ControlPublisher`: records each call; `next` scripts a throw. Records the
 * pull request number on the run, as the real one does (`controlPrNumber`), when given the store.
 */
export class StubControlPublisher implements ControlPublisher {
  readonly calls: { runId: string; report: OnboardReport; at: number }[] = [];
  next: Error | null = null;
  private seq = 0;
  constructor(private readonly store: (() => Store) | null = null) {}
  async publishOnboarding(runId: string, report: OnboardReport) {
    this.seq += 1;
    this.calls.push({ runId, report, at: this.seq });
    if (this.next) throw this.next;
    const number = 90 + this.calls.length;
    await this.store?.().updateRun(runId, { controlPrNumber: number });
    return {
      pr: {
        number,
        title: 'onboarding',
        headRef: `factory/control-${runId}`,
        headSha: 'b'.repeat(40),
        baseSha: 'c'.repeat(40),
        state: 'open' as const,
        draft: false,
        authorId: 1,
        files: [],
        additions: 0,
        deletions: 0,
        mergeable: null,
      },
    };
  }
}

export { PackRefused };

/**
 * V2-4 stand-in for `Handover`: by default the v0.1 start (the default-branch head, `base`).
 * `next` scripts one answer: a session head, or an error to throw (`HandoverRefused`, any other).
 */
export class StubHandover implements Handover {
  next: HandoverStart | Error | null = null;
  readonly calls: { key: string; app: string; requesterId: number }[] = [];
  constructor(
    private readonly forge: FakeForge,
    private readonly repo: Repo,
  ) {}
  async resolveStart(i: { key: string; app: string; requesterId: number }): Promise<HandoverStart> {
    this.calls.push(i);
    const next = this.next;
    if (next instanceof Error) throw next;
    if (next) return next;
    return { startFrom: 'base', commit: (await this.forge.defaultBranch(this.repo)).sha, sessionPr: null };
  }
}

export class StubApplied implements AppliedConfig {
  constructor(public config: EffectiveConfig | null) {}
  current(): EffectiveConfig | null {
    return this.config;
  }
  async refresh(): Promise<{ applied: boolean; commit: string; problems: [] }> {
    return { applied: true, commit: this.config?.commit ?? SHA_C, problems: [] };
  }
  lastProblems(): [] {
    return [];
  }
}

// ---- the world ----

export interface World {
  db: TestDb;
  store: Store;
  ctx: ServiceContext;
  run: RunModule;
  http: RecordingHttp;
  forge: FakeForge;
  repo: Repo;
  sandbox: FakeSandbox;
  sandboxRoot: string;
  harness: FakeHarness;
  /** v0.6: the run proxy, the harness host and candidate A's tool binding. */
  proxy: FakeProxy;
  seatHost: HarnessHost;
  stepTools: RecordingStepTools;
  publisher: StubPublisher;
  gates: StubGates;
  packSource: StubPackSource;
  controlPublisher: StubControlPublisher;
  handover: StubHandover;
  applied: StubApplied;
  clock: FakeClock;
  log: RecordingLog;
  config: ServiceConfig;
  hostEnv: Record<string, string | undefined>;
  close(): Promise<void>;
}

export async function makeWorld(
  tag: string,
  o: {
    config?: Partial<ServiceConfig>;
    module?: RunModuleOptions;
    mcpUrl?: string;
    /** v0.6: the `seat-box` host; default `ColocatedSeatHost` over the world's sandbox. */
    seatHost?: (sandbox: FakeSandbox) => HarnessHost;
  } = {},
): Promise<World> {
  const db = await freshDatabase(tag);
  const forge = new FakeForge();
  const repo = fakeRepo();
  await forge.addRepo(repo, APP_FILES);
  const sandboxRoot = await realpath(await mkdtemp(join(tmpdir(), 'asf-wp12-sb-')));
  const sandbox = new FakeSandbox({ root: sandboxRoot });
  const harness = new FakeHarness();
  const proxy = new FakeProxy();
  const seatHost = o.seatHost ? o.seatHost(sandbox) : new ColocatedSeatHost(sandbox);
  const stepTools = new RecordingStepTools();
  const applied = new StubApplied(effectiveConfig(repo));
  const publisher = new StubPublisher(() => db.store);
  const gates = new StubGates();
  const handover = new StubHandover(forge, repo);
  const packSource = new StubPackSource();
  const controlPublisher = new StubControlPublisher(() => db.store);
  const clock = new FakeClock(new Date());
  const log = new RecordingLog();
  const hostEnv: Record<string, string | undefined> = {};
  const config: ServiceConfig = {
    controlRepo: repo,
    owner: { ...OWNER },
    githubApp: { appId: 1, clientId: 'Iv1.test', privateKeyPath: '/nonexistent/key.pem' },
    postgres: { url: 'postgresql:///unused' },
    vm: { sshTarget: 'unused', sshKeyPath: '/nonexistent' },
    ports: { api: 7461, mcp: 7462 },
    dailyRunCap: 10,
    harnessBinaryPath: harness.binPath,
    extraUsageOffConfirmedAt: '2026-11-30',
    apiTokenPath: '/nonexistent/token',
    workerId: 'worker-1',
    environment: 'local',
    deploy: DEPLOY,
    ...o.config,
  };
  const mcpUrl = o.mcpUrl ?? `http://127.0.0.1:${config.ports.mcp}/mcp`;
  let ctx: ServiceContext | null = null;
  const run = createRunModule({
    ctx: () => {
      if (!ctx) throw new Error('ctx not built');
      return ctx;
    },
    control: { killWaitMs: 15_000 },
    ...o.module,
    executor: { backstopGraceMs: 3000, seatTools: stepTools, ...o.module?.executor },
  });
  const live = () => {
    if (!ctx) throw new Error('ctx not built');
    return ctx;
  };
  const egress = createEgress({
    get proxy() {
      return live().proxy;
    },
    get store() {
      return live().store;
    },
    get mask() {
      return live().mask;
    },
    get log() {
      return live().log;
    },
    get config() {
      return live().config;
    },
  });
  ctx = {
    config,
    store: db.store,
    forge,
    sandbox,
    harness,
    routes: { seat: fakeSeatRoute },
    telemetry: noopTelemetry,
    spec: {
      load: () => ({ ok: false, problems: [] }),
      checkModelMap: () => [],
      ...unbuiltSpecParts(),
    },
    pack: corePack,
    clock,
    mask,
    steps: run.steps,
    publisher,
    control: run.control,
    factory: applied,
    gates,
    stepInputs: run.stepInputs,
    hostEnv,
    log,
    // WP-10's prober is not here: Postgres and config live, VM/pin/CI `unknown`.
    health: { report: () => basicHealth(ctx as ServiceContext) },
    mcpUrl: () => mcpUrl,
    // v0.2: `retry` uses the hand-over; the session lane and the reviewer are not the run module's.
    handover,
    sessionLane: { snapshot: () => Promise.reject(new NotWired('sessionLane')) },
    reviewer: { reviewHead: () => Promise.reject(new NotWired('reviewer')) },
    // v0.3: the parts the run module uses are its own (`parked`) or stand-ins (V3-13, V3-14);
    // the rest fail if touched.
    ...notWiredFullLineParts(),
    // v0.4: the observation parts are not the run module's.
    ...notWiredObservationParts(),
    // v0.5: the raise part is V5-6's; a placeholder that admits nothing until it is wired.
    ...notWiredRaiseParts(),
    // v0.8: the tracker, dump store and heartbeat placeholders (V8-0; wave B replaces).
    ...notWiredLaunchParts(),
    // v0.8: the real people module as `main.ts` wires it (decision 60's default without `levels`:
    // the owner Ship with no forge read, the control repo's writers Build).
    people: createPeople({
      forge,
      store: db.store,
      org: repo.owner,
      levels: () => applied.current()?.policy.levels ?? null,
      builtIn: () => (applied.current() ? OWNER.id : null),
      writersRepo: repo,
    }),
    // v0.6: the run proxy, the seat-box host, V6-8's egress module and the reaper.
    proxy,
    harnessHosts: { 'seat-box': seatHost },
    egress,
    reaper: createReaper(live),
    // v0.7: the budget placeholder (seat starts pass; key-route starts refused).
    budget: notWiredBudget(),
    packSource,
    parked: run.parked,
    controlPublisher,
  };
  const http = new RecordingHttp();
  run.module.register(ctx, http);
  return {
    db,
    store: db.store,
    ctx,
    run,
    http,
    forge,
    repo,
    sandbox,
    sandboxRoot,
    harness,
    proxy,
    seatHost,
    stepTools,
    publisher,
    gates,
    packSource,
    controlPublisher,
    handover,
    applied,
    clock,
    log,
    config,
    hostEnv,
    async close() {
      await run.worker.whenIdle().catch(() => undefined);
      await sandbox.cleanup().catch(() => undefined);
      await proxy.cleanup().catch(() => undefined);
      harness.cleanup();
      await forge.cleanup().catch(() => undefined);
      await db.drop();
      await rm(sandboxRoot, { recursive: true, force: true });
    },
  };
}

/** An item through triage and accept: a queued run on `my-app` at the repo's head. */
export async function queuedRun(
  w: World,
  brief: DraftBrief = BRIEF,
  /** v0.2: a handed-over run (`session-head`) starting at `appCommit`. */
  start?: { startFrom: 'session-head'; sessionPr: number; appCommit: string },
): Promise<{ item: WorkItem; run: Run }> {
  const item = await doorItem(w.store, { app: 'my-app', requesterId: OWNER.id, actor: OWNER_ACTOR });
  const draft = await w.store.insertDraftBrief({
    workItemId: item.id,
    body: brief,
    sha256: briefSha256(brief),
    expiresAt: new Date(Date.now() + 14 * DAY),
    actor: 'service',
  });
  const head = await w.forge.defaultBranch(w.repo);
  const { run } = await w.store.acceptBrief({
    briefId: draft.id,
    version: draft.version,
    sha256: draft.sha256,
    acceptedBy: OWNER.id,
    at: new Date(),
    run: {
      workItemId: item.id,
      app: 'my-app',
      lane: 'development',
      agent: 'core:implementer',
      route: 'seat',
      spendNote: 'seat, uncounted',
      isolationDelivered: 'poc-vm',
      egressDelivered: 'open',
      harnessType: 'claude-code',
      harnessVersion: PIN,
      modelTier: 'tier/coding-mid',
      modelId: MODEL_ID,
      factoryCommit: SHA_C,
      appCommit: start?.appCommit ?? head.sha,
      branch: `factory/${item.key}-pending`,
      startClass: 'person-accepted',
    },
    actor: OWNER_ACTOR,
    ...(start ? { startFrom: start.startFrom, sessionPr: start.sessionPr } : {}),
  });
  const fixed = await w.store.updateRun(run.id, { branch: `factory/${item.key}-${run.id}` });
  return { item: (await w.store.getWorkItem(item.id)) ?? item, run: fixed };
}

// ---- processes ----

/** PIDs of every process whose cwd is inside `dir` (Linux `/proc`). */
export async function pidsUnder(dir: string): Promise<number[]> {
  let names: string[];
  try {
    names = await readdir('/proc');
  } catch {
    return [];
  }
  const root = resolve(dir);
  const out: number[] = [];
  for (const n of names) {
    if (!/^\d+$/.test(n) || Number(n) === process.pid) continue;
    try {
      const cwd = await readlink(`/proc/${n}/cwd`);
      if (cwd === root || cwd.startsWith(root + sep)) out.push(Number(n));
    } catch {
      // gone or not ours
    }
  }
  return out;
}

/** Polls `fn` every 25 ms until it returns a truthy value or `ms` passes. */
export async function until<T>(fn: () => Promise<T>, ms = 10_000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error('timed out waiting');
    await new Promise((r) => setTimeout(r, 25));
  }
}

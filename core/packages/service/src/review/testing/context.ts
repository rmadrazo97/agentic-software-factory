// Test support: a ServiceContext on the real store and the seams fakes, with WP-12's executor and
// run control and WP-13's publisher stubbed (the plan's wave-2 rule: cross-module calls are
// stubbed in unit tests). A run is brought to `waiting (ci)` with an open PR, as the worker
// would leave it after the build step.

import { Readable } from 'node:stream';
import {
  type Actor,
  type Brief,
  type BriefBody,
  briefSha256,
  type CorePack,
  controlBranch,
  type DraftBrief,
  type EffectiveConfig,
  mask,
  type Run,
  type RunReason,
  type SpecApi,
  type StepInputSource,
  type Store,
  TERMINAL_RUN_STATES,
  unbuiltSpecParts,
  type WorkItem,
} from '@asf/api';
import type { HarnessResult, Pr, Repo } from '@asf/seams';
import { type FakeClock, FakeForge, fakeRepo } from '@asf/seams/fakes';
import {
  type AppliedConfig,
  NotWired,
  notWiredFullLineParts,
  notWiredObservationParts,
  type Programs,
  type PublishExtras,
  type Publisher,
  type PublishResult,
  type RunControl,
  type RunStepRequest,
  type RunStepResult,
  type ServiceConfig,
  type ServiceContext,
  type SessionLane,
  type SessionLaneSnapshot,
  type StepExecutor,
} from '../../context.js';
import { createGates } from '../../gates/gates.js';
import { clockOnDbDay } from '../../intake/testing/harness.js';
import { doorItem } from '../../items/testing/door-item.js';
import { createPeople } from '../../people/index.js';
import { createReviewer } from '../reviewer.js';

export const APP = 'my-app';
const DAY = 24 * 60 * 60 * 1000;

export const BRIEF: DraftBrief = {
  route: 'direct',
  title: 'Add a --json flag to export',
  intent: 'The export command prints JSON when --json is given.',
  acceptance: ['export --json prints valid JSON', 'export without the flag is unchanged'],
  questions: [],
};

export function effectiveConfig(
  repo: Repo,
  commit: string,
  over: Partial<EffectiveConfig['policy']> = {},
): EffectiveConfig {
  return {
    commit,
    runner: {
      harness: { type: 'claude-code', version: '2.1.3' },
      model: 'tier/coding-mid',
      maxTurns: 60,
      timeoutMinutes: 45,
    },
    lane: {
      name: 'development',
      triggers: ['request'],
      agent: 'core:implementer',
      intake: 'core:triage',
      maxOpenPRs: 2,
    },
    attended: null,
    apps: { [APP]: { repo } },
    policy: {
      decisionDoors: ['cli', 'console'],
      name: 'local',
      apps: { [APP]: { triggers: ['request'] } },
      areas: [],
      approveMerge: { maxLines: 200, require: ['factory/verify'] },
      ceilings: { maxTurns: 80, timeoutMinutes: 60, maxOpenPRs: 3, models: ['tier/coding-mid'] },
      deny: ['.env*'],
      ...over,
    },
    models: { provider: 'anthropic', plan: 'seat', tiers: { 'tier/coding-mid': 'model-x' } },
  };
}

const PACK: CorePack = {
  name: 'core',
  version: '0.1.0',
  agents: { implementer: { name: 'core:implementer', card: 'card' } },
  skills: {
    triage: { name: 'core:triage', body: 't' },
    verify: { name: 'core:verify', body: 'v' },
    interview: { name: 'core:interview', body: 'i' },
    spec: { name: 'core:spec', body: 's' },
    onboard: { name: 'core:onboard', body: 'o' },
  },
  kitText: { triage: 'k', build: 'k', fix: 'k', verify: 'k', spec: 'k', onboard: 'k' },
  stdin: { build: 'Build.', fix: 'Fix.', verify: 'Verify.', spec: 'Spec.', onboard: 'Onboard.' },
  triageStdin: (t) => t,
  sessionKitText: 's',
  onboardScripts: [],
  source: null,
};

/** What a scripted step does. Returning `edit: true` makes the publisher push a new head. */
export interface StepScript {
  result?: Partial<HarnessResult>;
  timedOut?: boolean;
  killed?: boolean;
  wallMs?: number;
  edit?: boolean;
  throws?: Error;
  /** Runs while the step "runs" (after its row exists): a push, a draft toggle, a lost slot. */
  during?: () => Promise<void> | void;
}

export class ScriptedSteps implements StepExecutor {
  readonly calls: RunStepRequest[] = [];
  private readonly queue: StepScript[] = [];
  constructor(private readonly store: Store) {}
  push(...s: StepScript[]): void {
    this.queue.push(...s);
  }
  async runStep(i: RunStepRequest): Promise<RunStepResult> {
    this.calls.push(i);
    const s = this.queue.shift() ?? {};
    if (s.throws) throw s.throws;
    const step = await this.store.startStep({
      runId: i.runId ?? null,
      workItemId: i.workItemId,
      kind: i.kind,
      mcpTokenHash: null,
      actor: 'service',
      // v0.2: a run-less verify step (a session review) stores the reviewed head, as WP-12's executor does.
      ...(i.runId === undefined && i.checkout ? { commitSha: i.checkout.commit } : {}),
    });
    await s.during?.();
    const result: HarnessResult = { ok: true, turns: 3, permissionDenials: 0, ...s.result };
    const wallMs = s.wallMs ?? 60_000;
    await this.store.finishStep(
      step.id,
      {
        state: s.killed ? 'killed' : result.ok && !s.timedOut ? 'ok' : 'failed',
        exitCode: 0,
        timedOut: s.timedOut ?? false,
        turns: result.turns,
        reportedCostUsd: null,
        permissionDenials: 0,
        errorCode: null,
        wallMs,
      },
      'service',
    );
    // `finishStep` adds the step's wall time and turns to the run, as for WP-12's executor.
    return {
      stepId: step.id,
      result,
      timedOut: s.timedOut ?? false,
      killed: s.killed ?? false,
      wallMs,
      ...(s.edit ? { worktree: Readable.from([Buffer.from('tar')]) } : {}),
    };
  }
  /** Publishes held live, as WP-12's executor does; `abortNext` plays a kill during the publish. */
  abortNext = false;
  async holdLive<T>(
    _i: { runId: string; workItemId: string; stepId: string },
    publish: (signal: AbortSignal) => Promise<T>,
  ): Promise<T> {
    const ac = new AbortController();
    if (this.abortNext) {
      this.abortNext = false;
      ac.abort();
    }
    return publish(ac.signal);
  }
}

/** Publishes by pushing one file to the run's branch, as WP-13 would; or refuses as scripted. */
export class StubPublisher implements Publisher {
  next: PublishResult['kind'] | 'refuse-forbidden' | 'refuse-conflict' = 'published'; // AU-12: refuse-conflict
  calls = 0;
  /** AU-12: the extras of each publish, in order. */
  readonly extras: PublishExtras[] = [];
  constructor(
    private readonly store: Store,
    private readonly forge: FakeForge,
    private readonly repo: Repo,
  ) {}
  async checkout(): Promise<Readable> {
    return Readable.from([]);
  }
  async publishStep(
    runId: string,
    _stepId: string,
    worktree: Readable,
    extras: PublishExtras = {},
  ): Promise<PublishResult> {
    for await (const _ of worktree) {
      // drain
    }
    this.calls += 1;
    this.extras.push(extras);
    if (this.next === 'refuse-forbidden') return { kind: 'refused', check: 'forbidden-path', paths: ['.github/x'] };
    if (this.next === 'refuse-conflict') return { kind: 'refused', check: 'conflict-unresolved', paths: ['src/x'] };
    if (this.next === 'unchanged') return { kind: 'unchanged' };
    const run = (await this.store.getRun(runId)) as Run;
    const head = await this.forge.pushAs(this.repo, run.branch, {
      authorId: this.forge.appId,
      files: { [`fix-${this.calls}.txt`]: `fix ${this.calls}\n` },
    });
    await this.store.updateRun(runId, { headSha: head });
    return {
      kind: 'published',
      commit: head,
      changedPaths: [`fix-${this.calls}.txt`],
      prNumber: run.prNumber ?? 0,
      branch: run.branch,
    };
  }
}

/** WP-12's RunControl, reduced to what review calls: cancel a run and its item. */
export class StubControl implements RunControl {
  isPaused = false;
  /** v0.8: the apps an app kill blocks (tests set it). */
  readonly killedApps = new Set<string>();
  async appKilled(app: string): Promise<boolean> {
    return this.killedApps.has(app);
  }
  readonly kills: { runId: string; reason: RunReason }[] = [];
  constructor(private readonly store: Store) {}
  async kill(runId: string, reason: 'killed' | 'expired' | 'closed', actor: Actor): Promise<void> {
    this.kills.push({ runId, reason });
    const run = await this.store.getRun(runId);
    if (!run || TERMINAL_RUN_STATES.includes(run.state)) return;
    await this.store.moveRun(runId, {
      from: run.state,
      to: 'cancelled',
      reason,
      actor,
      item: { from: ['queued', 'running', 'in_review'], to: 'cancelled' },
    });
  }
  async pause(): Promise<void> {
    this.isPaused = true;
  }
  async resume(): Promise<void> {
    this.isPaused = false;
  }
  async paused(): Promise<boolean> {
    return this.isPaused;
  }
}

/**
 * V2-4's `SessionLane`, stubbed: the app's open, ready pull requests by number, those in `held`
 * holding a slot. `fail` plays unreadable data (the snapshot throws).
 */
export class StubLane implements SessionLane {
  readonly held = new Set<number>();
  fail = false;
  calls = 0;
  constructor(
    private readonly forge: FakeForge,
    private readonly repo: Repo,
  ) {}
  async snapshot(app: string): Promise<SessionLaneSnapshot> {
    this.calls += 1;
    if (this.fail) throw new NotWired('sessionLane');
    const open = (await this.forge.listOpenPRs(this.repo)).filter((p) => !p.draft).sort((a, b) => a.number - b.number);
    let waiting = 0;
    const prs = open.map((pr) => {
      const held = this.held.has(pr.number);
      if (!held) waiting += 1;
      return {
        pr,
        itemKey: pr.headRef.startsWith('session/') ? pr.headRef.slice('session/'.length) : null,
        slot: held ? ('held' as const) : ('waiting' as const),
        ahead: held ? 0 : waiting,
      };
    });
    return { app, max: this.held.size, held: open.length - waiting, waiting, prs };
  }
}

/** V3-14's `Programs`, stubbed: counts calls; `fail` plays a spawn that throws. Idempotent like the real one. */
export class StubPrograms implements Programs {
  readonly calls: string[] = [];
  fail = 0;
  async spawn(runId: string): Promise<{ keys: string[] }> {
    this.calls.push(runId);
    if (this.fail > 0) {
      this.fail -= 1;
      throw new NotWired('programs');
    }
    return { keys: ['ASF-901', 'ASF-902', 'ASF-903'] };
  }
}

export interface Harness {
  ctx: ServiceContext;
  programs: StubPrograms;
  lane: StubLane;
  forge: FakeForge;
  clock: FakeClock;
  steps: ScriptedSteps;
  publisher: StubPublisher;
  control: StubControl;
  repo: Repo;
  config: { current: EffectiveConfig | null };
  warnings: string[];
}

export async function makeHarness(store: Store, opts: { spec?: SpecApi } = {}): Promise<Harness> {
  const forge = new FakeForge();
  const repo = fakeRepo(forge.owner.login);
  const { sha } = await forge.addRepo(repo, {
    'README.md': 'hello\n',
    'src/export.ts': 'export const x = 1;\n',
    CODEOWNERS: `* @${forge.owner.login}\n`,
  });
  // Some of these tests read the database's clock or the real one: on a fixed day a wait expires for them.
  const clock = clockOnDbDay();
  const config = { current: effectiveConfig(repo, sha) as EffectiveConfig | null };
  const factory: AppliedConfig = {
    current: () => config.current,
    refresh: async () => ({ applied: true, commit: sha, problems: [] }),
    lastProblems: () => [],
  };
  const serviceConfig: ServiceConfig = {
    controlRepo: repo,
    owner: { ...forge.owner },
    githubApp: { appId: 1, clientId: 'Iv1.x', privateKeyPath: '/dev/null' },
    postgres: { url: 'postgresql:///x' },
    vm: { sshTarget: 'asf', sshKeyPath: '/dev/null' },
    ports: { api: 1, mcp: 2 },
    dailyRunCap: 10,
    harnessBinaryPath: '/opt/asf/harness/2.1.3/claude',
    extraUsageOffConfirmedAt: '2026-11-30',
    apiTokenPath: '/dev/null',
    workerId: 'w1',
    environment: 'local',
  };
  const steps = new ScriptedSteps(store);
  const lane = new StubLane(forge, repo);
  const publisher = new StubPublisher(store, forge, repo);
  const control = new StubControl(store);
  const programs = new StubPrograms();
  const warnings: string[] = [];
  const log = {
    info: () => undefined,
    warn: (e: string) => void warnings.push(e),
    error: (e: string) => void warnings.push(e),
  };
  const spec: SpecApi = opts.spec ?? {
    load: () => ({ ok: false, problems: [] }),
    checkModelMap: () => [],
    ...unbuiltSpecParts(),
  };
  const partial = {
    config: serviceConfig,
    store,
    forge,
    clock,
    mask,
    pack: PACK,
    steps,
    publisher,
    control,
    factory,
    spec,
    log,
    hostEnv: {},
    stepInputs: {} as StepInputSource,
    sessionLane: lane,
    handover: { resolveStart: () => Promise.reject(new NotWired('handover')) },
    mcpUrl: () => 'http://127.0.0.1:7462/mcp',
    ...notWiredFullLineParts(),
    ...notWiredObservationParts(),
    programs,
    // v0.8: the real people module as `main.ts` wires it (decision 60's default:
    // the owner Ship with no forge read, the control repo's writers Build).
    people: createPeople({
      forge,
      store,
      builtIn: () => (factory.current() ? forge.owner.id : null),
      ownerOnly: () => Boolean(factory.current()?.policy.levels),
      writersRepo: repo,
    }),
  };
  const ctx = { ...partial, gates: createGates(partial as unknown as ServiceContext) } as unknown as ServiceContext;
  (ctx as { reviewer: ServiceContext['reviewer'] }).reviewer = createReviewer(ctx);
  return { ctx, forge, clock, steps, publisher, control, programs, repo, config, warnings, lane };
}

export interface WaitingRunOptions {
  /** Who accepted the brief (a forge ID). Absent: the configured owner. */
  acceptedBy?: number;
  /** The brief's route (default `direct`); `program` makes a Program run (v0.3 §3.2). */
  route?: DraftBrief['route'];
  /** The app (default `APP`) and the repo its pull request is on (default `h.repo`). */
  app?: string;
  repo?: Repo;
  /** v0.8 (inv-70): an onboarding item for this repo (`createOnboardItem`, route `onboard`). */
  onboardRepo?: Repo;
  /** The files the build pushes (default: one change to `src/export.ts`). */
  files?: Record<string, string>;
  /** Autonomy review fixes (S-M1): the run starts from a pull request's head (`session-head`). */
  startFrom?: { sessionPr: number };
  /** Sign-in plan item 11: the item's `requester` opaque ID (default the owner's), as a door stores who asked. */
  requester?: string;
}

/** An item through accept, claim and build: run `waiting (ci)` with an open factory PR. */
export async function waitingRun(
  h: Harness,
  opts: WaitingRunOptions = {},
): Promise<{ run: Run; item: WorkItem; pr: Pr }> {
  const { store } = h.ctx;
  const app = opts.app ?? APP;
  const repo = opts.repo ?? h.repo;
  const body: DraftBrief = { ...BRIEF, route: opts.route ?? BRIEF.route };
  const owner: Actor = `owner:${h.forge.owner.id}@cli`;
  let item: WorkItem;
  let draft: Brief;
  if (opts.onboardRepo) {
    const onboard: BriefBody = { ...BRIEF, route: 'onboard' };
    ({ item, brief: draft } = await store.createOnboardItem({
      app,
      repo: opts.onboardRepo,
      requesterId: h.forge.owner.id,
      brief: onboard,
      sha256: briefSha256(onboard),
      expiresAt: new Date(Date.now() + 14 * DAY),
      actor: owner,
    }));
  } else {
    item = await doorItem(store, {
      app,
      requesterId: h.forge.owner.id,
      actor: owner,
      ...(opts.requester !== undefined ? { requester: opts.requester } : {}),
    });
    draft = await store.insertDraftBrief({
      workItemId: item.id,
      body,
      sha256: briefSha256(body),
      expiresAt: new Date(Date.now() + 14 * DAY),
      actor: 'service',
    });
  }
  const base = await h.forge.defaultBranch(repo);
  const branch = `factory/${item.key}-r1`;
  const { run: queued } = await store.acceptBrief({
    briefId: draft.id,
    version: draft.version,
    sha256: draft.sha256,
    acceptedBy: opts.acceptedBy ?? h.forge.owner.id,
    at: new Date(),
    actor: owner,
    run: {
      workItemId: item.id,
      app,
      lane: 'development',
      agent: 'core:implementer',
      route: 'seat',
      spendNote: 'seat, uncounted',
      isolationDelivered: 'poc-vm',
      egressDelivered: 'open',
      harnessType: 'claude-code',
      harnessVersion: '2.1.3',
      modelTier: 'tier/coding-mid',
      modelId: 'model-x',
      factoryCommit: base.sha,
      appCommit: base.sha,
      branch,
      startClass: 'person-accepted',
    },
    ...(opts.startFrom ? { startFrom: 'session-head' as const, sessionPr: opts.startFrom.sessionPr } : {}),
  });
  await store.claimNextRun({ workerId: 'w1', now: new Date(), leaseMs: 60_000 });
  await store.moveRun(queued.id, {
    from: 'queued',
    to: 'running',
    actor: 'service',
    item: { from: 'queued', to: 'running' },
  });
  const head = await h.forge.pushAs(repo, branch, {
    authorId: h.forge.appId,
    files: opts.files ?? { 'src/export.ts': 'export const x = 2;\nexport const json = true;\n' },
  });
  const pr = await h.forge.openOrUpdatePR(repo, { branch, title: BRIEF.title, body: 'brief' });
  await store.updateRun(queued.id, { headSha: head, prNumber: pr.number, wallMs: 5 * 60_000 });
  const run = await store.moveRun(queued.id, {
    from: 'running',
    to: 'waiting',
    waitKind: 'ci',
    expiresAt: new Date(h.clock.now().getTime() + 14 * 24 * 60 * 60 * 1000),
    actor: 'service',
  });
  return { run, item: (await store.getWorkItem(item.id)) as WorkItem, pr };
}

/** A verify step's structured output. */
export function reviewBrief(verdict: 'pass' | 'concerns' | 'fail' = 'pass', met: 'yes' | 'no' = 'yes') {
  return {
    verdict,
    summary: 'Adds the flag; prints JSON.',
    acceptance: BRIEF.acceptance.map((criterion) => ({ criterion, met, evidence: 'src/export.ts' })),
    risks: [],
    focus: ['src/export.ts'],
  };
}

export const STEP_REPORT = { summary: 'Fixed the failing test.', testsRun: [{ command: 'pnpm test', passed: true }] };

/** The new app of an onboarding run: not in the applied config (its control PR adds it). */
export const NEW_APP = 'shop';

/**
 * v0.3 §3.4: an onboarding run as V3-10 and V3-14 leave it after the `onboard` step, `waiting
 * (ci)` with two open pull requests: the new repo's (`AGENTS.md`) and the control repo's (written
 * by the service, its number in `runs.control_pr_number`). `setControlPr` writes that column (no
 * store query writes it yet).
 */
export async function onboardingRun(
  h: Harness,
  setControlPr: (runId: string, n: number) => Promise<void>,
  /** The new app (default `NEW_APP`); one open onboarding per app name (the store's rule). */
  app: string = NEW_APP,
): Promise<{ run: Run; item: WorkItem; appRepo: Repo; appPr: Pr; controlPr: Pr }> {
  const appRepo: Repo = { owner: h.forge.owner.login, name: `shop-${Math.random().toString(36).slice(2, 8)}` };
  await h.forge.addRepo(appRepo, { 'README.md': 'shop\n', 'src/index.ts': 'export {};\n' });
  const { run, item, pr } = await waitingRun(h, { app, repo: appRepo, onboardRepo: appRepo });
  const branch = controlBranch(item.key, run.id);
  await h.forge.pushAs(h.repo, branch, {
    authorId: h.forge.appId,
    files: { '.factory/onboarding/shop/onboarding-report.md': '# Onboarding report\n' },
  });
  const controlPr = await h.forge.openOrUpdatePR(h.repo, { branch, title: 'Onboard shop', body: 'report' });
  await setControlPr(run.id, controlPr.number);
  return {
    run: (await h.ctx.store.getRun(run.id)) as Run,
    item: (await h.ctx.store.getWorkItem(item.id)) as WorkItem,
    appRepo,
    appPr: pr,
    controlPr,
  };
}

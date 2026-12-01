// Test support: a ServiceContext on the real store and the seams fakes, with WP-12's executor and
// run control and WP-13's publisher stubbed (the plan's wave-2 rule: cross-module calls are
// stubbed in unit tests). A run is brought to `waiting (ci)` with an open PR, as the worker
// would leave it after the build step.
import { Readable } from 'node:stream';
import {
  type Actor,
  briefSha256,
  type CorePack,
  type DraftBrief,
  type EffectiveConfig,
  mask,
  type Run,
  type RunReason,
  type SpecApi,
  type StepInputSource,
  type Store,
  TERMINAL_RUN_STATES,
  type WorkItem,
  unbuiltSpecParts,
} from '@asf/api';
import type { HarnessResult, Pr, Repo } from '@asf/seams';
import { FakeClock, FakeForge, fakeRepo } from '@asf/seams/fakes';
import {
  type AppliedConfig,
  NotWired,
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
  next: PublishResult['kind'] | 'refuse-forbidden' = 'published';
  calls = 0;
  constructor(
    private readonly store: Store,
    private readonly forge: FakeForge,
    private readonly repo: Repo,
  ) {}
  async checkout(): Promise<Readable> {
    return Readable.from([]);
  }
  async publishStep(runId: string, _stepId: string, worktree: Readable): Promise<PublishResult> {
    for await (const _ of worktree) {
      // drain
    }
    this.calls += 1;
    if (this.next === 'refuse-forbidden') return { kind: 'refused', check: 'forbidden-path', paths: ['.github/x'] };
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

export interface Harness {
  ctx: ServiceContext;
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
  const clock = new FakeClock('2026-11-30T09:00:00Z');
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
  };
  const ctx = { ...partial, gates: createGates(partial as unknown as ServiceContext) } as unknown as ServiceContext;
  (ctx as { reviewer: ServiceContext['reviewer'] }).reviewer = createReviewer(ctx);
  return { ctx, forge, clock, steps, publisher, control, repo, config, warnings, lane };
}

/** An item through accept, claim and build: run `waiting (ci)` with an open factory PR. */
export async function waitingRun(h: Harness): Promise<{ run: Run; item: WorkItem; pr: Pr }> {
  const { store } = h.ctx;
  const owner: Actor = `owner:${h.forge.owner.id}@cli`;
  const item = await store.createWorkItem({
    app: APP,
    requesterId: h.forge.owner.id,
    requesterLogin: h.forge.owner.login,
    maskedRequestText: 'add a json flag',
    textExpiresAt: new Date(Date.now() + 30 * DAY),
    actor: owner,
  });
  const draft = await store.insertDraftBrief({
    workItemId: item.id,
    body: BRIEF,
    sha256: briefSha256(BRIEF),
    expiresAt: new Date(Date.now() + 14 * DAY),
    actor: 'service',
  });
  const base = await h.forge.defaultBranch(h.repo);
  const branch = `factory/${item.key}-r1`;
  const { run: queued } = await store.acceptBrief({
    briefId: draft.id,
    version: draft.version,
    sha256: draft.sha256,
    acceptedBy: h.forge.owner.id,
    at: new Date(),
    actor: owner,
    run: {
      workItemId: item.id,
      app: APP,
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
    },
  });
  await store.claimNextRun({ workerId: 'w1', now: new Date(), leaseMs: 60_000 });
  await store.moveRun(queued.id, {
    from: 'queued',
    to: 'running',
    actor: 'service',
    item: { from: 'queued', to: 'running' },
  });
  const head = await h.forge.pushAs(h.repo, branch, {
    authorId: h.forge.appId,
    files: { 'src/export.ts': 'export const x = 2;\nexport const json = true;\n' },
  });
  const pr = await h.forge.openOrUpdatePR(h.repo, { branch, title: BRIEF.title, body: 'brief' });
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

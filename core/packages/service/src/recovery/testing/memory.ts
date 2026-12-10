// An in-memory stand-in for the store methods the crash sweep uses, with the contract semantics of
// `@asf/api`'s `Store` (state checks, `StoreConflictError`, wall time added on step end). Tests
// only: the Postgres store's own tests cover the SQL.
import {
  type Actor,
  canMoveItem,
  type EffectiveConfig,
  type ItemState,
  MAX_ATTEMPTS,
  type Repo,
  type Run,
  type RunMove,
  type RunStep,
  type StepEnd,
  type Store,
  StoreConflictError,
  type WorkItem,
} from '@asf/api';
import type { SandboxHandle } from '@asf/seams';
import type { RecoveryContext } from '../sweep.js';

export const T0 = new Date('2026-12-01T10:00:00Z');
export const SHA_A = 'a'.repeat(40);
export const SHA_B = 'b'.repeat(40);
export const APP_REPO: Repo = { owner: 'owner', name: 'app' };

export interface Ended {
  stepId: string;
  end: StepEnd;
}

export class MemoryStore {
  readonly runs = new Map<string, Run>();
  readonly items = new Map<string, WorkItem>();
  readonly steps = new Map<string, RunStep>();
  readonly texts = new Map<string, string>();
  readonly ended: Ended[] = [];
  readonly orphansFailed: string[] = [];
  readonly orphanCaps: (number | undefined)[] = [];
  readonly requeues: { runId: string; fromSha: string | null; adoptSha?: string; stepCapMs: number }[] = [];
  /** Throw this from the next `requeueRun` (once). */
  requeueError: Error | null = null;
  private n = 0;

  addRun(p: Partial<Run> & { id: string }, item: Partial<WorkItem> = {}): Run {
    const itemId = `item-${p.id}`;
    this.items.set(itemId, {
      id: itemId,
      key: `ASF-${++this.n}`,
      app: 'app',
      requesterId: 1001,
      state: 'running',
      route: 'direct',
      reason: null,
      parentId: null,
      createdAt: T0,
      updatedAt: T0,
      ...item,
    });
    const run = {
      workItemId: itemId,
      briefId: `brief-${p.id}`,
      app: 'app',
      lane: 'request',
      agent: 'core:implementer',
      trigger: 'request',
      state: 'running',
      waitKind: null,
      reason: null,
      route: 'seat',
      spendNote: 'seat, uncounted',
      isolationDelivered: 'poc-vm',
      egressDelivered: 'open',
      harnessType: 'claude-code',
      harnessVersion: '1.0.0',
      modelTier: 'tier/coding-mid',
      modelId: 'model',
      factoryCommit: 'c'.repeat(40),
      appCommit: 'd'.repeat(40),
      branch: `factory/${p.id}`,
      headSha: null,
      prNumber: null,
      tier: null,
      fixSteps: 0,
      turns: 0,
      wallMs: 0,
      claimedBy: null,
      claimedAt: null,
      expiresAt: null,
      attempts: 0,
      questionTextId: null,
      answerTextId: null,
      controlPrNumber: null,
      specsTextId: null,
      createdAt: T0,
      ...p,
    } as Run;
    this.runs.set(run.id, run);
    return run;
  }

  addStep(p: Partial<RunStep> & { id: string }): RunStep {
    const step: RunStep = {
      runId: null,
      workItemId: 'item-x',
      seq: 1,
      kind: 'build',
      state: 'running',
      exitCode: null,
      turns: null,
      reportedCostUsd: null,
      commitSha: null,
      mcpTokenHash: null,
      startedAt: T0,
      endedAt: null,
      ...p,
    };
    this.steps.set(step.id, step);
    return step;
  }

  private moveItem(id: string, to: ItemState): void {
    const item = this.items.get(id);
    if (item && canMoveItem(item.state, to)) this.items.set(id, { ...item, state: to });
  }

  private endStep(id: string, end: StepEnd): RunStep {
    const s = this.steps.get(id);
    if (s?.state !== 'running') throw new StoreConflictError('state', 'step is not running');
    const done = { ...s, state: end.state, endedAt: T0 };
    this.steps.set(id, done);
    this.ended.push({ stepId: id, end });
    if (s.runId) {
      const r = this.runs.get(s.runId);
      if (r) this.runs.set(r.id, { ...r, wallMs: r.wallMs + end.wallMs });
    }
    return done;
  }

  /** The subset of `Store` the sweep calls; anything else throws. */
  asStore(): Store {
    const impl: Partial<Store> = {
      listRuns: async (f) => [...this.runs.values()].filter((r) => !f.states || f.states.includes(r.state)),
      listSteps: async (f) => [...this.steps.values()].filter((s) => s.runId === f.runId),
      getRun: async (id) => this.runs.get(id) ?? null,
      getWorkItem: async (id) => this.items.get(id) ?? null,
      getText: async (id) => this.texts.get(id) ?? null,
      getRunningStep: async () => [...this.steps.values()].find((s) => s.state === 'running') ?? null,
      getRunningSteps: async () => [...this.steps.values()].filter((s) => s.state === 'running'),
      finishStep: async (id, end: StepEnd, _actor: Actor) => this.endStep(id, end),
      failOrphanStep: async (id, _actor, capMs) => {
        const s = this.steps.get(id);
        if (s?.state !== 'running') return null;
        this.orphansFailed.push(id);
        this.orphanCaps.push(capMs);
        const done = { ...s, state: 'failed' as const };
        this.steps.set(id, done);
        return done;
      },
      moveRun: async (id, m: RunMove) => {
        const r = this.runs.get(id);
        const from = Array.isArray(m.from) ? m.from : [m.from];
        if (!r || !from.includes(r.state)) throw new StoreConflictError('state', 'run moved');
        const next = { ...r, state: m.to, reason: m.reason ?? null };
        this.runs.set(id, next);
        if (m.item) this.moveItem(r.workItemId, m.item.to);
        return next;
      },
      requeueRun: async (i) => {
        if (this.requeueError) {
          const e = this.requeueError;
          this.requeueError = null;
          throw e;
        }
        const r = this.runs.get(i.runId);
        if (r?.state !== 'running') throw new StoreConflictError('state', 'not running');
        if (r.attempts >= MAX_ATTEMPTS) throw new StoreConflictError('attempts', 'used up');
        if (r.headSha !== i.fromSha) throw new StoreConflictError('sha', 'not the head');
        for (const s of [...this.steps.values()]) {
          if (s.runId === r.id && s.state === 'running') {
            // As the real store: charged to the last heartbeat, never the downtime after it.
            const seen = Math.min(i.now.getTime(), (s.seenAt ?? s.startedAt).getTime());
            const elapsed = Math.max(0, seen - s.startedAt.getTime());
            this.endStep(s.id, {
              state: 'killed',
              exitCode: null,
              timedOut: false,
              turns: null,
              reportedCostUsd: null,
              permissionDenials: 0,
              errorCode: null,
              wallMs: Math.min(elapsed, i.stepCapMs),
            });
          }
        }
        const cur = this.runs.get(r.id) as Run;
        const next: Run = {
          ...cur,
          state: 'queued',
          attempts: cur.attempts + 1,
          claimedBy: null,
          claimedAt: null,
          ...(i.adoptSha !== undefined ? { headSha: i.adoptSha } : {}),
        };
        this.runs.set(r.id, next);
        this.moveItem(r.workItemId, 'queued');
        this.requeues.push({
          runId: i.runId,
          fromSha: i.fromSha,
          ...(i.adoptSha !== undefined ? { adoptSha: i.adoptSha } : {}),
          stepCapMs: i.stepCapMs,
        });
        return next;
      },
    };
    return new Proxy(impl, {
      get(target, prop) {
        const v = Reflect.get(target, prop);
        if (v === undefined && typeof prop === 'string') {
          return () => {
            throw new Error(`MemoryStore: ${prop} is not used by the sweep`);
          };
        }
        return v;
      },
    }) as Store;
  }
}

export class FakeBranches {
  /** Branch heads by `owner/name` then branch. */
  readonly heads = new Map<string, Map<string, string>>();
  reads = 0;
  down = false;

  set(repo: Repo, branch: string, sha: string): void {
    const k = `${repo.owner}/${repo.name}`;
    const m = this.heads.get(k) ?? new Map<string, string>();
    m.set(branch, sha);
    this.heads.set(k, m);
  }

  async listBranches(r: Repo): Promise<{ name: string; sha: string; authorId: number | null }[]> {
    this.reads += 1;
    if (this.down) throw new Error('forge down');
    return [...(this.heads.get(`${r.owner}/${r.name}`) ?? new Map<string, string>())].map(([name, sha]) => ({
      name,
      sha,
      authorId: null,
    }));
  }
}

export class FakeSandboxes {
  readonly handles: SandboxHandle[] = [];
  readonly destroyed: string[] = [];
  down = false;

  async list(runId?: string): Promise<SandboxHandle[]> {
    if (this.down) throw new Error('vm down');
    return this.handles.filter((h) => runId === undefined || h.runId === runId);
  }

  async destroy(h: SandboxHandle): Promise<void> {
    if (this.down) throw new Error('vm down');
    this.destroyed.push(h.id);
    const i = this.handles.indexOf(h);
    if (i >= 0) this.handles.splice(i, 1);
  }
}

/** The minimum configuration the sweep reads: the app's repo and the run timeout. */
export function configWith(timeoutMinutes: number): EffectiveConfig {
  return {
    apps: { app: { repo: APP_REPO } },
    runner: { timeoutMinutes },
    policy: { ceilings: { timeoutMinutes } },
  } as unknown as EffectiveConfig;
}

export interface SweepEnv {
  store: MemoryStore;
  forge: FakeBranches;
  sandbox: FakeSandboxes;
  config: { current: EffectiveConfig | null };
  now: { at: Date };
  logs: { level: string; event: string; fields?: Record<string, unknown> }[];
  ctx: () => RecoveryContext;
}

export function sweepEnv(): SweepEnv {
  const store = new MemoryStore();
  const forge = new FakeBranches();
  const sandbox = new FakeSandboxes();
  const config: { current: EffectiveConfig | null } = { current: configWith(60) };
  const now = { at: new Date(T0.getTime() + 10 * 60_000) };
  const logs: SweepEnv['logs'] = [];
  const log = (level: string) => (event: string, fields?: Record<string, unknown>) => {
    logs.push({ level, event, fields });
  };
  const s = store.asStore();
  const c = {
    store: s,
    forge,
    sandbox,
    factory: { current: () => config.current },
    clock: { now: () => now.at, sleep: async () => undefined },
    log: { info: log('info'), warn: log('warn'), error: log('error') },
  } as unknown as RecoveryContext;
  return { store, forge, sandbox, config, now, logs, ctx: () => c };
}

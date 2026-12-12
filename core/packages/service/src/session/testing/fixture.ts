// Test support for the session lane (V2-4): `FakeForge` (real temp git repos), an in-memory store
// holding only what the session module reads and writes, and stubs for the `Reviewer` (V2-5),
// run control and gates (the wave-B rule: cross-module calls are stubbed in unit tests).
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  type Brief,
  type EffectiveConfig,
  type LogEntryInput,
  parseLogEntry,
  type Repo,
  type RunLogEntry,
  type RunStep,
  type Store,
  type WorkItem,
} from '@asf/api';
import { git, type Pr } from '@asf/seams';
import { FakeClock, FakeForge, fakeRepo } from '@asf/seams/fakes';
import type {
  AppliedConfig,
  CiCheckResult,
  Gates,
  Reviewer,
  ReviewHeadResult,
  RunControl,
  ServiceConfig,
  ServiceLogger,
} from '../../context.js';
import { createSessionLane } from '../lane.js';
import type { SessionTickCtx } from '../tick.js';

export const APP = 'my-app';
export const OWNER = { login: 'owner', id: 1001 };
export const OTHER_ID = 2002;

export function effectiveConfig(repo: Repo, attended: number | null, deny: string[] = ['.env*']): EffectiveConfig {
  return {
    commit: 'c'.repeat(40),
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
    attended: attended === null ? null : { maxOpenPRs: attended },
    apps: { [APP]: { repo } },
    policy: {
      decisionDoors: ['cli', 'console'],
      name: 'local',
      apps: { [APP]: { triggers: ['request'] } },
      areas: [],
      approveMerge: { maxLines: 200, require: ['factory/verify'] },
      ceilings: { maxTurns: 80, timeoutMinutes: 60, maxOpenPRs: 3, models: ['tier/coding-mid'] },
      deny,
    },
    models: { provider: 'anthropic', plan: 'seat', tiers: { 'tier/coding-mid': 'model-x' } },
  };
}

export function serviceConfig(repo: Repo, over: Partial<ServiceConfig> = {}): ServiceConfig {
  return {
    controlRepo: repo,
    owner: OWNER,
    githubApp: { appId: 1, clientId: 'c', privateKeyPath: '/nonexistent' },
    postgres: { url: 'postgres:///unused' },
    vm: { sshTarget: 'vm', sshKeyPath: '/nonexistent' },
    ports: { api: 0, mcp: 0 },
    dailyRunCap: 10,
    harnessBinaryPath: '/opt/asf/harness/2.1.3/claude',
    extraUsageOffConfirmedAt: '2026-11-01',
    apiTokenPath: '/nonexistent',
    workerId: 'w1',
    environment: 'local',
    ...over,
  };
}

/** Only the store methods the session module uses; everything else throws if touched. */
export class MemoryStore {
  readonly items: WorkItem[] = [];
  readonly briefs: Brief[] = [];
  readonly steps: RunStep[] = [];
  readonly log: RunLogEntry[] = [];
  runsStartedToday = 0;
  private nextLogId = 1;
  constructor(private readonly clock: FakeClock) {}

  addItem(key: string, opts: { app?: string; requesterId?: number; accepted?: boolean } = {}): WorkItem {
    const now = this.clock.now();
    const item: WorkItem = {
      id: randomUUID(),
      key,
      app: opts.app ?? APP,
      requesterId: opts.requesterId ?? OWNER.id,
      state: 'cancelled',
      route: 'direct',
      reason: 'killed',
      parentId: null,
      createdAt: now,
      updatedAt: now,
    };
    this.items.push(item);
    if (opts.accepted !== false) {
      this.briefs.push({
        id: randomUUID(),
        workItemId: item.id,
        version: 1,
        status: 'accepted',
        body: { route: 'direct', title: 't', intent: 'i', acceptance: ['a'], questions: [] },
        sha256: 'a'.repeat(64),
        acceptedBy: OWNER.id,
        acceptedAt: now,
        expiresAt: now,
      } as Brief);
    }
    return item;
  }

  /** What the executor does for a run-less verify step (V2-7). */
  startSessionStep(workItemId: string, commitSha: string): RunStep {
    const step: RunStep = {
      id: randomUUID(),
      runId: null,
      workItemId,
      seq: this.steps.length + 1,
      kind: 'verify',
      state: 'ok',
      exitCode: 0,
      turns: 1,
      reportedCostUsd: null,
      commitSha,
      mcpTokenHash: null,
      startedAt: this.clock.now(),
      endedAt: this.clock.now(),
    };
    this.steps.push(step);
    return step;
  }

  sessionReviews(): Extract<RunLogEntry, { event: 'session.review' }>[] {
    return this.log.filter((e): e is Extract<RunLogEntry, { event: 'session.review' }> => e.event === 'session.review');
  }

  asStore(): Store {
    const impl: Partial<Store> = {
      getWorkItemByKey: async (key) => this.items.find((i) => i.key === key) ?? null,
      getAcceptedBrief: async (id) => this.briefs.find((b) => b.workItemId === id && b.status === 'accepted') ?? null,
      listSessionVerifySteps: async (workItemId, commitSha) =>
        this.steps.filter((s) => s.workItemId === workItemId && s.commitSha === commitSha && s.runId === null),
      countSessionVerifyStepsSince: async (since) =>
        this.steps.filter((s) => s.runId === null && s.kind === 'verify' && s.startedAt >= since).length,
      countRunsStartedSince: async () => this.runsStartedToday,
      appendLog: async (entry: LogEntryInput) => {
        const parsed = parseLogEntry(entry);
        const id = this.nextLogId++;
        this.log.push({ ...parsed, id, at: this.clock.now() } as RunLogEntry);
        return id;
      },
      listLog: async (f) =>
        this.log
          .filter((e) => (f.workItemId === undefined || e.workItemId === f.workItemId) && e.id > (f.afterId ?? 0))
          .slice(0, f.limit ?? 1000),
    };
    return new Proxy(impl as Store, {
      get(target, prop, recv) {
        const v = Reflect.get(target, prop, recv);
        if (v === undefined && typeof prop === 'string') throw new Error(`MemoryStore.${prop} is not stubbed`);
        return v;
      },
    });
  }
}

/** A scripted `Reviewer`: records each call; makes the step row as the executor would; posts a comment. */
export class StubReviewer implements Reviewer {
  readonly calls: { workItemId: string; pr: Pr; briefId: string }[] = [];
  /** What each call's `stillWanted` answered after the step (true when the caller gave none). */
  readonly stillWanted: boolean[] = [];
  next: (Partial<ReviewHeadResult> & {
    throws?: Error;
    noStep?: boolean;
    during?: () => Promise<void>;
    /** Runs after the comment and `onPosted` (review m7: a crash right after posting). */
    afterPost?: () => Promise<void>;
  })[] = [];
  constructor(
    private readonly store: MemoryStore,
    private readonly forge: FakeForge,
  ) {}
  async reviewHead(i: {
    workItemId: string;
    runId?: string;
    repo: Repo;
    pr: Pr;
    briefId: string;
    stillWanted?: () => Promise<boolean>;
    onPosted?: (verdict: 'pass' | 'concerns' | 'fail') => Promise<void>;
  }) {
    this.calls.push({ workItemId: i.workItemId, pr: i.pr, briefId: i.briefId });
    const s = this.next.shift() ?? {};
    if (!s.noStep) this.store.startSessionStep(i.workItemId, i.pr.headSha);
    await s.during?.();
    if (s.throws) throw s.throws;
    if (s.noStep) return { posted: false, statusSet: null, verdict: null, ...(s.reason ? { reason: s.reason } : {}) };
    // As V2-5's Reviewer: the caller's check just before posting; false posts nothing.
    const wanted = i.stillWanted ? await i.stillWanted() : true;
    this.stillWanted.push(wanted);
    const posted = wanted && (s.posted ?? true);
    const verdict = s.verdict !== undefined ? s.verdict : posted ? 'pass' : null;
    if (posted) {
      await this.forge.comment(i.repo, i.pr.number, `review brief for ${i.pr.headSha}`);
      if (verdict !== null) await i.onPosted?.(verdict);
      await s.afterPost?.();
    }
    return { posted, statusSet: s.statusSet ?? (posted ? 'success' : null), verdict } satisfies ReviewHeadResult;
  }
}

export class StubControl implements RunControl {
  isPaused = false;
  async kill(): Promise<void> {}
  async appKilled(): Promise<boolean> {
    return false;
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

export class StubGates implements Gates {
  ci: CiCheckResult = { passed: true, treeSha: 'd'.repeat(40), failures: [] };
  async ciCheck(): Promise<CiCheckResult> {
    return this.ci;
  }
  tier(): never {
    throw new Error('not used');
  }
  autoMergeReport(): never {
    throw new Error('not used');
  }
}

export class RecordingLog implements ServiceLogger {
  readonly lines: { level: string; event: string; fields?: Record<string, unknown> }[] = [];
  info(event: string, fields?: Record<string, unknown>): void {
    this.lines.push({ level: 'info', event, ...(fields ? { fields } : {}) });
  }
  warn(event: string, fields?: Record<string, unknown>): void {
    this.lines.push({ level: 'warn', event, ...(fields ? { fields } : {}) });
  }
  error(event: string, fields?: Record<string, unknown>): void {
    this.lines.push({ level: 'error', event, ...(fields ? { fields } : {}) });
  }
}

export interface Env {
  ctx: SessionTickCtx;
  forge: FakeForge;
  repo: Repo;
  clock: FakeClock;
  store: MemoryStore;
  reviewer: StubReviewer;
  control: StubControl;
  gates: StubGates;
  log: RecordingLog;
  /** Swap the applied config (null: none applied). */
  setConfig(c: EffectiveConfig | null): void;
  config(): EffectiveConfig | null;
  /** Pushes `session/<key>` (or `branch`) as the owner and opens a ready pull request. */
  sessionPr(
    key: string,
    opts?: { files?: Record<string, string>; draft?: boolean; authorId?: number; branch?: string },
  ): Promise<Pr>;
  cleanup(): Promise<void>;
}

export async function makeEnv(opts: { attended?: number | null; files?: Record<string, string> } = {}): Promise<Env> {
  const forge = new FakeForge({ owner: OWNER });
  const repo = fakeRepo(OWNER.login);
  await forge.addRepo(repo, opts.files ?? { 'README.md': '# app\n', 'AGENTS.md': 'Be careful.\n' });
  const clock = new FakeClock('2026-12-01T09:00:00Z');
  const store = new MemoryStore(clock);
  const reviewer = new StubReviewer(store, forge);
  const control = new StubControl();
  const gates = new StubGates();
  const log = new RecordingLog();
  let current: EffectiveConfig | null = effectiveConfig(repo, opts.attended === undefined ? 2 : opts.attended);
  const factory: AppliedConfig = {
    current: () => current,
    refresh: async () => ({ applied: false, commit: '', problems: [] }),
    lastProblems: () => [],
  };
  const base = { config: serviceConfig(repo), forge, factory };
  const ctx: SessionTickCtx = {
    ...base,
    store: store.asStore(),
    clock,
    control,
    gates,
    reviewer,
    sessionLane: createSessionLane(base),
    log,
  };
  return {
    ctx,
    forge,
    repo,
    clock,
    store,
    reviewer,
    control,
    gates,
    log,
    setConfig: (c) => {
      current = c;
    },
    config: () => current,
    async sessionPr(key, o = {}) {
      const branch = o.branch ?? `session/${key}`;
      const authorId = o.authorId ?? OWNER.id;
      await forge.pushAs(repo, branch, { authorId, files: o.files ?? { [`${key}.txt`]: `${key}\n` } });
      return forge.openPrAs(repo, { branch, title: `work on ${key}`, authorId, draft: o.draft ?? false });
    },
    cleanup: () => forge.cleanup(),
  };
}

/**
 * Commits raw tree entries (any mode: links `120000`, gitlinks `160000`) on top of `branch` in the
 * fake's origin and moves the branch. `content` is a blob's bytes, or for a gitlink the commit SHA.
 */
export async function commitEntries(
  forge: FakeForge,
  repo: Repo,
  branch: string,
  entries: { path: string; mode: string; content: string }[],
): Promise<string> {
  const origin = forge.originDir(repo);
  const parent = (await git(['rev-parse', `refs/heads/${branch}`], { gitDir: origin })).stdout.trim();
  const tmp = await mkdtemp(join(tmpdir(), 'asf-session-index-'));
  const env = { GIT_INDEX_FILE: join(tmp, 'index') };
  try {
    await git(['read-tree', parent], { gitDir: origin, env });
    const lines: string[] = [];
    for (const e of entries) {
      const id =
        e.mode === '160000'
          ? e.content
          : (await git(['hash-object', '-w', '--stdin'], { gitDir: origin, input: e.content })).stdout.trim();
      lines.push(`${e.mode} ${id}\t${e.path}\0`);
    }
    await git(['update-index', '-z', '--index-info'], { gitDir: origin, env, input: lines.join('') });
    const tree = (await git(['write-tree'], { gitDir: origin, env })).stdout.trim();
    const sha = (await git(['commit-tree', tree, '-p', parent, '-m', 'raw entries'], { gitDir: origin })).stdout.trim();
    await git(['update-ref', `refs/heads/${branch}`, sha], { gitDir: origin });
    return sha;
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}

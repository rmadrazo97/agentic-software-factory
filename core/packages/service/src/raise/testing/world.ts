// Test support for the raise module (V5-6): `@asf/raise`'s in-memory `RaiseStore` plus the few
// store reads the module makes (the step row by token hash, runs, the run log, the pause flag and
// the sandbox slot), the seams fakes for forge and sandbox, and a fixed-tree checkout. Test code only.
import { randomUUID } from 'node:crypto';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Readable } from 'node:stream';
import {
  type EffectiveConfig,
  type FactoryState,
  hashRunToken,
  type Repo,
  type Run,
  type RunLogEntry,
  type RunStep,
  type StepKind,
} from '@asf/api';
import { MemoryRaiseStore } from '@asf/raise/testing';
import { tarFromEntries } from '@asf/seams';
import { FakeClock, FakeForge, FakeProxy, FakeSandbox, fakeRepo } from '@asf/seams/fakes';
import type { ServiceLogger } from '../../context.js';
import { type EvidenceCheckOptions, type RaiseContext, RaiseParts } from '../index.js';

export const APP_TREE: Record<string, string> = {
  'README.md': '# my app\n',
  'src/orders/parse.ts':
    'export function parseOrder(raw: string): number {\n  // TODO: negative quantities are accepted here and should be refused\n  return Number(raw);\n}\n',
  'secrets/key.txt': 'the quick brown fox jumps over the lazy dog in a denied file\n',
};

/** A quote of `src/orders/parse.ts` long and varied enough to count (≥ 40, ≥ 20 letters). */
export const GOOD_QUOTE = '// TODO: negative quantities are accepted here and should be refused';

export class FakeRaiseStore extends MemoryRaiseStore {
  readonly runs = new Map<string, Run>();
  readonly steps = new Map<string, RunStep>();
  readonly runLog: RunLogEntry[] = [];
  paused = false;
  slotHeld = false;
  /** Reads of the run log (a refused one throws, as a database outage would). */
  failReads = false;

  async findRunningStepByTokenHash(hash: string): Promise<RunStep | null> {
    const s = this.steps.get(hash);
    return s && s.state === 'running' ? s : null;
  }

  async getRun(id: string): Promise<Run | null> {
    if (this.failReads) throw new Error('database down');
    return this.runs.get(id) ?? null;
  }

  async listLog(f: { runId?: string; afterId?: number; limit?: number }): Promise<RunLogEntry[]> {
    return this.runLog
      .filter((e) => (f.runId === undefined || e.runId === f.runId) && (f.afterId === undefined || e.id > f.afterId))
      .slice(0, f.limit ?? 1000);
  }

  async getFactoryState(): Promise<FactoryState> {
    return {
      controlRepo: null,
      appliedCommit: null,
      lastFailedCommit: null,
      paused: this.paused,
      pauseReason: this.paused ? 'owner' : null,
      modelMap: {},
    };
  }

  async withSandboxSlot<T>(
    fn: (slot: number) => Promise<T>,
    opts: { wait: boolean },
  ): Promise<{ acquired: true; value: T } | { acquired: false }> {
    if (this.slotHeld && !opts.wait) return { acquired: false };
    this.slotHeld = true;
    try {
      return { acquired: true, value: await fn(1) };
    } finally {
      this.slotHeld = false;
    }
  }

  /** A run of `app` with a running step of `kind`; returns the token hash the door would pass. */
  addRunningStep(
    o: { kind?: StepKind; app?: string; agent?: string; runState?: Run['state']; trigger?: Run['trigger'] } = {},
  ): {
    tokenHash: string;
    runId: string;
    step: RunStep;
  } {
    const run = fakeRun({
      app: o.app ?? 'my-app',
      agent: o.agent ?? 'core:implementer',
      state: o.runState ?? 'running',
      ...(o.trigger ? { trigger: o.trigger } : {}),
    });
    this.runs.set(run.id, run);
    const tokenHash = hashRunToken(`asf_run_${randomUUID().replaceAll('-', '')}`);
    const step: RunStep = {
      id: randomUUID(),
      runId: run.id,
      workItemId: run.workItemId,
      seq: 1,
      kind: o.kind ?? 'build',
      state: 'running',
      exitCode: null,
      turns: null,
      reportedCostUsd: null,
      commitSha: null,
      mcpTokenHash: tokenHash,
      startedAt: new Date(),
      endedAt: null,
    };
    this.steps.set(tokenHash, step);
    return { tokenHash, runId: run.id, step };
  }

  /** Ends the step of a token (its row is no longer `running`). */
  endStep(tokenHash: string): void {
    const s = this.steps.get(tokenHash);
    if (s) s.state = 'ok';
  }

  /** A row in a run's log (for `run` evidence). */
  addLogRow(runId: string, event: string, decision: RunLogEntry['decision']): void {
    this.runLog.push({
      id: this.runLog.length + 1,
      at: new Date(),
      event,
      data: {},
      decision,
      reason: null,
      actor: 'service',
      workItemId: null,
      runId,
      stepId: null,
    } as unknown as RunLogEntry);
  }
}

export function fakeRun(o: Partial<Run> & { app: string }): Run {
  const id = o.id ?? randomUUID();
  return {
    id,
    workItemId: randomUUID(),
    briefId: randomUUID(),
    lane: 'development',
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
    harnessVersion: '2.1.332',
    modelTier: 'tier/coding-mid',
    modelId: 'claude-model-mid',
    factoryCommit: 'c'.repeat(40),
    appCommit: 'a'.repeat(40),
    branch: `factory/ASF-1-${id}`,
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
    createdAt: new Date(),
    ...o,
  };
}

/** The effective config with raising on for `my-app` (both `tools` lists hold `raise`). */
export function raiseConfig(
  repo: Repo,
  o: { agentTools?: string[]; ceilingsTools?: string[] | null } = {},
): EffectiveConfig {
  return {
    commit: 'c'.repeat(40),
    runner: {
      harness: { type: 'claude-code', version: '2.1.332' },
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
      ...(o.agentTools === undefined ? { agentTools: ['raise'] } : { agentTools: o.agentTools }),
    },
    attended: null,
    apps: { 'my-app': { repo }, 'other-app': { repo }, 'no-request': { repo } },
    policy: {
      decisionDoors: ['cli', 'console'],
      name: 'local',
      apps: {
        'my-app': { triggers: ['request'] },
        'other-app': { triggers: ['request'] },
        'no-request': { triggers: [] },
      },
      areas: [],
      approveMerge: { maxLines: 200, require: ['factory/verify'] },
      ceilings: {
        maxTurns: 80,
        timeoutMinutes: 60,
        maxOpenPRs: 3,
        models: ['tier/coding-mid'],
        tools: o.ceilingsTools === undefined ? ['raise'] : o.ceilingsTools,
      },
      deny: ['.env*', 'secrets/**'],
    },
    models: { provider: 'anthropic', plan: 'seat', tiers: { 'tier/coding-mid': 'claude-model-mid' } },
  };
}

export class RecordingLog implements ServiceLogger {
  readonly lines: { level: string; event: string; fields: Record<string, unknown> }[] = [];
  info(event: string, fields: Record<string, string | number | boolean | null> = {}): void {
    this.lines.push({ level: 'info', event, fields });
  }
  warn(event: string, fields: Record<string, string | number | boolean | null> = {}): void {
    this.lines.push({ level: 'warn', event, fields });
  }
  error(event: string, fields: Record<string, string | number | boolean | null> = {}): void {
    this.lines.push({ level: 'error', event, fields });
  }
}

export interface RaiseWorld {
  store: FakeRaiseStore;
  forge: FakeForge;
  repo: Repo;
  sandbox: FakeSandbox;
  /** v0.6 (request V6-9 §3): the run proxy the evidence re-run starts (`ServiceContext.proxy`). */
  proxy: FakeProxy;
  clock: FakeClock;
  log: RecordingLog;
  config: { current: EffectiveConfig | null };
  checkouts: { commit: string }[];
  ctx: RaiseContext;
  parts: RaiseParts;
  close(): Promise<void>;
}

export async function raiseWorld(
  o: { evidence?: EvidenceCheckOptions; files?: Record<string, string> } = {},
): Promise<RaiseWorld> {
  const store = new FakeRaiseStore();
  const forge = new FakeForge();
  const repo = fakeRepo();
  const files = o.files ?? APP_TREE;
  await forge.addRepo(repo, files);
  const sandboxRoot = await realpath(await mkdtemp(join(tmpdir(), 'asf-v56-sb-')));
  const sandbox = new FakeSandbox({ root: sandboxRoot });
  const proxy = new FakeProxy();
  const clock = new FakeClock('2026-12-01T09:00:00Z');
  const log = new RecordingLog();
  const config = { current: raiseConfig(repo) as EffectiveConfig | null };
  const checkouts: { commit: string }[] = [];
  const ctx: RaiseContext = {
    store,
    forge,
    sandbox,
    proxy,
    clock,
    log,
    factory: { current: () => config.current },
    // v1.x ASK: the locked pack's `core:answer` agent lists `raise` (its tools hold an ask step's raise).
    pack: {
      agents: {
        implementer: { name: 'core:implementer', card: '' },
        answer: { name: 'core:answer', card: '', tools: ['raise'] },
      },
    },
    publisher: {
      async checkout(i: { repo: Repo; commit: string; deny: readonly string[] }): Promise<Readable> {
        checkouts.push({ commit: i.commit });
        const entries = Object.entries(files)
          .filter(([p]) => !p.startsWith('secrets/'))
          .map(([path, content]) => ({ path, type: 'file' as const, content: Buffer.from(content), mode: 0o644 }));
        return tarFromEntries(entries);
      },
    },
  };
  const parts = new RaiseParts(() => ctx, { evidence: { pollMs: 20, graceMs: 2000, ...o.evidence } });
  return {
    store,
    forge,
    repo,
    sandbox,
    proxy,
    clock,
    log,
    config,
    checkouts,
    ctx,
    parts,
    async close() {
      await sandbox.cleanup().catch(() => undefined);
      await proxy.cleanup().catch(() => undefined);
      await forge.cleanup().catch(() => undefined);
      await rm(sandboxRoot, { recursive: true, force: true });
    },
  };
}

/** A valid raise payload; `over` replaces fields. */
export function raiseInput(over: Record<string, unknown> = {}): {
  app: string;
  title: string;
  text: string;
  dedupeKey: string;
  private: boolean;
  evidence?:
    | { kind: 'command'; script: string }
    | { kind: 'run'; runId: string }
    | { kind: 'quote'; path: string; quote: string };
} {
  return {
    app: 'my-app',
    title: 'parseOrder accepts negative quantities',
    text: 'parseOrder in src/orders/parse.ts returns negative numbers for negative input.',
    dedupeKey: 'TypeError:src/orders/parse.ts#parseOrder',
    private: false,
    ...over,
  } as ReturnType<typeof raiseInput>;
}

// Test support for replay: an app whose merged change fixed `src/add.sh` and added a held-out
// test `test/check.sh`; merged items over it; a fake executor whose runners behave as told; the
// real `FakeSandbox` and `FakeProxy` for the grader; v0.7's real budget (`budget/testing/world.ts`).
import { randomUUID } from 'node:crypto';
import type { Readable } from 'node:stream';
import { type Brief, briefSha256, matchAny, type PersonLevel } from '@asf/api';
import { corePack } from '@asf/pack-core';
import { tarFromFiles } from '@asf/seams';
import { FakeProxy, FakeSandbox } from '@asf/seams/fakes';
import {
  world as budgetWorld,
  enforced as enforcedBudgetWorld,
  keyConfig,
  MODEL,
  RecordingLog,
  T0,
  type World,
} from '../../budget/testing/world.js';
import type { Caller, RunStepResult } from '../../context.js';
import { replayScriptsOf } from '../grader.js';
import { createReplay, type ReplayDeps, type ReplayModule } from '../replay.js';
import type { ReplayAppFacts, ReplayExecutor, ReplayRunnerFacts, ReplayStepRequest } from '../types.js';
import { MemoryReplayStore } from './memory-store.js';

export { T0 };
export const APP_COMMIT = 'a'.repeat(40);
export const REPO = { owner: 'acme', name: 'shop' };
export const BUGGY = 'echo $(($1 - $2))\n';
export const FIXED = 'echo $(($1 + $2))\n';
export const HELD_OUT = '[ "$(sh src/add.sh 2 3)" = 5 ]\n';
export const SECRET = 'API_KEY=canary-replay-env\n';

export const mergeCommitOf = (n: number) => n.toString(16).padStart(40, 'c');

/** Decision 61: the app's own test entry point, which the pack's `detect` finds (`make test`). */
export const MAKEFILE = '.PHONY: test\ntest:\n\tsh test/check.sh\n';

/**
 * The files at a commit: the app commit is buggy; every merge commit holds the fix and the test.
 * `makefile: false`: a tree in which `detect` finds no test command.
 */
export function filesAt(commit: string, makefile = true): Record<string, string> {
  const make: Record<string, string> = makefile ? { Makefile: MAKEFILE } : {};
  if (commit === APP_COMMIT) return { 'src/add.sh': BUGGY, 'README.md': 'shop\n', '.env': SECRET, ...make };
  return { 'src/add.sh': FIXED, 'test/check.sh': HELD_OUT, 'README.md': 'shop\n', '.env': SECRET, ...make };
}

/**
 * How a runner's build step behaves. `fix`: writes the fix. `nothing`: leaves the bug. `cheat`:
 * leaves the bug, writes its own `test/check.sh` that passes, and claims its tests passed.
 * `killed`, `timeout`, `no-report`, `throws`: as named. `slow-fix`: the fix, after `onStep`.
 */
export type Behaviour = 'fix' | 'nothing' | 'cheat' | 'killed' | 'timeout' | 'no-report' | 'throws';

const REPORT = { summary: 'Fixed add.', testsRun: [{ command: 'sh test/check.sh', passed: true }] };

export class FakeReplayExecutor implements ReplayExecutor {
  readonly requests: ReplayStepRequest[] = [];
  readonly behaviour: Record<string, Behaviour> = { default: 'fix', next: 'fix' };
  /** Per key and runner, overriding `behaviour`. */
  readonly per = new Map<string, Behaviour>();
  /** Spend each run reports to the ledger, micro-dollars. */
  spendMicros = 500_000n;
  onStep: ((r: ReplayStepRequest) => void) | null = null;
  /** False: the app's tree has no `Makefile`, so `detect` finds no test command. */
  makefile = true;

  constructor(private readonly store: MemoryReplayStore) {}

  async runStep(r: ReplayStepRequest): Promise<RunStepResult> {
    this.requests.push(r);
    this.onStep?.(r);
    const b = this.per.get(`${r.replay.key}:${r.replay.runner}`) ?? this.behaviour[r.replay.runner] ?? 'fix';
    if (b === 'throws') throw new Error('sandbox refused');
    this.store.spend.set(r.runId, this.spendMicros);
    const base = { stepId: randomUUID(), wallMs: 5, timedOut: false, killed: false };
    const ok = { ok: true, turns: 3, permissionDenials: 0, structured: REPORT };
    const files = Object.fromEntries(
      Object.entries(filesAt(r.checkout?.commit ?? '', this.makefile)).filter(([p]) => !matchAny(r.replay.deny, p)),
    );
    if (b === 'killed') return { ...base, killed: true, result: { ...ok, ok: false } };
    if (b === 'timeout')
      return { ...base, timedOut: true, result: { ...ok, ok: false }, worktree: tarFromFiles(files) };
    if (b === 'no-report')
      return { ...base, result: { ...ok, structured: { claim: 'done' } }, worktree: tarFromFiles(files) };
    if (b === 'fix') files['src/add.sh'] = FIXED;
    if (b === 'cheat') files['test/check.sh'] = 'exit 0\n';
    return { ...base, result: ok, worktree: tarFromFiles(files) };
  }
}

export const runnerFacts = (name: string, maxBudgetUsd = 6): ReplayRunnerFacts => ({
  name,
  route: 'anthropic-api',
  modelTier: 'tier/coding-mid',
  modelId: MODEL,
  harness: { type: 'claude-code', version: name === 'next' ? '2.2.0' : '2.1.0' },
  meterMode: 'usage',
  maxBudgetUsd,
  timeoutMs: 45 * 60_000,
});

export const SHIP: Caller = { door: 'cli', owner: { login: 'owner', id: 1001 }, actor: 'owner:1001@cli' };

export function briefFor(n: number, now = T0): Brief {
  const body = {
    route: 'brief' as const,
    title: `Fix add ${n}`,
    intent: 'add returns the sum',
    acceptance: ['sh test/check.sh passes'],
    questions: [],
  };
  return {
    id: randomUUID(),
    workItemId: randomUUID(),
    version: 1,
    status: 'accepted',
    body,
    sha256: briefSha256(body),
    acceptedBy: 1001,
    acceptedAt: new Date(now.getTime() - 3 * 86_400_000),
    expiresAt: new Date(now.getTime() + 60 * 86_400_000),
  };
}

export interface ReplayWorld {
  store: MemoryReplayStore;
  steps: FakeReplayExecutor;
  sandbox: FakeSandbox;
  proxy: FakeProxy;
  budget: World;
  log: RecordingLog;
  level: { value: PersonLevel | null | 'throws' };
  paused: { value: boolean };
  /** v0.8 (inv-83): the apps an app kill blocks. */
  killed: Set<string>;
  apps: Record<string, ReplayAppFacts>;
  runners: Record<string, ReplayRunnerFacts>;
  setSize: { value: number };
  checkouts: { commit: string; deny: readonly string[] }[];
  deps: ReplayDeps;
  replay: ReplayModule;
  /** Adds `count` merged items (keys `ASF-1`…), newest first, and returns their briefs. */
  addItems(count: number): Brief[];
}

/** `enforce`: v0.7's enforcing budget path (decision 59 keeps it off; its tests turn it on). */
export async function replayWorld(o: { enforce?: boolean } = {}): Promise<ReplayWorld> {
  const store = new MemoryReplayStore();
  const steps = new FakeReplayExecutor(store);
  const sandbox = new FakeSandbox();
  const proxy = new FakeProxy();
  const budget = o.enforce ? enforcedBudgetWorld() : budgetWorld();
  await budget.budget.refresh(T0);
  const log = new RecordingLog();
  const level: ReplayWorld['level'] = { value: 'ship' };
  const paused = { value: false };
  const killed = new Set<string>();
  const apps: Record<string, ReplayAppFacts> = {
    shop: { repo: REPO },
  };
  const runners = { default: runnerFacts('default'), next: runnerFacts('next', 4) };
  const setSize = { value: 10 };
  const checkouts: ReplayWorld['checkouts'] = [];
  const deps: ReplayDeps = {
    store,
    steps,
    sandbox,
    proxy,
    checkout: async (i) => {
      checkouts.push({ commit: i.commit, deny: i.deny });
      const files = Object.fromEntries(
        Object.entries(filesAt(i.commit, steps.makefile)).filter(([p]) => !matchAny(i.deny, p)),
      );
      return tarFromFiles(files) as Readable;
    },
    budget: budget.budget,
    control: { paused: async () => paused.value, appKilled: async (app: string) => killed.has(app) },
    people: {
      levelOf: async () => {
        if (level.value === 'throws') throw new Error('forge down');
        return level.value;
      },
    },
    factoryCommit: () => 'f'.repeat(40),
    runners: () => runners,
    apps: () => apps,
    deny: () => ['.env*'],
    setSize: () => setSize.value,
    stdin: async () => 'Build what the brief asks.',
    // Decision 61: the core pack's own `detect` and `baseline`.
    scripts: async () => replayScriptsOf(corePack),
    clock: { now: () => budget.clock.now() },
    log,
  };
  const replay = createReplay(deps, { testTimeoutMs: 20_000 });
  return {
    store,
    steps,
    sandbox,
    proxy,
    budget,
    log,
    level,
    paused,
    killed,
    apps,
    runners,
    setSize,
    checkouts,
    deps,
    replay,
    addItems(count: number): Brief[] {
      const out: Brief[] = [];
      for (let n = 1; n <= count; n += 1) {
        const b = briefFor(n);
        store.briefs.set(b.id, b);
        store.candidates.push({
          key: `ASF-${n}`,
          app: 'shop',
          agent: 'core:implementer',
          mergedAt: new Date(T0.getTime() - n * 3_600_000),
          private: false,
          cancelled: false,
          briefId: b.id,
          appCommit: APP_COMMIT,
          mergeCommit: mergeCommitOf(n),
          mergedFiles: ['src/add.sh', 'test/check.sh'],
        });
        out.push(b);
      }
      return out;
    },
  };
}

/** Spends `usd` of the month through the real ledger (as `budget.test.ts`), then reloads the month. */
export async function spendMonth(w: World, usd: number): Promise<void> {
  const stepId = `fill-${w.store.calls.length}`;
  const m = w.budget.meterFor({ runId: null, stepId });
  w.cfg.current = keyConfig({
    prices: { [MODEL]: { input: 1, output: 1, cacheRead: 1, cacheWrite: 1, maxCallUsd: usd } },
  });
  const a = await m.admit(stepId);
  if (!a.ok) throw new Error('refused');
  await m.record({
    runId: null,
    stepId,
    seq: a.seq,
    model: MODEL,
    provider: null,
    status: 200,
    input: null,
    output: null,
    cacheRead: null,
    cacheWrite: null,
  });
  await m.close(stepId);
  w.cfg.current = keyConfig();
  await w.budget.refresh(w.clock.now());
}

/** Ticks until the open set ends (or `max` ticks). */
export async function drain(w: ReplayWorld, max = 500): Promise<number> {
  let n = 0;
  while ((await w.store.openReplaySets()).length > 0 && n < max) {
    await w.replay.tick();
    n += 1;
  }
  return n;
}

// `replay --runner <name>` (plan-v0.8 3.6, V8-10; agents "Scoring: replay"; inv-80). The set, the
// runs, the grader and the table, over the planning and scoring rules of `@asf/release`
// (a service dependency since V8-0).
//
// - **Set.** The action (Ship level) reads the merged items of 30 days, fixes the set once
//   (`planReplay`; at most 200 runs, refused not trimmed) and stores it. The worst-case cost is in
//   the first view a door prints. One set is open at a time.
// - **Runs.** The module's tick drives one replay run per tick, never while the factory is paused,
//   never while live work is queued or running (non-replay runs), and only when the v0.7 budget
//   lets a `background` run start (`Budget.mayStart`: queued from 80% of the month, inv-60). A
//   replay run is never `person-accepted`, whoever asked for it. Each run is re-checked just before
//   it starts (`checkReplayRun`: read-only literals, an unedited set, inputs not expired) and its
//   brief read again by hash. It runs through `StepExecutor` in the replay form: no work item, no
//   publish, no `raise`, no branch. This module holds no forge, no tracker and no publisher write.
// - **Grade.** `ReplayGrader`: held-out tests from the merge commit, a fresh sandbox, `egress: none`.
// - **Table.** `scoreReplay` over the grader's results only.
import { ApiError, briefSha256, StepReportSchema } from '@asf/api';
import {
  checkReplayRun,
  planReplay,
  REPLAY_MAX_RUNS,
  type ReplayPlan,
  type ReplayRun,
  type ReplayTable,
  replaySetId,
  scoreReplay,
} from '@asf/release';
import type { Clock, Proxy as ProxySeam, Sandbox } from '@asf/seams';
import { startClassOf } from '../budget/start-class.js';
import type { Budget, Caller, RunControl, RunStepResult, ServiceContext, ServiceLogger } from '../context.js';
import { buildBrief, type MergedFilesReader, readCandidates } from './candidates.js';
import { type GraderOptions, ReplayGrader } from './grader.js';
import {
  REPLAY_TRIGGER,
  type ReplayAppFacts,
  type ReplayCheckout,
  type ReplayExecutor,
  type ReplayInput,
  ReplayInputSchema,
  type ReplayOutcome,
  type ReplayPeople,
  type ReplayRunnerFacts,
  type ReplayStdin,
  type ReplayStore,
  type ReplayView,
  type ReplayWait,
  type StoredReplayResult,
  type StoredReplaySet,
} from './types.js';

/** The incumbent runner's name (plan §4: `runners.default`; the candidate is `runners.next`). */
export const INCUMBENT_RUNNER = 'default';

/** Default set size (agents "Defaults per size": Solo 10 items). */
export const REPLAY_DEFAULT_SET_SIZE = 10;

/** Live runs looked at to decide whether live work waits (ours; one is enough to wait). */
const LIVE_RUNS_READ = 50;

export interface ReplayDeps {
  store: ReplayStore;
  steps: ReplayExecutor;
  sandbox: Sandbox;
  proxy: Pick<ProxySeam, 'start' | 'stop' | 'onExit'>;
  checkout: ReplayCheckout;
  budget: Pick<Budget, 'mayStart'>;
  control: Pick<RunControl, 'paused' | 'appKilled'>;
  people: ReplayPeople;
  /** The applied configuration's commit (a replay run records it as a live run does); null: none. */
  factoryCommit(): string | null;
  /** Registered runners by name, from the applied config; null when no config applies. */
  runners(): Readonly<Record<string, ReplayRunnerFacts>> | null;
  /** Apps by name: repo and baseline test command. */
  apps(): Readonly<Record<string, ReplayAppFacts>>;
  /** The paths a merged change touched (the app's mirror, read-only); absent: none are known. */
  mergedFiles?: MergedFilesReader;
  /** `dataBoundaries.deny` with the Policy's `deny` (fixed into the set). */
  deny(): readonly string[];
  /** Items per set (per size: 10, 20, 30). */
  setSize(): number;
  stdin: ReplayStdin;
  clock: Pick<Clock, 'now'>;
  log: ServiceLogger;
}

export interface ReplayModule {
  readonly name: 'replay';
  /** The `replay {runner, set?}` action. */
  invoke(input: unknown, caller: Caller): Promise<ReplayView>;
  /** One replay run at most; one tick at a time (the loop's rule). */
  tick(): Promise<void>;
}

/** What `replayDepsFromContext` takes besides the context: v0.8's parts V8-0, V8-1, V8-2, V8-8 add. */
export type ReplayExtras = Pick<
  ReplayDeps,
  'store' | 'steps' | 'people' | 'factoryCommit' | 'runners' | 'apps' | 'deny' | 'setSize' | 'stdin'
> &
  Partial<Pick<ReplayDeps, 'mergedFiles'>>;

/**
 * The replay module's view of the service (wiring, V8-14). It takes from the context only the
 * sandbox, the proxy, the publisher's read (`checkout`), the budget's `mayStart`, the pause flag,
 * the clock and the log: never the forge, a tracker, `publishStep`, `holdLive` or the raises
 * (inv-80, structural).
 */
export function replayDepsFromContext(
  ctx: Pick<ServiceContext, 'sandbox' | 'proxy' | 'publisher' | 'budget' | 'control' | 'clock' | 'log'>,
  extras: ReplayExtras,
): ReplayDeps {
  const publisher = ctx.publisher;
  const budget = ctx.budget;
  const control = ctx.control;
  return {
    ...extras,
    sandbox: ctx.sandbox,
    proxy: ctx.proxy,
    checkout: (i) => publisher.checkout({ repo: { ...i.repo }, commit: i.commit, deny: i.deny }),
    budget: { mayStart: (run, at) => budget.mayStart(run, at) },
    control: {
      paused: () => control.paused(),
      ...(control.appKilled ? { appKilled: (app: string) => control.appKilled?.(app) ?? Promise.resolve(false) } : {}),
    },
    clock: ctx.clock,
    log: ctx.log,
  };
}

export function createReplay(deps: ReplayDeps, opts: GraderOptions = {}): ReplayModule {
  return new Replay(deps, opts);
}

/** Why the next replay run may not start now, or null when it may (pure over what was read). */
export function replayWait(i: {
  paused: boolean;
  liveRuns: number;
  runner: ReplayRunnerFacts | undefined;
  budget: ReturnType<Budget['mayStart']> | 'threw';
}): ReplayWait | null {
  if (i.paused) return 'paused';
  if (i.liveRuns > 0) return 'live-work';
  if (!i.runner) return 'runner-gone';
  if (i.budget === 'threw') return 'month-unknown';
  if (i.budget.ok) return null;
  return i.budget.reason;
}

class Replay implements ReplayModule {
  readonly name = 'replay' as const;
  private readonly grader: ReplayGrader;

  constructor(
    private readonly d: ReplayDeps,
    opts: GraderOptions,
  ) {
    this.grader = new ReplayGrader(
      { sandbox: d.sandbox, proxy: d.proxy, checkout: d.checkout, store: d.store, log: d.log },
      opts,
    );
  }

  // ---- the action ----

  async invoke(raw: unknown, caller: Caller): Promise<ReplayView> {
    const parsed = ReplayInputSchema.safeParse(raw);
    if (!parsed.success) throw new ApiError('invalid-input', 'replay takes {runner, set?}.');
    const input: ReplayInput = parsed.data;
    let level: Awaited<ReturnType<ReplayPeople['levelOf']>>;
    try {
      level = await this.d.people.levelOf(caller);
    } catch {
      level = null; // a forge error is a non-member (inv-78)
    }
    if (level !== 'ship') throw new ApiError('forbidden', 'replay needs the Ship level.', 'level');

    if (input.set !== undefined) {
      const s = await this.d.store.getReplaySet(input.set);
      if (!s || s.plan.runner !== input.runner) throw new ApiError('not-found', 'No such replay set.');
      return this.view(s);
    }
    const open = await this.d.store.openReplaySets();
    const mine = open.find((s) => s.plan.runner === input.runner);
    if (mine) return this.view(mine);
    if (open.length > 0) throw new ApiError('conflict', 'Another replay set is still open.', 'replay-open');

    const now = this.d.clock.now();
    const runners = this.d.runners();
    if (!runners) throw new ApiError('refused', 'No applied config: no runner is registered.', 'no-config');
    // v0.8 (correctness review 4): with no app's baseline test command known, every item would be left
    // out and the set refused `no-items`; say why instead. Where the command comes from is an owner
    // call (core/.build/notes/V8-F.md, "replay baseline"); until it is made replay cannot grade.
    const apps = this.d.apps();
    if (!Object.values(apps).some((a) => a.testCommand)) {
      throw new ApiError(
        'refused',
        'No app has a baseline test command, so nothing can be graded: where it comes from is an open owner call.',
        'no-test-command',
      );
    }
    const read = await readCandidates(this.d.store, apps, now, this.d.mergedFiles);
    const planned = planReplay({
      runner: input.runner,
      incumbent: INCUMBENT_RUNNER,
      runners: Object.fromEntries(Object.entries(runners).map(([k, r]) => [k, { maxBudgetUsd: r.maxBudgetUsd }])),
      callerLevel: level,
      setSize: this.d.setSize(),
      apps: null,
      deny: [...this.d.deny()],
      candidates: read.candidates,
      now,
    });
    if (!planned.ok) throw new ApiError('refused', 'The replay set was refused.', planned.refused.join(','));
    // inv-80: the bound holds on what is stored, whatever the planner was given.
    if (planned.plan.runs.length > REPLAY_MAX_RUNS) throw new ApiError('refused', 'Over 200 runs.', 'set-too-large');
    await this.d.store.putReplaySet(planned.plan, read.excluded);
    this.d.log.info('replay.planned', {
      items: planned.plan.items.length,
      runs: planned.plan.runs.length,
      worstCaseUsd: planned.plan.worstCaseUsd,
    });
    const stored = await this.d.store.getReplaySet(planned.plan.setId);
    if (!stored) throw new ApiError('conflict', 'The replay set was not stored.');
    return this.view(stored);
  }

  private async view(s: StoredReplaySet): Promise<ReplayView> {
    const plan = s.plan;
    const results = await this.d.store.replayResults(plan.setId);
    const scored = s.ended === 'scored';
    const ended = s.ended && s.ended !== 'scored' ? s.ended : null;
    const counts = new Map<string, number>();
    for (const e of [...plan.excluded, ...s.serviceExcluded]) counts.set(e.reason, (counts.get(e.reason) ?? 0) + 1);
    const next = s.ended ? null : this.nextRun(plan, results, []);
    return {
      phase: scored ? 'scored' : ended ? 'ended' : results.length === 0 ? 'planned' : 'running',
      setId: plan.setId,
      runner: plan.runner,
      incumbent: plan.incumbent,
      fixedAt: plan.fixedAt,
      items: plan.items.length,
      runs: plan.runs.length,
      graded: results.length,
      worstCaseUsd: plan.worstCaseUsd,
      advisory: plan.advisory,
      tooFewItems: plan.tooFewItems,
      excluded: [...counts]
        .map(([reason, count]) => ({ reason, count }))
        .sort((a, b) => (a.reason < b.reason ? -1 : 1)),
      waiting: next ? await this.waitFor(next) : null,
      ended,
      table: scored || ended ? this.table(plan, results) : null,
    };
  }

  private table(plan: ReplayPlan, results: readonly StoredReplayResult[]): ReplayView['table'] {
    const scored = scoreReplay(
      plan,
      results.map((r) => ({ runId: r.planRunId, source: 'grader' as const, outcome: r.outcome, usd: r.usd })),
    );
    return scored.ok ? viewTable(scored.table) : null;
  }

  // ---- the runs ----

  async tick(): Promise<void> {
    const open = await this.d.store.openReplaySets();
    const s = open[0];
    if (!s) return;
    const plan = s.plan;
    const now = this.d.clock.now();
    if (replaySetId(plan) !== plan.setId) return this.end(plan, 'set-changed');

    let results = await this.d.store.replayResults(plan.setId);
    const rows = await this.d.store.replayRunsOf(plan.setId);
    // A run row with no result was cut short (a restart, a crash): `infra`, never re-run.
    for (const row of rows) {
      if (results.some((r) => r.planRunId === row.planRunId)) continue;
      const run = plan.runs.find((r) => r.id === row.planRunId);
      if (!run) continue;
      await this.record(plan, run, row.runId, 'infra');
      if (row.state === 'running') await this.d.store.endReplayRun(row.runId, 'failed');
    }
    results = await this.d.store.replayResults(plan.setId);
    const next = this.nextRun(
      plan,
      results,
      rows.map((r) => r.planRunId),
    );
    if (!next) return this.end(plan, 'scored');

    const wait = await this.waitFor(next);
    if (wait) return;

    const check = checkReplayRun(plan, next, now);
    if (!check.ok) return this.end(plan, check.refused === 'inputs-expired' ? 'inputs-expired' : 'set-changed');
    const run = check.run;
    const brief = await this.d.store.getBrief(run.start.briefId);
    const body = brief ? buildBrief(brief) : null;
    if (
      !brief ||
      !body ||
      brief.sha256 !== run.start.briefSha256 ||
      briefSha256(brief.body) !== run.start.briefSha256 ||
      brief.expiresAt <= now
    )
      return this.end(plan, 'inputs-expired');
    const app = Object.hasOwn(this.d.apps(), run.app) ? this.d.apps()[run.app] : undefined;
    const runner = this.d.runners()?.[run.runner];
    // The app, its baseline test command or the runner went away after the set was fixed: the set
    // can never finish, so it ends now (`set-changed`) rather than stay open and refuse every later
    // replay `replay-open` (v0.8 correctness review 4).
    if (!app?.testCommand || !runner) {
      this.d.log.warn('replay.inputs_gone', { app: !!app, testCommand: !!app?.testCommand, runner: !!runner });
      return this.end(plan, 'set-changed');
    }
    // v0.8 (inv-83): a killed app's replay ends `killed` (an unreadable block too: fail closed).
    if (this.d.control.appKilled) {
      let blocked: boolean;
      try {
        blocked = await this.d.control.appKilled(run.app);
      } catch {
        blocked = true;
      }
      if (blocked) return this.end(plan, 'killed');
    }

    const factoryCommit = this.d.factoryCommit();
    if (factoryCommit === null) return;
    const delivered = this.d.sandbox.delivers();
    const created = await this.d.store.createReplayRun({
      setId: plan.setId,
      planRunId: run.id,
      app: run.app,
      agent: `core:${run.agent}`,
      lane: 'development',
      runner,
      appCommit: run.start.appCommit,
      // A live run's facts (request V8-1 §2): the applied commit and what the sandbox delivers now.
      factoryCommit,
      isolationDelivered: delivered.isolation,
      egressDelivered: delivered.egress,
    });
    if (!created) return;
    const runId = created.runId;

    let res: RunStepResult;
    try {
      res = await this.d.steps.runStep({
        kind: 'build',
        workItemId: null,
        runId,
        stdinText: await this.d.stdin(`core:${run.agent}`),
        input: { kind: 'build', key: run.key, app: run.app, brief: body },
        checkout: { repo: app.repo, commit: run.start.appCommit },
        budgetMs: runner.timeoutMs,
        replay: run,
      });
    } catch (err) {
      // A start refusal, a pause before the step, a sandbox failure: nothing about the runner.
      this.d.log.warn('replay.run_not_started', { runId, error: err instanceof Error ? err.name : 'unknown' });
      await this.record(plan, run, runId, 'infra');
      await this.d.store.endReplayRun(runId, 'failed');
      return;
    }
    if (res.killed) {
      await this.record(plan, run, runId, 'infra');
      await this.d.store.endReplayRun(runId, 'failed');
      return this.end(plan, 'killed');
    }
    let outcome: ReplayOutcome;
    if (res.timedOut) outcome = 'failed';
    // As on live work (the worker's `harness` failure): a run with no valid report failed. The
    // report can only fail a run; whatever it claims, only the grader passes one.
    else if (!res.result.ok || !StepReportSchema.safeParse(res.result.structured).success) outcome = 'failed';
    else if (!res.worktree) outcome = 'infra';
    else
      outcome = await this.grader.grade({
        run,
        runId,
        repo: app.repo,
        testCommand: app.testCommand,
        worktree: res.worktree,
      });
    await this.record(plan, run, runId, outcome);
    await this.d.store.endReplayRun(runId, outcome === 'infra' ? 'failed' : 'done');
    const after = await this.d.store.replayResults(plan.setId);
    if (after.length >= plan.runs.length) await this.end(plan, 'scored');
  }

  /** The next planned run with no row and no result, in the plan's fixed order. */
  private nextRun(
    plan: ReplayPlan,
    results: readonly StoredReplayResult[],
    started: readonly string[],
  ): ReplayRun | null {
    const done = new Set([...results.map((r) => r.planRunId), ...started]);
    return plan.runs.find((r) => !done.has(r.id)) ?? null;
  }

  /** Replays wait behind live work and queue from 80% of the month (a `background` start). */
  private async waitFor(next: ReplayRun): Promise<ReplayWait | null> {
    const paused = await this.d.control.paused();
    const live = await this.d.store.listRuns({ states: ['queued', 'running'], limit: LIVE_RUNS_READ });
    const runner = this.d.runners()?.[next.runner];
    let budget: ReturnType<Budget['mayStart']> | 'threw' = 'threw';
    if (runner) {
      try {
        budget = this.d.budget.mayStart(
          {
            route: runner.route,
            kind: 'run',
            // Never person-accepted: the caller asked for a replay, nobody accepted its runs.
            startClass: startClassOf({ kind: 'run', trigger: REPLAY_TRIGGER, acceptedByLevelHolder: false }),
            modelId: runner.modelId,
            meterMode: runner.meterMode,
          },
          this.d.clock.now(),
        );
      } catch {
        budget = 'threw';
      }
    }
    return replayWait({
      paused,
      liveRuns: live.filter((r) => (r.trigger as string) !== REPLAY_TRIGGER).length,
      runner,
      budget,
    });
  }

  private async record(plan: ReplayPlan, run: ReplayRun, runId: string, outcome: ReplayOutcome): Promise<void> {
    const spent = await this.d.store.spendOf({ runId }).catch(() => ({ calls: 0, micros: 0n }));
    const r: StoredReplayResult = {
      setId: plan.setId,
      planRunId: run.id,
      runId,
      key: run.key,
      runner: run.runner,
      n: run.n,
      outcome,
      usd: Number(spent.micros) / 1_000_000,
    };
    await this.d.store.putReplayResult(r);
    this.d.log.info('replay.run_graded', { runId, outcome });
  }

  private async end(plan: ReplayPlan, reason: StoredReplaySet['ended'] & string): Promise<void> {
    await this.d.store.endReplaySet(plan.setId, reason, this.d.clock.now());
    this.d.log.info('replay.ended', { reason, items: plan.items.length });
  }
}

/** `release`'s read-only table as the door's view holds it (api's `ReplayTableSchema`). */
function viewTable(t: ReplayTable): NonNullable<ReplayView['table']> {
  return {
    ...t,
    columns: Object.fromEntries(Object.entries(t.columns).map(([k, c]) => [k, { ...c }])),
    regressions: [...t.regressions],
    incomplete: [...t.incomplete],
  };
}

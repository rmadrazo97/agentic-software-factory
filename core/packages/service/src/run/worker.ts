// The run worker (plan §12 "queued" → "running" → "waiting (ci)"; plan-v0.3 §3.1 to §3.4). Each
// tick: unless paused or a step is live, claim the oldest queued run (`FOR UPDATE SKIP LOCKED`),
// run the start checks, move it to `running` (refused if a pause landed meanwhile), run the step
// sequence of its route, publish through WP-13 (unless a kill landed meanwhile), and move it on.
// A refused run stays queued unless it can never pass, and is held `START_REFUSED_HOLD_MS` before it
// is claimed again (a restart clears the hold). What would overtake it waits with it, so the queue
// order stays (inv-85): its app's other runs, or the whole queue when the run is in the fast lane or
// its refusal was for every run alike. A fast-lane run never waits with its app: it is checked when
// it is claimed. A refused `alert` or `schedule` run stops no other run. `run.start_refused` is logged
// once per run and refusal, not on every try; a run that waits behind its app's limit gets the row of
// the run it waits for. What the last try ended in is in `refusals.ts`, for `status`. A step row left
// `running` by a failed end is reaped first.
//
// Draft decision 93: one run in flight and one live step is the only shape built. `run.maxLiveSteps`
// in `service.yaml` accepts 1 alone (`liveStepsProblem` in `config.ts`) until slot VMs (one Lima VM
// per live step) and N sandbox slots exist; this worker then drives up to that many.
//
// v0.7 (plan-v0.7 3.2, 3.3, 3.6; V7-6): a claimed run that passed its checks asks the budget
// (`mayStart`, inv-60, inv-61): refused for the month, it is put on budget hold (`setBudgetHold`; the
// store no longer offers a held run, the budget's sweep releases it in resume order); unpriced, it
// stays queued. A run whose route the model map no longer selects is cancelled `route-changed`. On a
// key route the run's meter facts are fixed once, as it turns `running` (`setRunMeter`, inv-67).
// Decision 59: the budget is record-only (`BUDGET_ENFORCE` false): `mayStart` answers yes, so no run
// is held or refused for the month or a price row; this path is kept for the switch back. A run is
// held now only by the provider's own spend-limit answer (`answer-budget`, `deferRun`).
import type { Readable } from 'node:stream';
import {
  type Brief,
  type BriefInput,
  BriefUndoSchema,
  type BuildInput,
  briefInputOf,
  briefSha256,
  CI_WAIT_EXPIRY_DAYS,
  CURATOR_AGENT,
  canMoveItem,
  fixtureGlobProblem,
  fromMicros,
  type ItemRoute,
  notesPutBackLine,
  type OnboardInput,
  type OnboardReport,
  OnboardReportSchema,
  PROGRAM_SPECS_TEXT_DAYS,
  ProgramSpecsSchema,
  type Run,
  type RunFailCheck,
  type RunReason,
  type ScanInput,
  SECRET_FIXTURES_KIT_FILE,
  SOURCE_COMMIT_KIT_FILE,
  type SpecEntry,
  type SpecInput,
  SpecOutputSchema,
  START_REFUSED_HOLD_MS,
  STEP_WRITE_SCOPE,
  type StartCheck,
  type StepBlocker,
  type StepReport,
  StepReportSchema,
  StoreConflictError,
  secretFixturesFor,
  secretFixturesKitText,
  specDir,
  specPath,
  splitExplain, // AU-20
  splitVisuals,
  TERMINAL_RUN_STATES,
  TEXT_TTL_DAYS,
  undoBrief,
  type WorkItem,
  worstCaseMicros,
} from '@asf/api';
import { readTar, type TarEntry, tarFromEntries } from '@asf/seams';
import {
  type AlertStepRequest,
  type RunStepRequest,
  type RunStepResult,
  type ServiceContext,
  StartRefused,
  StepPaused,
} from '../context.js';
import { prepareUndo } from '../intake/undo.js';
import { onboardStepFacts } from '../onboard/gate.js';
import { checkReport } from '../onboard/report.js';
import { scheduleScanInput } from '../triggers/clock.js';
import { recordExplain } from '../visuals/explain.js'; // AU-20
import { recordVisuals } from '../visuals/index.js'; // AU-19
import { alertScanInput, alertStepPlace, endAlertRun, recordTriage, triageOf } from './alert-run.js';
import { parkBlocked } from './blocked.js';
import { runStartChecks, type StartCheckResult } from './checks.js';
import { parkForAccept, sameCriteria } from './criteria.js';
import { type Executor, KIT_DIR_FROM_CWD } from './executor.js';
import { meterModeFor, runBudgetUsd, runCallCap, runStartClass } from './key-route.js';
import type { ModelKeyReader } from './lease.js';
import { levelGate, parkOnLevel } from './level.js';
import { remainingBudgetMs } from './limits.js';
import type { LiveSteps } from './live.js';
import { endNoChange } from './no-change.js';
import { failRun, publishRefusalReason } from './outcome.js';
import { answersFor, wasParked } from './parked.js';
import { SandboxStartRefused, StepDeferred } from './places.js';
import { deferRun } from './proxy-lost.js';
import { type Refusal, refusalsOf } from './refusals.js';
import { type AddOnly, AGENTS_MD_LINES_MAX, CONTEXT_SEED, checkWriteScope, seedExistingIn } from './scope.js';
import { keepReport, putBackIn } from './short-memory.js';

type StartReady = Extract<StartCheckResult, { ok: true }>;
type PublishOutcome = Awaited<ReturnType<ServiceContext['publisher']['publishStep']>> | 'ended' | null;

/** Where an `onboard` step's fixed scripts go in the harness folder (`OnboardInput.scriptsDir`). */
export const ONBOARD_KIT_DIR = 'onboard-scripts';

export interface WorkerOptions {
  /** Claim lease while a claimed run is checked (default 5 minutes). */
  leaseMs?: number;
  /** Queued runs looked at per tick, so one app at its limit does not starve another (default 20). */
  maxClaimsPerTick?: number;
  /**
   * When true, `tick` starts the run and returns at once; the next tick is a no-op while it is in
   * flight (`whenIdle` awaits it). Default false: `tick` returns when the build step is done.
   * Decision 93: `run.maxLiveSteps` above 1 always detaches (up to that many runs in flight).
   */
  detach?: boolean;
  /** v0.7: the key file reader for the key route's start checks (default: the key file). */
  readKey?: ModelKeyReader;
}

/**
 * Checks that refuse every queued run alike: no point claiming the next one this tick. Never a
 * check that depends on the run itself (its model, its app's limit), or one run would block the queue.
 */
const GLOBAL_CHECKS: readonly StartCheck[] = [
  'paused',
  'extra-usage-unconfirmed',
  'daily-cap',
  'limits-over-ceiling',
  'lock',
  // v0.6: the sandbox gate reads the deployment, the adapter and the lane: the same for every run.
  'isolation-floor',
  'proxy-refused',
];

/**
 * The limits of an app: a run that waits behind one held for such a limit says the same. Its own check
 * decides at the end of that hold: `lane-full` counts one lane, and skips a run that has steps already.
 */
const APP_LIMIT_CHECKS: readonly StartCheck[] = ['lane-full', 'app-busy'];

const DAY_MS = 24 * 60 * 60 * 1000;
/** How long an onboarding run's stored report lives (M3): a crash redo comes long before. */
const ONBOARD_REPORT_TEXT_DAYS = TEXT_TTL_DAYS;

/** inv-85: the classes `claimNextRun` claims first. */
const inFastLane = (run: Run): boolean => run.startClass === 'security' || run.startClass === 'alert';

/** An `alert` or `schedule` run has no item and takes its own path: nothing waits for it. */
const isItemless = (run: Run): boolean => run.trigger === 'alert' || run.trigger === 'schedule';

export class Worker {
  /** Decision 93: the runs in flight, at most `run.maxLiveSteps` (one: the one run of plan §8). */
  private readonly inFlight = new Set<Promise<void>>();
  /** The runs this worker has moved to `running` and not yet left (between steps too). */
  private readonly current = new Set<string>();
  /**
   * Decision 93: a claim is being made. Claims stay serial: the start checks (`maxParallelRuns`,
   * `maxOpenPRs`, the daily cap, the budget) read and then act, so the next claim waits until this
   * one's run is `running` (or nothing was started).
   */
  private claiming = false;
  /** Ends the claim in progress (each tick's own: a later run's end never ends a newer claim). */
  private endClaim: () => void = () => undefined;
  /** The last refusal logged for each queued run: one that repeats is not logged again. */
  private readonly lastRefusal = new Map<string, Refusal>();
  /** The run whose last refusal was for every run alike: while it is held, nothing is claimed. */
  private refusedForAll: string | null = null;
  /** The last round ended at `maxClaims`: the next one is its second half, and reads no holds. */
  private roundCut = false;
  private readonly leaseMs: number;
  private readonly maxClaims: number;
  private readonly detach: boolean;
  private readonly readKey: ModelKeyReader | undefined;

  constructor(
    private readonly ctx: () => ServiceContext,
    private readonly steps: Pick<Executor, 'reapOrphanStep' | 'endAsks'>,
    opts: WorkerOptions = {},
    /** The live tracker (v0.3): the run is held live between its steps too (crash sweep). */
    private readonly live: LiveSteps | null = null,
    /** v0.8 (inv-83): whether an app kill blocks the app (read from the log; throws: not readable). */
    private readonly appKilled: ((app: string) => Promise<boolean>) | null = null,
  ) {
    this.leaseMs = opts.leaseMs ?? 5 * 60_000;
    this.maxClaims = opts.maxClaimsPerTick ?? 20;
    this.detach = opts.detach ?? false;
    this.readKey = opts.readKey;
  }

  async tick(): Promise<void> {
    if (this.claiming || this.inFlight.size >= this.maxLive()) return;
    this.claiming = true;
    let ended = false;
    const end = (): void => {
      if (ended) return;
      ended = true;
      this.claiming = false;
    };
    this.endClaim = end;
    const p: Promise<void> = this.claimAndRun()
      .catch((err: unknown) => {
        this.ctx().log.error('run.worker_error', { error: err instanceof Error ? err.name : 'unknown' });
      })
      .finally(() => {
        end();
        this.inFlight.delete(p);
      });
    this.inFlight.add(p);
    // Decision 93: with more than one live step, the loop's tick must not wait for a run, or no
    // second run could start; the loop's stop waits for them instead (`whenIdle`, the module's stop).
    if (!this.detach && this.maxLive() === 1) await p;
  }

  /** Decision 93: runs at once (`run.maxLiveSteps`; one slot VM each in local mode). */
  private maxLive(): number {
    return this.ctx().config.run?.maxLiveSteps ?? 1;
  }

  /** Decision 93: the claim is done once its run is `running`, or nothing started; the next may begin. */
  private claimed(): void {
    this.endClaim();
  }

  /**
   * A run this worker is driving now, if any: `running` and owned by this process even between
   * its steps (V3-13's crash sweep must leave it alone). With one slot, the one run.
   */
  liveRunId(): string | null {
    return this.current.values().next().value ?? null;
  }

  /** Decision 93: every run this worker is driving now. */
  liveRunIds(): string[] {
    return [...this.current];
  }

  /** Resolves when no run is in flight. */
  async whenIdle(): Promise<void> {
    while (this.inFlight.size > 0) await Promise.all([...this.inFlight]);
  }

  private async claimAndRun(): Promise<void> {
    const ctx = this.ctx();
    if ((await ctx.store.getFactoryState()).paused) return;
    const config = ctx.factory.current();
    if (!config) return;
    // A live step holds the slot; a `running` row nobody owns is ended here, not waited on (M5).
    if (!(await this.steps.reapOrphanStep())) return;

    // The holds of earlier rounds, read once: at their end all of them are tried again, in order. Any
    // other claim is the lease of a round that failed: it stops only its run.
    const now = ctx.clock.now();
    const refusals = refusalsOf(ctx);
    refusals.prune(now);
    const queued = this.roundCut ? null : await ctx.store.listRuns({ states: ['queued'] });
    if (queued) {
      const ids = new Set(queued.map((r) => r.id));
      for (const id of this.lastRefusal.keys()) if (!ids.has(id)) this.lastRefusal.delete(id);
    }
    const held = (queued ?? []).filter(
      (r) =>
        r.claimedBy !== null &&
        r.expiresAt !== null &&
        r.expiresAt > now &&
        refusals.isHold(r.id, r.expiresAt) &&
        !isItemless(r),
    );
    if (held.some((r) => r.id === this.refusedForAll || inFastLane(r))) return;
    this.refusedForAll = null;
    const heldApps = new Map(held.map((r) => [r.app, r.expiresAt]));
    const appLimits = new Map<string, Refusal>();
    for (const r of held) {
      const why = refusals.current(r.id, now);
      if (why && APP_LIMIT_CHECKS.includes(why.check)) appLimits.set(r.app, why);
    }

    const refused: { run: Run; why: Refusal | null }[] = [];
    let chosen: { run: Run; item: WorkItem; checks: StartReady } | null = null;
    let alert: Run | null = null;
    this.roundCut = false;
    try {
      let n = 0;
      for (; n < this.maxClaims; n += 1) {
        const run = await ctx.store.claimNextRun({
          workerId: ctx.config.workerId,
          now: ctx.clock.now(),
          leaseMs: this.leaseMs,
        });
        if (!run) break;
        // v0.8 (3.1, inv-83): an app kill blocks the app's claims.
        let blocked: boolean;
        try {
          blocked = this.appKilled ? await this.appKilled(run.app) : false;
        } catch {
          // The blocks could not be read: start nothing (fail closed); the run is held.
          ctx.log.error('run.app_blocks_unread', { runId: run.id });
          refused.push({ run, why: null });
          this.refusedForAll = run.id;
          break;
        }
        if (blocked) {
          await this.cancelRun(run.id, 'killed');
          continue;
        }
        // v0.8 agentic defence (TRG-4, VS-6): an `alert` run has no item; it takes its own path.
        // v1.x TRG: a `schedule` run too (no item; one `scan` step, as an alert run's).
        // Refused by the budget, it is held and the round goes on: it never stops the other runs.
        if (isItemless(run)) {
          const budget = await this.budgetGate(run, { brief: null, config } as unknown as StartReady);
          if (budget === 'go') {
            alert = run;
            break;
          }
          if (budget !== 'held') refused.push({ run, why: null });
          continue;
        }
        const appHold = heldApps.get(run.app);
        if (appHold && appHold > ctx.clock.now() && !inFastLane(run)) {
          // It came behind a held run of its app: it waits for the same end, then both are tried.
          // A fast-lane run is ahead of that run, so it is checked now (inv-85).
          const why = appLimits.get(run.app) ?? null;
          if (why) await this.logRefusal(run, why);
          await this.hold(run, appHold, why);
          continue;
        }
        const item = await ctx.store.getWorkItem(run.workItemId);
        if (!item) {
          refused.push({ run, why: null });
          continue;
        }
        const checks = await runStartChecks(ctx, run, item, this.readKey ? { readKey: this.readKey } : {});
        if (checks.ok) {
          // v0.7 (3.3): the month decides last; a held run leaves the queue's claimable set.
          const budget = await this.budgetGate(run, checks);
          if (budget === 'go') {
            this.lastRefusal.delete(run.id);
            refusals.end(run.id);
            chosen = { run, item, checks };
            break;
          }
          const why: Refusal | null =
            budget === 'unpriced' ? { check: 'model-not-allowed', rules: ['unpriced'] } : null;
          if (why) await this.logRefusal(run, why);
          if (budget === 'held') refusals.end(run.id);
          else refused.push({ run, why });
          continue;
        }
        const why: Refusal = { check: checks.check, rules: checks.rules };
        await this.logRefusal(run, why);
        if (checks.cancel) await this.cancelRun(run.id, checks.cancel);
        // v0.6: an adapter that cannot deliver the run's isolation fails it `isolation-unavailable`.
        else if (checks.fatal)
          await failRun(ctx, run.id, checks.check === 'isolation-floor' ? 'isolation-unavailable' : 'preflight');
        else {
          refused.push({ run, why });
          if (GLOBAL_CHECKS.includes(checks.check)) this.refusedForAll = run.id;
        }
        if (GLOBAL_CHECKS.includes(checks.check)) break;
      }
      this.roundCut = n === this.maxClaims;
    } finally {
      // One end for the whole round, so runs refused together come back together, in queue order.
      const until = new Date(ctx.clock.now().getTime() + START_REFUSED_HOLD_MS);
      for (const { run, why } of refused) await this.hold(run, until, why);
    }
    if (chosen) await this.start(chosen.run, chosen.item, chosen.checks);
    else if (alert) await this.startAlert(alert);
  }

  /** Holds a claimed run: still queued, not claimed again before `until`. `why`: what `status` may say. */
  private async hold(run: Run, until: Date, why: Refusal | null): Promise<void> {
    const ctx = this.ctx();
    refusalsOf(ctx).hold(run.id, until, why);
    await ctx.store.releaseClaim(run.id, ctx.config.workerId, until).catch(() => undefined);
  }

  /**
   * v0.8 agentic defence (VS-6; TRG-4, inv-90): an `alert` run's one `scan` step. The budget was
   * asked when the run was claimed, as for any start (class `security`); the step's own start checks
   * (lock, security pack, route, sandbox gate, no credential, model-only egress) are the executor's. A
   * refusal fails the run with its code; an alert run is never retried (its alert is in the ledger: a
   * replay is a duplicate).
   */
  private async startAlert(claimed: Run): Promise<void> {
    const ctx = this.ctx();
    const config = ctx.factory.current();
    if (!config) {
      await ctx.store.releaseClaim(claimed.id, ctx.config.workerId).catch(() => undefined);
      return;
    }
    this.current.add(claimed.id);
    const held = this.live?.register({ runId: claimed.id, workItemId: '' }) ?? null;
    try {
      let run: Run;
      try {
        run = await ctx.store.moveRun(claimed.id, {
          from: 'queued',
          to: 'running',
          actor: 'service',
          unlessPaused: true,
        });
      } catch (err) {
        if (err instanceof StoreConflictError) {
          await ctx.store.releaseClaim(claimed.id, ctx.config.workerId).catch(() => undefined);
          return;
        }
        throw err;
      }
      // Decision 93: the run is `running`; the next claim may begin.
      this.claimed();
      if (!(await this.fixMeter(run, { brief: null, config } as unknown as StartReady))) return;
      // ---- v1.x CUR (wave 2): a curator lane's scheduled run is the service's own: no step, no
      // model; it may open one pull request a person merges. Loaded only for such a run (inv-X-2).
      if (run.trigger === 'schedule' && run.agent === CURATOR_AGENT) {
        const { runCuratorRun } = await import('../context/curator.js');
        await runCuratorRun(ctx, run);
        await endAlertRun(ctx, run.id);
        return;
      }
      // ---- end v1.x CUR ----
      const triggers = ctx.defence?.triggers;
      const scheduled = run.trigger === 'schedule';
      let input: ScanInput | null;
      if (scheduled) {
        // v1.x TRG: the lane its schedule queued it for, still a `schedule` lane of this agent.
        const of = triggers?.scheduleOfRun ? await triggers.scheduleOfRun(run.id) : null;
        input = scheduleScanInput(run, config, of);
      } else {
        const sources = ctx.config.deploy?.hooks?.sources ?? [];
        const alertRow = triggers ? await triggers.alertOfRun(run.id) : null;
        input = alertScanInput(run, sources, alertRow, ctx.clock.now());
      }
      const place = alertStepPlace(config, run);
      if (!input || !place) {
        await this.logRefusal(run, { check: 'preflight', rules: ['alert-form'] });
        if (!scheduled) await recordTriage(ctx, run, 'none');
        await failRun(ctx, run.id, 'preflight');
        return;
      }
      const res = await this.execStep(run, {
        kind: 'scan',
        workItemId: null,
        runId: run.id,
        stdinText: '',
        input,
        checkout: { repo: place.repo, commit: run.appCommit },
        budgetMs: place.budgetMs,
        alert: true,
      });
      if (res === 'ended') {
        if (!scheduled) await recordTriage(ctx, run, 'none');
        return;
      }
      const verdict = triageOf(res);
      // `alert.triaged` is the alert digest's count; a scheduled scan's verdict ends its run only.
      if (!scheduled) await recordTriage(ctx, run, verdict);
      if (res.timedOut) await failRun(ctx, run.id, 'limit');
      else if (verdict === 'none') await failRun(ctx, run.id, 'harness');
      else await endAlertRun(ctx, run.id);
    } finally {
      held?.settle();
      this.current.delete(claimed.id);
    }
  }

  /**
   * `Budget.mayStart` at a run start (3.3; inv-60, inv-61). A run with steps already is a step
   * start (steps of a running run go on at 80%). `held`: refused for the month, put on budget hold
   * once (`run.budget_queued`); `unpriced`: the tier's model has no price row, the run stays queued;
   * `refused`: no answer (it threw, or the month is still loading), so nothing starts (fail closed);
   * `go`: start. After `unpriced` and `refused` the caller holds the claim, as for any refused start.
   */
  private async budgetGate(run: Run, c: StartReady): Promise<'go' | 'held' | 'unpriced' | 'refused'> {
    const ctx = this.ctx();
    const continued = (await ctx.store.listSteps({ runId: run.id })).length > 0;
    const startClass = runStartClass(run, c.brief, ctx.config.owner.id);
    let may: ReturnType<ServiceContext['budget']['mayStart']>;
    try {
      may = ctx.budget.mayStart(
        {
          route: run.route,
          kind: continued ? 'step' : 'run',
          startClass,
          modelId: run.modelId,
          meterMode: run.meterMode ?? meterModeFor(ctx.config.deploy, c.config.models.provider),
        },
        ctx.clock.now(),
      );
    } catch {
      ctx.log.error('run.budget_unavailable', { runId: run.id });
      return 'refused';
    }
    if (may.ok) return 'go';
    if (may.reason === 'unpriced') return 'unpriced';
    if (may.reason === 'month-unknown') {
      // Review fix C3: the month is loading; the run stays queued, never on budget hold (no 14-day
      // clock starts), and is asked again on its next try.
      ctx.log.info('run.month_unknown', { runId: run.id });
      return 'refused';
    }
    try {
      // The store drops the claim and writes `run.budget_queued {startClass}` (once per hold).
      await ctx.store.setBudgetHold(run.id, { held: true, startClass, actor: 'service' });
    } catch (err) {
      await ctx.store.releaseClaim(run.id, ctx.config.workerId).catch(() => undefined);
      if (!(err instanceof StoreConflictError)) throw err;
    }
    return 'held';
  }

  /**
   * On a key route, the run's meter facts as it turns `running` (3.2, inv-67): the meter mode, the
   * class, the dollar cap and count mode's call cap, set once and never recomputed (a requeued run
   * keeps them). Not stored: the run fails `preflight`, no step starts without them.
   */
  private async fixMeter(run: Run, c: StartReady): Promise<boolean> {
    if (run.route === 'seat' || run.meterMode != null) return true;
    const ctx = this.ctx();
    const brief = c.brief;
    const meterMode = meterModeFor(ctx.config.deploy, c.config.models.provider);
    try {
      await ctx.store.setRunMeter(run.id, {
        meterMode,
        startClass: runStartClass(run, brief, ctx.config.owner.id),
        budgetUsd: runBudgetUsd(c.config),
        callCap: meterMode === 'count' ? runCallCap(c.config) : null,
      });
      // Review fix C7 (plan 3.2): count mode's worst case (call cap × the largest `maxCallUsd`) is
      // printed at start; it is not a start check.
      const prices = c.config.models.prices;
      if (meterMode === 'count' && prices && Object.keys(prices).length > 0) {
        ctx.log.info('run.worst_case', {
          runId: run.id,
          calls: runCallCap(c.config),
          usd: fromMicros(worstCaseMicros(runCallCap(c.config), prices)),
        });
      }
      return true;
    } catch (err) {
      ctx.log.error('run.meter_unset', { runId: run.id, error: err instanceof Error ? err.name : 'unknown' });
      await failRun(ctx, run.id, 'preflight');
      return false;
    }
  }

  /**
   * 3.6 step 3: cancels a queued run (and its item) with `reason`; a run that moved meanwhile is
   * left. v0.8: `killed`, a claimed run of an app an app kill blocked.
   */
  private async cancelRun(runId: string, reason: 'route-changed' | 'killed'): Promise<void> {
    const ctx = this.ctx();
    const run = await ctx.store.getRun(runId);
    if (!run || TERMINAL_RUN_STATES.includes(run.state)) return;
    const item = await ctx.store.getWorkItem(run.workItemId);
    try {
      await ctx.store.moveRun(runId, {
        from: run.state,
        to: 'cancelled',
        reason,
        actor: 'service',
        // An item with a live run is never `failed` (a new run always moves its item to `queued` first), so
        // `failed -> cancelled` (allowed for the owner's `cancel` since #239) is unreachable here.
        ...(item && canMoveItem(item.state, 'cancelled') ? { item: { from: item.state, to: 'cancelled' } } : {}),
      });
    } catch (err) {
      if (!(err instanceof StoreConflictError)) throw err;
      await ctx.store.releaseClaim(runId, ctx.config.workerId).catch(() => undefined);
    }
  }

  private async logRefusal(run: Run, { check, rules }: Refusal): Promise<void> {
    const last = this.lastRefusal.get(run.id);
    if (last?.check === check && last.rules.join(',') === rules.join(',')) return;
    this.lastRefusal.set(run.id, { check, rules });
    await this.ctx().store.appendLog({
      event: 'run.start_refused',
      data: { check, rules },
      // An item-less run (alert, schedule) reads `''` here: its row names no item (else the insert fails).
      workItemId: run.workItemId === '' ? null : run.workItemId,
      runId: run.id,
      stepId: null,
      decision: 'refused',
      reason: null,
      actor: 'service',
    });
  }

  private async start(claimed: Run, item: WorkItem, checks: StartReady): Promise<void> {
    const ctx = this.ctx();
    // Registered for the whole sequence (no step row, no sandbox): V3-13's sweep sees the run as
    // live in this process between its steps, and a kill still reaches each step's own entry.
    // Lifecycle review L2: registered before the move, so no sweep can find the run `running`
    // and not live, even with `detach`.
    this.current.add(claimed.id);
    const held = this.live?.register({ runId: claimed.id, workItemId: claimed.workItemId }) ?? null;
    try {
      let run: Run;
      try {
        // Invariant 16 (M1): the move reads the pause flag under a share lock, so a pause (or a
        // `kill --all`) during the start checks leaves the run queued.
        run = await ctx.store.moveRun(claimed.id, {
          from: 'queued',
          to: 'running',
          actor: 'service',
          unlessPaused: true,
          item: { from: 'queued', to: 'running' },
        });
      } catch (err) {
        // Paused, or killed, between the claim and here.
        if (err instanceof StoreConflictError) {
          await ctx.store.releaseClaim(claimed.id, ctx.config.workerId).catch(() => undefined);
          return;
        }
        throw err;
      }
      // Decision 93: the run is `running`; the next claim may begin.
      this.claimed();
      if (!(await this.fixMeter(run, checks))) return;
      await this.sequence(run, item, checks);
    } finally {
      held?.settle();
      this.current.delete(claimed.id);
    }
  }

  /**
   * The step sequence of the run's route (plan-v0.3 §3.1, §3.2, §3.4). `direct`, `brief`:
   * `build`. `spec`: `spec` (questions park the run; changed criteria wait for an accept), then
   * `build` with `specPath`. `program`: `spec` with 1 to 5 specs, no `build`. `onboard`: one
   * `onboard` step, the control-repo pull request, then the app-repo pull request. Each ends in
   * `waiting (ci)` once something is published. A run queued again (an answer, an accept, a crash
   * requeue) continues from where its steps say, on its branch head (`resumePoint`): a lost `fix`
   * goes back to the poller, a published final step goes straight to CI. An undo (its brief says so)
   * has one `undo` step instead, with no agent.
   */
  private async sequence(run: Run, item: WorkItem, c: StartReady): Promise<void> {
    const resume = await resumePoint(this.ctx(), run, c.route);
    if (resume === 'ci') {
      await this.toCi(run.id);
      return;
    }
    if (resume === 'lost-fix') {
      await this.fixLost(run.id);
      return;
    }
    if (c.brief.body.undo) {
      await this.undoStep(run, item, c);
      return;
    }
    if (c.route === 'onboard') {
      await this.onboardStep(run, item, c);
      return;
    }
    if (c.route === 'spec' || c.route === 'program') {
      if (!(await specDecided(this.ctx(), run))) {
        const r = await this.specStep(run, item, c);
        if (r === 'ended') return;
      }
      if (c.route === 'program') {
        await this.toCi(run.id);
        return;
      }
    }
    await this.buildStep(run, item, c);
  }

  /**
   * V1 plan, item 7: the service's own step. Git works the undo out again, on the head the accepted
   * brief names (the same commit as the one offered), and it is published as a step's work is. It
   * holds the sandbox slot as every step does, and uses no sandbox. Only what the person accepted goes
   * out: any other brief text, head (a retry starts from the newest one) or result is refused. Work merged
   * since is not a reason: the tests and the approval of the pull request cover the two together.
   */
  private async undoStep(claimedRun: Run, item: WorkItem, c: StartReady): Promise<void> {
    const ctx = this.ctx();
    const run = await this.fresh(claimedRun.id);
    const undo = c.brief.body.undo;
    if (!run || !undo) return;
    const refuse = async (why: string) => {
      ctx.log.warn('run.undo_refused', { runId: run.id, why });
      const moved = why !== 'brief' && why !== 'error';
      await failRun(ctx, run.id, 'preflight', moved ? { check: 'undo-moved' } : {});
    };
    // A brief stored before the result was part of it does not parse.
    const valid = BriefUndoSchema.safeParse(undo).success;
    if (!valid || briefSha256(undoBrief(undo)) !== c.brief.sha256) return refuse('brief');
    if (run.appCommit !== undo.head) return refuse('head');
    if ((await this.levelHolds(run, item.id)) === 'ended') return;

    // It takes a slot like any step: a question gives its own up (`endAsks`).
    const taking = this.live?.register({ runId: run.id, workItemId: item.id, step: true }) ?? null;
    this.steps.endAsks();
    const slotWork = ctx.store.withSandboxSlot(
      async (slot) => {
        if (!(await this.stillRunning(run.id))) return null; // killed while it waited for the slot
        if (await ctx.control.paused()) {
          await failRun(ctx, run.id, 'interrupted'); // as any step's (invariant 16)
          return null;
        }
        const ids = { runId: run.id, workItemId: item.id };
        const step = await ctx.store.startStep({ ...ids, kind: 'undo', mcpTokenHash: null, slot, actor: 'service' });
        const t0 = ctx.clock.now().getTime();
        // Held live, so a kill waits for the step row to end.
        return ctx.steps.holdLive({ ...ids, stepId: step.id }, async () => {
          let worktree: Readable | null = null;
          let why: string = 'error';
          try {
            const { gitDir } = await ctx.forge.mirror(c.repo);
            // Pushed before a crash, after these same checks: only its pull request is left to open.
            const u =
              run.headSha !== null
                ? ({ kind: 'pushed', commit: run.headSha } as const)
                : await prepareUndo(c.config, { app: run.app, repo: c.repo, gitDir }, undo);
            // The brief names the result, and how many changes go away: nothing else is published.
            if (u.kind !== 'ready' && u.kind !== 'pushed') why = u.kind;
            else if (u.kind === 'ready' && u.tree !== undo.tree) why = 'tree';
            else if (u.kind === 'ready' && undo.kind === 'go-back' && u.commits.length !== undo.changes)
              why = 'changes';
            else {
              const from = { repo: c.repo, deny: c.config.policy.deny, apps: [run.app] };
              // The parent's checkout first: the publisher keeps the deny list it went out with. Both
              // are read to the end here, as the executor does: an unread one keeps its git process.
              await readTar(await ctx.publisher.checkout({ ...from, commit: startCommit(run) }));
              worktree = tarFromEntries(await readTar(await ctx.publisher.checkout({ ...from, commit: u.commit })));
            }
          } catch (err) {
            ctx.log.error('run.undo_error', { runId: run.id, ...publishErrorFields(err) });
          }
          await ctx.store.finishStep(
            step.id,
            {
              state: worktree ? 'ok' : 'failed',
              exitCode: null,
              timedOut: false,
              turns: null,
              reportedCostUsd: null,
              permissionDenials: 0,
              errorCode: null,
              wallMs: Math.max(0, ctx.clock.now().getTime() - t0),
            },
            'service',
          );
          return { stepId: step.id, worktree, why };
        });
      },
      { wait: true },
    );
    const held = await slotWork.finally(() => taking?.settle());
    const done = held.acquired ? held.value : null;
    if (!done) return;
    if (!done.worktree) return refuse(done.why);
    // The publisher compares the tree too: the settings may change in between, and a commit pushed before a
    // crash is taken by its ID alone.
    const pub = await this.publish(run, done.stepId, done.worktree, null, undo.tree);
    if (pub !== 'ended' && pub?.kind === 'other-tree') return refuse('tree');
    // Redone after a crash that came between its push and its pull request: nothing is left to push.
    if ((await this.published(run.id, pub, run.headSha !== null)) === 'ok') await this.toCi(run.id);
  }

  private async buildStep(claimedRun: Run, item: WorkItem, c: StartReady): Promise<void> {
    const ctx = this.ctx();
    const run = await this.fresh(claimedRun.id);
    if (!run) return;
    // GH-115 part 3: an adjust's settled answers reach the run's first step; on route Spec that is
    // the `spec` step, so `build` reads them only on the routes it is first on.
    let settled: SpecInput['answers'];
    if (c.route !== 'spec') {
      const prior = await answersFor(ctx, run);
      if (!prior) {
        await failRun(ctx, run.id, 'harness', { check: 'answers-missing' });
        return;
      }
      settled = prior.answers;
    }
    const input: BuildInput = {
      kind: 'build',
      key: item.key,
      app: run.app,
      brief: briefInput(c.brief),
      ...(c.route === 'spec' ? { specPath: specPath(item.key) } : {}),
      ...(settled ? { answers: settled } : {}),
    };
    const res = await this.execStep(run, {
      kind: 'build',
      workItemId: item.id,
      runId: run.id,
      stdinText: c.pack.stdin.build,
      input,
      checkout: { repo: c.repo, commit: startCommit(run) },
      budgetMs: remainingBudgetMs(run, c.config),
    });
    if (res === 'ended') return;

    if (res.timedOut) {
      // §7, §12: at the limit, publish what exists, then fail with `limit`.
      let reason: 'limit' | ReturnType<typeof publishRefusalReason> = 'limit';
      if (res.worktree) {
        const pub = await this.publish(run, res.stepId, res.worktree);
        if (pub === 'ended') return;
        if (pub?.kind === 'refused') reason = publishRefusalReason(pub.check);
      }
      await failRun(ctx, run.id, reason);
      return;
    }

    const report = res.result.ok ? StepReportSchema.safeParse(res.result.structured) : null;
    if (!report?.success) {
      await failRun(ctx, run.id, 'harness', { check: report ? 'report-parse' : 'no-report' });
      return;
    }
    if (report.data.blocker) {
      // GH-143: the step could not clear a blocker. Nothing is published and no pull request is
      // opened or updated; the run parks `waiting (blocked)` on the owner with the masked reason.
      await this.parkOnBlocker(run, res.stepId, report.data.blocker);
      return;
    }
    if (!res.worktree) {
      await failRun(ctx, run.id, 'sandbox', { check: 'no-worktree' });
      return;
    }
    // The validated claim goes into the PR body (§6 "Agent's claim (not verified)"); WP-13 masks it.
    const pub = await this.publish(run, res.stepId, res.worktree, report.data);
    if (pub && pub !== 'ended')
      await keepReport(ctx, run.id, res.stepId, report.data, { outcome: pub.kind }, putBackIn(pub));
    // A build redone after a crash whose first try was already on the pull request may add nothing.
    const redo = run.attempts > 0 && run.prNumber !== null && (await this.ranBefore(run.id, 'build', res.stepId));
    if (pub && pub !== 'ended' && pub.kind === 'unchanged' && !redo) {
      // GH-105: nothing to review; the step's reason (or its absence) is recorded, never `harness`.
      const own = pub.notesPutBack
        ? { kind: 'no-change' as const, reason: notesPutBackLine(pub.notesPutBack), next: 'close' as const }
        : undefined;
      await endNoChange(ctx, run, res.stepId, report.data.noChange ?? own);
      return;
    }
    if ((await this.published(run.id, pub, redo)) === 'ok') await this.toCi(run.id);
  }

  /** GH-143: parks the run on its build step's blocker; a kill meanwhile (not `running`) wins. */
  private async parkOnBlocker(run: Run, stepId: string, blocker: StepBlocker): Promise<void> {
    const ctx = this.ctx();
    try {
      await parkBlocked(ctx, run, stepId, 'build', blocker);
    } catch (err) {
      if (err instanceof StoreConflictError && err.code === 'state') return; // killed meanwhile
      ctx.log.error('run.block_failed', { runId: run.id, error: err instanceof Error ? err.name : 'unknown' });
      await failRun(ctx, run.id, 'harness', { check: 'park-failed' });
    }
  }

  /** Whether the run has a step of `kind` other than `stepId` (the step is a redo). */
  private async ranBefore(runId: string, kind: RunStepRequest['kind'], stepId: string): Promise<boolean> {
    return (await this.ctx().store.listSteps({ runId })).some((s) => s.kind === kind && s.id !== stepId);
  }

  /**
   * Lifecycle review H1: the run's `fix` step was lost to a crash and nothing of it was published.
   * The fix is not redone blind here (its inputs are forge facts: the failed checks, the owner's
   * review): the run goes back to waiting on CI with the lost fix uncounted, and the review that
   * asked for it is reopened (`fix.lost { reviewId }`), so the poller starts the fix again.
   */
  private async fixLost(runId: string): Promise<void> {
    const ctx = this.ctx();
    const run = await this.fresh(runId);
    if (!run) return;
    const started = (await ctx.store.listLog({ runId, limit: 1000 })).filter((e) => e.event === 'fix.started').at(-1);
    const reviewId = started?.event === 'fix.started' ? started.data.reviewId : undefined;
    // AU-12: a lost conflict fix is uncounted from its own budget (`fix.lost { cause }`), not `fixSteps`.
    const conflict = started?.event === 'fix.started' && started.data.cause === 'conflict';
    const fixSteps = conflict ? run.fixSteps : Math.max(0, run.fixSteps - 1);
    try {
      await ctx.store.tx(async (q) => {
        await q.updateRun(runId, { fixSteps });
        await q.appendLog({
          event: 'fix.lost',
          data: {
            fixSteps,
            ...(reviewId !== undefined ? { reviewId } : {}),
            ...(conflict ? { cause: 'conflict' as const } : {}),
          },
          workItemId: run.workItemId,
          runId,
          stepId: null,
          decision: 'info',
          reason: null,
          actor: 'service',
        });
        await q.moveRun(runId, {
          from: 'running',
          to: 'waiting',
          waitKind: 'ci',
          expiresAt: new Date(ctx.clock.now().getTime() + CI_WAIT_EXPIRY_DAYS * DAY_MS),
          actor: 'service',
        });
      });
    } catch (err) {
      if (!(err instanceof StoreConflictError)) throw err;
    }
  }

  /**
   * One `spec` step (§3.1 steps 1 to 6, §3.2). `continue` when the spec is on the branch and its
   * criteria are the accepted ones; `ended` when the run parked, failed or was killed.
   */
  private async specStep(claimedRun: Run, item: WorkItem, c: StartReady): Promise<'continue' | 'ended'> {
    const ctx = this.ctx();
    const run = await this.fresh(claimedRun.id);
    if (!run) return 'ended';
    const prior = await answersFor(ctx, run);
    if (!prior) {
      // Answered, but the texts are gone or do not pair: no step on a partial answer.
      await failRun(ctx, run.id, 'harness', { check: 'answers-missing' });
      return 'ended';
    }
    const dir = specDir(item.key);
    const input: SpecInput = {
      kind: 'spec',
      key: item.key,
      app: run.app,
      brief: briefInput(c.brief),
      specDir: dir,
      // Request V3-4: the step writes `SPEC.md` (spec) or numbered specs (program).
      route: c.route === 'program' ? 'program' : 'spec',
      ...(prior.answers ? { answers: prior.answers } : {}),
    };
    const scope = [`${dir}/**`];
    const commit = startCommit(run);
    const res = await this.execStep(run, {
      kind: 'spec',
      workItemId: item.id,
      runId: run.id,
      stdinText: c.pack.stdin.spec,
      input,
      // §3.1 step 4: the second step starts from the branch head, or `app_commit` if nothing was pushed.
      checkout: { repo: c.repo, commit },
      budgetMs: remainingBudgetMs(run, c.config),
      writeScope: scope,
    });
    if (res === 'ended') return 'ended';
    // A spec cut short is not published: it would be a contract nobody finished writing.
    if (res.timedOut) {
      await failRun(ctx, run.id, 'limit');
      return 'ended';
    }
    // AU-19: offered visuals are split off before the strict validation (not offered: as before).
    const split = splitVisuals(res.result.structured, res.visualsOffered === true);
    const ex = splitExplain(split.rest, res.explainOffered === true); // AU-20
    const parsed = res.result.ok ? SpecOutputSchema.safeParse(ex.rest) : null;
    if (!parsed?.success) {
      await failRun(ctx, run.id, 'harness', { check: parsed ? 'report-parse' : 'no-report' });
      return 'ended';
    }
    const out = parsed.data;
    if (res.visualsOffered && split.visuals !== null) {
      await recordVisuals(ctx, { item, stepId: res.stepId, stepKind: 'spec', raw: split.visuals });
    }
    // AU-20: the planned design's explainer, as the spec draws it (no refs yet).
    if (res.explainOffered && ex.explain !== null) {
      await recordExplain(ctx, { item, stepId: res.stepId, stepKind: 'spec', raw: ex.explain, pr: null });
    }
    if (out.status === 'questions') {
      // §3.1 step 4: one round only; more questions fail the run.
      if (await wasParked(ctx, run)) {
        await failRun(ctx, run.id, 'harness', { check: 'more-questions' });
        return 'ended';
      }
      try {
        await ctx.parked.park(run.id, res.stepId, out.questions);
      } catch (err) {
        if (err instanceof StoreConflictError && err.code === 'state') return 'ended'; // killed meanwhile
        ctx.log.error('run.park_failed', { runId: run.id, error: err instanceof Error ? err.name : 'unknown' });
        await failRun(ctx, run.id, 'harness', { check: 'park-failed' });
      }
      return 'ended';
    }
    if (
      !specPathsValid(
        c.route,
        item.key,
        out.specs.map((s) => s.path),
      )
    ) {
      await failRun(ctx, run.id, 'harness', { check: 'spec-paths' });
      return 'ended';
    }
    if (!res.worktree) {
      await failRun(ctx, run.id, 'sandbox', { check: 'no-worktree' });
      return 'ended';
    }
    const checked = await this.scopeChecked(run, c, commit, res.worktree, scope);
    if (checked === 'ended') return 'ended';
    // §3.2 (request V3-14): the children are made from these fields on the merge, never the files.
    if (c.route === 'program' && !(await this.recordSpecs(run.id, out.specs))) return 'ended';
    const pub = await this.publish(run, res.stepId, checked.worktree);
    // A redone spec step (after a crash) finds its spec already on the branch: nothing to push.
    const redone = (await ctx.store.listSteps({ runId: run.id })).some(
      (s) => s.kind === 'spec' && s.id !== res.stepId && s.commitSha !== null,
    );
    if ((await this.published(run.id, pub, redone)) !== 'ok') return 'ended';

    // §3.1 step 6, invariant 22: a changed contract waits for a new accept (CLI only).
    if (!sameCriteria(c.brief.body.acceptance, out.acceptance, ctx.mask)) {
      try {
        await parkForAccept(ctx, run, c.brief, out.acceptance);
      } catch (err) {
        if (!(err instanceof StoreConflictError && err.code === 'state')) {
          ctx.log.error('run.park_failed', { runId: run.id, error: err instanceof Error ? err.name : 'unknown' });
          await failRun(ctx, run.id, 'harness', { check: 'park-failed' });
        }
      }
      return 'ended';
    }
    return 'continue';
  }

  /**
   * §3.2 (request V3-14): a Program run's validated specs, masked, stored as one `report` text row
   * (`runs.specs_text_id`) before anything is published, so `Programs.spawn` can make the children
   * on the merge, after restarts. Not stored: the run fails `harness` and publishes nothing.
   */
  private async recordSpecs(runId: string, specs: readonly SpecEntry[]): Promise<boolean> {
    const ctx = this.ctx();
    const masked = ProgramSpecsSchema.safeParse(
      specs.map((e) => ({
        path: e.path,
        title: ctx.mask(e.title),
        intent: ctx.mask(e.intent),
        acceptance: e.acceptance.map((a) => ctx.mask(a)),
      })),
    );
    if (!masked.success) {
      await failRun(ctx, runId, 'harness', { check: 'specs-unrecorded' });
      return false;
    }
    try {
      const expires = new Date(ctx.clock.now().getTime() + PROGRAM_SPECS_TEXT_DAYS * DAY_MS);
      const id = await ctx.store.putText('report', JSON.stringify(masked.data), expires);
      await ctx.store.updateRun(runId, { specsTextId: id });
      return true;
    } catch (err) {
      ctx.log.error('run.specs_unrecorded', { runId, error: err instanceof Error ? err.name : 'unknown' });
      await failRun(ctx, runId, 'harness', { check: 'specs-unrecorded' });
      return false;
    }
  }

  /**
   * AU-9 (issue #12): fails an onboarding run on `check`. The check is the `run.transition` row's
   * `check` (a fixed code `factory status <key>` prints as one line; `status` serves log `data` as
   * an open record, so its schema does not grow: inv-X-1). The service log's
   * `run.onboard_check_failed` adds, for `report-parse`, the zod issue paths and codes (never a
   * value): paths come from the agent's output, so they stay out of the served run log.
   */
  private async onboardFailed(
    run: Run,
    stepId: string | null,
    check: OnboardFailedCheck,
    reason: Exclude<RunReason, 'killed' | 'expired' | 'closed'>,
    issues: { path: string; code: string }[] = [],
  ): Promise<void> {
    const ctx = this.ctx();
    ctx.log.warn('run.onboard_check_failed', {
      runId: run.id,
      stepId,
      check,
      issues: issues.length,
      paths: issues.map((i) => `${i.path}:${i.code}`).join(' '),
    });
    await failRun(ctx, run.id, reason, { check });
  }

  /**
   * The `onboard` step (§3.4 steps 3 and 4): the pack's fixed scripts beside a checkout of the
   * new repo; the agent may write `AGENTS.md` files and add the context seed only. A secret finding opens nothing. The
   * service's control-repo pull request is opened first, then the app-repo one; neither is merged.
   */
  private async onboardStep(claimedRun: Run, item: WorkItem, c: StartReady): Promise<void> {
    const ctx = this.ctx();
    const run = await this.fresh(claimedRun.id);
    if (!run) return;
    const scope = [...STEP_WRITE_SCOPE.onboard];
    const commit = startCommit(run);
    // v0.8 (plan-v0.8 3.5; onboarding §3; request ahead-v08-onboard §5): before any model call the
    // history secret scan must be clean or acknowledged by the accepted estimate, and step 3's
    // aggregates (never history itself) become the step's input. Anything else fails `checks`.
    const facts = await onboardStepFacts(
      { forge: ctx.forge, store: ctx.store, now: () => ctx.clock.now() },
      { run, repo: c.repo, config: c.config },
    );
    if (!facts.ok) {
      ctx.log.warn('run.onboard_history_refused', { runId: run.id, why: facts.why });
      await this.onboardFailed(run, null, 'history', 'checks');
      return;
    }
    // Issue 24: the owner's declared secret-scan fixtures for this repo, from the applied config
    // (never the agent), compiled for `secret-scan` beside the scripts (`secret-fixtures`). The step
    // input is unchanged: the decision is the service's own scan.
    const declared = secretFixturesFor(c.config.policy.onboarding?.secretScan, c.repo);
    const fixtureGlobs = (declared?.fixtures ?? []).filter((g) => fixtureGlobProblem(g) === null);
    const input: OnboardInput = {
      kind: 'onboard',
      app: run.app,
      repo: c.repo,
      scriptsDir: `${KIT_DIR_FROM_CWD}/${ONBOARD_KIT_DIR}`,
      history: facts.history,
    };
    const res = await this.execStep(run, {
      kind: 'onboard',
      workItemId: item.id,
      runId: run.id,
      stdinText: c.pack.stdin.onboard,
      input,
      checkout: { repo: c.repo, commit },
      budgetMs: remainingBudgetMs(run, c.config),
      kitFiles: [
        ...c.pack.onboardScripts
          // AU-9: the service-written `source-commit` is never a pack file either.
          .filter((f) => f.pathRel !== SECRET_FIXTURES_KIT_FILE && f.pathRel !== SOURCE_COMMIT_KIT_FILE)
          .map((f) => ({
            pathRel: `${ONBOARD_KIT_DIR}/${f.pathRel}`,
            content: f.content,
            mode: 0o755,
          })),
        ...(fixtureGlobs.length > 0
          ? [
              {
                pathRel: `${ONBOARD_KIT_DIR}/${SECRET_FIXTURES_KIT_FILE}`,
                content: secretFixturesKitText(fixtureGlobs),
                mode: 0o644,
              },
            ]
          : []),
        // AU-9 (plan-autonomy §1): the app's real commit for `AGENTS.md`'s source line (the sandbox's
        // own git commit is not it). A file beside the scripts: the step input is unchanged (inv-X-1).
        { pathRel: `${ONBOARD_KIT_DIR}/${SOURCE_COMMIT_KIT_FILE}`, content: `${run.appCommit}\n`, mode: 0o644 },
      ],
      writeScope: scope,
    });
    if (res === 'ended') return;
    if (res.timedOut) {
      await failRun(ctx, run.id, 'limit');
      return;
    }
    const fresh = res.result.ok ? OnboardReportSchema.safeParse(res.result.structured) : null;
    if (!fresh?.success) {
      // AU-9 (issue #12): which check failed, as fixed fields (the zod paths and codes only).
      await this.onboardFailed(
        run,
        res.stepId,
        fresh ? 'report-parse' : 'no-report',
        'harness',
        fresh ? onboardIssues(fresh.error.issues) : [],
      );
      return;
    }
    // §3.4 step 4: a secret finding opens no pull request.
    if (fresh.data.secretFindings > 0) {
      await this.onboardFailed(run, res.stepId, 'secret-findings', 'checks');
      return;
    }
    if (!res.worktree) {
      await this.onboardFailed(run, res.stepId, 'no-worktree', 'sandbox');
      return;
    }
    const checked = await this.scopeChecked(run, c, commit, res.worktree, scope, {
      agentsMdLinesMax: AGENTS_MD_LINES_MAX,
      seed: CONTEXT_SEED,
    });
    if (checked === 'ended') return;
    // Lifecycle review L4: nothing changed and nothing pushed before: there is nothing to review,
    // so no control pull request either.
    if (checked.changed === 0 && run.headSha === null) {
      await this.onboardFailed(run, res.stepId, 'no-change', 'harness');
      return;
    }
    // Lifecycle review M3: the control pull request is rendered from one report for the run's
    // life. A run redone after a crash reuses the one stored before its first control publish,
    // so the control branch it may have pushed already has the same tree.
    const report = await this.onboardReport(run, fresh.data);
    if (report === 'ended') return;

    const control = await ctx.steps.holdLive(
      { runId: run.id, workItemId: run.workItemId, stepId: res.stepId },
      async (signal) => {
        if (signal.aborted || !(await this.stillRunning(run.id))) return 'ended' as const;
        try {
          return await ctx.controlPublisher.publishOnboarding(run.id, report);
        } catch (err) {
          if (signal.aborted || !(await this.stillRunning(run.id))) return 'ended' as const;
          ctx.log.error('run.control_publish_error', { runId: run.id, ...publishErrorFields(err) });
          return null;
        }
      },
    );
    if (control === 'ended') return;
    if (!control) {
      await this.onboardFailed(run, res.stepId, 'control-publish', 'checks');
      return;
    }
    const pub = await this.publish(run, res.stepId, checked.worktree);
    // A redo whose app pull request exists already (its `AGENTS.md` pushed) may add nothing.
    if ((await this.published(run.id, pub, run.prNumber !== null)) !== 'ok') return;
    // §5 (V3-15 fix): both pull requests exist, the control repo's first (`onboard.published`).
    const after = await ctx.store.getRun(run.id);
    if (after?.prNumber) {
      await ctx.store
        .appendLog({
          event: 'onboard.published',
          data: { controlPr: control.pr.number, appPr: after.prNumber, level: report.level },
          workItemId: run.workItemId,
          runId: run.id,
          stepId: res.stepId,
          decision: 'ok',
          reason: null,
          actor: 'service',
        })
        .catch(() => ctx.log.error('run.onboard_published_log_failed', { runId: run.id }));
    }
    await this.toCi(run.id);
  }

  /**
   * The report the control pull request is rendered from (M3): the one stored for this run, else
   * this step's, masked and stored now, before anything is pushed. `ended` when it cannot be
   * stored (the run fails `harness`: a redo could not render the same pull request).
   */
  private async onboardReport(run: Run, report: OnboardReport): Promise<OnboardReport | 'ended'> {
    const ctx = this.ctx();
    const id = run.onboardReportTextId ?? null;
    if (id !== null) {
      const stored = await ctx.store.getText(id);
      let parsed: unknown = null;
      try {
        parsed = stored === null ? null : JSON.parse(stored);
      } catch {
        parsed = null;
      }
      const kept = OnboardReportSchema.safeParse(parsed);
      if (kept.success) return kept.data;
    }
    const checked = checkReport(report);
    // A report the publisher will refuse anyway is not stored; the publisher says why.
    if (!checked.ok) return report;
    try {
      const expires = new Date(ctx.clock.now().getTime() + ONBOARD_REPORT_TEXT_DAYS * DAY_MS);
      const textId = await ctx.store.putText('onboard_report', JSON.stringify(checked.report), expires);
      await ctx.store.updateRun(run.id, { onboardReportTextId: textId });
      return checked.report;
    } catch (err) {
      ctx.log.error('run.onboard_report_unrecorded', {
        runId: run.id,
        error: err instanceof Error ? err.name : 'unknown',
      });
      await failRun(ctx, run.id, 'harness', { check: 'report-unrecorded' });
      return 'ended';
    }
  }

  /**
   * Runs one step of the run; `ended` when the run did not get a usable result and has been
   * failed (or was killed), else the step result.
   */
  private async execStep(run: Run, req: RunStepRequest | AlertStepRequest): Promise<RunStepResult | 'ended'> {
    const ctx = this.ctx();
    if (req.budgetMs <= 0) {
      await failRun(ctx, run.id, 'limit');
      return 'ended';
    }
    // v0.8 (3.5, identity 8): the accountable person's level is read again at each step start; if
    // it is gone the run waits (`waiting (level)`), it is not failed.
    // An `alert` run has no item and no accountable person (nobody accepted it).
    if (req.workItemId !== null && (await this.levelHolds(run, req.workItemId)) === 'ended') return 'ended';
    let res: RunStepResult;
    try {
      res = await ctx.steps.runStep(req);
    } catch (err) {
      if (err instanceof StepPaused) {
        // Paused after the run turned `running` but before its step began: nothing ran. A
        // `kill --all` has cancelled it already; a plain pause ends it as v0.1 did.
        await failRun(ctx, run.id, 'interrupted');
        return 'ended';
      }
      // Review fixes S2, C2, C3: the budget or the provider's answer deferred the step: the run
      // is requeued (held in the budget queue for the month), never failed for it.
      if (err instanceof StepDeferred) {
        await deferRun(ctx, run, err);
        return 'ended';
      }
      // Review fix C9 (plan 3.6 step 3): a run whose route the map no longer selects is
      // cancelled into the digest, not failed.
      if (err instanceof SandboxStartRefused && err.reason === 'route-changed') {
        await this.logRefusal(run, { check: err.startCheck, rules: err.rules });
        await this.cancelRun(run.id, 'route-changed');
        return 'ended';
      }
      // v0.6: the isolation floor, the egress gate, the proxy and the sandbox's own refusals
      // (`isolation-unavailable` with no KVM, decision 18) carry their exact check and reason.
      if (err instanceof SandboxStartRefused) {
        await this.logRefusal(run, { check: err.startCheck, rules: err.rules });
        await failRun(ctx, run.id, err.reason);
        return 'ended';
      }
      if (err instanceof StartRefused) {
        await this.logRefusal(run, { check: err.check, rules: err.rules });
        await failRun(ctx, run.id, err.check === 'sandbox-refused' ? 'sandbox' : 'preflight');
        return 'ended';
      }
      ctx.log.error('run.step_error', { runId: run.id, error: err instanceof Error ? err.name : 'unknown' });
      await failRun(ctx, run.id, 'sandbox');
      return 'ended';
    }
    // A kill cancelled the run and ended the step, or (v0.6) its proxy was lost and the executor
    // requeued or failed the run: nothing is published.
    if (res.killed) return 'ended';
    return res;
  }

  /**
   * v0.8 (3.5): `levelGate` before a step of the run. `ended` when the run was parked on `level`
   * (or the applied config or the item is gone: the run fails `preflight`, fail closed).
   */
  private async levelHolds(run: Run, workItemId: string): Promise<'go' | 'ended'> {
    const ctx = this.ctx();
    const config = ctx.factory.current();
    if (!config) {
      await failRun(ctx, run.id, 'preflight');
      return 'ended';
    }
    const item = await ctx.store.getWorkItem(workItemId);
    if (!item) {
      await failRun(ctx, run.id, 'preflight');
      return 'ended';
    }
    const gate = await levelGate(ctx, config, item);
    if (gate.go) return 'go';
    await parkOnLevel(ctx, run.id, gate.why);
    return 'ended';
  }

  /** The write-scope pre-check (`scope.ts`); fails the run and returns `ended` on a refusal. */
  private async scopeChecked(
    run: Run,
    c: StartReady,
    commit: string,
    worktree: Readable,
    scope: readonly string[],
    limits: { agentsMdLinesMax?: number; seed?: Omit<AddOnly, 'existing'> } = {},
  ): Promise<{ worktree: Readable; changed: number } | 'ended'> {
    const ctx = this.ctx();
    // v1.x fix round (correctness w23 finding 6): a read only; the run's saved view stays.
    // v1.x MAP: the parent in the run's app view, the one its step's checkout used (executor
    // `viewApps`), so another app's root held out of the worktree is never read as deleted.
    const read = async (at: string) =>
      readTar(
        await ctx.publisher.checkout({
          repo: c.repo,
          commit: at,
          deny: c.config.policy.deny,
          apps: [run.app],
          remember: false,
        }),
      );
    let parent: TarEntry[];
    let addOnly: AddOnly | undefined;
    try {
      parent = await read(commit);
      // The context seed may not touch what the app itself had at the run's start; a redo's parent
      // (the run's pushed head) holds its own earlier seed, which it may write again.
      if (limits.seed) {
        const start = commit === run.appCommit ? parent : await read(run.appCommit);
        addOnly = { ...limits.seed, existing: seedExistingIn(start, limits.seed.paths) };
      }
    } catch {
      await failRun(ctx, run.id, 'sandbox');
      return 'ended';
    }
    const r = await checkWriteScope(worktree, parent, scope, {
      ...(limits.agentsMdLinesMax === undefined ? {} : { agentsMdLinesMax: limits.agentsMdLinesMax }),
      ...(addOnly ? { addOnly } : {}),
    });
    if (r.ok) return { worktree: r.worktree, changed: r.changed };
    ctx.log.warn('run.write_scope_refused', { runId: run.id, paths: r.paths.length, check: r.reason });
    // An overlong seed is `too-large`, as publish names it, and fails the run as publish would.
    await failRun(ctx, run.id, r.reason === 'too-large' ? publishRefusalReason('too-large') : r.reason);
    return 'ended';
  }

  /**
   * What a publish result means for the run: `ok` when something is (or, with `unchangedOk`,
   * already was) on the branch; otherwise the run has been failed or had ended.
   */
  private async published(runId: string, pub: PublishOutcome, unchangedOk: boolean): Promise<'ok' | 'ended'> {
    const ctx = this.ctx();
    if (pub === 'ended') return 'ended';
    if (!pub) {
      await failRun(ctx, runId, 'sandbox');
      return 'ended';
    }
    if (pub.kind === 'refused') {
      await failRun(ctx, runId, publishRefusalReason(pub.check));
      return 'ended';
    }
    if (pub.kind === 'unchanged' && !unchangedOk) {
      // The agent changed nothing: there is nothing to review.
      await failRun(ctx, runId, 'harness', { check: 'no-change' });
      return 'ended';
    }
    return 'ok';
  }

  /** `running → waiting (ci)`; a run a kill ended meanwhile is left as it is. */
  private async toCi(runId: string): Promise<void> {
    const ctx = this.ctx();
    try {
      await ctx.store.moveRun(runId, {
        from: 'running',
        to: 'waiting',
        waitKind: 'ci',
        expiresAt: new Date(ctx.clock.now().getTime() + CI_WAIT_EXPIRY_DAYS * DAY_MS),
        actor: 'service',
      });
    } catch (err) {
      if (!(err instanceof StoreConflictError)) throw err;
    }
  }

  /** The run re-read (its wall time grows with each step); null once it is no longer `running`. */
  private async fresh(runId: string): Promise<Run | null> {
    const run = await this.ctx().store.getRun(runId);
    return run?.state === 'running' ? run : null;
  }

  /** Re-read right before a publish: a run a kill cancelled meanwhile publishes nothing. */
  private async stillRunning(runId: string): Promise<boolean> {
    return (await this.ctx().store.getRun(runId))?.state === 'running';
  }

  /**
   * Publishes through WP-13, held live (isolation review 5): a kill that lands now aborts the
   * publish and waits for it, so nothing is pushed or opened once the kill returns. `ended`
   * when the run left `running` (a kill after the step ended, m1, or during the publish); null
   * when publishing threw otherwise (the run fails; nothing half-done is assumed).
   */
  private async publish(
    run: Run,
    stepId: string,
    worktree: Readable,
    report: StepReport | null = null,
    tree?: string,
  ): Promise<PublishOutcome> {
    const ctx = this.ctx();
    // Decided while still held: a kill waiting on this publish has not cancelled the run yet.
    return ctx.steps.holdLive({ runId: run.id, workItemId: run.workItemId, stepId }, async (signal) => {
      const ended = async () => signal.aborted || !(await this.stillRunning(run.id));
      if (await ended()) return 'ended' as const;
      try {
        return await ctx.publisher.publishStep(run.id, stepId, worktree, {
          report,
          signal,
          ...(tree !== undefined ? { tree } : {}),
        });
      } catch (err) {
        // The publisher refuses (`run-ended`) once a kill landed: the kill's doing, not an error.
        if (await ended()) return 'ended' as const;
        ctx.log.error('run.publish_error', { runId: run.id, ...publishErrorFields(err) });
        return null;
      }
    });
  }
}

/** A fixed code (a `PublishError`, `ForgeError` or store code), never free text. */
const FIXED_CODE = /^[A-Za-z0-9_-]{1,64}$/u;

/**
 * Issue #73: what a publish error log line carries. The error's name, its fixed `code` (a
 * `PublishError` names why: `forge-unavailable`, `parent-missing`, ...), the forge's code behind
 * it, and whether a commit was already pushed. Never the message: forge and git text can hold
 * URLs or agent-written names.
 */
export function publishErrorFields(err: unknown): Record<string, string | boolean> {
  if (!(err instanceof Error)) return { error: 'unknown' };
  const e = err as { code?: unknown; forgeCode?: unknown; pushedCommit?: unknown };
  return {
    error: err.name,
    ...(typeof e.code === 'string' && FIXED_CODE.test(e.code) ? { code: e.code } : {}),
    ...(typeof e.forgeCode === 'string' && FIXED_CODE.test(e.forgeCode) ? { forgeCode: e.forgeCode } : {}),
    ...(e.pushedCommit !== undefined ? { pushed: typeof e.pushedCommit === 'string' } : {}),
  };
}

/**
 * AU-9 (issue #12): the checks that fail an onboarding run after its step: `history` the history
 * secret scan, `no-report` the harness gave no result, `report-parse` the report did not match
 * `OnboardReportSchema`, `secret-findings` the scan found secrets, `no-worktree` no files came
 * back, `no-change` nothing changed, `control-publish` the control pull request was not opened.
 */
export const ONBOARD_FAILED_CHECKS = [
  'history',
  'no-report',
  'report-parse',
  'secret-findings',
  'no-worktree',
  'no-change',
  'control-publish',
] as const satisfies readonly RunFailCheck[];
export type OnboardFailedCheck = (typeof ONBOARD_FAILED_CHECKS)[number];
const ONBOARD_FAILED_ISSUES_MAX = 20;

/**
 * AU-9 (issue #12): a failed report parse as fixed fields: each issue's path (schema keys and
 * indexes joined by `.`, any other character as `?`) and its code. Never a value or a message.
 */
export function onboardIssues(issues: readonly { path: readonly PropertyKey[]; code: string }[]): {
  path: string;
  code: string;
}[] {
  return issues.slice(0, ONBOARD_FAILED_ISSUES_MAX).map((i) => ({
    path: i.path
      .map((k) =>
        typeof k === 'number'
          ? String(k)
          : String(k)
              .replace(/[^A-Za-z0-9_-]/g, '?')
              .slice(0, 40),
      )
      .join('.')
      .slice(0, 120),
    code: /^[a-z_]{1,40}$/.test(i.code) ? i.code : 'custom',
  }));
}

/** The commit a run's next step checks out: its pushed head, else `app_commit` (§3.1 step 4, §3.3). */
export function startCommit(run: Pick<Run, 'headSha' | 'appCommit'>): string {
  return run.headSha ?? run.appCommit;
}

/** The accepted brief as a step sees it (no route, no questions). */
function briefInput(b: Brief): BriefInput {
  return briefInputOf(b.body);
}

const PROGRAM_SPEC_FILE = /^([1-9][0-9]?)-[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?\.md$/;

/**
 * The paths a `spec` step reports (§3.1 step 5, §3.2): route Spec, exactly `specs/<key>/SPEC.md`;
 * route Program, `specs/<key>/<n>-<slug>.md` with `n` = 1, 2, … in order.
 */
export function specPathsValid(route: ItemRoute, key: string, paths: readonly string[]): boolean {
  if (route === 'spec') return paths.length === 1 && paths[0] === specPath(key);
  if (route !== 'program') return false;
  const dir = `${specDir(key)}/`;
  return paths.every((p, i) => {
    if (!p.startsWith(dir)) return false;
    const m = PROGRAM_SPEC_FILE.exec(p.slice(dir.length));
    return m !== null && Number(m[1]) === i + 1;
  });
}

/**
 * Whether a Spec or Program run's spec is settled, so its next step is not `spec` again: a
 * `build` step ran (it runs only after the decision), or a changed-criteria version was
 * accepted for this run (its `brief.changed` version is the run's brief now). Otherwise the
 * `spec` step runs, again after a crash requeue: redone from the branch head, it compares the
 * criteria again, so no `build` step can run on a contract nobody accepted (invariant 22).
 */
export async function specDecided(ctx: Pick<ServiceContext, 'store'>, run: Run): Promise<boolean> {
  if ((await ctx.store.listSteps({ runId: run.id })).some((s) => s.kind === 'build')) return true;
  const changed = (await ctx.store.listLog({ runId: run.id, limit: 1000 }))
    .filter((e) => e.event === 'brief.changed')
    .map((e) => Number(e.data.version));
  if (changed.length === 0) return false;
  const brief = await ctx.store.getBrief(run.briefId);
  return brief?.status === 'accepted' && brief.version >= Math.max(...changed);
}

/** Where a run that starts again picks up (§3.3 "the interrupted step is redone from that head"). */
export type ResumePoint =
  /** The route's own sequence (`specDecided` and the parked texts say where in it). */
  | 'route'
  /** Its last step published the route's last change: nothing to redo, wait on CI. */
  | 'ci'
  /** A `fix` step was lost: back to waiting on CI, the fix uncounted and its review reopened. */
  | 'lost-fix';

/**
 * Lifecycle review H1. The run's last step (verify steps aside: they run while it waits) says
 * where it was. A `fix` step whose commit is the run's head published, so only the move to CI
 * was lost; any other `fix` step was lost and is started again by the poller. The route's final
 * producing step (`build`, `undo`; `onboard` once its control pull request is recorded too) whose commit
 * is the head goes to CI. Everything else, a `spec` step included (its criteria decision runs
 * again: invariant 22), runs the route's sequence.
 */
export async function resumePoint(
  ctx: Pick<ServiceContext, 'store'>,
  run: Pick<Run, 'id' | 'headSha' | 'prNumber' | 'controlPrNumber'>,
  route: ItemRoute,
): Promise<ResumePoint> {
  const steps = (await ctx.store.listSteps({ runId: run.id })).filter((s) => s.kind !== 'verify');
  const last = steps.sort((a, b) => a.seq - b.seq).at(-1);
  if (!last) return 'route';
  const published = last.commitSha !== null && last.commitSha === run.headSha && run.prNumber !== null;
  if (last.kind === 'fix') return published ? 'ci' : 'lost-fix';
  if (!published) return 'route';
  if (last.kind === 'undo') return 'ci';
  if (last.kind === 'build' && route !== 'program' && route !== 'onboard') return 'ci';
  if (last.kind === 'onboard' && route === 'onboard' && run.controlPrNumber !== null) return 'ci';
  return 'route';
}

// The StepExecutor (plan §3 "How one build step runs", §6; context.ts). One step is one sandbox
// lifetime: slot → step row and run token → preflight → create → harness pin → put checkout →
// launch → exec under the wall clock → get worktree → destroy → step row ends. Never publishes.
//
// Invariants held here: the brief reaches the agent only through `get_step_input` (6); the
// harness version equals the Runner's pin (4); preflight refuses clear-list variables and
// changed harness config (3, 5); every step ends with `destroy`, which ends every process the
// run user owns (7); the service owns the wall clock (8).
//
// v0.6 (plan-v0.6 §3.4, §3.5, §3.6): the step order is now
//   isolation floor → egress plan → start the run's proxy → `create` with its sandbox listener →
//   record the pair on the step row → harness pin on the harness host → put the checkout →
//   bind the four tools (candidate A) → launch on the harness host → get the worktree →
//   kill the harness → destroy the sandbox → collect denials → stop the proxy.
// The harness runs where the route says (`RoutePrep.harnessHost`, `ctx.harnessHosts`): on `seat`
// that is the seat box, which holds the login and the harness folder (the run token); the microVM
// gets the worktree and nothing of the harness (inv-51). No `create` without a live proxy, and no
// sandbox outlives it (inv-47): a proxy that exits mid-step ends the harness and the sandbox at
// once, and the run is requeued (`proxy-lost` when attempts ran out). Every `Proxy.start` gets no
// secret and every plan no inject rule (`INJECTION_MODE`, inv-54).
import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import {
  type AnswerStepInput,
  type CorePack,
  // AU-16
  classificationOn,
  DEFAULT_EFFECTIVE_SANDBOX,
  type DeployConfig,
  type EffectiveConfig,
  FIELD_LABELS,
  FORBIDDEN_PATHS,
  generateRunToken,
  hashRunToken,
  INJECTION_MODE,
  isExplainStepKind, // AU-20
  isV08StepKind,
  isVisualStepKind,
  type ModelRefusal,
  type ModelRouteName,
  matchAny,
  type ReplayRun,
  type Run,
  reviewAgentOutputJsonSchema,
  type ScanInput,
  STEP_LIMITS,
  type StepEnd,
  StoreConflictError,
  stepOutputJsonSchema,
  withClassification,
} from '@asf/api';
import { raiseToolAllowed } from '@asf/raise';
import {
  type EgressPlan,
  type ExecRes,
  type HarnessHost,
  type HarnessResult,
  type KeyRoute,
  type LaunchPlan,
  type Meter,
  type ModelBinding,
  type ProxyHandle,
  ProxyRefused,
  proxyEnvFor,
  type Refusal,
  type RoutePrep,
  readTar,
  SandboxError,
  type SandboxHandle,
  SandboxRefused,
  STEP_DIRS,
  type TarEntry,
  tarFromEntries,
} from '@asf/seams';
import { addOnKitText } from '@asf/spec';
import {
  type AlertStepRequest,
  type AnyStepRequest,
  type AskStepRequest,
  NotWired,
  type ReplayStepRequest,
  type RepoFacts,
  type RunStepRequest,
  type RunStepResult,
  SESSION_VERIFY_OVERLAY,
  type ServiceContext,
  StartRefused,
  type StepExecutor,
  StepPaused,
} from '../context.js';
import { appCredentialNames, CredentialRefused, credentialSecrets } from '../credentials/index.js';
import { egressStartFailure, type KeyEgressPlanRequest } from '../egress/index.js';
import { sandboxStartGate } from '../gates/sandbox.js';
import { isLocalMode } from '../local-mode.js';
import { READER_MOUNT_CAPS, type ReaderMount, readerEntry, readerMountsOf } from '../mounts.js';
import { newProductKitFiles, newProductPackOf, withNewProductSkill } from '../packs/new-product.js';
import { visualKitFor } from '../packs/visual.js'; // AU-19
// AU-8: an app's attached skills join its steps' kit text.
import { APP_SKILL_START_RULE, stepSkills, withAppSkills } from '../skills/app-skills.js';
import { securityAgentTools, securityPackOf } from '../triggers/addon.js';
import { designForStep, withDesignKit } from '../visuals/design.js'; // NP-D3
import { explainKitFor } from '../visuals/explain.js'; // AU-20
import { maliciousRunGuard } from '../watch/watch.js';
import { withheldFromAlertRun } from './alert-run.js';
import { lockedPack } from './checks.js';
import {
  mcpDoorOf,
  meterModeFor,
  reportedMicros,
  routeChanged,
  runBudgetUsd,
  runCallCap,
  runStartClass,
  type StopAnswer,
  selectedRoute,
  stepStartClass,
  watchedMeter,
} from './key-route.js';
import { issueLease, type LeaseOptions, LeaseRefused, type StepLease } from './lease.js';
import { runnerModelId, runTimeoutMs, stepMaxTurns } from './limits.js';
import { type LiveEntry, type LiveSteps, NoAskSlot } from './live.js';
import {
  CONTAINMENT_OF,
  destroySandbox,
  killHarness,
  killPlaces,
  ProxyLost,
  SANDBOX_CHECK_REASON,
  type SandboxStartCheck,
  SandboxStartRefused,
  type SeatStepTools,
  StepDeferred,
  type StepPlaces,
  stopProxy,
} from './places.js';
import { PM_DIR, runException, stepPackageConfig } from './pm-files.js';
import { afterProxyLoss } from './proxy-lost.js';
import { launchRaise, withChecksRule, withRaiseSkill } from './raise-launch.js';
import { seatLoginFailed } from './slot-login.js';
import { runStartFrom } from './status.js';
import type { StepInputs } from './step-inputs.js';

export interface ExecutorOptions {
  /**
   * How long after the step's budget the service waits for `exec` to return before it destroys
   * the sandbox itself (the in-sandbox timeout should have ended it already). Default 30 s.
   */
  backstopGraceMs?: number;
  /** Monotonic milliseconds for wall time (default `performance.now`). Dates come from `ctx.clock`. */
  monotonicMs?: () => number;
  /** Waits before each retry of a failed `finishStep` (default 100 ms, 500 ms, 2 s). */
  finishRetryMs?: readonly number[];
  /**
   * How often a running step's row is stamped seen (`touchStep`, default 30 s). A step lost to a
   * crash is charged up to its last stamp (v0.3 §3.3, lifecycle review M1).
   */
  heartbeatMs?: number;
  /**
   * v0.6 (3.4): candidate A's tool binding, `createSeatBox(...)` in wiring. A step with a run token
   * on the `seat-box` host is refused without it (`step-tools-missing`): its harness would have no
   * hands at all, and nothing else may give it any.
   */
  seatTools?: SeatStepTools;
  /**
   * v0.7 (3.1): the lease writer's key reader, renewal sleep and lease length (tests pass a fixture
   * key and a fake clock's sleep). Default: the key file, an unref'd timer, `CREDENTIAL_LEASE_MS`.
   */
  lease?: LeaseOptions;
}

/**
 * v0.6: the microVM folder beside the worktree that holds a step's kit files (the onboard scripts);
 * the agent reaches it at `KIT_DIR_FROM_CWD`. Never `harness/`: that folder is the seat box's.
 */
export const KIT_DIR = 'kit';
export const KIT_DIR_FROM_CWD = `../${KIT_DIR}`;

/** Step kinds whose worktree is taken for publish (v0.3: `spec` and `onboard` publish too). */
const WORKTREE_KINDS: readonly RunStepRequest['kind'][] = ['build', 'fix', 'spec', 'onboard'];

/** Internal: the step was killed; unwinds to the killed outcome. */
class Killed extends Error {}
/** Internal: the step's proxy exited; unwinds to the lost outcome. */
class Lost extends Error {}

/** A deployment with no sandbox and no proxy (a v0.5 `service.yaml`): every plan fails closed. */
const NO_DEPLOY: DeployConfig = { sandbox: null, proxy: null };

const NO_RESULT: HarnessResult = { ok: false, turns: 0, permissionDenials: 0 };
const RULE_RE = /^[a-z0-9-]{1,64}$/;

/** Decision 93: how long a step waits before it looks again for a slot it may take. */
const SLOT_RETRY_MS = 1000;

/** Decision 93: the slot holds a leftover step of a `running` run: the crash sweep's, not free. */
class SlotOwnedBySweep extends Error {
  override readonly name = 'SlotOwnedBySweep';
  constructor(readonly slot: number) {
    super(`slot ${slot} holds a step the crash sweep ends`);
  }
}

export class Executor implements StepExecutor {
  private readonly graceMs: number;
  private readonly mono: () => number;
  private readonly finishRetryMs: readonly number[];
  private readonly heartbeatMs: number;
  private readonly seatTools: SeatStepTools | null;
  private readonly leaseOpts: LeaseOptions;
  private readonly logins = new Map<number, 'ok' | 'broken'>();

  constructor(
    private readonly ctx: () => ServiceContext,
    private readonly live: LiveSteps,
    private readonly inputs: StepInputs,
    opts: ExecutorOptions = {},
  ) {
    this.graceMs = opts.backstopGraceMs ?? 30_000;
    this.mono = opts.monotonicMs ?? (() => performance.now());
    this.finishRetryMs = opts.finishRetryMs ?? [100, 500, 2000];
    this.heartbeatMs = opts.heartbeatMs ?? 30_000;
    this.seatTools = opts.seatTools ?? null;
    this.leaseOpts = opts.lease ?? {};
  }

  /** Decision 93: how many sandbox slots there are (`run.maxLiveSteps`; one Lima VM each in local mode). */
  slots(): number {
    return this.ctx().config.run?.maxLiveSteps ?? 1;
  }

  /**
   * Decision 93: each slot's seat login as its last step showed it (`factory status`): `broken`
   * when the step failed on the login, `ok` when one succeeded. Absent: no step there yet.
   */
  slotLogins(): ReadonlyMap<number, 'ok' | 'broken'> {
    return this.logins;
  }

  /**
   * Ends a `running` step that no executor owns any more (its end was never recorded, M5), so it
   * cannot wedge the queue. Takes that step's slot without waiting: a holder elsewhere means a
   * step may be live there. True when a slot is free afterwards (with one slot: no step is running).
   */
  async reapOrphanStep(): Promise<boolean> {
    const store = this.ctx().store;
    const slots = this.slots();
    const running = await store.getRunningSteps();
    if (slots === 1) {
      // The one slot of plan §8, exactly as before decision 93.
      const only = running[0];
      if (!only) return true;
      // A step of this process is live, or about to take the slot: never touch it. A question's step
      // holds up no claim: the claimed run's first step ends it (`endAsks`).
      const live = this.live.all();
      if (live.length > 0) return live.some((e) => e.ask && e.stepId === only.id);
      // Lifecycle review M1: the stale step of a `running` run belongs to the crash sweep (§3.3,
      // the only restart handling), which may be waiting for the sandbox to answer. Leave it.
      if (only.runId && (await store.getRun(only.runId))?.state === 'running') return false;
      const slot = await store.withSandboxSlot(
        async () => {
          await this.reapInSlot(null, 1);
          return (await store.getRunningStep()) === null;
        },
        { wait: false },
      );
      return slot.acquired && slot.value;
    }
    for (const step of running) {
      // Live in this process (its executor holds the slot): never touch it.
      if (this.live.all().some((e) => e.stepId === step.id)) continue;
      // Lifecycle review M1: a stale step of a `running` run belongs to the crash sweep.
      if (step.runId && (await store.getRun(step.runId))?.state === 'running') continue;
      const s = step.slot ?? 1;
      if (s > slots) continue;
      try {
        await store.withSandboxSlot(() => this.reapInSlot(null, s), { wait: false, slots, slot: s });
      } catch (err) {
        // Its run turned `running` meanwhile: the crash sweep's after all.
        if (!(err instanceof SlotOwnedBySweep)) throw err;
      }
    }
    // A slot is free when no step row holds it (a leftover of a `running` run holds it until the
    // crash sweep ends it).
    const asks = new Set(this.live.all().flatMap((e) => (e.ask && e.stepId ? [e.stepId] : [])));
    return (await store.getRunningSteps()).filter((s) => !asks.has(s.id)).length < slots;
  }

  /**
   * A question never holds up a request: with more live steps than slots, as many questions' steps
   * as are over end now (as a kill ends a step: proxy, harness, sandbox), and their callers are told
   * to ask again.
   */
  endAsks(): void {
    const live = this.live.steps();
    const over = live.length - this.slots();
    if (over <= 0) return;
    const ctx = this.ctx();
    for (const e of live.filter((x) => x.ask).slice(0, over)) {
      if (e.killed) continue;
      e.kill();
      ctx.log.info('ask.ended_for_request', { runId: e.runId });
      killPlaces(ctx, e).catch(() => ctx.log.error('ask.end_failed', { runId: e.runId }));
    }
  }

  /**
   * Decision 93: the slots a new step may take: those whose `running` row (if any) is not a
   * leftover of a `running` run that no one here holds (that one is the crash sweep's, which
   * destroys its sandbox, in that slot's VM, before ending the row).
   */
  private async takableSlots(n: number): Promise<number[]> {
    const store = this.ctx().store;
    const out: number[] = [];
    const running = await store.getRunningSteps();
    for (let s = 1; s <= n; s += 1) {
      const step = running.find((r) => (r.slot ?? 1) === s);
      if (step && !this.live.all().some((e) => e.stepId === step.id) && step.runId) {
        if ((await store.getRun(step.runId))?.state === 'running') continue;
      }
      out.push(s);
    }
    return out;
  }

  /**
   * Inside slot `slot`: a `running` step of that slot other than a live one of this process is an
   * orphan. Decision 93: with more than one slot, a leftover step of a `running` run is the crash
   * sweep's (as `reapOrphanStep` leaves it): the slot is not free, and the step that holds the lock
   * gives it back (`SlotOwnedBySweep`) and takes another.
   */
  private async reapInSlot(own: LiveEntry | null, slot: number): Promise<void> {
    const ctx = this.ctx();
    const running = (await ctx.store.getRunningSteps()).find((r) => (r.slot ?? 1) === slot);
    if (!running) return;
    if (this.live.all().some((e) => e !== own && e.stepId === running.id)) return;
    // Charged to its last heartbeat, and never past what was left of its run's limit (M1).
    const run = running.runId ? await ctx.store.getRun(running.runId) : null;
    if (this.slots() > 1 && run?.state === 'running') throw new SlotOwnedBySweep(slot);
    const config = ctx.factory.current();
    const capMs = run && config ? Math.max(0, runTimeoutMs(config) - run.wallMs) : undefined;
    await ctx.store.failOrphanStep(running.id, 'service', capMs);
    ctx.log.error('run.orphan_step_failed', { stepId: running.id, runId: running.runId });
  }

  async runStep(r: AnyStepRequest): Promise<RunStepResult> {
    // v0.8 (3.6, inv-80): the replay form (`ReplayStepRequest`): one build step of a replay run, no
    // work item, no publish, no `raise`, no branch. Its literals are checked before anything starts.
    // v0.8 agentic defence (TRG-4, VS-6): the alert form (`AlertStepRequest`): an `alert` run's one
    // `scan` step, no work item, no publish, no branch; checked before anything starts too.
    // v1.x ASK (wave 1): the ask form (`AskStepRequest`): an `ask` run's one `ask` step over its
    // mount (no checkout, no work item, no publish, no branch); checked before anything starts too.
    if (r.workItemId === null) {
      if (r.kind === 'scan') checkAlertRequest(r);
      else if (r.kind === 'ask') checkAskRequest(r);
      else checkReplayRequest(r);
    }
    const i: StepRequest = r;
    const ask = i.kind === 'ask';
    const entry = this.live.register({ runId: i.runId ?? null, workItemId: i.workItemId ?? '', step: true, ask });
    try {
      if (ask) return await this.runAsk(i, entry);
      this.endAsks();
      // Decision 93: any free slot of `run.maxLiveSteps` (one: the one slot of plan §8).
      const n = this.slots();
      if (n === 1) {
        const slot = await this.ctx().store.withSandboxSlot((s) => this.inSlot(i, entry, s), { wait: true });
        if (!slot.acquired) throw new Error('sandbox slot not acquired');
        return slot.value;
      }
      // Never a slot the crash sweep still owns: its sandbox may still be in that slot's VM, and
      // the sweep's `destroy` there would end every run-user process in it, this step's too.
      for (;;) {
        const among = await this.takableSlots(n);
        try {
          const slot = await this.ctx().store.withSandboxSlot((s) => this.inSlot(i, entry, s), {
            wait: true,
            slots: n,
            among,
          });
          if (slot.acquired) return slot.value;
        } catch (err) {
          if (!(err instanceof SlotOwnedBySweep)) throw err;
        }
        await new Promise((r) => setTimeout(r, SLOT_RETRY_MS));
      }
    } finally {
      entry.settle();
    }
  }

  /** A question's step: on a slot that is free now, or not at all (it never queues before a request). */
  private async runAsk(i: StepRequest, entry: LiveEntry): Promise<RunStepResult> {
    const n = this.slots();
    if (this.live.steps().length > n) throw new NoAskSlot();
    try {
      const among = n === 1 ? undefined : await this.takableSlots(n);
      const slot = await this.ctx().store.withSandboxSlot((s) => this.inSlot(i, entry, s), {
        wait: false,
        slots: n,
        ...(among ? { among } : {}),
      });
      if (slot.acquired) return slot.value;
    } catch (e) {
      // The slot is the crash sweep's, the factory paused, or a request came before the step began.
      const none = e instanceof SlotOwnedBySweep || e instanceof StepPaused || (entry.killed && entry.stepId === null);
      if (!none) throw e;
    }
    throw new NoAskSlot();
  }

  async holdLive<T>(
    i: { runId: string; workItemId: string; stepId: string },
    publish: (signal: AbortSignal) => Promise<T>,
  ): Promise<T> {
    // The step row exists (stepId set), so a kill waits for `done`, which settles only once the
    // publish has returned: after the kill, nothing more is pushed or opened (isolation review 5).
    const entry = this.live.register(i);
    try {
      return await publish(entry.signal);
    } finally {
      entry.settle();
    }
  }

  private async inSlot(i: StepRequest, entry: LiveEntry, slot: number): Promise<RunStepResult> {
    const ctx = this.ctx();
    // Decision 93: the slot may have become the crash sweep's since it was picked.
    if (this.slots() > 1) await this.reapInSlot(entry, slot);
    const t0 = this.mono();
    const replay = i.workItemId === null ? (i.replay ?? null) : null;
    if (entry.killed) throw new StoreConflictError('state', 'step killed before it started');
    if (i.kind === 'triage' && i.runId !== undefined) throw new Error('triage has no run');
    const runless = i.kind !== 'triage' && i.runId === undefined;
    if (runless) checkRunlessVerify(i);
    if (i.kind !== 'triage' && i.input?.kind !== i.kind) throw new Error('step input kind differs from the step kind');
    checkKitFiles(i);

    const applied = ctx.factory.current();
    if (!applied) throw new StartRefused('harness-version', ['no-applied-config']);
    const run = i.runId ? await ctx.store.getRun(i.runId) : null;
    if (i.runId && !run) throw new StoreConflictError('not-found', 'run not found');
    // v0.8 (inv-80): a replay step runs only on its own replay run, with the runner it names (the
    // candidate's limits, harness pin and turns when it is `next`).
    const config = replay ? replayConfig(applied, replay, run) : applied;
    const modelId = run ? run.modelId : runnerModelId(config);
    if (!modelId) throw new StartRefused('preflight', ['model-not-allowed']);
    // v0.3 §3.5, invariant 24: a run's step gets its kit and its stdin from the locked pack,
    // never a fallback, whatever the caller passed (V3-15 choice 1: the built-in pack serves
    // triage and session reviews only). A requeued run uses the lock applied now (choice 2);
    // `step.started` records which pack each step ran with.
    // v0.8 agentic defence (v1.x D3, VS-6): a `scan` step runs only as an `alert` run's own step, and
    // only an `alert` run runs one (TRG-4); its kit is the locked core pack's scan rules, then the
    // locked security pack's agent card and skill (`addOnKitText`). Either missing refuses it.
    const alertRun = run?.trigger === 'alert';
    // v1.x TRG (wave 1 wiring): a `schedule` run's one `scan` step takes the alert form too (no item,
    // no publish, no credential, nothing but the model), its input's trigger the run's own.
    const scheduleRun = run?.trigger === 'schedule';
    const scanRun = alertRun || scheduleRun;
    if ((i.kind === 'scan') !== scanRun || (scanRun && i.alert !== true)) {
      throw new StartRefused('preflight', ['no-kit-text']);
    }
    if (scanRun && (i.input as ScanInput | undefined)?.trigger !== run?.trigger) {
      throw new StartRefused('preflight', ['alert-form']);
    }
    // v1.x ASK (wave 1): an `ask` step runs only as an `ask` run's own step, and an `ask` run runs
    // nothing else; its kit is the locked core pack's `ask` text (`core:answer`'s card and skill).
    const askRun = run?.trigger === 'ask';
    if ((i.kind === 'ask') !== askRun || (askRun && i.ask !== true))
      throw new StartRefused('preflight', ['no-kit-text']);
    // v1.x (V1x design D3): `context-review` has no core kit text until CUR's pack text lands (wave
    // 2); until then a step of it is refused here (fail closed).
    if (i.kind !== 'scan' && i.kind !== 'ask' && !isV08StepKind(i.kind))
      throw new StartRefused('preflight', ['no-kit-text']);
    let kitText: string = i.kind === 'scan' || i.kind === 'ask' ? '' : ctx.pack.kitText[i.kind];
    let stdinText = i.stdinText;
    let packUsed: string = ctx.pack.source?.commit ?? 'builtin';
    let runPack: CorePack | null = null;
    /** v1.x NPR: the new-product skill's files of a `spec` step while the pack is pinned; NP-D3: the design. */
    let npKitFiles: { pathRel: string; content: string; mode: number }[] = [];
    /** An `alert` run's agent tools, from its security pack (never the development lane's). */
    let alertTools: readonly string[] | null = null;
    if (run) {
      const locked = await lockedPack(ctx, config);
      if ('rules' in locked) throw new StartRefused('preflight', ['lock']);
      runPack = locked.pack;
      if (i.kind === 'scan') {
        const addOn = await securityPackOf(ctx, config);
        if ('rules' in addOn) throw new StartRefused('preflight', ['no-kit-text']);
        const text = addOnKitText(locked.pack.kitText.scan, addOn.pack, run.agent);
        const stdin = locked.pack.stdin.scan;
        if (!text || !stdin) throw new StartRefused('preflight', ['no-kit-text']);
        kitText = text;
        stdinText = stdin;
        alertTools = securityAgentTools(ctx, run.agent);
      } else if (i.kind === 'ask') {
        const text = locked.pack.kitText.ask;
        const stdin = locked.pack.stdin.ask;
        if (!text || !stdin || !locked.pack.agents.answer) throw new StartRefused('preflight', ['no-kit-text']);
        kitText = text;
        stdinText = stdin;
      } else if (i.reviewAgent === true) {
        // autonomy AU-4: the review agent, a read-only step of the verify kind with its own kit.
        const text = locked.pack.autonomy?.review?.kitText;
        if (i.kind !== 'verify' || !text) throw new StartRefused('preflight', ['no-kit-text']);
        stdinText = locked.pack.stdin.verify;
        // AU-8: the app's skills attached for `review` (not for `verify`: this is AU-4's step).
        const appSkills = await stepSkills(ctx, config, run.app, 'review', locked.pack);
        if (!appSkills.ok) throw new StartRefused('preflight', [APP_SKILL_START_RULE]);
        kitText = withAppSkills(text, run.app, appSkills.skills);
      } else {
        kitText = locked.pack.kitText[i.kind];
        // v0.8 (3.6): an event item's run is `sre`'s: its card in place of the implementer's. A locked
        // pack that ships no `sre` card starts no such step.
        if (run.agent === 'core:sre') kitText = sreKitText(kitText, locked.pack);
        if (i.kind !== 'triage') stdinText = locked.pack.stdin[i.kind];
        // v1.x NPR (wave 3 wiring): while the new-product pack is pinned, a `spec` step's kit carries
        // its skill after the core spec kit, and the skill's files beside the worktree (text only;
        // no right). A pinned pack that does not load starts no spec step (fail closed).
        if (i.kind === 'spec') {
          const np = await newProductPackOf(ctx, config);
          if (np && 'rules' in np) throw new StartRefused('preflight', ['new-product-pack']);
          if (np) {
            const text = withNewProductSkill(kitText, np.pack, KIT_DIR_FROM_CWD);
            if (!text) throw new StartRefused('preflight', ['new-product-pack']);
            kitText = text;
            npKitFiles = newProductKitFiles(np.pack);
          }
        }
        // AU-8 (issue 14): the app's attached skills after the step's kit (spec, build, fix, verify;
        // AU-4's review too), for this run's app only. A core skill the locked pack lacks refuses.
        // Issue 14: the factory-wide tier first; an add-on pack's skill from that pinned pack (it
        // must load and ship the skill, or the start is refused).
        const appSkills = await stepSkills(ctx, config, run.app, i.kind, locked.pack);
        if (!appSkills.ok) throw new StartRefused('preflight', [APP_SKILL_START_RULE]);
        kitText = withAppSkills(kitText, run.app, appSkills.skills);
        // NP-D3: the requester's design, read-only beside the worktree (never in it, never exported),
        // with one fixed line naming it as data, while the visual pack is pinned (the design's switch).
        // None, expired or failing a check: the step as before.
        if ((i.kind === 'spec' || i.kind === 'build') && replay === null && config.addOnPacks?.visual) {
          const design = await designForStep(ctx, run.workItemId, { run: run.id });
          if (design !== null) {
            const d = withDesignKit(kitText, design, KIT_DIR_FROM_CWD);
            kitText = d.kitText;
            npKitFiles = [...npKitFiles, d.file];
          }
        }
      }
      packUsed = locked.pack.source?.commit ?? 'builtin';
    }
    // Triage may write `assumptions` only when the pack's own text explains them (read here, before an
    // add-on's skill joins the kit). Replays never may. The result says so, so what is taken back is
    // what was offered.
    const assumptionsOffered = replay === null && i.kind === 'triage' && kitText.includes(FIELD_LABELS.assumptions);
    // Build and fix may report `learned` only when the locked pack's own text explains it (never an app's
    // skill text, which joined the kit above). Replays never may. Unoffered, it is dropped after the step.
    const learnedOffered =
      replay === null &&
      (i.kind === 'build' || i.kind === 'fix') &&
      runPack?.kitText[i.kind].includes(FIELD_LABELS.learned) === true;
    const offer = { assumptions: assumptionsOffered, learned: learnedOffered };
    // ---- AU-19: while the visual pack is pinned and attached to the item's app, a `triage` or
    // `spec` step's kit carries the attached visual skills and its output may hold `visuals`. A
    // pinned pack that does not load starts no such step (fail closed). Replays never get them. ----
    let outputSchema = stepOutputJsonSchema(i.kind, offer);
    let visualsOffered = false;
    if (replay === null && isVisualStepKind(i.kind) && config.addOnPacks?.visual) {
      const app = run ? run.app : i.workItemId ? ((await ctx.store.getWorkItem(i.workItemId))?.app ?? null) : null;
      const visual = await visualKitFor(ctx, config, app, i.kind, kitText, offer);
      if (visual) {
        kitText = visual.kitText;
        outputSchema = visual.outputSchema;
        visualsOffered = true;
      }
    }
    // ---- end AU-19 ----
    // ---- AU-16: while classification is on (`classificationOn`), triage also returns `kind` and
    // `risk` (the core triage skill says how). Replays never get them. ----
    let classificationOffered = false;
    if (replay === null && i.kind === 'triage' && classificationOn(config.policy)) {
      outputSchema = withClassification(outputSchema);
      classificationOffered = true;
    }
    // ---- end AU-16 ----
    // ---- AU-20: while `visual:explain` is attached to the app, a `triage` or `spec` step, or a run's
    // own `verify` step (not the review agent's, not a session review), is offered the explain
    // skill and an optional `explain` field. Replays never are. A pinned pack that does not load
    // means no offer, never a refused start (review L4). ----
    let explainOffered = false;
    if (
      replay === null &&
      config.addOnPacks?.visual &&
      isExplainStepKind(i.kind) &&
      i.reviewAgent !== true &&
      (i.kind !== 'verify' || run !== null)
    ) {
      const app = run ? run.app : i.workItemId ? ((await ctx.store.getWorkItem(i.workItemId))?.app ?? null) : null;
      const ex = await explainKitFor(ctx, config, app, i.kind, kitText, outputSchema);
      if (ex) {
        kitText = ex.kitText;
        outputSchema = ex.outputSchema;
        explainOffered = true;
      }
    }
    // ---- end AU-20 ----

    // Invariant 16 (M1): a pause that landed after the caller's own check stops a run's step
    // here. The entry was registered before this read and `pauseAll` sets the flag before it
    // scans the live entries, so a `kill --all` either sees this entry or this read sees the flag.
    // v0.2: a session review (run-less verify) stops on a pause as well (plan-v0.2 §9 (v)).
    if (i.kind !== 'triage' && (await ctx.store.getFactoryState()).paused) throw new StepPaused();
    // We hold the slot: a `running` step row no live executor owns is left from a failed end.
    await this.reapInSlot(entry, slot);
    // Review fixes S2, C3 (V7-10b requests §5b, §5c): triage and a session review ask the budget
    // before any step row exists, so a deferred one leaves nothing behind and is tried again on a
    // later tick (the item stays `created`). Asked again inside, as every start is.
    if (!run) await this.runlessBudgetGate(i, config, modelId);

    const token = i.kind === 'triage' ? null : generateRunToken();
    const tokenHash = token ? hashRunToken(token) : null;
    // v0.5 §3.1 step 1: the `raise` tool only for a run's build or fix step, and only when the
    // effective agent's `tools` and `ceilings.tools` both hold it (the sink checks again). Its skill
    // rides in that launch's kit text only (V5-10 choice 1): a run without the tool is never told of it.
    // v0.8 agentic defence: an `alert` run's scan step by its add-on agent's tools; the skill is
    // already in its kit text (`addOnKitText`).
    const raise =
      replay === null &&
      runPack !== null &&
      token !== null &&
      (i.kind === 'scan'
        ? raiseToolAllowed({ stepKind: 'scan', agentTools: alertTools, ceilingsTools: config.policy.ceilings.tools })
        : i.kind === 'ask'
          ? raiseToolAllowed({
              stepKind: 'ask',
              agentTools: runPack?.agents.answer?.tools ?? null,
              ceilingsTools: config.policy.ceilings.tools,
            })
          : launchRaise(i.kind, config));
    if (raise && runPack && i.kind !== 'scan') kitText = withRaiseSkill(kitText, runPack);
    // autonomy AU-6: never weaken a check, in every build and fix step's kit (when the pack ships it).
    if (runPack && (i.kind === 'build' || i.kind === 'fix')) kitText = withChecksRule(kitText, runPack);
    const step = await ctx.store.startStep({
      runId: i.runId ?? null,
      workItemId: i.workItemId,
      kind: i.kind,
      mcpTokenHash: tokenHash,
      // v0.2 §3.3: a run-less verify step names the head it reviews (its `commit_sha`).
      ...(runless && i.checkout ? { commitSha: i.checkout.commit } : {}),
      pack: packUsed,
      // Decision 93: the slot this step holds (one: always 1, the column's default).
      ...(slot > 1 ? { slot } : {}),
      actor: 'service',
    });
    entry.stepId = step.id;
    // The heartbeat (M1): a crash loses at most one interval of the step's charged time.
    const beat = setInterval(() => {
      ctx.store.touchStep(step.id).catch(() => undefined);
    }, this.heartbeatMs);
    beat.unref();
    if (tokenHash && i.input) this.inputs.hold(tokenHash, i.input, step.id);

    const sbRunId = i.runId ?? `${runless ? 'session' : 'triage'}-${i.workItemId}`;
    // The step's places (proxy, harness host, sandbox): on the live entry, so a kill reaches them.
    const places: StepPlaces = entry;
    const loss: { lost: boolean; teardown: Promise<void> | null } = { lost: false, teardown: null };
    let tools: { end: () => void } | null = null;
    /** The step's package-manager variables (VS-3, VS-6); none for triage and session reviews. */
    let pmEnv: Record<string, string> = {};
    let res: ExecRes | null = null;
    let result: HarnessResult = NO_RESULT;
    let parsed: HarnessResult | null = null;
    let worktree: Readable | undefined;
    let outcome: 'done' | 'killed' | 'refused' | 'lost' | 'error' = 'error';
    // v0.7 (3.1, 3.2): the key route's lease and meter, and a cap or drift that ended the step.
    let lease: StepLease | null = null;
    let meter: Meter | null = null;
    let meterMode: 'count' | 'usage' | null = null;
    let keyRouteStep = false;
    const cap: { reason: ModelRefusal | null; ending: Promise<void> | null; worktree?: Readable } = {
      reason: null,
      ending: null,
    };
    // Review fix C2: an answer that stops the step (spend limit, refused key, no upstream).
    const stopped: { answer: StopAnswer | null } = { answer: null };
    // Review fix S6: the proxy that holds this step's key, so the lease's end can make it drop it.
    let leasedProxy: ProxyHandle | null = null;
    const stop = () => {
      if (entry.killed) throw new Killed();
      if (loss.lost) throw new Lost();
    };
    try {
      // Preflight is pure and needs no sandbox: do it first.
      // v0.8 agentic defence (SEC-1): an `alert` run never mounts the withheld paths.
      // v1.x ASK: an ask step's worktree is its mount (AGENTS.md and context files only, ASK-1).
      // v1.x MAP (MAP-1): the run's apps; with app roots, the checkout leaves out other apps' roots
      // that do not grant them the read (publish uses the same view).
      const viewApps = run
        ? [run.app]
        : i.checkout
          ? [(i.workItemId ? await this.itemApp(i.workItemId) : null) ?? '']
          : [];
      const checkedOut = i.checkout
        ? await this.checkoutEntries(i.checkout, config, replay?.deny ?? [], viewApps)
        : askRun
          ? [...(i.mount ?? [])]
          : null;
      const entries = checkedOut && scanRun ? checkedOut.filter((e) => !withheldFromAlertRun(e.path)) : checkedOut;
      const protectedEntries = await this.protectedEntries(i, run, entries, config, viewApps);
      // v1.x MAP (MAP-1): the read-only folders of apps in other repos that grant the run's app the
      // read, each at its repo's protected head; read before anything starts (a failure starts nothing).
      const readers = run && entries && !askRun && !scanRun && !replay ? await this.readerTars(run.app, config) : [];
      const refusals = ctx.harness.preflight({
        hostEnv: ctx.hostEnv,
        protectedFiles: harnessConfigHashes(protectedEntries ?? []),
        worktreeFiles: harnessConfigHashes(entries ?? []),
      });
      if (refusals.length > 0) throw new StartRefused('preflight', ruleCodes(refusals.map((r) => r.rule)));
      stop();

      // v0.7 (3.1, 3.6, inv-67): a run's step uses the route its row names (fixed at its start);
      // triage and session reviews the one the applied model map selects. A run whose route the
      // map no longer selects starts no step (`route-changed`), and a route not wired fails closed.
      const routeName: ModelRouteName | null = run ? run.route : selectedRoute(config);
      if (!routeName) throw new SandboxStartRefused('sandbox-refused', ['route-unknown'], 'sandbox');
      if (run && routeChanged(run, config))
        throw new SandboxStartRefused('sandbox-refused', ['route-changed'], 'route-changed');
      const modelRoute = ctx.routes[routeName];
      if (!modelRoute || modelRoute.name !== routeName)
        throw new SandboxStartRefused('sandbox-refused', ['route-not-wired'], 'sandbox');
      const keyRoute: KeyRoute | null = modelRoute.name === 'seat' ? null : modelRoute;
      keyRouteStep = keyRoute !== null;
      if (keyRoute) meterMode = run?.meterMode ?? meterModeFor(ctx.config.deploy, config.models.provider);
      if (keyRoute) this.preflightKeyRoute(step.id);
      // v0.8 (inv-80): a replay run's meter facts are fixed at its one step: `background`, and a
      // dollar cap no higher than the set fixed for it.
      if (replay && run && keyRoute && run.meterMode == null) await this.fixReplayMeter(run, replay, config);
      // 3.3, inv-60: every start asks the budget. A run's step is a step start (at 100% none
      // starts); triage and a session review are starts of their own, with a class the service derives.
      await this.mayStart(i, run, routeName, modelId, meterMode ?? 'count', step.id);
      stop();

      let route: RoutePrep;
      try {
        route = await modelRoute.prepare({ runId: i.runId ?? step.id, modelId });
      } catch {
        // A key route refuses a model it does not pin, or one that is not concrete (3.1).
        throw new SandboxStartRefused('sandbox-refused', ['route-prepare'], 'preflight');
      }
      if (keyRoute && (route.harnessHost !== 'sandbox' || !route.model || route.passThroughHosts.length > 0))
        throw new SandboxStartRefused('sandbox-refused', ['route-prepare'], 'preflight');
      if (!keyRoute && route.model) throw new SandboxStartRefused('sandbox-refused', ['route-prepare'], 'preflight');
      // 3.4: the harness runs where the route says; a host that is not wired fails closed. v0.7
      // (3.5; request V7-7 #3): the `sandbox` host is per microVM: a fixed `ctx.harnessHosts.sandbox`
      // when wired, else the harness's own `sandboxHost(sb, handle)`, made right after `create`.
      const fixedHost = ctx.harnessHosts[route.harnessHost];
      const perMicroVm =
        route.harnessHost === 'sandbox' && fixedHost === undefined && typeof ctx.harness.sandboxHost === 'function';
      if (!perMicroVm && (!fixedHost || fixedHost.name !== route.harnessHost))
        throw new SandboxStartRefused('sandbox-refused', ['harness-host-missing'], 'sandbox');
      const hostName = route.harnessHost;
      if (hostName === 'seat-box' && token && !this.seatTools)
        throw new SandboxStartRefused('sandbox-refused', ['step-tools-missing'], 'sandbox');
      // 3.6, inv-50, runtime 1 (V6-8's gate): the isolation floor, a closed adapter network, the
      // lane within its egress ceilings, a configured and wired proxy. For every step, triage and
      // session reviews included; a run's start checks ran it too, before the run turned `running`.
      const gate = sandboxStartGate({
        config,
        delivered: ctx.sandbox.delivers(),
        deploy: ctx.config.deploy,
        proxy: ctx.proxy,
      });
      if (!gate.ok) throw refusedAs(gate.check, ruleCodes(gate.rules));
      // 3.5, inv-69: with the harness in the microVM, a step with a run token reaches the MCP door
      // through the proxy: its port and path only. No token (triage): no service path at all.
      // Draft decision 85: in local mode the rule is the plan's record; the harness in the Lima VM
      // reaches the door through the runner's ssh forward (the open-local proxy starts nothing).
      let mcp: KeyEgressPlanRequest['mcp'] = null;
      if (token && hostName === 'sandbox') {
        mcp = mcpDoorOf(ctx.mcpUrl());
        if (!mcp) throw refusedAs('proxy-refused', ['bad-mcp-rule']);
      }
      // v0.8 (inv-79): the app's own credential names, from the applied policy (unknown app: null).
      const app = run ? run.app : i.workItemId === null ? null : await this.itemApp(i.workItemId);
      // v0.8 agentic defence: an `alert` run gets no credential at all (inv-90), and while the app
      // has an open `MAL-` item no run of it gets its test credentials (inv-88; unreadable: none).
      const names =
        app === null
          ? null
          : scanRun || askRun || !(await this.testCredentialsAllowed(app))
            ? []
            : appCredentialNames(config, app);
      // A replay never asks the forge (inv-80): its repo reads as private (`null`, the gate's reading).
      const repos = replay ? replayRepoFacts(i) : await this.repoFacts(i, config);
      const plan = this.egressPlan(sbRunId, scanRun || askRun ? modelOnly(config) : config, route, repos, mcp, names);
      // inv-90: an `alert` run's step reaches the model (and on its key route the MCP door) only.
      if (alertRun && !planIsModelOnly(plan)) throw refusedAs('proxy-refused', ['alert-egress']);
      // v1.x TRG: a `schedule` run's likewise; on the seat route its harness reaches the seat
      // listener as every seat step does (the schedule is the owner's own config, not outside input).
      // v1.x ASK (ASK-5): an `ask` run's step likewise. Decision 80: in local mode egress is open for
      // every step (a protection named off at start), so the check does not apply there.
      if ((scheduleRun || askRun) && !isLocalMode(ctx.config) && !planIsModelOnly({ ...plan, seat: null }))
        throw refusedAs('proxy-refused', ['alert-egress']);
      stop();

      // 3.1 (identity 7, 9; inv-62, inv-63): the key, checked and its issue recorded, goes to the
      // run's proxy and nowhere else; the step's meter is bound beside it (3.2, run and step IDs
      // from here, never from a request). A cap refusal or a drift record ends the step.
      let binding: ModelBinding | undefined;
      let secrets: Readonly<Record<string, string>> = {};
      if (keyRoute && plan.model) {
        const deadline = t0 + i.budgetMs;
        try {
          lease = await issueLease(
            ctx,
            {
              route: keyRoute,
              rule: plan.model,
              runId: i.runId ?? null,
              stepId: step.id,
              mayRenew: () => this.mono() < deadline,
              onLost: () => this.endFromMeter(i, places, cap, 'drift'),
              // Review fix S6 (identity 9): at the lease's end or lapse the proxy drops the key, even
              // a proxy kept for a quarantined sandbox.
              onRevoke: async () => {
                if (leasedProxy && ctx.proxy.revoke) await ctx.proxy.revoke(leasedProxy);
              },
              // Identity 7 (request V7-6 #3): the renewed value reaches the running proxy.
              onRenew: async (renewed) => {
                if (places.proxy && ctx.proxy.renew) await ctx.proxy.renew(places.proxy, { ...renewed });
              },
            },
            this.leaseOpts,
          );
        } catch (err) {
          if (err instanceof LeaseRefused) throw new SandboxStartRefused('sandbox-refused', [err.rule], 'preflight');
          throw err;
        }
        secrets = lease.secrets;
        meter = watchedMeter(
          ctx.budget.meterFor({ runId: i.runId ?? null, stepId: step.id }),
          step.id,
          (reason) => this.endFromMeter(i, places, cap, reason),
          ctx.log,
          (cls) => this.endFromAnswer(places, cap, stopped, cls),
        );
        binding = { meter, route: keyRoute, runId: i.runId ?? null, stepId: step.id };
      }
      stop();

      // v0.8 (inv-79, identity 3): the plan's credential rules get their values, read now from the
      // registry's files and checked again; none while `INJECTION_MODE` is off (the plan has no rule).
      if (plan.sandbox.inject.length > 0) {
        try {
          secrets = { ...secrets, ...(await credentialSecrets(plan.sandbox.inject, ctx.config.deploy)) };
        } catch (err) {
          throw refusedAs('proxy-refused', [err instanceof CredentialRefused ? err.rule : 'credential-unreadable']);
        }
      }
      stop();

      // Runtime 1, inv-47: the proxy first; no sandbox without it.
      try {
        // inv-54: no inject rule while injection is off; v0.7: the model rule's secret; v0.8: the app's credentials.
        places.proxy = binding
          ? await ctx.proxy.start(plan, { ...secrets }, binding)
          : await ctx.proxy.start(plan, { ...secrets });
      } catch (err) {
        if (err instanceof ProxyRefused) throw egressRefused(err.refusals);
        if (err instanceof NotWired) throw refusedAs('proxy-refused', ['proxy-not-wired']);
        throw err;
      } finally {
        secrets = {};
      }
      const proxy = places.proxy;
      if (lease) leasedProxy = proxy;
      ctx.proxy.onExit(proxy, () => {
        if (loss.lost || entry.killed) return;
        loss.lost = true;
        loss.teardown = this.lostTeardown(places, proxy.runId);
      });
      stop();

      try {
        // Decision 93: the slot's own VM (slot 1, the only one, passes nothing: as before).
        places.handle = await ctx.sandbox.create(sbRunId, step.id, {
          proxy: proxy.sandbox,
          ...(slot > 1 ? { slot } : {}),
        });
      } catch (err) {
        if (err instanceof SandboxRefused) {
          const rules = ruleCodes(err.refusals.map((r) => r.rule));
          // No usable KVM fails the run `isolation-unavailable` (decision 18); export keeps v0.4's
          // `isolation.unavailable` for a refused `create`.
          const reason = rules.includes('isolation-unavailable') ? 'isolation-unavailable' : 'sandbox';
          throw new SandboxStartRefused('sandbox-refused', rules, reason);
        }
        throw err;
      }
      const handle = places.handle;
      if (loss.lost) await this.destroyNow(places);
      stop();
      // 3.5, inv-66: in the microVM, the harness binary is hashed right after `create`, before
      // anything of the worktree arrives or the binary runs, and must be the deployment's digest.
      // Draft decision 85: local mode's seat route also runs on a `sandbox` host (the Lima VM step
      // folder, where the runner pins the binary); the digest is a key route's check (inv-66), and
      // the version check below (invariant 4) holds on every host.
      const host = this.hostFor(fixedHost, handle);
      if (host.name === 'sandbox' && keyRoute) await this.checkDigest(host, sbRunId, step.id, config);
      stop();
      // For the reaper (runtime 7): the step owns this sandbox and this proxy.
      await ctx.store.setStepSandbox(step.id, {
        sandboxId: handle.id,
        proxyId: proxy.id,
        adapter: ctx.sandbox.adapter,
      });
      if (run && (run.containment ?? null) === null) await this.recordContainment(run, host);
      places.harness = { host, runId: sbRunId, stepId: step.id };
      stop();

      // Invariant 4: the binary on the harness host reports exactly the Runner's pin.
      const pin = config.runner.harness.version;
      let found: string;
      try {
        found = await ctx.harness.version(host, sbRunId, step.id);
      } catch (err) {
        stop();
        if (err instanceof SandboxError) throw err;
        throw new StartRefused('harness-version', ['version-unreadable']);
      }
      if (found !== pin) throw new StartRefused('harness-version', ['version-mismatch']);
      if (run && run.harnessVersion !== found) await ctx.store.updateRun(run.id, { harnessVersion: found });
      stop();

      if (entries) await ctx.sandbox.putFiles(handle, tarFromEntries(entries), STEP_DIRS.worktree);
      // v1.x MAP: each reader mount beside the worktree (`readers/<app>/`), never in it: never exported.
      for (const r of readers) await ctx.sandbox.putFiles(handle, tarFromEntries(r.entries), r.mount.dest);
      // v0.8 agentic defence (VS-3, VS-6; inv-86): a run step's package-manager settings, with the
      // run's one exception when it has one (written to the run row first).
      if (run && entries && !askRun) {
        const exception = i.kind === 'build' || i.kind === 'fix' ? await runException(ctx, run) : null;
        const pm = stepPackageConfig(exception);
        pmEnv = pm.env;
        const files: TarEntry[] = Object.entries(pm.files).map(([path, text]) => ({
          path,
          type: 'file',
          content: Buffer.from(text, 'utf8'),
          mode: 0o644,
        }));
        await ctx.sandbox.putFiles(handle, tarFromEntries(files), PM_DIR);
      }
      const launch = ctx.harness.launch({
        kind: i.kind,
        modelId,
        maxTurns:
          i.kind === 'scan'
            ? Math.min(stepMaxTurns(config), STEP_LIMITS.scanTurns)
            : i.kind === 'ask'
              ? Math.min(stepMaxTurns(config), STEP_LIMITS.askTurns)
              : // GH-104 spec 2: verify's budget from `runVerifyStep` (absent: today's 30).
                i.kind === 'verify'
                ? (i.maxTurns ?? STEP_LIMITS.verifyTurns)
                : stepMaxTurns(config),
        // GH-118: a long request's triage turns (the harness holds them to the fixed ceiling).
        ...(i.kind === 'triage' && i.triageTurns !== undefined ? { triageTurns: i.triageTurns } : {}),
        // The door's bound address, not the configured port (a test binds port 0).
        ...(token ? { mcp: { url: ctx.mcpUrl(), token } } : {}),
        // AU-19: `stepOutputJsonSchema(i.kind)`, or with `visuals` when offered. Autonomy AU-4: the
        // review agent's verdict shape (the step is of the verify kind, never offered visuals).
        outputSchema: i.reviewAgent === true ? reviewAgentOutputJsonSchema() : outputSchema,
        kitText,
        stdinText,
        ...(raise ? { raise: true } : {}),
        harnessHost: host.name,
        // 3.5 (request V7-7 #1): the route's exact environment and the proxy; the harness checks
        // both and builds the whole closed environment from them.
        ...(keyRoute ? { route: { name: keyRoute.name, env: { ...route.env }, proxyUrl: proxy.sandbox.url } } : {}),
      });
      // v0.3 §3.4 step 3: fixed pack files (the onboard scripts) beside the worktree, never in it.
      // v0.6: in the microVM, where the agent's commands run, in its own `kit/` folder: the
      // microVM never has a `harness/` folder (the seat box's guard refuses one, inv-51), and the
      // harness files (the MCP config with the run token) go to the harness host only.
      const own = new Set(launch.files.map((f) => f.pathRel));
      const nested = (a: string, b: string) => a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`);
      // v1.x NPR: the new-product skill's files join a `spec` step's kit while the pack is pinned.
      // NP-D3: the requester's design joins a `spec` or `build` step's kit (`kit/design/design.html`).
      const kitFiles = [...(i.kitFiles ?? []), ...npKitFiles];
      if (kitFiles.some((f) => [...own].some((o) => nested(o, f.pathRel))))
        throw new Error('a kit file collides with the harness files');
      const kit: TarEntry[] = kitFiles.map((f) => ({
        path: f.pathRel,
        type: 'file',
        content: Buffer.from(f.content, 'utf8'),
        mode: f.mode,
      }));
      if (kit.length > 0) await ctx.sandbox.putFiles(handle, tarFromEntries(kit), KIT_DIR);
      stop();

      // Candidate A: the four tools reach this step's microVM, with the proxy variables of its
      // sandbox listener (3.4); the run token is refused in anything sent there.
      if (token && host.name === 'seat-box' && this.seatTools) {
        tools = this.seatTools.startStep({
          runToken: token,
          handle,
          kind: i.kind,
          env: { ...proxyEnvFor(proxy.sandbox), ...pmEnv },
        });
      }
      const timeoutMs = Math.max(1, Math.floor(i.budgetMs - (this.mono() - t0)));
      // A key route's environment is the harness's plan alone (it took the route's variables in
      // `launch`). On `seat` the plan's closed set wins over anything the route adds (it adds nothing).
      const toRun: LaunchPlan = keyRoute
        ? { ...launch, env: { ...launch.env, ...pmEnv } }
        : { ...launch, env: { ...route.env, ...launch.env } };
      res = await this.execWithBackstop(places, toRun, timeoutMs, entry);
      stop();

      parsed = ctx.harness.parseResult(res.stdout);
      result = trustedResult(parsed, res);
      if ((i.kind === 'build' || i.kind === 'fix') && !learnedOffered) result = withoutLearned(result);
      // Decision 93: the slot VM's seat login, as this step showed it (`factory status`).
      if (result.ok) this.logins.set(slot, 'ok');
      else if (seatLoginFailed(res)) this.logins.set(slot, 'broken');
      if (stopped.answer) {
        // Review fix C2: the provider's answer stopped the step; nothing of it is published.
        await cap.ending;
        stop();
        result = { ok: false, turns: result.turns, permissionDenials: result.permissionDenials };
      } else if (cap.reason) {
        // 3.2: the meter ended the step. What the step wrote was taken before the harness was
        // killed; a drift publishes nothing (the answer came from another model or provider).
        await cap.ending;
        stop();
        ctx.log.warn('run.step_capped', { stepId: step.id, reason: cap.reason });
        result = { ok: false, turns: result.turns, permissionDenials: result.permissionDenials };
        if (cap.reason !== 'drift') worktree = cap.worktree;
      } else if (WORKTREE_KINDS.includes(i.kind) && places.handle) {
        // §7: on timeout too, take what exists so it can be published.
        worktree = await this.takeWorktree(places.handle);
      }
      stop();
      outcome = 'done';
    } catch (err) {
      if (entry.killed) outcome = 'killed';
      else if (loss.lost) outcome = 'lost';
      else if (err instanceof StartRefused) {
        outcome = 'refused';
        throw err;
      } else throw err;
    } finally {
      clearInterval(beat);
      if (tokenHash) this.inputs.drop(tokenHash);
      tools?.end();
      await this.endPlaces(places, loss, i.runId ?? null);
      // 3.2: no call closes for free: calls admitted and never recorded are priced now, once the
      // proxy (the only recorder) is gone. Then the lease ends (identity 9).
      if (meter) {
        try {
          await meter.close(step.id);
        } catch {
          ctx.log.error('run.meter_close_failed', { stepId: step.id });
        }
      }
      await lease?.end();
      // Review fix S3/C4: count mode's reported dollars, triage and session reviews included,
      // capped and counted in the month at once (the budget's `addReported`).
      if (keyRouteStep && meterMode === 'count') await this.addReported(i.runId ?? null, step.id, parsed);
      const wallMs = Math.max(0, Math.round(this.mono() - t0));
      const end: StepEnd = {
        state:
          outcome === 'killed' || outcome === 'lost' ? 'killed' : outcome === 'done' && result.ok ? 'ok' : 'failed',
        exitCode: res?.exitCode ?? null,
        timedOut: res?.timedOut ?? false,
        turns: outcome === 'done' || outcome === 'killed' ? result.turns : null,
        reportedCostUsd: result.reportedCostUsd ?? null,
        permissionDenials: result.permissionDenials,
        errorCode: outcome === 'done' ? (result.errorCode ?? null) : null,
        wallMs,
      };
      await this.endStep(step.id, end);
    }
    if (stopped.answer && outcome === 'done') {
      // Review fix C2: the caller requeues the run (a `budget` answer into the budget queue), or
      // leaves a triage item for a later tick; never retried elsewhere.
      ctx.log.warn('run.step_answer_stopped', { stepId: step.id, answer: stopped.answer });
      throw new StepDeferred(`answer-${stopped.answer}`, [stopped.answer], stopped.answer === 'budget', step.id);
    }
    if (outcome === 'lost') {
      // A run-less step has nothing to requeue: its caller fails it.
      // A replay run is never requeued: its caller records `infra`.
      if (!i.runId || replay) throw new ProxyLost();
      await afterProxyLoss(ctx, i.runId, step.id);
    }
    // A lost proxy reads as a kill to the caller: the run was requeued or failed here, and nothing
    // of the step is published.
    const killed = outcome === 'killed' || outcome === 'lost';
    // A cap refusal is the step's limit (3.2): the caller publishes what exists and fails `limit`,
    // before green checks and after (the pull request stays for full review).
    const capped = outcome === 'done' && cap.reason !== null && cap.reason !== 'drift';
    return {
      stepId: step.id,
      result: killed ? NO_RESULT : result,
      timedOut: outcome === 'done' && ((res?.timedOut ?? false) || capped),
      killed,
      wallMs: Math.max(0, Math.round(this.mono() - t0)),
      ...(outcome === 'done' && worktree ? { worktree } : {}),
      ...(visualsOffered ? { visualsOffered: true as const } : {}), // AU-19
      ...(classificationOffered ? { classificationOffered: true as const } : {}), // AU-16
      ...(assumptionsOffered ? { assumptionsOffered: true as const } : {}),
      ...(explainOffered ? { explainOffered: true as const } : {}), // AU-20
    };
  }

  /**
   * The run's egress plan (3.3, 3.6): the egress module's gates and builder over the lane's
   * sandbox block and the deployment. A refusal throws: `egress-open-private` fails the run
   * `preflight`, anything else `proxy-refused` (`sandbox`). A plan with an inject rule is refused here too:
   * injection is off (`INJECTION_MODE`, inv-54), whatever the module returned.
   */
  private egressPlan(
    runId: string,
    config: EffectiveConfig,
    route: RoutePrep,
    repos: RepoFacts[],
    mcp: KeyEgressPlanRequest['mcp'],
    appCredentials: readonly string[] | null,
  ): EgressPlan {
    const ctx = this.ctx();
    const request: KeyEgressPlanRequest = {
      runId,
      lane: config.lane,
      route,
      repos,
      // v0.8 (inv-79): `apps.<app>.credentials`; the plan holds the registry's rules for these only.
      appCredentials,
      deploy: ctx.config.deploy ?? NO_DEPLOY,
      mcp,
    };
    const planned = ctx.egress.plan(request);
    if (Array.isArray(planned)) throw egressRefused(planned);
    if (INJECTION_MODE === 'off' && planned.sandbox.inject.length > 0) throw refusedAs('proxy-refused', ['inject-off']);
    if (planned.runId !== runId) throw refusedAs('proxy-refused', ['bad-run-id']);
    // v0.7 (inv-62, inv-64, inv-69): the plan carries exactly the route's model rule and the door asked for.
    if (Boolean(planned.model) !== Boolean(route.model) || (planned.model && planned.seat))
      throw refusedAs('proxy-refused', ['bad-model-rule']);
    if (
      (planned.mcp ?? null) === null ? mcp !== null : planned.mcp?.port !== mcp?.port || planned.mcp?.path !== mcp?.path
    )
      throw refusedAs('proxy-refused', ['bad-mcp-rule']);
    return planned;
  }

  /**
   * `Budget.mayStart` for this start (3.3, inv-60, inv-61). A run's step is a step start; triage,
   * a session review and a question's one step are starts of their own class. `budget` refuses with
   * the run's `limit` (a running run is never queued again here); `unpriced` with `preflight`. A throw fails closed.
   * Decision 59: the record-only budget answers yes and `preflight` refuses only `route-unknown`;
   * the caps reached are reported by the meter (`budget.warning`), never by ending the step.
   */
  private async mayStart(
    i: StepRequest,
    run: Run | null,
    route: ModelRouteName,
    modelId: string,
    meterMode: 'count' | 'usage',
    stepId: string | null = null,
  ): Promise<void> {
    const ctx = this.ctx();
    let startClass: Run['startClass'];
    if (run) startClass = runStartClass(run, null, ctx.config.owner.id);
    else if (i.kind === 'triage' && i.workItemId !== null) {
      const item = await ctx.store.getWorkItem(i.workItemId).catch(() => null);
      startClass = stepStartClass('triage', item, ctx.config.owner.id);
    } else startClass = stepStartClass('session-review', null, ctx.config.owner.id);
    const ask = (): ReturnType<ServiceContext['budget']['mayStart']> => {
      try {
        return ctx.budget.mayStart(
          {
            route,
            kind: run && i.kind !== 'ask' ? 'step' : 'run',
            startClass: startClass ?? 'background',
            modelId,
            meterMode,
          },
          ctx.clock.now(),
        );
      } catch {
        throw new SandboxStartRefused('sandbox-refused', ['budget-unavailable'], 'sandbox');
      }
    };
    let may = ask();
    if (!may.ok && may.reason === 'month-unknown' && ctx.budget.refresh) {
      // Review fix C3: the month is loading (just after 00:00 UTC on the 1st, or a failed sweep):
      // wait on one load, then ask again. Still unknown: the step waits, it never fails `limit`.
      await withinMs(ctx.budget.refresh(ctx.clock.now()), MONTH_LOAD_WAIT_MS).catch(() => undefined);
      may = ask();
    }
    if (may.ok) return;
    if (may.reason === 'unpriced') throw new SandboxStartRefused('sandbox-refused', ['unpriced'], 'preflight');
    // 100% (inv-60) or unknown: the run waits (held for the month at 100%); triage waits too.
    throw new StepDeferred(may.reason, [may.reason], may.reason === 'budget', stepId);
  }

  /** A run-less step's budget questions, before its step row: preflight, then `mayStart`. */
  private async runlessBudgetGate(i: StepRequest, config: EffectiveConfig, modelId: string): Promise<void> {
    const ctx = this.ctx();
    const routeName = selectedRoute(config);
    if (!routeName || routeName === 'seat' || ctx.routes[routeName]?.name !== routeName) return; // refused inside
    this.preflightKeyRoute();
    await this.mayStart(i, null, routeName, modelId, meterModeFor(ctx.config.deploy, config.models.provider));
  }

  /**
   * Review fix S2 (inv-68): every key-route step, triage and session reviews included, starts only
   * while `budget.preflight()` has no refusal (the caps and the provider's limit agree), before any
   * lease is issued. A throw fails closed.
   */
  private preflightKeyRoute(stepId: string | null = null): void {
    let refusals: { rule: string }[];
    try {
      refusals = this.ctx().budget.preflight();
    } catch {
      refusals = [{ rule: 'budget-unavailable' }];
    }
    if (refusals.length > 0) throw new StepDeferred('preflight', ruleCodes(refusals.map((r) => r.rule)), false, stepId);
  }

  /**
   * The step's harness host: the wired one, else (3.5) the harness's own `sandbox` host over this
   * microVM. A host of another name than the route's fails closed.
   */
  private hostFor(fixed: HarnessHost | undefined, handle: SandboxHandle): HarnessHost {
    const ctx = this.ctx();
    const host = fixed ?? ctx.harness.sandboxHost?.(ctx.sandbox, handle);
    if (!host || (fixed === undefined && host.name !== 'sandbox'))
      throw new SandboxStartRefused('sandbox-refused', ['harness-host-missing'], 'sandbox');
    return host;
  }

  /** 3.5, inv-66: the host's hash of the harness binary equals `deploy.harness.digests[pin]`. */
  private async checkDigest(host: HarnessHost, runId: string, stepId: string, config: EffectiveConfig): Promise<void> {
    const want = this.ctx().config.deploy?.harness?.digests?.[config.runner.harness.version];
    if (!want || !host.digest) throw new StartRefused('harness-version', ['digest-missing']);
    let got: string;
    try {
      got = await host.digest(runId, stepId);
    } catch (err) {
      if (err instanceof SandboxError) throw err;
      throw new StartRefused('harness-version', ['digest-unreadable']);
    }
    if (got !== want) throw new StartRefused('harness-version', ['digest-mismatch']);
  }

  /**
   * 3.2: the meter refused at the run's cap, or recorded a drift (or the lease could not be renewed,
   * read as a drift: nothing more is published). The step ends from outside, by the kill path: what
   * the step wrote is taken first (not on a drift), then the harness is killed, which ends `exec`.
   * Once per step; a kill or a lost proxy that came first wins.
   */
  private endFromMeter(
    i: StepRequest,
    places: StepPlaces,
    cap: { reason: ModelRefusal | null; ending: Promise<void> | null; worktree?: Readable },
    reason: ModelRefusal,
  ): void {
    if (cap.reason) return;
    cap.reason = reason;
    const ctx = this.ctx();
    cap.ending = (async () => {
      if (reason !== 'drift' && WORKTREE_KINDS.includes(i.kind) && places.handle) {
        cap.worktree = await this.takeWorktree(places.handle);
      }
      await killHarness(ctx, places);
    })().catch(() => {
      ctx.log.error('run.cap_end_failed', { reason });
    });
  }

  /**
   * Review fix C2: the provider answered a spend-limit or billing error, a refused key or no
   * upstream. The harness is killed (by the kill path); nothing of the step is taken. Once per step.
   */
  private endFromAnswer(
    places: StepPlaces,
    cap: { reason: ModelRefusal | null; ending: Promise<void> | null },
    stopped: { answer: StopAnswer | null },
    cls: StopAnswer,
  ): void {
    if (cap.reason || stopped.answer) return;
    stopped.answer = cls;
    const ctx = this.ctx();
    cap.ending = killHarness(ctx, places).catch(() => {
      ctx.log.error('run.answer_end_failed', { answer: cls });
    });
  }

  /**
   * Count mode (3.2; review fix S3/C4): the harness-reported dollars of the step, run or triage,
   * go to the budget (capped, stored as evidence, counted in the month at once); never `spend_usd`.
   */
  private async addReported(runId: string | null, stepId: string, parsed: HarnessResult | null): Promise<void> {
    const micros = reportedMicros(parsed?.reportedCostUsd);
    if (micros === null) return;
    const ctx = this.ctx();
    if (!ctx.budget.addReported) {
      ctx.log.warn('run.reported_usd_uncounted', { stepId });
      return;
    }
    try {
      await ctx.budget.addReported({ runId, stepId }, parsed?.reportedCostUsd ?? 0);
    } catch {
      ctx.log.warn('run.reported_usd_unrecorded', { stepId });
    }
  }

  /**
   * The mounted repo and whether it is private (3.6). Read only when the lane asks for `open`, the
   * one level the fact decides; otherwise left unknown (`null`), which the gate reads as private.
   */
  private async repoFacts(i: StepRequest, config: EffectiveConfig): Promise<RepoFacts[]> {
    if (!i.checkout) return [];
    let priv: boolean | null = null;
    if ((config.lane.sandbox?.egress ?? DEFAULT_EFFECTIVE_SANDBOX.egress) === 'open') {
      try {
        priv = (await this.ctx().forge.installation(i.checkout.repo)).private;
      } catch {
        priv = null;
      }
    }
    return [{ repo: i.checkout.repo, private: priv }];
  }

  /** A run-less step's app (triage, a session review): its item's; null when unreadable (fail closed). */
  /**
   * inv-88 (VS-4's guard, applied here): false while the app has an open `MAL-` item, or when that
   * cannot be read (fail closed). Every run step of the app asks before its credentials are named.
   */
  private async testCredentialsAllowed(app: string): Promise<boolean> {
    const ctx = this.ctx();
    const guard = await maliciousRunGuard(ctx, app);
    if (!guard.testCredentials) ctx.log.warn('run.test_credentials_withheld', { app });
    return guard.testCredentials;
  }

  private async itemApp(workItemId: string): Promise<string | null> {
    try {
      return (await this.ctx().store.getWorkItem(workItemId))?.app ?? null;
    } catch {
      return null;
    }
  }

  /**
   * v0.8 (inv-80): a replay run's meter facts, once, at its one step: the class `background` the
   * store created it with, the runner's meter mode and a dollar cap no higher than the set's.
   */
  private async fixReplayMeter(run: Run, replay: ReplayRun, config: EffectiveConfig): Promise<void> {
    const ctx = this.ctx();
    const own = runBudgetUsd(config);
    const meterMode = meterModeFor(ctx.config.deploy, config.models.provider);
    try {
      await ctx.store.setRunMeter(run.id, {
        meterMode,
        startClass: 'background',
        budgetUsd: own === null ? replay.maxBudgetUsd : Math.min(own, replay.maxBudgetUsd),
        callCap: meterMode === 'count' ? runCallCap(config) : null,
      });
    } catch {
      throw new StartRefused('preflight', ['meter-unset']);
    }
  }

  /** `runs.containment`, set once (the store's trigger refuses a change). */
  private async recordContainment(run: Run, host: HarnessHost): Promise<void> {
    await this.ctx().store.updateRun(run.id, { containment: CONTAINMENT_OF[host.name] });
  }

  /** The proxy exited by itself: the harness and the sandbox go at once (3.5). */
  private async lostTeardown(places: StepPlaces, runId: string): Promise<void> {
    const ctx = this.ctx();
    ctx.log.error('run.proxy_lost', { runId });
    places.proxy = null;
    await killHarness(ctx, places);
    await destroySandbox(ctx, places);
  }

  /** A proxy lost while `create` was in flight: the new sandbox goes at once. */
  private async destroyNow(places: StepPlaces): Promise<void> {
    await destroySandbox(this.ctx(), places);
  }

  /**
   * The normal end, and the end after a kill or a loss (each part is idempotent): kill the
   * harness, destroy the sandbox, collect the run's denials, stop the proxy only when the sandbox
   * is confirmed gone (review M1). Never throws.
   */
  private async endPlaces(places: StepPlaces, loss: { teardown: Promise<void> | null }, runId: string | null) {
    const ctx = this.ctx();
    if (loss.teardown) await loss.teardown;
    await killHarness(ctx, places);
    places.harness = null;
    const gone = await destroySandbox(ctx, places);
    const proxy = places.proxy;
    places.proxy = null;
    if (!proxy) return;
    // Counts per host and port, for `status` and the digest; nothing is killed for a denial.
    if (runId) {
      try {
        await ctx.egress.collect(proxy, runId);
      } catch {
        ctx.log.error('run.denials_uncollected', { runId });
      }
    }
    // Review M1: never before the sandbox is confirmed gone. A quarantined sandbox keeps its proxy
    // (its own plan, its port held), so no later proxy can take that address; the reaper destroys
    // the sandbox, then stops the proxy, once no running step owns them.
    if (!gone) {
      ctx.log.error('run.proxy_kept', { runId: proxy.runId });
      return;
    }
    await stopProxy(ctx, proxy);
  }

  private async checkoutEntries(
    c: { repo: { owner: string; name: string }; commit: string; overlayProtected?: readonly string[] },
    config: EffectiveConfig,
    /** v0.8: a replay set's own deny list (fixed into the set), beside the applied one. */
    extraDeny: readonly string[] = [],
    /** v1.x MAP: the run's apps (the checkout's app view); empty: every path. */
    apps: readonly string[] = [],
    /** v1.x fix round (correctness w23 finding 6): false for a reader mount (no publish follows). */
    remember = true,
  ): Promise<TarEntry[]> {
    // v1.x MAP (fix round, security w23 finding 1): the publisher reads this list under the repo's
    // app roots as well (`mounts.denyFor`), the same reading publish and the reader mounts use.
    const tar = await this.ctx().publisher.checkout({
      repo: c.repo,
      commit: c.commit,
      deny: [...new Set([...config.policy.deny, ...extraDeny])],
      ...(c.overlayProtected && c.overlayProtected.length > 0 ? { overlayProtected: c.overlayProtected } : {}),
      ...(apps.length > 0 ? { apps } : {}),
      ...(remember ? {} : { remember: false }),
    });
    return readTar(tar);
  }

  /**
   * v1.x MAP (MAP-1): the reader mounts of a run of `app`: for each app in another repo whose
   * `readers` grant it, that app's root at its repo's protected head (never a factory branch),
   * less `dataBoundaries.deny`, harness configs, nested `.git`, deeper apps and every link. MAP off:
   * none. An unreadable head, or over the caps, is start check `reader-unavailable`.
   */
  private async readerTars(
    app: string,
    config: EffectiveConfig,
  ): Promise<{ mount: ReaderMount; entries: TarEntry[] }[]> {
    const plan = readerMountsOf(config, [app]);
    if (!plan.ok) throw new StartRefused('reader-unavailable', [plan.check]);
    const out: { mount: ReaderMount; entries: TarEntry[] }[] = [];
    let bytes = 0;
    for (const mount of plan.mounts) {
      let all: TarEntry[];
      try {
        const head = await this.ctx().forge.defaultBranch(mount.repo);
        // Never remembered: the reader's repo may be another run's own (its saved view stays).
        all = await this.checkoutEntries({ repo: mount.repo, commit: head.sha }, config, [], [], false);
      } catch {
        throw new StartRefused('reader-unavailable', ['head-unreadable']);
      }
      const entries: TarEntry[] = [];
      for (const e of all) {
        if (e.type !== 'file') continue;
        const rel = readerEntry(config, mount, e.path);
        if (rel === null) continue;
        bytes += e.content.length;
        if (bytes > READER_MOUNT_CAPS.maxTotalBytes) throw new StartRefused('reader-unavailable', ['over-cap']);
        entries.push({ path: rel, type: 'file', content: e.content, mode: 0o444 });
      }
      out.push({ mount, entries });
    }
    return out;
  }

  /**
   * What preflight compares the worktree's harness config with (invariant 5). A run's step: the
   * run's `app_commit`. A run-less verify step (v0.2 §3.3) has no run: the protected head (the
   * default branch head), read on its own, never the step's own checkout, which would always
   * match. If the head moved between the overlay and this read, preflight refuses: fail closed.
   * Review m1: a handed-over run (`run.created.startFrom` `session-head`) has the person's session
   * head as its `app_commit`, so it compares with the protected head too (§3.5 step 3: a session
   * head behind a `.claude/**` or `.mcp.json` change on the default branch fails with `preflight`).
   */
  private async protectedEntries(
    i: StepRequest,
    run: { id: string; appCommit: string } | null,
    entries: TarEntry[] | null,
    config: EffectiveConfig,
    /** v1.x MAP: the same app view as the step's checkout. */
    apps: readonly string[] = [],
  ): Promise<TarEntry[] | null> {
    if (!i.checkout) return entries;
    if (run && (await runStartFrom(this.ctx(), run)) !== 'session-head') {
      return i.checkout.commit === run.appCommit
        ? entries
        : this.checkoutEntries({ repo: i.checkout.repo, commit: run.appCommit }, config, [], apps);
    }
    let head: { sha: string };
    try {
      head = await this.ctx().forge.defaultBranch(i.checkout.repo);
    } catch {
      throw new StartRefused('preflight', ['protected-head-unreadable']);
    }
    return this.checkoutEntries({ repo: i.checkout.repo, commit: head.sha }, config, [], apps);
  }

  /**
   * Execs on the harness host with its own timeout; if `exec` has not returned `graceMs` after it,
   * the service kills the harness and destroys the sandbox (every process ends) and treats the
   * step as timed out with no output.
   */
  private async execWithBackstop(
    places: StepPlaces,
    plan: LaunchPlan,
    timeoutMs: number,
    entry: LiveEntry,
  ): Promise<ExecRes> {
    const h = places.harness;
    if (!h) throw new SandboxError('internal', 'no harness host');
    const exec = h.host.exec(h.runId, h.stepId, plan, timeoutMs);
    exec.catch(() => undefined);
    let timer: NodeJS.Timeout | undefined;
    const backstop = new Promise<'backstop'>((resolve) => {
      timer = setTimeout(() => resolve('backstop'), timeoutMs + this.graceMs);
    });
    try {
      const first = await Promise.race([exec, backstop]);
      if (first !== 'backstop') return first;
    } finally {
      clearTimeout(timer);
    }
    const ctx = this.ctx();
    ctx.log.warn('run.step_backstop', { runId: entry.runId, stepId: entry.stepId });
    // A timeout ends the seat-box harness the same way as a kill: `destroy` no longer reaches it.
    await killHarness(ctx, places);
    await destroySandbox(ctx, places);
    await Promise.race([exec.catch(() => null), new Promise((r) => setTimeout(r, this.graceMs).unref())]);
    return { exitCode: null, stdout: '', stderr: '', timedOut: true };
  }

  /** The worktree tar, fully buffered (the sandbox is destroyed right after). Absent on failure. */
  private async takeWorktree(handle: SandboxHandle): Promise<Readable | undefined> {
    try {
      const stream = await this.ctx().sandbox.getFiles(handle, { kind: 'worktree', srcRel: STEP_DIRS.worktree });
      const chunks: Buffer[] = [];
      for await (const c of stream) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c as Uint8Array));
      return Readable.from([Buffer.concat(chunks)]);
    } catch {
      this.ctx().log.warn('run.get_failed', {});
      return undefined;
    }
  }

  /**
   * Ends the step row. Its span and generation are exported from the `step.ended` row this writes
   * (v0.4 3.1: nothing is emitted inline; the export tick reads the log).
   */
  private async endStep(stepId: string, end: StepEnd): Promise<void> {
    const ctx = this.ctx();
    // One transaction ends the step and adds its wall time and turns to the run (m6). A
    // transient failure is retried; if every try fails, the next slot holder or worker tick
    // ends the orphaned row (M5) and recovers the wall time from its start.
    for (let attempt = 0; ; attempt += 1) {
      try {
        await ctx.store.finishStep(stepId, end, 'service');
        break;
      } catch (err) {
        const wait = this.finishRetryMs[attempt];
        if (err instanceof StoreConflictError || wait === undefined) {
          ctx.log.error('run.finish_step_failed', { stepId, attempts: attempt + 1 });
          break;
        }
        await new Promise((r) => setTimeout(r, wait));
      }
    }
  }
}

/**
 * A run-less step is a session review only (v0.2 §3.3): `verify`, with a checkout of the reviewed
 * head under the protected overlay, and an input about that same head. Anything else is a bug in
 * the caller: refused before any row or sandbox exists.
 */
function checkRunlessVerify(i: StepRequest): void {
  if (i.kind !== 'verify') throw new Error('only triage and a session verify step run without a run');
  const overlay = i.checkout?.overlayProtected ?? [];
  if (!i.checkout || overlay.length === 0) throw new Error('a session verify step needs the protected overlay');
  if (!SESSION_VERIFY_OVERLAY.every((g) => overlay.includes(g)))
    throw new Error('a session verify step overlays every harness-config path');
  if (i.input?.kind !== 'verify' || i.input.headSha !== i.checkout.commit)
    throw new Error('a session verify step reviews the head it checks out');
}

/**
 * Kit files (v0.3) are fixed pack text for a run's step: relative paths with no empty, `.` or
 * `..` segment, at most 64 files. Anything else is a bug in the caller, refused before any row.
 */
function checkKitFiles(i: StepRequest): void {
  const kit = i.kitFiles ?? [];
  if (kit.length === 0) return;
  if (i.runId === undefined) throw new Error('kit files are for a run step only');
  if (kit.length > 64) throw new Error('too many kit files');
  const seen = new Set<string>();
  for (const f of kit) {
    const segs = f.pathRel.split('/');
    if (f.pathRel.startsWith('/') || f.pathRel.includes('\\') || f.pathRel.includes('\0') || seen.has(f.pathRel))
      throw new Error('a kit file path must be relative and unique');
    if (segs.some((s) => s === '' || s === '.' || s === '..')) throw new Error('a kit file path must be relative');
    seen.add(f.pathRel);
  }
}

/** SHA-256 per harness-config path (`.claude/**`, `.mcp.json` at any depth) for preflight. */
export function harnessConfigHashes(entries: readonly TarEntry[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const e of entries) {
    if (!matchAny(FORBIDDEN_PATHS['harness-config'], e.path)) continue;
    if (e.type === 'file') out.set(e.path, createHash('sha256').update(e.content).digest('hex'));
    else if (e.type === 'symlink')
      out.set(e.path, createHash('sha256').update(`symlink:${e.linkTarget}`).digest('hex'));
    else if (e.type === 'other') out.set(e.path, createHash('sha256').update(`other:${e.tarType}`).digest('hex'));
  }
  return out;
}

/** A build or fix result without the `learned` it was not offered: what a pack never explained is not kept. */
export function withoutLearned(r: HarnessResult): HarnessResult {
  const out = r.structured;
  if (out === null || typeof out !== 'object' || Array.isArray(out) || !Object.hasOwn(out, 'learned')) return r;
  const { learned: _dropped, ...rest } = out as Record<string, unknown>;
  return { ...r, structured: rest };
}

/**
 * What the service believes of the parsed harness output. A timed-out step has no result,
 * whatever its stdout says. A success needs exit code 0 as well: a command inside the step can
 * write a forged result object to the harness's stdout and then kill it (isolation review 12),
 * so a non-zero or missing exit code is a crash, and the forged cost and output are dropped.
 */
export function trustedResult(parsed: HarnessResult, res: Pick<ExecRes, 'exitCode' | 'timedOut'>): HarnessResult {
  if (res.timedOut) return { ok: false, turns: parsed.turns, permissionDenials: parsed.permissionDenials };
  if (parsed.ok && res.exitCode !== 0) {
    return { ok: false, turns: parsed.turns, permissionDenials: parsed.permissionDenials, errorCode: 'crash' };
  }
  return parsed;
}

/** A v0.6 start refusal with its run fail reason. */
function refusedAs(check: SandboxStartCheck, rules: string[]): SandboxStartRefused {
  return new SandboxStartRefused(check, rules.length > 0 ? rules : [check], SANDBOX_CHECK_REASON[check]);
}

/**
 * An egress module refusal, or `Proxy.start`'s, as a start refusal (V6-8's `egressStartFailure`):
 * the `open` gate (`egress-open-private`), else `proxy-refused`.
 */
function egressRefused(refusals: readonly Refusal[]): SandboxStartRefused {
  const f = egressStartFailure(refusals);
  const check: SandboxStartCheck = f?.check === 'egress-open-private' ? 'egress-open-private' : 'proxy-refused';
  return refusedAs(check, ruleCodes(f?.rules ?? []));
}

function ruleCodes(rules: string[]): string[] {
  const clean = [...new Set(rules.map((r) => (RULE_RE.test(r) ? r : 'unknown-rule')))];
  return clean.slice(0, 20);
}

/** Review fix C3: how long a start waits on one month load before it defers. */
const MONTH_LOAD_WAIT_MS = 10_000;

/** `p`, or a rejection after `ms` (the timer never keeps the process up). */
function withinMs<T>(p: Promise<T>, ms: number): Promise<T> {
  let t: NodeJS.Timeout | undefined;
  const timer = new Promise<never>((_, reject) => {
    t = setTimeout(() => reject(new Error('timeout')), ms);
    t.unref();
  });
  return Promise.race([p, timer]).finally(() => clearTimeout(t));
}

/** A step as the executor runs it: an item's step, or a replay run's build step (no item). */
type StepRequest = Omit<RunStepRequest, 'workItemId' | 'input'> & {
  workItemId: string | null;
  input?: RunStepRequest['input'] | ScanInput | AnswerStepInput;
  replay?: ReplayRun;
  alert?: true;
  /** v1.x ASK: the ask form's literal and its mount (the worktree; no checkout). */
  ask?: true;
  mount?: readonly TarEntry[];
};

/**
 * inv-90: an `alert` run's sandbox block, whatever its lane says: no egress of its own (no mirror,
 * tunnel or open), no allow-list. The model rule (key route) and the MCP door rule are the plan's
 * own and stay; nothing else is reachable.
 */
export function modelOnly(config: EffectiveConfig): EffectiveConfig {
  const sandbox = { ...(config.lane.sandbox ?? DEFAULT_EFFECTIVE_SANDBOX), egress: 'none' as const, allowHosts: [] };
  return { ...config, lane: { ...config.lane, sandbox } };
}

/** True for a plan whose sandbox listener reaches nothing but the model rule and the door rule. */
export function planIsModelOnly(plan: EgressPlan): boolean {
  return (
    plan.sandbox.mirrors.length === 0 &&
    plan.sandbox.tunnels.length === 0 &&
    !plan.sandbox.open &&
    plan.sandbox.inject.length === 0 &&
    plan.seat === null
  );
}

/**
 * The alert form's literals (`AlertStepRequest`, TRG-4): a `scan` step of a run, its input a `scan`
 * input of trigger `alert`, a checkout with no overlay, no kit file. Anything else refuses first.
 */
function checkAlertRequest(r: AlertStepRequest): void {
  const ok =
    r.alert === true &&
    r.kind === 'scan' &&
    r.input?.kind === 'scan' &&
    (r.input.trigger === 'alert' || r.input.trigger === 'schedule') &&
    typeof r.runId === 'string' &&
    r.checkout?.commit === r.input.commit &&
    r.checkout.overlayProtected === undefined;
  if (!ok) throw new StartRefused('preflight', ['alert-form']);
}

/**
 * v1.x ASK: the ask form's literals (`AskStepRequest`): an `ask` step of a run, its input an `ask`
 * input, a mount and no checkout, no kit file. Anything else refuses first.
 */
function checkAskRequest(r: AskStepRequest): void {
  const ok =
    r.ask === true &&
    r.kind === 'ask' &&
    r.input?.kind === 'ask' &&
    typeof r.runId === 'string' &&
    (r as { checkout?: unknown }).checkout === undefined &&
    Array.isArray(r.mount) &&
    ((r as { kitFiles?: unknown[] }).kitFiles ?? []).length === 0;
  if (!ok) throw new StartRefused('preflight', ['ask-form']);
}

/**
 * The replay form's literals (`ReplayStepRequest`, inv-80): a build step of a run (`runId`), from
 * the set's stored start commit, with the plan run's own read-only literals. Anything else refuses
 * before a step row exists.
 */
function checkReplayRequest(r: ReplayStepRequest): void {
  const p = r.replay;
  const ok =
    r.kind === 'build' &&
    r.input?.kind === 'build' &&
    typeof r.runId === 'string' &&
    p.trigger === 'replay' &&
    p.workItem === null &&
    p.publish === false &&
    p.raise === false &&
    p.branch === null &&
    r.checkout?.commit === p.start.appCommit &&
    r.checkout.overlayProtected === undefined;
  if (!ok) throw new StartRefused('preflight', ['replay-form']);
}

/**
 * The configuration a replay step runs under: the applied one with the runner the plan run names
 * (`next`: `EffectiveConfig.nextRunner`), checked against the run row (trigger `replay`, its set).
 */
function replayConfig(config: EffectiveConfig, replay: ReplayRun, run: Run | null): EffectiveConfig {
  if (run?.trigger !== 'replay' || (run.replaySetId ?? null) !== replay.setId)
    throw new StartRefused('preflight', ['replay-run']);
  if (replay.runner === 'default') return config;
  if (replay.runner === 'next' && config.nextRunner) return { ...config, runner: config.nextRunner };
  throw new StartRefused('preflight', ['replay-runner-gone']);
}

/** A replay's mounted repo: never read from the forge (inv-80), so its visibility is unknown. */
function replayRepoFacts(i: StepRequest): RepoFacts[] {
  return i.checkout ? [{ repo: i.checkout.repo, private: null }] : [];
}

/**
 * A step's kit text with `sre`'s card in place of the implementer's (plan 3.6). A kind whose kit
 * carries no agent card (`verify`: the reviewer's skill) is unchanged; a pack with no `sre` card
 * starts no build or fix step of an event run.
 */
function sreKitText(kitText: string, pack: CorePack): string {
  const card = pack.agents.implementer.card;
  if (!kitText.includes(card)) return kitText;
  const sre = pack.agents.sre;
  if (!sre) throw new StartRefused('preflight', ['sre-card-missing']);
  return kitText.replace(card, sre.card);
}

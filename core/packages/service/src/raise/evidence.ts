// The evidence re-run (plan-v0.5 §3.2; inv-40). Evidence is never believed: a fixed check of this
// module re-runs it and sets the label, once. It is never a run: no step row, no harness, no run
// token, no MCP config, no environment. One check at a time; pause and kill stop it; a check cut
// short counts a try, and after `EVIDENCE_TRIES` the label is `unverified`. The raiser never
// learns the result. The pure halves are `@asf/raise`'s; this file supplies the sandbox, the
// forge read and the run log.
//
// v0.6 (plan-v0.6 §4, V6-9): the script runs in a fresh microVM whose run proxy allows nothing
// (`egress: none`: no mirror, no tunnel, no seat listener, no inject rule, no secret). The proxy is
// started before the sandbox and stopped after it (runtime 1, inv-47); a proxy that exits mid-check
// destroys the sandbox and the check is cut short. The script gets no proxy variables either.
import { randomUUID } from 'node:crypto';
import type { EffectiveConfig, Evidence, EvidenceState, PendingEvidence, Repo, Store, TriggerStore } from '@asf/api';
import {
  type CitedRun,
  type CommandCheckPlan,
  evaluateCommand,
  evaluateQuote,
  evaluateRun,
  evidenceAfterInterruption,
  planCommandCheck,
  planQuoteCheck,
} from '@asf/raise';
import {
  type EgressPlan,
  type Forge,
  type ProxyHandle,
  type Proxy as ProxySeam,
  type Sandbox,
  type SandboxHandle,
  STEP_DIRS,
} from '@asf/seams';
import type { AppliedConfig, Publisher, ServiceLogger } from '../context.js';
import { denyFor } from '../mounts.js';

export interface EvidenceDeps {
  store: Pick<
    Store,
    | 'pendingEvidence'
    | 'evidenceInterrupted'
    | 'setEvidence'
    | 'raisedItems'
    | 'getRun'
    | 'listLog'
    | 'getFactoryState'
    | 'withSandboxSlot'
  >;
  forge: Pick<Forge, 'defaultBranch' | 'readProtected'>;
  sandbox: Sandbox;
  /** v0.6: the run proxy the check's microVM gets, with a closed plan (`ServiceContext.proxy`). */
  proxy: Pick<ProxySeam, 'start' | 'stop' | 'onExit'>;
  publisher: Pick<Publisher, 'checkout'>;
  factory: Pick<AppliedConfig, 'current'>;
  log: ServiceLogger;
  /** v0.8 agentic defence: the alert store (`alert` evidence: the raising run's own alert, C9). */
  defence?: { readonly triggers?: Pick<TriggerStore, 'alertOfRun'> };
}

export interface EvidenceCheckOptions {
  /** How often a running command check looks for a pause or a kill (default 1 s). */
  pollMs?: number;
  /** How long after the script's limit the check waits before it destroys the sandbox itself (default 30 s). */
  graceMs?: number;
  /** The sandbox's step ID (default a new UUID; no `run_steps` row is made). */
  newId?: () => string;
  /** The script's limit (default `COMMAND_CHECK_TIMEOUT_MS`, 5 minutes; tests shorten it). */
  commandTimeoutMs?: number;
}

/** What one attempt came to: a label, or cut short (pause, kill, the reaper, a failed read). */
type Attempt = { result: EvidenceState } | { cutShort: true };

const CUT_SHORT: Attempt = { cutShort: true };

/** The most `pendingEvidence` returns in one read (the store's bound). */
export const PENDING_READ_MAX = 1000;

/** Pages of the cited run's log read for a `failed` or `refused` row (ours: a bound, 50 × 500 rows). */
const RUN_LOG_PAGE = 500;
const RUN_LOG_PAGES = 50;

/**
 * v0.5 review F5: only a failed step or a red CI check says something about the code. A raise's
 * own refusals, and refusals an agent can provoke on purpose (`publish.refused` by touching a
 * forbidden path, `run.start_refused`, ...), do not count; nor does the run's own `failed`
 * transition, which any of those leads to.
 */
const CODE_FAILURES: Readonly<Record<string, string>> = { 'step.ended': 'failed', 'ci_check.result': 'refused' };

function countsAsFailure(e: { event: string; decision: string }): boolean {
  return Object.hasOwn(CODE_FAILURES, e.event) && CODE_FAILURES[e.event] === e.decision;
}

/** The evidence re-run's egress: nothing at all (`egress: none`, no seat listener, no injection). */
export function closedEgressPlan(runId: string): EgressPlan {
  return { runId, sandbox: { mirrors: [], tunnels: [], open: false, inject: [] }, seat: null };
}

function appRepo(config: EffectiveConfig, app: string): Repo | null {
  return Object.hasOwn(config.apps, app) ? (config.apps[app]?.repo ?? null) : null;
}

export class EvidenceChecker {
  private busy = false;
  private readonly pollMs: number;
  private readonly graceMs: number;
  private readonly newId: () => string;
  private readonly commandTimeoutMs: number | null;

  constructor(
    private readonly deps: () => EvidenceDeps,
    opts: EvidenceCheckOptions = {},
  ) {
    this.pollMs = opts.pollMs ?? 1000;
    this.graceMs = opts.graceMs ?? 30_000;
    this.newId = opts.newId ?? randomUUID;
    this.commandTimeoutMs = opts.commandTimeoutMs ?? null;
  }

  /** `Raises.checkEvidence`: at most one due check per call, one call at a time. Never throws. */
  async checkOne(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      await this.checkOneUnguarded();
    } catch (err) {
      this.deps().log.error('raise.evidence_failed', { error: err instanceof Error ? err.name : 'unknown' });
    } finally {
      this.busy = false;
    }
  }

  private async checkOneUnguarded(): Promise<void> {
    const d = this.deps();
    const pending = await this.duePending();
    if (pending.length === 0) return;
    // Pause stops the check before it starts; it is tried again after `resume` (no try is counted).
    if ((await d.store.getFactoryState()).paused) return;
    const config = d.factory.current();
    if (!config) return;
    // At most one check per call, oldest first. A command waiting for the sandbox slot does not
    // hold up a quote or run check behind it.
    for (const next of pending) {
      if (next.evidence.kind !== 'command') return this.attempt(next, () => this.runCheap(next, next.evidence, config));
      const plan = planCommandCheck(next.evidence);
      if ('result' in plan) return this.label(next, plan.result);
      // v0.5 review F6: a script runs only on the checkout of the raiser's own app. The agent ran
      // there already; another app's code (and the sandbox's egress) it never had.
      const raiser = await d.store.getRun(next.raisedRunId);
      if (raiser?.app !== next.app) return this.label(next, 'unverified');
      const run = this.commandTimeoutMs === null ? plan.run : { ...plan.run, timeoutMs: this.commandTimeoutMs };
      // One sandbox at a time: the check takes the sandbox slot and never waits for it (a run's
      // step may hold it); it is tried again on a later call, with no try counted.
      const slot = await d.store.withSandboxSlot(() => this.attempt(next, () => this.runCommand(next, run, config)), {
        wait: false,
      });
      if (slot.acquired) return;
    }
  }

  /**
   * Due checks, oldest first. An item whose check was started `EVIDENCE_TRIES` times and never
   * finished (the service died during the last one) is no longer pending: label it `unverified`
   * here, so no item waits for a label forever.
   */
  private async duePending(): Promise<PendingEvidence[]> {
    const store = this.deps().store;
    const unlabelled = (await store.raisedItems()).filter((i) => i.evidence === null);
    if (unlabelled.length === 0) return [];
    const pending = await store.pendingEvidence(Math.min(unlabelled.length, PENDING_READ_MAX));
    // Review F8: only a read that could hold every unlabelled item says which are not due; past
    // the store's limit a due item may just not have been returned. Those wait for a later tick.
    if (unlabelled.length > PENDING_READ_MAX) return pending;
    const due = new Set(pending.map((p) => p.itemId));
    for (const i of unlabelled) {
      if (!due.has(i.itemId)) await this.labelId(i.itemId, 'unverified', 'none');
    }
    return pending;
  }

  /**
   * One attempt. The try is counted before the check starts (ours), so a check that takes the
   * service down with it is not run forever; a finished check sets the label, which ends it.
   */
  private async attempt(p: PendingEvidence, check: () => Promise<Attempt>): Promise<void> {
    const store = this.deps().store;
    await store.evidenceInterrupted(p.itemId);
    let a: Attempt;
    try {
      a = await check();
    } catch {
      a = CUT_SHORT;
    }
    if ('result' in a) return this.label(p, a.result);
    const giveUp = evidenceAfterInterruption(p.tries);
    this.deps().log.warn('raise.evidence_cut_short', { kind: p.evidence.kind, tries: p.tries + 1 });
    if (giveUp) await this.label(p, giveUp);
  }

  private async label(p: PendingEvidence, result: EvidenceState): Promise<void> {
    await this.labelId(p.itemId, result, p.evidence.kind);
  }

  private async labelId(itemId: string, result: EvidenceState, kind: string): Promise<void> {
    await this.deps().store.setEvidence(itemId, result);
    this.deps().log.info('raise.evidence_checked', { kind, result });
  }

  // ---- quote and run: no sandbox ----

  private async runCheap(p: PendingEvidence, e: Evidence, config: EffectiveConfig): Promise<Attempt> {
    const d = this.deps();
    if (e.kind === 'quote') {
      // The path guard runs before the read: a denied path is never fetched.
      // v1.x MAP (fix round): deny as the checkout reads it, under the repo's app roots too.
      const repo = appRepo(config, p.app);
      const plan = planQuoteCheck(e, repo ? denyFor(config, repo) : config.policy.deny);
      if ('result' in plan) return plan;
      if (!repo) return { result: 'unverified' };
      const read = await d.forge.readProtected(repo, [plan.read]);
      const file = read.files.get(plan.read) ?? null;
      return { result: evaluateQuote(e.quote, file === null ? null : new Uint8Array(file)) };
    }
    if (e.kind === 'run') {
      // `failedOrRefused` reads `countsAsFailure`: a failed step or a red CI check only (review F5).
      const run = await d.store.getRun(e.runId);
      const cited: CitedRun | null = run ? { app: run.app, failedOrRefused: await this.failedOrRefused(run.id) } : null;
      return { result: evaluateRun(e, { runId: p.raisedRunId, app: p.app }, cited) };
    }
    if (e.kind === 'alert') {
      // v0.8 agentic defence (v1.x SEC, C9): checked only when the raising run is an `alert` run of
      // the item's app and the cited ID is its own alert's (the alert store, never the agent's word).
      const raiser = await d.store.getRun(p.raisedRunId);
      const own = d.defence?.triggers ? await d.defence.triggers.alertOfRun(p.raisedRunId) : null;
      const ok = raiser?.trigger === 'alert' && raiser.app === p.app && own?.deliveryId === e.alertId;
      return { result: ok ? 'checked' : 'unverified' };
    }
    return { result: 'unverified' };
  }

  private async failedOrRefused(runId: string): Promise<boolean> {
    const store = this.deps().store;
    let afterId: number | undefined;
    for (let page = 0; page < RUN_LOG_PAGES; page += 1) {
      const rows = await store.listLog({ runId, limit: RUN_LOG_PAGE, ...(afterId !== undefined ? { afterId } : {}) });
      if (rows.some(countsAsFailure)) return true;
      if (rows.length < RUN_LOG_PAGE) return false;
      afterId = rows[rows.length - 1]?.id;
    }
    return false;
  }

  // ---- command: a fresh sandbox at the protected head ----

  private async runCommand(p: PendingEvidence, plan: CommandCheckPlan, config: EffectiveConfig): Promise<Attempt> {
    const d = this.deps();
    const repo = appRepo(config, p.app);
    if (!repo) return { result: 'unverified' };
    const raiserAtStart = await this.raiserKilled(p.raisedRunId);
    const head = await d.forge.defaultBranch(repo);
    const tar = await d.publisher.checkout({ repo, commit: head.sha, deny: config.policy.deny, remember: false });
    // 3.2: the sandbox is named by the raiser's run and a new ID, with no step row; no route:
    // nothing a run step gets is given to the script. v0.6: its proxy allows nothing, and starts
    // first (a refusal throws: the try is cut short).
    const proxy: ProxyHandle = await d.proxy.start(closedEgressPlan(p.raisedRunId), {});
    const lost = { yes: false, handle: null as SandboxHandle | null };
    // Review M1: the proxy stops only once the sandbox is confirmed gone (or never existed).
    let gone = true;
    try {
      d.proxy.onExit(proxy, () => {
        lost.yes = true;
        if (lost.handle) d.sandbox.destroy(lost.handle).catch(() => undefined);
      });
      const handle = await d.sandbox.create(p.raisedRunId, this.newId(), { proxy: proxy.sandbox });
      lost.handle = handle;
      try {
        if (lost.yes) return CUT_SHORT;
        await d.sandbox.putFiles(handle, tar, STEP_DIRS.worktree);
        if (await this.shouldStop(p, raiserAtStart)) return CUT_SHORT;
        const exec = d.sandbox.exec(handle, {
          argv: plan.argv,
          env: plan.env,
          cwdRel: STEP_DIRS.worktree,
          stdin: plan.stdin,
          timeoutMs: plan.timeoutMs,
        });
        exec.catch(() => undefined);
        const res = await this.watch(exec, plan.timeoutMs, () => this.shouldStop(p, raiserAtStart));
        if (res === 'stopped') return CUT_SHORT;
        if (res === 'backstop') return { result: 'unverified' };
        // A sandbox destroyed under the check (the reaper, a lost proxy) is cut short, not a signal of the script.
        if (lost.yes || !(await this.stillLive(handle))) return CUT_SHORT;
        // Output is discarded: neither stdout nor stderr is read, stored or logged.
        return { result: evaluateCommand({ exitCode: res.exitCode, timedOut: res.timedOut }) };
      } finally {
        gone = await this.destroyConfirmed(handle);
      }
    } finally {
      // After the sandbox, never before it (runtime 1). A sandbox that may still live keeps its
      // proxy (this check's closed plan, its port held): the reaper ends both, in that order.
      if (gone) await d.proxy.stop(proxy).catch(() => d.log.error('raise.evidence_proxy_stop_failed', {}));
      else d.log.error('raise.evidence_proxy_kept', {});
    }
  }

  /** `destroy`, then a `list` when it failed: true only when the sandbox is confirmed gone. */
  private async destroyConfirmed(h: SandboxHandle): Promise<boolean> {
    const d = this.deps();
    try {
      await d.sandbox.destroy(h);
      return true;
    } catch {
      // Not confirmed yet: a destroy can fail after the microVM went.
    }
    try {
      if (!(await d.sandbox.list(h.runId)).some((x) => x.id === h.id)) return true;
    } catch {
      // Unlisted: not confirmed (fail closed).
    }
    d.log.error('raise.evidence_sandbox_quarantined', {});
    return false;
  }

  /**
   * Waits for the exec while polling `stop` every `pollMs`. On a stop, or when the exec has not
   * returned `graceMs` after its limit (the in-sandbox timeout should have ended it), it returns
   * at once and the caller's `destroy` ends every process.
   */
  private async watch(
    exec: Promise<{ exitCode: number | null; timedOut: boolean }>,
    timeoutMs: number,
    stop: () => Promise<boolean>,
  ): Promise<{ exitCode: number | null; timedOut: boolean } | 'backstop' | 'stopped'> {
    const deadline = Date.now() + timeoutMs + this.graceMs;
    let timer: NodeJS.Timeout | undefined;
    try {
      for (;;) {
        const tick = new Promise<'tick'>((r) => {
          timer = setTimeout(() => r('tick'), this.pollMs);
        });
        const first = await Promise.race([exec, tick]);
        clearTimeout(timer);
        if (first !== 'tick') return first;
        if (await stop().catch(() => false)) return 'stopped';
        if (Date.now() > deadline) return 'backstop';
      }
    } finally {
      clearTimeout(timer);
    }
  }

  private async shouldStop(p: PendingEvidence, raiserKilledAtStart: boolean): Promise<boolean> {
    if ((await this.deps().store.getFactoryState()).paused) return true;
    // `kill` of the raiser's run while its check runs stops the check (ours: a run killed before
    // the check started does not keep its finding from being checked).
    return !raiserKilledAtStart && (await this.raiserKilled(p.raisedRunId));
  }

  private async raiserKilled(runId: string): Promise<boolean> {
    const run = await this.deps().store.getRun(runId);
    return run !== null && run.state === 'cancelled' && run.reason === 'killed';
  }

  private async stillLive(h: SandboxHandle): Promise<boolean> {
    const live = await this.deps().sandbox.list(h.runId);
    return live.some((x) => x.id === h.id);
  }
}

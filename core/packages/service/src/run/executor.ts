// The StepExecutor (plan §3 "How one build step runs", §6; context.ts). One step is one sandbox
// lifetime: slot → step row and run token → preflight → create → harness pin → put checkout →
// launch → exec under the wall clock → get worktree → destroy → step row ends. Never publishes.
//
// Invariants held here: the brief reaches the agent only through `get_step_input` (6); the
// harness version equals the Runner's pin (4); preflight refuses clear-list variables and
// changed harness config (3, 5); every step ends with `destroy`, which ends every process the
// run user owns (7); the service owns the wall clock (8).
import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import {
  type CorePack,
  type EffectiveConfig,
  FORBIDDEN_PATHS,
  generateRunToken,
  hashRunToken,
  matchAny,
  type StepEnd,
  StoreConflictError,
  stepOutputJsonSchema,
} from '@asf/api';
import {
  type ExecReq,
  type ExecRes,
  type HarnessResult,
  readTar,
  SandboxError,
  type SandboxHandle,
  SandboxRefused,
  STEP_DIRS,
  sandboxHarnessHost,
  type TarEntry,
  tarFromEntries,
} from '@asf/seams';
import {
  type RunStepRequest,
  type RunStepResult,
  SESSION_VERIFY_OVERLAY,
  type ServiceContext,
  StartRefused,
  type StepExecutor,
  StepPaused,
} from '../context.js';
import { lockedPack } from './checks.js';
import { runnerModelId, runTimeoutMs, stepMaxTurns } from './limits.js';
import type { LiveEntry, LiveSteps } from './live.js';
import { launchRaise, withRaiseSkill } from './raise-launch.js';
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
}

/** Step kinds whose worktree is taken for publish (v0.3: `spec` and `onboard` publish too). */
const WORKTREE_KINDS: readonly RunStepRequest['kind'][] = ['build', 'fix', 'spec', 'onboard'];

/** Internal: the step was killed; unwinds to the killed outcome. */
class Killed extends Error {}

const NO_RESULT: HarnessResult = { ok: false, turns: 0, permissionDenials: 0 };
const RULE_RE = /^[a-z0-9-]{1,64}$/;

export class Executor implements StepExecutor {
  private readonly graceMs: number;
  private readonly mono: () => number;
  private readonly finishRetryMs: readonly number[];
  private readonly heartbeatMs: number;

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
  }

  /**
   * Ends a `running` step that no executor owns any more (its end was never recorded, M5), so it
   * cannot wedge the queue. Takes the sandbox slot without waiting: a holder elsewhere means a
   * step may be live there. True when no step is running afterwards.
   */
  async reapOrphanStep(): Promise<boolean> {
    const store = this.ctx().store;
    const running = await store.getRunningStep();
    if (!running) return true;
    // A step of this process is live, or about to take the slot: never touch it.
    if (this.live.all().length > 0) return false;
    // Lifecycle review M1: the stale step of a `running` run belongs to the crash sweep (§3.3,
    // the only restart handling), which may be waiting for the sandbox to answer. Leave it.
    if (running.runId && (await store.getRun(running.runId))?.state === 'running') return false;
    const slot = await store.withSandboxSlot(
      async () => {
        await this.reapInSlot(null);
        return (await store.getRunningStep()) === null;
      },
      { wait: false },
    );
    return slot.acquired && slot.value;
  }

  /** Inside the slot: a `running` step other than a live one of this process is an orphan. */
  private async reapInSlot(own: LiveEntry | null): Promise<void> {
    const ctx = this.ctx();
    const running = await ctx.store.getRunningStep();
    if (!running) return;
    if (this.live.all().some((e) => e !== own && e.stepId === running.id)) return;
    // Charged to its last heartbeat, and never past what was left of its run's limit (M1).
    const run = running.runId ? await ctx.store.getRun(running.runId) : null;
    const config = ctx.factory.current();
    const capMs = run && config ? Math.max(0, runTimeoutMs(config) - run.wallMs) : undefined;
    await ctx.store.failOrphanStep(running.id, 'service', capMs);
    ctx.log.error('run.orphan_step_failed', { stepId: running.id, runId: running.runId });
  }

  async runStep(i: RunStepRequest): Promise<RunStepResult> {
    const entry = this.live.register({ runId: i.runId ?? null, workItemId: i.workItemId });
    try {
      const slot = await this.ctx().store.withSandboxSlot(() => this.inSlot(i, entry), { wait: true });
      if (!slot.acquired) throw new Error('sandbox slot not acquired');
      return slot.value;
    } finally {
      entry.settle();
    }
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

  private async inSlot(i: RunStepRequest, entry: LiveEntry): Promise<RunStepResult> {
    const ctx = this.ctx();
    const t0 = this.mono();
    if (entry.killed) throw new StoreConflictError('state', 'step killed before it started');
    if (i.kind === 'triage' && i.runId !== undefined) throw new Error('triage has no run');
    const runless = i.kind !== 'triage' && i.runId === undefined;
    if (runless) checkRunlessVerify(i);
    if (i.kind !== 'triage' && i.input?.kind !== i.kind) throw new Error('step input kind differs from the step kind');
    checkKitFiles(i);

    const config = ctx.factory.current();
    if (!config) throw new StartRefused('harness-version', ['no-applied-config']);
    const run = i.runId ? await ctx.store.getRun(i.runId) : null;
    if (i.runId && !run) throw new StoreConflictError('not-found', 'run not found');
    const modelId = run ? run.modelId : runnerModelId(config);
    if (!modelId) throw new StartRefused('preflight', ['model-not-allowed']);
    // v0.3 §3.5, invariant 24: a run's step gets its kit and its stdin from the locked pack,
    // never a fallback, whatever the caller passed (V3-15 choice 1: the built-in pack serves
    // triage and session reviews only). A requeued run uses the lock applied now (choice 2);
    // `step.started` records which pack each step ran with.
    let kitText = ctx.pack.kitText[i.kind];
    let stdinText = i.stdinText;
    let packUsed: string = ctx.pack.source?.commit ?? 'builtin';
    let runPack: CorePack | null = null;
    if (run) {
      const locked = await lockedPack(ctx, config);
      if ('rules' in locked) throw new StartRefused('preflight', ['lock']);
      runPack = locked.pack;
      kitText = locked.pack.kitText[i.kind];
      if (i.kind !== 'triage') stdinText = locked.pack.stdin[i.kind];
      packUsed = locked.pack.source?.commit ?? 'builtin';
    }

    // Invariant 16 (M1): a pause that landed after the caller's own check stops a run's step
    // here. The entry was registered before this read and `pauseAll` sets the flag before it
    // scans the live entries, so a `kill --all` either sees this entry or this read sees the flag.
    // v0.2: a session review (run-less verify) stops on a pause as well (plan-v0.2 §9 (v)).
    if (i.kind !== 'triage' && (await ctx.store.getFactoryState()).paused) throw new StepPaused();
    // We hold the slot: a `running` step row no live executor owns is left from a failed end.
    await this.reapInSlot(entry);

    const token = i.kind === 'triage' ? null : generateRunToken();
    const tokenHash = token ? hashRunToken(token) : null;
    // v0.5 §3.1 step 1: the `raise` tool only for a run's build or fix step, and only when the
    // effective agent's `tools` and `ceilings.tools` both hold it (the sink checks again). Its skill
    // rides in that launch's kit text only (V5-10 choice 1): a run without the tool is never told of it.
    const raise = runPack !== null && token !== null && launchRaise(i.kind, config);
    if (raise && runPack) kitText = withRaiseSkill(kitText, runPack);
    const step = await ctx.store.startStep({
      runId: i.runId ?? null,
      workItemId: i.workItemId,
      kind: i.kind,
      mcpTokenHash: tokenHash,
      // v0.2 §3.3: a run-less verify step names the head it reviews (its `commit_sha`).
      ...(runless && i.checkout ? { commitSha: i.checkout.commit } : {}),
      pack: packUsed,
      actor: 'service',
    });
    entry.stepId = step.id;
    // The heartbeat (M1): a crash loses at most one interval of the step's charged time.
    const beat = setInterval(() => {
      ctx.store.touchStep(step.id).catch(() => undefined);
    }, this.heartbeatMs);
    beat.unref();
    if (tokenHash && i.input) this.inputs.hold(tokenHash, i.input);

    let handle: SandboxHandle | null = null;
    let res: ExecRes | null = null;
    let result: HarnessResult = NO_RESULT;
    let worktree: Readable | undefined;
    let outcome: 'done' | 'killed' | 'refused' | 'error' = 'error';
    const stop = () => {
      if (entry.killed) throw new Killed();
    };
    try {
      // Preflight is pure and needs no sandbox: do it first.
      const entries = i.checkout ? await this.checkoutEntries(i.checkout, config) : null;
      const protectedEntries = await this.protectedEntries(i, run, entries, config);
      const refusals = ctx.harness.preflight({
        hostEnv: ctx.hostEnv,
        protectedFiles: harnessConfigHashes(protectedEntries ?? []),
        worktreeFiles: harnessConfigHashes(entries ?? []),
      });
      if (refusals.length > 0) throw new StartRefused('preflight', ruleCodes(refusals.map((r) => r.rule)));
      stop();

      const route = await ctx.route.prepare({ runId: i.runId ?? step.id });
      try {
        // v0.6 (V6-0): the route no longer carries a proxy (`RoutePrep`); V6-9 starts the run's
        // proxy here and passes its `ProxySpec`. `route` is still prepared for its environment.
        handle = await ctx.sandbox.create(i.runId ?? `${runless ? 'session' : 'triage'}-${i.workItemId}`, step.id, {});
      } catch (err) {
        if (err instanceof SandboxRefused)
          throw new StartRefused('sandbox-refused', ruleCodes(err.refusals.map((r) => r.rule)));
        throw err;
      }
      entry.handle = handle;
      stop();

      // Invariant 4: the binary in the sandbox reports exactly the Runner's pin.
      const pin = config.runner.harness.version;
      let found: string;
      try {
        // v0.5 path (until V6-9): the harness, and the login, are in the sandbox (the PoC VM).
        const host = sandboxHarnessHost(ctx.sandbox, handle, { holdsLogin: true });
        found = await ctx.harness.version(host, handle.runId, handle.stepId);
      } catch (err) {
        stop();
        if (err instanceof SandboxError) throw err;
        throw new StartRefused('harness-version', ['version-unreadable']);
      }
      if (found !== pin) throw new StartRefused('harness-version', ['version-mismatch']);
      if (run && run.harnessVersion !== found) await ctx.store.updateRun(run.id, { harnessVersion: found });
      stop();

      if (entries) await ctx.sandbox.putFiles(handle, tarFromEntries(entries), STEP_DIRS.worktree);
      const plan = ctx.harness.launch({
        kind: i.kind,
        modelId,
        maxTurns: stepMaxTurns(config),
        // The door's bound address, not the configured port (a test binds port 0).
        ...(token ? { mcp: { url: ctx.mcpUrl(), token } } : {}),
        outputSchema: stepOutputJsonSchema(i.kind),
        kitText,
        stdinText,
        ...(raise ? { raise: true } : {}),
      });
      // v0.3 §3.4 step 3: fixed pack files (the onboard scripts) beside the worktree, never in it.
      const own = new Set(plan.files.map((f) => f.pathRel));
      const nested = (a: string, b: string) => a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`);
      if ((i.kitFiles ?? []).some((f) => [...own].some((o) => nested(o, f.pathRel))))
        throw new Error('a kit file collides with the harness files');
      const files: TarEntry[] = [...plan.files, ...(i.kitFiles ?? [])].map((f) => ({
        path: f.pathRel,
        type: 'file',
        content: Buffer.from(f.content, 'utf8'),
        mode: f.mode,
      }));
      await ctx.sandbox.putFiles(handle, tarFromEntries(files), STEP_DIRS.harness);
      stop();

      const req: ExecReq = {
        argv: plan.argv,
        // The plan's closed set wins over anything the route adds (seat adds nothing).
        env: { ...route.env, ...plan.env },
        cwdRel: STEP_DIRS.worktree,
        stdin: plan.stdin,
        timeoutMs: Math.max(1, Math.floor(i.budgetMs - (this.mono() - t0))),
      };
      res = await this.execWithBackstop(handle, req, entry);
      stop();

      result = trustedResult(ctx.harness.parseResult(res.stdout), res);
      if (WORKTREE_KINDS.includes(i.kind) && entry.handle) {
        // §7: on timeout too, take what exists so it can be published.
        worktree = await this.takeWorktree(entry.handle);
      }
      stop();
      outcome = 'done';
    } catch (err) {
      if (entry.killed) outcome = 'killed';
      else if (err instanceof StartRefused) {
        outcome = 'refused';
        throw err;
      } else throw err;
    } finally {
      clearInterval(beat);
      if (tokenHash) this.inputs.drop(tokenHash);
      if (handle) await this.destroy(handle);
      entry.handle = null;
      const wallMs = Math.max(0, Math.round(this.mono() - t0));
      const end: StepEnd = {
        state: outcome === 'killed' ? 'killed' : outcome === 'done' && result.ok ? 'ok' : 'failed',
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
    return {
      stepId: step.id,
      result: outcome === 'killed' ? NO_RESULT : result,
      timedOut: outcome === 'done' && (res?.timedOut ?? false),
      killed: outcome === 'killed',
      wallMs: Math.max(0, Math.round(this.mono() - t0)),
      ...(outcome === 'done' && worktree ? { worktree } : {}),
    };
  }

  private async checkoutEntries(
    c: { repo: { owner: string; name: string }; commit: string; overlayProtected?: readonly string[] },
    config: EffectiveConfig,
  ): Promise<TarEntry[]> {
    const tar = await this.ctx().publisher.checkout({
      repo: c.repo,
      commit: c.commit,
      deny: config.policy.deny,
      ...(c.overlayProtected && c.overlayProtected.length > 0 ? { overlayProtected: c.overlayProtected } : {}),
    });
    return readTar(tar);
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
    i: RunStepRequest,
    run: { id: string; appCommit: string } | null,
    entries: TarEntry[] | null,
    config: EffectiveConfig,
  ): Promise<TarEntry[] | null> {
    if (!i.checkout) return entries;
    if (run && (await runStartFrom(this.ctx(), run)) !== 'session-head') {
      return i.checkout.commit === run.appCommit
        ? entries
        : this.checkoutEntries({ repo: i.checkout.repo, commit: run.appCommit }, config);
    }
    let head: { sha: string };
    try {
      head = await this.ctx().forge.defaultBranch(i.checkout.repo);
    } catch {
      throw new StartRefused('preflight', ['protected-head-unreadable']);
    }
    return this.checkoutEntries({ repo: i.checkout.repo, commit: head.sha }, config);
  }

  /**
   * Execs with the in-sandbox timeout; if `exec` has not returned `graceMs` after it, the service
   * destroys the sandbox (ends every process) and treats the step as timed out with no output.
   */
  private async execWithBackstop(handle: SandboxHandle, req: ExecReq, entry: LiveEntry): Promise<ExecRes> {
    const exec = this.ctx().sandbox.exec(handle, req);
    exec.catch(() => undefined);
    let timer: NodeJS.Timeout | undefined;
    const backstop = new Promise<'backstop'>((resolve) => {
      timer = setTimeout(() => resolve('backstop'), req.timeoutMs + this.graceMs);
    });
    try {
      const first = await Promise.race([exec, backstop]);
      if (first !== 'backstop') return first;
    } finally {
      clearTimeout(timer);
    }
    this.ctx().log.warn('run.step_backstop', { runId: entry.runId, stepId: entry.stepId });
    await this.destroy(handle);
    entry.handle = null;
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

  private async destroy(handle: SandboxHandle): Promise<void> {
    try {
      await this.ctx().sandbox.destroy(handle);
    } catch {
      // `create` refuses the next step if a process survived (invariant 7); never hide it.
      this.ctx().log.error('run.destroy_failed', { runId: handle.runId, stepId: handle.stepId });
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
function checkRunlessVerify(i: RunStepRequest): void {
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
function checkKitFiles(i: RunStepRequest): void {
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

function ruleCodes(rules: string[]): string[] {
  const clean = [...new Set(rules.map((r) => (RULE_RE.test(r) ? r : 'unknown-rule')))];
  return clean.slice(0, 20);
}

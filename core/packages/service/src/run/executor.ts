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
  type EffectiveConfig,
  FORBIDDEN_PATHS,
  generateRunToken,
  hashRunToken,
  MCP_PATH,
  matchAny,
  type Run,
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
  type TarEntry,
  tarFromEntries,
} from '@asf/seams';
import {
  type RunStepRequest,
  type RunStepResult,
  type ServiceContext,
  StartRefused,
  type StepExecutor,
} from '../context.js';
import { runnerModelId, stepMaxTurns } from './limits.js';
import type { LiveEntry, LiveSteps } from './live.js';
import type { StepInputs } from './step-inputs.js';

export interface ExecutorOptions {
  /**
   * How long after the step's budget the service waits for `exec` to return before it destroys
   * the sandbox itself (the in-sandbox timeout should have ended it already). Default 30 s.
   */
  backstopGraceMs?: number;
  /** Monotonic milliseconds for wall time (default `performance.now`). Dates come from `ctx.clock`. */
  monotonicMs?: () => number;
}

/** Internal: the step was killed; unwinds to the killed outcome. */
class Killed extends Error {}

const NO_RESULT: HarnessResult = { ok: false, turns: 0, permissionDenials: 0 };
const RULE_RE = /^[a-z0-9-]{1,64}$/;

export class Executor implements StepExecutor {
  private readonly graceMs: number;
  private readonly mono: () => number;

  constructor(
    private readonly ctx: () => ServiceContext,
    private readonly live: LiveSteps,
    private readonly inputs: StepInputs,
    opts: ExecutorOptions = {},
  ) {
    this.graceMs = opts.backstopGraceMs ?? 30_000;
    this.mono = opts.monotonicMs ?? (() => performance.now());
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

  private async inSlot(i: RunStepRequest, entry: LiveEntry): Promise<RunStepResult> {
    const ctx = this.ctx();
    const t0 = this.mono();
    if (entry.killed) throw new StoreConflictError('state', 'step killed before it started');
    if ((i.kind === 'triage') !== (i.runId === undefined))
      throw new Error('triage has no run; every other step has one');
    if (i.kind !== 'triage' && i.input?.kind !== i.kind) throw new Error('step input kind differs from the step kind');

    const config = ctx.factory.current();
    if (!config) throw new StartRefused('harness-version', ['no-applied-config']);
    const run = i.runId ? await ctx.store.getRun(i.runId) : null;
    if (i.runId && !run) throw new StoreConflictError('not-found', 'run not found');
    const modelId = run ? run.modelId : runnerModelId(config);
    if (!modelId) throw new StartRefused('preflight', ['model-not-allowed']);

    const token = i.kind === 'triage' ? null : generateRunToken();
    const tokenHash = token ? hashRunToken(token) : null;
    const step = await ctx.store.startStep({
      runId: i.runId ?? null,
      workItemId: i.workItemId,
      kind: i.kind,
      mcpTokenHash: tokenHash,
      actor: 'service',
    });
    entry.stepId = step.id;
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
      const protectedEntries =
        i.checkout && run && i.checkout.commit !== run.appCommit
          ? await this.checkoutEntries({ repo: i.checkout.repo, commit: run.appCommit }, config)
          : entries;
      const refusals = ctx.harness.preflight({
        hostEnv: ctx.hostEnv,
        protectedFiles: harnessConfigHashes(protectedEntries ?? []),
        worktreeFiles: harnessConfigHashes(entries ?? []),
      });
      if (refusals.length > 0) throw new StartRefused('preflight', ruleCodes(refusals.map((r) => r.rule)));
      stop();

      const route = await ctx.route.prepare({ runId: i.runId ?? step.id });
      try {
        handle = await ctx.sandbox.create(i.runId ?? `triage-${i.workItemId}`, step.id, {
          ...(route.proxy ? { proxy: route.proxy } : {}),
        });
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
        found = await ctx.harness.version(ctx.sandbox, handle);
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
        ...(token ? { mcp: { url: `http://127.0.0.1:${ctx.config.ports.mcp}${MCP_PATH}`, token } } : {}),
        outputSchema: stepOutputJsonSchema(i.kind),
        kitText: ctx.pack.kitText[i.kind],
        stdinText: i.stdinText,
      });
      const files: TarEntry[] = plan.files.map((f) => ({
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

      const parsed = ctx.harness.parseResult(res.stdout);
      // A timed-out step has no result, whatever its stdout says.
      result = res.timedOut ? { ok: false, turns: parsed.turns, permissionDenials: parsed.permissionDenials } : parsed;
      if ((i.kind === 'build' || i.kind === 'fix') && entry.handle) {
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
      await this.endStep(step.id, end, run, i, entry, modelId, handle);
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
    c: { repo: { owner: string; name: string }; commit: string },
    config: EffectiveConfig,
  ): Promise<TarEntry[]> {
    const tar = await this.ctx().publisher.checkout({ repo: c.repo, commit: c.commit, deny: config.policy.deny });
    return readTar(tar);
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

  private async endStep(
    stepId: string,
    end: StepEnd,
    run: Run | null,
    i: RunStepRequest,
    entry: LiveEntry,
    modelId: string,
    handle: SandboxHandle | null,
  ): Promise<void> {
    const ctx = this.ctx();
    const endedAt = ctx.clock.now();
    try {
      await ctx.store.finishStep(stepId, end, 'service');
    } catch {
      ctx.log.error('run.finish_step_failed', { stepId });
    }
    if (run) {
      try {
        const now = await ctx.store.getRun(run.id);
        if (now)
          await ctx.store.updateRun(run.id, { wallMs: now.wallMs + end.wallMs, turns: now.turns + (end.turns ?? 0) });
      } catch {
        ctx.log.error('run.update_wall_failed', { runId: run.id });
      }
    }
    ctx.telemetry.step({
      runId: i.runId ?? '',
      stepId,
      kind: i.kind,
      startedAt: new Date(endedAt.getTime() - end.wallMs),
      endedAt,
      exitCode: end.exitCode,
      timedOut: end.timedOut,
      commitsExported: 0,
    });
    if (end.turns !== null && handle && !entry.killed) {
      ctx.telemetry.generation({
        runId: i.runId ?? '',
        stepId,
        model: modelId,
        turns: end.turns,
        source: 'harness-result',
        ...(end.reportedCostUsd !== null ? { reportedCostUsd: end.reportedCostUsd } : {}),
      });
    }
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

function ruleCodes(rules: string[]): string[] {
  const clean = [...new Set(rules.map((r) => (RULE_RE.test(r) ? r : 'unknown-rule')))];
  return clean.slice(0, 20);
}

// The seat-box harness host (plan §3.4, §3.5): where the pinned harness binary runs while the
// agent's commands run in the microVM.
//
// Each verb is one call of the seat box's root-owned `vm/asf-seat-runner` through its channel
// (ssh with a forced command in wiring). The runner does the work this host relies on: a fresh
// step folder, the pinned binary only, the home reset to the keep-list (the login) before every
// exec, `env -i` with exactly the given variables, `harness/` written and `worktree/` emptied, the
// in-VM timeout, and every run-user process killed after each exec and on kill. This host adds:
//
// - argv[0] must be the pinned binary (the runner checks again, by its own configuration);
// - the step layout is kept: `plan.files` go to `harness/`, `worktree/` stays empty and is the
//   working folder, so `LaunchPlan` and its argv are unchanged;
// - the proxy variables point at the seat listener and are set here only; a `LaunchPlan` that
//   sets one is refused;
// - one step at a time (`seat` runs one step, v0.1 §12): the runner refuses a second too;
// - `kill` ends the harness and removes the step folder with the run token. A timeout and a proxy
//   loss end the harness the same way, since destroying the microVM no longer reaches it.
//
// What this does not prove (plan §3.4): the CLI process here holds the login. Agent commands run
// where no login is, by construction; that the model has no tool to read it rests on the pinned
// CLI honouring an empty `--tools` list (PoC-3). Decision 47's exception row stays open.

import {
  EXEC_STDERR_CAP_BYTES,
  EXEC_STDOUT_CAP_BYTES,
  type ExecRes,
  type HarnessHost,
  type LaunchPlan,
  SandboxError,
  SandboxRefused,
  type SeatListener,
} from '@asf/seams';
import { type CallResult, callRunner, utf8Capped } from './runner-call.js';
import type { SeatRunnerChannel } from './runner-channel.js';
import {
  encodeSeatExecHeader,
  execSeconds,
  isRunnerId,
  KILL_AFTER_SECONDS,
  parseList,
  parseRefusalRules,
  parseStatus,
  runnerReason,
  SEAT_RUNNER_EXIT,
  seamExitCode,
} from './runner-protocol.js';
import { isProxyVar, seatHarnessEnv } from './seat-isolation.js';

export interface SeatBoxHostOptions {
  /** How the runner is reached: `sshSeatChannel` in wiring, `directSeatChannel` in tests. */
  channel: SeatRunnerChannel;
  /** Absolute path of the pinned harness binary in the seat box (the runner's `harness_bin`). */
  binaryPath: string;
  /** The run's seat listener (`DeployConfig.proxy.seatPort`). */
  seat: SeatListener;
  /** Host-side backstop beyond the in-VM timeout and its kill grace (default 120 s). */
  execGraceMs?: number;
  /** Backstop for `start`, `kill` and `list` (default 5 min: a home reset may take a while). */
  callTimeoutMs?: number;
}

const STDERR_HEAD_FOR_ERRORS = 4096;
const KILLED: ExecRes = { exitCode: null, stdout: '', stderr: '', timedOut: false };

interface LiveStep {
  runId: string;
  stepId: string;
  started: Promise<void>;
  killed: boolean;
}

export class SeatBoxHarnessHost implements HarnessHost {
  readonly name = 'seat-box' as const;
  /** Decision 47: the login is in the seat box; v0.6 narrows the exception row, it claims no pass. */
  readonly holdsLogin = true;
  private live: LiveStep | null = null;
  private readonly seatEnv: Record<string, string>;
  private readonly env: Record<string, string>;
  private readonly execGraceMs: number;
  private readonly callTimeoutMs: number;

  constructor(private readonly opts: SeatBoxHostOptions) {
    if (!opts.binaryPath.startsWith('/') || opts.binaryPath.includes('\0')) {
      throw new TypeError('binaryPath must be absolute');
    }
    this.seatEnv = seatHarnessEnv(opts.seat);
    const home = process.env.HOME;
    this.env = {
      PATH: process.env.PATH ?? '/usr/bin:/bin',
      LANG: 'C',
      ...(home ? { HOME: home } : {}),
      ...opts.channel.env,
    };
    this.execGraceMs = opts.execGraceMs ?? 120_000;
    this.callTimeoutMs = opts.callTimeoutMs ?? 300_000;
  }

  async exec(runId: string, stepId: string, plan: LaunchPlan, timeoutMs: number): Promise<ExecRes> {
    if (!isRunnerId(runId) || !isRunnerId(stepId)) throw new SandboxError('internal', 'bad run or step id');
    if (plan.argv[0] !== this.opts.binaryPath) {
      throw new SandboxError('refused-binary', 'the seat box runs the pinned harness binary only');
    }
    for (const k of Object.keys(plan.env)) {
      if (isProxyVar(k)) throw new SandboxError('internal', 'a launch plan may not set proxy variables');
    }
    let header: Buffer;
    let seconds: number;
    try {
      header = encodeSeatExecHeader({ argv: plan.argv, env: { ...plan.env, ...this.seatEnv }, files: plan.files });
      seconds = execSeconds(timeoutMs);
    } catch (e) {
      throw new SandboxError('bad-tar', e instanceof Error ? e.message : 'bad launch plan');
    }
    const step = this.claim(runId, stepId);
    await step.started;
    if (step.killed) return KILLED;
    const r = await this.call('exec', [runId, stepId, String(seconds)], {
      stdin: Buffer.concat([header, Buffer.from(plan.stdin, 'utf8')]),
      stdoutKeep: EXEC_STDOUT_CAP_BYTES,
      stderrKeep: EXEC_STDERR_CAP_BYTES,
      backstopMs: (seconds + KILL_AFTER_SECONDS) * 1000 + this.execGraceMs,
    });
    // A kill that won the runner's lock first removed the step: the harness never started.
    if (step.killed && r.code === SEAT_RUNNER_EXIT.notFound) return KILLED;
    if (r.code !== SEAT_RUNNER_EXIT.ok) this.fail('exec', r);
    const status = parseStatus(r.stderrTail);
    if (!status) throw new SandboxError('internal', 'runner status line missing');
    // The status line (and the newline before it) is the runner's, not the child's.
    const childErrBytes = Math.max(0, r.stderrBytes - status.bytes);
    const res: ExecRes = {
      exitCode: seamExitCode(status),
      stdout: utf8Capped(r.stdout, EXEC_STDOUT_CAP_BYTES),
      stderr: utf8Capped(r.stderrHead.subarray(0, Math.min(r.stderrHead.length, childErrBytes)), EXEC_STDERR_CAP_BYTES),
      timedOut: status.timedOut,
    };
    // A kill ends the harness by removing its step: report it as ended by a signal.
    return step.killed ? { ...res, exitCode: null } : res;
  }

  /**
   * Ends the step's harness and removes its folders (the harness folder and its run token with
   * them). Idempotent; a step this process does not know (after a restart) is ended by name in the
   * seat box; a step that is not there is a no-op.
   */
  async kill(runId: string, stepId: string): Promise<void> {
    if (!isRunnerId(runId) || !isRunnerId(stepId)) return;
    const l = this.live;
    if (l && l.runId === runId && l.stepId === stepId) {
      l.killed = true;
      this.live = null;
      // Wait for a start in flight, so the kill cannot overtake it and leave its folder behind.
      await l.started.catch(() => {});
    }
    const r = await this.call('kill', [runId, stepId]);
    if (r.code !== SEAT_RUNNER_EXIT.ok) this.fail('kill', r);
  }

  /** Step folders in the seat box, of one run or all (restart recovery and the reaper). */
  async list(runId?: string): Promise<{ runId: string; stepId: string }[]> {
    if (runId !== undefined && !isRunnerId(runId)) return [];
    const r = await this.call('list', runId === undefined ? [] : [runId]);
    if (r.code !== SEAT_RUNNER_EXIT.ok) this.fail('list', r);
    return parseList(r.stdout.toString('utf8')).filter((s) => runId === undefined || s.runId === runId);
  }

  /** The live step for (run, step), started on first use; another live step refuses. */
  private claim(runId: string, stepId: string): LiveStep {
    const l = this.live;
    if (l) {
      if (l.runId === runId && l.stepId === stepId) return l;
      throw new SandboxError('internal', 'the seat box holds another step');
    }
    const step: LiveStep = { runId, stepId, killed: false, started: this.start(runId, stepId) };
    this.live = step;
    step.started.catch(() => {
      if (this.live === step) this.live = null;
    });
    return step;
  }

  private async start(runId: string, stepId: string): Promise<void> {
    const r = await this.call('start', [runId, stepId]);
    if (r.code === SEAT_RUNNER_EXIT.refused) {
      throw new SandboxRefused(
        parseRefusalRules(r.stdout.toString('utf8')).map((rule) => ({ rule, message: 'refused by the seat runner' })),
      );
    }
    if (r.code !== SEAT_RUNNER_EXIT.ok) this.fail('start', r);
  }

  private async call(
    verb: 'start' | 'exec' | 'kill' | 'list',
    args: string[],
    o: { stdin?: Buffer; stdoutKeep?: number; stderrKeep?: number; backstopMs?: number } = {},
  ): Promise<CallResult> {
    const ch = this.opts.channel;
    const prefix = verb === 'exec' ? (ch.execPrefix ?? ch.prefix) : ch.prefix;
    const r = await callRunner({
      argv: [...prefix, verb, ...args],
      env: this.env,
      stdoutKeep: o.stdoutKeep ?? 64 * 1024,
      stderrKeep: o.stderrKeep ?? STDERR_HEAD_FOR_ERRORS,
      backstopMs: o.backstopMs ?? this.callTimeoutMs,
      ...(o.stdin ? { stdin: o.stdin } : {}),
    });
    if (r.spawnError) throw new SandboxError('transport', `cannot start the seat runner channel for ${verb}`);
    if (r.backstop) throw new SandboxError('transport', `seat runner ${verb} did not return in time`);
    return r;
  }

  private fail(verb: string, r: CallResult): never {
    const reason = runnerReason(r.stderrHead.toString('utf8'));
    const msg = `seat runner ${verb} failed (exit ${r.code ?? 'signal'})${reason ? `: ${reason}` : ''}`;
    switch (r.code) {
      case SEAT_RUNNER_EXIT.notFound:
        throw new SandboxError('unknown-handle', msg);
      case SEAT_RUNNER_EXIT.binary:
        throw new SandboxError('refused-binary', msg);
      case SEAT_RUNNER_EXIT.ssh:
      case null:
        throw new SandboxError('transport', msg);
      default:
        throw new SandboxError('internal', msg);
    }
  }
}

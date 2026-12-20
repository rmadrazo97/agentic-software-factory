// The `poc-vm` sandbox adapter (plan §3, §4): every verb is one call of the root-owned
// `asf-runner` through the channel. The adapter holds no state: handles are derived from run and
// step, and `list` asks the VM, so a restarted service finds what is still there.
//
// What it guarantees comes from the runner: a fresh folder per step, the home reset before every
// exec, the pinned harness binary, `env -i` with exactly the given variables, the in-VM timeout,
// and every run-user process killed after each step and on destroy. Egress is open (decisions
// 47, 55): `delivers()` says so.
import { Readable } from 'node:stream';
import {
  type Delivered,
  type Egress,
  EXEC_STDERR_CAP_BYTES,
  EXEC_STDOUT_CAP_BYTES,
  type ExecReq,
  type ExecRes,
  type ProxySpec,
  type Sandbox,
  SandboxError,
  type SandboxHandle,
  SandboxRefused,
  WORKTREE_TAR_CAPS,
} from '@asf/seams';
import { type CallInput, type CallResult, callRunner, utf8Capped } from './call.js';
import type { RunnerChannel } from './channel.js';
import { isOpenEgress } from './local.js';
import {
  encodeExecHeader,
  execSeconds,
  handleOf,
  isRunnerId,
  isRunnerRelPath,
  KILL_AFTER_SECONDS,
  parseList,
  parseRefusals,
  parseStats,
  parseStatus,
  RUNNER_EXIT,
  runnerReason,
  seamExitCode,
  type VmStats,
} from './protocol.js';
import { guardTar } from './tar-guard.js';

export interface PocVmOptions {
  channel: RunnerChannel;
  /**
   * Host-side backstop beyond the in-VM timeout and its kill grace, covering the home reset and
   * the channel (default 120 s). Only a hung VM or channel reaches it; the step then fails with a
   * transport error and the service destroys it.
   */
  execGraceMs?: number;
  /** Backstop for the other verbs (default 10 min: `put` and `get` move a whole worktree). */
  callTimeoutMs?: number;
  /** Largest worktree tar `getFiles` accepts (default: the publish caps plus tar overhead). */
  maxWorktreeTarBytes?: number;
}

const STDERR_HEAD_FOR_ERRORS = 4096;
/** The machines screen's `stats` read is cut here: the whole answer stays under the console proxy's 10 s. */
export const STATS_TIMEOUT_MS = 3000;
/** Tar headers and padding on top of the content caps the publish step enforces. */
const GET_TAR_CAP = WORKTREE_TAR_CAPS.maxTotalBytes + WORKTREE_TAR_CAPS.maxEntries * 2048 + 1024 * 1024;

export class PocVmSandbox implements Sandbox {
  readonly adapter = 'poc-vm';
  private readonly env: Record<string, string>;
  private readonly execGraceMs: number;
  private readonly callTimeoutMs: number;
  private readonly maxTarBytes: number;

  constructor(private readonly opts: PocVmOptions) {
    const home = process.env.HOME;
    this.env = {
      PATH: process.env.PATH ?? '/usr/bin:/bin',
      LANG: 'C',
      ...(home ? { HOME: home } : {}),
      ...opts.channel.env,
    };
    this.execGraceMs = opts.execGraceMs ?? 120_000;
    this.callTimeoutMs = opts.callTimeoutMs ?? 600_000;
    this.maxTarBytes = opts.maxWorktreeTarBytes ?? GET_TAR_CAP;
  }

  delivers(): { isolation: Delivered; egress: Egress } {
    return { isolation: 'poc-vm', egress: 'open' };
  }

  async create(
    runId: string,
    stepId: string,
    opts: { image?: string; size?: string; proxy?: ProxySpec },
  ): Promise<SandboxHandle> {
    if (!isRunnerId(runId) || !isRunnerId(stepId)) throw new SandboxError('internal', 'ids must match [A-Za-z0-9-]+');
    // Egress is open and no proxy can be enforced in the PoC VM; a route that needs one cannot run here.
    // Decision 80: local mode's open-local proxy names no listener (`OPEN_EGRESS`), so there is
    // nothing to apply; any real proxy is still refused.
    if (opts.proxy && !isOpenEgress(opts.proxy)) throw new SandboxError('internal', 'poc-vm cannot apply a proxy');
    const r = await this.call('create', [runId, stepId]);
    if (r.code === RUNNER_EXIT.refused) throw new SandboxRefused(parseRefusals(r.stdout.toString('utf8')));
    if (r.code !== RUNNER_EXIT.ok) this.fail('create', r);
    return handleOf(runId, stepId);
  }

  async putFiles(h: SandboxHandle, tarStream: Readable, destRel: string): Promise<void> {
    checkHandle(h);
    if (!isRunnerRelPath(destRel)) throw new SandboxError('bad-tar', 'destination must be a plain relative path');
    const r = await this.call('put', [h.runId, h.stepId, destRel], { stdin: guardTar(tarStream) });
    // A refused entry is the cause even when the runner then failed on the cut stream.
    if (r.inputError instanceof SandboxError) throw r.inputError;
    if (r.code !== RUNNER_EXIT.ok) this.fail('put', r);
    if (r.inputError) throw new SandboxError('transport', 'the tar stream to the runner failed');
  }

  async exec(h: SandboxHandle, req: ExecReq): Promise<ExecRes> {
    checkHandle(h);
    let header: Buffer;
    let seconds: number;
    try {
      header = encodeExecHeader(req);
      seconds = execSeconds(req.timeoutMs);
    } catch (e) {
      throw new SandboxError('internal', e instanceof Error ? e.message : 'bad exec request');
    }
    const stdin = Buffer.concat([header, Buffer.from(req.stdin ?? '', 'utf8')]);
    const r = await this.call('exec', [h.runId, h.stepId, String(seconds)], {
      stdin,
      stdoutKeep: EXEC_STDOUT_CAP_BYTES,
      stderrKeep: EXEC_STDERR_CAP_BYTES,
      backstopMs: (seconds + KILL_AFTER_SECONDS) * 1000 + this.execGraceMs,
    });
    if (r.code !== RUNNER_EXIT.ok) this.fail('exec', r);
    const status = parseStatus(r.stderrTail);
    if (!status) throw new SandboxError('internal', 'runner status line missing');
    // The status line (and the newline before it) is the runner's, not the child's.
    const childErrBytes = Math.max(0, r.stderrBytes - status.bytes);
    const stderr = r.stderrHead.subarray(0, Math.min(r.stderrHead.length, childErrBytes));
    return {
      exitCode: seamExitCode(status),
      stdout: utf8Capped(r.stdout, EXEC_STDOUT_CAP_BYTES),
      stderr: utf8Capped(stderr, EXEC_STDERR_CAP_BYTES),
      timedOut: status.timedOut,
    };
  }

  async getFiles(h: SandboxHandle, what: { kind: 'worktree'; srcRel: string }): Promise<Readable> {
    checkHandle(h);
    if (what.kind !== 'worktree' || what.srcRel !== 'worktree') {
      throw new SandboxError('internal', 'poc-vm exports the worktree folder only');
    }
    const r = await this.call('get', [h.runId, h.stepId], {
      stdoutKeep: this.maxTarBytes,
      stdoutKill: this.maxTarBytes,
    });
    if (r.overCap) throw new SandboxError('bad-tar', 'worktree tar over the size cap');
    if (r.code !== RUNNER_EXIT.ok) this.fail('get', r);
    return Readable.from([r.stdout]);
  }

  async destroy(h: SandboxHandle): Promise<void> {
    checkHandle(h);
    const r = await this.call('destroy', [h.runId, h.stepId]);
    if (r.code !== RUNNER_EXIT.ok) this.fail('destroy', r);
  }

  async list(runId?: string): Promise<SandboxHandle[]> {
    if (runId !== undefined && !isRunnerId(runId)) return [];
    const r = await this.call('list', runId === undefined ? [] : [runId], { stdoutKeep: 16 * 1024 * 1024 });
    if (r.code !== RUNNER_EXIT.ok) this.fail('list', r);
    return parseList(r.stdout.toString('utf8')).filter((h) => runId === undefined || h.runId === runId);
  }

  /**
   * AU-7: the VM's toolchain manifest as the runner's read-only `toolchains` verb prints it
   * (`node <x.y.z>` and `rust <x.y.z>` lines only). Not part of the `Sandbox` seam: `factory status`
   * reads it for the PoC VM only.
   */
  async toolchains(): Promise<string> {
    const r = await this.call('toolchains', [], { stdoutKeep: 4096 });
    if (r.code !== RUNNER_EXIT.ok) this.fail('toolchains', r);
    return r.stdout.toString('utf8');
  }

  /**
   * The machines screen: the guest's OS name, memory, root disk and uptime, from the runner's
   * read-only `stats` verb (no lock, kills nothing: safe beside a live step). Not part of the
   * `Sandbox` seam. The call is cut at `STATS_TIMEOUT_MS` (the channel child is killed); a runner
   * older than the verb answers `unknown verb`, which fails as any other runner failure.
   */
  async stats(): Promise<VmStats> {
    const r = await this.call('stats', [], {
      stdoutKeep: 4096,
      backstopMs: Math.min(this.callTimeoutMs, STATS_TIMEOUT_MS),
    });
    if (r.code !== RUNNER_EXIT.ok) this.fail('stats', r);
    return parseStats(r.stdout.toString('utf8'));
  }

  private async call(
    verb: string,
    args: string[],
    o: Partial<Omit<CallInput, 'argv' | 'env'>> = {},
  ): Promise<CallResult> {
    const ch = this.opts.channel;
    const prefix = verb === 'exec' ? (ch.execPrefix ?? ch.prefix) : ch.prefix;
    const r = await callRunner({
      argv: [...prefix, verb, ...args],
      env: this.env,
      stdoutKeep: 64 * 1024,
      stderrKeep: STDERR_HEAD_FOR_ERRORS,
      backstopMs: this.callTimeoutMs,
      ...o,
    });
    if (r.spawnError) throw new SandboxError('transport', `cannot start the runner channel for ${verb}`);
    if (r.backstop) throw new SandboxError('transport', `runner ${verb} did not return in time`);
    return r;
  }

  private fail(verb: string, r: CallResult): never {
    const reason = runnerReason(r.stderrHead.toString('utf8'));
    const msg = `runner ${verb} failed (exit ${r.code ?? 'signal'})${reason ? `: ${reason}` : ''}`;
    switch (r.code) {
      case RUNNER_EXIT.notFound:
        throw new SandboxError('unknown-handle', msg);
      case RUNNER_EXIT.binary:
        throw new SandboxError('refused-binary', msg);
      case RUNNER_EXIT.ssh:
      case null:
        throw new SandboxError('transport', msg);
      default:
        throw new SandboxError('internal', msg);
    }
  }
}

function checkHandle(h: SandboxHandle): void {
  if (!isRunnerId(h.runId) || !isRunnerId(h.stepId)) throw new SandboxError('unknown-handle', 'bad sandbox handle');
}

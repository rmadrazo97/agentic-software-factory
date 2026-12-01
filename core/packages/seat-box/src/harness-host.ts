// The seat-box harness host (plan §3.4, §3.5): where the pinned harness binary runs while the
// agent's commands run in the microVM.
//
// The seat box is the PoC VM of v0.1, whose root-owned runner already does what this host needs:
// a fresh step folder, the home reset to the keep-list (the login), `env -i` with exactly the
// given variables, the pinned binary only, the in-VM timeout, and every run-user process killed
// after each exec and on destroy. So the host drives the seat box through the `Sandbox` seam
// (the `poc-vm` adapter in wiring, `FakeSandbox` in tests) and adds:
//
// - argv[0] must be the pinned binary (the runner checks again, by folder);
// - the step layout is kept: `plan.files` go to `harness/` in the seat box, `worktree/` stays
//   empty and is the working folder, so `LaunchPlan` and its argv are unchanged;
// - the proxy variables point at the seat listener and are set here only; a `LaunchPlan` that
//   sets one is refused;
// - one step at a time (`seat` runs one step, v0.1 §12);
// - `kill` destroys the seat-box step: ends the harness and removes the harness folder with the
//   run token. A timeout and a proxy loss end the harness the same way, since destroying the
//   microVM no longer reaches it.
//
// What this does not prove (plan §3.4): the CLI process here holds the login. Agent commands run
// where no login is, by construction; that the model has no tool to read it rests on the pinned
// CLI honouring an empty `--tools` list. Decision 47's exception row stays open.
import { pathSegments } from '@asf/api';
import {
  type ExecRes,
  type LaunchPlan,
  type Sandbox,
  SandboxError,
  type SandboxHandle,
  STEP_DIRS,
  type TarEntry,
  tarFromEntries,
} from '@asf/seams';
import type { HarnessHost, SeatListener } from './proposed-contract.js';
import { isProxyVar, seatHarnessEnv } from './seat-isolation.js';

export interface SeatBoxHostOptions {
  /** The seat box as a sandbox: the PoC VM's runner in wiring; never the microVM. */
  seatBox: Sandbox;
  /** Absolute path of the pinned harness binary in the seat box. */
  binaryPath: string;
  /** The run's seat listener (`DeployConfig.proxy.seatPort`). */
  seat: SeatListener;
}

const ID_RE = /^[A-Za-z0-9][A-Za-z0-9-]{0,127}$/;

interface LiveStep {
  runId: string;
  stepId: string;
  handle: Promise<SandboxHandle>;
  killed: boolean;
}

export class SeatBoxHarnessHost implements HarnessHost {
  readonly name = 'seat-box' as const;
  readonly holdsLogin = true;
  private live: LiveStep | null = null;
  private readonly seatEnv: Record<string, string>;

  constructor(private readonly opts: SeatBoxHostOptions) {
    if (!opts.binaryPath.startsWith('/') || opts.binaryPath.includes('\0')) {
      throw new TypeError('binaryPath must be absolute');
    }
    this.seatEnv = seatHarnessEnv(opts.seat);
  }

  async exec(runId: string, stepId: string, plan: LaunchPlan, timeoutMs: number): Promise<ExecRes> {
    if (!ID_RE.test(runId) || !ID_RE.test(stepId)) throw new SandboxError('internal', 'bad run or step id');
    if (plan.argv[0] !== this.opts.binaryPath) {
      throw new SandboxError('refused-binary', 'the seat box runs the pinned harness binary only');
    }
    for (const k of Object.keys(plan.env)) {
      if (isProxyVar(k)) throw new SandboxError('internal', 'a launch plan may not set proxy variables');
    }
    const files: TarEntry[] = [];
    for (const f of plan.files) {
      if (pathSegments(f.pathRel) === null) throw new SandboxError('bad-tar', 'harness file path must be relative');
      files.push({ path: f.pathRel, type: 'file', content: Buffer.from(f.content, 'utf8'), mode: f.mode & 0o777 });
    }
    const step = this.claim(runId, stepId);
    const h = await step.handle;
    if (files.length > 0) await this.opts.seatBox.putFiles(h, tarFromEntries(files), STEP_DIRS.harness);
    if (step.killed) throw new SandboxError('unknown-handle', 'the step was killed');
    const res = await this.opts.seatBox.exec(h, {
      argv: [...plan.argv],
      env: { ...plan.env, ...this.seatEnv },
      cwdRel: STEP_DIRS.worktree,
      stdin: plan.stdin,
      timeoutMs,
    });
    // A kill ends the harness by destroying its step: report it as ended by a signal.
    return step.killed ? { ...res, exitCode: null } : res;
  }

  /**
   * Ends the step's harness and removes its folders (the harness folder and its run token with
   * them). Idempotent; a step this process does not know (after a restart) is looked up in the
   * seat box and destroyed if found.
   */
  async kill(runId: string, stepId: string): Promise<void> {
    if (!ID_RE.test(runId) || !ID_RE.test(stepId)) return;
    const l = this.live;
    if (l && l.runId === runId && l.stepId === stepId) {
      l.killed = true;
      this.live = null;
      let h: SandboxHandle | null = null;
      try {
        h = await l.handle;
      } catch {
        // create failed: nothing was started
      }
      if (h) await this.opts.seatBox.destroy(h);
      return;
    }
    for (const h of await this.opts.seatBox.list(runId)) {
      if (h.stepId === stepId) await this.opts.seatBox.destroy(h);
    }
  }

  /** The live step for (run, step), created on first use; another live step refuses. */
  private claim(runId: string, stepId: string): LiveStep {
    const l = this.live;
    if (l) {
      if (l.runId === runId && l.stepId === stepId) return l;
      throw new SandboxError('internal', 'the seat box holds another step');
    }
    const step: LiveStep = { runId, stepId, killed: false, handle: this.opts.seatBox.create(runId, stepId, {}) };
    this.live = step;
    step.handle.catch(() => {
      if (this.live === step) this.live = null;
    });
    return step;
  }
}

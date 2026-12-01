// Harness hosts and the tool binding for the run module's tests (plan-v0.6 §3.4). Test code only:
// the service may not import `@asf/seat-box` (an adapter), so these stand in for it.
//
// - `ColocatedSeatHost`: a `seat-box` host that runs the harness in the step's own microVM
//   (`FakeSandbox`), through the seams' in-sandbox bridge. The fakes cannot hold two places apart
//   anyway, and the v0.1 to v0.5 fake-claude behaviours write the step's change into their working
//   folder: this host keeps those scenarios meaningful. It proves nothing about inv-51.
// - `SeparateSeatHost`: a `seat-box` host over its own `FakeSandbox` (the seat box), one folder per
//   step, created on the step's first exec and destroyed by `kill`: the harness files and the run
//   token land there and never in the microVM (inv-51's structural half).
// - `RecordingStepTools`: candidate A's binding as `createSeatBox(...).startStep` is called.
import { hashRunToken, type StepKind } from '@asf/api';
import {
  type ExecRes,
  type HarnessHost,
  type LaunchPlan,
  type Sandbox,
  SandboxError,
  type SandboxHandle,
  STEP_DIRS,
  sandboxHarnessHost,
  tarFromEntries,
} from '@asf/seams';
import type { SeatStepTools } from '../places.js';

export interface HostCall {
  runId: string;
  stepId: string;
  argv: string[];
  env: Record<string, string>;
  files: string[];
}

export class ColocatedSeatHost implements HarnessHost {
  readonly name = 'seat-box' as const;
  readonly holdsLogin = true;
  readonly execs: HostCall[] = [];
  readonly kills: { runId: string; stepId: string }[] = [];

  constructor(private readonly microVm: Sandbox) {}

  async exec(runId: string, stepId: string, plan: LaunchPlan, timeoutMs: number): Promise<ExecRes> {
    this.execs.push({
      runId,
      stepId,
      argv: [...plan.argv],
      env: { ...plan.env },
      files: plan.files.map((f) => f.pathRel),
    });
    const h = (await this.microVm.list(runId)).find((x) => x.stepId === stepId);
    if (!h) throw new SandboxError('unknown-handle', 'no sandbox for that step');
    return sandboxHarnessHost(this.microVm, h, { holdsLogin: true }).exec(runId, stepId, plan, timeoutMs);
  }

  async kill(runId: string, stepId: string): Promise<void> {
    this.kills.push({ runId, stepId });
    for (const h of await this.microVm.list(runId)) if (h.stepId === stepId) await this.microVm.destroy(h);
  }
}

export class SeparateSeatHost implements HarnessHost {
  readonly name = 'seat-box' as const;
  readonly holdsLogin = true;
  readonly execs: HostCall[] = [];
  readonly kills: { runId: string; stepId: string }[] = [];
  private readonly live = new Map<string, Promise<SandboxHandle>>();

  /** `login`: a canary file put in each step's seat-box home folder (`worktree/../home/...`). */
  constructor(
    readonly seatBox: Sandbox,
    private readonly login: { path: string; content: string } | null = null,
  ) {}

  async exec(runId: string, stepId: string, plan: LaunchPlan, timeoutMs: number): Promise<ExecRes> {
    this.execs.push({
      runId,
      stepId,
      argv: [...plan.argv],
      env: { ...plan.env },
      files: plan.files.map((f) => f.pathRel),
    });
    const key = `${runId}/${stepId}`;
    let handle = this.live.get(key);
    if (!handle && this.busyGuard && this.live.size > 0) {
      throw new SandboxError('internal', 'the seat box holds another step');
    }
    if (!handle) {
      handle = this.seatBox.create(runId, stepId, {}).then(async (h) => {
        if (this.login) {
          await this.seatBox.putFiles(
            h,
            tarFromEntries([{ path: this.login.path, type: 'file', content: Buffer.from(this.login.content) }]),
            'home',
          );
        }
        return h;
      });
      this.live.set(key, handle);
    }
    const h = await handle;
    if (plan.files.length > 0) {
      await this.seatBox.putFiles(
        h,
        tarFromEntries(
          plan.files.map((f) => ({ path: f.pathRel, type: 'file', content: Buffer.from(f.content), mode: f.mode })),
        ),
        STEP_DIRS.harness,
      );
    }
    return this.seatBox.exec(h, {
      argv: plan.argv,
      env: plan.env,
      cwdRel: STEP_DIRS.worktree,
      ...(plan.stdin !== '' ? { stdin: plan.stdin } : {}),
      timeoutMs,
    });
  }

  async kill(runId: string, stepId: string): Promise<void> {
    this.kills.push({ runId, stepId });
    const key = `${runId}/${stepId}`;
    const handle = this.live.get(key);
    this.live.delete(key);
    const h = handle ? await handle.catch(() => null) : null;
    if (h) await this.seatBox.destroy(h);
  }

  /** The steps whose folder exists (as the seat runner's `list`; review M2). */
  async list(runId?: string): Promise<{ runId: string; stepId: string }[]> {
    return [...this.live.keys()]
      .map((k) => {
        const [r = '', s = ''] = k.split('/');
        return { runId: r, stepId: s };
      })
      .filter((x) => runId === undefined || x.runId === runId);
  }

  /** What a crashed service leaves: a step folder (with its harness files) and no running row. */
  async plant(runId: string, stepId: string): Promise<void> {
    const h = await this.seatBox.create(runId, stepId, {});
    this.live.set(`${runId}/${stepId}`, Promise.resolve(h));
  }

  /** A seat box that refuses `start` while it holds another step (`asf-seat-runner`'s `E_BUSY`). */
  busyGuard = false;
}

export interface ToolBinding {
  tokenHash: string;
  handleId: string;
  stepId: string;
  kind: StepKind;
  env: Record<string, string>;
  ended: boolean;
}

export class RecordingStepTools implements SeatStepTools {
  readonly bindings: ToolBinding[] = [];

  startStep(i: { runToken: string; handle: SandboxHandle; kind: StepKind; env: Record<string, string> }): {
    end: () => void;
  } {
    const b: ToolBinding = {
      tokenHash: hashRunToken(i.runToken),
      handleId: i.handle.id,
      stepId: i.handle.stepId,
      kind: i.kind,
      env: { ...i.env },
      ended: false,
    };
    this.bindings.push(b);
    return {
      end: () => {
        b.ended = true;
      },
    };
  }

  /** Bindings still live (a step whose tools were never ended). */
  open(): ToolBinding[] {
    return this.bindings.filter((b) => !b.ended);
  }
}

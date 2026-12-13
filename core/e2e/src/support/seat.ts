// v0.6 candidate A in the scenarios (plan-v0.6 §3.4, §9): the shipped seat box (`seatBoxParts`, as
// wiring builds it) over the scripted microVM, with one of two harness hosts:
//
// - `ColocatedSeatHost` (the default): the harness runs in the step's own microVM folder, through the
//   seams' in-sandbox bridge. The v0.1 to v0.5 fake-claude behaviours write their change into their
//   working folder, so this keeps those scenarios meaningful. It proves nothing about inv-51.
// - the real seat runner (`vm/asf-seat-runner`, reached directly in its `user` mode): the harness
//   runs in the runner's own step folder, beside an empty worktree, with the harness files there
//   and nowhere else (scenario (bf)). User mode isolates nothing; root mode is the `checks` CI job's.
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  type ExecRes,
  type HarnessHost,
  type LaunchPlan,
  type Sandbox,
  SandboxError,
  sandboxHarnessHost,
} from '@asf/seams';

/** The seat listener the scenarios' deployment names (`deploy.proxy.seatPort`). */
export const SEAT_PORT = 7470;
export const SEAT = { host: '127.0.0.1', port: SEAT_PORT } as const;

/** The seat runner script of `packages/seat-box` (deleted in v0.7 with the seat box). */
export const SEAT_RUNNER = join(import.meta.dirname, '..', '..', '..', 'packages', 'seat-box', 'vm', 'asf-seat-runner');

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

  /** `microVm`: the raw scripted sandbox (the guarded one refuses a harness folder, as it should). */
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

  /** The harness is in the microVM: ending it is destroying the step's sandbox (the executor's next step anyway). */
  async kill(runId: string, stepId: string): Promise<void> {
    this.kills.push({ runId, stepId });
    for (const h of await this.microVm.list(runId)) if (h.stepId === stepId) await this.microVm.destroy(h);
  }
}

/** A user-mode seat runner: its folder, the channel to it and where its steps live. */
export interface SeatRunnerRig {
  root: string;
  steps: string;
  channel: { prefix: readonly string[]; env: Record<string, string> };
  cleanup(): Promise<void>;
}

/** The real `asf-seat-runner` in `user` mode, pinned to `harnessBin` (the fake harness). */
export async function userModeSeatRunner(harnessBin: string): Promise<SeatRunnerRig> {
  const root = await mkdtemp(join(tmpdir(), 'asf-e2e-seat-'));
  const steps = join(root, 'steps');
  const conf = join(root, 'seat-runner.conf');
  await writeFile(conf, `base=${steps}\nharness_bin=${harnessBin}\n`);
  return {
    root,
    steps,
    channel: { prefix: ['/bin/bash', SEAT_RUNNER], env: { ASF_SEAT_RUNNER_MODE: 'user', ASF_SEAT_RUNNER_CONF: conf } },
    cleanup: () => rm(root, { recursive: true, force: true }),
  };
}

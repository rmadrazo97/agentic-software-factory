// v0.7 test support (plan-v0.7 3.5; V7-6): the `sandbox` harness host (the harness inside the
// step's microVM) over `FakeSandbox`, and a proxy that keeps each step's `ModelBinding` so a test can
// play the proxy's side of the model rule (admit, record) against the step's meter. Test code only.
import { createHash } from 'node:crypto';
import {
  type EgressPlan,
  type ExecRes,
  type HarnessHost,
  type LaunchPlan,
  type ModelBinding,
  type ProxyHandle,
  type Sandbox,
  SandboxError,
  type SandboxHandle,
  sandboxHarnessHost,
} from '@asf/seams';
import { FakeProxy } from '@asf/seams/fakes';

export interface SandboxHostCall {
  runId: string;
  stepId: string;
  argv: string[];
  env: Record<string, string>;
  files: { path: string; content: string }[];
}

/**
 * What the harness launch does instead of running fake-claude: it gets the step's handle and a
 * signal that aborts when the host kills the step. Returns the exec result (default: exit 0, empty).
 */
export type HarnessScript = (i: {
  runId: string;
  stepId: string;
  handle: SandboxHandle;
  plan: LaunchPlan;
  killed: AbortSignal;
}) => Promise<ExecRes | undefined>;

/** The binary digest every test deployment pins (`sha256:` of a fixed text). */
export const TEST_HARNESS_DIGEST = `sha256:${createHash('sha256').update('fake-claude-binary').digest('hex')}`;

export class InSandboxHost implements HarnessHost {
  readonly name = 'sandbox' as const;
  readonly holdsLogin = false;
  readonly execs: SandboxHostCall[] = [];
  readonly kills: { runId: string; stepId: string }[] = [];
  readonly digests: { runId: string; stepId: string }[] = [];
  /** What `digest` reports; null: the host cannot hash (throws). */
  binaryDigest: string | null = TEST_HARNESS_DIGEST;
  /** Replaces the launch (any exec that is not `--version`); null: fake-claude runs. */
  script: HarnessScript | null = null;
  private readonly aborts = new Map<string, AbortController>();

  constructor(private readonly microVm: Sandbox) {}

  async digest(runId: string, stepId: string): Promise<string> {
    this.digests.push({ runId, stepId });
    if (this.binaryDigest === null) throw new Error('cannot hash');
    return this.binaryDigest;
  }

  async exec(runId: string, stepId: string, plan: LaunchPlan, timeoutMs: number): Promise<ExecRes> {
    this.execs.push({
      runId,
      stepId,
      argv: [...plan.argv],
      env: { ...plan.env },
      files: plan.files.map((f) => ({ path: f.pathRel, content: f.content })),
    });
    const h = (await this.microVm.list(runId)).find((x) => x.stepId === stepId);
    if (!h) throw new SandboxError('unknown-handle', 'no sandbox for that step');
    if (this.script && !plan.argv.includes('--version')) {
      const ac = new AbortController();
      this.aborts.set(`${runId}/${stepId}`, ac);
      const out = await this.script({ runId, stepId, handle: h, plan, killed: ac.signal });
      return out ?? { exitCode: 0, stdout: '', stderr: '', timedOut: false };
    }
    return sandboxHarnessHost(this.microVm, h, { holdsLogin: false }).exec(runId, stepId, plan, timeoutMs);
  }

  /** Ends the step's harness (its script sees `killed`) and destroys its microVM (harness folder included). */
  async kill(runId: string, stepId: string): Promise<void> {
    this.kills.push({ runId, stepId });
    this.aborts.get(`${runId}/${stepId}`)?.abort();
    for (const h of await this.microVm.list(runId)) if (h.stepId === stepId) await this.microVm.destroy(h);
  }
}

/** `FakeProxy` that also keeps each start's binding (the proxy's own view of the step's meter). */
export class BindingProxy extends FakeProxy {
  readonly bindings: ModelBinding[] = [];
  readonly secretsSeen: Record<string, string>[] = [];

  override async start(plan: EgressPlan, secrets: Record<string, string>, model?: ModelBinding): Promise<ProxyHandle> {
    if (model) this.bindings.push(model);
    this.secretsSeen.push({ ...secrets });
    return super.start(plan, secrets, model);
  }
}

/** Resolves when `signal` aborts. */
export function aborted(signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) resolve();
    else signal.addEventListener('abort', () => resolve(), { once: true });
  });
}

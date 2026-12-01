// v0.6 (plan-v0.6 §5): `Harness.version` runs on a `HarnessHost`. Until V6-9 moves the run onto the
// seat box, the v0.5 path runs the harness inside its `Sandbox`; this bridge is that in-sandbox host
// for one live handle. It is v0.7's `sandbox` host in shape, and goes with `sandbox-poc` (V6-12)
// unless v0.7 keeps it.
import { STEP_DIRS } from './layout.js';
import { tarFromEntries } from './tar.js';
import type { ExecRes, HarnessHost, LaunchPlan, Sandbox, SandboxHandle } from './types.js';

/**
 * A `HarnessHost` over one live sandbox handle: `exec` writes `plan.files` into the handle's
 * harness folder (`putFiles` to `STEP_DIRS.harness`) and runs the argv in its worktree folder;
 * `kill` destroys the handle (idempotent). Calls for another run or step than the handle's throw:
 * the bridge never reaches a sandbox it was not given. `holdsLogin` says whether the owner's login
 * is in that sandbox (true for `poc-vm`, decision 55).
 */
export function sandboxHarnessHost(sb: Sandbox, h: SandboxHandle, o: { holdsLogin: boolean }): HarnessHost {
  const mine = (runId: string, stepId: string) => {
    if (runId !== h.runId || stepId !== h.stepId) throw new TypeError('sandboxHarnessHost: another run or step');
  };
  return {
    name: 'sandbox',
    holdsLogin: o.holdsLogin,
    async exec(runId: string, stepId: string, plan: LaunchPlan, timeoutMs: number): Promise<ExecRes> {
      mine(runId, stepId);
      if (plan.files.length > 0) {
        await sb.putFiles(
          h,
          tarFromEntries(
            plan.files.map((f) => ({ path: f.pathRel, type: 'file', content: Buffer.from(f.content), mode: f.mode })),
          ),
          STEP_DIRS.harness,
        );
      }
      return sb.exec(h, {
        argv: plan.argv,
        env: plan.env,
        cwdRel: STEP_DIRS.worktree,
        ...(plan.stdin !== '' ? { stdin: plan.stdin } : {}),
        timeoutMs,
      });
    },
    async kill(runId: string, stepId: string): Promise<void> {
      mine(runId, stepId);
      await sb.destroy(h);
    },
  };
}

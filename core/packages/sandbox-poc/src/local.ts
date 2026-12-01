// Decision 80 (`deploy.mode: local`): the two parts local mode wires beside `PocVmSandbox` (the
// Lima VM, decision 66). Neither is used by a cloud install: wiring builds them only in local mode,
// and the sandbox gate accepts the open-local proxy in local mode only.
//
// - `OpenLocalProxy`: the run proxy seam with nothing behind it. Egress from the Lima VM is open
//   (decision 66), so there is no listener, nothing to enforce and nothing denied. It still refuses
//   what open egress must never carry: a key route's model rule, an injected secret, the MCP rule.
// - `vmSeatHost`: the `seat-box` harness host in the same VM. The harness runs in the step's own
//   folder of the Lima VM (as v0.5 ran it), with candidate A's argv (no built-in tools, the four
//   MCP tools only); the owner's `claude` login is in that VM (`holdsLogin`), beside agent commands.
import {
  type EgressPlan,
  type ExecRes,
  type HarnessHost,
  type LaunchPlan,
  type ModelBinding,
  type ProxyDenial,
  type ProxyHandle,
  ProxyRefused,
  type Proxy as ProxySeam,
  type ProxySpec,
  type Refusal,
  type Sandbox,
  SandboxError,
  sandboxHarnessHost,
} from '@asf/seams';

/** The open-local proxy's adapter name (`@asf/api` `LOCAL_OPEN_PROXY_ADAPTER`; wiring tests they agree). */
export const OPEN_LOCAL_PROXY = 'open-local';

/**
 * The sandbox listener of the open-local proxy: no URL and no CA, i.e. no proxy at all. The proxy
 * variables a step gets from it are empty (`proxyEnvFor`), so nothing points at a listener that
 * does not exist. `PocVmSandbox.create` accepts exactly this spec and refuses any real one.
 */
export const OPEN_EGRESS: Readonly<ProxySpec> = Object.freeze({ url: '', caPem: '' });

/** True for the open-local proxy's spec (`OPEN_EGRESS`), and for nothing else. */
export function isOpenEgress(p: ProxySpec | undefined): boolean {
  return p !== undefined && p.url === OPEN_EGRESS.url && p.caPem === OPEN_EGRESS.caPem;
}

/** Why the open-local proxy refuses a plan (each names its test case). */
export const OPEN_LOCAL_RULES = {
  modelRule: 'open-local-model-rule',
  secret: 'open-local-secret',
  inject: 'open-local-inject',
  mcp: 'open-local-mcp',
  badRunId: 'open-local-bad-run-id',
} as const;

const RUN_ID_RE = /^[A-Za-z0-9-]{1,128}$/;

/**
 * The run proxy of local mode. `start` records a handle and starts nothing; `stop` is idempotent;
 * `list` shows what this process started (the reaper stops what no running step owns); a proxy that
 * runs nothing never exits by itself, so `onExit` never calls back; `denials` is always empty.
 */
export class OpenLocalProxy implements ProxySeam {
  readonly adapter = OPEN_LOCAL_PROXY;
  /** Never a model rule: local mode runs the seat route only (decision 69). */
  readonly carriesModelRule = false;
  private readonly live = new Map<string, ProxyHandle>();
  private seq = 0;

  async start(plan: EgressPlan, secrets: Record<string, string>, model?: ModelBinding): Promise<ProxyHandle> {
    const refusals: Refusal[] = [];
    const R = OPEN_LOCAL_RULES;
    if (typeof plan?.runId !== 'string' || !RUN_ID_RE.test(plan.runId))
      refusals.push({ rule: R.badRunId, message: 'the plan has no usable run ID' });
    if (model !== undefined || (plan?.model ?? null) !== null)
      refusals.push({ rule: R.modelRule, message: 'open egress never carries a model rule (seat route only)' });
    if (Object.keys(secrets ?? {}).length > 0)
      refusals.push({ rule: R.secret, message: 'open egress never carries a secret' });
    if ((plan?.sandbox?.inject ?? []).length > 0)
      refusals.push({ rule: R.inject, message: 'open egress never injects a credential' });
    if ((plan?.mcp ?? null) !== null)
      refusals.push({ rule: R.mcp, message: 'the MCP door is not reached through an open-local proxy' });
    if (refusals.length > 0) throw new ProxyRefused(refusals);
    const h: ProxyHandle = {
      id: `open-local-${++this.seq}-${plan.runId}`.slice(0, 160),
      runId: plan.runId,
      sandbox: { ...OPEN_EGRESS },
      seat: null,
    };
    this.live.set(h.id, h);
    return { ...h, sandbox: { ...h.sandbox } };
  }

  async stop(h: ProxyHandle): Promise<void> {
    this.live.delete(h.id);
  }

  async list(runId?: string): Promise<ProxyHandle[]> {
    return [...this.live.values()]
      .filter((h) => runId === undefined || h.runId === runId)
      .map((h) => ({ ...h, sandbox: { ...h.sandbox } }));
  }

  onExit(_h: ProxyHandle, _cb: () => void): void {
    // Nothing runs, so nothing exits by itself.
  }

  async denials(_h: ProxyHandle): Promise<ProxyDenial[]> {
    return [];
  }
}

/**
 * Local mode's `seat-box` harness host over the Lima VM sandbox: `exec` writes the plan's files into
 * the step's harness folder and runs the harness in its worktree folder (the seams' in-sandbox
 * bridge, on the step's own handle); `kill` destroys that step's sandbox. A step with no sandbox
 * fails closed (`unknown-handle`).
 */
export function vmSeatHost(vm: Sandbox): HarnessHost {
  const handleOf = async (runId: string, stepId: string) => {
    const h = (await vm.list(runId)).find((x) => x.runId === runId && x.stepId === stepId);
    if (!h) throw new SandboxError('unknown-handle', 'no Lima VM step folder for that step');
    return h;
  };
  return {
    name: 'seat-box',
    holdsLogin: true,
    async exec(runId: string, stepId: string, plan: LaunchPlan, timeoutMs: number): Promise<ExecRes> {
      const h = await handleOf(runId, stepId);
      return sandboxHarnessHost(vm, h, { holdsLogin: true }).exec(runId, stepId, plan, timeoutMs);
    },
    async kill(runId: string, stepId: string): Promise<void> {
      for (const h of await vm.list(runId)) if (h.stepId === stepId) await vm.destroy(h);
    },
  };
}

// Where a v0.6 step runs (plan-v0.6 §3.1, §3.4, §3.5): the run's proxy, the microVM and the
// harness host. One step holds one of each; this file is how they end, in the order the plan
// gives, and the refusals a step start can now meet.
//
// Normal end: the harness is killed, the sandbox destroyed, the denials collected, the proxy
// stopped, and only once the sandbox is confirmed gone (a sandbox never outlives its proxy,
// runtime 1, inv-47; review M1: a failed destroy keeps the proxy for the reaper to end in order). Kill switch: the proxy first,
// then the harness host, then the sandbox (runtime). Proxy loss: the proxy is gone already; the
// harness and the sandbox go at once.
import type { Containment, DeferredWhy, RunReason, StartCheck, StepKind } from '@asf/api';
import type { HarnessHost, ProxyHandle, SandboxHandle } from '@asf/seams';
import { type ServiceContext, StartRefused } from '../context.js';
import { listedGone } from '../slot-view.js';

/** The harness of a live step: its host and the IDs it was started under. */
export interface LiveHarness {
  host: HarnessHost;
  runId: string;
  stepId: string;
}

/** What a live step holds; each part is null until it exists and after it is gone. */
export interface StepPlaces {
  proxy: ProxyHandle | null;
  harness: LiveHarness | null;
  handle: SandboxHandle | null;
  /**
   * Set when a `destroy` of this step's sandbox was not confirmed (review M1): the sandbox may
   * still live, so its proxy is never stopped by the step's own end; the reaper ends both.
   */
  quarantined?: boolean;
}

/**
 * Candidate A's tool binding (plan-v0.6 §3.4; `@asf/seat-box`'s `createSeatBox(...).startStep`,
 * passed by wiring): the step's run token is refused in anything sent to the microVM, and its hash
 * is bound to the step's microVM handle, kind and environment for the four `factory` tools. `end`
 * undoes both; the executor calls it when the step ends, before `HarnessHost.kill`.
 */
export interface SeatStepTools {
  startStep(i: { runToken: string; handle: SandboxHandle; kind: StepKind; env: Record<string, string> }): {
    end: () => void;
  };
}

/** How each harness host contains the run (`runs.containment`). */
export const CONTAINMENT_OF: Readonly<Record<HarnessHost['name'], Containment>> = {
  'seat-box': 'candidate-a',
  sandbox: 'in-sandbox',
};

/** The start checks a v0.6 step start can fail beyond v0.1's (V6-8's gates and the proxy). */
export type SandboxStartCheck = Extract<
  StartCheck,
  'sandbox-refused' | 'isolation-floor' | 'egress-open-private' | 'limits-over-ceiling' | 'proxy-refused'
>;

/** The run's fail reason for each of them: no isolation is `isolation-unavailable` (decision 18). */
export const SANDBOX_CHECK_REASON: Readonly<
  Record<SandboxStartCheck, Exclude<RunReason, 'killed' | 'expired' | 'closed'>>
> = {
  'sandbox-refused': 'sandbox',
  'isolation-floor': 'isolation-unavailable',
  'egress-open-private': 'preflight',
  'limits-over-ceiling': 'preflight',
  'proxy-refused': 'sandbox',
};

/**
 * A v0.6 start check failed (isolation floor, egress gate, proxy, sandbox create). `startCheck`
 * is the `run.start_refused` check and `reason` the run's fail reason. Since request V6-9 the base
 * class's `check` is `startCheck` too, so callers that read only the base class (triage, the review
 * steps) map it with their own table.
 */
export class SandboxStartRefused extends StartRefused {
  constructor(
    readonly startCheck: SandboxStartCheck,
    rules: string[],
    readonly reason: Exclude<RunReason, 'killed' | 'expired' | 'closed'>,
  ) {
    super(startCheck, rules);
  }
}

/**
 * v0.7 review fixes S2, C2, C3: the step did not start, or the provider's answer stopped it, for a
 * reason that waits instead of failing the work. `month-unknown`: the month is not loaded yet;
 * `budget`: the month is at 100% (inv-60); `preflight`: the caps and the provider limit disagree
 * (inv-68); `answer-*`: the provider answered a spend-limit or billing error (`budget`), a refused
 * key (`auth`) or no upstream (`queue`), plan 3.1 "Errors, never retried elsewhere". A run's caller
 * requeues the run (and holds it in the budget queue when `hold`); triage leaves its item to a
 * later tick. Nothing of the step is published.
 */
export class StepDeferred extends Error {
  override readonly name = 'StepDeferred';
  constructor(
    readonly why: DeferredWhy,
    readonly rules: string[],
    readonly hold: boolean,
    readonly stepId: string | null = null,
  ) {
    super(`step deferred: ${why}`);
  }
}

/**
 * A run-less step (triage, a session review) lost its proxy mid-step: its harness and sandbox are
 * gone and it has no result. A run's step does not throw this: the executor requeues the run.
 */
export class ProxyLost extends Error {
  override readonly name = 'ProxyLost';
  constructor() {
    super('the step lost its proxy');
  }
}

type PlacesCtx = Pick<ServiceContext, 'sandbox' | 'proxy' | 'log'>;

/**
 * The kill switch's order (runtime): stop the proxy, kill the harness, destroy the sandbox. Each
 * part is tried even when an earlier one failed; failures are logged with IDs only. The parts are
 * cleared on `p` as they go, so a second caller does nothing twice. The proxy goes first so egress
 * ends at once; a sandbox whose `destroy` then fails is quarantined (review M1): the reaper retries
 * it every sweep, and its proxy's listener port is never handed to another run's proxy while the
 * microVM may live (`EnvoyRunner`'s port quarantine).
 */
export async function killPlaces(c: PlacesCtx, p: StepPlaces): Promise<void> {
  const proxy = p.proxy;
  p.proxy = null;
  if (proxy) await stopProxy(c, proxy);
  await killHarness(c, p);
  await destroySandbox(c, p);
}

export async function killHarness(c: Pick<PlacesCtx, 'log'>, p: StepPlaces): Promise<void> {
  const h = p.harness;
  if (!h) return;
  try {
    await h.host.kill(h.runId, h.stepId);
  } catch {
    c.log.error('run.harness_kill_failed', { runId: h.runId, stepId: h.stepId });
  }
}

/**
 * Destroys the step's sandbox. True when it is confirmed gone: `destroy` succeeded, or it failed
 * and the adapter no longer lists the handle. False when it may still live (review M1): it is
 * quarantined, logged with IDs only, and left to the reaper, and the caller must keep its proxy.
 */
export async function destroySandbox(c: Pick<PlacesCtx, 'sandbox' | 'log'>, p: StepPlaces): Promise<boolean> {
  const h = p.handle;
  if (!h) return p.quarantined !== true;
  p.handle = null;
  const gone = await destroyConfirmed(c, h);
  if (!gone) p.quarantined = true;
  return gone;
}

/** `destroy`, then a `list` when it failed: true only when the handle is confirmed gone. Never throws. */
export async function destroyConfirmed(c: Pick<PlacesCtx, 'sandbox' | 'log'>, h: SandboxHandle): Promise<boolean> {
  try {
    await c.sandbox.destroy(h);
    return true;
  } catch {
    // Not confirmed yet: a destroy can fail after the microVM went (a timeout on the answer).
  }
  try {
    // Decision 93: not listed is gone only when the handle's slot VM answered the list.
    if (listedGone(c.sandbox, h, await c.sandbox.list(h.runId))) return true;
  } catch {
    // Unlisted: not confirmed (fail closed).
  }
  // `create` refuses the next step if a process survived (invariant 7); never hide it.
  c.log.error('run.sandbox_quarantined', { runId: h.runId, stepId: h.stepId });
  return false;
}

export async function stopProxy(c: Pick<PlacesCtx, 'proxy' | 'log'>, h: ProxyHandle): Promise<void> {
  try {
    await c.proxy.stop(h);
  } catch {
    c.log.error('run.proxy_stop_failed', { runId: h.runId });
  }
}

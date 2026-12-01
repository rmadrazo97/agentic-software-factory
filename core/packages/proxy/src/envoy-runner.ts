// EnvoyRunner (plan-v0.6 §3.3 "Processes", V6-5): the `Proxy` that wiring uses. Per run it writes
// the rendered config (`renderEnvoyJson`), the CA and the SDS secrets to a run folder (0700),
// starts the pinned `envoy` (`DeployConfig.proxy.envoyBin`, checked against `envoyDigest`), waits
// for both listeners, reports an unplanned exit through `onExit`, and reads denials with
// `DenialReader`. Its host firewall note (no private, link-local, loopback or CGNAT destination
// for the Envoy user) is request ahead-v06-egress §6: the config alone cannot refuse a listed name
// that resolves to a private address. Wave-A placeholder: `start` throws `ProxyNotBuilt`, so no
// run starts on it; `stop`, `list` and `denials` are empty and idempotent.
import type { EgressPlan, ProxyDenial, ProxyHandle, Proxy as ProxySeam } from '@asf/seams';
import { ProxyNotBuilt } from './not-built.js';

export interface EnvoyRunnerOptions {
  /** The pinned binary and its `sha256:<hex>`. */
  envoyBin: string;
  envoyDigest: string;
  /** The address both listeners bind (`DeployConfig.proxy.listenHost`). */
  listenHost: string;
  /** The seat listener's fixed port (`DeployConfig.proxy.seatPort`). */
  seatPort: number;
  /** Where run folders are made (0700 each). */
  runRoot: string;
}

export class EnvoyRunner implements ProxySeam {
  readonly adapter = 'envoy';
  constructor(readonly opts: EnvoyRunnerOptions) {}
  async start(_plan: EgressPlan, _secrets: Record<string, string>): Promise<ProxyHandle> {
    throw new ProxyNotBuilt('envoy-runner');
  }
  async stop(_h: ProxyHandle): Promise<void> {}
  async list(_runId?: string): Promise<ProxyHandle[]> {
    return [];
  }
  onExit(_h: ProxyHandle, _cb: () => void): void {}
  async denials(_h: ProxyHandle): Promise<ProxyDenial[]> {
    return [];
  }
}

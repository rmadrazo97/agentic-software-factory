// Contract shapes this package needs before v0.6 wave A (plan-v0.6 §5) puts them in `@asf/seams`
// and `@asf/api`. Each is written as the plan names it; the exact diff is in
// core/.build/requests/ahead-v06-egress.md. When wave A lands, this file is replaced by
// re-exports from seams/api and nothing else in the package changes.
import type { Egress, ProxySpec } from '@asf/seams';

/**
 * One credential the proxy adds for one registered host (identity 3). Bound to `host`, the
 * listed `methods` and requests whose normalised path starts with `pathPrefix`. `header` is the
 * header the secret is written to; `secretRef` names the secret in `Proxy.start`'s map (and the
 * SDS file Envoy reads it from). The secret value is never in this record.
 * Planned home: `@asf/seams` types.ts.
 */
export interface InjectRule {
  host: string;
  methods: string[];
  pathPrefix: string;
  header: string;
  secretRef: string;
}

/**
 * What one run may reach, by listener (plan-v0.6 §3.3). Pure data from `buildEgressPlan`; both the
 * Envoy renderer and the reference proxy read only this. `sandbox` never holds a seat host;
 * `seat` is null when the route has no seat box. Planned home: `@asf/seams` types.ts.
 */
export interface EgressPlan {
  runId: string;
  sandbox: { mirrors: string[]; tunnels: string[]; open: boolean; inject: InjectRule[] };
  seat: { passThrough: string[] } | null;
}

/** Planned home: `@asf/seams` types.ts. */
export interface ProxyHandle {
  id: string;
  runId: string;
  sandbox: ProxySpec;
  seat: ProxySpec | null;
}

/** C5 (plan-v0.6 §5). Planned home: `@asf/seams` types.ts. */
export interface Proxy {
  readonly adapter: string;
  /** Throws `ProxyRefused` when the plan fails its checks. */
  start(plan: EgressPlan, secrets: Record<string, string>): Promise<ProxyHandle>;
  /** Idempotent. */
  stop(h: ProxyHandle): Promise<void>;
  list(runId?: string): Promise<ProxyHandle[]>;
  onExit(h: ProxyHandle, cb: () => void): void;
  denials(h: ProxyHandle): Promise<{ host: string; port: number; count: number }[]>;
}

/**
 * Credential injection stays off until spike ID-1 passes (decision L4, inv-54). A constant with no
 * config field, environment variable or flag behind it, as v0.5's `AUTO_MERGE_MODE`: v0.7 changes
 * it by a human-merged pull request. While it is `'off'`, `buildEgressPlan` refuses every inject
 * rule, so no wiring path can produce a plan that injects. The renderer and the reference proxy
 * still implement injection so it is built and tested (owner call 2).
 * Planned home: `@asf/api` states.ts.
 */
export const INJECTION_MODE = 'off' as const;
export type InjectionMode = typeof INJECTION_MODE;

/**
 * Input to `buildEgressPlan`: the lane's effective sandbox block, the deployment's mirror list and
 * the route's pass-through hosts (plan-v0.6 §3.3). Local to this package; the service's
 * `EgressModule.plan` (context.ts, §5) maps its own input to this.
 */
export interface EgressPlanInput {
  runId: string;
  egress: Egress;
  allowHosts: string[];
  /** `DeployConfig.sandbox.mirrors`. */
  mirrors: string[];
  /** `RoutePrep.passThroughHosts` when `harnessHost` is `seat-box`; null when there is no seat box. */
  seat: { passThroughHosts: string[] } | null;
  /** Always `[]` in v0.6 (inv-54). */
  inject: InjectRule[];
}

/** Refusal codes of `buildEgressPlan`. Planned home: next to `SANDBOX_CREATE_RULES` in seams. */
export const EGRESS_PLAN_RULES = {
  badRunId: 'bad-run-id',
  badHost: 'bad-host',
  seatHostInSandbox: 'seat-host-in-sandbox',
  injectionOff: 'injection-off',
  injectHostNotAllowed: 'inject-host-not-allowed',
  badInjectRule: 'bad-inject-rule',
} as const;
export type EgressPlanRule = (typeof EGRESS_PLAN_RULES)[keyof typeof EGRESS_PLAN_RULES];

/** Thrown by `Proxy.start` with every refusal at once. Planned home: seams errors.ts. */
export class ProxyRefused extends Error {
  constructor(readonly refusals: { rule: string; message: string }[]) {
    super(`proxy refused: ${refusals.map((r) => r.rule).join(', ')}`);
    this.name = 'ProxyRefused';
  }
}

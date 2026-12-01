// The `egress` module (plan-v0.6 §3.3, §3.5, §3.6; V6-8): the run's egress plan and its denial
// collector, as `ServiceContext.egress`. No action and no tick: the run worker (V6-9) calls `plan`
// before it starts the proxy and `collect` while and after a step runs. Built by the wiring
// (V6-11) with `createEgress(ctx)`; every dependency is read when a method runs.
import type { EgressModule, Module } from '../context.js';
import { type CollectContext, createCollector } from './collect.js';
import { planEgress } from './plan.js';

export { COLLECT_STATE_MAX, type CollectContext, DENIED_PAIRS_MAX, knownInternalHosts } from './collect.js';
export { hostOf, isInternalDestination } from './internal.js';
export {
  EGRESS_SERVICE_RULES,
  egressStartFailure,
  type KeyEgressPlanRequest,
  type McpDoorRule,
  mcpRuleProblem,
  modelRuleProblem,
  planEgress,
} from './plan.js';

export function createEgress(ctx: CollectContext): EgressModule {
  const collect = createCollector(ctx);
  return { plan: planEgress, collect };
}

/** The module record for `MODULE_ORDER` (no route, no tick). */
export const egressModule: Module = {
  name: 'egress',
  register() {},
};

// v0.5 §3.1 step 1 (V5-6): whether a step's launch carries the `raise` tool. The harness lists
// `mcp__factory__raise` only when this is true; the `raise` sink checks the same facts again on
// every call, so a launch that carried it wrongly would still admit nothing.
import type { EffectiveConfig, StepKind } from '@asf/api';
import { raiseToolAllowed } from '@asf/raise';

/**
 * A `build` or `fix` step whose effective agent's `tools` and `ceilings.tools` both hold `raise`.
 * An absent list on either side allows nothing (§13 call 8). Every other kind: never.
 */
export function launchRaise(kind: StepKind, config: Pick<EffectiveConfig, 'lane' | 'policy'>): boolean {
  return raiseToolAllowed({
    stepKind: kind,
    agentTools: config.lane.agentTools,
    ceilingsTools: config.policy.ceilings.tools,
  });
}

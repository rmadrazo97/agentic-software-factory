// v0.5 §3.1 step 1 (V5-6): whether a step's launch carries the `raise` tool. The harness lists
// `mcp__factory__raise` only when this is true; the `raise` sink checks the same facts again on
// every call, so a launch that carried it wrongly would still admit nothing.
import type { CorePack, EffectiveConfig, StepKind } from '@asf/api';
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

/**
 * The kit text of a launch that carries the `raise` tool: the step's own kit text, then the
 * pack's `raise` skill (V5-10 choice 1: never in a fixed kit text, so a run without the tool is
 * never told to call it). A pack that ships no skill adds nothing; the caps hold without it (inv-39).
 */
/**
 * Autonomy AU-6: a build or fix step's kit text, then the pack's never-weaken-a-check rule
 * (`CorePack.autonomy.checksRule`). A pack that ships none adds nothing.
 */
export function withChecksRule(kitText: string, pack: Pick<CorePack, 'autonomy'>): string {
  const rule = pack.autonomy?.checksRule;
  if (!rule) return kitText;
  return `${kitText.endsWith('\n') ? kitText : `${kitText}\n`}\n${rule}`;
}

export function withRaiseSkill(kitText: string, pack: Pick<CorePack, 'skills'>): string {
  const skill = pack.skills.raise;
  if (!skill) return kitText;
  return `${kitText.endsWith('\n') ? kitText : `${kitText}\n`}\n${skill.body}`;
}

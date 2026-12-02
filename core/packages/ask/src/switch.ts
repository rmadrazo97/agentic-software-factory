// The switch (plan-v1.x §4 "Seam, switch"; inv-X-1, X-3, X-4). `ask` is on only when both hold:
// `DeployConfig.ask` is present (a human-merged deployment change) and the locked core pack holds
// the `core:answer` agent (the design's own off switch). A pack alone cannot switch it on, since
// the agent ships in the core pack (X-3); a deployment alone cannot either, since removing the
// agent stays the design's off switch. Off: no door lists `ask`, and a direct call answers
// `not-enabled`.
import { ANSWER_AGENT_NAME, DeployAskConfigSchema } from './contract.js';

export type AskSwitch = { on: true } | { on: false; reason: 'deploy-absent' | 'agent-absent' };

/** Thrown at start-up for a present but malformed `DeployConfig.ask` (inv-X-4: fail closed, name the module). */
export class AskConfigError extends Error {
  override readonly name = 'AskConfigError';
  constructor(detail: string) {
    super(`ask: DeployConfig.ask is invalid (${detail}); the service does not start`);
  }
}

/**
 * Reads `DeployConfig.ask` (absent: `undefined`). `undefined` is off; an empty object is on; any
 * other value throws `AskConfigError` (X-4). `null` is not "absent": it is a value someone wrote,
 * so it fails too (ours: absence is the switch, plan §8 call 4).
 */
export function parseDeployAsk(value: unknown): { present: boolean } {
  if (value === undefined) return { present: false };
  const r = DeployAskConfigSchema.safeParse(value);
  if (!r.success) {
    const keys = value !== null && typeof value === 'object' ? Object.keys(value).sort().join(',') : typeof value;
    throw new AskConfigError(value === null ? 'null' : `unexpected ${keys || 'value'}`);
  }
  return { present: true };
}

/**
 * The switch from the deploy value and the locked pack's agent names (`agents/<name>.md` in the
 * locked core pack, as the pack loader lists them).
 */
export function askSwitch(i: { deployAsk: unknown; packAgents: readonly string[] }): AskSwitch {
  if (!parseDeployAsk(i.deployAsk).present) return { on: false, reason: 'deploy-absent' };
  if (!i.packAgents.includes(ANSWER_AGENT_NAME)) return { on: false, reason: 'agent-absent' };
  return { on: true };
}

/**
 * The action list a door serves (inv-X-1): with `ask` off, exactly the list it served before the
 * module existed. The static catalogue may hold `ask`; the served one may not.
 */
export function servedActions<T extends string>(catalogue: readonly T[], sw: AskSwitch): T[] {
  return sw.on ? [...catalogue] : catalogue.filter((n) => n !== 'ask');
}

/**
 * Who may write each switch (inv-X-3), for the table test and the wiring agent. Every writer
 * outside `DeployConfig` and the human-merged pack lock is refused.
 */
export const ASK_SWITCH_WRITERS = {
  'DeployConfig.ask': 'deployment config, changed by a human-merged pull request',
  'packs.core agents/answer.md':
    'the locked core pack; a pack update alone cannot turn ask on without DeployConfig.ask',
} as const;

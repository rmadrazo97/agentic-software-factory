// The switch: `ask` is on while the pinned core pack holds the `core:answer` agent. A person merged
// that pin, and removing the agent turns `ask` off. There is no host switch. Off, a call answers
// `not-enabled`.
import { ANSWER_AGENT_NAME } from './contract.js';

export type AskSwitch = { on: true } | { on: false; reason: 'agent-absent' };

/** The switch from the pinned pack's agent names (`agents/<name>.md`, as the pack loader lists them). */
export function askSwitch(i: { packAgents: readonly string[] }): AskSwitch {
  return i.packAgents.includes(ANSWER_AGENT_NAME) ? { on: true } : { on: false, reason: 'agent-absent' };
}

// The switch: `ask` is on while the pinned core pack holds the `core:answer` agent (a person merged
// that pin), unless the host says no (`deploy.ask: false`). Off, a call answers `not-enabled`.
import type { DeployAskConfig } from '@asf/api';
import { ANSWER_AGENT_NAME } from './contract.js';

export type AskSwitch = { on: true } | { on: false; reason: 'host-off' | 'agent-absent' };

/**
 * The switch from `deploy.ask` and the pinned pack's agent names (`agents/<name>.md`, as the pack
 * loader lists them).
 */
export function askSwitch(i: { deployAsk?: DeployAskConfig | undefined; packAgents: readonly string[] }): AskSwitch {
  if (i.deployAsk === false) return { on: false, reason: 'host-off' };
  return i.packAgents.includes(ANSWER_AGENT_NAME) ? { on: true } : { on: false, reason: 'agent-absent' };
}

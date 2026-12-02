// inv-X-1, X-3, X-4 for ASK: the switch table (who can turn `ask` on), the served action list
// with the module off, and a present but malformed `DeployConfig.ask` failing start-up by name.
import { describe, expect, it } from 'vitest';
import { ANSWER_AGENT_NAME } from './contract.js';
import { ASK_SWITCH_WRITERS, AskConfigError, askSwitch, parseDeployAsk, servedActions } from './switch.js';

const PACK_WITH = ['implementer', ANSWER_AGENT_NAME];
const PACK_WITHOUT = ['implementer'];

describe('inv-X-3: switch × writer', () => {
  it.each([
    // [DeployConfig.ask, pack agents, on?]
    [undefined, PACK_WITHOUT, { on: false, reason: 'deploy-absent' }],
    // A core-pack update that adds `core:answer` alone switches nothing on.
    [undefined, PACK_WITH, { on: false, reason: 'deploy-absent' }],
    // The deployment alone does not either: removing the agent stays the design's off switch.
    [{}, PACK_WITHOUT, { on: false, reason: 'agent-absent' }],
    [{}, PACK_WITH, { on: true }],
  ] as const)('deploy %j, pack %j → %j', (deployAsk, packAgents, want) => {
    expect(askSwitch({ deployAsk, packAgents })).toEqual(want);
  });

  it('every writer is named, and none is a pack or a run', () => {
    expect(Object.keys(ASK_SWITCH_WRITERS)).toEqual(['DeployConfig.ask', 'packs.core agents/answer.md']);
  });

  it('an agent named like answer but not it does not count', () => {
    expect(askSwitch({ deployAsk: {}, packAgents: ['Answer', 'answer.md', 'core:answer '] }).on).toBe(false);
  });
});

describe('inv-X-4: on and misconfigured fails closed and names itself', () => {
  it.each([null, true, 'on', 1, [], { enabled: true }, { perPersonPerDay: 100 }])('%j', (v) => {
    expect(() => parseDeployAsk(v)).toThrow(AskConfigError);
    expect(() => parseDeployAsk(v)).toThrow(/^ask: DeployConfig\.ask is invalid/);
    expect(() => askSwitch({ deployAsk: v, packAgents: PACK_WITH })).toThrow(AskConfigError);
  });
});

describe('inv-X-1: the served action list', () => {
  const v08 = ['request', 'accept', 'status', 'needsYou', 'close'];
  const catalogue = [...v08, 'ask'];

  it('off: exactly what a door served before the module', () => {
    expect(servedActions(catalogue, { on: false, reason: 'deploy-absent' })).toEqual(v08);
    expect(servedActions(catalogue, { on: false, reason: 'agent-absent' })).toEqual(v08);
  });

  it('on: the catalogue, ask included', () => {
    expect(servedActions(catalogue, { on: true })).toEqual(catalogue);
  });
});

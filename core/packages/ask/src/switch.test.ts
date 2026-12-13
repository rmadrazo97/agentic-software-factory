// Who decides on `ask`: the pinned core pack, by holding `core:answer`, and the host's no.
import { describe, expect, it } from 'vitest';
import { ANSWER_AGENT_NAME } from './contract.js';
import { askSwitch } from './switch.js';

describe('the pinned pack is the switch', () => {
  it('on with `core:answer` in it, off without', () => {
    expect(askSwitch({ packAgents: ['implementer', ANSWER_AGENT_NAME] })).toEqual({ on: true });
    expect(askSwitch({ packAgents: ['implementer'] })).toEqual({ on: false, reason: 'agent-absent' });
  });

  it('the host’s `false` is off; left out, `{}` and an older block leave it to the pack', () => {
    const packAgents = [ANSWER_AGENT_NAME];
    expect(askSwitch({ deployAsk: false, packAgents })).toEqual({ on: false, reason: 'host-off' });
    for (const deployAsk of [undefined, {}, { model: 'big' }])
      expect(askSwitch({ deployAsk, packAgents }).on).toBe(true);
    expect(askSwitch({ deployAsk: {}, packAgents: [] }).on).toBe(false);
  });

  it('an agent named like answer but not it does not count', () => {
    expect(askSwitch({ packAgents: ['Answer', 'answer.md', 'core:answer '] }).on).toBe(false);
  });
});

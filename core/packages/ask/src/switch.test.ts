// Who can turn `ask` on: only the pinned core pack, by holding `core:answer`.
import { describe, expect, it } from 'vitest';
import { ANSWER_AGENT_NAME } from './contract.js';
import { askSwitch } from './switch.js';

describe('the pinned pack is the switch', () => {
  it('on with `core:answer` in it, off without', () => {
    expect(askSwitch({ packAgents: ['implementer', ANSWER_AGENT_NAME] })).toEqual({ on: true });
    expect(askSwitch({ packAgents: ['implementer'] })).toEqual({ on: false, reason: 'agent-absent' });
  });

  it('an agent named like answer but not it does not count', () => {
    expect(askSwitch({ packAgents: ['Answer', 'answer.md', 'core:answer '] }).on).toBe(false);
  });
});

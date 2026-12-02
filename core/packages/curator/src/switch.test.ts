import { describe, expect, it } from 'vitest';
import { curatorSwitch } from './switch.js';

const lane = { triggers: ['schedule'], agent: 'core:context-review', maxOpenPRs: 1 };

describe('curatorSwitch: off unless configured', () => {
  it('is off with no lanes, or no lane naming core:context-review on schedule', () => {
    expect(curatorSwitch(undefined)).toEqual({ on: false, reason: 'no-lane' });
    expect(curatorSwitch({})).toEqual({ on: false, reason: 'no-lane' });
    expect(curatorSwitch({ dev: { triggers: ['request'], agent: 'core:implementer' } })).toEqual({
      on: false,
      reason: 'no-lane',
    });
    // Right agent, wrong trigger; right trigger, wrong agent; a look-alike agent name.
    expect(curatorSwitch({ r: { triggers: ['request'], agent: 'core:context-review' } }).on).toBe(false);
    expect(curatorSwitch({ r: { triggers: ['schedule'], agent: 'core:implementer' } }).on).toBe(false);
    expect(curatorSwitch({ r: { triggers: ['schedule'], agent: 'local:context-review' } }).on).toBe(false);
  });

  it('is on for a schedule lane naming the skill', () => {
    expect(curatorSwitch({ review: lane })).toEqual({ on: true, lane: 'review', maxOpenPRs: 1 });
  });

  it('is off when the app does not list the schedule trigger', () => {
    expect(curatorSwitch({ review: lane }, ['request'])).toEqual({ on: false, reason: 'app-trigger-absent' });
    expect(curatorSwitch({ review: lane }, ['request', 'schedule']).on).toBe(true);
  });

  it('caps the budget at one open curator pull request (CUR-2), and zero is off', () => {
    expect(curatorSwitch({ review: { ...lane, maxOpenPRs: 5 } })).toEqual({ on: true, lane: 'review', maxOpenPRs: 1 });
    expect(curatorSwitch({ review: { triggers: ['schedule'], agent: 'core:context-review' } })).toEqual({
      on: true,
      lane: 'review',
      maxOpenPRs: 1,
    });
    expect(curatorSwitch({ review: { ...lane, maxOpenPRs: 0 } })).toEqual({ on: false, reason: 'zero-budget' });
  });

  it('several matching lanes are still one curator', () => {
    expect(curatorSwitch({ zeta: lane, alpha: lane })).toEqual({ on: true, lane: 'alpha', maxOpenPRs: 1 });
  });
});

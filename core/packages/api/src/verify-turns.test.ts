// GH-104 spec 2: `verify.done` carries verify's turn budget as an optional `turns`; rows written
// before it, without the field, still parse. The step table's verify turns are a 30..60 range.
import { describe, expect, it } from 'vitest';
import { type LOG_EVENTS, parseLogEntry } from './events.js';
import { STEP_TOOLS } from './harness.js';
import { STEP_LIMITS } from './steps.js';

const entry = (data: unknown) =>
  parseLogEntry({
    event: 'verify.done' satisfies keyof typeof LOG_EVENTS,
    data,
    workItemId: null,
    runId: null,
    stepId: null,
    decision: 'ok',
    reason: null,
    actor: 'service',
  } as never);

const OLD_ROW = { verdict: 'pass', allMet: true, diffTruncated: false, statusSet: 'success' };

describe('GH-104 spec 2: verify.done turns', () => {
  it('a row without turns (written before the change) still parses', () => {
    expect(entry(OLD_ROW).data).toEqual(OLD_ROW);
  });

  it('a row with turns parses and keeps them', () => {
    expect(entry({ ...OLD_ROW, turns: 45 }).data).toEqual({ ...OLD_ROW, turns: 45 });
  });

  it.each([0, -1, 2.5, '30'])('refuses turns %s', (turns) => {
    expect(() => entry({ ...OLD_ROW, turns })).toThrow();
  });

  it('the step table bounds verify from 30 to 60 turns', () => {
    expect(STEP_LIMITS.verifyTurns).toBe(30);
    expect(STEP_LIMITS.verifyTurnsMax).toBe(60);
    expect(STEP_TOOLS.verify.maxTurns).toEqual({ min: 30, max: 60 });
  });
});

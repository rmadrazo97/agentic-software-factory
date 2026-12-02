// v1.x CMP's one service rule (call 10): with the mode open (`one-pr-per-run`), a run opens one pull
// request and nothing more, so campaign items go through the existing line; under
// `several-prs-per-run`, a `migrate` step may open more, each inside the lane's slots.
import { describe, expect, it } from 'vitest';
import { campaignsOn, SWEEP_MODE, sweepPrAllowed } from './sweep.js';

const facts = { migrateStep: true, laneMaxOpenPRs: 3, ceilingMaxOpenPRs: 3, openInLane: 1 };

describe('sweepPrAllowed (CMP, plan-v1.x §8 call 10)', () => {
  it('the default is the existing line: one pull request per run, whatever the step', () => {
    expect(SWEEP_MODE).toBe('one-pr-per-run');
    expect(sweepPrAllowed({ ...facts, mode: SWEEP_MODE, openedByRun: 0 })).toBe(true);
    expect(sweepPrAllowed({ ...facts, mode: SWEEP_MODE, openedByRun: 1 })).toBe(false);
  });

  it('several per run: a migrate step only, each inside min(lane, ceiling) open pull requests', () => {
    const several = { ...facts, mode: 'several-prs-per-run' as const, openedByRun: 1 };
    expect(sweepPrAllowed(several)).toBe(true);
    expect(sweepPrAllowed({ ...several, migrateStep: false })).toBe(false);
    expect(sweepPrAllowed({ ...several, openInLane: 3 })).toBe(false);
    expect(sweepPrAllowed({ ...several, ceilingMaxOpenPRs: 1 })).toBe(false);
  });
});

describe('campaignsOn: off by default (inv-X-1)', () => {
  it('off with the skill unattached and no scan; on with both', () => {
    const base = { approveMergeMaxLines: 200, ceilingMaxOpenPRs: 3 };
    expect(campaignsOn({ ...base, migrateAttached: false, scanSchedule: undefined })).toBe(false);
    expect(campaignsOn({ ...base, migrateAttached: true, scanSchedule: '17 3 * * 1' })).toBe(true);
    // Half on fails closed (a scan with nothing to sweep it).
    expect(campaignsOn({ ...base, migrateAttached: false, scanSchedule: '17 3 * * 1' })).toBe(false);
  });
});

// Decision 68: the auto-merge switch's contract. Two modes, off by default; `merge.auto` carries
// codes only, `merged` exactly when no refusal, and its reasons once each, in order.
import { describe, expect, it } from 'vitest';
import { type LOG_EVENTS, parseLogEntry } from './events.js';
import { EXPORT_MAP } from './export.js';
import { AUTO_MERGE_MODE, AUTO_MERGE_MODES, AUTO_MERGE_REFUSALS, TIERS } from './states.js';

const SHA = 'a'.repeat(40);
const MERGE = 'b'.repeat(40);

const entry = (data: unknown) =>
  parseLogEntry({
    event: 'merge.auto' satisfies keyof typeof LOG_EVENTS,
    data,
    workItemId: null,
    runId: null,
    stepId: null,
    decision: 'ok',
    reason: null,
    actor: 'service',
  } as never);

describe('decision 68: the switch', () => {
  it('two modes, off by default; still two tiers', () => {
    // Autonomy AU-5 adds `agent-reviewed` between them (least permissive first); still off by default.
    expect([...AUTO_MERGE_MODES]).toEqual(['report-only', 'agent-reviewed', 'low-risk']);
    expect(AUTO_MERGE_MODE).toBe('report-only');
    expect([...TIERS]).toEqual(['approve-merge', 'full-review']);
    expect(AUTO_MERGE_REFUSALS).toContain('reviews-required');
    expect(new Set(AUTO_MERGE_REFUSALS).size).toBe(AUTO_MERGE_REFUSALS.length);
  });

  it('merge.auto parses a merge and a refusal', () => {
    entry({ mode: 'low-risk', merged: true, headSha: SHA, refusals: [], blockers: [], mergeSha: MERGE });
    entry({
      mode: 'low-risk',
      merged: false,
      headSha: SHA,
      refusals: ['report-blocked', 'reviews-required', 'killed'],
      blockers: ['non-member', 'no-owner'],
      mergeSha: null,
    });
    entry({ mode: 'low-risk', merged: false, headSha: SHA, refusals: ['head-moved'], blockers: [], mergeSha: null });
  });

  it.each([
    [
      'report-only mode',
      { mode: 'report-only', merged: true, headSha: SHA, refusals: [], blockers: [], mergeSha: MERGE },
    ],
    [
      'merged with a reason',
      { mode: 'low-risk', merged: true, headSha: SHA, refusals: ['killed'], blockers: [], mergeSha: MERGE },
    ],
    [
      'merged without a commit',
      { mode: 'low-risk', merged: true, headSha: SHA, refusals: [], blockers: [], mergeSha: null },
    ],
    [
      'refused with a commit',
      { mode: 'low-risk', merged: false, headSha: SHA, refusals: ['killed'], blockers: [], mergeSha: MERGE },
    ],
    [
      'refused for no reason',
      { mode: 'low-risk', merged: false, headSha: SHA, refusals: [], blockers: [], mergeSha: null },
    ],
    [
      'blockers without report-blocked',
      { mode: 'low-risk', merged: false, headSha: SHA, refusals: ['killed'], blockers: ['no-owner'], mergeSha: null },
    ],
    [
      'report-blocked without a blocker',
      { mode: 'low-risk', merged: false, headSha: SHA, refusals: ['report-blocked'], blockers: [], mergeSha: null },
    ],
    [
      'reasons out of order',
      {
        mode: 'low-risk',
        merged: false,
        headSha: SHA,
        refusals: ['killed', 'head-moved'],
        blockers: [],
        mergeSha: null,
      },
    ],
    [
      'a reason twice',
      { mode: 'low-risk', merged: false, headSha: SHA, refusals: ['killed', 'killed'], blockers: [], mergeSha: null },
    ],
    [
      'an unknown reason',
      { mode: 'low-risk', merged: false, headSha: SHA, refusals: ['bored'], blockers: [], mergeSha: null },
    ],
    [
      'a bad head',
      { mode: 'low-risk', merged: false, headSha: 'main', refusals: ['killed'], blockers: [], mergeSha: null },
    ],
    [
      'free text',
      { mode: 'low-risk', merged: false, headSha: SHA, refusals: ['killed'], blockers: [], mergeSha: null, note: 'x' },
    ],
  ])('merge.auto refuses %s', (_label, data) => {
    expect(() => entry(data)).toThrow();
  });

  it('merge.auto does not leave (merge.decision does)', () => {
    expect(EXPORT_MAP['merge.auto']).toBeNull();
    expect(EXPORT_MAP['merge.decision']).not.toBeNull();
  });
});

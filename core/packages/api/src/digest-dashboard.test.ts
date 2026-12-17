// Dashboard PRD 8.1 (F1a): the digest's optional dashboard fields. Strict-week raw counts and sums,
// per app, never per person, served under `countsOnly` too; each optional, so an older factory's
// answer (or one whose part failed) still parses. Strict and bounded like the rest of `DigestView`.
import { describe, expect, it } from 'vitest';
import { ACTIONS, DIGEST_DASHBOARD_ROWS_MAX, type DigestView, DigestViewSchema } from './actions.js';

const OLD: DigestView = {
  window: {
    week: '2026-W49',
    start: '2026-11-30T00:00:00.000Z',
    end: '2026-12-07T00:00:00.000Z',
    weeks: 4,
    countsOnly: true,
    early: false,
  },
  heartbeat: [],
  needsYou: [],
  needsYouMore: 0,
  limitFailures: [],
  refusals: [],
  unverified: 0,
  export: { on: false, backlog: 0, oldestAgeSeconds: null },
};

const FULL: DigestView = {
  ...OLD,
  window: { ...OLD.window, mergedInWeek: 3 },
  ended: [
    { app: 'example-shop', state: 'merged', count: 2 },
    { app: 'example-api', state: 'merged', count: 1 },
    { app: 'example-api', state: 'expired', count: 1 },
    { app: 'example-api', state: 'failed', count: 1 },
    { app: 'example-shop', state: 'cancelled', count: 1 },
  ],
  takenBack: [{ app: 'example-shop', count: 1 }],
  spend: [
    { app: 'example-shop', model: 'claude-opus-5-5', stepKind: 'build', usd: 4.25 },
    { app: 'example-api', model: 'anthropic/claude-sonnet-5.5', stepKind: 'verify', usd: 0.5 },
    { app: 'example-shop', model: null, stepKind: 'triage', usd: 0.12 },
  ],
  steps: [
    { app: 'example-shop', kind: 'build', count: 3, medianMinutes: 12.5 },
    { app: 'example-api', kind: 'build', count: 1, medianMinutes: null },
    { app: null, kind: 'build', count: 4, medianMinutes: 14 },
  ],
  failedRuns: {
    total: 2,
    byReason: [
      { app: 'example-api', reason: 'checks', count: 1 },
      { app: 'example-api', reason: 'limit', count: 1 },
    ],
  },
};

const ok = (v: unknown): boolean => DigestViewSchema.safeParse(v).success;

describe('DigestView dashboard fields (PRD 8.1)', () => {
  it('takes a full example, under countsOnly and a 4-week window too', () => {
    expect(DigestViewSchema.parse(FULL)).toEqual(FULL);
    expect(ACTIONS.digest.output.safeParse({ ...FULL, claimed: false }).success).toBe(true);
  });

  it('takes the old shape without any of them (an older factory, or a part that failed)', () => {
    expect(DigestViewSchema.parse(OLD)).toEqual(OLD);
    const { ended: _e, ...noEnded } = FULL;
    expect(ok(noEnded)).toBe(true);
  });

  it('takes zero counts and empty lists', () => {
    expect(ok({ ...FULL, window: { ...FULL.window, mergedInWeek: 0 }, ended: [], spend: [], steps: [] })).toBe(true);
    expect(
      ok({ ...FULL, takenBack: [{ app: 'example-shop', count: 0 }], failedRuns: { total: 0, byReason: [] } }),
    ).toBe(true);
  });

  it('takes every list at exactly the row cap', () => {
    const full = <T>(row: T): T[] => Array(DIGEST_DASHBOARD_ROWS_MAX).fill(row);
    expect(
      ok({
        ...FULL,
        ended: full(FULL.ended?.[0]),
        takenBack: full({ app: 'example-shop', count: 1 }),
        spend: full(FULL.spend?.[0]),
        steps: full(FULL.steps?.[0]),
        failedRuns: { total: 1, byReason: full({ app: 'example-api', reason: 'checks', count: 1 }) },
      }),
    ).toBe(true);
  });

  const spend0 = FULL.spend?.[0];
  const step0 = FULL.steps?.[0];
  const ended0 = FULL.ended?.[0];
  const failed = FULL.failedRuns;
  it.each([
    ['an unknown key in window', { ...FULL, window: { ...FULL.window, mergedThisMonth: 1 } }],
    ['an unknown top-level key', { ...FULL, spendByPerson: [] }],
    ['a person on an ended row', { ...FULL, ended: [{ ...ended0, requester: 'octocat' }] }],
    ['an unknown key on a taken-back row', { ...FULL, takenBack: [{ app: 'example-shop', count: 1, keys: [] }] }],
    ['an unknown key on a spend row', { ...FULL, spend: [{ ...spend0, runId: 'r1' }] }],
    ['an unknown key on a steps row', { ...FULL, steps: [{ ...step0, p90Minutes: 30 }] }],
    ['an unknown key in failedRuns', { ...FULL, failedRuns: { ...failed, retries: 1 } }],
    [
      'an unknown key on a byReason row',
      { ...FULL, failedRuns: { total: 1, byReason: [{ app: 'example-api', reason: 'checks', count: 1, note: 'x' }] } },
    ],
  ])('refuses %s', (_label, v) => {
    expect(ok(v)).toBe(false);
  });

  it.each([
    ['a negative mergedInWeek', { ...FULL, window: { ...FULL.window, mergedInWeek: -1 } }],
    ['a fractional mergedInWeek', { ...FULL, window: { ...FULL.window, mergedInWeek: 1.5 } }],
    ['an ended state that is not an ending', { ...FULL, ended: [{ ...ended0, state: 'running' }] }],
    ['a fractional ended count', { ...FULL, ended: [{ ...ended0, count: 0.5 }] }],
    ['a null app on an ended row', { ...FULL, ended: [{ ...ended0, app: null }] }],
    ['a negative taken-back count', { ...FULL, takenBack: [{ app: 'example-shop', count: -1 }] }],
    ['negative spend', { ...FULL, spend: [{ ...spend0, usd: -0.01 }] }],
    ['a null app on a spend row', { ...FULL, spend: [{ ...spend0, app: null }] }],
    ['an unknown step kind on a spend row', { ...FULL, spend: [{ ...spend0, stepKind: 'deploy' }] }],
    ['a model with a space', { ...FULL, spend: [{ ...spend0, model: 'claude opus' }] }],
    ['a model over 128 characters', { ...FULL, spend: [{ ...spend0, model: `m${'a'.repeat(128)}` }] }],
    ['an empty model', { ...FULL, spend: [{ ...spend0, model: '' }] }],
    ['an unknown step kind', { ...FULL, steps: [{ ...step0, kind: 'deploy' }] }],
    ['a negative median', { ...FULL, steps: [{ ...step0, medianMinutes: -1 }] }],
    [
      'an unknown failure reason',
      { ...FULL, failedRuns: { total: 1, byReason: [{ app: 'example-api', reason: 'bad luck', count: 1 }] } },
    ],
    ['a negative failed total', { ...FULL, failedRuns: { ...failed, total: -1 } }],
    ['an app name off the pattern', { ...FULL, takenBack: [{ app: '../etc', count: 1 }] }],
    ['an ended list over the row cap', { ...FULL, ended: Array(DIGEST_DASHBOARD_ROWS_MAX + 1).fill(ended0) }],
    ['a spend list over the row cap', { ...FULL, spend: Array(DIGEST_DASHBOARD_ROWS_MAX + 1).fill(spend0) }],
    ['a steps list over the row cap', { ...FULL, steps: Array(DIGEST_DASHBOARD_ROWS_MAX + 1).fill(step0) }],
    [
      'a taken-back list over the row cap',
      { ...FULL, takenBack: Array(DIGEST_DASHBOARD_ROWS_MAX + 1).fill({ app: 'example-shop', count: 1 }) },
    ],
    [
      'a byReason list over the row cap',
      {
        ...FULL,
        failedRuns: {
          total: 1,
          byReason: Array(DIGEST_DASHBOARD_ROWS_MAX + 1).fill({ app: 'example-api', reason: 'checks', count: 1 }),
        },
      },
    ],
  ])('refuses %s', (_label, v) => {
    expect(ok(v)).toBe(false);
  });
});

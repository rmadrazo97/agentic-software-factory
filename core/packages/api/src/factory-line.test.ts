// V1 plan, A1: the optional fields the factory line adds. Each answer, log row and step input from
// before them still parses, the new field is kept, and a malformed or unknown one is refused.
import { describe, expect, it } from 'vitest';
import {
  ACTIONS,
  DigestViewSchema,
  HAND_OVER_STATES,
  NeedsYouRowSchema,
  OpenItemRowSchema,
  STATUS_MERGED_MAX,
  TEAM_CHAT_ACTIONS,
} from './actions.js';
import { LOG_EVENTS } from './events.js';
import { PLAIN_TEXT_MAX, PLAIN_WHO, PROGRESS_STEPS } from './plain.js';
import { START_REFUSED_HOLD_MS } from './states.js';
import { FixInputSchema, STEP_LIMITS } from './steps.js';
import type { StoreQueries } from './store.js';

const ROW = {
  key: 'GH-3',
  app: 'web',
  state: 'in_review',
  reason: null,
  title: 'Export invoices',
  runState: 'waiting',
  waitKind: 'review',
  tier: 'approve-merge',
  prNumber: 4,
  prUrl: 'https://github.com/acme/web/pull/4',
  updatedAt: '2026-12-12T10:00:00.000Z',
};
const PLAIN = { text: 'Ready. Waiting for the owner to approve.', who: 'owner' };
const PROGRESS = { percent: 66, step: 'ready' };

describe('status: the sentence, the percentage and the merged requests', () => {
  it('a row from an older service parses; a new one keeps both fields', () => {
    expect(OpenItemRowSchema.parse(ROW)).toEqual(ROW);
    const row = { ...ROW, plain: PLAIN, progress: PROGRESS };
    expect(OpenItemRowSchema.parse(row)).toEqual(row);
    const back = { ...row, progress: { percent: 33, step: 'build', back: 'Back to Build: 1 test failed.' } };
    expect(OpenItemRowSchema.parse(back)).toEqual(back);
  });

  it('names who acts and the six steps, in order', () => {
    expect(PLAIN_WHO).toEqual(['factory', 'requester', 'owner', 'nobody']);
    expect(PROGRESS_STEPS).toEqual(['understand', 'plan', 'build', 'check', 'ready', 'live']);
  });

  it.each([
    ['an empty sentence', { plain: { ...PLAIN, text: '' } }],
    ['a sentence past the limit', { plain: { ...PLAIN, text: 'x'.repeat(PLAIN_TEXT_MAX + 1) } }],
    ['a name for who acts', { plain: { ...PLAIN, who: 'octocat' } }],
    ['over 100%', { progress: { ...PROGRESS, percent: 101 } }],
    ['a fraction of a percent', { progress: { ...PROGRESS, percent: 66.6 } }],
    ['an unknown step', { progress: { ...PROGRESS, step: 'verify' } }],
    ['an unknown field', { progress: { ...PROGRESS, left: '5 min' } }],
  ])('refuses %s', (_label, extra) => {
    expect(OpenItemRowSchema.safeParse({ ...ROW, ...extra }).success).toBe(false);
  });

  it('one request has them too; the factory answer takes at most 20 merged requests', () => {
    const [factory, item] = ACTIONS.status.output.options;
    const one = { ...ROW, route: 'brief', createdAt: ROW.updatedAt, plain: PLAIN, progress: PROGRESS };
    expect(item.shape.item.parse(one)).toEqual(one);
    const merged = factory.shape.merged;
    expect(merged.safeParse(undefined).success).toBe(true);
    const done = { ...ROW, state: 'merged', progress: { percent: 100, step: 'live' } };
    expect(merged.parse(Array(STATUS_MERGED_MAX).fill(done))).toHaveLength(20);
    expect(merged.safeParse(Array(STATUS_MERGED_MAX + 1).fill(done)).success).toBe(false);
  });

  it('a team member sees the same two fields on their own requests in chat, and nothing more', () => {
    const status = TEAM_CHAT_ACTIONS.status.output;
    const old = { key: ROW.key, app: ROW.app, state: ROW.state, title: ROW.title };
    for (const item of [old, { ...old, plain: PLAIN, progress: PROGRESS }]) {
      expect(status.parse({ kind: 'item', item })).toEqual({ kind: 'item', item });
      expect(status.parse({ kind: 'mine', items: [item] })).toEqual({ kind: 'mine', items: [item] });
    }
    for (const extra of [{ plain: { ...PLAIN, who: 'octocat' } }, { prUrl: ROW.prUrl }]) {
      expect(status.safeParse({ kind: 'item', item: { ...old, ...extra } }).success).toBe(false);
    }
  });
});

describe('needsYou: the hand-over', () => {
  const runPr = {
    kind: 'run-pr',
    id: 'run-pr:1',
    key: 'GH-3',
    app: 'web',
    runId: '3f2b8c1e-9a4d-4c3e-8f1a-2b3c4d5e6f70',
    title: 'Export invoices',
    prNumber: 4,
    prUrl: ROW.prUrl,
    tier: 'approve-merge',
    tierReasons: [],
    state: 'waiting',
    waitKind: 'review',
  };
  const failed = {
    kind: 'failed-run',
    id: 'failed-run:1',
    key: 'GH-3',
    app: 'web',
    runId: runPr.runId,
    title: 'Export invoices',
    reason: 'checks',
    branch: null,
    branchUrl: null,
    prNumber: null,
    prUrl: null,
  };

  it('is optional on a pull request row: ready or decision, always with its sentence', () => {
    expect(NeedsYouRowSchema.parse(runPr)).toEqual(runPr);
    for (const state of HAND_OVER_STATES) {
      const row = { ...runPr, handOver: { state, reason: 'Promise 2 is not met.' } };
      expect(NeedsYouRowSchema.parse(row)).toEqual(row);
    }
    for (const handOver of [
      { state: 'decision' },
      { state: 'ready', reason: '' },
      { state: 'checking', reason: 'x' },
    ]) {
      expect(NeedsYouRowSchema.safeParse({ ...runPr, handOver }).success).toBe(false);
    }
  });

  it('a conflict handed to a person is a decision, never ready', () => {
    const row = (state: string) => ({ ...runPr, needs: 'conflict', handOver: { state, reason: 'It conflicts.' } });
    expect(NeedsYouRowSchema.parse({ ...runPr, needs: 'conflict' })).toEqual({ ...runPr, needs: 'conflict' });
    expect(NeedsYouRowSchema.parse(row('decision'))).toEqual(row('decision'));
    expect(NeedsYouRowSchema.safeParse(row('ready')).success).toBe(false);
  });

  it('a failed run is a decision, never ready', () => {
    expect(NeedsYouRowSchema.parse(failed)).toEqual(failed);
    const row = { ...failed, handOver: { state: 'decision', reason: 'The tests stayed red.' } };
    expect(NeedsYouRowSchema.parse(row)).toEqual(row);
    expect(NeedsYouRowSchema.safeParse({ ...failed, handOver: { state: 'ready', reason: 'x' } }).success).toBe(false);
  });

  it('a failed run may say its pull request was merged all the same', () => {
    const row = { ...failed, prNumber: 4, prUrl: ROW.prUrl, prMerged: true };
    expect(NeedsYouRowSchema.parse(row)).toEqual(row);
    expect(NeedsYouRowSchema.parse(failed)).not.toHaveProperty('prMerged');
    expect(NeedsYouRowSchema.safeParse({ ...failed, prMerged: 'yes' }).success).toBe(false);
  });
});

describe('verify.done: the open promises', () => {
  const old = { verdict: 'concerns', allMet: false, diffTruncated: false, statusSet: 'failure', turns: 30 };
  const schema = LOG_EVENTS['verify.done'];

  it('a row written before it parses; numbers are kept, also none', () => {
    expect(schema.parse(old)).toEqual(old);
    for (const open of [[], [2, 5], [STEP_LIMITS.acceptanceMax]]) {
      expect(schema.parse({ ...old, open })).toEqual({ ...old, open });
    }
  });

  it.each([[[0]], [[STEP_LIMITS.acceptanceMax + 1]], [[1.5]], [['Users can export']]])('refuses %j', (open) => {
    expect(schema.safeParse({ ...old, open }).success).toBe(false);
  });
});

describe('releaseClaim: the hold', () => {
  it('takes a time to hold the run until, or none (the type check fails without it)', () => {
    const now = new Date('2026-12-12T10:00:00.000Z');
    const plain: Parameters<StoreQueries['releaseClaim']> = ['run', 'worker'];
    const held: typeof plain = ['run', 'worker', new Date(now.getTime() + START_REFUSED_HOLD_MS)];
    expect(plain[2]).toBeUndefined();
    expect(held[2]?.toISOString()).toBe('2026-12-12T10:00:30.000Z');
  });
});

describe('FixInput: the test failures', () => {
  const input = {
    kind: 'fix',
    key: 'GH-3',
    app: 'web',
    brief: { title: 'Export invoices', intent: 'A CSV.', acceptance: ['A file downloads.'] },
    failedChecks: [{ name: 'build', conclusion: 'failure' }],
  };
  const failure = {
    check: 'build',
    path: 'src/export.test.ts',
    line: 12,
    title: 'export > writes a header',
    message: 'AssertionError: expected 1\nto be 2',
  };

  it('today’s input parses unchanged; a failure keeps its place, name and message', () => {
    expect(FixInputSchema.parse(input)).toEqual(input);
    const some = { ...input, failures: [failure, { ...failure, path: null, line: null, title: null }] };
    expect(FixInputSchema.parse(some)).toEqual(some);
  });

  it.each(['../../etc/passwd', '/home/runner/x.ts', 'a\0b', ''])('refuses a path outside the repo: %j', (path) => {
    expect(FixInputSchema.safeParse({ ...input, failures: [{ ...failure, path }] }).success).toBe(false);
  });

  it('is capped: 20 failures, 2,000 characters a message', () => {
    const ok = (failures: unknown) => FixInputSchema.safeParse({ ...input, failures }).success;
    expect(ok(Array(20).fill({ ...failure, message: 'x'.repeat(2000) }))).toBe(true);
    expect(ok(Array(21).fill(failure))).toBe(false);
    expect(ok([{ ...failure, message: 'x'.repeat(2001) }])).toBe(false);
    expect(ok([{ ...failure, message: '' }])).toBe(false);
    expect(ok([{ ...failure, log: 'x' }])).toBe(false);
  });
});

describe('digest: the three numbers', () => {
  const results = DigestViewSchema.shape.results;

  it('is optional; a number that is not known is null', () => {
    expect(results.safeParse(undefined).success).toBe(true);
    const r = { merged: 12, timesNeeded: 2.5, hoursToLive: 1.9, waitingShare: null };
    expect(results.parse(r)).toEqual(r);
  });

  it('shows no zero for a week with no merge, and no share past the whole', () => {
    const none = { merged: 0, timesNeeded: null, hoursToLive: null, waitingShare: null };
    expect(results.safeParse(none).success).toBe(true);
    expect(results.safeParse({ ...none, timesNeeded: 0 }).success).toBe(false);
    expect(results.safeParse({ ...none, merged: 1, waitingShare: 1.1 }).success).toBe(false);
    expect(results.safeParse({ ...none, requester: 'octocat' }).success).toBe(false);
  });
});

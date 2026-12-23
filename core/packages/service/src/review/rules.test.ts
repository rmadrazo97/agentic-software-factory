// The review module's check, fix-budget, verify-status and review rules (plan §6, §12, D16).
import type { ReviewBrief } from '@asf/api';
import type { Review } from '@asf/seams';
import { describe, expect, it } from 'vitest';
import { checksAllowMerge, mergeTitle } from './merge.js';
import {
  ciChecks,
  ciGreen,
  ciState,
  fixAllowed,
  fixBudget,
  fixCountsOf,
  fixFits,
  MAX_FIX_STEPS,
  readableReviews,
  reviewAction,
  verifyStatus,
} from './rules.js';
import { budgetLeftMs, publishReason } from './steps.js';

const HEAD = 'b'.repeat(40);
const OLD = 'a'.repeat(40);
const OWNER = 1001;

describe('check rules', () => {
  it('factory/verify is the service’s own status, not CI', () => {
    expect(
      ciChecks([
        { name: 'factory/verify', status: 'failure' },
        { name: 'ci', status: 'success' },
      ]),
    ).toEqual([{ name: 'ci', status: 'success' }]);
  });
  it('pending while any check runs, even with a failure already in', () => {
    expect(
      ciState([
        { name: 'a', status: 'failure' },
        { name: 'b', status: 'pending' },
      ]).kind,
    ).toBe('pending');
  });
  it('red once every check finished and one failed', () => {
    expect(
      ciState([
        { name: 'a', status: 'failure' },
        { name: 'b', status: 'success' },
      ]),
    ).toEqual({
      kind: 'red',
      failed: [{ name: 'a', status: 'failure' }],
    });
  });
  it('green with success and neutral only; no checks is never green', () => {
    expect(
      ciGreen([
        { name: 'a', status: 'success' },
        { name: 'b', status: 'neutral' },
      ]),
    ).toBe(true);
    expect(ciState([]).kind).toBe('none');
    expect(ciGreen([])).toBe(false);
  });
  it('merge needs checks green: nothing pending or failing, and at least one check', () => {
    expect(checksAllowMerge([{ name: 'a', status: 'success' }])).toBe(true);
    expect(checksAllowMerge([])).toBe(false); // §12: checks green; no checks is never green (m4)
    expect(checksAllowMerge([{ name: 'a', status: 'pending' }])).toBe(false);
    expect(checksAllowMerge([{ name: 'a', status: 'failure' }])).toBe(false);
  });
});

describe('fix budget', () => {
  it('allows two fix steps per run, then none', () => {
    expect(MAX_FIX_STEPS).toBe(2);
    expect([0, 1, 2, 3].map(fixAllowed)).toEqual([true, true, false, false]);
  });
  it('the wall clock is timeoutMinutes summed over the run’s steps', () => {
    expect(budgetLeftMs({ wallMs: 10 * 60_000 } as never, 45)).toBe(35 * 60_000);
  });
  // GH-104: an owner action may restart the run's time budget at a `wallMs` (`budgetFromMs`).
  it('budgetLeftMs: with budgetFromMs null it is unchanged; set, it counts only the wall time since it', () => {
    expect(budgetLeftMs({ wallMs: 10 * 60_000, budgetFromMs: null }, 45)).toBe(35 * 60_000);
    expect(budgetLeftMs({ wallMs: 45 * 60_000, budgetFromMs: null }, 45)).toBe(0);
    expect(budgetLeftMs({ wallMs: 45 * 60_000, budgetFromMs: 45 * 60_000 }, 45)).toBe(45 * 60_000);
    expect(budgetLeftMs({ wallMs: 50 * 60_000, budgetFromMs: 45 * 60_000 }, 45)).toBe(40 * 60_000);
    expect(budgetLeftMs({ wallMs: 90 * 60_000, budgetFromMs: 45 * 60_000 }, 45)).toBe(0);
  });
  // Autonomy review fixes (AU-3 x AU-12): in split mode a lost conflict fix gives back no checks or
  // review step (before the fix it popped the last review fix, so the review budget never ran out).
  it('split mode: a lost conflict fix gives back no review or checks step', () => {
    const at = new Date('2026-12-01T00:00:00Z');
    const row = (event: 'fix.started' | 'fix.lost', data: Record<string, unknown>) =>
      ({
        event,
        data,
        workItemId: 'w',
        runId: 'r',
        stepId: null,
        decision: 'info',
        reason: null,
        actor: 'service',
        at,
      }) as never;
    const rows = [
      row('fix.started', { cause: 'checks', fixSteps: 1 }),
      row('fix.started', { cause: 'review', fixSteps: 2 }),
      row('fix.started', { cause: 'conflict', fixSteps: 2, conflictSteps: 1 }),
      row('fix.lost', { fixSteps: 2, cause: 'conflict' }),
    ];
    expect(fixCountsOf(rows)).toEqual({ checks: 1, review: 1 });
    const split = fixBudget({ fixSteps: 1 });
    expect(fixFits(split, 'review', 2, fixCountsOf(rows))).toBe(false);
    expect(fixFits(split, 'checks', 2, fixCountsOf(rows))).toBe(false);
    // A lost review fix is still given back.
    expect(fixCountsOf([...rows, row('fix.lost', { fixSteps: 1 })])).toEqual({ checks: 1, review: 0 });
  });
  it('maps publish refusals to run reasons', () => {
    expect(publishReason('forbidden-path')).toBe('forbidden-path');
    expect(publishReason('hidden-text')).toBe('hidden-text');
    expect(publishReason('bad-tar')).toBe('harness');
    expect(publishReason('head-moved')).toBe('checks');
  });
});

describe('verifyStatus', () => {
  const brief = (over: Partial<ReviewBrief> = {}): ReviewBrief => ({
    verdict: 'pass',
    summary: 's',
    acceptance: [
      { criterion: 'a', met: 'yes', evidence: '' },
      { criterion: 'b', met: 'yes', evidence: '' },
    ],
    risks: [],
    focus: [],
    ...over,
  });
  const ok = { criteria: 2, diffTruncated: false, ciGreen: true };
  it('success only with pass, every criterion yes, a whole diff and green CI', () => {
    expect(verifyStatus({ brief: brief(), ...ok })).toBe('success');
  });
  it('anything less is failure (a model can only raise the review)', () => {
    expect(verifyStatus({ brief: brief({ verdict: 'concerns' }), ...ok })).toBe('failure');
    expect(
      verifyStatus({
        brief: brief({ acceptance: [{ criterion: 'a', met: 'unclear', evidence: '' }] }),
        ...ok,
        criteria: 1,
      }),
    ).toBe('failure');
    expect(verifyStatus({ brief: brief({ acceptance: [{ criterion: 'a', met: 'yes', evidence: '' }] }), ...ok })).toBe(
      'failure',
    );
    expect(verifyStatus({ brief: brief(), ...ok, diffTruncated: true })).toBe('failure');
    expect(verifyStatus({ brief: brief(), ...ok, ciGreen: false })).toBe('failure');
  });
});

describe('reviewAction', () => {
  const r = (id: number, authorId: number, state: Review['state'], commitSha = HEAD): Review => ({
    id,
    authorId,
    state,
    commitSha,
    body: '',
  });
  const act = (reviews: Review[], handled: number[] = []) =>
    reviewAction({ reviews, ownerId: OWNER, headSha: HEAD, handled: new Set(handled) });

  it("merges on the owner's approval of the head", () => {
    expect(act([r(1, OWNER, 'approved')])).toMatchObject({ kind: 'merge' });
  });
  it('an approval of an older commit does not count', () => {
    expect(act([r(1, OWNER, 'approved', OLD)])).toEqual({ kind: 'none', why: 'not-head' });
  });
  it("someone else's approval or request for changes counts for nothing", () => {
    expect(act([r(1, 777, 'approved'), r(2, 777, 'changes_requested')])).toEqual({
      kind: 'none',
      why: 'no-owner-review',
    });
  });
  it("the owner's new request for changes starts a fix, once", () => {
    expect(act([r(1, OWNER, 'changes_requested', OLD)])).toMatchObject({ kind: 'fix', review: { id: 1 } });
    expect(act([r(1, OWNER, 'changes_requested')], [1])).toEqual({ kind: 'none', why: 'handled' });
  });
  it("the owner's latest review decides; comments are ignored", () => {
    expect(act([r(1, OWNER, 'approved'), r(2, OWNER, 'changes_requested'), r(3, OWNER, 'commented')])).toMatchObject({
      kind: 'fix',
      review: { id: 2 },
    });
    expect(act([r(1, OWNER, 'changes_requested'), r(2, OWNER, 'approved')], [1])).toMatchObject({ kind: 'merge' });
  });
  it('with no readable commit only a dismissed review stays; with no readable author, none does', () => {
    const states = ['approved', 'changes_requested', 'commented', 'dismissed'] as const;
    const kept = (authorId: number, commitSha: string) =>
      readableReviews(states.map((s, i) => r(i + 1, authorId, s, commitSha))).map((x) => x.state);
    expect(kept(OWNER, HEAD)).toEqual(states);
    expect(kept(OWNER, '')).toEqual(['dismissed']);
    expect(kept(0, HEAD)).toEqual([]);
  });
  it('a dismissed review is no decision, and an earlier one of the owner’s does not come back', () => {
    const none = { kind: 'none', why: 'no-owner-review' };
    expect(act([r(1, OWNER, 'dismissed')])).toEqual(none);
    // Approved, then asked for changes, and that was dismissed: the approval does not merge.
    expect(act([r(1, OWNER, 'approved'), r(2, OWNER, 'dismissed')])).toEqual(none);
    // Asked for changes, then approved, and that was dismissed: no fix, and nothing merges.
    expect(act([r(1, OWNER, 'changes_requested'), r(2, OWNER, 'dismissed')])).toEqual(none);
    expect(act([r(1, OWNER, 'approved'), r(2, OWNER, 'dismissed'), r(3, OWNER, 'commented')])).toEqual(none);
    // An older review dismissed, or a new decision after it: the latest one stands.
    expect(act([r(1, OWNER, 'dismissed'), r(2, OWNER, 'approved')])).toMatchObject({ kind: 'merge' });
    expect(act([r(1, OWNER, 'dismissed'), r(2, OWNER, 'changes_requested')])).toMatchObject({ kind: 'fix' });
    // Another person's dismissed review does not touch the owner's.
    expect(act([r(1, OWNER, 'approved'), r(2, 777, 'dismissed')])).toMatchObject({ kind: 'merge' });
  });
});

describe('mergeTitle', () => {
  it('carries the key and masks the title', () => {
    expect(mergeTitle('Add flag for a@b.example', 'ASF-7')).toBe('Add flag for [email] (ASF-7)');
  });
});

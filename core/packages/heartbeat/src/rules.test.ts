import { describe, expect, it } from 'vitest';
import type { ChangeFact, HeartbeatInput, PullFact, ReviewEventFact } from './proposed-contract.js';
import { revertedShas } from './reverts.js';
import { reviewMinutes } from './review-minutes.js';
import {
  acceptedChanges,
  changeFailRate,
  costPerChange,
  leadTime,
  median,
  mergeRate,
  type RuleContext,
  released,
  reviewWait,
} from './rules.js';
import { isIsoWeek, isoWeekOf, weekIndex, weekRange, weekStart, windowEnding } from './time.js';

const t = (s: string): Date => new Date(s);
const window = windowEnding('2026-W50', 1); // 7 Dec 00:00 to 14 Dec 00:00 UTC
const asOf = t('2026-12-16T00:00:00Z');

function empty(): HeartbeatInput {
  return {
    apps: [
      { app: 'a', firstRunAt: null, releaseStep: true, healthJob: true, flatRate: false, harnessReportedCost: false },
    ],
    items: [],
    runs: [],
    accepts: [],
    changes: [],
    pulls: [],
    reviews: [],
    health: [],
  };
}

function ctx(input: HeartbeatInput, extra: Partial<RuleContext> = {}): RuleContext {
  return { input, app: 'a', window, asOf, phase: 'install', ...extra };
}

function change(pr: number, extra: Partial<ChangeFact> = {}): ChangeFact {
  return {
    app: 'a',
    prNumber: pr,
    mergedAt: t('2026-12-08T12:00:00Z'),
    key: null,
    autoMerged: false,
    revertedAt: null,
    hotfixedAt: null,
    ...extra,
  };
}

function pull(pr: number, extra: Partial<PullFact> = {}): PullFact {
  return {
    app: 'a',
    prNumber: pr,
    factory: true,
    openedAt: t('2026-12-08T00:00:00Z'),
    readyAt: null,
    firstHumanReviewAt: null,
    firstHumanReviewer: null,
    mergedAt: null,
    closedAt: null,
    autoMerged: false,
    ...extra,
  };
}

describe('time', () => {
  it('maps ISO weeks both ways, across a year with 53 weeks', () => {
    expect(weekStart('2026-W50').toISOString()).toBe('2026-12-07T00:00:00.000Z');
    expect(isoWeekOf(t('2026-12-13T23:59:59Z'))).toBe('2026-W50');
    expect(isoWeekOf(t('2026-12-14T00:00:00Z'))).toBe('2026-W51');
    expect(isoWeekOf(t('2027-01-01T00:00:00Z'))).toBe('2026-W53');
    expect(isIsoWeek('2026-W53')).toBe(true);
    expect(isIsoWeek('2025-W53')).toBe(false);
    expect(isIsoWeek('2026-W5')).toBe(false);
    expect(() => weekStart('2026-W00')).toThrow(RangeError);
    expect(weekRange('2026-W52', '2027-W02')).toEqual(['2026-W52', '2026-W53', '2027-W01', '2027-W02']);
    expect(() => weekRange('2026-W10', '2026-W09')).toThrow(RangeError);
    expect(weekIndex('2026-W50', t('2026-12-01T09:00:00Z'))).toBe(1);
    expect(weekIndex('2026-W50', null)).toBeNull();
  });

  it('windows are half-open', () => {
    expect(windowEnding('2026-W50', 4).start.toISOString()).toBe('2026-11-16T00:00:00.000Z');
  });
});

describe('the rules, edge by edge', () => {
  it('median of none, odd and even counts', () => {
    expect(median([])).toBeNull();
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 3, 2])).toBe(2.5);
  });

  it('1: an item completed, then reopened after completion, is not released', () => {
    const input = empty();
    input.items.push(
      {
        key: 'GH-1',
        trackerId: '1',
        app: 'a',
        status: 'completed',
        completedAt: t('2026-12-08T00:00:00Z'),
        reopenedAt: [],
      },
      {
        key: 'GH-2',
        trackerId: '2',
        app: 'a',
        status: 'completed',
        completedAt: t('2026-12-08T00:00:00Z'),
        reopenedAt: [t('2026-12-09T00:00:00Z')],
      },
      {
        key: 'GH-3',
        trackerId: '3',
        app: 'b',
        status: 'completed',
        completedAt: t('2026-12-08T00:00:00Z'),
        reopenedAt: [],
      },
    );
    expect(released(ctx(input)).value).toBe(1);
  });

  it('2: an acceptance after completion is no start; a `request` run is no start', () => {
    const input = empty();
    input.items.push({
      key: 'GH-1',
      trackerId: '1',
      app: 'a',
      status: 'completed',
      completedAt: t('2026-12-08T00:00:00Z'),
      reopenedAt: [],
    });
    input.accepts.push({ key: 'GH-1', at: t('2026-12-09T00:00:00Z') });
    input.runs.push({ app: 'a', trigger: 'request', key: 'GH-1', startedAt: t('2026-12-07T00:00:00Z'), usd: 0 });
    expect(leadTime(ctx(input))).toMatchObject({ value: null, count: 0 });
    input.runs.push({
      app: 'a',
      trigger: 'security-update',
      key: 'GH-1',
      startedAt: t('2026-12-07T12:00:00Z'),
      usd: 0,
    });
    expect(leadTime(ctx(input))).toMatchObject({ value: 12, count: 1 });
  });

  it('3: the no-auto variant leaves auto-merged changes out; a revert after asOf is not yet a failure', () => {
    const input = empty();
    input.changes.push(
      change(1, { autoMerged: true, revertedAt: t('2026-12-09T00:00:00Z') }),
      change(2),
      change(3, { revertedAt: t('2026-12-30T00:00:00Z') }),
      change(4, { hotfixedAt: t('2026-12-10T00:00:00Z') }),
    );
    expect(changeFailRate(ctx(input)).totals).toEqual({ numerator: 2, denominator: 4 });
    expect(changeFailRate(ctx(input, { variant: 'no-auto' })).totals).toEqual({ numerator: 1, denominator: 3 });
  });

  it('3: reopened items count after install only, once per key', () => {
    const input = empty();
    input.changes.push(change(1, { key: 'GH-1', revertedAt: t('2026-12-09T00:00:00Z') }), change(2));
    input.items.push(
      {
        key: 'GH-1',
        trackerId: '1',
        app: 'a',
        status: 'open',
        completedAt: null,
        reopenedAt: [t('2026-12-09T00:00:00Z')],
      },
      {
        key: 'GH-2',
        trackerId: '2',
        app: 'a',
        status: 'open',
        completedAt: null,
        reopenedAt: [t('2026-12-10T00:00:00Z')],
      },
    );
    expect(changeFailRate(ctx(input)).totals).toEqual({ numerator: 2, denominator: 2 });
    expect(changeFailRate(ctx(input, { phase: 'baseline' })).totals).toEqual({ numerator: 1, denominator: 2 });
  });

  it('3: no merged change gives no value, never zero', () => {
    expect(changeFailRate(ctx(empty()))).toMatchObject({ value: null, count: 0 });
  });

  it('4: counts distinct first reviewers; a draft review is no wait', () => {
    const input = empty();
    const at = t('2026-12-09T12:00:00Z');
    input.pulls.push(
      pull(1, { readyAt: t('2026-12-09T10:00:00Z'), firstHumanReviewAt: at, firstHumanReviewer: 'x' }),
      pull(2, { readyAt: t('2026-12-09T11:00:00Z'), firstHumanReviewAt: at, firstHumanReviewer: 'x' }),
      pull(3, { readyAt: t('2026-12-09T13:00:00Z'), firstHumanReviewAt: at, firstHumanReviewer: 'y' }),
    );
    expect(reviewWait(ctx(input))).toMatchObject({ value: 1.5, count: 2, reviewers: 1 });
  });

  it('5: auto-merged out, merged after 30 days counts as not merged, young open ones pending', () => {
    const input = empty();
    input.pulls.push(
      pull(1, { mergedAt: t('2026-12-09T00:00:00Z') }),
      pull(2, { autoMerged: true, mergedAt: t('2026-12-09T00:00:00Z') }),
      pull(3),
      pull(4, { closedAt: t('2026-12-09T00:00:00Z') }),
      pull(5, { factory: false, mergedAt: t('2026-12-09T00:00:00Z') }),
    );
    expect(mergeRate(ctx(input))).toMatchObject({ totals: { numerator: 1, denominator: 2 }, pending: 1 });
    // 40 days on, the open one is decided (not merged within 30 days), and a late merge does not count
    const late = { ...ctx(input), asOf: t('2027-01-20T00:00:00Z') };
    input.pulls.push(pull(6, { mergedAt: t('2027-01-15T00:00:00Z') }));
    expect(mergeRate(late)).toMatchObject({ totals: { numerator: 1, denominator: 4 }, pending: 0 });
  });

  it('6: every run counts, failed or keyless, but not replays; one key counts once', () => {
    const input = empty();
    input.runs.push(
      { app: 'a', trigger: 'request', key: 'GH-1', startedAt: t('2026-12-08T00:00:00Z'), usd: 1 },
      { app: 'a', trigger: 'schedule', key: null, startedAt: t('2026-12-08T00:00:00Z'), usd: 2 },
      { app: 'a', trigger: 'replay', key: null, startedAt: t('2026-12-08T00:00:00Z'), usd: 100 },
    );
    input.changes.push(change(1, { key: 'GH-1' }), change(2, { key: 'GH-1' }), change(3));
    expect(acceptedChanges(ctx(input))).toBe(1);
    expect(costPerChange(ctx(input))).toMatchObject({ value: 3, count: 1, totals: { numerator: 3, denominator: 1 } });
  });
});

describe('review minutes', () => {
  const ev = (reviewer: string, at: string, pr = 1): ReviewEventFact => ({
    app: 'a',
    prNumber: pr,
    reviewer,
    at: t(at),
  });

  it('a gap of exactly 10 minutes joins; 10 minutes and a second splits; lone events count one minute', () => {
    expect(reviewMinutes([ev('x', '2026-12-08T10:00:00Z'), ev('x', '2026-12-08T10:10:00Z')], window)).toEqual({
      minutes: 10,
      sessions: 1,
      reviewers: 1,
    });
    expect(reviewMinutes([ev('x', '2026-12-08T10:00:00Z'), ev('x', '2026-12-08T10:10:01Z')], window)).toEqual({
      minutes: 2,
      sessions: 2,
      reviewers: 1,
    });
  });

  it('sessions are per person and per pull request; out-of-window events are ignored', () => {
    const r = reviewMinutes(
      [
        ev('x', '2026-12-08T10:00:00Z'),
        ev('y', '2026-12-08T10:05:00Z'),
        ev('x', '2026-12-08T10:05:00Z', 2),
        ev('x', '2026-12-20T10:05:00Z'),
      ],
      window,
    );
    expect(r).toEqual({ minutes: 3, sessions: 3, reviewers: 2 });
  });
});

describe('reverts', () => {
  it('reads only the reverted SHA, earliest revert first', () => {
    const sha = 'a'.repeat(40);
    const m = revertedShas([
      { message: `Revert "x"\n\nThis reverts commit ${sha}.`, at: t('2026-12-10T00:00:00Z') },
      { message: `This reverts commit ${sha}.`, at: t('2026-12-09T00:00:00Z') },
      { message: 'This reverts commit abc.', at: t('2026-12-09T00:00:00Z') },
    ]);
    expect([...m]).toEqual([[sha, t('2026-12-09T00:00:00Z')]]);
  });
});

// inv-59 (admit at the cap), inv-60 (80% and 100%), inv-61 (unpriced), inv-68 (provider limit and tier).
// Moved with the pure budget rules from the ahead package route-anthropic (`caps.test.ts`) by V7-0.
import { BUDGET_QUEUE_DAYS, START_CLASSES, toMicros } from '@asf/api';
import { describe, expect, it } from 'vitest';
import {
  admit,
  budgetQueueExpired,
  callCap,
  dayPeriod,
  endsStep,
  mayStart,
  monthBounds,
  monthLevel,
  monthPeriod,
  noticesDue,
  preflight,
  type QueuedRun,
  resumeOrder,
  startClassOf,
} from './index.js';

const $ = (d: number) => toMicros(d);

describe('admit (inv-59)', () => {
  const base = { spentMicros: 0n, maxBudgetUsd: 6, calls: 0, callCap: 80, openCalls: 0 };

  it('usage mode refuses at the dollar cap, not before', () => {
    expect(admit({ ...base, mode: 'usage', spentMicros: $(5.999999) })).toEqual({ ok: true });
    expect(admit({ ...base, mode: 'usage', spentMicros: $(6) })).toEqual({ ok: false, reason: 'run-cap' });
    expect(admit({ ...base, mode: 'usage', spentMicros: $(9), calls: 999 })).toEqual({ ok: false, reason: 'run-cap' });
  });

  it('count mode refuses at two calls per turn and reads no dollars', () => {
    expect(callCap(40)).toBe(80);
    expect(() => callCap(0)).toThrow();
    expect(admit({ ...base, mode: 'count', calls: 79, spentMicros: $(1000) })).toEqual({ ok: true });
    expect(admit({ ...base, mode: 'count', calls: 80 })).toEqual({ ok: false, reason: 'call-cap' });
  });

  it('a fifth open call waits (open-calls); the cap wins over it', () => {
    expect(admit({ ...base, mode: 'usage', openCalls: 3 })).toEqual({ ok: true });
    expect(admit({ ...base, mode: 'usage', openCalls: 4 })).toEqual({ ok: false, reason: 'open-calls' });
    expect(admit({ ...base, mode: 'usage', openCalls: 4, spentMicros: $(6) })).toEqual({
      ok: false,
      reason: 'run-cap',
    });
  });

  it('cap refusals and drift end the step; open-calls does not', () => {
    expect(endsStep('run-cap')).toBe(true);
    expect(endsStep('call-cap')).toBe(true);
    expect(endsStep('drift')).toBe(true);
    expect(endsStep('open-calls')).toBe(false);
  });

  it('overshoot is bounded: with calls of at most M, the sum stays below cap + 4M', () => {
    // Simulate a looping agent: admit, then the four open calls land at the dearest price.
    const M = $(0.4);
    let spent = 0n;
    let open = 0;
    let refusedAt = -1;
    for (let i = 0; i < 1000 && refusedAt < 0; i++) {
      const a = admit({ ...base, mode: 'usage', spentMicros: spent, openCalls: open });
      if (!a.ok) {
        if (a.reason === 'open-calls') {
          spent += M * BigInt(open); // the open calls finish
          open = 0;
          continue;
        }
        refusedAt = i;
        break;
      }
      open++;
    }
    expect(refusedAt).toBeGreaterThan(0);
    expect(spent).toBeLessThan($(6) + 4n * M);
  });
});

describe('the month (inv-60)', () => {
  const budget = 300;
  const at = (pct: number) => (toMicros(budget) * BigInt(Math.round(pct * 1000))) / 100_000n;

  it.each([
    [79.9, 'under'],
    [80, 'p80'],
    [99.9, 'p80'],
    [100, 'p100'],
    [130, 'p100'],
  ] as const)('%s%% is %s', (pct, level) => {
    expect(monthLevel(at(pct), budget)).toBe(level);
  });

  const table: Array<[number, string, boolean, boolean]> = [];
  for (const pct of [79.9, 80, 99.9, 100]) {
    for (const cls of START_CLASSES) {
      const runOk = pct < 80 || (pct < 100 && cls !== 'background');
      table.push([pct, cls, runOk, pct < 100]);
    }
  }
  it.each(table)('at %s%% a %s run starts: %s; a step starts: %s', (pct, cls, runOk, stepOk) => {
    const month = { spentMicros: at(pct), monthlyBudgetUsd: budget };
    const run = mayStart({ kind: 'run', startClass: cls as (typeof START_CLASSES)[number] }, month, true);
    expect(run.ok).toBe(runOk);
    if (!run.ok) expect(run.reason).toBe('budget');
    expect(mayStart({ kind: 'step' }, month, true).ok).toBe(stepOk);
  });

  it('a tier with no price row starts nothing, at any spend (inv-61)', () => {
    expect(
      mayStart({ kind: 'run', startClass: 'alert' }, { spentMicros: 0n, monthlyBudgetUsd: budget }, false),
    ).toEqual({
      ok: false,
      reason: 'unpriced',
    });
  });

  it('the class comes from service facts only', () => {
    // v0.8 agentic defence: an alert run is `security`, as is a run of a security item.
    expect(startClassOf({ kind: 'run', trigger: 'alert', acceptedByLevelHolder: false })).toBe('security');
    expect(
      startClassOf({ kind: 'run', trigger: 'security-update', acceptedByLevelHolder: false, securityItem: true }),
    ).toBe('security');
    expect(startClassOf({ kind: 'run', trigger: 'request', acceptedByLevelHolder: true })).toBe('person-accepted');
    for (const trigger of ['evidence', 'update', 'ci-failure', 'schedule', 'replay', 'request']) {
      expect(startClassOf({ kind: 'run', trigger, acceptedByLevelHolder: false })).toBe('background');
    }
    expect(startClassOf({ kind: 'triage', trigger: 'request', raisedBy: 'level-holder' })).toBe('person-accepted');
    expect(startClassOf({ kind: 'triage', trigger: 'request', raisedBy: 'agent' })).toBe('background');
    expect(startClassOf({ kind: 'triage', trigger: 'request', raisedBy: 'person' })).toBe('background');
  });

  it('months and days are UTC', () => {
    const late = new Date('2026-12-31T23:59:59.999Z');
    const next = new Date('2027-01-01T00:00:00.000Z');
    expect(monthPeriod(late)).toBe('2026-12-01');
    expect(dayPeriod(late)).toBe('2026-12-31');
    expect(monthPeriod(next)).toBe('2027-01-01');
    expect(monthBounds(late)).toEqual({ from: new Date('2026-12-01T00:00:00Z'), to: next });
    expect(monthBounds(new Date('2027-02-15T12:00:00Z')).to).toEqual(new Date('2027-03-01T00:00:00Z'));
  });
});

describe('notices', () => {
  const at = new Date('2026-12-14T10:00:00Z');
  const base = {
    at,
    monthlyBudgetUsd: 300,
    dayNoticePct: 10,
    sent: [] as { period: string; kind: 'day' | 'p80' | 'p100' }[],
  };

  it('a day over 10% of the month: one day notice for that day', () => {
    expect(noticesDue({ ...base, monthSpentMicros: $(40), daySpentMicros: $(30) })).toEqual([]);
    expect(noticesDue({ ...base, monthSpentMicros: $(40), daySpentMicros: $(30.000001) })).toEqual([
      { period: '2026-12-14', kind: 'day' },
    ]);
    expect(
      noticesDue({
        ...base,
        monthSpentMicros: $(40),
        daySpentMicros: $(31),
        sent: [{ period: '2026-12-14', kind: 'day' }],
      }),
    ).toEqual([]);
    // the next day is a new period
    expect(
      noticesDue({
        ...base,
        at: new Date('2026-12-15T00:00:00Z'),
        monthSpentMicros: $(80),
        daySpentMicros: $(31),
        sent: [{ period: '2026-12-14', kind: 'day' }],
      }),
    ).toEqual([{ period: '2026-12-15', kind: 'day' }]);
  });

  it('80% and 100% once per month', () => {
    expect(noticesDue({ ...base, monthSpentMicros: $(240), daySpentMicros: 0n })).toEqual([
      { period: '2026-12-01', kind: 'p80' },
    ]);
    expect(
      noticesDue({
        ...base,
        monthSpentMicros: $(300),
        daySpentMicros: 0n,
        sent: [{ period: '2026-12-01', kind: 'p80' }],
      }),
    ).toEqual([{ period: '2026-12-01', kind: 'p100' }]);
    expect(
      noticesDue({
        ...base,
        monthSpentMicros: $(310),
        daySpentMicros: 0n,
        sent: [
          { period: '2026-12-01', kind: 'p80' },
          { period: '2026-12-01', kind: 'p100' },
        ],
      }),
    ).toEqual([]);
    // November's notices do not stop December's
    expect(
      noticesDue({
        ...base,
        monthSpentMicros: $(250),
        daySpentMicros: 0n,
        sent: [{ period: '2026-11-01', kind: 'p80' }],
      }),
    ).toEqual([{ period: '2026-12-01', kind: 'p80' }]);
  });
});

describe('the budget queue', () => {
  const t = (iso: string) => new Date(iso);
  it('expires after 14 days', () => {
    expect(BUDGET_QUEUE_DAYS).toBe(14);
    expect(budgetQueueExpired(t('2026-12-01T00:00:00Z'), t('2026-12-14T23:59:59Z'))).toBe(false);
    expect(budgetQueueExpired(t('2026-12-01T00:00:00Z'), t('2026-12-15T00:00:00Z'))).toBe(true);
  });

  it('resumes person-accepted runs first, by accept time', () => {
    const runs: QueuedRun[] = [
      { id: 'bg1', startClass: 'background', acceptedAt: null, queuedAt: t('2026-12-01T00:00:00Z') },
      {
        id: 'pa2',
        startClass: 'person-accepted',
        acceptedAt: t('2026-12-03T00:00:00Z'),
        queuedAt: t('2026-12-01T00:00:00Z'),
      },
      { id: 'al1', startClass: 'alert', acceptedAt: null, queuedAt: t('2026-12-02T00:00:00Z') },
      {
        id: 'pa1',
        startClass: 'person-accepted',
        acceptedAt: t('2026-12-02T00:00:00Z'),
        queuedAt: t('2026-12-05T00:00:00Z'),
      },
      { id: 'bg0', startClass: 'background', acceptedAt: null, queuedAt: t('2026-11-30T00:00:00Z') },
    ];
    expect(resumeOrder(runs).map((r) => r.id)).toEqual(['pa1', 'pa2', 'al1', 'bg0', 'bg1']);
  });
});

describe('preflight: the provider limit and tier (inv-68)', () => {
  const now = new Date('2026-12-14T00:00:00Z');
  const account = { spendLimitUsd: 300, tierUsd: 500, checkedOn: '2026-12-14', dedicated: true };
  const rules = (r: ReturnType<typeof preflight>) => r.refusals.map((x) => x.rule);

  it.each([
    ['count', 300, 300, 500, []],
    ['count', 300, 250, 500, []],
    ['count', 300, 400, 500, ['provider-limit-mismatch']],
    ['usage', 300, 300, 500, []],
    ['usage', 300, 400, 500, []],
    ['usage', 300, 250, 500, ['provider-limit-mismatch']],
    ['count', 600, 600, 500, ['budget-over-tier']],
    ['usage', 600, 500, 500, ['budget-over-tier', 'provider-limit-mismatch']],
  ] as const)('%s mode, month $%s, limit $%s, tier $%s → %j', (mode, month, limit, tier, expected) => {
    const r = preflight({
      mode,
      monthlyBudgetUsd: month,
      account: { ...account, spendLimitUsd: limit, tierUsd: tier },
      now,
    });
    expect(rules(r)).toEqual(expected);
  });

  it('a shared key starts nothing; a bad date starts nothing; a stale check is a Needs-you line', () => {
    expect(
      rules(preflight({ mode: 'usage', monthlyBudgetUsd: 300, account: { ...account, dedicated: false }, now })),
    ).toEqual(['provider-key-shared']);
    expect(
      rules(preflight({ mode: 'usage', monthlyBudgetUsd: 300, account: { ...account, checkedOn: '14/12/2026' }, now })),
    ).toEqual(['provider-check-date']);
    const fresh = preflight({
      mode: 'usage',
      monthlyBudgetUsd: 300,
      account: { ...account, checkedOn: '2026-11-09' },
      now,
    });
    expect(fresh).toEqual({ refusals: [], needsYou: [] });
    const stale = preflight({
      mode: 'usage',
      monthlyBudgetUsd: 300,
      account: { ...account, checkedOn: '2026-11-08' },
      now,
    });
    expect(stale.refusals).toEqual([]);
    expect(stale.needsYou).toHaveLength(1);
  });
});

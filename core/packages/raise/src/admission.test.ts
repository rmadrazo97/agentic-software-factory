// Admission (plan-v0.5 §3.1 step 3, §3.3; inv-39): one table per check, in order.
import { describe, expect, it } from 'vitest';
import {
  appAllowsRaise,
  classifyKey,
  DAY_MS,
  decideRaise,
  keyBlockedUntil,
  raiseCaps,
  raiseFacts,
  raiseToolAllowed,
  utcDayStart,
} from './admission.js';
import type { KeyMatch, RaiseFacts, RaiseSnapshot } from './proposed-contract.js';

const NOW = new Date('2026-12-01T10:00:00Z');
const facts: RaiseFacts = { toolAllowed: true, appAllowed: true, hiddenText: false, caps: { perDay: 2, open: 3 } };
const snap: RaiseSnapshot = { runAdmitted: false, refusalsLogged: [], matches: [], admittedToday: 0, undecided: 0 };

function match(o: Partial<KeyMatch>): KeyMatch {
  return {
    itemId: 'i1',
    key: 'ASF-1',
    state: 'created',
    closeReason: null,
    closedAt: null,
    createdAt: new Date('2026-11-01T00:00:00Z'),
    ...o,
  };
}

describe('the checks run in the plan order', () => {
  // Each row fails every check from its own onwards, so only the order decides the answer.
  const all: [string, Partial<RaiseFacts>, Partial<RaiseSnapshot>, string][] = [
    [
      'not-allowed',
      { toolAllowed: false, caps: { perDay: 0, open: 0 }, appAllowed: false, hiddenText: true },
      { runAdmitted: true },
      'not-allowed',
    ],
    [
      'raise-paused',
      { caps: { perDay: 0, open: 0 }, appAllowed: false, hiddenText: true },
      { runAdmitted: true },
      'raise-paused',
    ],
    ['one-per-run', { appAllowed: false, hiddenText: true }, { runAdmitted: true }, 'one-per-run'],
    [
      'bad-app',
      { appAllowed: false, hiddenText: true },
      { matches: [match({ state: 'cancelled', closeReason: 'wrong', closedAt: NOW })] },
      'bad-app',
    ],
    [
      'hidden-text',
      { hiddenText: true },
      { matches: [match({ state: 'cancelled', closeReason: 'wrong', closedAt: NOW })] },
      'hidden-text',
    ],
    [
      'key-blocked',
      {},
      { matches: [match({ state: 'cancelled', closeReason: 'wrong', closedAt: NOW })], admittedToday: 9, undecided: 9 },
      'key-blocked',
    ],
    ['cap-per-day', {}, { admittedToday: 2, undecided: 9 }, 'cap-per-day'],
    ['cap-open', {}, { admittedToday: 1, undecided: 3 }, 'cap-open'],
  ];
  it.each(all)('%s', (_n, f, s, code) => {
    const d = decideRaise({ ...facts, ...f }, { ...snap, ...s }, NOW);
    expect(d).toMatchObject({ kind: 'refuse', code });
  });

  it('cap refusals name their cap; others none', () => {
    expect(decideRaise(facts, { ...snap, admittedToday: 2 }, NOW)).toMatchObject({ cap: 'per-day' });
    expect(decideRaise(facts, { ...snap, undecided: 3 }, NOW)).toMatchObject({ cap: 'open' });
    expect(decideRaise({ ...facts, appAllowed: false }, snap, NOW)).toMatchObject({ cap: null });
  });

  it('under both caps with a new key: a new item', () => {
    expect(decideRaise(facts, { ...snap, admittedToday: 1, undecided: 2 }, NOW)).toEqual({
      kind: 'new',
      regressionOf: null,
    });
  });
});

describe('one row per refusal code per run', () => {
  it('logs a code the first time only', () => {
    const f = { ...facts, appAllowed: false };
    expect(decideRaise(f, snap, NOW)).toMatchObject({ log: true });
    expect(decideRaise(f, { ...snap, refusalsLogged: ['bad-app'] }, NOW)).toMatchObject({ log: false });
    expect(decideRaise(f, { ...snap, refusalsLogged: ['hidden-text'] }, NOW)).toMatchObject({ log: true });
  });
});

describe('dedupe (3.3)', () => {
  it('an open item takes an occurrence, using no cap, whatever the counts', () => {
    for (const state of ['created', 'triaged', 'queued', 'running', 'in_review', 'failed'] as const) {
      const d = decideRaise(facts, { ...snap, matches: [match({ state })], admittedToday: 99, undecided: 99 }, NOW);
      expect(d).toEqual({ kind: 'occurrence', itemId: 'i1', key: 'ASF-1' });
    }
  });

  it('an occurrence still needs the earlier checks: one per run, app, hidden text', () => {
    const s = { ...snap, matches: [match({})] };
    expect(decideRaise(facts, { ...s, runAdmitted: true }, NOW)).toMatchObject({ code: 'one-per-run' });
    expect(decideRaise({ ...facts, hiddenText: true }, s, NOW)).toMatchObject({ code: 'hidden-text' });
  });

  it.each([
    ['wrong', 90],
    ['not-worth-it', 90],
    ['duplicate', 90],
    ['later', 14],
  ] as const)('closed as %s blocks for %i days, to the millisecond', (reason, days) => {
    const closedAt = new Date('2026-10-01T00:00:00Z');
    const m = match({ state: 'cancelled', closeReason: reason, closedAt });
    const end = closedAt.getTime() + days * DAY_MS;
    expect(keyBlockedUntil(m)?.getTime()).toBe(end);
    expect(decideRaise(facts, { ...snap, matches: [m] }, new Date(end - 1))).toMatchObject({ code: 'key-blocked' });
    expect(decideRaise(facts, { ...snap, matches: [m] }, new Date(end))).toEqual({ kind: 'new', regressionOf: null });
  });

  it('a cancelled item with no reason (a kill) or an expired one blocks nothing', () => {
    expect(keyBlockedUntil(match({ state: 'cancelled' }))).toBeNull();
    expect(keyBlockedUntil(match({ state: 'cancelled', closeReason: 'expired', closedAt: NOW }))).toBeNull();
  });

  it('a merged item makes the new one its regression; the latest merged one', () => {
    const old = match({ itemId: 'old', state: 'merged', createdAt: new Date('2026-01-01T00:00:00Z') });
    const recent = match({ itemId: 'recent', state: 'merged', createdAt: new Date('2026-06-01T00:00:00Z') });
    expect(decideRaise(facts, { ...snap, matches: [old, recent] }, NOW)).toEqual({
      kind: 'new',
      regressionOf: 'recent',
    });
  });

  it('a regression pays the caps like any new item', () => {
    const merged = match({ state: 'merged' });
    expect(decideRaise(facts, { ...snap, matches: [merged], admittedToday: 2 }, NOW)).toMatchObject({
      code: 'cap-per-day',
    });
  });

  it('precedence: open, then a block in force, then merged', () => {
    const open = match({ itemId: 'open', key: 'ASF-9', state: 'triaged' });
    const blocked = match({ itemId: 'b', state: 'cancelled', closeReason: 'wrong', closedAt: NOW });
    const merged = match({ itemId: 'm', state: 'merged' });
    expect(classifyKey([merged, blocked, open], NOW)).toMatchObject({ kind: 'open' });
    expect(classifyKey([merged, blocked], NOW)).toMatchObject({ kind: 'blocked' });
    expect(classifyKey([merged], NOW)).toMatchObject({ kind: 'regression' });
    expect(classifyKey([], NOW)).toEqual({ kind: 'none' });
  });
});

describe('caps from ceilings', () => {
  it('absent fields take the Solo defaults, 2 and 3', () => {
    expect(raiseCaps({})).toEqual({ perDay: 2, open: 3 });
    expect(raiseCaps({ maxRaisedPerDay: null, maxOpenRaised: undefined })).toEqual({ perDay: 2, open: 3 });
    expect(raiseCaps({ maxRaisedPerDay: 5, maxOpenRaised: 10 })).toEqual({ perDay: 5, open: 10 });
  });

  it.each([-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, '2', true, 2 ** 60])(
    'a malformed value %s fails closed to 0',
    (v) => {
      expect(raiseCaps({ maxRaisedPerDay: v, maxOpenRaised: v })).toEqual({ perDay: 0, open: 0 });
    },
  );

  it('maxRaisedPerDay: 0 pauses every raise; maxOpenRaised: 0 refuses new items only', () => {
    expect(decideRaise({ ...facts, caps: { perDay: 0, open: 3 } }, snap, NOW)).toMatchObject({ code: 'raise-paused' });
    const noOpen = { ...facts, caps: { perDay: 2, open: 0 } };
    expect(decideRaise(noOpen, snap, NOW)).toMatchObject({ code: 'cap-open' });
    expect(decideRaise(noOpen, { ...snap, matches: [match({})] }, NOW)).toMatchObject({ kind: 'occurrence' });
  });
});

describe('the tool is allowed', () => {
  const both = { agentTools: ['raise'], ceilingsTools: ['raise'] };
  it('in build and fix only', () => {
    expect(raiseToolAllowed({ stepKind: 'build', ...both })).toBe(true);
    expect(raiseToolAllowed({ stepKind: 'fix', ...both })).toBe(true);
    for (const k of ['triage', 'verify', 'session', 'onboard', 'build ', 'BUILD']) {
      expect(raiseToolAllowed({ stepKind: k, ...both })).toBe(false);
    }
  });

  it('only with raise in both lists; an absent ceilings.tools allows nothing (§13 call 8)', () => {
    expect(raiseToolAllowed({ stepKind: 'build', agentTools: ['raise'], ceilingsTools: null })).toBe(false);
    expect(raiseToolAllowed({ stepKind: 'build', agentTools: ['raise'], ceilingsTools: undefined })).toBe(false);
    expect(raiseToolAllowed({ stepKind: 'build', agentTools: null, ceilingsTools: ['raise'] })).toBe(false);
    expect(raiseToolAllowed({ stepKind: 'build', agentTools: [], ceilingsTools: ['raise'] })).toBe(false);
    expect(raiseToolAllowed({ stepKind: 'build', agentTools: ['raise'], ceilingsTools: ['Raise'] })).toBe(false);
    expect(raiseToolAllowed({ stepKind: 'build', agentTools: ['raise '], ceilingsTools: ['raise'] })).toBe(false);
  });
});

describe('app and request trigger', () => {
  const config = {
    apps: { web: { repo: 'o/web' }, api: { repo: 'o/api' } },
    policy: { apps: { web: { triggers: ['request'] }, api: { triggers: ['schedule'] } } },
  };
  it('a known app whose policy allows request', () => {
    expect(appAllowsRaise(config, 'web')).toBe(true);
    expect(appAllowsRaise(config, 'api')).toBe(false);
    expect(appAllowsRaise(config, 'docs')).toBe(false);
  });

  it.each(['constructor', '__proto__', 'toString', 'hasOwnProperty', 'valueOf'])(
    'an app named %s does not find Object.prototype',
    (app) => {
      expect(appAllowsRaise(config, app)).toBe(false);
    },
  );

  it('an app in policy.apps but not in apps is refused', () => {
    expect(appAllowsRaise({ apps: {}, policy: { apps: { web: { triggers: ['request'] } } } }, 'web')).toBe(false);
  });
});

describe('raiseFacts', () => {
  it('gathers tool, app, hidden text and caps', () => {
    const f = raiseFacts({
      input: { app: 'web', title: 't‮', text: 'x', dedupeKey: 'k', private: false },
      stepKind: 'build',
      agentTools: ['raise'],
      ceilings: { tools: ['raise'], maxRaisedPerDay: 5 },
      config: { apps: { web: {} }, policy: { apps: { web: { triggers: ['request'] } } } },
    });
    expect(f).toEqual({ toolAllowed: true, appAllowed: true, hiddenText: true, caps: { perDay: 5, open: 3 } });
  });
});

describe('UTC day', () => {
  it('starts at midnight UTC whatever the instant', () => {
    expect(utcDayStart(new Date('2026-12-01T23:59:59.999Z')).toISOString()).toBe('2026-12-01T00:00:00.000Z');
    expect(utcDayStart(new Date('2026-12-02T00:00:00.000+01:00')).toISOString()).toBe('2026-12-01T00:00:00.000Z');
  });
});

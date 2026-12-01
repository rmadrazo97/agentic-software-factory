// Item states of agent items (plan-v0.5 §3.3) and inv-38's first half.
import { ITEM_STATES } from '@asf/api';
import { describe, expect, it } from 'vitest';
import { DAY_MS } from './admission.js';
import { closeCheck, expiryCutoff, expiryDue, isOpen, isUndecided, mayStartRun } from './lifecycle.js';
import { isUndecidedItem } from './proposed-contract.js';

describe('states', () => {
  it('undecided is created or triaged; open is all but merged and cancelled', () => {
    expect(ITEM_STATES.filter(isUndecided)).toEqual(['created', 'triaged']);
    // Review F1: an unaccepted failed item (its triage failed) is undecided too; an accepted one is not.
    expect(ITEM_STATES.filter((state) => isUndecidedItem({ state, accepted: false }))).toEqual([
      'created',
      'triaged',
      'failed',
    ]);
    expect(ITEM_STATES.filter((state) => isUndecidedItem({ state, accepted: true }))).toEqual(['created', 'triaged']);
    expect(ITEM_STATES.filter(isOpen)).toEqual(['created', 'triaged', 'queued', 'running', 'in_review', 'failed']);
  });
});

describe('close', () => {
  it('closes an undecided agent item with a person reason', () => {
    for (const state of ['created', 'triaged', 'failed'] as const) {
      expect(closeCheck({ origin: 'agent', state, accepted: false }, 'not-worth-it')).toEqual({
        ok: true,
        reason: 'not-worth-it',
      });
    }
  });
  it('a person cannot pass expired, or anything else', () => {
    for (const r of ['expired', 'EXPIRED', '', 'wrong ', 'merged']) {
      expect(closeCheck({ origin: 'agent', state: 'created', accepted: false }, r)).toEqual({
        ok: false,
        error: 'bad-reason',
      });
    }
  });
  it('refuses a person item, a decided item and a missing one', () => {
    expect(closeCheck({ origin: 'person', state: 'created', accepted: true }, 'wrong')).toEqual({
      ok: false,
      error: 'not-agent-raised',
    });
    for (const state of ['queued', 'running', 'in_review', 'merged', 'cancelled'] as const) {
      expect(closeCheck({ origin: 'agent', state, accepted: false }, 'wrong')).toEqual({
        ok: false,
        error: 'already-decided',
      });
    }
    // A failed item a person accepted (its run failed) is decided; `retry` or a new request remain.
    expect(closeCheck({ origin: 'agent', state: 'failed', accepted: true }, 'wrong')).toEqual({
      ok: false,
      error: 'already-decided',
    });
    expect(closeCheck(null, 'wrong')).toEqual({ ok: false, error: 'not-found' });
  });
});

describe('expiry', () => {
  const now = new Date('2026-12-15T00:00:00Z');
  const created = new Date(now.getTime() - 14 * DAY_MS);
  it('closes public undecided agent items after 14 days', () => {
    expect(expiryCutoff(now)).toEqual(created);
    expect(
      expiryDue({ origin: 'agent', state: 'triaged', accepted: false, private: false, createdAt: created }, now),
    ).toBe(true);
    const younger = new Date(created.getTime() + 1);
    expect(
      expiryDue({ origin: 'agent', state: 'triaged', accepted: false, private: false, createdAt: younger }, now),
    ).toBe(false);
  });
  it('review F1: an unaccepted item whose triage failed expires; an accepted failed one does not', () => {
    expect(
      expiryDue({ origin: 'agent', state: 'failed', accepted: false, private: false, createdAt: created }, now),
    ).toBe(true);
    expect(
      expiryDue({ origin: 'agent', state: 'failed', accepted: true, private: false, createdAt: created }, now),
    ).toBe(false);
  });
  it('never a private item, a decided item or a person item', () => {
    expect(
      expiryDue({ origin: 'agent', state: 'created', accepted: false, private: true, createdAt: created }, now),
    ).toBe(false);
    expect(
      expiryDue({ origin: 'agent', state: 'queued', accepted: true, private: false, createdAt: created }, now),
    ).toBe(false);
    expect(
      expiryDue({ origin: 'person', state: 'created', accepted: true, private: false, createdAt: created }, now),
    ).toBe(false);
  });
});

describe('inv-38: an agent item starts no run until a person accepts on the CLI', () => {
  it('no trigger, no retry before acceptance; accept on the CLI only', () => {
    const fresh = { origin: 'agent' as const, accepted: false };
    expect(mayStartRun(fresh, 'trigger')).toBe(false);
    expect(mayStartRun(fresh, 'retry')).toBe(false);
    expect(mayStartRun(fresh, 'other-door-accept')).toBe(false);
    expect(mayStartRun(fresh, 'cli-accept')).toBe(true);
    expect(mayStartRun({ origin: 'agent', accepted: true }, 'retry')).toBe(true);
    expect(mayStartRun({ origin: 'agent', accepted: true }, 'trigger')).toBe(false);
  });
});

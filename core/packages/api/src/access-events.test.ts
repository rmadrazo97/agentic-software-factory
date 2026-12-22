// Operate from the console, A3 (docs/console-v2/operate-from-console-prd.md §4.5, §8.2): the
// codes-only `access` object on decision and refusal rows, the refusal actions and rules, and the
// optional `headSha` on `verify.done`. Rows written before stay valid.
import { describe, expect, it } from 'vitest';
import {
  ACCESS_EVENTS,
  AccessDataSchema,
  BRIEF_REFUSAL_CHECKS,
  DECISION_REFUSAL_ACTIONS,
  DECISION_REFUSAL_CHECKS,
  LOG_EVENTS,
  REQUEST_REFUSAL_CHECKS,
} from './events.js';
import { PEOPLE_REFUSALS } from './launch.js';

const SHA = 'a'.repeat(64);
const HEAD = 'b'.repeat(40);

/** One row each, as written before A3 (no `access`). */
const BEFORE: Record<(typeof ACCESS_EVENTS)[number], Record<string, unknown>> = {
  'brief.accepted': { briefId: '00000000-0000-4000-8000-000000000001', version: 1, sha256: SHA, acceptorId: 1 },
  'brief.adjusted': { mode: 'triage', version: 2, sha256: SHA },
  'item.cancelled': { via: 'close', reason: 'later' },
  'run.answered': { count: 2 },
  'brief.refused': { check: 'not-owner' },
  'decision.refused': { action: 'cancel', check: 'not-owner' },
  'request.refused': { requesterId: null, check: 'not-owner' },
  'factory.paused': { killLive: false },
  'factory.resumed': {},
  'review.submitted': { reviewId: 7, state: 'approved', headSha: HEAD, adopted: false },
};

const APP_ACCESS = { scope: 'app', app: 'shop', role: 'write', level: 'build', source: 'repo-role' } as const;
const OWNER_ACCESS = { scope: 'control', role: null, level: 'ship', source: 'owner' } as const;

describe('A3: access on decision and refusal rows', () => {
  it('lists the nine events of §4.5 and review.submitted (RV-2), each one a run-log event', () => {
    expect([...ACCESS_EVENTS].sort()).toEqual(
      [
        'brief.accepted',
        'brief.adjusted',
        'brief.refused',
        'decision.refused',
        'factory.paused',
        'factory.resumed',
        'item.cancelled',
        'request.refused',
        'review.submitted',
        'run.answered',
      ].sort(),
    );
    for (const e of ACCESS_EVENTS) expect(Object.keys(LOG_EVENTS), e).toContain(e);
  });

  it('every listed event parses without access (old rows) and with it', () => {
    for (const e of ACCESS_EVENTS) {
      const schema = LOG_EVENTS[e];
      expect(schema.safeParse(BEFORE[e]).success, `${e} before`).toBe(true);
      expect(schema.safeParse({ ...BEFORE[e], access: APP_ACCESS }).success, `${e} app`).toBe(true);
      expect(schema.safeParse({ ...BEFORE[e], access: OWNER_ACCESS }).success, `${e} owner`).toBe(true);
      expect(schema.safeParse({ ...BEFORE[e], access: { ...APP_ACCESS, login: 'x' } }).success, `${e} extra`).toBe(
        false,
      );
    }
  });

  it('an event not in the list refuses access', () => {
    expect(LOG_EVENTS['run.parked'].safeParse({ count: 1, access: APP_ACCESS }).success).toBe(false);
  });

  it('access holds codes only', () => {
    for (const role of ['read', 'triage', 'write', 'maintain', 'admin', 'none', 'other', null]) {
      expect(AccessDataSchema.safeParse({ ...APP_ACCESS, role }).success, String(role)).toBe(true);
    }
    for (const level of ['ship', 'build', 'propose', null]) {
      expect(AccessDataSchema.safeParse({ ...APP_ACCESS, level }).success, String(level)).toBe(true);
    }
    for (const source of ['owner', 'repo-role', 'levels']) {
      expect(AccessDataSchema.safeParse({ ...APP_ACCESS, source }).success, source).toBe(true);
    }
    expect(AccessDataSchema.safeParse({ ...APP_ACCESS, role: 'custom-role-name' }).success).toBe(false);
    expect(AccessDataSchema.safeParse({ ...APP_ACCESS, scope: 'person' }).success).toBe(false);
    expect(AccessDataSchema.safeParse({ ...APP_ACCESS, app: 'owner/shop' }).success).toBe(false);
    expect(AccessDataSchema.safeParse({ ...APP_ACCESS, source: 'github' }).success).toBe(false);
  });
});

describe('A3: refusal actions and rules', () => {
  it('decision.refused names the new actions and rules, and the reused people rules', () => {
    const refused = LOG_EVENTS['decision.refused'];
    const actions = ['retry', 'close', 'kill', 'approve', 'requestChanges', 'pause', 'resume', 'onboard', 'request'];
    for (const a of ['adjust', 'cancel', 'answer', ...actions]) {
      expect(DECISION_REFUSAL_ACTIONS as readonly string[]).toContain(a);
      expect(refused.safeParse({ action: a, check: 'level-too-low' }).success, a).toBe(true);
    }
    expect(refused.safeParse({ action: 'accept', check: 'not-owner' }).success).toBe(false);
    for (const c of ['head-moved', 'self-review', 'review-token', 'review-rejected', 'cross-app', ...PEOPLE_REFUSALS]) {
      expect(refused.safeParse({ action: 'approve', check: c }).success, c).toBe(true);
    }
    for (const c of BRIEF_REFUSAL_CHECKS) expect(DECISION_REFUSAL_CHECKS as readonly string[]).toContain(c);
  });

  it('the accept and request checks do not grow (they feed digest, X-1)', () => {
    for (const c of ['head-moved', 'self-review', 'review-token', 'review-rejected', 'cross-app', ...PEOPLE_REFUSALS]) {
      expect(BRIEF_REFUSAL_CHECKS as readonly string[]).not.toContain(c);
      expect(REQUEST_REFUSAL_CHECKS as readonly string[]).not.toContain(c);
    }
  });
});

describe('A3: verify.done names the head it read', () => {
  const row = { verdict: 'pass', allMet: true, diffTruncated: false, statusSet: null, turns: 10, open: [] };

  it('parses without headSha (old rows) and with it', () => {
    const schema = LOG_EVENTS['verify.done'];
    expect(schema.safeParse(row).success).toBe(true);
    expect(schema.safeParse({ ...row, headSha: HEAD }).success).toBe(true);
    expect(schema.safeParse({ ...row, headSha: 'main' }).success).toBe(false);
  });
});

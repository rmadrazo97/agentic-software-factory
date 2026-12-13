// AU-1 (plan-autonomy §4.3): the shared decision `matchAutoAcceptRule`, one test per safety
// exclusion, the rule order and expiry, and the `brief.accepted` event's `via`/`rule` pairing.
import { describe, expect, it } from 'vitest';
import {
  type AutoAcceptInput,
  type AutoAcceptRule,
  acceptedViaLine,
  isCalendarDate,
  levelOrigin,
  matchAutoAcceptRule,
  originLevel,
  ruleExpired,
} from './auto-accept.js';
import { LOG_EVENTS } from './events.js';

const NOW = new Date('2026-12-05T12:00:00Z');
const RULE: AutoAcceptRule = { app: 'my-app', routes: ['direct'], requesters: ['owner'], expires: '2027-01-01' };
const INPUT: AutoAcceptInput = {
  app: 'my-app',
  route: 'direct',
  questions: 0,
  crossApp: false,
  undo: false,
  assumptions: false,
  origin: 'owner',
  private: false,
  gated: false,
  event: false,
  evidence: null,
  programChild: false,
  appTakesRequests: true,
};
const decide = (over: Partial<AutoAcceptInput> = {}, rules: AutoAcceptRule[] = [RULE], now = NOW) =>
  matchAutoAcceptRule({ ...INPUT, ...over }, rules, now);

describe('AU-1 matchAutoAcceptRule', () => {
  it('a brief in the rule’s scope is accepted by that rule, with its index', () => {
    expect(decide()).toEqual({ rule: RULE, index: 0 });
  });

  it('no rules (the switch absent) accepts nothing', () => {
    expect(matchAutoAcceptRule(INPUT, undefined, NOW)).toEqual({ refused: 'no-rules' });
    expect(matchAutoAcceptRule(INPUT, [], NOW)).toEqual({ refused: 'no-rules' });
  });

  // ---- §4.3: one test per exclusion ----
  it('exclusion: onboarding is never accepted by a rule', () => {
    expect(decide({ route: 'onboard' }, [{ ...RULE, routes: ['direct', 'brief', 'spec'] }])).toEqual({
      refused: 'onboarding',
    });
  });
  it('exclusion: a Program is never accepted by a rule', () => {
    expect(decide({ route: 'program' })).toEqual({ refused: 'program' });
  });
  it('exclusion: a Program child is never accepted by a rule', () => {
    expect(decide({ programChild: true })).toEqual({ refused: 'program-child' });
  });
  it('exclusion: a draft with assumptions is never accepted by a rule', () => {
    expect(decide({ assumptions: true })).toEqual({ refused: 'assumptions' });
  });
  it('exclusion: a private item is never accepted by a rule', () => {
    expect(
      decide({ private: true, origin: 'raised', evidence: 'checked' }, [{ ...RULE, requesters: ['raised'] }]),
    ).toEqual({ refused: 'private' });
  });
  it('exclusion: a brief with open questions is never accepted by a rule', () => {
    expect(decide({ questions: 1 })).toEqual({ refused: 'questions' });
  });
  it('exclusion: an app below level 2 (no request trigger) is never accepted by a rule', () => {
    expect(decide({ appTakesRequests: false })).toEqual({ refused: 'app-level' });
  });
  it('exclusion: a cross-app item is never accepted by a rule', () => {
    expect(decide({ crossApp: true })).toEqual({ refused: 'cross-app' });
  });
  it('exclusion: an expired rule accepts nothing (from 00:00 UTC on its date)', () => {
    expect(decide({}, [RULE], new Date('2026-12-31T23:59:59Z'))).toEqual({ rule: RULE, index: 0 });
    expect(decide({}, [RULE], new Date('2027-01-01T00:00:00Z'))).toEqual({ refused: 'no-matching-rule' });
    expect(ruleExpired({ expires: 'not-a-date' }, NOW)).toBe(true);
  });
  it('exclusion: a non-owner author is never accepted, whatever the rule says', () => {
    expect(
      decide({ origin: 'other' }, [{ ...RULE, requesters: ['owner', 'owner-agent', 'raised', 'follow-up'] }]),
    ).toEqual({ refused: 'non-owner' });
    expect(decide({ origin: null })).toEqual({ refused: 'origin-unknown' });
  });
  it('exclusion: a gated item and an event item are never accepted by a rule', () => {
    expect(decide({ gated: true })).toEqual({ refused: 'gated' });
    expect(decide({ event: true })).toEqual({ refused: 'event' });
  });
  it('exclusion: a raised item needs checked evidence', () => {
    const rules = [{ ...RULE, requesters: ['raised' as const] }];
    expect(decide({ origin: 'raised', evidence: 'unverified' }, rules)).toEqual({ refused: 'evidence' });
    expect(decide({ origin: 'raised', evidence: 'checked' }, rules)).toEqual({ rule: rules[0], index: 0 });
  });

  it('the scope: app, route and requester must all be listed; the first matching rule wins', () => {
    expect(decide({ app: 'other-app' })).toEqual({ refused: 'no-matching-rule' });
    expect(decide({ route: 'spec' })).toEqual({ refused: 'no-matching-rule' });
    expect(decide({ origin: 'owner-agent' })).toEqual({ refused: 'no-matching-rule' });
    const second: AutoAcceptRule = { ...RULE, routes: ['direct', 'spec'], requesters: ['owner', 'owner-agent'] };
    expect(decide({ origin: 'owner-agent' }, [RULE, second])).toEqual({ rule: second, index: 1 });
    expect(decide({}, [RULE, second])).toEqual({ rule: RULE, index: 0 });
  });

  // ---- team members by person level (a small team: ship, build, propose) ----
  it('a rule naming level:ship or level:build accepts a member’s item at exactly that level', () => {
    const team: AutoAcceptRule = { ...RULE, requesters: ['owner', 'level:ship', 'level:build'] };
    expect(decide({ origin: 'level:ship' }, [team])).toEqual({ rule: team, index: 0 });
    expect(decide({ origin: 'level:build' }, [team])).toEqual({ rule: team, index: 0 });
    // A rule for Ship members does not cover a Build member's item.
    expect(decide({ origin: 'level:build' }, [{ ...RULE, requesters: ['level:ship'] }])).toEqual({
      refused: 'no-matching-rule',
    });
    // The owner's rule does not cover members.
    expect(decide({ origin: 'level:ship' })).toEqual({ refused: 'no-matching-rule' });
  });
  it('exclusion: a Propose member’s item is never accepted by a rule, even one that names it', () => {
    const wide = { ...RULE, requesters: ['level:propose'] } as unknown as AutoAcceptRule;
    expect(decide({ origin: 'level:propose' }, [wide])).toEqual({ refused: 'propose-level' });
  });
  it('exclusion: an unknown author is never accepted by a level rule', () => {
    const team: AutoAcceptRule = { ...RULE, requesters: ['level:ship', 'level:build'] };
    expect(decide({ origin: 'other' }, [team])).toEqual({ refused: 'non-owner' });
    expect(decide({ origin: null }, [team])).toEqual({ refused: 'origin-unknown' });
  });
  it('levelOrigin and originLevel round-trip; other origins have no level', () => {
    for (const l of ['ship', 'build', 'propose'] as const) expect(originLevel(levelOrigin(l))).toBe(l);
    expect(originLevel('owner')).toBeNull();
    expect(originLevel(null)).toBeNull();
  });

  it('isCalendarDate refuses a date that does not exist', () => {
    expect(isCalendarDate('2027-02-28')).toBe(true);
    expect(isCalendarDate('2027-02-30')).toBe(false);
    expect(isCalendarDate('27-02-01')).toBe(false);
  });

  it('acceptedViaLine is fixed words and a 12-hex commit', () => {
    expect(acceptedViaLine('rule', { index: 2, commit: 'a'.repeat(40) })).toBe(
      `accepted by standing rule 2 (policy.autoAccept[2]) at control commit ${'a'.repeat(12)}`,
    );
    expect(acceptedViaLine('tracker')).toBe('accepted on the tracker by a forge-verified person allowed to accept');
  });
});

describe('AU-1 brief.accepted event data', () => {
  const base = {
    briefId: '00000000-0000-4000-8000-000000000001',
    version: 1,
    sha256: 'b'.repeat(64),
    acceptorId: 1001,
  };
  const schema = LOG_EVENTS['brief.accepted'];
  it('today’s row (no via) still parses', () => {
    const r = schema.safeParse(base);
    expect(r.success).toBe(true);
  });
  it('via rule needs the rule; the rule needs via rule', () => {
    expect(schema.safeParse({ ...base, via: 'rule', rule: { index: 0, commit: 'c'.repeat(40) } }).success).toBe(true);
    expect(schema.safeParse({ ...base, via: 'rule' }).success).toBe(false);
    expect(schema.safeParse({ ...base, via: 'tracker', rule: { index: 0, commit: 'c'.repeat(40) } }).success).toBe(
      false,
    );
    expect(schema.safeParse({ ...base, via: 'tracker' }).success).toBe(true);
  });
});

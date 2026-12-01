// inv-75: with no active owner of `.factory/**`, nothing auto-merges (delivery invariant 1).
// Fake clock on both sides of 8 weeks; an empty CODEOWNERS; the rule only adds a blocker.

import { describe, expect, it } from 'vitest';
import {
  applyNoOwner,
  factoryOwners,
  NO_OWNER_BLOCKER,
  ownerNotice,
  ownerStatus,
  ownersOf,
  parseCodeowners,
} from './no-owner.js';
import type { AutoMergeReport, OwnerActivityFact } from './proposed-contract.js';
import { rng } from './testing/fixtures.js';
import { DAY_MS } from './time.js';

const OWNER = '00000000-0000-4000-8000-000000000001';
const OTHER = '00000000-0000-4000-8000-000000000002';
const now = new Date('2026-12-16T12:00:00Z');
const ago = (ms: number): Date => new Date(now.getTime() - ms);
const EIGHT_WEEKS = 56 * DAY_MS;

describe('CODEOWNERS: who is named for .factory/**', () => {
  it('last match wins; comments and blank lines are skipped', () => {
    const rules = parseCodeowners(
      [
        '# owners',
        '*       @dev-team/all',
        '',
        '/.factory/ @Alice @acme/factory-owners # inline',
        '.factory/models.yaml @bob',
      ].join('\n'),
    );
    expect(ownersOf(rules, 'src/a.ts')).toEqual(['@dev-team/all']);
    expect(ownersOf(rules, '.factory/factory.yaml')).toEqual(['@Alice', '@acme/factory-owners']);
    expect(ownersOf(rules, '.factory/models.yaml')).toEqual(['@bob']);
  });

  it('owners must cover every .factory path: one named only for a single file is not an owner', () => {
    const rules = parseCodeowners('/.factory/ @alice @carol\n.factory/models.yaml @bob @alice\n');
    expect(factoryOwners(rules)).toEqual({ users: ['@alice'], teams: [], emails: [] });
    const narrow = parseCodeowners('.factory/models.yaml @bob\n');
    expect(factoryOwners(narrow)).toEqual({ users: [], teams: [], emails: [] });
  });

  it('teams and e-mails are returned apart, for the caller to resolve to persons', () => {
    const rules = parseCodeowners('.factory/** @acme/owners ops@example.com @dave\n');
    expect(factoryOwners(rules)).toEqual({ users: ['@dave'], teams: ['@acme/owners'], emails: ['ops@example.com'] });
  });

  it('a file that names nobody, a pattern with no owners, or a broken line names nobody', () => {
    expect(factoryOwners(parseCodeowners(''))).toEqual({ users: [], teams: [], emails: [] });
    expect(factoryOwners(parseCodeowners('.factory/ @alice\n.factory/\n'))).toEqual({
      users: [],
      teams: [],
      emails: [],
    });
    expect(factoryOwners(parseCodeowners('.factory/ @al!ce\n'))).toEqual({ users: [], teams: [], emails: [] });
    expect(factoryOwners(parseCodeowners('!.factory/ @alice\n'))).toEqual({ users: [], teams: [], emails: [] });
  });

  it('refuses paths outside .factory/ and an empty path list', () => {
    expect(() => factoryOwners([], [])).toThrow(RangeError);
    expect(() => factoryOwners([], ['src/x'])).toThrow(RangeError);
  });
});

describe('the rule, on a fake clock', () => {
  const act = (at: Date, person = OWNER, kind: OwnerActivityFact['kind'] = 'merge'): OwnerActivityFact => ({
    person,
    kind,
    at,
  });

  it('an empty CODEOWNERS: no-owner, whatever anyone did', () => {
    expect(ownerStatus({ owners: [], activity: [act(ago(DAY_MS))], now })).toEqual({
      noOwner: true,
      reason: 'nobody-named',
      lastActivityAt: null,
    });
  });

  it('both sides of 8 weeks: exactly 8 weeks is active, one millisecond more is not', () => {
    expect(ownerStatus({ owners: [OWNER], activity: [act(ago(EIGHT_WEEKS))], now }).noOwner).toBe(false);
    expect(ownerStatus({ owners: [OWNER], activity: [act(ago(EIGHT_WEEKS + 1))], now })).toMatchObject({
      noOwner: true,
      reason: 'inactive',
    });
    expect(
      ownerStatus({ owners: [OWNER], activity: [act(ago(EIGHT_WEEKS + 1), OWNER, 'brief-accept')], now }).noOwner,
    ).toBe(true);
    expect(ownerStatus({ owners: [OWNER], activity: [act(ago(DAY_MS), OWNER, 'brief-accept')], now }).noOwner).toBe(
      false,
    );
  });

  it("someone else's merge keeps nobody active; a future-dated act is ignored", () => {
    expect(ownerStatus({ owners: [OWNER], activity: [act(ago(DAY_MS), OTHER)], now }).noOwner).toBe(true);
    expect(ownerStatus({ owners: [OWNER], activity: [act(new Date(now.getTime() + DAY_MS))], now }).noOwner).toBe(true);
    expect(ownerStatus({ owners: [OWNER], activity: [], now })).toEqual({
      noOwner: true,
      reason: 'inactive',
      lastActivityAt: null,
    });
  });

  it("eight silent weeks, then an owner's merge lifts it (scenario (by) shape)", () => {
    const silent = ownerStatus({ owners: [OWNER], activity: [act(ago(60 * DAY_MS))], now });
    const report: AutoMergeReport = { would: true, blockers: [] };
    expect(applyNoOwner(report, silent)).toEqual({ would: false, blockers: [NO_OWNER_BLOCKER] });
    const back = ownerStatus({ owners: [OWNER], activity: [act(ago(60 * DAY_MS)), act(now)], now });
    expect(back.noOwner).toBe(false);
    expect(applyNoOwner(report, back)).toBe(report);
    expect(ownerNotice(null, silent)).toBe('absent');
    expect(ownerNotice(silent, silent)).toBeNull();
    expect(ownerNotice(silent, back)).toBe('returned');
    expect(ownerNotice(back, back)).toBeNull();
  });

  it('only narrows: never removes a blocker, never sets would, adds no-owner once (random reports)', () => {
    const r = rng(75);
    const codes = ['no-auto-merge-tier', 'path-outside', 'non-member', 'no-owner', 'coverage-red'];
    for (let i = 0; i < 500; i++) {
      const blockers = codes.filter(() => r() < 0.4);
      const report: AutoMergeReport = { would: blockers.length === 0 && r() < 0.8, blockers };
      const status = ownerStatus({
        owners: r() < 0.2 ? [] : [OWNER],
        activity: [act(ago(Math.floor(r() * 2 * EIGHT_WEEKS)))],
        now,
      });
      const out = applyNoOwner(report, status);
      for (const b of report.blockers) expect(out.blockers).toContain(b);
      if (!report.would) expect(out.would).toBe(false);
      if (status.noOwner) {
        expect(out.would).toBe(false);
        expect(out.blockers.filter((b) => b === NO_OWNER_BLOCKER)).toHaveLength(1);
      } else {
        expect(out).toEqual(report);
      }
    }
  });
});

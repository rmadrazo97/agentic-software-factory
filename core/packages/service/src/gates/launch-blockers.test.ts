// V8-6: the v0.8 auto-merge blockers, pure (inv-71's merge half, inv-75's report half). Each only
// adds: no blocker is removed and `would` is never set by them (property-tested on random reports).
import { AUTO_MERGE_BLOCKERS, type AutoMergeBlocker, type OwnerStatus } from '@asf/api';
import { describe, expect, it } from 'vitest';
import type { AutoMergeReport, People } from '../context.js';
import { addBlockers, belowShip, isGated, itemBlockers, withNoOwner } from './launch-blockers.js';

const ACTIVE: OwnerStatus = { noOwner: false, reason: null, lastActivityAt: new Date('2026-11-01T00:00:00Z') };
const ABSENT: OwnerStatus = { noOwner: true, reason: 'inactive', lastActivityAt: null };
const YES: AutoMergeReport = { would: true, blockers: [] };

function people(answer: Awaited<ReturnType<People['stepStart']>> | 'throw'): Pick<{ people: People }, 'people'> {
  return {
    people: {
      levelOf: async () => ({ kind: 'non-member' }),
      authorize: async () => ({ ok: false, rule: 'level-unreadable' }),
      stepStart: async () => {
        if (answer === 'throw') throw new Error('forge down');
        return answer;
      },
    } as People,
  };
}

/** A seeded stream (mulberry32): random reports that are the same on every run. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

function randomReport(r: () => number): AutoMergeReport {
  const blockers = AUTO_MERGE_BLOCKERS.filter(() => r() < 0.2);
  return { would: blockers.length === 0, blockers };
}

describe('inv-71 (merge half): a gated item’s fix never auto-merges', () => {
  it('the gate, read the stricter way', () => {
    expect(isGated({ gated: true, trackerId: '1' })).toBe(true);
    expect(isGated({ gated: true })).toBe(true);
    expect(isGated({ gated: false, trackerId: '1' })).toBe(false);
    // A tracker item whose flag the store did not report: gated (it can only add the blocker).
    expect(isGated({ trackerId: '17' })).toBe(true);
    // An ASF-n item from before v0.8: not gated.
    expect(isGated({})).toBe(false);
    expect(isGated({ trackerId: null })).toBe(false);
  });

  it('non-member is in every report of a gated item, whoever accepted the brief', async () => {
    const r = rng(71);
    for (let i = 0; i < 300; i += 1) {
      const report = randomReport(r);
      const ship = people({ go: true, level: 'ship' });
      const out = addBlockers(report, await itemBlockers(ship, { gated: true, trackerId: '9', requester: 'p-1' }));
      expect(out.blockers).toContain('non-member');
      expect(out.would).toBe(false);
    }
  });
});

describe('below-ship: the accountable person must hold Ship now', () => {
  it('Ship adds nothing; Build, a refusal, an unreadable level or a throw add it', async () => {
    const item = { requester: 'p-1' };
    expect(await belowShip(people({ go: true, level: 'ship' }), item)).toBe(false);
    expect(await belowShip(people({ go: true, level: 'build' }), item)).toBe(true);
    expect(await belowShip(people({ go: false, why: 'level-unreadable' }), item)).toBe(true);
    expect(await belowShip(people('throw'), item)).toBe(true);
  });

  it('an item with no accountable person (the owner’s v0.7 path, an event item) adds nothing here', async () => {
    expect(await belowShip(people('throw'), {})).toBe(false);
    expect(await belowShip(people('throw'), { requester: null })).toBe(false);
  });
});

describe('inv-75 (report half): no owner, no auto-merge', () => {
  it('no owner adds no-owner and clears would; an owner changes nothing', () => {
    expect(withNoOwner(YES, ABSENT)).toEqual({ would: false, blockers: ['no-owner'] });
    expect(withNoOwner(YES, { noOwner: true, reason: 'nobody-named', lastActivityAt: null }).blockers).toEqual([
      'no-owner',
    ]);
    expect(withNoOwner(YES, ACTIVE)).toEqual(YES);
  });

  it('only adds, keeps api order, and never sets would (500 random reports)', () => {
    const r = rng(75);
    for (let i = 0; i < 500; i += 1) {
      const report = randomReport(r);
      const add: AutoMergeBlocker[] = AUTO_MERGE_BLOCKERS.filter(() => r() < 0.1);
      const out = withNoOwner(addBlockers(report, add), r() < 0.5 ? ABSENT : ACTIVE);
      for (const b of report.blockers) expect(out.blockers).toContain(b);
      for (const b of add) expect(out.blockers).toContain(b);
      expect(out.blockers).toEqual(AUTO_MERGE_BLOCKERS.filter((b) => out.blockers.includes(b)));
      expect(out.would).toBe(out.blockers.length === 0);
      if (!report.would) expect(out.would).toBe(false);
    }
  });

  it('a "no" with no reason stays "no" (data-unavailable), as joinReports reads it', () => {
    expect(addBlockers({ would: false, blockers: [] }, [])).toEqual({ would: false, blockers: ['data-unavailable'] });
  });
});

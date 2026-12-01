import type { EffectiveConfig } from '@asf/api';
import type { Pr } from '@asf/seams';
import { describe, expect, it } from 'vitest';
import {
  assignLaneSlots,
  assignSlots,
  countsInLane,
  itemKeyOf,
  type LaneBranch,
  LaneUnreadable,
  laneMax,
} from './slots.js';
import { SLOT_STATUS_MAX_LENGTH, slotStatus } from './templates.js';
import { effectiveConfig, OTHER_ID, OWNER } from './testing/fixture.js';

const APP_BOT = 900001;

function pr(n: number, over: Partial<Pr> = {}): Pr {
  return {
    number: n,
    title: `pr ${n}`,
    headRef: `session/ASF-${n}`,
    headSha: n.toString(16).padStart(40, '0'),
    baseSha: 'b'.repeat(40),
    state: 'open',
    draft: false,
    authorId: OWNER.id,
    files: [],
    additions: 1,
    deletions: 0,
    mergeable: true,
    ...over,
  };
}

function branchesOf(prs: Pr[], authorId: number | null = OWNER.id): Map<string, LaneBranch> {
  return new Map(prs.map((p) => [p.headRef, { sha: p.headSha, authorId }]));
}

function slots(prs: Pr[], max: number) {
  return assignSlots(prs, OWNER.id, max, branchesOf(prs)).map((s) => [s.pr.number, s.slot, s.ahead]);
}

describe('inv-19: the slot function (v0.2 §3.2)', () => {
  const cases: { name: string; prs: Pr[]; max: number; want: (string | number)[][] }[] = [
    { name: 'empty lane', prs: [], max: 2, want: [] },
    {
      name: 'three ready, lane 2: the third waits',
      prs: [pr(3), pr(1), pr(2)],
      max: 2,
      want: [
        [1, 'held', 0],
        [2, 'held', 0],
        [3, 'waiting', 1],
      ],
    },
    {
      name: 'lane 0 (no attended lane): every one waits',
      prs: [pr(1), pr(2)],
      max: 0,
      want: [
        [1, 'waiting', 1],
        [2, 'waiting', 2],
      ],
    },
    {
      name: 'a draft never counts and never takes a slot',
      prs: [pr(1, { draft: true }), pr(2), pr(3), pr(4)],
      max: 2,
      want: [
        [2, 'held', 0],
        [3, 'held', 0],
        [4, 'waiting', 1],
      ],
    },
    {
      name: 'closed and merged pull requests leave the count',
      prs: [pr(1, { state: 'merged' }), pr(2, { state: 'closed' }), pr(3), pr(4)],
      max: 1,
      want: [
        [3, 'held', 0],
        [4, 'waiting', 1],
      ],
    },
    {
      name: "another person's and the App's pull requests do not count",
      prs: [pr(1, { authorId: OTHER_ID }), pr(2, { authorId: APP_BOT, headRef: 'factory/ASF-2-r' }), pr(3)],
      max: 1,
      want: [[3, 'held', 0]],
    },
    {
      name: "an owner pull request on a factory/** branch is the App's surface, not the lane's",
      prs: [pr(1, { headRef: 'factory/ASF-1-x' }), pr(2)],
      max: 1,
      want: [[2, 'held', 0]],
    },
    {
      name: 'an owner pull request with no item holds a slot (§12 call 7)',
      prs: [pr(1, { headRef: 'fix-typo' }), pr(2)],
      max: 1,
      want: [
        [1, 'held', 0],
        [2, 'waiting', 1],
      ],
    },
    {
      name: 'a low-numbered pull request made ready displaces a later one (§12 call 3)',
      prs: [pr(5), pr(7), pr(2)],
      max: 2,
      want: [
        [2, 'held', 0],
        [5, 'held', 0],
        [7, 'waiting', 1],
      ],
    },
  ];
  for (const c of cases) it(c.name, () => expect(slots(c.prs, c.max)).toEqual(c.want));

  it('a pull request with a bad head or a duplicate number makes the whole lane unreadable', () => {
    expect(() => slots([pr(1, { headSha: 'nope' })], 2)).toThrow(LaneUnreadable);
    expect(() => slots([pr(1), pr(1)], 2)).toThrow(LaneUnreadable);
  });

  it('countsInLane is the author and state rule', () => {
    expect(countsInLane(pr(1), OWNER.id)).toBe(true);
    expect(countsInLane(pr(1, { draft: true }), OWNER.id)).toBe(false);
    expect(countsInLane(pr(1, { authorId: OTHER_ID }), OWNER.id)).toBe(false);
  });
});

describe('item key of a lane pull request (§3.1)', () => {
  it('maps only session/<key> confirmed in the repo at the same SHA', () => {
    const p = pr(7);
    expect(itemKeyOf(p, branchesOf([p]), OWNER.id)).toBe('ASF-7');
    // A fork head: no branch of that name in the app's repo.
    expect(itemKeyOf(p, new Map(), OWNER.id)).toBeNull();
    // The repo branch is at another commit.
    expect(itemKeyOf(p, new Map([[p.headRef, { sha: 'e'.repeat(40), authorId: OWNER.id }]]), OWNER.id)).toBeNull();
    for (const headRef of ['session/ASF-7/x', 'session/asf-7', 'session/', 'feature/ASF-7']) {
      const q = pr(7, { headRef });
      expect(itemKeyOf(q, branchesOf([q]), OWNER.id)).toBeNull();
    }
  });

  it('review m4: a head another person pushed (or an unknown pusher) maps to no item, so it gets no step', () => {
    const p = pr(7);
    expect(itemKeyOf(p, branchesOf([p], OTHER_ID), OWNER.id)).toBeNull();
    expect(itemKeyOf(p, branchesOf([p], null), OWNER.id)).toBeNull();
    const [s] = assignSlots([p], OWNER.id, 2, branchesOf([p], OTHER_ID));
    expect(s).toMatchObject({ itemKey: null, slot: 'held' });
  });
});

describe('review m3: the lane number binds the whole lane, across apps', () => {
  it('orders by app, then number; the first max hold a slot; ahead is the place in the whole queue', () => {
    const a = [pr(5), pr(2)];
    const b = [pr(1, { headRef: 'session/ASF-1' }), pr(3, { headRef: 'session/ASF-3' })];
    const lanes = assignLaneSlots(
      [
        { app: 'a-app', open: a, branches: branchesOf(a) },
        { app: 'b-app', open: b, branches: branchesOf(b) },
      ],
      OWNER.id,
      3,
    );
    const view = (app: string) => (lanes.get(app) ?? []).map((s) => [s.pr.number, s.slot, s.ahead]);
    expect(view('a-app')).toEqual([
      [2, 'held', 0],
      [5, 'held', 0],
    ]);
    expect(view('b-app')).toEqual([
      [1, 'held', 0],
      [3, 'waiting', 1],
    ]);
  });
});

describe('review m6: a head branch needsYou cannot name holds no slot', () => {
  it('is not counted in the lane', () => {
    expect(countsInLane(pr(1, { headRef: 'bad..name' }), OWNER.id)).toBe(false);
    expect(slots([pr(1, { headRef: 'bad..name' }), pr(2)], 1)).toEqual([[2, 'held', 0]]);
  });
});

describe('lane number', () => {
  const base = effectiveConfig({ owner: 'o', name: 'r' }, 2);
  it('is the smaller of the lane number and the ceiling', () => {
    expect(laneMax(base)).toBe(2);
    expect(laneMax({ ...base, attended: { maxOpenPRs: 9 } })).toBe(3);
  });
  it('is 0 with no attended lane', () => {
    expect(laneMax({ ...base, attended: null })).toBe(0);
  });
  it('fails closed on a number that is not a count', () => {
    for (const n of [-1, 1.5, Number.NaN]) {
      const c: EffectiveConfig = { ...base, attended: { maxOpenPRs: n } };
      expect(() => laneMax(c)).toThrow(LaneUnreadable);
    }
  });
});

describe('inv-15 (extended): slot status templates are fixed text and numbers', () => {
  it('snapshot', () => {
    expect([
      slotStatus({ slot: 'held', ahead: 0 }, 2),
      slotStatus({ slot: 'waiting', ahead: 1 }, 2),
      slotStatus({ slot: 'waiting', ahead: 3 }, 0),
    ]).toMatchInlineSnapshot(`
      [
        {
          "context": "factory/review-slot",
          "description": "in review",
          "state": "success",
        },
        {
          "context": "factory/review-slot",
          "description": "waiting for a review slot, 1 ahead (lane number 2)",
          "state": "pending",
        },
        {
          "context": "factory/review-slot",
          "description": "waiting: no session lane number in .factory/factory.yaml",
          "state": "pending",
        },
      ]
    `);
  });
  it('stays within the forge limit for any count', () => {
    for (const n of [0, 1, 99, 1e9, -5, Number.NaN, Number.MAX_SAFE_INTEGER]) {
      const s = slotStatus({ slot: 'waiting', ahead: n }, n);
      expect(s.description.length).toBeLessThanOrEqual(SLOT_STATUS_MAX_LENGTH);
      expect(s.description).toMatch(/^[a-z0-9 ,.():/-]+$/i);
    }
  });
});

// v0.8 (V8-13): `kill --app`, `replay`, the digest's new fields and the tracker link of `request`
// on the CLI door. Acceptance: one catalogue; no output names a person or holds an item title.
import { type ActionOutput, ApiError, DigestViewSchema, ReplayViewSchema } from '@asf/api';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { renderDigest } from './render-digest.js';
import { NO_OWNER_LINES, renderReplay } from './render-launch.js';
import { makeTestEnv, type TestEnv } from './testing/env.js';

let t: TestEnv;
beforeEach(async () => {
  t = await makeTestEnv();
});
afterEach(async () => {
  await t.cleanup();
});

const RUN_ID = '0b0d7a52-1111-4222-8333-444455556666';
const SET_ID = 'a'.repeat(64);
const PR = 'https://github.com/acme/shop/pull/41';

type Digest = ActionOutput<'digest'>;
type Replay = ActionOutput<'replay'>;

function digest(over: Partial<Digest> = {}): Digest {
  return {
    window: {
      week: '2026-W49',
      start: '2026-11-30T00:00:00.000Z',
      end: '2026-12-07T00:00:00.000Z',
      weeks: 1,
      countsOnly: false,
      early: false,
    },
    heartbeat: [{ n: 1, label: 'changes released', value: 5, count: 5, note: 'merged, not released' }],
    needsYou: [],
    needsYouMore: 0,
    limitFailures: [],
    refusals: [],
    unverified: 0,
    export: { on: true, backlog: 0, oldestAgeSeconds: null },
    ...over,
  };
}

const HEARTBEATS: NonNullable<Digest['heartbeats']> = [
  {
    app: 'shop',
    week: '2026-W49',
    rows: [
      {
        n: 1,
        label: 'Changes released',
        state: 'no-release-data',
        unit: 'changes',
        value: null,
        count: 0,
        totals: null,
        window: 'week',
        before: null,
        notes: [],
      },
      {
        n: 3,
        label: 'Change fail rate',
        state: 'value',
        unit: 'percent',
        value: 8,
        count: 25,
        totals: { numerator: 2, denominator: 25 },
        window: '4 weeks',
        before: 10,
        notes: ['reverts and hotfixes, plus reopened items'],
      },
      {
        n: 6,
        label: 'Model cost per accepted change',
        state: 'value',
        unit: 'usd',
        value: 1.5,
        count: 4,
        totals: { numerator: 6, denominator: 4 },
        window: 'week',
        before: null,
        notes: ['at list price, not a bill'],
      },
      {
        n: 8,
        label: 'Health-gate trips',
        state: 'not-measured',
        unit: 'trips',
        value: null,
        count: 0,
        totals: null,
        window: 'week',
        before: null,
        notes: [],
      },
    ],
    miss: [{ n: 3, lever: 'maxOpenPRs' }],
  },
];

const LAUNCH: Partial<Digest> = {
  heartbeats: HEARTBEATS,
  noOwner: { reason: 'inactive' },
  valueNote: { app: 'shop', week: 12, governing: 'cannot tell', prUrl: PR },
  operatorSessions: [
    {
      account: 'operator-read',
      service: 'sshd',
      openedAt: '2026-12-01T10:00:00.000Z',
      closedAt: '2026-12-01T10:30:00.000Z',
      minutes: 30,
      unreadable: false,
    },
    {
      account: 'operator-write',
      service: 'sudo',
      openedAt: '2026-12-02T08:00:00.000Z',
      closedAt: null,
      minutes: null,
      unreadable: false,
    },
    {
      account: null,
      service: null,
      openedAt: '2026-12-03T09:00:00.000Z',
      closedAt: null,
      minutes: null,
      unreadable: true,
    },
  ],
};

function replay(over: Partial<Replay> = {}): Replay {
  return {
    phase: 'scored',
    setId: SET_ID,
    runner: 'next',
    incumbent: 'pinned',
    fixedAt: '2026-12-01T09:00:00.000Z',
    items: 12,
    runs: 72,
    graded: 72,
    worstCaseUsd: 144,
    advisory: false,
    tooFewItems: false,
    excluded: [
      { reason: 'private', count: 2 },
      { reason: 'no-test-command', count: 1 },
    ],
    waiting: null,
    ended: null,
    table: {
      setId: SET_ID,
      runner: 'next',
      incumbent: 'pinned',
      itemsCompared: 11,
      columns: {
        next: {
          itemsPassed3of3: 9,
          usdPerPassedRun: 0.84,
          usdOnFailedItems: 3.1,
          highestPassedRunUsd: 1.9,
          infraFailures: 1,
        },
        pinned: {
          itemsPassed3of3: 10,
          usdPerPassedRun: 1.12,
          usdOnFailedItems: 2,
          highestPassedRunUsd: 2.4,
          infraFailures: 0,
        },
      },
      regressions: ['GH-14'],
      incomplete: ['GH-9'],
      worstCaseUsd: 144,
      advisory: false,
      bound: 'No regressions in 10 items still allows about 1 in 4.',
      recommendation: 'read-regressions',
    },
    ...over,
  };
}

/** Text no CLI output may hold: a person (login, name, mention, opaque ID) or an item title. */
const FORBIDDEN = [/SECRET/, /@[a-z]/i, /\blogin\b/i, /person:/, /“/];

function clean(out: string): void {
  for (const f of FORBIDDEN) expect(out, String(f)).not.toMatch(f);
}

describe('kill --app (v0.8 3.1, inv-83)', () => {
  it('sends {app} and says the app is stopped; other apps run on', async () => {
    t.server.on('kill', () => ({ cancelled: [{ key: 'GH-3', runId: RUN_ID }], paused: false, killedLiveStep: true }));
    expect(await t.run('kill', '--app', 'shop')).toBe(0);
    expect(t.server.callsOf('kill')[0]?.body).toEqual({ app: 'shop' });
    expect(t.server.callsOf('kill')[0]?.door).toBe('cli');
    const out = t.stdout();
    expect(out).toContain('App shop killed');
    expect(out).toContain('other apps run on');
    expect(out).toContain(`Cancelled GH-3 (run ${RUN_ID}).`);
    expect(out).toContain('The live step was ended.');
    expect(out).not.toContain('paused');
  });

  it('takes exactly one target; a bad app name calls nothing', async () => {
    for (const args of [
      ['kill', 'GH-1', '--app', 'shop'],
      ['kill', '--app', 'shop', '--all'],
      ['kill', 'GH-1', '--app', 'shop', '--all'],
      ['kill', '--app', 'bad name!'],
      ['kill', '--app'],
    ]) {
      expect(await t.run(...args), args.join(' ')).toBe(2);
    }
    expect(t.server.callsOf('kill')).toHaveLength(0);
  });
});

describe('replay (v0.8 3.6, inv-80)', () => {
  it('prints the worst case first, the set, and the scored table; keys and counts only', async () => {
    t.server.on('replay', () => replay());
    expect(await t.run('replay', '--runner', 'next')).toBe(0);
    expect(t.server.callsOf('replay')[0]?.body).toEqual({ runner: 'next' });
    expect(t.server.callsOf('replay')[0]?.door).toBe('cli');
    const out = t.stdout();
    expect(out.split('\n')[0]).toBe('Worst case: $144.00 (every run at its runner’s dollar limit)');
    expect(out).toContain(`Replay next vs pinned: scored. Set ${SET_ID}, fixed 2026-12-01 09:00 UTC.`);
    expect(out).toContain('12 items, 72 of 72 runs graded. Publishes nothing.');
    expect(out).toContain('left out: private 2, no-test-command 1');
    expect(out).toContain('Table (11 items compared)');
    expect(out).toMatch(/next\s+9\s+\$0\.84\s+\$3\.10\s+\$1\.90\s+1/);
    expect(out).toMatch(/pinned\s+10\s+\$1\.12\s+\$2\.00\s+\$2\.40\s+0/);
    expect(out).toContain('regressions: GH-14');
    expect(out).toContain('incomplete: GH-9');
    expect(out).toContain('No regressions in 10 items still allows about 1 in 4.');
    expect(out).toContain('recommendation: read each regression before deciding');
    clean(out);
  });

  it('a planned set: the worst case first, then what it waits for; no table yet', async () => {
    t.server.on('replay', () =>
      replay({ phase: 'planned', graded: 0, table: null, waiting: 'live-work', advisory: true, tooFewItems: true }),
    );
    expect(await t.run('replay', '--runner', 'next')).toBe(0);
    const out = t.stdout();
    expect(out.split('\n')[0]).toContain('Worst case: $144.00');
    expect(out).toContain('0 of 72 runs graded');
    expect(out).toContain('waiting: live work goes first');
    expect(out).toContain('too few items for a verdict');
    expect(out).not.toContain('Table');
  });

  it('an ended set names why', async () => {
    t.server.on('replay', () => replay({ phase: 'ended', ended: 'killed', table: null, graded: 10 }));
    expect(await t.run('replay', '--runner', 'next')).toBe(0);
    expect(t.stdout()).toContain('ended early: killed');
  });

  it('--set and --json pass through; the JSON is the view', async () => {
    t.server.on('replay', () => replay());
    expect(await t.run('replay', '--runner', 'next', '--set', SET_ID.toUpperCase(), '--json')).toBe(0);
    expect(t.server.callsOf('replay')[0]?.body).toEqual({ runner: 'next', set: SET_ID });
    expect(ReplayViewSchema.parse(JSON.parse(t.stdout()))).toEqual(replay());
  });

  it('a bad runner or set id calls nothing', async () => {
    expect(await t.run('replay', '--runner', 'Next!')).toBe(2);
    expect(await t.run('replay', '--runner', 'next', '--set', 'abc')).toBe(2);
    expect(await t.run('replay')).toBe(2);
    expect(t.server.callsOf('replay')).toHaveLength(0);
  });

  it('a refusal for the level names what is needed', async () => {
    t.server.on('replay', () => {
      throw new ApiError('forbidden', 'replay needs the Ship level.', 'level');
    });
    expect(await t.run('replay', '--runner', 'next')).toBe(1);
    expect(t.stderr()).toContain('forbidden/level');
    expect(t.stderr()).toContain('levels.ship');
  });

  it('the view refuses a title or person field; the renderer reads only its own fields', () => {
    expect(ReplayViewSchema.safeParse({ ...replay(), title: 'SECRET-TITLE' }).success).toBe(false);
    expect(ReplayViewSchema.safeParse({ ...replay(), requester: 'SECRET-LOGIN' }).success).toBe(false);
    const planted = {
      ...replay(),
      title: 'SECRET-TITLE',
      requester: 'SECRET-LOGIN',
      table: { ...replay().table, titles: ['SECRET-TITLE'], reviewer: 'SECRET-LOGIN' },
    } as unknown as Replay;
    clean(renderReplay(planted));
  });
});

describe('the digest’s v0.8 fields', () => {
  it('the fixture is a valid strict view', () => {
    expect(DigestViewSchema.safeParse(digest(LAUNCH)).success).toBe(true);
  });

  it('per-app heartbeats replace v0.4’s block; each number with its count; the miss line', async () => {
    t.server.on('digest', () => digest(LAUNCH));
    expect(await t.run('digest')).toBe(0);
    const out = t.stdout();
    expect(out).toContain('Heartbeat 2026-W49: shop');
    expect(out).toContain('  1. Changes released: no release data');
    expect(out).toContain(
      '  3. Change fail rate: 8.0% (2 of 25 changes, 4 weeks; before 10.0%) [reverts and hotfixes, plus reopened items]',
    );
    expect(out).toContain(
      '  6. Model cost per accepted change: $1.50 ($6.00 over 4 accepted changes) [at list price, not a bill]',
    );
    expect(out).toContain('  8. Health-gate trips: not measured');
    expect(out).toContain('Miss: Change fail rate worse than before for two windows. Lever: lower maxOpenPRs');
    // v0.4's one block is not printed beside the new ones.
    expect(out).not.toContain('changes released');
    clean(out);
  });

  it('the no-owner line, the value note and one line per host session', async () => {
    t.server.on('digest', () => digest(LAUNCH));
    expect(await t.run('digest')).toBe(0);
    const out = t.stdout();
    expect(out).toContain(NO_OWNER_LINES.inactive);
    expect(out).toContain(`Value, week 12 of shop: cannot tell. Read the note: ${PR}`);
    expect(out).toContain('Host sessions (3)');
    expect(out).toContain('operator-read via sshd: opened 2026-12-01 10:00 UTC, closed 2026-12-01 10:30 UTC, 30 min');
    expect(out).toContain('operator-write via sudo: opened 2026-12-02 08:00 UTC, still open');
    expect(out).toContain('unreadable hook report at 2026-12-03 09:00 UTC');
  });

  it('nobody named, no sessions, no app to show', () => {
    const out = renderDigest(digest({ heartbeats: [], noOwner: { reason: 'nobody-named' }, operatorSessions: [] }));
    expect(out).toContain('no app to show');
    expect(out).toContain(NO_OWNER_LINES['nobody-named']);
    expect(out).toContain('Host sessions: none');
  });

  it('an older service’s answer (no v0.8 fields) prints as before', () => {
    const out = renderDigest(digest());
    expect(out).toMatch(/1 {2}changes released/);
    expect(out).not.toContain('Host sessions');
    expect(out).not.toContain('No owner');
  });

  it('a person or title field is refused by the view and never read by the renderer', () => {
    const withLogin = {
      ...digest(LAUNCH),
      operatorSessions: [{ ...LAUNCH.operatorSessions?.[0], login: 'SECRET-LOGIN' }],
    };
    expect(DigestViewSchema.safeParse(withLogin).success).toBe(false);
    const withTitle = { ...digest(LAUNCH), valueNote: { ...LAUNCH.valueNote, title: 'SECRET-TITLE' } };
    expect(DigestViewSchema.safeParse(withTitle).success).toBe(false);
    const planted = {
      ...digest(LAUNCH),
      heartbeats: HEARTBEATS.map((b) => ({
        ...b,
        owner: 'SECRET-LOGIN',
        rows: b.rows.map((r) => ({ ...r, by: 'SECRET' })),
      })),
      noOwner: { reason: 'inactive', lastOwner: 'SECRET-LOGIN' },
      valueNote: { ...LAUNCH.valueNote, title: 'SECRET-TITLE' },
      operatorSessions: LAUNCH.operatorSessions?.map((s) => ({ ...s, login: 'SECRET-LOGIN', host: 'SECRET' })),
    } as unknown as Digest;
    clean(renderDigest(planted));
  });
});

describe('request (v0.8 3.2): the tracker link, never a title', () => {
  it('prints the key and the tracker item’s link', async () => {
    t.server.on('request', () => ({
      key: 'GH-41',
      state: 'created',
      url: 'https://github.com/acme/tracker/issues/41',
    }));
    expect(await t.run('request', '--app', 'my-app', 'Add a flag')).toBe(0);
    const out = t.stdout();
    expect(out).toContain('GH-41 created for my-app');
    expect(out).toContain('Tracker: https://github.com/acme/tracker/issues/41');
  });
});

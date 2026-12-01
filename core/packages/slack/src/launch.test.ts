// v0.8 (V8-13): `kill --app`, `replay`, the digest's new fields and the tracker link of `request`
// on the Slack door. Acceptance: one catalogue; no post names a person or holds an item title.
import { type ActionOutput, type DigestView, DigestViewSchema, ReplayViewSchema } from '@asf/api';
import { beforeEach, describe, expect, it } from 'vitest';
import { parseCommand } from './commands.js';
import { type Door, startDoor } from './door.js';
import { NO_OWNER_TEXT } from './launch.js';
import * as t from './templates.js';
import { FakeSlack, ownerMessage, PIN } from './testing/fake-slack.js';
import { digestView, RUN_ID, rawLogger } from './testing/fixtures.js';
import { createStubApi, type StubApi } from './testing/stub-api.js';

const SET_ID = 'b'.repeat(64);
const PR = 'https://github.com/acme/shop/pull/41';
const GH_TOKEN = `ghp_${'A1b2C3d4'.repeat(5)}`;

type Replay = ActionOutput<'replay'>;

const HEARTBEATS: NonNullable<DigestView['heartbeats']> = [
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
        n: 4,
        label: 'Review wait, median',
        state: 'counts-only',
        unit: 'hours',
        value: null,
        count: 3,
        totals: null,
        window: '4 weeks',
        before: null,
        notes: [],
      },
    ],
    miss: [{ n: 4, lever: 'mergeTiers.autoMerge' }],
  },
];

const LAUNCH: Partial<DigestView> = {
  heartbeats: HEARTBEATS,
  noOwner: { reason: 'nobody-named' },
  valueNote: { app: 'shop', week: 12, governing: 'better', prUrl: PR },
  operatorSessions: [
    {
      account: 'operator-read',
      service: 'sshd',
      openedAt: '2026-12-01T10:00:00.000Z',
      closedAt: '2026-12-01T10:30:00.000Z',
      minutes: 30,
      unreadable: false,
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
    excluded: [{ reason: 'private', count: 2 }],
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
      incomplete: [],
      worstCaseUsd: 144,
      advisory: false,
      bound: 'No regressions in 10 items still allows about 1 in 4.',
      recommendation: 'read-regressions',
    },
    ...over,
  };
}

/** Text no post may hold: a person (login, name, mention, opaque ID) or an item title. */
const FORBIDDEN = [/SECRET/, /<@/, /<!/, /\blogin\b/i, /person:/, /“/];

function clean(post: string): void {
  for (const f of FORBIDDEN) expect(post, String(f)).not.toMatch(f);
}

describe('commands', () => {
  it('kill --app <name> and --app=<name>; anything else around --app is help', () => {
    expect(parseCommand('kill --app shop')).toEqual({ kind: 'kill', target: { app: 'shop' } });
    expect(parseCommand('kill --app=shop')).toEqual({ kind: 'kill', target: { app: 'shop' } });
    for (const text of ['kill --app', 'kill --app bad!name', 'kill ASF-1 --app shop', 'kill --app shop --all']) {
      expect(parseCommand(text), text).toEqual({ kind: 'help', problem: 'bad-app' });
    }
    expect(parseCommand('kill --all')).toEqual({ kind: 'kill', target: { all: true } });
    expect(parseCommand('kill asf-3')).toEqual({ kind: 'kill', target: { key: 'ASF-3' } });
  });

  it('replay <name>, --runner <name>, --set <id>, in either order and with =', () => {
    expect(parseCommand('replay next')).toEqual({ kind: 'replay', runner: 'next', set: null });
    expect(parseCommand('replay --runner next')).toEqual({ kind: 'replay', runner: 'next', set: null });
    expect(parseCommand(`replay --set ${SET_ID.toUpperCase()} --runner=next`)).toEqual({
      kind: 'replay',
      runner: 'next',
      set: SET_ID,
    });
    for (const text of [
      'replay',
      'replay --runner',
      'replay --runner Next!',
      'replay --runner next --set abc',
      'replay --runner next --runner other',
      'replay --runner next --all',
      `replay --set ${SET_ID}`,
    ]) {
      expect(parseCommand(text), text).toEqual({ kind: 'help', problem: 'bad-arguments' });
    }
  });

  it('help names kill --app and replay', () => {
    expect(t.HELP).toContain('`kill --app <name>`');
    expect(t.HELP).toContain('`replay --runner <name>`');
  });
});

describe('the door', () => {
  let slack: FakeSlack;
  let stub: StubApi;
  let door: Door;

  beforeEach(async () => {
    slack = new FakeSlack();
    stub = createStubApi();
    door = await startDoor({ port: slack, api: stub.client(), pin: PIN, logger: rawLogger() });
    expect(door.dmChannelId).not.toBe('');
  });

  it('kill --app calls kill {app} once and posts the app line', async () => {
    stub.on('kill', () => ({ cancelled: [{ key: 'GH-3', runId: RUN_ID }], paused: false, killedLiveStep: true }));
    await slack.deliver(ownerMessage('kill --app shop'));
    expect(stub.calls.map((c) => [c.name, c.body, c.door])).toEqual([['kill', { app: 'shop' }, 'slack']]);
    expect(slack.posts).toEqual([
      'Killed app shop: no run of it is claimed; other apps run on · cancelled GH-3 · live step ended',
    ]);
  });

  it('replay posts the worst case first, then the table; with --set it asks for that set', async () => {
    stub.on('replay', () => replay());
    await slack.deliver(ownerMessage(`replay --runner next --set ${SET_ID}`));
    expect(stub.calls.map((c) => [c.name, c.body])).toEqual([['replay', { runner: 'next', set: SET_ID }]]);
    const post = slack.posts[0] ?? '';
    expect(post.split('\n')[0]).toBe('Worst case $144.00 (every run at its runner’s dollar limit).');
    expect(post).toContain('Replay next vs pinned: scored · 12 items · 72 of 72 runs graded · publishes nothing');
    expect(post).toContain('Left out: private 2');
    expect(post).toContain(
      '• next · passed 3/3 9 · $0.84 per passed run · $3.10 on failed items · highest passed run $1.90 · infra 1',
    );
    expect(post).toContain('Regressions: GH-14');
    expect(post).toContain('No regressions in 10 items still allows about 1 in 4.');
    expect(post).toContain('Recommendation: read each regression before deciding.');
    clean(post);
  });

  it('a planned replay waits behind live work', async () => {
    stub.on('replay', () => replay({ phase: 'planned', graded: 0, table: null, waiting: 'live-work' }));
    await slack.deliver(ownerMessage('replay next'));
    expect(stub.calls[0]?.body).toEqual({ runner: 'next' });
    expect(slack.posts[0]).toContain('Waiting: live work goes first.');
    expect(slack.posts[0]).not.toContain('Table');
  });

  it('request posts the tracker link with the key, never a title', async () => {
    stub.on('request', () => ({ key: 'GH-41', state: 'created', url: 'https://github.com/acme/tracker/issues/41' }));
    await slack.deliver(ownerMessage('request --app my-app Add a flag'));
    expect(slack.posts[0]).toBe(
      'GH-41 created; triage started. I will post the brief summary here when it is ready. <https://github.com/acme/tracker/issues/41|GH-41 in the tracker>',
    );
  });

  it('digest posts the v0.8 lines', async () => {
    stub.on('digest', () => digestView(LAUNCH));
    await slack.deliver(ownerMessage('digest'));
    const post = slack.posts[0] ?? '';
    expect(post).toContain('Heartbeat 2026-W49, shop:');
    expect(post).toContain('No owner:');
    expect(post).toContain('Host sessions (1):');
    clean(post);
  });
});

describe('the digest’s v0.8 fields (inv-74, inv-75, inv-84)', () => {
  it('the fixture is a valid strict view', () => {
    expect(DigestViewSchema.safeParse(digestView(LAUNCH)).success).toBe(true);
  });

  it('per-app blocks replace v0.4’s; every number with its count; the miss line', () => {
    const post = t.digest(digestView(LAUNCH));
    expect(post).toContain('Heartbeat 2026-W49, shop:');
    expect(post).toContain('• 1. Changes released: no release data');
    expect(post).toContain(
      '• 3. Change fail rate: 8.0% · 2 of 25 changes · 4 weeks · before 10.0% · reverts and hotfixes, plus reopened items',
    );
    expect(post).toContain('• 4. Review wait, median: counts only · 3 pull requests · 4 weeks');
    expect(post).toContain(
      '• Miss: Review wait worse than before for two windows. Lever: `mergeTiers.autoMerge` smaller',
    );
    expect(post).not.toContain('changes released:');
  });

  it('the no-owner line, the value note with its link, one line per host session', () => {
    const post = t.digest(digestView(LAUNCH));
    expect(post).toContain(NO_OWNER_TEXT['nobody-named']);
    expect(post).toContain(`Value, week 12 of shop: better · <${PR}|the note>`);
    expect(post).toContain('Host sessions (1):');
    expect(post).toContain(
      '• operator-read via sshd · opened 2026-12-01 10:00 UTC · closed 2026-12-01 10:30 UTC · 30 min',
    );
  });

  it('the Monday post carries them too', () => {
    const post = t.weeklyDigest(digestView({ ...LAUNCH, noOwner: { reason: 'inactive' }, operatorSessions: [] }));
    expect(post).toContain(NO_OWNER_TEXT.inactive);
    expect(post).toContain('Host sessions: none');
  });

  it('an older service’s answer posts as before', () => {
    const post = t.digest(digestView());
    expect(post).toContain('Heartbeat:');
    expect(post).not.toContain('Host sessions');
    expect(post).not.toContain('No owner');
  });

  it('labels are masked and escaped; a person or title field is never read', () => {
    const hostile = {
      ...digestView(LAUNCH),
      heartbeats: HEARTBEATS.map((b) => ({
        ...b,
        owner: 'SECRET-LOGIN',
        rows: b.rows.map((r) => ({ ...r, label: `<!channel> ${GH_TOKEN}`, by: 'SECRET' })),
      })),
      noOwner: { reason: 'inactive', lastOwner: 'SECRET-LOGIN' },
      valueNote: { ...LAUNCH.valueNote, title: 'SECRET-TITLE' },
      operatorSessions: LAUNCH.operatorSessions?.map((s) => ({ ...s, login: 'SECRET-LOGIN', host: 'SECRET' })),
    } as unknown as DigestView;
    const post = t.digest(hostile);
    clean(post);
    expect(post).not.toContain(GH_TOKEN);
    expect(post).toContain('&lt;!channel&gt;');
  });
});

describe('replay and kill templates', () => {
  it('a title or person field is refused by the view and never read by the template', () => {
    expect(ReplayViewSchema.safeParse({ ...replay(), title: 'SECRET-TITLE' }).success).toBe(false);
    const planted = {
      ...replay(),
      title: 'SECRET-TITLE',
      table: { ...replay().table, reviewer: 'SECRET-LOGIN', bound: `<@U123> ${GH_TOKEN}` },
    } as unknown as Replay;
    const post = t.replayed(planted);
    clean(post);
    expect(post).not.toContain(GH_TOKEN);
  });

  it('an ended replay says why', () => {
    expect(t.replayed(replay({ phase: 'ended', ended: 'inputs-expired', table: null }))).toContain(
      'Ended early: inputs-expired.',
    );
  });

  it('kill --app with nothing running', () => {
    expect(t.killed({ cancelled: [], paused: false, killedLiveStep: false }, { app: 'shop' })).toBe(
      'Killed app shop: no run of it is claimed; other apps run on · no active run',
    );
  });
});

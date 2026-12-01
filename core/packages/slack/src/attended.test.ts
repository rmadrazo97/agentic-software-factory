// v0.2 (attended lane) on the Slack door: the session rows' templates hold only allowed fields
// (key, state, counts, verdict code, the capped title, links), and the notifier posts nothing for
// a `session-review` row or a slot change ("pull, not push", §3.4; scenario y).
import type { ActionOutput, NeedsYouRow, OpenItemRow } from '@asf/api';
import { beforeEach, describe, expect, it } from 'vitest';
import { type Door, startDoor } from './door.js';
import { createNotifier, type Notifier } from './notifier.js';
import * as t from './templates.js';
import { DM, FakeSlack, ownerMessage, PIN } from './testing/fake-slack.js';
import {
  configView,
  factoryStatus,
  itemStatus,
  memoryLogger,
  needsYou,
  RUN_ID,
  rawLogger,
  SESSION_HEAD,
  sessionPrRow,
  sessionReviewRow,
} from './testing/fixtures.js';
import { createStubApi, type StubApi } from './testing/stub-api.js';

const PR7 = 'https://github.com/owner/my-app/pull/7';
const BRIEF7 = `${PR7}#issuecomment-1`;

describe('session templates (v0.2)', () => {
  it('a waiting session pull request: its place in the queue, no secret field', () => {
    const r = sessionPrRow({
      branch: 'session/SECRET-branch',
      states: ['waiting_slot'],
      slot: { ahead: 2, max: 2 },
      sharedFiles: [{ path: 'SECRET/path.ts', prNumbers: [12] }],
    });
    const s = t.needsYouRow(r);
    expect(s).toBe(
      `Session PR ASF-2 my-app · waiting for a review slot (2 ahead, lane of 2) · shares 1 file with other PRs · “My own change” · <${PR7}|PR #7>`,
    );
    expect(s).not.toContain('SECRET');
  });

  it('a slotted session pull request with its review brief: verdict and link only', () => {
    const s = t.needsYouRow(
      sessionPrRow({
        branch: 'session/SECRET-branch',
        states: ['in_review'],
        sharedFiles: [],
        slot: { ahead: 0, max: 2 },
        reviewBrief: { verdict: 'pass', url: BRIEF7 },
      }),
    );
    expect(s).toBe(
      `Session PR ASF-2 my-app · in_review, review slot held · review brief pass · “My own change” · <${PR7}|PR #7> · <${BRIEF7}|brief>`,
    );
    expect(s).not.toContain('SECRET');
  });

  it('no attended lane: the row says there is no lane number', () => {
    expect(t.needsYouRow(sessionPrRow({ states: ['waiting_slot'], slot: { ahead: 1, max: 0 }, sharedFiles: [] }))).toBe(
      `Session PR ASF-2 my-app · waiting: no session lane number · “My own change” · <${PR7}|PR #7>`,
    );
  });

  it('the reviewer row: key, app, verdict, title, links; never the head SHA or the branch', () => {
    const s = t.needsYouRow(sessionReviewRow({ branch: 'session/SECRET-branch' }));
    expect(s).toBe(
      `Session review ASF-2 my-app · review brief concerns · “My own change” · <${PR7}|PR #7> · <${BRIEF7}|brief>`,
    );
    expect(s).not.toContain('SECRET');
    expect(s).not.toContain(SESSION_HEAD);
  });

  it('a hostile title and link on a session row are masked, capped and escaped', () => {
    const s = t.needsYouRow(
      sessionReviewRow({
        title: '<!channel> xoxb-123456789-abcdef',
        reviewBrief: { verdict: 'fail', url: 'javascript:alert(1)' },
      }),
    );
    expect(s).not.toContain('<!channel>');
    expect(s).not.toContain('xoxb-');
    expect(s).not.toContain('javascript');
  });

  it('needs-you: lane counts after the rows', () => {
    const s = t.needsYou(
      needsYou([sessionReviewRow()], {
        sessionLane: [
          { app: 'my-app', max: 2, held: 2, waiting: 1 },
          { app: 'other', max: 0, held: 0, waiting: 3 },
        ],
      }),
    );
    expect(s).toBe(
      [
        'Needs you (1):',
        `• Session review ASF-2 my-app · review brief concerns · “My own change” · <${PR7}|PR #7> · <${BRIEF7}|brief>`,
        'Session lane my-app: 2 of 2 review slots held · 1 waiting',
        'Session lane other: no lane number, nothing is reviewed · 3 waiting',
      ].join('\n'),
    );
  });

  it('item status names a run handed over from a session head, and nothing else new', () => {
    const s = t.itemStatus(
      itemStatus({
        item: { key: 'ASF-4', state: 'running', runState: 'running' },
        run: {
          id: RUN_ID,
          state: 'running',
          waitKind: null,
          reason: null,
          branch: 'factory/ASF-4-0b0d7a52',
          prNumber: null,
          prUrl: null,
          tier: null,
          fixSteps: 0,
          turns: 1,
          harnessVersion: '2.1.0',
          modelId: 'm',
          createdAt: '2026-11-30T10:00:00.000Z',
          elapsedMs: 5_000,
          startFrom: 'session-head',
          headSha: SESSION_HEAD,
        },
      }),
    );
    expect(s).toContain('run running · from your session PR head · elapsed 5s');
    expect(s).not.toContain(SESSION_HEAD);
  });
});

describe('notifier (v0.2): pull, not push', () => {
  let stub: StubApi;
  let posts: string[];
  let notifier: Notifier;
  let rows: NeedsYouRow[];
  let items: OpenItemRow[];
  let over: Partial<ActionOutput<'needsYou'>>;

  beforeEach(() => {
    stub = createStubApi();
    posts = [];
    rows = [];
    items = [];
    over = {};
    stub.on('needsYou', () => needsYou(rows, over));
    stub.on('status', () => factoryStatus({ items }));
    notifier = createNotifier({
      api: stub.client(),
      post: async (p) => {
        posts.push(p);
        return true;
      },
      logger: memoryLogger(),
    });
  });

  async function tick(): Promise<string[]> {
    await notifier.tick();
    return posts.splice(0, posts.length);
  }

  it('a session-review row appearing or clearing posts nothing', async () => {
    await tick();
    rows = [sessionReviewRow()];
    expect(await tick()).toEqual([]);
    rows = [];
    expect(await tick()).toEqual([]);
  });

  it('a session pull request entering and leaving waiting_slot, moving up, or getting its brief posts nothing', async () => {
    rows = [sessionPrRow({ states: ['in_review'], slot: { ahead: 0, max: 2 } })];
    await tick();
    const steps: NeedsYouRow[][] = [
      [sessionPrRow({ states: ['waiting_slot'], slot: { ahead: 2, max: 2 } })],
      [sessionPrRow({ states: ['waiting_slot'], slot: { ahead: 1, max: 2 } })],
      [sessionPrRow({ states: ['in_review'], slot: { ahead: 0, max: 2 } }), sessionReviewRow()],
      [
        sessionPrRow({
          states: ['in_review'],
          slot: { ahead: 0, max: 2 },
          reviewBrief: { verdict: 'pass', url: BRIEF7 },
        }),
        sessionReviewRow({ reviewBrief: { verdict: 'pass', url: BRIEF7 } }),
      ],
      [sessionPrRow({ states: ['waiting_slot'], slot: { ahead: 1, max: 1 } })],
    ];
    for (const next of steps) {
      rows = next;
      over = { sessionLane: [{ app: 'my-app', max: 2, held: 1, waiting: 1 }] };
      expect(await tick()).toEqual([]);
    }
  });

  it('a new session pull request is still posted once, as in v0.1, and its clearing too', async () => {
    await tick();
    rows = [sessionPrRow({ states: ['waiting_slot'], slot: { ahead: 1, max: 2 } }), sessionReviewRow()];
    const added = await tick();
    expect(added).toHaveLength(1);
    expect(added[0]).toContain('Needs you: Session PR ASF-2 my-app');
    rows = [];
    expect(await tick()).toEqual(['Cleared: session PR #7 on my-app.']);
  });

  it('the forge not answering keeps session rows and posts nothing', async () => {
    rows = [sessionPrRow(), sessionReviewRow()];
    await tick();
    rows = [];
    over = { forgeUnavailable: true, sessionLane: [] };
    expect(await tick()).toEqual([]);
  });
});

describe('door (scenario y): needs-you shows the waiting row on request', () => {
  let slack: FakeSlack;
  let stub: StubApi;
  let door: Door;

  beforeEach(async () => {
    slack = new FakeSlack();
    stub = createStubApi();
    stub.on('config', () => configView());
    stub.on('needsYou', () =>
      needsYou([sessionPrRow({ states: ['waiting_slot'], slot: { ahead: 1, max: 2 }, sharedFiles: [] })], {
        sessionLane: [{ app: 'my-app', max: 2, held: 2, waiting: 1 }],
      }),
    );
    door = await startDoor({ port: slack, api: stub.client(), pin: PIN, logger: rawLogger() });
    expect(door.dmChannelId).toBe(DM);
  });

  it('replies with the row and the lane counts', async () => {
    await slack.deliver(ownerMessage('needs-you'));
    expect(slack.posts).toEqual([
      [
        'Needs you (1):',
        `• Session PR ASF-2 my-app · waiting for a review slot (1 ahead, lane of 2) · “My own change” · <${PR7}|PR #7>`,
        'Session lane my-app: 2 of 2 review slots held · 1 waiting',
      ].join('\n'),
    ]);
  });
});

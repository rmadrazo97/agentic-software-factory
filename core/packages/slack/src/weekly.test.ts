// v0.4 §3.2 (scenario aq, invariant 36): the Monday post. The door claims the week that just
// ended with `digest { week, claimPost: true }` from Monday 08:00 local and posts only on
// `claimed`, so a restart of the door or of the service posts nothing twice.
import { ApiError } from '@asf/api';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { startDoor } from './door.js';
import * as t from './templates.js';
import { FakeSlack, PIN } from './testing/fake-slack.js';
import { digestView, rawLogger } from './testing/fixtures.js';
import { createStubApi, type StubApi } from './testing/stub-api.js';
import { createWeeklyDigest, lastEndedWeek, postableFrom, type WeeklyDigest } from './weekly.js';

const GH_TOKEN = `ghp_${'A1b2C3d4'.repeat(5)}`;

let savedTz: string | undefined;
beforeEach(() => {
  savedTz = process.env.TZ;
});
afterEach(() => {
  if (savedTz === undefined) delete process.env.TZ;
  else process.env.TZ = savedTz;
});

describe('which week, and from when', () => {
  it('the week that just ended is the last UTC ISO week before now', () => {
    expect(lastEndedWeek(new Date('2026-12-07T00:00:00.000Z'))).toBe('2026-W49');
    expect(lastEndedWeek(new Date('2026-12-06T23:59:59.999Z'))).toBe('2026-W48');
    expect(lastEndedWeek(new Date('2027-01-04T09:00:00.000Z'))).toBe('2026-W53');
  });

  const cases: [string, string][] = [
    ['UTC', '2026-12-07T08:00:00.000Z'],
    ['America/New_York', '2026-12-07T13:00:00.000Z'],
    ['Pacific/Honolulu', '2026-12-07T18:00:00.000Z'],
    ['Europe/Berlin', '2026-12-07T07:00:00.000Z'],
    // East of UTC+8, 08:00 local comes before the week has ended in UTC: the end wins.
    ['Asia/Tokyo', '2026-12-07T00:00:00.000Z'],
  ];
  for (const [tz, at] of cases) {
    it(`${tz}: from Monday 08:00 local, never before the week ends`, () => {
      process.env.TZ = tz;
      expect(postableFrom('2026-W49').toISOString()).toBe(at);
    });
  }
});

describe('the Monday post', () => {
  let slack: FakeSlack;
  let stub: StubApi;
  let log: ReturnType<typeof rawLogger>;
  let now: Date;
  /** The service's `digest.posted` rows, kept across door restarts like the run log. */
  let postedWeeks: Set<string>;

  beforeEach(() => {
    process.env.TZ = 'Europe/Berlin';
    slack = new FakeSlack();
    stub = createStubApi();
    log = rawLogger();
    now = new Date('2026-12-07T06:59:00.000Z'); // Monday 07:59 in Berlin
    postedWeeks = new Set();
    stub.on('digest', (i) => {
      const view = digestView({ window: { ...digestView().window, week: i.week ?? '2026-W50' } });
      if (i.claimPost !== true) return view;
      const claimed = !postedWeeks.has(i.week ?? '');
      postedWeeks.add(i.week ?? '');
      return { ...view, claimed };
    });
  });

  async function weeklyDoor(): Promise<WeeklyDigest> {
    const door = await startDoor({ port: slack, api: stub.client(), pin: PIN, logger: log });
    return createWeeklyDigest({ api: stub.client(), post: door.postOnce, logger: log, now: () => now });
  }

  it('waits until Monday 08:00 local, then claims the week that ended and posts it once', async () => {
    const w = await weeklyDoor();
    expect(await w.tick()).toEqual({ kind: 'waiting', week: '2026-W49' });
    expect(stub.calls).toEqual([]);

    now = new Date('2026-12-07T07:00:00.000Z');
    expect(await w.tick()).toEqual({ kind: 'posted', week: '2026-W49' });
    expect(stub.calls).toEqual([{ name: 'digest', body: { week: '2026-W49', claimPost: true }, door: 'slack' }]);
    expect(slack.take()).toEqual([t.weeklyDigest(digestView())]);

    // The rest of the week: no call, no post.
    for (const at of ['2026-12-07T07:05:00.000Z', '2026-12-10T12:00:00.000Z', '2026-12-13T22:59:00.000Z']) {
      now = new Date(at);
      expect((await w.tick()).kind).toBe('done');
    }
    expect(stub.calls).toHaveLength(1);
    expect(slack.take()).toEqual([]);

    // The next Monday: the next week.
    now = new Date('2026-12-14T07:00:00.000Z');
    expect(await w.tick()).toEqual({ kind: 'posted', week: '2026-W50' });
    expect(slack.take()).toHaveLength(1);
  });

  it('a restart of the door, then of the service, posts nothing twice', async () => {
    now = new Date('2026-12-07T09:00:00.000Z');
    expect((await (await weeklyDoor()).tick()).kind).toBe('posted');
    // The door restarts: a new process with no memory claims again and is told no.
    const again = await weeklyDoor();
    expect(await again.tick()).toEqual({ kind: 'not-claimed', week: '2026-W49' });
    // The service restarts too (its marker is a run-log row, so it survives); the door restarts once more.
    stub.down = true;
    const third = await weeklyDoor();
    expect(await third.tick()).toEqual({ kind: 'unavailable', week: '2026-W49' });
    stub.down = false;
    expect(await third.tick()).toEqual({ kind: 'not-claimed', week: '2026-W49' });
    expect(slack.history.filter((p) => p.startsWith('Weekly digest'))).toHaveLength(1);
    expect(stub.callsOf('digest').every((c) => (c.body as { claimPost?: boolean }).claimPost === true)).toBe(true);
  });

  it('a post Slack refused is retried from memory and never claimed again', async () => {
    now = new Date('2026-12-08T10:00:00.000Z');
    const w = await weeklyDoor();
    slack.answerNextOnce('not-posted');
    expect(await w.tick()).toEqual({ kind: 'post-failed', week: '2026-W49' });
    expect(slack.take()).toEqual([]);
    expect(await w.tick()).toEqual({ kind: 'posted', week: '2026-W49' });
    expect(slack.take()).toHaveLength(1);
    expect(stub.callsOf('digest')).toHaveLength(1);
  });

  it('review m6: a post that may have reached Slack counts as posted and is never sent again', async () => {
    now = new Date('2026-12-08T10:00:00.000Z');
    const w = await weeklyDoor();
    // Slack took the message, but the answer was lost (a timeout): the door cannot tell.
    slack.answerNextOnce('unknown');
    expect(await w.tick()).toEqual({ kind: 'post-unknown', week: '2026-W49' });
    for (let i = 0; i < 5; i += 1) {
      now = new Date(now.getTime() + 5 * 60_000);
      expect((await w.tick()).kind).toBe('done');
    }
    expect(slack.history.filter((p) => p.startsWith('Weekly digest'))).toHaveLength(1);
    expect(stub.callsOf('digest')).toHaveLength(1);
    expect(log.lines.some((l) => l.includes('may not have been posted'))).toBe(true);
  });

  it('a service that does not answer is asked again on the next tick', async () => {
    now = new Date('2026-12-08T10:00:00.000Z');
    const w = await weeklyDoor();
    stub.down = true;
    expect(await w.tick()).toEqual({ kind: 'unavailable', week: '2026-W49' });
    stub.down = false;
    expect(await w.tick()).toEqual({ kind: 'posted', week: '2026-W49' });
  });

  it('a refusal is logged by code and not retried that week', async () => {
    stub.on('digest', () => {
      throw new ApiError('refused', 'the digest is not built yet', 'not-built');
    });
    now = new Date('2026-12-08T10:00:00.000Z');
    const w = await weeklyDoor();
    expect(await w.tick()).toEqual({ kind: 'refused', week: '2026-W49', code: 'refused' });
    expect((await w.tick()).kind).toBe('done');
    expect(stub.callsOf('digest')).toHaveLength(1);
    expect(slack.take()).toEqual([]);
    expect(log.lines).toContain('info weekly digest 2026-W49 refused (refused: not-built)');
  });

  it('the post holds no title, text or token and is masked again by the door (inv-36)', async () => {
    stub.on('digest', (i) => ({
      ...digestView(),
      limitFailures: [{ key: 'ASF-9', app: 'my-app', branch: `asf/${GH_TOKEN}` }],
      ...(i.claimPost ? { claimed: true } : {}),
    }));
    now = new Date('2026-12-08T10:00:00.000Z');
    const w = await weeklyDoor();
    expect((await w.tick()).kind).toBe('posted');
    const [post] = slack.take();
    expect(post).not.toContain(GH_TOKEN);
    expect(post).not.toMatch(/“|title/i);
    expect(log.lines.join('\n')).not.toContain(GH_TOKEN);
  });

  it('start checks on its own timer; stop ends it', async () => {
    now = new Date('2026-12-08T10:00:00.000Z');
    const door = await startDoor({ port: slack, api: stub.client(), pin: PIN, logger: log });
    const w = createWeeklyDigest({
      api: stub.client(),
      post: door.postOnce,
      logger: log,
      now: () => now,
      intervalMs: 5,
    });
    w.start();
    for (let i = 0; i < 100 && slack.posts.length === 0; i += 1) await new Promise((r) => setTimeout(r, 5));
    w.stop();
    expect(slack.take()).toHaveLength(1);
    expect(stub.callsOf('digest')).toHaveLength(1);
  });
});

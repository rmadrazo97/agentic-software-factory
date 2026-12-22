// AU-1 (plan-autonomy §3, §4; issue #20): standing accept rules and accept from the tracker, on
// fakes and the real store. Absent switches change nothing; every §4.3 exclusion has its own test;
// only the configured owner's account or a team member allowed to accept (Build, Ship) acts on the
// issue (never a Propose member, a non-member, a bot or the App); team members' items are matched by
// the level the people registry gives them, and Propose items are never auto-accepted; the
// accept is recorded with `via` and the rule's index and commit, and the review brief shows it.
import {
  type AutoAcceptRule,
  type Brief,
  type BriefBody,
  type DraftBrief,
  type EffectiveConfig,
  levelAtLeast,
  type PersonLevel,
  type Repo,
  type Store,
  type TrackerAcceptSignal,
  type WorkItem,
} from '@asf/api';
import { TrackerError } from '@asf/seams';
import { FakeForge, FakeTracker, fakeRepo } from '@asf/seams/fakes';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Caller, People } from '../context.js';
import { routedTracker } from '../items/app-trackers.js';
import { createFollowUp } from '../items/follow-up.js';
import { pollOrigin, pollTrackerItems } from '../items/poll.js';
import { privateTracker } from '../items/privacy.js';
import { renderReviewComment } from '../review/render.js';
import {
  acceptedForAutoMerge,
  acceptRefusalReply,
  acceptReplyRef,
  allowedSignal,
  announcedAtOf,
  autoAcceptRuleFor,
  REFUSED_LOOK_MAX_MS,
  REFUSED_LOOK_MS,
  REFUSED_READS_PER_TICK,
  REPLY_TRIES,
  refusedLookInterval,
  requestOriginOf,
  serviceAcceptOf,
  serviceAcceptOfRow,
  standingAccepts,
  TRACKER_ACCEPT_POLL_MS,
  trackerAcceptFor,
} from './auto-accept.js';
import { intakeModule } from './index.js';
import { requestOriginFor } from './request.js';
import {
  caller,
  effectiveConfig,
  freshDatabase,
  hasDatabase,
  makeCtx,
  OWNER,
  RecordingHttp,
  SHA_C,
  type TestCtx,
  type TestDb,
} from './testing/harness.js';
import { triageNext } from './triage.js';

const BRIEF: DraftBrief = {
  route: 'direct',
  title: 'Add a --json flag to export',
  intent: 'The export command prints JSON when --json is given.',
  acceptance: ['`export --json` prints valid JSON'],
  questions: [],
};
const RULE: AutoAcceptRule = { app: 'my-app', routes: ['direct'], requesters: ['owner'], expires: '2027-01-01' };
const NOW = new Date('2026-11-30T09:00:00Z');

function withPolicy(config: EffectiveConfig, more: Partial<EffectiveConfig['policy']>): EffectiveConfig {
  return { ...config, policy: { ...config.policy, ...more } };
}

// ---- pure: the service's reading of an item and its brief ----

type RuleItem = Parameters<typeof autoAcceptRuleFor>[0]['item'];
const ownerItem: RuleItem = {
  app: 'my-app',
  requestOrigin: 'owner',
  origin: 'person',
  eventKind: null,
  gated: false,
  raise: null,
  parentId: null,
};
const raise = (over: Partial<NonNullable<WorkItem['raise']>> = {}): NonNullable<WorkItem['raise']> => ({
  raisedBy: 'core:implementer',
  raisedRunId: '00000000-0000-4000-8000-000000000001',
  private: false,
  evidence: 'checked',
  occurrences: 1,
  closeReason: null,
  closedAt: null,
  regressionOf: null,
  ...over,
});

describe('AU-1 autoAcceptRuleFor (pure, the §4.3 exclusions as the service reads them)', () => {
  const repo = fakeRepo();
  const base = effectiveConfig({ 'my-app': repo, quiet: repo }, ['quiet']);
  const config = withPolicy(base, { autoAccept: [RULE, { ...RULE, app: 'quiet' }] });
  const decide = (item: Partial<RuleItem> = {}, body: Partial<BriefBody> = {}, c: EffectiveConfig | null = config) =>
    autoAcceptRuleFor({
      brief: { body: { ...BRIEF, ...body } } as Pick<Brief, 'body'>,
      item: { ...ownerItem, ...item },
      config: c,
      now: NOW,
    });

  it('the owner’s direct brief in scope is accepted by rule 0', () => {
    expect(decide()).toMatchObject({ index: 0 });
  });
  it('absent switch: no rules, nothing accepted (today’s behaviour)', () => {
    expect(decide({}, {}, base)).toEqual({ refused: 'no-rules' });
    expect(decide({}, {}, null)).toEqual({ refused: 'no-rules' });
  });
  it('exclusion: onboarding', () => {
    expect(decide({}, { route: 'onboard' })).toEqual({ refused: 'onboarding' });
  });
  it('exclusion: program, and a Program child (a parent that is not a follow-up)', () => {
    expect(decide({}, { route: 'program' })).toEqual({ refused: 'program' });
    expect(decide({ parentId: '00000000-0000-4000-8000-0000000000aa' })).toEqual({ refused: 'program-child' });
  });
  it('exclusion: a private raised item', () => {
    const c = withPolicy(base, { autoAccept: [{ ...RULE, requesters: ['raised'] }] });
    expect(decide({ requestOrigin: null, origin: 'agent', raise: raise({ private: true }) }, {}, c)).toEqual({
      refused: 'private',
    });
    expect(decide({ requestOrigin: null, origin: 'agent', raise: raise() }, {}, c)).toMatchObject({ index: 0 });
  });
  it('GH-121 spec 2 exclusion: a brief with network sources waits for a person', () => {
    const network = {
      sources: [{ url: 'https://git.example.org/upstream/icons.git', pin: '3f9c2a7b8d1e4f60a5b2c9d8e7f6a1b2c3d4e5f6' }],
    };
    expect(decide({}, { network })).toEqual({ refused: 'network' });
    expect(decide({}, {})).toMatchObject({ index: 0 });
  });
  it('V1 plan, item 7 exclusion: an undo waits for a person', () => {
    const undo = {
      kind: 'take-back',
      key: 'GH-1',
      commit: 'a'.repeat(40),
      head: 'b'.repeat(40),
      tree: 'c'.repeat(40),
    } as const;
    expect(decide({}, { undo })).toEqual({ refused: 'undo' });
  });
  it('exclusion: a brief with assumptions', () => {
    expect(decide({}, { assumptions: ['Amounts are in euros.'] })).toEqual({ refused: 'assumptions' });
  });
  it('exclusion: a brief with open questions', () => {
    expect(decide({}, { questions: ['Which format?'] })).toEqual({ refused: 'questions' });
  });
  it('exclusion: an app below level 2 (its policy has no request trigger)', () => {
    expect(decide({ app: 'quiet' })).toEqual({ refused: 'app-level' });
  });
  it('exclusion: a level-1 app (`untested`) takes requests, but no rule accepts its briefs', () => {
    const marked = withPolicy(config, {
      apps: { ...config.policy.apps, 'my-app': { triggers: ['request'], untested: true } },
    });
    expect(decide({}, {}, marked)).toEqual({ refused: 'app-level' });
  });
  it('exclusion: a cross-app item', () => {
    const crossApp = { apps: ['my-app', 'quiet'] } as unknown as BriefBody['crossApp'];
    expect(decide({}, { crossApp })).toEqual({ refused: 'cross-app' });
  });
  it('exclusion: an expired rule', () => {
    const c = withPolicy(base, { autoAccept: [{ ...RULE, expires: '2026-11-30' }] });
    expect(decide({}, {}, c)).toEqual({ refused: 'no-matching-rule' });
  });
  it('exclusion: a non-owner author (a gated poll, an event item, another member, an item from before AU-1)', () => {
    expect(decide({ requestOrigin: 'other' })).toEqual({ refused: 'non-owner' });
    expect(decide({ gated: true, requestOrigin: 'owner' })).toEqual({ refused: 'gated' });
    expect(decide({ eventKind: 'ci-failure' })).toEqual({ refused: 'event' });
    expect(decide({ requestOrigin: null })).toEqual({ refused: 'origin-unknown' });
  });
  it('requestOriginOf: an event or gated item is other; a raise is raised; unknown stays null', () => {
    expect(requestOriginOf({ ...ownerItem, eventKind: 'ci-failure' })).toBe('other');
    expect(requestOriginOf({ ...ownerItem, gated: true })).toBe('other');
    expect(requestOriginOf({ ...ownerItem, requestOrigin: null, origin: 'agent', raise: raise() } as RuleItem)).toBe(
      'raised',
    );
    expect(requestOriginOf({ ...ownerItem, requestOrigin: null })).toBeNull();
  });
});

describe('AU-1 trackerAcceptFor (pure)', () => {
  const config = withPolicy(effectiveConfig({ 'my-app': fakeRepo() }), { acceptFromTracker: true });
  const createdAt = new Date('2026-11-30T09:00:00.700Z');
  const item = { trackerId: '12', gated: false, requesterId: OWNER.id, origin: 'person', eventKind: null, raise: null };
  const owner = { ...OWNER };
  const sig = (over: Partial<TrackerAcceptSignal> = {}): TrackerAcceptSignal => ({
    kind: 'comment',
    actorId: OWNER.id,
    actorLogin: OWNER.login,
    at: new Date('2026-11-30T09:00:00Z'), // whole seconds, as GitHub records it
    ...over,
  });
  const base = () => ({
    brief: { body: BRIEF, createdAt } as Pick<Brief, 'body' | 'createdAt'>,
    item: item as Parameters<typeof trackerAcceptFor>[0]['item'],
    config,
    owner,
  });
  const decide = (
    o: { signals?: TrackerAcceptSignal[]; body?: Partial<BriefBody>; item?: object; c?: EffectiveConfig } = {},
  ) =>
    trackerAcceptFor({
      brief: { body: { ...BRIEF, ...o.body }, createdAt } as Pick<Brief, 'body' | 'createdAt'>,
      item: { ...item, ...o.item } as Parameters<typeof trackerAcceptFor>[0]['item'],
      config: o.c ?? config,
      owner,
      signals: o.signals ?? [sig()],
    });

  it('the owner’s comment or label (ID and login, any case) at or after the draft accepts', () => {
    expect(decide()).toMatchObject({ ok: true });
    expect(decide({ signals: [sig({ kind: 'label', actorLogin: 'OWNER' })] })).toMatchObject({ ok: true });
  });
  it('switch absent: off', () => {
    expect(decide({ c: effectiveConfig({ 'my-app': fakeRepo() }) })).toEqual({ ok: false, refused: 'off' });
  });
  it('a team member allowed to accept (in accepters) accepts by forge ID; anyone else does not', () => {
    const accepters = new Set([3003]);
    const member = sig({ actorId: 3003, actorLogin: 'designer' });
    expect(trackerAcceptFor({ ...base(), signals: [member], accepters })).toMatchObject({ ok: true, signal: member });
    // Not in accepters (a Propose member, a non-member, a level that could not be read): ignored.
    expect(trackerAcceptFor({ ...base(), signals: [sig({ actorId: 4004, actorLogin: 'biz' })], accepters })).toEqual({
      ok: false,
      refused: 'no-owner-signal',
    });
    // R-L: the owner's ID accepts with another login too, flagged for the warning.
    expect(
      trackerAcceptFor({ ...base(), signals: [sig({ actorLogin: 'someone' })], accepters: new Set([OWNER.id]) }),
    ).toMatchObject({ ok: true, loginMismatch: true });
  });
  it('exclusion: a non-owner, a bot or the App never accepts; the login alone never acts', () => {
    for (const s of [
      sig({ actorId: 2002, actorLogin: 'mallory' }),
      sig({ actorId: null, actorLogin: null }),
      sig({ actorId: 2002, actorLogin: OWNER.login }),
    ]) {
      expect(decide({ signals: [s] })).toEqual({ ok: false, refused: 'no-owner-signal' });
    }
  });
  // R-L (owner rename): the forge ID is authoritative; a login that differs is only flagged.
  it('the owner’s forge ID accepts under a renamed login, flagged loginMismatch; the same login is not flagged', () => {
    const renamed = sig({ actorId: OWNER.id, actorLogin: 'renamed-elsewhere' });
    expect(decide({ signals: [renamed] })).toEqual({ ok: true, signal: renamed, loginMismatch: true });
    expect(decide({ signals: [sig({ actorLogin: null })] })).toMatchObject({ ok: true, loginMismatch: true });
    expect(decide()).not.toHaveProperty('loginMismatch');
    expect(decide({ signals: [sig({ actorLogin: 'OWNER' })] })).not.toHaveProperty('loginMismatch');
  });
  it('a signal before the draft was written does not accept it', () => {
    expect(decide({ signals: [sig({ at: new Date('2026-11-30T08:59:59Z') })] })).toEqual({
      ok: false,
      refused: 'no-owner-signal',
    });
  });
  // AU fixes S-L3: with status comments on, the signal must postdate this version's announcement.
  it('status comments on: a signal before this version was announced on the issue does not accept it', () => {
    const announcedAt = new Date('2026-11-30T09:05:00.300Z');
    // Meant for the version the issue showed before (the draft was re-written meanwhile).
    const early = sig({ at: new Date('2026-11-30T09:03:00Z') });
    expect(trackerAcceptFor({ ...base(), signals: [early], announcedAt })).toEqual({
      ok: false,
      refused: 'no-owner-signal',
    });
    const after = sig({ at: new Date('2026-11-30T09:05:00Z') });
    expect(trackerAcceptFor({ ...base(), signals: [early, after], announcedAt })).toMatchObject({
      ok: true,
      signal: after,
    });
  });
  it('status comments on but this version not announced yet: refused, whatever the signals', () => {
    expect(trackerAcceptFor({ ...base(), signals: [sig()], announcedAt: null })).toEqual({
      ok: false,
      refused: 'not-announced',
    });
  });
  it('status comments off (no announcement known): the draft time binds, as before', () => {
    expect(trackerAcceptFor({ ...base(), signals: [sig()] })).toMatchObject({ ok: true });
  });
  it("announcedAtOf reads the version's `picked-up` claim only while status comments are on", async () => {
    const at = new Date('2026-11-30T09:05:00Z');
    const asked: unknown[] = [];
    const port = {
      updateClaimedAt: async (i: unknown) => {
        asked.push(i);
        return at;
      },
    };
    const on = { deploy: { tracker: { updates: 'brief' } } };
    const ctx = (config: object, store: object) =>
      ({ config, store }) as unknown as Parameters<typeof announcedAtOf>[0];
    expect(await announcedAtOf(ctx({}, { trackerUpdates: port }), 'w', 2)).toBeUndefined();
    expect(await announcedAtOf(ctx(on, {}), 'w', 2)).toBeUndefined();
    expect(await announcedAtOf(ctx(on, { trackerUpdates: port }), 'w', 2)).toBe(at);
    expect(asked).toEqual([{ workItemId: 'w', kind: 'picked-up', ref: 'v2' }]);
    const broken = { updateClaimedAt: async () => Promise.reject(new Error('down')) };
    expect(await announcedAtOf(ctx(on, { trackerUpdates: broken }), 'w', 2)).toBeNull();
  });
  it('exclusions: onboarding, program, cross-app, open questions, private, gated, unaccepted raise, event', () => {
    expect(decide({ body: { route: 'onboard' } })).toEqual({ ok: false, refused: 'onboarding' });
    expect(decide({ body: { route: 'program' } })).toEqual({ ok: false, refused: 'program' });
    expect(decide({ body: { crossApp: { apps: ['x'] } as unknown as BriefBody['crossApp'] } })).toEqual({
      ok: false,
      refused: 'cross-app',
    });
    const undo = {
      kind: 'take-back',
      key: 'GH-1',
      commit: 'a'.repeat(40),
      head: 'b'.repeat(40),
      tree: 'c'.repeat(40),
    } as const;
    expect(decide({ body: { undo } })).toEqual({ ok: false, refused: 'undo' });
    expect(decide({ body: { assumptions: ['English only.'] } })).toEqual({ ok: false, refused: 'assumptions' });
    expect(decide({ body: { questions: ['?'] } })).toEqual({ ok: false, refused: 'questions' });
    expect(decide({ item: { gated: true, requesterId: null } })).toEqual({ ok: false, refused: 'unaccepted-gated' });
    expect(decide({ item: { origin: 'agent', requesterId: null, raise: raise() } })).toEqual({
      ok: false,
      refused: 'unaccepted-agent',
    });
    expect(decide({ item: { origin: 'agent', requesterId: OWNER.id, raise: raise({ private: true }) } })).toEqual({
      ok: false,
      refused: 'private',
    });
    expect(decide({ item: { eventKind: 'ci-failure' } })).toEqual({ ok: false, refused: 'event' });
    expect(decide({ item: { trackerId: null } })).toEqual({ ok: false, refused: 'not-tracker-item' });
  });
  // GH-121 spec 2: the issue comment does not show a brief's network sources, so `/accept` there
  // never accepts them, even the owner's.
  it('exclusion: a brief with network sources is never accepted from the tracker, even by the owner', () => {
    const network = {
      sources: [{ url: 'https://git.example.org/upstream/icons.git', pin: '3f9c2a7b8d1e4f60a5b2c9d8e7f6a1b2c3d4e5f6' }],
    };
    expect(decide({ body: { network } })).toEqual({ ok: false, refused: 'network' });
    expect(decide({ body: {} })).toMatchObject({ ok: true });
  });

  // Issue #42: a refused `/accept` from an allowed account gets one reply, for the refusals a person
  // can act on; the signal rule is `trackerAcceptFor`'s own.
  it('allowedSignal: the owner or an accepter, at or after the draft (and its announcement); nobody else', () => {
    const at = (s: string) => new Date(`2026-11-30T${s}Z`);
    const b = { brief: { createdAt }, owner };
    expect(allowedSignal({ ...b, signals: [sig()] })).toEqual(sig());
    expect(allowedSignal({ ...b, signals: [sig({ at: at('08:59:59') })] })).toBeUndefined();
    expect(allowedSignal({ ...b, signals: [sig({ actorId: 2002 })] })).toBeUndefined();
    expect(allowedSignal({ ...b, signals: [sig({ actorId: 2002 })], accepters: new Set([2002]) })).toBeDefined();
    expect(allowedSignal({ ...b, signals: [sig({ actorId: null })] })).toBeUndefined();
    expect(allowedSignal({ ...b, signals: [sig()], announcedAt: at('09:05:00') })).toBeUndefined();
    expect(allowedSignal({ ...b, signals: [sig({ at: at('09:05:00') })], announcedAt: at('09:05:00') })).toBeDefined();
    // Not announced yet (null): the draft's time binds.
    expect(allowedSignal({ ...b, signals: [sig()], announcedAt: null })).toEqual(sig());
  });
  it('acceptRefusalReply: one plain line with the reason and the next step, only where a person can act', () => {
    const k = 'MYAPP-7';
    expect(acceptRefusalReply('questions', k, true)).toBe(
      `This has open questions (read them with \`factory status ${k}\`): the owner or the requester answers them in a comment, then \`/accept\` once the updated plan is posted here.`,
    );
    expect(acceptRefusalReply('questions', k, false)).toBe(
      `This has open questions: read them with \`factory status ${k}\`, then accept it with \`factory accept ${k}\`.`,
    );
    expect(acceptRefusalReply('not-announced', k, true)).toBe(
      `This version of the plan is not posted on this issue yet: accept it with \`factory accept ${k}\`, or \`/accept\` again once it is posted here.`,
    );
    expect(acceptRefusalReply('onboarding', k, true)).toContain(`\`factory accept ${k}\``);
    expect(acceptRefusalReply('program', k, true)).toContain(`\`factory accept ${k}\``);
    expect(acceptRefusalReply('cross-app', k, true)).toContain('one issue per app');
    expect(acceptRefusalReply('network', k, true)).toBe(
      `This plan reads from outside the app (network sources), which this issue does not show: accept it with \`factory accept ${k}\` or on the accept page, which list the sources.`,
    );
    expect(acceptRefusalReply('network', k, false)).toBe(acceptRefusalReply('network', k, true));
    expect(acceptRefusalReply('assumptions', k, true)).toBe(
      `This plan makes assumptions, which this issue does not show: read and accept it with \`factory accept ${k}\`.`,
    );
    for (const r of [
      'questions',
      'not-announced',
      'onboarding',
      'program',
      'cross-app',
      'network',
      'undo',
      'assumptions',
    ] as const) {
      const text = acceptRefusalReply(r, k, true) ?? '';
      expect(text).not.toContain('\n');
      // Never a line the tracker reads as a signal (`parseAcceptSignals` matches the whole text).
      expect(text.trim()).not.toBe('/accept');
    }
    for (const r of ['off', 'not-tracker-item', 'unaccepted-gated', 'unaccepted-agent', 'event', 'private'] as const) {
      expect(acceptRefusalReply(r, k, true)).toBeNull();
    }
    expect(acceptRefusalReply('no-owner-signal', k, true)).toBeNull();
    // Claimed once per brief version and reason, as a reply (`reply-`: never the status start mark).
    expect(acceptReplyRef(2, 'questions')).toBe('reply-accept:v2:questions');
  });
  it('refusedLookInterval: 10 minutes at first, a sixth of the draft’s age later, at most an hour', () => {
    expect(refusedLookInterval(0)).toBe(REFUSED_LOOK_MS);
    expect(refusedLookInterval(30 * 60_000)).toBe(REFUSED_LOOK_MS);
    expect(refusedLookInterval(3 * 3_600_000)).toBe(30 * 60_000);
    expect(refusedLookInterval(48 * 3_600_000)).toBe(REFUSED_LOOK_MAX_MS);
  });
});

// Issue #42 on a stub store (no database): what is never read, the per-tick cap, giving up.
describe('Issue #42: refused-accept replies, forge load and failures (stub store)', () => {
  const ASKED: BriefBody = { ...BRIEF, questions: ['Which format?'] } as BriefBody;
  function setup(items: WorkItem[], c: { comment?: () => Promise<void>; body?: BriefBody } = {}) {
    const brief = (id: string) =>
      ({
        id: `b-${id}`,
        workItemId: id,
        version: 1,
        status: 'draft',
        body: c.body ?? ASKED,
        sha256: 'x',
        createdAt: new Date('2026-11-30T08:59:00Z'),
        expiresAt: new Date('2026-12-30T00:00:00Z'),
        redactedAt: null,
      }) as unknown as Brief;
    const store = {
      listWorkItems: async () => [...items],
      getLatestBrief: async (id: string) => brief(id),
      itemRef: async () => null,
    } as unknown as Store;
    const forge = new FakeForge();
    const t = makeCtx({ store, forge, config: null, controlRepo: fakeRepo() });
    t.state.config = withPolicy(effectiveConfig({ 'my-app': fakeRepo() }), { acceptFromTracker: true });
    const reads: string[] = [];
    const posts: string[] = [];
    const texts: string[] = [];
    t.tracker.acceptSignals = async (key: string) => {
      reads.push(key);
      return [{ kind: 'comment', actorId: OWNER.id, actorLogin: OWNER.login, at: new Date('2026-11-30T09:00:00Z') }];
    };
    t.tracker.comment = async (key: string, text: string) => {
      posts.push(key);
      texts.push(text);
      if (c.comment) await c.comment();
    };
    const look = async () => {
      t.clock.advance(REFUSED_LOOK_MS);
      await standingAccepts(t.ctx);
    };
    return { t, reads, posts, texts, look, cleanup: () => forge.cleanup() };
  }
  const itemOf = (n: number, over: Partial<WorkItem> = {}) =>
    ({
      id: `w${n}`,
      key: `GH-${n}`,
      app: 'my-app',
      state: 'triaged',
      trackerId: String(n),
      gated: false,
      requesterId: OWNER.id,
      requester: null,
      origin: 'person',
      eventKind: null,
      raise: null,
      parentId: null,
      ...over,
    }) as unknown as WorkItem;

  it('a gated item’s issue is never read nor commented on: the refusal is logged once', async () => {
    const s = setup([itemOf(1, { gated: true })]);
    try {
      await s.look();
      await s.look();
      expect(s.reads).toEqual([]);
      expect(s.posts).toEqual([]);
      const lines = s.t.log.lines.filter((l) => l.includes('intake.tracker-accept.refused-no-reply'));
      expect(lines).toHaveLength(1);
      expect(lines[0]).toContain('GH-1');
      expect(lines[0]).toContain('gated');
    } finally {
      await s.cleanup();
    }
  });

  it('GH-121 spec 2: the owner’s /accept on a brief with network sources accepts nothing and gets one reply', async () => {
    const network = {
      sources: [{ url: 'https://git.example.org/upstream/icons.git', pin: '3f9c2a7b8d1e4f60a5b2c9d8e7f6a1b2c3d4e5f6' }],
    };
    const s = setup([itemOf(1)], { body: { ...BRIEF, network } as BriefBody });
    try {
      await s.look();
      await s.look();
      expect(s.posts).toEqual(['GH-1']);
      expect(s.texts[0]).toContain('`factory accept GH-1`');
      expect(s.texts[0]).toContain('accept page');
      const refused = s.t.log.lines.filter((l) => l.includes('intake.tracker-accept.refused'));
      expect(refused).toHaveLength(1);
      expect(refused[0]).toContain('network');
      expect(
        s.t.log.lines.some((l) => l.includes('auto-accept.accepted') || l.includes('tracker-accept.accepted')),
      ).toBe(false);
    } finally {
      await s.cleanup();
    }
  });

  it('at most REFUSED_READS_PER_TICK issues are read per tick; the rest are read on the next', async () => {
    const items = Array.from({ length: REFUSED_READS_PER_TICK + 2 }, (_, i) => itemOf(i + 1));
    const s = setup(items);
    try {
      await s.look();
      expect(s.reads).toHaveLength(REFUSED_READS_PER_TICK);
      expect(s.posts).toHaveLength(REFUSED_READS_PER_TICK);
      await s.look();
      expect(new Set(s.reads).size).toBe(items.length);
      expect(s.posts).toHaveLength(items.length);
      // Replied once each (once per process without the store port): never read again.
      await s.look();
      expect(s.reads).toHaveLength(items.length);
    } finally {
      await s.cleanup();
    }
  });

  it('a lasting post failure (not found) gives up at once: logged once, never read again', async () => {
    const s = setup([itemOf(1)], {
      comment: async () => {
        throw new TrackerError('not-found', 'tracker: no such item');
      },
    });
    try {
      await s.look();
      await s.look();
      expect(s.posts).toEqual(['GH-1']);
      expect(s.reads).toEqual(['GH-1']);
      expect(s.t.log.lines.filter((l) => l.includes('intake.tracker-accept.reply-gave-up'))).toHaveLength(1);
    } finally {
      await s.cleanup();
    }
  });

  it(`a post that keeps failing is tried ${REPLY_TRIES} times, then given up`, async () => {
    const s = setup([itemOf(1)], {
      comment: async () => {
        throw new TrackerError('unavailable', 'tracker: comment');
      },
    });
    try {
      for (let i = 0; i < REPLY_TRIES + 2; i += 1) await s.look();
      expect(s.posts).toHaveLength(REPLY_TRIES);
      expect(s.t.log.lines.filter((l) => l.includes('intake.tracker-accept.reply-failed'))).toHaveLength(
        REPLY_TRIES - 1,
      );
      expect(s.t.log.lines.filter((l) => l.includes('intake.tracker-accept.reply-gave-up'))).toHaveLength(1);
    } finally {
      await s.cleanup();
    }
  });
});

describe('AU-1 origins and the audit line (pure)', () => {
  it('pollOrigin: owner for the owner’s forge ID; a member’s level as the gate read it; else other', () => {
    const member = (level?: 'ship' | 'build' | 'propose') => ({
      gated: false as const,
      requester: 'p',
      ...(level ? { level } : {}),
    });
    const gated = { gated: true as const, reason: 'no-level' as const };
    const user = (forgeId: number) => ({ reason: 'user', forgeId }) as never;
    expect(pollOrigin(user(OWNER.id), member('ship'), OWNER.id)).toBe('owner');
    expect(pollOrigin(user(2002), member('ship'), OWNER.id)).toBe('level:ship');
    expect(pollOrigin(user(2002), member('build'), OWNER.id)).toBe('level:build');
    expect(pollOrigin(user(2002), member('propose'), OWNER.id)).toBe('level:propose');
    // Unknown authors: a non-member (gated), a level not read, a bot.
    expect(pollOrigin(user(2002), gated, OWNER.id)).toBe('other');
    expect(pollOrigin(user(2002), member(), OWNER.id)).toBe('other');
    expect(pollOrigin(user(OWNER.id), gated, OWNER.id)).toBe('other');
    expect(pollOrigin({ reason: 'bot', forgeId: null } as never, gated, OWNER.id)).toBe('other');
  });
  it('serviceAcceptOfRow reads via and rule; a person’s accept is null', () => {
    const rule = { index: 1, commit: SHA_C };
    const row = (data: object) => ({ event: 'brief.accepted' as const, data: data as never });
    expect(serviceAcceptOfRow(row({ via: 'rule', rule }))).toEqual({ via: 'rule', rule });
    expect(serviceAcceptOfRow(row({ via: 'tracker' }))).toEqual({ via: 'tracker' });
    expect(serviceAcceptOfRow(row({}))).toBeNull();
    expect(serviceAcceptOfRow(row({ via: 'page' }))).toBeNull();
  });
  it('the review brief carries the accept line only for a service accept', () => {
    const facts = {
      key: 'GH-3',
      runId: '00000000-0000-4000-8000-000000000001',
      headSha: 'c'.repeat(40),
      tier: { tier: 'full-review' as const, reasons: [] },
      checks: [],
      additions: 1,
      deletions: 0,
      files: 1,
      neverAutoMerge: [],
      areaCapped: [],
      coverage: { status: 'unknown' as const, name: null },
      diffTruncated: false,
      verifyStatus: 'success' as const,
    };
    const brief = { verdict: 'ok' as const, summary: 's', acceptance: [], risks: [], focus: [] };
    const plain = renderReviewComment(brief as never, facts as never);
    expect(plain).not.toContain('- Brief:');
    expect(renderReviewComment(brief as never, { ...facts, accepted: null } as never)).toBe(plain);
    expect(
      renderReviewComment(
        brief as never,
        { ...facts, accepted: { via: 'rule', rule: { index: 0, commit: SHA_C } } } as never,
      ),
    ).toContain(`- Brief: accepted by standing rule 0 (policy.autoAccept[0]) at control commit ${SHA_C.slice(0, 12)}`);
    expect(renderReviewComment(brief as never, { ...facts, accepted: { via: 'tracker' } } as never)).toContain(
      '- Brief: accepted on the tracker by a forge-verified person allowed to accept',
    );
  });
});

// ---- on the real store ----

interface World {
  db: TestDb;
  forge: FakeForge;
  repo: Repo;
  t: TestCtx;
  http: RecordingHttp;
  base: EffectiveConfig;
}

async function world(tag: string): Promise<World> {
  const db = await freshDatabase(tag);
  const forge = new FakeForge();
  const repo = fakeRepo();
  await forge.addRepo(repo, { 'README.md': '# app\n' });
  const base = effectiveConfig({ 'my-app': repo });
  const t = makeCtx({ store: db.store, forge, config: base, controlRepo: repo });
  const http = new RecordingHttp();
  intakeModule.register(t.ctx, http);
  return { db, forge, repo, t, http, base };
}

async function drafted(w: World, body: DraftBrief = BRIEF, agentShell = false) {
  const { key } = await w.http.call(
    'request',
    { app: 'my-app', text: 'Add a --json flag to the export command' },
    agentShell ? { ...caller(), agentShell: true } : caller(),
  );
  w.t.steps.push({ result: { ok: true, turns: 1, permissionDenials: 0, structured: body } });
  expect(await triageNext(w.t.ctx)).toBe(key);
  const item = await w.db.store.getWorkItemByKey(key);
  const brief = item ? await w.db.store.getLatestBrief(item.id) : null;
  if (!item || !brief) throw new Error('no draft');
  return { key, item, brief };
}

async function acceptedRow(w: World, itemId: string) {
  const rows = await w.db.store.listLog({ workItemId: itemId, limit: 1000 });
  return rows.find((r) => r.event === 'brief.accepted');
}

describe.skipIf(!hasDatabase)('AU-1 standing rules on the store', () => {
  let w: World;
  beforeAll(async () => {
    w = await world('aurule');
  });
  afterAll(async () => {
    await w?.db.drop();
    await w?.forge.cleanup();
  });

  it('request records who asked: owner, or owner-agent from an agent shell or the MCP door', async () => {
    const a = await drafted(w);
    const b = await drafted(w, BRIEF, true);
    expect(a.item.requestOrigin).toBe('owner');
    expect(b.item.requestOrigin).toBe('owner-agent');
    const { key } = await w.http.call('request', { app: 'my-app', text: 'From the MCP door' }, caller('mcp'));
    expect((await w.db.store.getWorkItemByKey(key))?.requestOrigin).toBe('owner-agent');
    w.t.steps.push({ result: { ok: true, turns: 1, permissionDenials: 0, structured: BRIEF } });
    expect(await triageNext(w.t.ctx)).toBe(key);
  });

  it('switches absent: the tick accepts nothing and reads nothing (today’s behaviour)', async () => {
    w.t.state.config = w.base;
    const { item } = await drafted(w);
    expect(await standingAccepts(w.t.ctx)).toEqual({ byRule: [], byTracker: [] });
    expect((await w.db.store.getWorkItem(item.id))?.state).toBe('triaged');
    expect(await w.db.store.listRuns({ workItemId: item.id })).toEqual([]);
  });

  it('a matching rule accepts the draft for the owner: run queued, via rule, rule index and commit', async () => {
    w.t.state.config = withPolicy(w.base, { autoAccept: [{ ...RULE, app: 'elsewhere' }, RULE] });
    const { key, item } = await drafted(w);
    const out = await standingAccepts(w.t.ctx);
    expect(out.byRule).toContain(key);
    const runs = await w.db.store.listRuns({ workItemId: item.id });
    expect(runs).toHaveLength(1);
    expect(runs[0]?.branch?.startsWith(`factory/${key}`)).toBe(true);
    expect((await w.db.store.getAcceptedBrief(item.id))?.acceptedBy).toBe(OWNER.id);
    const row = await acceptedRow(w, item.id);
    expect(row?.data).toMatchObject({ via: 'rule', rule: { index: 1, commit: SHA_C } });
    expect(row?.actor).toBe('service');
    expect(await serviceAcceptOf(w.t.ctx, item.id)).toEqual({ via: 'rule', rule: { index: 1, commit: SHA_C } });
  });

  it('remote MCP door P6: a request through the public listener is other, so no standing rule accepts it', async () => {
    // A rule naming every origin a rule may name: the owner's request from the remote door still waits.
    w.t.state.config = withPolicy(w.base, {
      autoAccept: [{ ...RULE, requesters: ['owner', 'owner-agent', 'follow-up', 'level:ship', 'level:build'] }],
    });
    const { key } = await w.http.call(
      'request',
      { app: 'my-app', text: 'From a chat on the internet' },
      { ...caller('mcp'), remote: true },
    );
    w.t.steps.push({ result: { ok: true, turns: 1, permissionDenials: 0, structured: BRIEF } });
    expect(await triageNext(w.t.ctx)).toBe(key);
    const item = await w.db.store.getWorkItemByKey(key);
    if (!item) throw new Error('no item');
    expect(item.requestOrigin).toBe('other');
    await standingAccepts(w.t.ctx);
    expect((await w.db.store.getWorkItem(item.id))?.state).toBe('triaged');
    expect(await w.db.store.listRuns({ workItemId: item.id })).toEqual([]);
    // Even a member's person on the caller does not change it.
    const member = { ...caller('mcp'), remote: true as const, person: { opaqueId: 'x', level: 'ship' } };
    expect(await requestOriginFor(w.t.ctx, member as Caller)).toBe('other');
  });

  it('owner-agent is not accepted by a rule that lists only owner', async () => {
    w.t.state.config = withPolicy(w.base, { autoAccept: [RULE] });
    const { item } = await drafted(w, BRIEF, true);
    await standingAccepts(w.t.ctx);
    expect(await w.db.store.listRuns({ workItemId: item.id })).toEqual([]);
  });

  it('a draft with open questions waits for the owner (logged once as excluded)', async () => {
    w.t.state.config = withPolicy(w.base, { autoAccept: [RULE] });
    const { key, item } = await drafted(w, { ...BRIEF, questions: ['Which format?'] });
    await standingAccepts(w.t.ctx);
    await standingAccepts(w.t.ctx);
    expect(await w.db.store.listRuns({ workItemId: item.id })).toEqual([]);
    const lines = w.t.log.lines.filter((l) => l.includes('intake.auto-accept.excluded') && l.includes(key));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('questions');
  });

  it('an expired rule accepts nothing', async () => {
    w.t.state.config = withPolicy(w.base, { autoAccept: [{ ...RULE, expires: '2026-11-30' }] });
    const { item } = await drafted(w);
    await standingAccepts(w.t.ctx);
    expect(await w.db.store.listRuns({ workItemId: item.id })).toEqual([]);
  });

  it('paused: nothing is accepted', async () => {
    w.t.state.config = withPolicy(w.base, { autoAccept: [RULE] });
    const { item } = await drafted(w);
    w.t.state.paused = true;
    try {
      await standingAccepts(w.t.ctx);
    } finally {
      w.t.state.paused = false;
    }
    expect(await w.db.store.listRuns({ workItemId: item.id })).toEqual([]);
  });
});

describe.skipIf(!hasDatabase)('AU-1 accept from the tracker on the store', () => {
  let w: World;
  beforeAll(async () => {
    w = await world('autrk');
  });
  afterAll(async () => {
    await w?.db.drop();
    await w?.forge.cleanup();
  });

  async function tick() {
    w.t.clock.advance(TRACKER_ACCEPT_POLL_MS);
    return standingAccepts(w.t.ctx);
  }
  const later = () => new Date(Date.now() + 2000);

  it('switch absent: an owner signal does nothing', async () => {
    w.t.state.config = w.base;
    const { key, item } = await drafted(w);
    w.t.tracker.signal(key, {
      kind: 'comment',
      actor: { kind: 'person', forgeId: OWNER.id },
      login: OWNER.login,
      at: later(),
    });
    await tick();
    expect(await w.db.store.listRuns({ workItemId: item.id })).toEqual([]);
  });

  it('the owner’s /accept comment accepts: via tracker, no rule', async () => {
    w.t.state.config = withPolicy(w.base, { acceptFromTracker: true });
    const { key, item } = await drafted(w);
    w.t.tracker.signal(key, {
      kind: 'comment',
      actor: { kind: 'person', forgeId: OWNER.id },
      login: OWNER.login,
      at: later(),
    });
    expect((await tick()).byTracker).toContain(key);
    expect(await w.db.store.listRuns({ workItemId: item.id })).toHaveLength(1);
    const row = await acceptedRow(w, item.id);
    expect(row?.data).toMatchObject({ via: 'tracker' });
    expect((row?.data as { rule?: unknown } | undefined)?.rule).toBeUndefined();
  });

  it('exclusion: a member’s label, a bot and the App’s own act never accept (counted, ignored)', async () => {
    w.t.state.config = withPolicy(w.base, { acceptFromTracker: true });
    const { key, item } = await drafted(w);
    w.t.tracker.signal(key, { kind: 'label', actor: { kind: 'person', forgeId: 2002 }, login: 'mallory', at: later() });
    w.t.tracker.signal(key, {
      kind: 'comment',
      actor: { kind: 'person', forgeId: 2002 },
      login: OWNER.login,
      at: later(),
    });
    w.t.tracker.signal(key, { kind: 'label', actor: { kind: 'factory' }, at: later() });
    w.t.tracker.signal(key, { kind: 'comment', actor: { kind: 'bot' }, at: later() });
    await tick();
    expect(await w.db.store.listRuns({ workItemId: item.id })).toEqual([]);
    expect(w.t.log.lines.some((l) => l.includes('intake.tracker-accept.ignored') && l.includes(key))).toBe(true);
  });

  it('an owner signal made before the draft does not accept it', async () => {
    w.t.state.config = withPolicy(w.base, { acceptFromTracker: true });
    const { key, item } = await drafted(w);
    w.t.tracker.signal(key, {
      kind: 'comment',
      actor: { kind: 'person', forgeId: OWNER.id },
      login: OWNER.login,
      at: new Date(Date.now() - 3_600_000),
    });
    await tick();
    expect(await w.db.store.listRuns({ workItemId: item.id })).toEqual([]);
  });

  // R-L (owner rename): the owner's /accept under a login service.yaml does not name still accepts,
  // with a warning to update service.yaml.
  it('the owner’s /accept under a renamed login accepts by forge ID and warns owner.login-mismatch', async () => {
    w.t.state.config = withPolicy(w.base, { acceptFromTracker: true });
    const { key, item } = await drafted(w);
    w.t.tracker.signal(key, {
      kind: 'comment',
      actor: { kind: 'person', forgeId: OWNER.id },
      login: 'owner-renamed',
      at: later(),
    });
    expect((await tick()).byTracker).toContain(key);
    expect(await w.db.store.listRuns({ workItemId: item.id })).toHaveLength(1);
    expect(w.t.log.lines.some((l) => l.includes('owner.login-mismatch') && l.includes(key))).toBe(true);
    expect(w.t.log.lines.join('\n')).not.toContain('owner-renamed');
  });

  // Issue #42 (status comments off here): an allowed `/accept` the service refuses gets one reply.
  it('a refused /accept (a program) gets one reply with the next step; a stranger’s gets none', async () => {
    w.t.state.config = withPolicy(w.base, { acceptFromTracker: true });
    const { key, item } = await drafted(w, { ...BRIEF, route: 'program' });
    w.t.tracker.signal(key, { kind: 'comment', actor: { kind: 'person', forgeId: 2002 }, login: 'x', at: later() });
    await tick();
    expect(w.t.tracker.commentsOn(key)).toEqual([]);
    w.t.tracker.signal(key, {
      kind: 'comment',
      actor: { kind: 'person', forgeId: OWNER.id },
      login: OWNER.login,
      at: later(),
    });
    // Back-off: the issue was read a minute ago; it is read again `REFUSED_LOOK_MS` after that look.
    await tick();
    expect(w.t.tracker.commentsOn(key)).toEqual([]);
    w.t.clock.advance(REFUSED_LOOK_MS);
    await tick();
    expect(w.t.tracker.commentsOn(key)).toEqual([
      `A program (work split into several requests) is not accepted with \`/accept\`: accept it with \`factory accept ${key}\`.`,
    ]);
    const refused = w.t.log.lines.filter((l) => l.includes('"intake.tracker-accept.refused"') && l.includes(key));
    expect(refused).toHaveLength(1);
    expect(refused[0]).toContain('program');
    w.t.clock.advance(REFUSED_LOOK_MS);
    await tick();
    expect(w.t.tracker.commentsOn(key)).toHaveLength(1);
    expect(await w.db.store.listRuns({ workItemId: item.id })).toEqual([]);
  });

  it('the owner’s factory:accept label on a draft with open questions gets the reply (status comments off)', async () => {
    w.t.state.config = withPolicy(w.base, { acceptFromTracker: true });
    const { key } = await drafted(w, { ...BRIEF, questions: ['Which format?'] });
    w.t.tracker.signal(key, {
      kind: 'label',
      actor: { kind: 'person', forgeId: OWNER.id },
      login: OWNER.login,
      at: later(),
    });
    await tick();
    expect(w.t.tracker.commentsOn(key)).toEqual([
      `This has open questions: read them with \`factory status ${key}\`, then accept it with \`factory accept ${key}\`.`,
    ]);
  });

  it('a tracker that cannot be read leaves the draft waiting; the issue is read at most once a minute', async () => {
    w.t.state.config = withPolicy(w.base, { acceptFromTracker: true });
    const { key, item } = await drafted(w);
    w.t.tracker.signal(key, {
      kind: 'comment',
      actor: { kind: 'person', forgeId: OWNER.id },
      login: OWNER.login,
      at: later(),
    });
    w.t.tracker.failAcceptSignals(true);
    await tick();
    w.t.tracker.failAcceptSignals(false);
    expect(await w.db.store.listRuns({ workItemId: item.id })).toEqual([]);
    // Within the minute: not read again.
    expect((await standingAccepts(w.t.ctx)).byTracker).toEqual([]);
    expect((await tick()).byTracker).toContain(key);
  });
});

// Autonomy review fixes (AU-1 x AU-2): the tracker `main.ts` wires is the control tracker inside the
// privacy guard, inside the routing tracker. A wrapper that dropped `acceptSignals` turned the
// switch off silently; through both, the owner's `/accept` still accepts.
describe.skipIf(!hasDatabase)('AU-1 accept from the tracker through privateTracker and routedTracker', () => {
  let w: World;
  beforeAll(async () => {
    const db = await freshDatabase('autrkw');
    const forge = new FakeForge();
    const repo = fakeRepo();
    await forge.addRepo(repo, { 'README.md': '# app\n' });
    const base = effectiveConfig({ 'my-app': repo });
    const t = makeCtx({ store: db.store, forge, config: base, controlRepo: repo });
    const guarded = privateTracker(t.tracker, {
      forge: { installation: async () => ({ permissions: {}, ownerId: 1, private: true }) },
      trackerRepo: { owner: 'owner', name: 'tracker' },
      appRepos: () => [repo],
    });
    const routed = routedTracker({
      base: guarded,
      baseRepo: { owner: 'owner', name: 'tracker' },
      config: () => t.state.config,
      make: () => new FakeTracker({ keyPrefix: 'APP' }),
      updatesOn: true,
    });
    Object.assign(t.ctx, { tracker: routed });
    const http = new RecordingHttp();
    intakeModule.register(t.ctx, http);
    w = { db, forge, repo, t, http, base };
  });
  afterAll(async () => {
    await w?.db.drop();
    await w?.forge.cleanup();
  });

  it('the owner’s /accept comment on the issue accepts the draft (via tracker)', async () => {
    w.t.state.config = withPolicy(w.base, { acceptFromTracker: true });
    const { key, item } = await drafted(w);
    w.t.tracker.signal(key, {
      kind: 'comment',
      actor: { kind: 'person', forgeId: OWNER.id },
      login: OWNER.login,
      at: new Date(Date.now() + 2000),
    });
    w.t.clock.advance(TRACKER_ACCEPT_POLL_MS);
    expect((await standingAccepts(w.t.ctx)).byTracker).toEqual([key]);
    expect(await w.db.store.listRuns({ workItemId: item.id })).toHaveLength(1);
    expect((await acceptedRow(w, item.id))?.data).toMatchObject({ via: 'tracker' });
  });
});

// ---- a small team: members by person level (the people registry, verified on the poll) ----

const SHIP_ID = 5005;
const BUILD_ID = 3003;
const PROPOSE_ID = 4004;

/** `People` with a level per forge ID (changeable), as tracker.test.ts's; everyone else a non-member. */
function teamPeople(store: Store, levels: Map<number, PersonLevel>): People {
  return {
    levelOf: async (id) => {
      const level = levels.get(id);
      return level ? { kind: 'level', level } : { kind: 'non-member' };
    },
    authorize: async (id, action) => {
      const level = levels.get(id);
      if (!level) return { ok: false, rule: 'not-a-member' };
      const needed: PersonLevel = action === 'accept' ? 'build' : 'propose';
      if (!levelAtLeast(level, needed)) return { ok: false, rule: 'level-too-low' };
      return { ok: true, person: { opaqueId: (await store.personId(id)).id, level } };
    },
    stepStart: async () => ({ go: true, level: 'ship' }),
  };
}

describe.skipIf(!hasDatabase)('AU-1 a small team on the store (rules by level, accept by a member)', () => {
  let w: World;
  const levels = new Map<number, PersonLevel>([
    [OWNER.id, 'ship'],
    [SHIP_ID, 'ship'],
    [BUILD_ID, 'build'],
    [PROPOSE_ID, 'propose'],
  ]);
  beforeAll(async () => {
    w = await world('auteam');
    (w.t.ctx as { people: People }).people = teamPeople(w.db.store, levels);
  });
  afterAll(async () => {
    await w?.db.drop();
    await w?.forge.cleanup();
  });

  /** An issue filed by `forgeId` (or a bot), polled and triaged: its item and draft. */
  async function filed(author: number | 'bot', body: DraftBrief = BRIEF) {
    const key = w.t.tracker.fileAs(author === 'bot' ? { kind: 'bot' } : { kind: 'person', forgeId: author }, {
      title: 'Please fix the export',
      body: 'The export drops the last row.',
    });
    w.t.tracker.advance();
    await pollTrackerItems(w.t.ctx);
    w.t.steps.push({ result: { ok: true, turns: 1, permissionDenials: 0, structured: body } });
    expect(await triageNext(w.t.ctx)).toBe(key);
    const item = await w.db.store.getWorkItemByKey(key);
    if (!item) throw new Error('no item');
    return { key, item };
  }
  async function tick() {
    w.t.clock.advance(TRACKER_ACCEPT_POLL_MS);
    return standingAccepts(w.t.ctx);
  }
  const runs = async (id: string) => w.db.store.listRuns({ workItemId: id });
  const later = () => new Date(Date.now() + 2000);
  const TEAM_RULE: AutoAcceptRule = { ...RULE, requesters: ['owner', 'level:ship', 'level:build'] };

  it('the poll records each author’s level as the registry reads it; unknown authors are other', async () => {
    w.t.state.config = w.base;
    expect((await filed(OWNER.id)).item.requestOrigin).toBe('owner');
    expect((await filed(SHIP_ID)).item.requestOrigin).toBe('level:ship');
    expect((await filed(BUILD_ID)).item.requestOrigin).toBe('level:build');
    expect((await filed(PROPOSE_ID)).item.requestOrigin).toBe('level:propose');
    expect((await filed(9999)).item.requestOrigin).toBe('other');
    expect((await filed('bot')).item.requestOrigin).toBe('other');
    // Nothing accepted with the switch absent.
    expect(await standingAccepts(w.t.ctx)).toEqual({ byRule: [], byTracker: [] });
  });

  it('a rule naming level:ship and level:build accepts Ship and Build members’ items (acceptor: the owner)', async () => {
    w.t.state.config = withPolicy(w.base, { autoAccept: [TEAM_RULE] });
    const ship = await filed(SHIP_ID);
    const build = await filed(BUILD_ID);
    const out = await standingAccepts(w.t.ctx);
    expect(out.byRule).toEqual(expect.arrayContaining([ship.key, build.key]));
    expect(await runs(build.item.id)).toHaveLength(1);
    expect((await acceptedRow(w, build.item.id))?.data).toMatchObject({ via: 'rule', rule: { index: 0 } });
  });

  it('exclusion: a Propose member’s item is never accepted by a rule', async () => {
    w.t.state.config = withPolicy(w.base, { autoAccept: [TEAM_RULE] });
    const { key, item } = await filed(PROPOSE_ID);
    await standingAccepts(w.t.ctx);
    expect(await runs(item.id)).toEqual([]);
    expect(w.t.log.lines.some((l) => l.includes('propose-level') && l.includes(key))).toBe(true);
  });

  it('exclusion: an unknown author’s item (a non-member, a bot) is never accepted by a rule', async () => {
    w.t.state.config = withPolicy(w.base, { autoAccept: [TEAM_RULE] });
    const stranger = await filed(9999);
    const bot = await filed('bot');
    await standingAccepts(w.t.ctx);
    expect(await runs(stranger.item.id)).toEqual([]);
    expect(await runs(bot.item.id)).toEqual([]);
  });

  it('a member demoted after the poll is read again: the rule no longer accepts their item', async () => {
    w.t.state.config = withPolicy(w.base, { autoAccept: [{ ...RULE, requesters: ['level:build'] }] });
    const { key, item } = await filed(BUILD_ID);
    levels.set(BUILD_ID, 'propose');
    try {
      await standingAccepts(w.t.ctx);
    } finally {
      levels.set(BUILD_ID, 'build');
    }
    expect(await runs(item.id)).toEqual([]);
    expect(w.t.log.lines.some((l) => l.includes('requester-level') && l.includes(key))).toBe(true);
  });

  it('a Build member’s /accept on a Propose member’s issue accepts it (acceptor: that member)', async () => {
    w.t.state.config = withPolicy(w.base, { acceptFromTracker: true });
    const { key, item } = await filed(PROPOSE_ID);
    w.t.tracker.signal(key, {
      kind: 'comment',
      actor: { kind: 'person', forgeId: BUILD_ID },
      login: 'eng',
      at: later(),
    });
    expect((await tick()).byTracker).toContain(key);
    expect(await runs(item.id)).toHaveLength(1);
    const row = await acceptedRow(w, item.id);
    expect(row?.data).toMatchObject({ via: 'tracker' });
    expect((await w.db.store.getAcceptedBrief(item.id))?.acceptedBy).toBe(BUILD_ID);
  });

  it('exclusion: a Propose member’s own /accept or label never accepts', async () => {
    w.t.state.config = withPolicy(w.base, { acceptFromTracker: true });
    const { key, item } = await filed(PROPOSE_ID);
    const actor = { kind: 'person' as const, forgeId: PROPOSE_ID };
    w.t.tracker.signal(key, { kind: 'comment', actor, login: 'biz', at: later() });
    w.t.tracker.signal(key, { kind: 'label', actor, login: 'biz', at: later() });
    await tick();
    expect(await runs(item.id)).toEqual([]);
  });

  it('exclusion: a non-member’s /accept never accepts', async () => {
    w.t.state.config = withPolicy(w.base, { acceptFromTracker: true });
    const { key, item } = await filed(BUILD_ID);
    w.t.tracker.signal(key, {
      kind: 'comment',
      actor: { kind: 'person', forgeId: 9999 },
      login: 'stranger',
      at: later(),
    });
    await tick();
    expect(await runs(item.id)).toEqual([]);
  });

  // ---- R-M4: a door request's origin comes from the verified caller ----

  /** The caller a door builds after its people check: the person at their level now. */
  async function personCaller(door: Caller['door'], forgeId: number, more: Partial<Caller> = {}): Promise<Caller> {
    const level = levels.get(forgeId);
    if (!level) throw new Error('not a member');
    return { ...caller(door), person: { opaqueId: (await w.db.store.personId(forgeId)).id, level }, ...more };
  }
  /** A door request, triaged: its item and draft. */
  async function asked(c: Caller) {
    const { key } = await w.http.call('request', { app: 'my-app', text: 'Fix the export totals' }, c);
    w.t.steps.push({ result: { ok: true, turns: 1, permissionDenials: 0, structured: BRIEF } });
    expect(await triageNext(w.t.ctx)).toBe(key);
    const item = await w.db.store.getWorkItemByKey(key);
    if (!item) throw new Error('no item');
    return { key, item };
  }

  it('each door records who asked: the owner as owner (or owner-agent), a member at their level', async () => {
    w.t.state.config = w.base;
    // The owner's door token with no person (no applied configuration, the v0.7 path).
    expect((await asked(caller('cli'))).item.requestOrigin).toBe('owner');
    expect((await asked(caller('mcp'))).item.requestOrigin).toBe('owner-agent');
    // The owner as the people check reads them (a person whose ID maps back to the owner's).
    expect((await asked(await personCaller('cli', OWNER.id))).item.requestOrigin).toBe('owner');
    expect((await asked(await personCaller('slack', OWNER.id))).item.requestOrigin).toBe('owner');
    expect((await asked(await personCaller('cli', OWNER.id, { agentShell: true }))).item.requestOrigin).toBe(
      'owner-agent',
    );
    expect((await asked(await personCaller('mcp', OWNER.id))).item.requestOrigin).toBe('owner-agent');
    // Members on a user-token door (the CLI with their token, the team chat): their level, never owner.
    expect((await asked(await personCaller('slack', SHIP_ID))).item.requestOrigin).toBe('level:ship');
    expect((await asked(await personCaller('slack', BUILD_ID))).item.requestOrigin).toBe('level:build');
    expect((await asked(await personCaller('slack', PROPOSE_ID))).item.requestOrigin).toBe('level:propose');
    expect((await asked(await personCaller('cli', BUILD_ID))).item.requestOrigin).toBe('level:build');
    expect((await asked(await personCaller('cli', BUILD_ID, { agentShell: true }))).item.requestOrigin).toBe(
      'level:build',
    );
    expect((await asked(await personCaller('mcp', PROPOSE_ID))).item.requestOrigin).toBe('level:propose');
    // A person the store cannot map back to a forge ID (forgotten), or a store that fails: other.
    const unknown = { ...caller('slack'), person: { opaqueId: '00000000-0000-4000-8000-00000000dead', level: 'ship' } };
    expect(await requestOriginFor(w.t.ctx, unknown as Caller)).toBe('other');
    const failing = {
      ...w.t.ctx,
      store: {
        forgeIdOf: async () => {
          throw new Error('down');
        },
      },
    };
    const owner = await personCaller('slack', OWNER.id);
    expect(await requestOriginFor(failing as never, owner)).toBe('other');
  });

  it('a rule naming owner never takes a Propose member’s chat request; level:build takes a Build member’s', async () => {
    w.t.state.config = withPolicy(w.base, {
      autoAccept: [{ ...RULE, requesters: ['owner', 'owner-agent', 'level:build'] }],
    });
    const propose = await asked(await personCaller('slack', PROPOSE_ID));
    const build = await asked(await personCaller('slack', BUILD_ID));
    const out = await standingAccepts(w.t.ctx);
    expect(out.byRule).not.toContain(propose.key);
    expect(await runs(propose.item.id)).toEqual([]);
    // The door's issue is the App's: the member's level is read again from the recorded requester.
    expect(out.byRule).toContain(build.key);
    expect(await runs(build.item.id)).toHaveLength(1);
  });

  it('a Build member demoted after a chat request: the rule no longer takes it', async () => {
    w.t.state.config = withPolicy(w.base, { autoAccept: [{ ...RULE, requesters: ['level:build'] }] });
    const { key, item } = await asked(await personCaller('slack', BUILD_ID));
    levels.set(BUILD_ID, 'propose');
    try {
      await standingAccepts(w.t.ctx);
    } finally {
      levels.set(BUILD_ID, 'build');
    }
    expect(await runs(item.id)).toEqual([]);
    expect(w.t.log.lines.some((l) => l.includes('requester-level') && l.includes(key))).toBe(true);
  });

  // ---- R-L: a member's accept and auto-merge ----

  async function acceptedBy(forgeId: number) {
    w.t.state.config = withPolicy(w.base, { acceptFromTracker: true });
    const { key, item } = await filed(PROPOSE_ID);
    w.t.tracker.signal(key, { kind: 'comment', actor: { kind: 'person', forgeId }, login: 'm', at: later() });
    expect((await tick()).byTracker).toContain(key);
    const [run] = await runs(item.id);
    if (!run) throw new Error('no run');
    return run;
  }

  it('a Ship member’s /accept counts like the owner’s for auto-merge; a Build member’s only under a level:build rule', async () => {
    const ship = await acceptedBy(SHIP_ID);
    const build = await acceptedBy(BUILD_ID);
    w.t.state.config = w.base;
    expect(await acceptedForAutoMerge(w.t.ctx, ship)).toBe(true);
    expect(await acceptedForAutoMerge(w.t.ctx, build)).toBe(false);
    w.t.state.config = withPolicy(w.base, { autoAccept: [{ ...RULE, requesters: ['owner', 'level:ship'] }] });
    expect(await acceptedForAutoMerge(w.t.ctx, build)).toBe(false);
    w.t.state.config = withPolicy(w.base, { autoAccept: [{ ...RULE, requesters: ['level:build'] }] });
    expect(await acceptedForAutoMerge(w.t.ctx, build)).toBe(true);
    // The rule's own limits hold: an expired rule, or one for another app, does not.
    w.t.state.config = withPolicy(w.base, {
      autoAccept: [{ ...RULE, requesters: ['level:build'], expires: '2026-01-01' }],
    });
    expect(await acceptedForAutoMerge(w.t.ctx, build)).toBe(false);
    // Levels are read now: a Ship member demoted to Build no longer counts (no rule).
    w.t.state.config = w.base;
    levels.set(SHIP_ID, 'build');
    try {
      expect(await acceptedForAutoMerge(w.t.ctx, ship)).toBe(false);
    } finally {
      levels.set(SHIP_ID, 'ship');
    }
  });

  it('the owner’s and a rule’s accept count; no accepted brief does not', async () => {
    w.t.state.config = withPolicy(w.base, { autoAccept: [TEAM_RULE] });
    const { item } = await filed(BUILD_ID);
    await standingAccepts(w.t.ctx);
    const [run] = await runs(item.id);
    if (!run) throw new Error('no run');
    expect(await acceptedForAutoMerge(w.t.ctx, run)).toBe(true);
    expect(await acceptedForAutoMerge(w.t.ctx, { ...run, briefId: '00000000-0000-4000-8000-0000000000bb' })).toBe(
      false,
    );
  });
});

// ---- AU-2 integration: a follow-up from the owner's comment (requesters: [follow-up]) ----

describe.skipIf(!hasDatabase)('AU-1 with AU-2 follow-ups on the store', () => {
  let w: World;
  beforeAll(async () => {
    w = await world('aufup');
  });
  afterAll(async () => {
    await w?.db.drop();
    await w?.forge.cleanup();
  });

  let sourceId = 100;
  /** The owner's comment on a parent's issue made into a follow-up item, then triaged. */
  async function followUp(body: DraftBrief = BRIEF) {
    const parent = await drafted(w);
    const made = await createFollowUp(w.t.ctx, {
      parentWorkItemId: parent.item.id,
      source: 'issue',
      sourceId: sourceId++,
      text: 'Also export the totals row.',
    });
    if (!made.made) throw new Error(`no follow-up: ${made.why}`);
    w.t.steps.push({ result: { ok: true, turns: 1, permissionDenials: 0, structured: body } });
    expect(await triageNext(w.t.ctx)).toBe(made.key);
    const item = await w.db.store.getWorkItemByKey(made.key);
    if (!item) throw new Error('no item');
    return { key: made.key, item, parent };
  }
  const runs = async (id: string) => w.db.store.listRuns({ workItemId: id });

  it('a follow-up item records origin follow-up', async () => {
    w.t.state.config = w.base;
    const { item } = await followUp();
    expect(item.requestOrigin).toBe('follow-up');
    expect(requestOriginOf(item)).toBe('follow-up');
  });

  it('a rule naming follow-up accepts it; an owner-only rule does not', async () => {
    w.t.state.config = withPolicy(w.base, { autoAccept: [RULE] });
    const owner = await followUp();
    await standingAccepts(w.t.ctx);
    expect(await runs(owner.item.id)).toEqual([]);

    w.t.state.config = withPolicy(w.base, { autoAccept: [{ ...RULE, requesters: ['follow-up'] }] });
    const out = await standingAccepts(w.t.ctx);
    expect(out.byRule).toContain(owner.key);
    expect(await runs(owner.item.id)).toHaveLength(1);
    expect((await acceptedRow(w, owner.item.id))?.data).toMatchObject({ via: 'rule', rule: { index: 0 } });
  });

  // Autonomy review fixes (S-M1): the owner's "request changes" handed over (source `review`), or a
  // follow-up that builds on an unmerged parent's head, is accepted by a person, never by a rule.
  it('exclusion: a follow-up of a change request (source review) is never accepted by a rule', async () => {
    w.t.state.config = withPolicy(w.base, { autoAccept: [{ ...RULE, requesters: ['follow-up'] }] });
    const parent = await drafted(w);
    const made = await createFollowUp(w.t.ctx, {
      parentWorkItemId: parent.item.id,
      source: 'review',
      sourceId: sourceId++,
      text: 'Changes were requested on pull request #3. Make the button blue.',
    });
    if (!made.made) throw new Error(`no follow-up: ${made.why}`);
    w.t.steps.push({ result: { ok: true, turns: 1, permissionDenials: 0, structured: BRIEF } });
    expect(await triageNext(w.t.ctx)).toBe(made.key);
    const out = await standingAccepts(w.t.ctx);
    expect(out.byRule).not.toContain(made.key);
    expect(await runs(made.workItemId)).toEqual([]);
    expect(w.t.log.lines.some((l) => l.includes('needs-person'))).toBe(true);
  });

  it('exclusion: a comment follow-up that starts from the unmerged parent’s head is never accepted by a rule', async () => {
    w.t.state.config = withPolicy(w.base, { autoAccept: [{ ...RULE, requesters: ['follow-up'] }] });
    const { key, item } = await followUp();
    w.t.handover.push({ startFrom: 'session-head', commit: SHA_C, sessionPr: 7 });
    const out = await standingAccepts(w.t.ctx);
    expect(out.byRule).not.toContain(key);
    expect(await runs(item.id)).toEqual([]);
  });

  it('exclusion: a follow-up whose draft has open questions waits for the owner', async () => {
    w.t.state.config = withPolicy(w.base, { autoAccept: [{ ...RULE, requesters: ['follow-up'] }] });
    const { item } = await followUp({ ...BRIEF, questions: ['Which totals?'] });
    await standingAccepts(w.t.ctx);
    expect(await runs(item.id)).toEqual([]);
  });
});

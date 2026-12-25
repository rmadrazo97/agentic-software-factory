// Switch-on gap SW-3: the readers that asked decision 60's level (the control repository's) read the
// person's GitHub role on the item's app's repository while `access.fromGitHub` is on: the tracker
// gate, `/accept` on the issue, a standing rule's requester, auto-merge's accepter, an issue's
// answers and the chat link. On the real store, with the real people module and a control repository
// that is not the app's, so a reader that still asked the level would let CONTROL_WRITER through.
// What a role may do comes from the table (`roleNeedFor`), so no test pins what `triage` may accept.
import {
  type AutoAcceptRule,
  type DraftBrief,
  type EffectiveConfig,
  expandAutopilot,
  type GitHubRole,
  type ItemComment,
  type Repo,
  roleMeets,
  roleNeedFor,
} from '@asf/api';
import { FakeForge, fakeRepo } from '@asf/seams/fakes';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Caller, ServiceContext } from '../context.js';
import { belowShip } from '../gates/launch-blockers.js';
import { actsAsAnswer, pollTriageAnswers } from '../items/answers.js';
import { pollTrackerItems } from '../items/poll.js';
import { isMemberFor } from '../people/chat-link.js';
import { AcceptorUnreadable, acceptedForAutoMerge, standingAccepts, TRACKER_ACCEPT_POLL_MS } from './auto-accept.js';
import { intakeModule } from './index.js';
import {
  caller,
  effectiveConfig,
  freshDatabase,
  hasDatabase,
  makeCtx,
  OWNER,
  RecordingHttp,
  type TestCtx,
  type TestDb,
} from './testing/harness.js';
import { triageNext } from './triage.js';

/** `write` on the control repository, nothing on the app's. */
const CONTROL_WRITER = 6101;
/** A role on the app's repository only; each test sets it. */
const APP_PERSON = 6102;
const APP_REPO: Repo = { owner: 'owner', name: 'shop' };

const BRIEF: DraftBrief = {
  route: 'direct',
  title: 'Fix the export',
  intent: 'The export keeps the last row.',
  acceptance: ['The last row is exported'],
  questions: [],
};
const RULE: AutoAcceptRule = {
  app: 'my-app',
  routes: ['direct'],
  requesters: ['level:build'],
  expires: '9999-12-31',
};
/** What `policy.autopilot: true` expands to for one app. */
const AUTOPILOT = expandAutopilot(
  { autopilot: true },
  { apps: ['my-app'], scheduleLanes: [], alertLanes: [], securityPack: false },
).spec;

describe.skipIf(!hasDatabase)('SW-3: the tracker readers with access.fromGitHub', () => {
  let db: TestDb;
  let forge: FakeForge;
  let control: Repo;
  let base: EffectiveConfig;
  let t: TestCtx;
  let http: RecordingHttp;

  // A world per test: a tick reads every waiting item, so none is left over from another test.
  beforeEach(async () => {
    db = await freshDatabase('sw3');
    forge = new FakeForge();
    control = fakeRepo();
    await forge.addRepo(control, { 'README.md': '# control\n' });
    await forge.addRepo(APP_REPO, { 'README.md': '# app\n' });
    base = effectiveConfig({ 'my-app': APP_REPO });
    t = makeCtx({ store: db.store, forge, config: base, controlRepo: control });
    http = new RecordingHttp();
    intakeModule.register(t.ctx, http);
    forge.setPermission(control, CONTROL_WRITER, 'write');
    forge.setPermission(APP_REPO, OWNER.id, 'admin');
    policy({});
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await db?.drop();
    await forge?.cleanup();
  });

  /** The applied policy, with the switch on unless `on` is false. */
  function policy(more: Partial<EffectiveConfig['policy']>, on = true): void {
    const access = on ? { access: { fromGitHub: true as const } } : {};
    t.state.config = { ...base, policy: { ...base.policy, ...more, ...access } };
  }
  const autopilot = (on = true) =>
    policy({ autoAccept: AUTOPILOT.autoAccept, acceptFromTracker: AUTOPILOT.acceptFromTracker }, on);
  const appRole = (roleName: GitHubRole | null, id = APP_PERSON) =>
    forge.setAccess(APP_REPO, id, { permission: roleName === null ? 'none' : 'read', roleName });
  const down = () => forge.failReads(new Set(['permission']));

  /** An issue filed by `forgeId`, polled: its item. */
  async function filed(forgeId: number) {
    const key = t.tracker.fileAs({ kind: 'person', forgeId }, { title: 'Fix the export', body: 'It drops a row.' });
    t.tracker.advance();
    await pollTrackerItems(t.ctx);
    return itemOf(key);
  }
  /** A door request by a person whose role passed at the door, at the level it stands for. */
  async function asked(forgeId: number, level: 'build' | 'propose') {
    const person = { opaqueId: (await db.store.personId(forgeId)).id, level };
    const c: Caller = { ...caller('slack'), person };
    return itemOf((await http.call('request', { app: 'my-app', text: 'Fix the export' }, c)).key);
  }
  async function itemOf(key: string) {
    const item = await db.store.getWorkItemByKey(key);
    if (!item) throw new Error(`no item ${key}`);
    return item;
  }
  async function triaged(key: string, body: DraftBrief = BRIEF) {
    t.steps.push({
      result: {
        ok: true,
        turns: 1,
        permissionDenials: 0,
        structured: { ...body, kind: 'bugfix', risk: 'low' },
      },
      classificationOffered: true,
    });
    expect(await triageNext(t.ctx)).toBe(key);
  }
  async function tick() {
    t.clock.advance(TRACKER_ACCEPT_POLL_MS);
    return standingAccepts(t.ctx);
  }
  function says(key: string, forgeId: number, kind: 'comment' | 'label' = 'comment') {
    const at = new Date(Date.now() + 2000);
    t.tracker.signal(key, { kind, actor: { kind: 'person', forgeId }, login: 'someone', at });
  }
  const runs = (id: string) => db.store.listRuns({ workItemId: id });
  const skipped = (key: string, why: string) => t.log.lines.some((l) => l.includes(why) && l.includes(key));

  describe('the tracker gate (request)', () => {
    it("write on the control repository and nothing on the app's: gated, no opaque ID made", async () => {
      const item = await filed(CONTROL_WRITER);
      expect(item).toMatchObject({ gated: true, requestOrigin: 'other' });
      expect(item.requester ?? null).toBeNull();
      expect(await db.store.knownPersonId(CONTROL_WRITER)).toBeNull();
    });

    it("a role on the app's repository only: a member, at the level the role stands for", async () => {
      for (const [role, origin] of [
        ['triage', 'level:propose'],
        ['write', 'level:build'],
        ['admin', 'level:build'],
      ] as const) {
        appRole(role);
        const item = await filed(APP_PERSON);
        expect([role, item.gated, item.requestOrigin]).toEqual([role, false, origin]);
        expect(item.requester).toBe((await db.store.personId(APP_PERSON)).id);
      }
      expect(await filed(OWNER.id)).toMatchObject({ gated: false, requestOrigin: 'owner' });
    });

    it('a role below the need gates', async () => {
      appRole('read');
      expect((await filed(APP_PERSON)).gated).toBe(true);
    });

    /** An issue filed and not polled yet. */
    const files = (forgeId: number) => {
      t.tracker.advance();
      return t.tracker.fileAs({ kind: 'person', forgeId }, { title: 'Fix the export', body: 'It drops a row.' });
    };
    const stored = (key: string) => db.store.getWorkItemByKey(key);

    it('an outage of the role read or the author read stores nothing and keeps the cursor; after it, each is a member', async () => {
      appRole('admin');
      const keys = [files(APP_PERSON), files(OWNER.id)];
      const before = await db.store.trackerCursor();
      for (const [fail, heal] of [
        [() => t.tracker.failAuthorOf(true), () => t.tracker.failAuthorOf(false)],
        [down, () => forge.failReads(new Set())],
      ] as const) {
        fail();
        expect(await pollTrackerItems(t.ctx)).toMatchObject({ recorded: 0, gated: 0, unreadable: 2 });
        expect(await db.store.trackerCursor()).toBe(before);
        for (const k of keys) expect(await stored(k)).toBeNull();
        heal();
      }
      expect(await pollTrackerItems(t.ctx)).toEqual({ seen: 2, recorded: 2, gated: 0, unplaced: 0 });
      expect(await stored(keys[0] as string)).toMatchObject({ gated: false, requestOrigin: 'level:build' });
      expect(await stored(keys[1] as string)).toMatchObject({ gated: false, requestOrigin: 'owner' });
      expect(await db.store.trackerCursor()).not.toBe(before);
    });

    it('an author who can never be read does not hold up newer issues, past the tracker’s page limit and after a restart', async () => {
      const NEVER = 6103;
      const real = forge.permission.bind(forge);
      vi.spyOn(forge, 'permission').mockImplementation(async (repo, id) => {
        if (id === NEVER) throw new Error('malformed');
        return real(repo, id);
      });
      // Two issues a call: the cursor's own second is read again, so each call brings one new issue.
      const all = t.tracker.changedSince.bind(t.tracker);
      vi.spyOn(t.tracker, 'changedSince').mockImplementation(async (cursor) => {
        const items = (await all(cursor)).items.slice(0, 2);
        const last = items.at(-1);
        return { items, cursor: last ? (cursorOf.get(last.key) as string) : (cursor ?? 'fake:0') };
      });
      const cursorOf = new Map<string, string>();
      const file = (id: number) => {
        const k = files(id);
        cursorOf.set(k, `fake:${t.tracker.now().getTime()}`);
        return k;
      };
      appRole('write');
      const stuck = file(NEVER);
      const newer = [file(APP_PERSON), file(APP_PERSON), file(APP_PERSON)];
      const before = await db.store.trackerCursor();
      for (let i = 0; i < 3; i += 1) expect((await pollTrackerItems(t.ctx)).unreadable).toBe(1);
      for (const k of newer) expect(await stored(k)).toMatchObject({ gated: false });
      expect(await stored(stuck)).toBeNull();
      expect(await db.store.trackerCursor()).toBe(before);

      // A restart keeps nothing of this process: the stored cursor finds the waiting issue again.
      const restarted = { ...t.ctx, store: { ...db.store } } as ServiceContext;
      const last = file(APP_PERSON);
      for (let i = 0; i < 4; i += 1) await pollTrackerItems(restarted);
      expect(await stored(last)).toMatchObject({ gated: false });
      // GitHub can say who it is now: recorded, and the cursor moves.
      vi.mocked(forge.permission).mockRestore();
      expect(await pollTrackerItems(restarted)).toMatchObject({ recorded: 1, gated: 1 });
      expect(await stored(stuck)).toMatchObject({ gated: true });
      expect(await db.store.trackerCursor()).toBe(cursorOf.get(last));
    });

    it('a waiting issue closed meanwhile is not recorded', async () => {
      const key = files(OWNER.id);
      down();
      expect((await pollTrackerItems(t.ctx)).unreadable).toBe(1);
      t.tracker.advance();
      t.tracker.cancel(key);
      forge.failReads(new Set());
      expect(await pollTrackerItems(t.ctx)).toMatchObject({ recorded: 0 });
      expect(await stored(key)).toBeNull();
    });

    /** The role reads of `ids` fail from now on. */
    function neverReads(...ids: number[]) {
      const real = forge.permission.bind(forge);
      return vi.spyOn(forge, 'permission').mockImplementation(async (repo, id) => {
        if (ids.includes(id)) throw new Error('down');
        return real(repo, id);
      });
    }
    const warned = (event: string) => t.log.lines.filter((l) => l.includes(event)).length;

    it('many issues by one unreadable author: one role read, one issue read and one warning a poll', async () => {
      const keys = Array.from({ length: 30 }, () => files(APP_PERSON));
      const reads = neverReads(APP_PERSON);
      const facts = vi.spyOn(t.tracker, 'facts');
      const authors = vi.spyOn(t.tracker, 'authorOf');
      expect((await pollTrackerItems(t.ctx)).unreadable).toBe(30);
      expect([reads.mock.calls.length, facts.mock.calls.length, authors.mock.calls.length]).toEqual([1, 0, 30]);
      // Another issue each poll, so one deleted meanwhile is found out though its author never reads.
      expect((await pollTrackerItems(t.ctx)).unreadable).toBe(30);
      expect((await pollTrackerItems(t.ctx)).unreadable).toBe(30);
      expect([reads.mock.calls.length, facts.mock.calls.length, authors.mock.calls.length]).toEqual([3, 2, 30]);
      expect(new Set(facts.mock.calls.map(([k]) => k[0])).size).toBe(2);
      expect(warned('items.poll.unreadable')).toBe(3);
      reads.mockRestore();
      appRole('write');
      expect(await pollTrackerItems(t.ctx)).toMatchObject({ recorded: 30, gated: 0 });
      for (const k of keys) expect(await stored(k)).toMatchObject({ gated: false });
    });

    it('three unreadable authors in a row end the app’s reads for the poll, and nobody waits behind them for good', async () => {
      const never = [6111, 6112, 6113, 6114, 6115];
      for (const id of never) files(id);
      const mine = files(APP_PERSON);
      appRole('write');
      const reads = neverReads(...never);
      expect(await pollTrackerItems(t.ctx)).toMatchObject({ seen: 6, recorded: 0, unreadable: 6 });
      expect(reads.mock.calls.map(([, id]) => id)).toEqual(never.slice(0, 3));
      expect(warned('items.poll.app-unreadable')).toBe(1);
      // Those not asked about go first.
      expect(await pollTrackerItems(t.ctx)).toMatchObject({ recorded: 1, unreadable: 5 });
      expect(await stored(mine)).toMatchObject({ gated: false });
      // A new issue goes before every waiting one.
      const newer = files(APP_PERSON);
      expect(await pollTrackerItems(t.ctx)).toMatchObject({ recorded: 1, unreadable: 5 });
      expect(await stored(newer)).toMatchObject({ gated: false });
    });

    it('`not-found` for a listed issue waits too; switch off: it gates, as before', async () => {
      for (const on of [true, false]) {
        policy({}, on);
        const key = files(OWNER.id);
        const gone = vi.spyOn(t.tracker, 'authorOf').mockResolvedValue({ forgeId: null, reason: 'not-found' });
        const r = await pollTrackerItems(t.ctx);
        expect(r).toMatchObject(on ? { recorded: 0, unreadable: 1 } : { recorded: 1, gated: 1 });
        gone.mockRestore();
        await pollTrackerItems(t.ctx);
        expect(await stored(key)).toMatchObject({ gated: !on });
      }
    });

    it('a waiting issue closed, deleted or moved out of the poll’s sight is dropped; a failed look keeps it waiting', async () => {
      const [closed, deleted, moved, open] = [1, 2, 3, 4].map(() => files(OWNER.id)) as [
        string,
        string,
        string,
        string,
      ];
      down();
      expect((await pollTrackerItems(t.ctx)).unreadable).toBe(4);
      // The label is gone from each, so the poll lists none of them again.
      const listed = vi
        .spyOn(t.tracker, 'changedSince')
        .mockImplementation(async (c) => ({ items: [], cursor: c ?? '' }));
      t.tracker.cancel(closed);
      const real = t.tracker.facts.bind(t.tracker);
      const facts = vi.spyOn(t.tracker, 'facts').mockRejectedValue(new Error('down'));
      forge.failReads(new Set());
      expect(await pollTrackerItems(t.ctx)).toMatchObject({ recorded: 0, unreadable: 4 });
      facts.mockImplementation(async (keys) => {
        if (keys[0] === deleted) return [];
        const now = await real(keys);
        return keys[0] === moved ? now.map((f) => ({ ...f, trackerId: '999999' })) : now;
      });
      expect(await pollTrackerItems(t.ctx)).toEqual({ seen: 4, recorded: 1, gated: 0, unplaced: 0 });
      expect(await stored(open)).toMatchObject({ gated: false });
      for (const k of [closed, deleted, moved]) expect(await stored(k)).toBeNull();
      expect((await pollTrackerItems(t.ctx)).unreadable).toBeUndefined();
      listed.mockRestore();
    });

    it('a waiting issue whose app takes no requests for a while is kept, whatever else the poll holds', async () => {
      // The tracker lists only the last one again: its cursor has passed the first.
      const keys = [files(OWNER.id), files(OWNER.id)];
      down();
      expect((await pollTrackerItems(t.ctx)).unreadable).toBe(2);
      forge.failReads(new Set());
      const applied = t.state.config;
      t.state.config = { ...(applied as EffectiveConfig), apps: {} };
      t.tracker.advance();
      for (let i = 0; i < 2; i += 1) expect(await pollTrackerItems(t.ctx)).toMatchObject({ recorded: 0, unplaced: 2 });
      t.state.config = applied;
      expect(await pollTrackerItems(t.ctx)).toMatchObject({ recorded: 2, unplaced: 0 });
      for (const k of keys) expect(await stored(k)).toMatchObject({ gated: false });
    });

    it('switch off: a failed author read gates for good, as before', async () => {
      policy({}, false);
      t.tracker.failAuthorOf(true);
      const facts = vi.spyOn(t.tracker, 'facts');
      const key = files(OWNER.id);
      expect(await pollTrackerItems(t.ctx)).toEqual({ seen: 1, recorded: 1, gated: 1, unplaced: 0 });
      expect(await stored(key)).toMatchObject({ gated: true });
      expect(facts).not.toHaveBeenCalled();
    });
  });

  describe('standing rules (autopilot)', () => {
    it('a triage person’s issue never matches level:build; a write person’s does', async () => {
      autopilot();
      expect(AUTOPILOT.autoAccept?.[0]?.requesters).toEqual(expect.arrayContaining(['level:ship', 'level:build']));
      appRole('triage');
      const low = await filed(APP_PERSON);
      await triaged(low.key);
      expect((await tick()).byRule).not.toContain(low.key);
      expect(await runs(low.id)).toEqual([]);
      expect(skipped(low.key, 'propose-level')).toBe(true);

      appRole('write');
      const build = await filed(APP_PERSON);
      await triaged(build.key);
      expect((await tick()).byRule).toEqual([build.key]);
      expect(await runs(build.id)).toHaveLength(1);
    });

    it('an app admin is Build, never Ship: a rule for level:ship alone does not take their issue', async () => {
      policy({ autoAccept: [{ ...RULE, requesters: ['level:ship'] }] });
      appRole('admin');
      const item = await filed(APP_PERSON);
      await triaged(item.key);
      expect((await tick()).byRule).toEqual([]);
      expect(await runs(item.id)).toEqual([]);
    });

    it('recorded level:build, then triage, no role or unreadable now: the rule no longer takes it', async () => {
      policy({ autoAccept: [RULE] });
      appRole('write');
      const item = await filed(APP_PERSON);
      await triaged(item.key);
      expect(item.requestOrigin).toBe('level:build');
      for (const change of [() => appRole('triage'), () => appRole(null), down]) {
        change();
        expect((await tick()).byRule).toEqual([]);
      }
      expect(await runs(item.id)).toEqual([]);
      expect(skipped(item.key, 'requester-level')).toBe(true);
    });

    it('recorded level:build from the control repository with the switch off: refused once it is on', async () => {
      policy({}, false);
      const item = await filed(CONTROL_WRITER);
      expect(item).toMatchObject({ gated: false, requestOrigin: 'level:build' });
      await triaged(item.key);
      policy({ autoAccept: [RULE] });
      expect((await tick()).byRule).toEqual([]);
      expect(await runs(item.id)).toEqual([]);
      expect(skipped(item.key, 'requester-level')).toBe(true);
    });
  });

  describe('/accept and the accept label', () => {
    it("write on the control repository and nothing on the app's: refused; write on the app's: accepted", async () => {
      policy({ acceptFromTracker: true });
      appRole('write');
      const item = await asked(APP_PERSON, 'build');
      await triaged(item.key);
      says(item.key, CONTROL_WRITER);
      says(item.key, CONTROL_WRITER, 'label');
      expect((await tick()).byTracker).toEqual([]);
      expect(await runs(item.id)).toEqual([]);

      says(item.key, APP_PERSON);
      expect((await tick()).byTracker).toEqual([item.key]);
      expect((await db.store.getAcceptedBrief(item.id))?.acceptedBy).toBe(APP_PERSON);
    });

    it("each role accepts exactly when the table's need for accept says so; unreadable never does", async () => {
      policy({ acceptFromTracker: true });
      for (const role of ['read', 'triage', 'write'] as const) {
        appRole(role);
        const item = await asked(OWNER.id, 'build');
        await triaged(item.key);
        says(item.key, APP_PERSON);
        down();
        expect((await tick()).byTracker).toEqual([]);
        forge.failReads(new Set());
        const may = roleMeets(roleNeedFor('accept'), { appRole: role });
        // An earlier role's item still waits with its comment, so only this one is looked at.
        expect([role, (await tick()).byTracker.includes(item.key)]).toEqual([role, may]);
      }
    });

    it('the owner and someone else in one poll: the accept is the owner’s, whoever was first (off: the first)', async () => {
      for (const on of [true, false]) {
        policy({ acceptFromTracker: true }, on);
        appRole('write');
        const item = await asked(OWNER.id, 'build');
        await triaged(item.key);
        const other = on ? APP_PERSON : CONTROL_WRITER;
        says(item.key, other);
        says(item.key, OWNER.id);
        expect((await tick()).byTracker).toEqual([item.key]);
        expect((await db.store.getAcceptedBrief(item.id))?.acceptedBy).toBe(on ? OWNER.id : other);
      }
    });

    it('an item with no requester (every polled issue) is the owner’s, whatever the role', async () => {
      policy({ acceptFromTracker: true });
      appRole('admin');
      const item = await filed(APP_PERSON);
      expect(item).toMatchObject({ gated: false, requesterId: null });
      await triaged(item.key);
      says(item.key, APP_PERSON);
      expect((await tick()).byTracker).toEqual([]);
      expect(await runs(item.id)).toEqual([]);
      says(item.key, OWNER.id);
      expect((await tick()).byTracker).toEqual([item.key]);
    });

    it('a gated item is the owner’s, whatever the role, even once it has a requester', async () => {
      policy({ acceptFromTracker: true });
      appRole('admin');
      const item = await filed(CONTROL_WRITER);
      expect(item).toMatchObject({ gated: true, requesterId: null });
      await triaged(item.key);
      says(item.key, APP_PERSON);
      expect((await tick()).byTracker).toEqual([]);

      const list = vi
        .spyOn(db.store, 'listWorkItems')
        .mockResolvedValue([{ ...item, state: 'triaged', requesterId: OWNER.id }]);
      try {
        expect((await tick()).byTracker).toEqual([]);
      } finally {
        list.mockRestore();
      }
      expect(await runs(item.id)).toEqual([]);
    });
  });

  describe('auto-merge’s accepter', () => {
    it('counts at the level the accepter’s role stands for, under a level:build rule only', async () => {
      policy({ acceptFromTracker: true });
      appRole('write');
      const item = await asked(OWNER.id, 'build');
      await triaged(item.key);
      says(item.key, APP_PERSON);
      expect((await tick()).byTracker).toEqual([item.key]);
      const [run] = await runs(item.id);
      if (!run) throw new Error('no run');
      const counts = () => acceptedForAutoMerge(t.ctx, run);

      expect(await counts()).toBe(false);
      appRole('admin');
      expect(await counts()).toBe(false);
      autopilot();
      expect(await counts()).toBe(true);
      appRole('triage');
      expect(await counts()).toBe(false);
      appRole(null);
      expect(await counts()).toBe(false);
      // The same person with write on the control repository only.
      forge.setPermission(control, APP_PERSON, 'write');
      try {
        expect(await counts()).toBe(false);
      } finally {
        forge.setPermission(control, APP_PERSON, 'none');
      }
      down();
      await expect(counts()).rejects.toBeInstanceOf(AcceptorUnreadable);
    });
  });

  describe('answers on the issue', () => {
    const said = (forgeId: number) =>
      ({ id: 1, author: { forgeId, reason: 'user' }, createdAt: new Date(), body: 'The pricing page' }) as ItemComment;
    const acts = (by: number, requester: number | null = by) => actsAsAnswer(t.ctx, said(by), requester, 'my-app');

    it("the requester answers with the table's role on the app's repository, never the control's", async () => {
      expect(await acts(CONTROL_WRITER)).toBe(false);
      for (const role of ['read', 'triage', 'write', 'admin'] as const) {
        appRole(role);
        expect([role, await acts(APP_PERSON)]).toEqual([role, roleMeets(roleNeedFor('answer'), { appRole: role })]);
      }
      expect(await acts(APP_PERSON, OWNER.id)).toBe(false);
      expect(await acts(OWNER.id, APP_PERSON)).toBe(true);
      down();
      expect(await acts(APP_PERSON)).toBe('unreadable');
      expect(await acts(OWNER.id)).toBe('unreadable');
      expect(await acts(CONTROL_WRITER, OWNER.id)).toBe(false);
    });

    /** An issue by APP_PERSON whose draft asks, with status comments on. */
    async function asks() {
      const ctx = t.ctx as { -readonly [K in keyof ServiceContext]: ServiceContext[K] };
      const deploy = { tracker: { repo: control, keyPrefix: 'GH', updates: 'brief' } };
      ctx.config = { ...t.ctx.config, deploy } as unknown as ServiceContext['config'];
      appRole('write');
      const item = await filed(APP_PERSON);
      await triaged(item.key, { ...BRIEF, questions: ['Which pages?'] });
      catchUp();
      return item;
    }
    // Rows carry the database's clock: a comment is made after them.
    const catchUp = () =>
      t.tracker.advance(Math.max(0, Math.ceil((Date.now() - t.tracker.now().getTime()) / 1000)) + 60);
    const comment = (key: string, forgeId: number, body: string) =>
      t.tracker.addComment(key, { kind: 'person', forgeId }, body);
    const redraft = (body: DraftBrief = BRIEF) =>
      t.steps.push({ result: { ok: true, turns: 1, permissionDenials: 0, structured: body } });
    /** Role reads for one person fail while `fn` runs. */
    async function unreadableFor(id: number, fn: () => Promise<void>) {
      const real = forge.permission.bind(forge);
      const spy = vi.spyOn(forge, 'permission').mockImplementation(async (repo, who) => {
        if (who === id) throw new Error('down');
        return real(repo, who);
      });
      try {
        await fn();
      } finally {
        spy.mockRestore();
      }
    }

    it('one author unreadable: no answer is taken; after it every answer is, with one role read an author', async () => {
      const item = await asks();
      comment(item.key, OWNER.id, 'The pricing page');
      comment(item.key, APP_PERSON, 'And the checkout');
      comment(item.key, APP_PERSON, 'In blue');
      const before = t.steps.requests.length;
      const waits = async () =>
        expect(await pollTriageAnswers(t.ctx)).toEqual({ watched: 1, retriaged: 0, unreadable: 1 });
      await unreadableFor(APP_PERSON, waits);
      t.tracker.failAuthorOf(true);
      await waits();
      t.tracker.failAuthorOf(false);
      expect(t.steps.requests.length).toBe(before);

      redraft();
      const spy = vi.spyOn(forge, 'permission');
      expect(await pollTriageAnswers(t.ctx)).toEqual({ watched: 1, retriaged: 1, unreadable: 0 });
      expect(spy.mock.calls.map(([, id]) => id).sort()).toEqual([OWNER.id, APP_PERSON].sort());
      spy.mockRestore();
      expect(t.steps.requests.at(-1)?.stdinText).toContain('The pricing page\n\nAnd the checkout\n\nIn blue');
    });

    it('an earlier round’s author unreadable: the new answer is given back, and both rounds are read after it', async () => {
      const item = await asks();
      comment(item.key, APP_PERSON, 'The checkout');
      redraft({ ...BRIEF, questions: ['Which colour?'] });
      expect((await pollTriageAnswers(t.ctx)).retriaged).toBe(1);
      catchUp();
      comment(item.key, OWNER.id, 'Blue');
      await unreadableFor(APP_PERSON, async () => {
        expect(await pollTriageAnswers(t.ctx)).toEqual({ watched: 1, retriaged: 0, unreadable: 1 });
      });
      redraft();
      expect(await pollTriageAnswers(t.ctx)).toEqual({ watched: 1, retriaged: 1, unreadable: 0 });
      const stdin = t.steps.requests.at(-1)?.stdinText;
      expect(stdin).toContain('The checkout');
      expect(stdin).toContain('Blue');
    });
  });

  describe('the chat link', () => {
    it("a role on some app's repository links; one on the control repository alone does not", async () => {
      const isMember = isMemberFor(t.ctx);
      expect(await isMember(CONTROL_WRITER)).toBe(false);
      expect(await isMember(APP_PERSON)).toBe(false);
      appRole('read');
      expect(await isMember(APP_PERSON)).toBe(true);
      down();
      expect(await isMember(APP_PERSON)).toBe(false);
    });
  });

  it('below-ship needs no change: only the configured owner is Ship, whichever repository is read', async () => {
    appRole('admin');
    const blocked = async (id: number) => belowShip(t.ctx, { requester: (await db.store.personId(id)).id });
    expect(await blocked(CONTROL_WRITER)).toBe(true);
    expect(await blocked(APP_PERSON)).toBe(true);
    expect(await blocked(OWNER.id)).toBe(false);
  });

  it("switch off: the levels decide as before and no role is read on the app's repository", async () => {
    policy({ autoAccept: [RULE], acceptFromTracker: true }, false);
    appRole('admin');
    const spy = vi.spyOn(forge, 'permission');
    try {
      const ruled = await filed(CONTROL_WRITER);
      expect(ruled).toMatchObject({ gated: false, requestOrigin: 'level:build' });
      expect((await filed(APP_PERSON)).gated).toBe(true);
      await triaged(ruled.key);
      expect((await tick()).byRule).toEqual([ruled.key]);

      policy({ acceptFromTracker: true }, false);
      const item = await asked(OWNER.id, 'build');
      // The gated issue above is triaged first.
      await triageNextOf(item.key);
      says(item.key, APP_PERSON);
      expect((await tick()).byTracker).toEqual([]);
      says(item.key, CONTROL_WRITER);
      expect((await tick()).byTracker).toEqual([item.key]);
      const [run] = await runs(item.id);
      if (!run) throw new Error('no run');
      expect(await acceptedForAutoMerge(t.ctx, run)).toBe(false);
      policy({ autoAccept: [RULE] }, false);
      expect(await acceptedForAutoMerge(t.ctx, run)).toBe(true);

      const said = (forgeId: number) =>
        ({ id: 1, author: { forgeId, reason: 'user' }, createdAt: new Date(), body: 'Yes' }) as ItemComment;
      expect(await actsAsAnswer(t.ctx, said(CONTROL_WRITER), CONTROL_WRITER, 'my-app')).toBe(true);
      expect(await actsAsAnswer(t.ctx, said(APP_PERSON), APP_PERSON, 'my-app')).toBe(false);
      expect(await isMemberFor(t.ctx)(CONTROL_WRITER)).toBe(true);
      expect(await isMemberFor(t.ctx)(APP_PERSON)).toBe(false);

      expect(spy.mock.calls.length).toBeGreaterThan(0);
      expect(spy.mock.calls.every(([repo]) => repo.name === control.name)).toBe(true);
    } finally {
      spy.mockRestore();
    }
  });

  /** Triages until `key` is: earlier items may still wait for it. */
  async function triageNextOf(key: string) {
    for (;;) {
      t.steps.push({ result: { ok: true, turns: 1, permissionDenials: 0, structured: BRIEF } });
      const got = await triageNext(t.ctx);
      if (got === key) return;
      if (got === null) throw new Error(`${key} was not triaged`);
    }
  }
});

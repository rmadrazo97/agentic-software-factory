// AU-2 (plan-autonomy §3; proposed decision 87): the routing tracker. Off (no app tracker, no
// `tracker.updates`): every call reaches the control tracker unchanged and the cursor keeps its own
// format (X-1). On: an app's request is filed in the app's own tracker, an event item never is, a
// request for an app without one carries `app:<name>` in the control tracker; keys route by prefix;
// the poll reads every tracker under one cursor and a failing app tracker never stops the control
// tracker's poll; an app tracker is polled only while its app takes requests; two apps on one
// prefix, or an app on the control tracker's repository, get no app tracker (fail closed).
import type { EffectiveConfig, Repo } from '@asf/api';
import { FakeTracker } from '@asf/seams/fakes';
import { describe, expect, it } from 'vitest';
import { effectiveConfig, RecordingLogger } from '../intake/testing/harness.js';
import {
  appTrackerRefs,
  LABEL_OK_RECHECK_MS,
  LABEL_RECHECK_MS,
  parseRoutedCursor,
  type RoutedPage,
  routedTracker,
} from './app-trackers.js';
import { pollTrackerItems } from './poll.js';
import { MemoryItems, TablePeople } from './testing/memory.js';

const WEB: Repo = { owner: 'owner', name: 'web' };
const API: Repo = { owner: 'owner', name: 'api' };
const CONTROL: Repo = { owner: 'owner', name: 'tracker' };

function config(o: { trackers?: string[]; noRequest?: string[] } = {}): EffectiveConfig {
  const c = effectiveConfig({ web: WEB, api: API }, o.noRequest ?? []);
  for (const app of o.trackers ?? []) {
    const a = c.apps[app];
    if (a) a.tracker = 'issues';
  }
  return c;
}

function setup(o: { trackers?: string[]; noRequest?: string[]; updatesOn?: boolean } = {}) {
  const base = new FakeTracker();
  const made: { repo: Repo; prefix: string; tracker: FakeTracker }[] = [];
  const warnings: string[] = [];
  const clock = { ms: Date.UTC(2026, 11, 9, 9) };
  let current: EffectiveConfig | null = config(o);
  const routed = routedTracker({
    base,
    baseRepo: CONTROL,
    config: () => current,
    make: (repo, prefix) => {
      const tracker = new FakeTracker({ keyPrefix: prefix, idBase: 200_000 * (made.length + 1) });
      made.push({ repo, prefix, tracker });
      return tracker;
    },
    ...(o.updatesOn ? { updatesOn: true } : {}),
    warn: (e, d) => warnings.push(`${e}:${d.app ?? ''}`),
    now: () => clock.ms,
  });
  return {
    clock,
    base,
    made,
    routed,
    warnings,
    setConfig: (c: EffectiveConfig | null) => {
      current = c;
    },
    app: (app: string) => routed.forApp(app) as FakeTracker,
  };
}

describe('routedTracker: off (X-1)', () => {
  it('files a request in the control tracker with no app label, and builds no app tracker', async () => {
    const s = setup();
    const f = await s.routed.create({ kind: 'request', app: 'web', title: 't', body: 'b' });
    expect(f.key).toBe('GH-1');
    expect(s.base.createdLabels.get('GH-1')).toEqual(['factory']);
    expect(s.made).toEqual([]);
  });

  it("keeps the control tracker's cursor format and reads only the control tracker", async () => {
    const s = setup();
    s.base.fileAs({ kind: 'person', forgeId: 7 }, { title: 't', body: 'b' });
    const r = await s.routed.changedSince(null);
    expect(r.cursor).toMatch(/^fake:\d+$/);
    expect(r.items.map((i) => i.key)).toEqual(['GH-1']);
    expect(s.made).toEqual([]);
  });

  it('with tracker.updates on, a request in the control tracker carries app:<name>', async () => {
    const s = setup({ updatesOn: true });
    await s.routed.create({ kind: 'request', app: 'api', title: 't', body: 'b' });
    expect(s.base.createdLabels.get('GH-1')).toEqual(['factory', 'app:api']);
  });
});

describe('routedTracker: app trackers', () => {
  it("files an app's request in its own tracker (key <APP>-n); another app's in the control tracker with its label", async () => {
    const s = setup({ trackers: ['web'] });
    const a = await s.routed.create({ kind: 'request', app: 'web', title: 'Make it blue', body: 'b' });
    expect(a.key).toBe('WEB-1');
    expect(s.made.map((m) => [m.repo, m.prefix])).toEqual([[WEB, 'WEB']]);
    expect(s.base.written).toEqual([]);
    const b = await s.routed.create({ kind: 'request', app: 'api', title: 't', body: 'b' });
    expect(b.key).toBe('GH-1');
    expect(s.base.createdLabels.get('GH-1')).toEqual(['factory', 'app:api']);
  });

  it('never files an event item in an app tracker (an advisory stays in the control tracker)', async () => {
    const s = setup({ trackers: ['web'] });
    const f = await s.routed.create({
      kind: 'event',
      app: 'web',
      event: { kind: 'security-update', severity: 'high' },
    });
    expect(f.key).toBe('GH-1');
    expect(s.app('web').written).toEqual([]);
  });

  it('routes every per-key call by prefix; a control key stays with the control tracker', async () => {
    const s = setup({ trackers: ['web'] });
    const web = s.app('web');
    const wk = web.fileAs({ kind: 'person', forgeId: 7 }, { title: 'web title', body: 'web body' });
    const gk = s.base.fileAs({ kind: 'bot' }, { title: 'gh title', body: 'gh body' });
    expect((await s.routed.rawText(wk)).title).toBe('web title');
    expect((await s.routed.rawText(gk)).title).toBe('gh title');
    expect(await s.routed.authorOf(wk)).toEqual({ forgeId: 7, reason: 'user' });
    expect(await s.routed.authorOf(gk)).toEqual({ forgeId: null, reason: 'bot' });
    expect(s.routed.url(wk)).toBe('https://github.com/tracker/issues/1');
    await s.routed.comment?.(wk, 'On it');
    expect(web.commentsOn(wk)).toEqual(['On it']);
    expect(s.base.commentsOn(gk)).toEqual([]);
    expect(await s.routed.setMerged(wk, 'https://github.com/owner/web/pull/3')).toBe('set');
    const facts = await s.routed.facts([gk, wk]);
    expect(facts.map((f) => [f.key, f.status])).toEqual([
      [gk, 'open'],
      [wk, 'merged'],
    ]);
  });

  // Autonomy review fixes (AU-1 x AU-2): the routing tracker passes `acceptSignals` through, by key.
  it("reads an item's /accept signals from its own tracker (app or control)", async () => {
    const s = setup({ trackers: ['web'] });
    const web = s.app('web');
    const wk = web.fileAs({ kind: 'person', forgeId: 7 }, { title: 'w', body: 'b' });
    const gk = s.base.fileAs({ kind: 'person', forgeId: 7 }, { title: 'g', body: 'b' });
    const at = new Date('2026-12-01T10:00:00Z');
    web.signal(wk, { kind: 'comment', actor: { kind: 'person', forgeId: 7 }, login: 'owner', at });
    s.base.signal(gk, { kind: 'label', actor: { kind: 'person', forgeId: 7 }, login: 'owner', at });
    expect(typeof s.routed.acceptSignals).toBe('function');
    expect(await s.routed.acceptSignals?.(wk)).toEqual([{ kind: 'comment', actorId: 7, actorLogin: 'owner', at }]);
    expect(await s.routed.acceptSignals?.(gk)).toEqual([{ kind: 'label', actorId: 7, actorLogin: 'owner', at }]);
  });

  it('polls both trackers under one cursor; app items are placed by their repository', async () => {
    const s = setup({ trackers: ['web'] });
    const web = s.app('web');
    web.fileAs({ kind: 'person', forgeId: 7 }, { title: 't', body: 'b', appLabels: ['api'] });
    s.base.fileAs({ kind: 'person', forgeId: 7 }, { title: 't', body: 'b', appLabels: ['api'] });
    const r = await s.routed.changedSince(null);
    expect(r.items.map((i) => [i.key, i.appLabels])).toEqual([
      ['GH-1', ['api']],
      ['WEB-1', ['web']],
    ]);
    expect(r.cursor).toMatch(/^at1\|fake:\d+\|WEB=fake:\d+$/);
    expect(parseRoutedCursor(r.cursor)).toEqual({
      base: expect.stringMatching(/^fake:/),
      apps: new Map([['WEB', expect.stringMatching(/^fake:/)]]),
    });
    expect(r.cursor.length).toBeLessThanOrEqual(512);
  });

  it("a failing app tracker keeps its cursor and never stops the control tracker's poll", async () => {
    const s = setup({ trackers: ['web'] });
    const web = s.app('web');
    web.fileAs({ kind: 'person', forgeId: 7 }, { title: 't', body: 'b' });
    const first = await s.routed.changedSince(null);
    const webCursor = parseRoutedCursor(first.cursor).apps.get('WEB');
    web.changedSince = async () => {
      throw new Error('down');
    };
    s.base.advance();
    s.base.fileAs({ kind: 'person', forgeId: 7 }, { title: 't', body: 'b' });
    const second = await s.routed.changedSince(first.cursor);
    expect(second.items.map((i) => i.key)).toEqual(['GH-1']);
    expect(parseRoutedCursor(second.cursor).apps.get('WEB')).toBe(webCursor);
    expect(s.warnings).toEqual(['tracker.app-tracker-poll-failed:web']);
    // SW-3: the answer names the tracker it did not read; one that read all has no such field.
    expect((second as RoutedPage).unread).toEqual(['WEB']);
    expect(first).not.toHaveProperty('unread');
  });

  it('SW-3: an issue waiting in a repository the App lost is not taken for a deleted one', async () => {
    const s = setup({ trackers: ['web'] });
    const web = s.app('web');
    const key = web.fileAs({ kind: 'person', forgeId: 7 }, { title: 't', body: 'b' });
    const on = config({ trackers: ['web'] });
    const applied = { ...on, policy: { ...on.policy, access: { fromGitHub: true } } } as EffectiveConfig;
    let readable = false;
    const store = new MemoryItems();
    const ctx = {
      tracker: s.routed,
      store: Object.assign(store, { personId: async () => ({ id: 'opaque-7' }) }),
      people: new TablePeople({}),
      log: new RecordingLogger(),
      factory: { current: () => applied },
      config: { owner: { id: 1, login: 'owner' } },
      forge: {
        permission: async () => {
          if (!readable) throw new Error('down');
          return { permission: 'write', roleName: 'write' };
        },
      },
    } as unknown as Parameters<typeof pollTrackerItems>[0];
    expect(await pollTrackerItems(ctx)).toMatchObject({ recorded: 0, unreadable: 1 });
    // As the adapter reads a lost repository: the listing fails, and each issue is simply not there.
    const { changedSince, facts } = web;
    web.changedSince = async () => {
      throw new Error('not found');
    };
    web.facts = async () => [];
    readable = true;
    for (let i = 0; i < 2; i += 1)
      expect(await pollTrackerItems(ctx)).toMatchObject({ recorded: 0, gated: 0, unreadable: 1 });
    Object.assign(web, { changedSince, facts });
    expect(await pollTrackerItems(ctx)).toEqual({ seen: 1, recorded: 1, gated: 0, unplaced: 0 });
    expect(store.refs.map((x) => [x.key, x.app, x.gated])).toEqual([[key, 'web', false]]);
  });

  it('is not polled while its app takes no requests (its items could not be placed); its cursor is kept', async () => {
    const s = setup({ trackers: ['web'] });
    s.app('web').fileAs({ kind: 'person', forgeId: 7 }, { title: 't', body: 'b' });
    const first = await s.routed.changedSince(null);
    s.setConfig(config({ trackers: ['web'], noRequest: ['web'] }));
    s.app('web').advance();
    s.app('web').fileAs({ kind: 'person', forgeId: 7 }, { title: 't', body: 'b' });
    const second = await s.routed.changedSince(first.cursor);
    expect(second.items.map((i) => i.key)).toEqual([]);
    expect(parseRoutedCursor(second.cursor).apps.get('WEB')).toBe(parseRoutedCursor(first.cursor).apps.get('WEB'));
  });

  it('a polled app item runs on its app and is gated by its author, as any polled item (inv-71)', async () => {
    const s = setup({ trackers: ['web'] });
    const web = s.app('web');
    const mine = web.fileAs({ kind: 'person', forgeId: 7 }, { title: 't', body: 'b' });
    const stranger = web.fileAs({ kind: 'person', forgeId: 99 }, { title: 't', body: 'b' });
    const store = new MemoryItems();
    const ctx = {
      tracker: s.routed,
      store,
      people: new TablePeople({ 7: 'build' }),
      log: new RecordingLogger(),
      factory: { current: () => config({ trackers: ['web'] }) },
    } as unknown as Parameters<typeof pollTrackerItems>[0];
    const r = await pollTrackerItems(ctx);
    expect(r).toMatchObject({ recorded: 2, gated: 1, unplaced: 0 });
    expect(store.refs.map((x) => [x.key, x.app, x.gated])).toEqual([
      [mine, 'web', false],
      [stranger, 'web', true],
    ]);
    expect(store.cursor).toMatch(/^at1\|/);
  });
});

describe('appTrackerRefs', () => {
  it('derives the prefix from the app name', () => {
    expect(appTrackerRefs(config({ trackers: ['web', 'api'] }), 'GH')).toEqual([
      { app: 'api', repo: API, keyPrefix: 'API' },
      { app: 'web', repo: WEB, keyPrefix: 'WEB' },
    ]);
  });

  it("leaves out an app whose prefix is the control tracker's, and an app on the control tracker's repository", () => {
    expect(appTrackerRefs(config({ trackers: ['web'] }), 'WEB')).toEqual([]);
    const c = config({ trackers: ['web'] });
    expect(appTrackerRefs(c, 'GH', WEB)).toEqual([]);
  });

  it('leaves out both apps of a shared prefix (fail closed)', () => {
    const c = effectiveConfig({ 'my-app': WEB, myapp: API });
    for (const a of Object.values(c.apps)) a.tracker = 'issues';
    expect(appTrackerRefs(c, 'GH')).toEqual([]);
  });

  it('none without an applied config', () => {
    expect(appTrackerRefs(null, 'GH')).toEqual([]);
  });
});

describe('issue #35: the poll label on each app tracker', () => {
  it('off (no app tracker): nothing is checked and nothing is listed', async () => {
    const s = setup();
    await s.routed.changedSince(null);
    expect(s.base.ensureLabelCalls).toBe(0);
    expect(s.routed.appLabels()).toEqual([]);
  });

  it('a missing label is created before the first poll; the poll goes on', async () => {
    const s = setup({ trackers: ['web'] });
    const web = s.app('web');
    expect(s.routed.appLabels()).toEqual([{ app: 'web', repo: WEB, state: 'unknown' }]);
    web.pollLabel = 'absent';
    web.fileAs({ kind: 'person', forgeId: 7 }, { title: 't', body: 'b' });
    const first = await s.routed.changedSince(null);
    expect(first.items.map((i) => i.key)).toEqual(['WEB-1']);
    expect(web.labelsCreated).toBe(1);
    expect(s.routed.appLabels()).toEqual([{ app: 'web', repo: WEB, state: 'ok' }]);
    expect(s.warnings).toEqual(['tracker.app-tracker-label-created:web']);
    // Once there, it is not checked again within the hour (no call per poll).
    s.clock.ms += LABEL_OK_RECHECK_MS - 1;
    await s.routed.changedSince(first.cursor);
    expect(web.ensureLabelCalls).toBe(1);
    // An hour on it is checked again; deleted meanwhile, it is made again.
    s.clock.ms += 1;
    web.pollLabel = 'absent';
    await s.routed.changedSince(first.cursor);
    expect(web.ensureLabelCalls).toBe(2);
    expect(web.labelsCreated).toBe(2);
    // The control tracker is never asked.
    expect(s.base.ensureLabelCalls).toBe(0);
  });

  it('refused (no Issues write): missing, logged once, tried again 15 minutes on, the poll goes on', async () => {
    const s = setup({ trackers: ['web'] });
    const web = s.app('web');
    web.pollLabel = 'refused';
    web.fileAs({ kind: 'person', forgeId: 7 }, { title: 't', body: 'b' });
    const first = await s.routed.changedSince(null);
    expect(first.items.map((i) => i.key)).toEqual(['WEB-1']);
    expect(s.routed.appLabels()).toEqual([{ app: 'web', repo: WEB, state: 'missing' }]);
    // Not every poll: only once 15 minutes have passed.
    s.clock.ms += LABEL_RECHECK_MS - 1;
    await s.routed.changedSince(first.cursor);
    expect(web.ensureLabelCalls).toBe(1);
    s.clock.ms += 1;
    await s.routed.changedSince(first.cursor);
    expect(web.ensureLabelCalls).toBe(2);
    expect(s.warnings).toEqual(['tracker.app-tracker-label-missing:web']);
    // The owner gives the App Issues write: the next check creates it.
    web.pollLabel = 'absent';
    s.clock.ms += LABEL_RECHECK_MS;
    await s.routed.changedSince(first.cursor);
    expect(s.routed.appLabels()).toEqual([{ app: 'web', repo: WEB, state: 'ok' }]);
    expect(s.warnings).toEqual(['tracker.app-tracker-label-missing:web', 'tracker.app-tracker-label-created:web']);
  });

  it('a failed check is unknown and never stops the poll', async () => {
    const s = setup({ trackers: ['web'] });
    const web = s.app('web');
    web.pollLabel = 'fail';
    web.fileAs({ kind: 'person', forgeId: 7 }, { title: 't', body: 'b' });
    const first = await s.routed.changedSince(null);
    expect(first.items.map((i) => i.key)).toEqual(['WEB-1']);
    expect(s.routed.appLabels()).toEqual([{ app: 'web', repo: WEB, state: 'unknown' }]);
    expect(s.warnings).toEqual(['tracker.app-tracker-label-unchecked:web']);
    // Backed off as for a refusal: the forge back, the check 15 minutes on finds it.
    web.pollLabel = 'present';
    await s.routed.changedSince(first.cursor);
    expect(web.ensureLabelCalls).toBe(1);
    s.clock.ms += LABEL_RECHECK_MS;
    await s.routed.changedSince(first.cursor);
    expect(s.routed.appLabels()).toEqual([{ app: 'web', repo: WEB, state: 'ok' }]);
  });

  it('an app that takes no requests is not polled, so its label stays unchecked (never reported ok)', async () => {
    const s = setup({ trackers: ['web'], noRequest: ['web'] });
    s.app('web').pollLabel = 'absent';
    await s.routed.changedSince(null);
    expect(s.app('web').ensureLabelCalls).toBe(0);
    expect(s.routed.appLabels()).toEqual([{ app: 'web', repo: WEB, state: 'unknown' }]);
  });
});

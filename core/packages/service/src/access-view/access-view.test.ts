// SA-5 (spec SA/RV §5.1, §7 "service SA"): the Security & access reads. Invented people, apps and
// repositories only.
import {
  AccessChecksOutputSchema,
  AccessDecisionsOutputSchema,
  AccessPeopleOutputSchema,
  type GitHubRole,
  HTTP_ACTION_NAMES,
  type LogEntryInput,
  OPTIONAL_ACTIONS,
  type Repo,
  type RunLogEntry,
  USER_TOKEN_HEADER,
  type WorkItem,
} from '@asf/api';
import type { Collaborators } from '@asf/seams';
import { afterEach, describe, expect, it } from 'vitest';
import { ACTION_OWNERS, type Caller, type ServiceLogger } from '../context.js';
import { createHttpApi, type HttpApi } from '../http.js';
import { createRoleGate, ROLE_GATE_REFUSALS } from '../people/role-gate.js';
import { createRefusalThrottle, recordRoleRefusal } from '../people/role-refusal.js';
import type { RoleReading } from '../people/roles.js';
import { type AccessViewDeps, createAccessView, LAST_GOOD_MS, PEOPLE_CACHE_MS } from './index.js';
import { PROBE_CACHE_MS, probeDeviceFlowOnce } from './probe.js';
import { DECISION_EVENTS, doorOfActor, meaningOf } from './verbs.js';

const OWNER = { login: 'kestrel', id: 1001 };
const WREN = { login: 'wren-a', id: 2002 };
const STRANGER = { login: 'passer-by', id: 3003 };
const CONTROL: Repo = { owner: 'kestrel', name: 'factory-control' };
const APPS = {
  bakery: { repo: { owner: 'kestrel', name: 'bakery-site' } },
  ledger: { repo: { owner: 'tally-co', name: 'ledger' } },
} as const;
const OWNER_P = '11111111-1111-4111-8111-111111111111';
const WREN_P = '22222222-2222-4222-8222-222222222222';
const GONE_P = '33333333-3333-4333-8333-333333333333';
const ITEM_B = '44444444-4444-4444-8444-444444444444';
const ITEM_L = '55555555-5555-4555-8555-555555555555';

type RoleTable = Record<number, Record<string, GitHubRole | null | 'unreadable'>>;

interface Harness {
  deps: AccessViewDeps;
  forgeCalls: string[];
  roleCalls: string[];
  storeCalls: string[];
  clock: { t: number };
  set: {
    on(v: boolean): void;
    lists(v: Record<string, Collaborators | 'fail'>): void;
    roles(v: RoleTable): void;
    log(v: RunLogEntry[]): void;
  };
}

const quiet: ServiceLogger = { info() {}, warn() {}, error() {} };

function harness(over: Partial<AccessViewDeps> = {}): Harness {
  let on = true;
  let lists: Record<string, Collaborators | 'fail'> = {};
  let roles: RoleTable = {};
  let log: RunLogEntry[] = [];
  const forgeCalls: string[] = [];
  const roleCalls: string[] = [];
  const storeCalls: string[] = [];
  const clock = { t: Date.parse('2026-12-22T10:00:00.000Z') };
  const items: Record<string, WorkItem> = {
    [ITEM_B]: { id: ITEM_B, key: 'BAK-4', app: 'bakery' } as WorkItem,
    [ITEM_L]: { id: ITEM_L, key: 'LED-9', app: 'ledger' } as WorkItem,
  };
  const opaque: Record<string, number> = { [OWNER_P]: OWNER.id, [WREN_P]: WREN.id };
  const deps: AccessViewDeps = {
    owner: OWNER,
    controlRepo: CONTROL,
    apps: () => APPS,
    rolesOn: () => on,
    roles: {
      async roleFor(id, repo, o): Promise<RoleReading> {
        roleCalls.push(`${id}:${repo.name}:${o?.cached === true ? 'cached' : 'live'}`);
        const r = roles[id]?.[repo.name];
        if (r === 'unreadable') return { kind: 'unreadable' };
        return r ? { kind: 'role', role: r } : { kind: 'none' };
      },
    },
    forge: {
      async collaborators(repo) {
        forgeCalls.push(repo.name);
        const l = lists[repo.name];
        if (l === undefined || l === 'fail') throw new Error('forge down');
        return l;
      },
    },
    // Reads only: any other store call would fail the test (logins are never stored).
    store: new Proxy(
      {
        async recentLog(f: { events: readonly string[]; limit?: number }) {
          storeCalls.push('recentLog');
          return log.filter((r) => f.events.includes(r.event)).slice(0, f.limit ?? 1000);
        },
        async getWorkItems(ids: readonly string[]) {
          storeCalls.push('getWorkItems');
          return ids.flatMap((i) => (items[i] ? [items[i]] : []));
        },
        async forgeIdOf(id: string) {
          storeCalls.push('forgeIdOf');
          return opaque[id] ?? null;
        },
      },
      {
        get(target, name) {
          if (typeof name === 'string' && !(name in target)) throw new Error(`store.${name} called`);
          return target[name as keyof typeof target];
        },
      },
    ) as AccessViewDeps['store'],
    identityApp: { clientId: 'Iv23liSignIn01', kind: 'github-app', slug: 'factory-signin-demo' },
    reviewApp: { clientId: 'Iv23liReview01' },
    fetch: async () => new Response(JSON.stringify({ error: 'device_flow_disabled' }), { status: 400 }),
    now: () => clock.t,
    log: quiet,
    ...over,
  };
  return {
    deps,
    forgeCalls,
    roleCalls,
    storeCalls,
    clock,
    set: {
      on: (v) => {
        on = v;
      },
      lists: (v) => {
        lists = v;
      },
      roles: (v) => {
        roles = v;
      },
      log: (v) => {
        log = v;
      },
    },
  };
}

const cli = (user?: { login: string; id: number }): Caller => ({
  door: 'cli',
  owner: OWNER,
  actor: `owner:${OWNER.id}@cli`,
  ...(user ? { user } : {}),
});
const consoleCaller: Caller = { door: 'console', owner: OWNER, actor: `owner:${OWNER.id}@console` };

const LISTS: Record<string, Collaborators> = {
  'factory-control': {
    people: [
      { id: OWNER.id, login: OWNER.login, roleName: 'admin' },
      { id: WREN.id, login: WREN.login, roleName: 'read' },
    ],
    more: false,
  },
  'bakery-site': {
    people: [
      { id: OWNER.id, login: OWNER.login, roleName: 'admin' },
      { id: WREN.id, login: WREN.login, roleName: 'write' },
    ],
    more: false,
  },
  ledger: {
    people: [
      { id: OWNER.id, login: OWNER.login, roleName: 'admin' },
      { id: 4004, login: 'ledger-only', roleName: 'maintain' },
    ],
    more: false,
  },
};

let n = 0;
function row(
  event: RunLogEntry['event'],
  data: unknown,
  actor: string,
  workItemId: string | null = null,
  at = '2026-12-22T09:00:00.000Z',
): RunLogEntry {
  n++;
  return {
    id: 10_000 - n,
    at: new Date(at),
    event,
    data,
    actor,
    workItemId,
    runId: null,
    stepId: null,
    decision: event.endsWith('refused') ? 'refused' : 'ok',
    reason: null,
  } as RunLogEntry;
}

describe('accessPeople', () => {
  it('switch off: the owner only, and no forge call (collaborators or roles)', async () => {
    const h = harness();
    h.set.on(false);
    h.set.lists(LISTS);
    const view = createAccessView(h.deps);
    const out = await view.people({}, cli(WREN), WREN);
    expect(AccessPeopleOutputSchema.parse(out)).toEqual({
      fromGitHub: false,
      owner: OWNER,
      readAt: null,
      apps: [],
      people: [],
      hiddenApps: 0,
      more: false,
    });
    expect(h.forgeCalls).toEqual([]);
    expect(h.roleCalls).toEqual([]);
    // The console with nobody signed in is served too while the switch is off.
    expect((await view.people({}, consoleCaller, null)).fromGitHub).toBe(false);
  });

  it('the owner sees every app with no role read; people are the union, sorted by login', async () => {
    const h = harness();
    h.set.lists(LISTS);
    const out = AccessPeopleOutputSchema.parse(await createAccessView(h.deps).people({}, cli(), null));
    expect(h.roleCalls).toEqual([]);
    expect(out.apps).toEqual([
      { app: null, repo: CONTROL, control: true, state: 'ok', personal: true },
      { app: 'bakery', repo: APPS.bakery.repo, control: false, state: 'ok', personal: true },
      { app: 'ledger', repo: APPS.ledger.repo, control: false, state: 'ok', personal: false },
    ]);
    expect(out.people.map((p) => p.login)).toEqual(['kestrel', 'ledger-only', 'wren-a']);
    expect(out.people.find((p) => p.login === 'wren-a')?.roles).toEqual([
      { app: null, role: 'read' },
      { app: 'bakery', role: 'write' },
    ]);
    expect(out).toMatchObject({ fromGitHub: true, hiddenApps: 0, more: false, readAt: '2026-12-22T10:00:00.000Z' });
  });

  it('a viewer sees only the apps they hold read on; hiddenApps counts the rest; their people only', async () => {
    const h = harness();
    h.set.lists(LISTS);
    h.set.roles({ [WREN.id]: { 'factory-control': 'read', 'bakery-site': 'write', ledger: null } });
    const out = AccessPeopleOutputSchema.parse(await createAccessView(h.deps).people({}, cli(WREN), WREN));
    expect(out.apps.map((a) => a.app)).toEqual([null, 'bakery']);
    expect(out.hiddenApps).toBe(1);
    // `ledger-only` is on the hidden app only: never named.
    expect(out.people.map((p) => p.login)).toEqual(['kestrel', 'wren-a']);
    expect(h.forgeCalls.sort()).toEqual(['bakery-site', 'factory-control']);
    expect(h.roleCalls.every((c) => c.endsWith(':cached'))).toBe(true);
  });

  it('collaborator lists are cached 60 s and read once for parallel calls (single-flight)', async () => {
    const h = harness();
    h.set.lists(LISTS);
    const view = createAccessView(h.deps);
    await Promise.all([view.people({}, cli(), null), view.people({}, cli(), null)]);
    expect(h.forgeCalls.length).toBe(3);
    h.clock.t += PEOPLE_CACHE_MS - 1;
    await view.people({}, cli(), null);
    expect(h.forgeCalls.length).toBe(3);
    h.clock.t += 1;
    await view.people({}, cli(), null);
    expect(h.forgeCalls.length).toBe(6);
  });

  it('an unreadable repo: state unreadable, no roles there, its last logins kept (24 h); GitHub not answering', async () => {
    const h = harness();
    h.set.lists(LISTS);
    const view = createAccessView(h.deps);
    await view.people({}, cli(), null);
    h.clock.t += PEOPLE_CACHE_MS;
    h.set.lists({ ...LISTS, ledger: 'fail' });
    const failedAt = h.clock.t;
    const out = AccessPeopleOutputSchema.parse(await view.people({}, cli(), null));
    expect(out.apps.find((a) => a.app === 'ledger')?.state).toBe('unreadable');
    const only = out.people.find((p) => p.login === 'ledger-only');
    expect(only?.roles).toEqual([]);
    expect(out.people.find((p) => p.login === 'kestrel')?.roles.map((r) => r.app)).toEqual([null, 'bakery']);
    const checks = AccessChecksOutputSchema.parse(await view.checks({}, cli(), null));
    expect(checks).toMatchObject({ github: 'not-answering', since: new Date(failedAt).toISOString() });

    // After 24 hours the last list no longer names anyone.
    h.clock.t += LAST_GOOD_MS;
    h.set.lists({ ...LISTS, ledger: 'fail', 'factory-control': 'fail', 'bakery-site': 'fail' });
    const late = AccessPeopleOutputSchema.parse(await view.people({}, cli(), null));
    expect(late.apps.every((a) => a.state === 'unreadable')).toBe(true);
    expect(late.people).toEqual([]);
    expect(late.readAt).toBeNull();

    // GitHub answers again: ok, no `since`.
    h.set.lists(LISTS);
    await view.people({}, cli(), null);
    expect(AccessChecksOutputSchema.parse(await view.checks({}, cli(), null))).toMatchObject({ github: 'ok' });
    expect((await view.checks({}, cli(), null)).since).toBeUndefined();
  });

  it('GitHub stays not-answering while any read of a call fails, whichever finishes last', async () => {
    const h = harness();
    // The first repo in the list fails; the two after it answer.
    h.set.lists({ ...LISTS, 'factory-control': 'fail' });
    const view = createAccessView(h.deps);
    await view.people({}, cli(), null);
    const first = AccessChecksOutputSchema.parse(await view.checks({}, cli(), null));
    expect(first).toMatchObject({ github: 'not-answering' });
    h.clock.t += PEOPLE_CACHE_MS;
    await view.people({}, cli(), null);
    // Still failing: the same `since`, no flicker.
    expect(await view.checks({}, cli(), null)).toEqual(first);
    // Switch off: no read, so no change either way.
    h.set.on(false);
    await view.people({}, cli(), null);
    expect(await view.checks({}, cli(), null)).toEqual(first);
  });

  it('a forge with no collaborators read: every repo unreadable (fail closed)', async () => {
    const h = harness({ forge: {} });
    const out = AccessPeopleOutputSchema.parse(await createAccessView(h.deps).people({}, cli(), null));
    expect(out.apps.every((a) => a.state === 'unreadable')).toBe(true);
    expect(out.people).toEqual([]);
  });

  it('entries off their shape are dropped; more is passed on', async () => {
    const h = harness();
    h.set.lists({
      ...LISTS,
      ledger: {
        people: [
          { id: 4004, login: 'ledger-only', roleName: 'maintain' },
          { id: -1, login: 'bad-id', roleName: 'read' },
          { id: 5005, login: 'bad login!', roleName: 'read' },
          { id: 6006, login: 'custom', roleName: 'owner' as GitHubRole },
        ],
        more: true,
      },
    });
    const out = AccessPeopleOutputSchema.parse(await createAccessView(h.deps).people({}, cli(), null));
    expect(out.people.map((p) => p.login)).toEqual(['kestrel', 'ledger-only', 'wren-a']);
    expect(out.more).toBe(true);
  });

  it('switch on: the console with nobody signed in is refused sign-in-again; no forge call', async () => {
    const h = harness();
    h.set.lists(LISTS);
    const view = createAccessView(h.deps);
    await expect(view.people({}, consoleCaller, null)).rejects.toMatchObject({ rule: 'sign-in-again' });
    await expect(view.decisions({}, consoleCaller, null)).rejects.toMatchObject({ rule: 'sign-in-again' });
    // `accessChecks` too (`context/security.md`): no client ID served, no device-flow probe.
    let probed = 0;
    const quietView = createAccessView({
      ...h.deps,
      fetch: async () => {
        probed++;
        return new Response('{}', { status: 400 });
      },
    });
    await expect(quietView.checks({}, consoleCaller, null)).rejects.toMatchObject({ rule: 'sign-in-again' });
    expect(probed).toBe(0);
    expect(h.forgeCalls).toEqual([]);
  });
});

describe('accessChecks', () => {
  it('the sign-in and review Apps, the fixed callbacks, no MCP door yet; the same with the switch off', async () => {
    const h = harness();
    const view = createAccessView(h.deps);
    const on = AccessChecksOutputSchema.parse(await view.checks({}, cli(), null));
    expect(on).toEqual({
      signIn: {
        clientId: 'Iv23liSignIn01',
        kind: 'github-app',
        slug: 'factory-signin-demo',
        deviceFlow: 'off',
        checkedAt: '2026-12-22T10:00:00.000Z',
        callbacks: [
          { url: 'http://127.0.0.1/_console/signin/callback', use: 'console-local' },
          { url: 'http://127.0.0.1/callback', use: 'mcp-local' },
          { url: 'http://localhost/callback', use: 'mcp-local' },
        ],
      },
      reviewApp: { clientId: 'Iv23liReview01', deviceFlow: 'off' },
      mcp: { public: null },
      github: 'ok',
    });
    h.set.on(false);
    expect(await view.checks({}, cli(), null)).toEqual(on);
    expect(h.forgeCalls).toEqual([]);
  });

  it('no Apps configured: both null, and nothing is probed', async () => {
    let probes = 0;
    const h = harness({
      identityApp: undefined,
      reviewApp: undefined,
      fetch: async () => {
        probes++;
        return new Response('{}');
      },
    });
    const out = AccessChecksOutputSchema.parse(await createAccessView(h.deps).checks({}, cli(), null));
    expect(out).toMatchObject({ signIn: null, reviewApp: null });
    expect(probes).toBe(0);
  });

  it('the device-flow probe: once per 15 minutes per client, single-flight, failures cached too', async () => {
    const sent: string[] = [];
    let answer: () => Promise<Response> = async () => new Response(JSON.stringify({ device_code: 'dc' }));
    const h = harness({
      fetch: async (url, init) => {
        expect(url).toBe('https://github.com/login/device/code');
        expect(String(init.body)).toMatch(/^client_id=Iv23li/);
        expect(String(init.body)).not.toMatch(/secret/);
        sent.push(new URLSearchParams(String(init.body)).get('client_id') ?? '');
        return answer();
      },
    });
    const view = createAccessView(h.deps);
    const [a] = await Promise.all([view.checks({}, cli(), null), view.checks({}, cli(), null)]);
    expect(sent.sort()).toEqual(['Iv23liReview01', 'Iv23liSignIn01']);
    // The review App with device flow on is shown as it is (the screen prints it as a problem).
    expect(a.reviewApp?.deviceFlow).toBe('on');
    h.clock.t += PROBE_CACHE_MS - 1;
    await view.checks({}, cli(), null);
    expect(sent.length).toBe(2);
    h.clock.t += 1;
    answer = async () => {
      throw new Error('offline');
    };
    const down = await view.checks({}, cli(), null);
    expect(down.signIn?.deviceFlow).toBe('not-known');
    expect(sent.length).toBe(4);
    await view.checks({}, cli(), null);
    expect(sent.length).toBe(4);
  });

  it('probeDeviceFlowOnce reads on, off and anything else as not-known', async () => {
    const r = (status: number, body: unknown) => async () => new Response(JSON.stringify(body), { status });
    expect(await probeDeviceFlowOnce(r(200, { device_code: 'x' }), 'c')).toBe('on');
    expect(await probeDeviceFlowOnce(r(400, { error: 'device_flow_disabled' }), 'c')).toBe('off');
    expect(await probeDeviceFlowOnce(r(404, {}), 'c')).toBe('not-known');
    expect(await probeDeviceFlowOnce(r(400, { error: 'incorrect_client_credentials' }), 'c')).toBe('not-known');
    expect(await probeDeviceFlowOnce(async () => new Response('not json'), 'c')).toBe('not-known');
    // A probe that never answers ends at the limit.
    const hang = (_u: string, init: RequestInit) =>
      new Promise<Response>((_, reject) => init.signal?.addEventListener('abort', () => reject(new Error('abort'))));
    expect(await probeDeviceFlowOnce(hang, 'c', 20)).toBe('not-known');
  });
});

describe('accessDecisions', () => {
  function decisionsLog(): RunLogEntry[] {
    return [
      row('brief.accepted', acceptData('write'), `person:${WREN_P}@console`, ITEM_B, '2026-12-22T09:50:00.000Z'),
      row('brief.accepted', acceptData('admin'), `person:${OWNER_P}@cli`, ITEM_L, '2026-12-22T09:40:00.000Z'),
      // A stranger's refusal: actor `service`, no opaque ID.
      row(
        'decision.refused',
        { action: 'pause', check: 'not-owner', unverified: true, door: 'console' },
        'service',
        null,
        '2026-12-22T09:30:00.000Z',
      ),
      // A person known before but no longer listed (forgotten: no forge ID).
      row('factory.paused', { killLive: false }, `person:${GONE_P}@cli`, null, '2026-12-22T09:20:00.000Z'),
      row(
        'merge.decision',
        {
          tier: 'full-review',
          merged: true,
          check: 'merged',
          mergeSha: 'a'.repeat(40),
          basis: 'approval',
          approverId: WREN_P,
          reviewId: 9,
          approverRole: 'write',
        },
        `person:${WREN_P}`,
        ITEM_B,
        '2026-12-22T09:10:00.000Z',
      ),
      row(
        'merge.decision',
        { tier: 'auto', merged: true, check: 'merged', mergeSha: 'b'.repeat(40), basis: 'auto' },
        'service',
        ITEM_L,
      ),
      row(
        'decision.refused',
        {
          action: 'retry',
          check: 'not-owner',
          access: { scope: 'app', app: 'bakery', role: 'triage', level: null, source: 'repo-role' },
        },
        `person:${WREN_P}@cli`,
        ITEM_B,
        '2026-12-22T09:05:00.000Z',
      ),
      row('kill_switch', { scope: 'app', killLive: true, app: 'ledger' }, `owner:${OWNER.id}@slack`),
      row('raise.closed', { reason: 'expired' }, 'service', ITEM_B),
      row('step.started', {}, 'service', ITEM_B),
    ];
  }
  function acceptData(role: GitHubRole) {
    return {
      briefId: '66666666-6666-4666-8666-666666666666',
      version: 1,
      sha256: 'c'.repeat(64),
      acceptorId: WREN_P,
      access: { scope: 'app', app: 'bakery', role, level: null, source: 'repo-role' },
    };
  }

  it('switch on, the owner: every row, named from the lists; strangers counted, not named', async () => {
    const h = harness();
    h.set.lists(LISTS);
    h.set.log(decisionsLog());
    const out = AccessDecisionsOutputSchema.parse(await createAccessView(h.deps).decisions({}, cli(), null));
    expect(out.rows).toEqual([
      {
        at: '2026-12-22T09:50:00.000Z',
        login: 'wren-a',
        verb: 'accepted',
        key: 'BAK-4',
        app: 'bakery',
        role: 'write',
        door: 'console',
      },
      {
        at: '2026-12-22T09:40:00.000Z',
        login: 'kestrel',
        verb: 'accepted',
        key: 'LED-9',
        app: 'ledger',
        role: 'admin',
        door: 'cli',
      },
      { at: '2026-12-22T09:20:00.000Z', login: null, verb: 'paused', door: 'cli' },
      {
        at: '2026-12-22T09:10:00.000Z',
        login: 'wren-a',
        verb: 'merged-on-approval',
        key: 'BAK-4',
        app: 'bakery',
        role: 'write',
        door: 'github',
      },
      {
        at: '2026-12-22T09:05:00.000Z',
        login: 'wren-a',
        verb: 'refused',
        key: 'BAK-4',
        app: 'bakery',
        role: 'triage',
        door: 'cli',
        refused: { action: 'retry', rule: 'not-owner' },
      },
      {
        at: '2026-12-22T09:00:00.000Z',
        login: 'kestrel',
        verb: 'stopped',
        app: 'ledger',
        role: 'owner',
        door: 'chat',
      },
    ]);
    expect(out.hidden).toBe(0);
    expect(out.unnamedRefusals).toBe(1);
    // Reads only: the proxy store throws on anything else.
    expect(new Set(h.storeCalls)).toEqual(new Set(['recentLog', 'getWorkItems', 'forgeIdOf']));
  });

  it('a viewer: rows of apps they hold no role on are hidden and counted; factory-wide rows stay', async () => {
    const h = harness();
    h.set.lists(LISTS);
    h.set.log(decisionsLog());
    h.set.roles({ [WREN.id]: { 'factory-control': 'read', 'bakery-site': 'write', ledger: null } });
    const out = AccessDecisionsOutputSchema.parse(await createAccessView(h.deps).decisions({}, cli(WREN), WREN));
    expect(out.rows.map((r) => [r.verb, r.app ?? null])).toEqual([
      ['accepted', 'bakery'],
      ['paused', null],
      ['merged-on-approval', 'bakery'],
      ['refused', 'bakery'],
    ]);
    // The ledger accept and the ledger kill (the ledger auto merge is nobody's decision: not counted).
    expect(out.hidden).toBe(2);
    expect(out.unnamedRefusals).toBe(1);
    // Logins come from the lists of the repos the viewer sees only.
    expect(h.forgeCalls.sort()).toEqual(['bakery-site', 'factory-control']);
  });

  it('a refusal of an app action that names no app is the full view’s only, counted in hidden (threat 16)', async () => {
    const h = harness();
    h.set.lists(LISTS);
    h.set.log([
      // `refuseRequest` and onboarding write no item, no run and no `access.app`.
      row('request.refused', { check: 'not-owner' }, `person:${WREN_P}@console`, null, '2026-12-22T09:50:00.000Z'),
      row(
        'decision.refused',
        { action: 'onboard', check: 'not-owner' },
        `person:${WREN_P}@console`,
        null,
        '2026-12-22T09:45:00.000Z',
      ),
      // A factory-wide refusal (pause of the factory) stays factory-wide.
      row(
        'decision.refused',
        { action: 'pause', check: 'not-owner' },
        `person:${WREN_P}@console`,
        null,
        '2026-12-22T09:40:00.000Z',
      ),
    ]);
    h.set.roles({ [WREN.id]: { 'factory-control': 'read', 'bakery-site': 'write', ledger: null } });
    const view = createAccessView(h.deps);
    const wren = AccessDecisionsOutputSchema.parse(await view.decisions({}, cli(WREN), WREN));
    expect(wren.rows.map((r) => r.refused?.action)).toEqual(['pause']);
    expect(wren.hidden).toBe(2);
    const owner = AccessDecisionsOutputSchema.parse(await view.decisions({}, cli(), null));
    expect(owner.rows.map((r) => r.refused?.action)).toEqual(['request', 'onboard', 'pause']);
    expect(owner.hidden).toBe(0);
  });

  it('person and limit filter the rows; counts stay', async () => {
    const h = harness();
    h.set.lists(LISTS);
    h.set.log(decisionsLog());
    const view = createAccessView(h.deps);
    const wren = AccessDecisionsOutputSchema.parse(await view.decisions({ person: 'WREN-A' }, cli(), null));
    expect(wren.rows.map((r) => r.verb)).toEqual(['accepted', 'merged-on-approval', 'refused']);
    const one = AccessDecisionsOutputSchema.parse(await view.decisions({ limit: 1 }, cli(), null));
    expect(one.rows.length).toBe(1);
    expect(one.unnamedRefusals).toBe(1);
  });

  it('switch off: the owner’s rows only, role owner; no forge call', async () => {
    const h = harness();
    h.set.on(false);
    h.set.lists(LISTS);
    h.set.log(decisionsLog());
    const out = AccessDecisionsOutputSchema.parse(await createAccessView(h.deps).decisions({}, cli(), null));
    expect(out.rows.map((r) => [r.verb, r.login, r.role])).toEqual([
      ['accepted', 'kestrel', 'owner'],
      ['stopped', 'kestrel', 'owner'],
    ]);
    expect(h.forgeCalls).toEqual([]);
    expect(h.roleCalls).toEqual([]);
    // The stranger's and the other person's refusals: counted, never named.
    expect(out.unnamedRefusals).toBe(2);
    expect(out.hidden).toBe(0);
  });

  it('a stranger’s refusal on a hidden app counts as unnamed, not hidden; limit does not move the counts', async () => {
    const h = harness();
    h.set.lists(LISTS);
    h.set.log([
      row(
        'decision.refused',
        { action: 'retry', check: 'not-owner', unverified: true, door: 'cli' },
        'service',
        ITEM_L,
      ),
      row('decision.refused', { action: 'retry', check: 'not-owner' }, `person:${WREN_P}@cli`, ITEM_B),
      row('brief.accepted', acceptData('admin'), `person:${OWNER_P}@cli`, ITEM_B),
      row('brief.accepted', acceptData('admin'), `person:${OWNER_P}@cli`, ITEM_L),
    ]);
    h.set.roles({ [WREN.id]: { 'factory-control': 'read', 'bakery-site': 'write', ledger: null } });
    const view = createAccessView(h.deps);
    const viewer = AccessDecisionsOutputSchema.parse(await view.decisions({}, cli(WREN), WREN));
    expect(viewer).toMatchObject({ hidden: 1, unnamedRefusals: 1 });
    h.set.on(false);
    const all = AccessDecisionsOutputSchema.parse(await view.decisions({}, cli(), null));
    const one = AccessDecisionsOutputSchema.parse(await view.decisions({ limit: 1 }, cli(), null));
    expect(all.unnamedRefusals).toBe(2);
    expect(one.unnamedRefusals).toBe(2);
    expect(one.rows.length).toBe(1);
  });

  it('a row whose item is gone, or that names a run only, is shown in the full view only', async () => {
    const h = harness();
    h.set.lists(LISTS);
    const gone = '77777777-7777-4777-8777-777777777777';
    const runOnly = { ...row('run.answered', { count: 1 }, `person:${OWNER_P}@cli`), runId: gone };
    h.set.log([
      row('brief.adjusted', { mode: 'triage', version: 1, sha256: 'c'.repeat(64) }, `person:${OWNER_P}@cli`, gone),
      runOnly,
    ]);
    h.set.roles({ [WREN.id]: { 'factory-control': 'read', 'bakery-site': 'write', ledger: 'read' } });
    const view = createAccessView(h.deps);
    const viewer = AccessDecisionsOutputSchema.parse(await view.decisions({}, cli(WREN), WREN));
    expect(viewer.rows).toEqual([]);
    expect(viewer.hidden).toBe(2);
    const owner = AccessDecisionsOutputSchema.parse(await view.decisions({}, cli(), null));
    expect(owner.rows.map((r) => [r.verb, r.app ?? null, r.key ?? null])).toEqual([
      ['adjusted', null, null],
      ['answered', null, null],
    ]);
  });

  it('one act, one row: a cancel’s stop or close, and kill {all}’s pause, are not listed twice', async () => {
    const h = harness();
    h.set.lists(LISTS);
    const owner = `person:${OWNER_P}@cli`;
    h.set.log([
      row('item.cancelled', { via: 'run' }, owner, ITEM_B, '2026-12-22T09:00:02.000Z'),
      row('kill_switch', { scope: 'run', killLive: false }, owner, ITEM_B, '2026-12-22T09:00:01.000Z'),
      row('item.cancelled', { via: 'close', reason: 'wrong' }, owner, ITEM_L, '2026-12-22T08:00:02.000Z'),
      row('raise.closed', { reason: 'wrong' }, owner, ITEM_L, '2026-12-22T08:00:01.000Z'),
      row('kill_switch', { scope: 'factory', killLive: true }, owner, null, '2026-12-22T07:00:02.000Z'),
      row('factory.paused', { killLive: true }, owner, null, '2026-12-22T07:00:01.000Z'),
      // A pause on its own, two hours after the kill: listed.
      row('factory.paused', { killLive: false }, owner, null, '2026-12-22T05:00:00.000Z'),
      // A kill of one item with no cancel beside it: listed.
      row('kill_switch', { scope: 'run', killLive: true }, owner, ITEM_B, '2026-12-22T04:00:00.000Z'),
    ]);
    const out = AccessDecisionsOutputSchema.parse(await createAccessView(h.deps).decisions({}, cli(), null));
    expect(out.rows.map((r) => r.verb)).toEqual(['cancelled', 'cancelled', 'stopped', 'paused', 'stopped']);
  });

  it('a stored row off its shape is skipped, never a failed read', async () => {
    const h = harness();
    h.set.lists(LISTS);
    h.set.log([
      row('decision.refused', { action: 'not-an-action', check: 'not-owner' }, `owner:${OWNER.id}@cli`),
      row('brief.adjusted', null, `owner:${OWNER.id}@cli`),
      row('factory.resumed', {}, `owner:${OWNER.id}@cli`),
    ]);
    const out = AccessDecisionsOutputSchema.parse(await createAccessView(h.deps).decisions({}, cli(), null));
    expect(out.rows.map((r) => r.verb)).toEqual(['resumed']);
  });
});

describe('SA-7: the role gate’s refusals reach the list (gaps 2 and 3, owner decision D3)', () => {
  /** What `recordRoleRefusal` writes, with the store's `id` and `at`. */
  async function written(
    refusals: Parameters<typeof recordRoleRefusal>[1][],
    known: Record<number, string>,
  ): Promise<{ rows: RunLogEntry[]; minted: number[] }> {
    const out: LogEntryInput[] = [];
    const minted: number[] = [];
    const ctx = {
      config: { owner: OWNER },
      factory: { current: () => ({ apps: APPS }) },
      store: {
        knownPersonId: async (id: number) => known[id] ?? null,
        personId: async (id: number) => {
          minted.push(id);
          throw new Error('no opaque ID is minted for a refusal');
        },
        getWorkItemByKey: async (key: string) => (key === 'BAK-4' ? { id: ITEM_B, key, app: 'bakery' } : null),
        appendLog: async (e: LogEntryInput) => {
          out.push(e);
        },
      },
      log: quiet,
    } as unknown as Parameters<typeof recordRoleRefusal>[0];
    // No throttle window here: each refusal is its own case (the throttle is tested in role-refusal).
    const throttle = createRefusalThrottle({ windowMs: 0 });
    for (const r of refusals) await recordRoleRefusal(ctx, r, throttle);
    const rows = out.map((e, i) => ({
      ...e,
      id: 20_000 - i,
      at: new Date(Date.parse('2026-12-22T09:50:00.000Z') - i * 60_000),
    }));
    return { rows: rows as RunLogEntry[], minted };
  }

  it('the mock’s row: a known writer refused pausing the factory on the console, by name and role', async () => {
    const { rows, minted } = await written(
      [
        {
          forgeId: WREN.id,
          action: 'pause',
          input: {},
          door: 'console',
          refusal: ROLE_GATE_REFUSALS.tooLow,
          judged: { scope: 'control', role: 'write' },
        },
        {
          forgeId: WREN.id,
          action: 'retry',
          input: { key: 'BAK-4' },
          door: 'cli',
          refusal: ROLE_GATE_REFUSALS.tooLow,
          judged: { scope: 'app', app: 'bakery', role: 'triage' },
        },
        // A key or an app that names nothing: no row (it would show as factory-wide).
        {
          forgeId: WREN.id,
          action: 'kill',
          input: { key: 'NOPE-1' },
          door: 'cli',
          refusal: ROLE_GATE_REFUSALS.none,
          judged: { scope: 'app', role: null },
        },
        {
          forgeId: WREN.id,
          action: 'resume',
          input: { app: 'not-configured' },
          door: 'console',
          refusal: ROLE_GATE_REFUSALS.none,
          judged: { scope: 'control', role: 'read' },
        },
        // A stranger: the service's row, counted, never named.
        {
          forgeId: STRANGER.id,
          action: 'kill',
          input: { app: 'ledger' },
          door: 'console',
          refusal: ROLE_GATE_REFUSALS.none,
          judged: { scope: 'app', app: 'ledger', role: 'none' },
        },
      ],
      { [WREN.id]: WREN_P },
    );
    expect(minted).toEqual([]);
    const h = harness();
    h.set.lists(LISTS);
    h.set.log(rows);
    const out = AccessDecisionsOutputSchema.parse(await createAccessView(h.deps).decisions({}, cli(), null));
    expect(out.rows).toEqual([
      {
        at: '2026-12-22T09:50:00.000Z',
        login: 'wren-a',
        verb: 'refused',
        role: 'write',
        door: 'console',
        refused: { action: 'pause', rule: 'level-too-low' },
      },
      {
        at: '2026-12-22T09:49:00.000Z',
        login: 'wren-a',
        verb: 'refused',
        key: 'BAK-4',
        app: 'bakery',
        role: 'triage',
        door: 'cli',
        refused: { action: 'retry', rule: 'level-too-low' },
      },
    ]);
    expect(out.unnamedRefusals).toBe(1);
    expect(out.hidden).toBe(0);
    // A viewer of bakery only: the factory-wide pause and their bakery retry; the stranger still unnamed.
    h.set.roles({ [WREN.id]: { 'factory-control': 'read', 'bakery-site': 'write', ledger: null } });
    const wren = AccessDecisionsOutputSchema.parse(await createAccessView(h.deps).decisions({}, cli(WREN), WREN));
    expect(wren.rows.map((r) => r.refused?.action)).toEqual(['pause', 'retry']);
    expect(wren).toMatchObject({ hidden: 0, unnamedRefusals: 1 });
  });
});

describe('the event table', () => {
  it('reads only log events, maps doors, and lists a console review (RV-7)', () => {
    expect(DECISION_EVENTS).toContain('review.submitted');
    const head = 'a'.repeat(40);
    expect(
      meaningOf(row('review.submitted', { reviewId: 7, state: 'approved', headSha: head, adopted: false }, 'service')),
    ).toEqual({ verb: 'approved' });
    expect(
      meaningOf(
        row(
          'review.submitted',
          {
            reviewId: 8,
            state: 'changes_requested',
            headSha: head,
            adopted: true,
            access: { scope: 'app', app: 'web', role: 'write', level: null, source: 'repo-role' },
          },
          'service',
        ),
      ),
    ).toEqual({ verb: 'changes-requested', app: 'web' });
    expect(doorOfActor('service')).toBeNull();
    expect(doorOfActor(`owner:${OWNER.id}@slack`)).toBe('chat');
    expect(doorOfActor(`person:${WREN_P}`)).toBe('github');
    expect(doorOfActor(`forge:${WREN.id}`)).toBe('github');
    expect(doorOfActor(`person:${WREN_P}@mcp`)).toBe('mcp');
    expect(meaningOf(row('run.created', { trigger: 'request', briefId: ITEM_B }, 'service'))).toBeNull();
    expect(meaningOf(row('run.created', { trigger: 'retry', briefId: ITEM_B }, 'service'))).toEqual({
      verb: 'retried',
    });
    expect(meaningOf(row('brief.refused', { check: 'door' }, 'service'))).toEqual({
      verb: 'refused',
      refused: { action: 'accept', rule: 'door' },
    });
  });
});

// ---- through the HTTP API with the real role gate (spec §7: viewer, stranger) ----

describe('through the HTTP API and the role gate', () => {
  const TOKEN = 'T'.repeat(48);
  const CONSOLE = 'C'.repeat(48);
  let api: HttpApi | undefined;
  afterEach(async () => {
    await api?.close();
    api = undefined;
  });

  async function serve(h: Harness, roles: RoleTable): Promise<string> {
    h.set.roles(roles);
    const view = createAccessView(h.deps);
    api = createHttpApi({
      apiToken: TOKEN,
      consoleApiToken: CONSOLE,
      owner: OWNER,
      log: quiet,
      verifyUser: async (t) => {
        if (t === 'ghu_wren') return WREN;
        if (t === 'ghu_stranger') return STRANGER;
        if (t === 'ghu_owner') return OWNER;
        throw Object.assign(new Error('bad'), { code: 'bad-token' });
      },
      authorizeCall: async () => ({ ok: true, person: null }),
      rolesOn: () => h.deps.rolesOn(),
      roleGate: createRoleGate({
        reader: h.deps.roles,
        apps: h.deps.apps,
        controlRepo: CONTROL,
        ownerId: OWNER.id,
        itemApp: async () => null,
        personId: async (id) => `00000000-0000-4000-8000-${String(id).padStart(12, '0')}`,
      }),
      optional: {
        accessPeople: (input, caller, user) => view.people(input, caller, user),
        accessChecks: (input, caller, user) => view.checks(input, caller, user),
        accessDecisions: (input, caller, user) => view.decisions(input, caller, user),
      },
    });
    for (const name of HTTP_ACTION_NAMES) {
      api.forModule(ACTION_OWNERS[name]).handle(name, async () => {
        throw new Error('not used here');
      });
    }
    return api.listen(0);
  }

  async function send(url: string, path: string, token: string, userToken?: string) {
    const res = await fetch(`${url}${path}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${token}`,
        ...(userToken ? { [USER_TOKEN_HEADER]: userToken } : {}),
      },
      body: '{}',
    });
    return { status: res.status, json: (await res.json()) as Record<string, unknown> & { error?: { rule?: string } } };
  }

  it('a viewer on the console sees their apps only, with hiddenApps', async () => {
    const h = harness();
    h.set.lists(LISTS);
    const url = await serve(h, { [WREN.id]: { 'factory-control': 'read', 'bakery-site': 'write', ledger: null } });
    const r = await send(url, OPTIONAL_ACTIONS.accessPeople.path, CONSOLE, 'ghu_wren');
    expect(r.status).toBe(200);
    const out = AccessPeopleOutputSchema.parse(r.json);
    expect(out.apps.map((a) => a.app)).toEqual([null, 'bakery']);
    expect(out.hiddenApps).toBe(1);
    expect(out.people.map((p) => p.login)).not.toContain('ledger-only');
  });

  it('a stranger on the public control repository is refused role-none; nothing read from the lists', async () => {
    const h = harness();
    h.set.lists(LISTS);
    // The control repository is public: GitHub's legacy permission says `read` for anyone, but the
    // role reader reads `roleName`, which is null for a non-collaborator (`none`).
    const url = await serve(h, { [STRANGER.id]: { 'factory-control': null, 'bakery-site': null, ledger: null } });
    for (const path of [
      OPTIONAL_ACTIONS.accessPeople.path,
      OPTIONAL_ACTIONS.accessChecks.path,
      OPTIONAL_ACTIONS.accessDecisions.path,
    ]) {
      const r = await send(url, path, CONSOLE, 'ghu_stranger');
      expect(r.status).toBe(422);
      expect(r.json.error?.rule).toBe('role-none');
    }
    expect(h.forgeCalls).toEqual([]);
  });

  it('switch off: the level check decides; no role and no collaborator read', async () => {
    const h = harness();
    h.set.on(false);
    h.set.lists(LISTS);
    const url = await serve(h, {});
    const r = await send(url, OPTIONAL_ACTIONS.accessPeople.path, TOKEN, 'ghu_wren');
    expect(r.status).toBe(200);
    expect(r.json.fromGitHub).toBe(false);
    expect(h.roleCalls).toEqual([]);
    expect(h.forgeCalls).toEqual([]);
  });

  it('switch on: the console with nobody signed in is refused sign-in-again, all three reads', async () => {
    const h = harness();
    h.set.lists(LISTS);
    const url = await serve(h, {});
    for (const path of [
      OPTIONAL_ACTIONS.accessPeople.path,
      OPTIONAL_ACTIONS.accessChecks.path,
      OPTIONAL_ACTIONS.accessDecisions.path,
    ]) {
      const r = await send(url, path, CONSOLE);
      expect(r.status).toBe(422);
      expect(r.json.error?.rule).toBe('sign-in-again');
    }
    expect(h.forgeCalls).toEqual([]);
  });

  it('the owner signed in on the console: the gate reads their control-repository role like anyone’s', async () => {
    const h = harness();
    h.set.lists(LISTS);
    const url = await serve(h, { [OWNER.id]: { 'factory-control': 'admin' } });
    const ok = await send(url, OPTIONAL_ACTIONS.accessPeople.path, CONSOLE, 'ghu_owner');
    expect(ok.status).toBe(200);
    // Every app, with no per-app role read in the handler.
    expect(AccessPeopleOutputSchema.parse(ok.json).hiddenApps).toBe(0);
    expect(h.roleCalls).toEqual([`${OWNER.id}:factory-control:cached`]);
  });

  it('GitHub not answering the owner’s role: refused role-unreadable before the handler (the console’s down state)', async () => {
    const h = harness();
    h.set.lists(LISTS);
    const url = await serve(h, { [OWNER.id]: { 'factory-control': 'unreadable' } });
    for (const path of [
      OPTIONAL_ACTIONS.accessPeople.path,
      OPTIONAL_ACTIONS.accessChecks.path,
      OPTIONAL_ACTIONS.accessDecisions.path,
    ]) {
      const r = await send(url, path, CONSOLE, 'ghu_owner');
      expect(r.status).toBe(422);
      expect(r.json.error?.rule).toBe('role-unreadable');
    }
    expect(h.forgeCalls).toEqual([]);
  });
});

// Sign-in plan item 8: the run-control and read gates read the role table, per app.
import { ACTION_ROLES, ACTIONS, type GitHubRole, OPTIONAL_ACTIONS, type Repo, type RoleAction } from '@asf/api';
import { describe, expect, it } from 'vitest';
import {
  type AppVisibility,
  createRoleGate,
  filterRoleRows,
  isRoleRefusalLogged,
  ROLE_REFUSAL_LOGGED,
  type RoleGateDeps,
  RUN_READ_ROLE_ACTIONS,
  roleReadIsLive,
} from './role-gate.js';
import type { RoleReading } from './roles.js';

const OWNER = 1;
const ALICE = 7;
const CONTROL: Repo = { owner: 'acme', name: 'control' };
const APPS = {
  web: { repo: { owner: 'acme', name: 'web' } },
  api: { repo: { owner: 'acme', name: 'api' } },
} as const;
const ITEMS: Record<string, string> = { 'WEB-1': 'web', 'API-1': 'api' };

type Roles = Record<string, GitHubRole | null | 'unreadable'>;

function gate(
  roles: Roles,
  opts: { forgeId?: number; apps?: RoleGateDeps['apps']; items?: Record<string, string> } = {},
) {
  const reads: { repo: string; cached: boolean }[] = [];
  const minted: number[] = [];
  const deps: RoleGateDeps = {
    reader: {
      async roleFor(forgeId, repo, o) {
        reads.push({ repo: repo.name, cached: o?.cached === true });
        expect(forgeId).toBe(opts.forgeId ?? ALICE);
        const r = roles[repo.name];
        if (r === 'unreadable') return { kind: 'unreadable' } satisfies RoleReading;
        if (r === undefined || r === null) return { kind: 'none' };
        return { kind: 'role', role: r };
      },
    },
    apps: opts.apps ?? (() => APPS),
    controlRepo: CONTROL,
    ownerId: OWNER,
    itemApp: async (key) => (opts.items ?? ITEMS)[key] ?? null,
    personId: async (forgeId) => {
      minted.push(forgeId);
      return `p-${forgeId}`;
    },
  };
  return { g: createRoleGate(deps), reads, minted };
}

describe('the action list (plan items 7 and 8)', () => {
  it('every action of the table is judged here, by item 7, or stays on the level check (named)', () => {
    const decisions = ['accept', 'adjust', 'cancel', 'answer'];
    const onLevels = (Object.keys(ACTION_ROLES) as RoleAction[]).filter(
      (a) => !RUN_READ_ROLE_ACTIONS.has(a) && !decisions.includes(a),
    );
    expect(onLevels.sort()).toEqual(
      [
        'chatLinkCode',
        'chatUnlink',
        'chatWhoami',
        // Reviews from the console: the card is judged here (RV-6); RV-7's handler reads the role
        // live itself, as the decisions do (item 7).
        'approve',
        'requestChanges',
        // The owner-only level (`replay`'s Ship) and sign-in F1's.
        'settingsPropose',
        'whoami',
      ].sort(),
    );
  });

  it('run control and the state-changing reads are live; other reads may use the 60 s cache', () => {
    for (const a of [
      'kill',
      'pause',
      'resume',
      'replay',
      'takeover',
      'undo',
      'request',
      'retry',
      'close',
      'onboard',
    ] as const) {
      expect(roleReadIsLive(a, {}), a).toBe(true);
    }
    expect(roleReadIsLive('config', { refresh: true })).toBe(true);
    expect(roleReadIsLive('config', {})).toBe(false);
    expect(roleReadIsLive('digest', { claimPost: true })).toBe(true);
    expect(roleReadIsLive('status', {})).toBe(false);
  });
});

describe('createRoleGate: app actions', () => {
  it('kill {key} needs write on the item’s app, read live', async () => {
    const { g, reads, minted } = gate({ web: 'write' });
    const r = await g.check(ALICE, 'kill', { key: 'WEB-1' });
    expect(r).toEqual({ ok: true, person: { opaqueId: 'p-7', level: 'build' }, visible: { kind: 'all' } });
    expect(reads).toEqual([{ repo: 'web', cached: false }]);
    expect(minted).toEqual([ALICE]);
  });

  it('a role below the need, no role, an unknown item or app refuse, and no opaque ID is minted', async () => {
    const { g, minted } = gate({ web: 'triage', api: null });
    expect(await g.check(ALICE, 'kill', { key: 'WEB-1' })).toMatchObject({
      ok: false,
      refusal: { rule: 'role-too-low' },
    });
    expect(await g.check(ALICE, 'kill', { key: 'API-1' })).toMatchObject({ ok: false, refusal: { rule: 'role-none' } });
    expect(await g.check(ALICE, 'kill', { key: 'NOPE-1' })).toMatchObject({
      ok: false,
      refusal: { rule: 'role-none' },
    });
    expect(await g.check(ALICE, 'contextFiles', { app: 'gone' })).toMatchObject({
      ok: false,
      refusal: { rule: 'role-none' },
    });
    expect(minted).toEqual([]);
  });

  it('kill {app} needs maintain on the app, or admin on the control repository', async () => {
    expect(await gate({ web: 'write', control: 'maintain' }).g.check(ALICE, 'kill', { app: 'web' })).toMatchObject({
      ok: false,
      refusal: { rule: 'role-too-low' },
    });
    expect((await gate({ web: 'maintain' }).g.check(ALICE, 'kill', { app: 'web' })).ok).toBe(true);
    expect((await gate({ web: null, control: 'admin' }).g.check(ALICE, 'kill', { app: 'web' })).ok).toBe(true);
  });

  it('resume {app} passes on the control repository’s maintain; takeover and undo on its admin', async () => {
    expect((await gate({ control: 'maintain' }).g.check(ALICE, 'resume', { app: 'web' })).ok).toBe(true);
    const owner = { forgeId: OWNER };
    expect(
      (await gate({ control: 'maintain' }, owner).g.check(OWNER, 'takeover', { key: 'WEB-1', runId: 'x' })).ok,
    ).toBe(false);
    expect((await gate({ web: 'admin' }, owner).g.check(OWNER, 'undo', { key: 'WEB-1' })).ok).toBe(true);
    expect(
      (await gate({ control: 'admin' }, owner).g.check(OWNER, 'undo', { app: 'api', to: 'a'.repeat(40) })).ok,
    ).toBe(true);
  });

  it('takeover and undo stay the configured owner’s until item 9 (they record against the owner)', async () => {
    const { g, reads, minted } = gate({ web: 'admin', control: 'admin' });
    for (const [a, input] of [
      ['takeover', { key: 'WEB-1', runId: 'x' }],
      ['undo', { key: 'WEB-1' }],
    ] as const) {
      expect(await g.check(ALICE, a, input), a).toMatchObject({ ok: false, refusal: { rule: 'role-too-low' } });
    }
    expect(reads).toEqual([]);
    expect(minted).toEqual([]);
  });

  it('an app outside the configuration (an onboarding’s proposed name) needs the control repository’s admin', async () => {
    const onboarding = { ...ITEMS, 'NEW-1': 'newapp' };
    const gateWith = (roles: Roles, forgeId: number, items: Record<string, string>) =>
      gate(roles, { forgeId, items }).g;
    for (const [action, input] of [
      ['kill', { key: 'NEW-1' }],
      ['status', { key: 'NEW-1' }],
      ['getStepInput', { key: 'NEW-1' }],
      ['contextFiles', { app: 'newapp' }],
    ] as const) {
      const owner = await gateWith({ control: 'admin' }, OWNER, onboarding).check(OWNER, action, input);
      expect(owner, action).toMatchObject({ ok: true, person: { level: 'ship' }, visible: { kind: 'all' } });
      const writer = await gateWith({ control: 'write', web: 'admin' }, ALICE, onboarding).check(ALICE, action, input);
      expect(writer, action).toMatchObject({ ok: false, refusal: { rule: 'role-none' } });
      const down = await gateWith({ control: 'unreadable' }, OWNER, onboarding).check(OWNER, action, input);
      expect(down, action).toMatchObject({ ok: false, refusal: { rule: 'role-unreadable' } });
    }
  });

  it('getStepInput with no key names no app: refused to a person', async () => {
    expect(await gate({ web: 'admin' }).g.check(ALICE, 'getStepInput', {})).toMatchObject({
      ok: false,
      refusal: { rule: 'role-no-app' },
    });
  });

  it('GitHub unreadable refuses (fail closed)', async () => {
    expect(await gate({ web: 'unreadable' }).g.check(ALICE, 'status', { key: 'WEB-1' })).toMatchObject({
      ok: false,
      refusal: { rule: 'role-unreadable' },
    });
  });

  it('one app GitHub cannot read: its rows are dropped, not the whole read refused', async () => {
    const r = await gate({ web: 'read', api: 'unreadable' }).g.check(ALICE, 'needsYou', {});
    expect(r.ok && r.visible.kind === 'some' && [...r.visible.apps]).toEqual(['web']);
    // The owner too: the unreadable app is not "every app", so no full view.
    const o = await gate({ web: 'admin', api: 'unreadable', control: 'admin' }, { forgeId: OWNER }).g.check(
      OWNER,
      'status',
      {},
    );
    expect(o.ok && o.visible.kind === 'some' && [...o.visible.apps]).toEqual(['web']);
    // Naming the unreadable app, nothing left to show, or an answer that cannot be cut: unreadable.
    const g = gate({ web: 'read', api: 'unreadable' }).g;
    expect(await g.check(ALICE, 'status', { key: 'API-1' })).toMatchObject({ refusal: { rule: 'role-unreadable' } });
    expect(await g.check(ALICE, 'ask', { question: 'q' })).toMatchObject({ refusal: { rule: 'role-unreadable' } });
    expect(await gate({ web: null, api: 'unreadable' }).g.check(ALICE, 'history', {})).toMatchObject({
      refusal: { rule: 'role-unreadable' },
    });
  });
});

describe('createRoleGate: reads across apps', () => {
  it('status with no key: the apps the person reads, from the cache', async () => {
    const { g, reads } = gate({ web: 'read', api: null });
    const r = await g.check(ALICE, 'status', {});
    expect(r).toMatchObject({ ok: true, person: { level: 'propose' } });
    expect(r.ok && r.visible.kind === 'some' && [...r.visible.apps]).toEqual(['web']);
    expect(reads.every((x) => x.cached)).toBe(true);
  });

  it('a person who reads every app sees every configured app (rows of an app outside the config still go); one who reads none is refused', async () => {
    const r = await gate({ web: 'read', api: 'admin' }).g.check(ALICE, 'history', {});
    expect(r.ok && r.visible.kind === 'some' && [...r.visible.apps].sort()).toEqual(['api', 'web']);
    expect(await gate({}).g.check(ALICE, 'history', {})).toMatchObject({ ok: false, refusal: { rule: 'role-none' } });
    // An admin of the control repository holding every app sees everything (an onboarding in flight
    // included); the configured owner without that admin does not.
    const owner = await gate({ web: 'admin', api: 'admin', control: 'admin' }, { forgeId: OWNER }).g.check(
      OWNER,
      'history',
      {},
    );
    expect(owner).toMatchObject({ ok: true, visible: { kind: 'all' } });
    const notAdmin = await gate({ web: 'admin', api: 'admin', control: 'write' }, { forgeId: OWNER }).g.check(
      OWNER,
      'history',
      {},
    );
    expect(notAdmin.ok && notAdmin.visible.kind).toBe('some');
    // Holding every app passes an answer that cannot be cut.
    expect(await gate({ web: 'read', api: 'read' }).g.check(ALICE, 'ask', { question: 'q' })).toMatchObject({
      ok: true,
      visible: { kind: 'all' },
    });
  });

  it('no app configured: only an admin of the control repository gets the full view (never vacuously all)', async () => {
    const none = { apps: () => ({}) };
    for (const forgeId of [ALICE, OWNER]) {
      const { g } = gate({ control: 'admin' }, { forgeId, ...none });
      for (const [a, input] of [
        ['status', {}],
        ['needsYou', {}],
        ['history', {}],
        ['ask', { question: 'q' }],
        ['digest', {}],
      ] as const) {
        expect(await g.check(forgeId, a, input), `${forgeId} ${a}`).toMatchObject({
          ok: true,
          visible: { kind: 'all' },
        });
      }
    }
    const { g } = gate({ control: 'write' }, none);
    expect(await g.check(ALICE, 'status', {})).toMatchObject({ ok: false, refusal: { rule: 'role-none' } });
    expect(await g.check(ALICE, 'ask', { question: 'q' })).toMatchObject({ ok: false });
    expect(await gate({ control: 'maintain' }, none).g.check(ALICE, 'replay', { runner: 'r' })).toMatchObject({
      ok: false,
      refusal: { rule: 'role-too-low' },
    });
    // A factory read with rows: passes, with no app's rows.
    const d = await g.check(ALICE, 'digest', {});
    expect(d.ok && d.visible.kind === 'some' && d.visible.apps.size).toBe(0);
    expect(await gate({ control: 'unreadable' }, none).g.check(ALICE, 'status', {})).toMatchObject({
      refusal: { rule: 'role-unreadable' },
    });
  });

  it('an answer that cannot be cut per app (ask, the chat views) is refused on a partial view', async () => {
    const { g } = gate({ web: 'read' });
    expect(await g.check(ALICE, 'ask', { question: 'q' })).toMatchObject({
      ok: false,
      refusal: { rule: 'role-some-apps' },
    });
    expect(await g.check(ALICE, 'needsYou', {}, { whole: true })).toMatchObject({
      ok: false,
      refusal: { rule: 'role-some-apps' },
    });
    // Naming the app judges that app alone.
    expect(await g.check(ALICE, 'needsYou', { app: 'web' }, { whole: true })).toMatchObject({
      ok: true,
      visible: { kind: 'all' },
    });
    expect(await g.check(ALICE, 'learnSuggestions', { app: 'api' })).toMatchObject({ ok: false });
  });
});

describe('createRoleGate: factory actions', () => {
  it('pause, resume {} and kill {all} read the control repository live', async () => {
    const { g, reads } = gate({ control: 'maintain' });
    expect((await g.check(ALICE, 'pause', {})).ok).toBe(true);
    expect((await g.check(ALICE, 'resume', {})).ok).toBe(true);
    expect(await g.check(ALICE, 'kill', { all: true })).toMatchObject({ ok: false, refusal: { rule: 'role-too-low' } });
    expect(reads.every((x) => x.repo === 'control' && !x.cached)).toBe(true);
  });

  it('pipeline needs the control repository’s read and the named app’s read', async () => {
    expect((await gate({ control: 'read', web: 'read' }).g.check(ALICE, 'pipeline', { app: 'web' })).ok).toBe(true);
    expect(await gate({ control: 'read' }).g.check(ALICE, 'pipeline', { app: 'web' })).toMatchObject({
      ok: false,
      refusal: { rule: 'role-none' },
    });
    expect(await gate({ web: 'admin' }).g.check(ALICE, 'skills', { app: 'web' })).toMatchObject({
      ok: false,
      refusal: { rule: 'role-none' },
    });
  });

  it('digest and operations keep the rows of the apps the person reads; replay needs maintain on every app', async () => {
    const roles: Roles = { control: 'admin', web: 'maintain', api: null };
    const d = await gate(roles).g.check(ALICE, 'digest', {});
    expect(d.ok && d.visible.kind === 'some' && [...d.visible.apps]).toEqual(['web']);
    expect(await gate(roles).g.check(ALICE, 'replay', { runner: 'r' })).toMatchObject({
      ok: false,
      refusal: { rule: 'role-too-low' },
    });
    expect((await gate({ ...roles, api: 'maintain' }).g.check(ALICE, 'replay', { runner: 'r' })).ok).toBe(true);
  });

  it('the review card: read on the item’s app, from the 60 s cache; another app’s role opens nothing (RV-6)', async () => {
    const { g, reads } = gate({ web: 'read', control: 'admin' });
    expect(await g.check(ALICE, 'reviewCard', { key: 'WEB-1' })).toMatchObject({ ok: true });
    expect(reads).toEqual([{ repo: 'web', cached: true }]);
    expect(await g.check(ALICE, 'reviewCard', { key: 'API-1' })).toMatchObject({
      ok: false,
      refusal: { rule: 'role-none' },
    });
    expect(await gate({ web: 'unreadable' }).g.check(ALICE, 'reviewCard', { key: 'WEB-1' })).toMatchObject({
      ok: false,
      refusal: { rule: 'role-unreadable' },
    });
  });

  it('the Security & access reads: the control repository’s read; the handler cuts its own rows (SA-5)', async () => {
    // A person who reads the control repository and one app passes with the whole view: the
    // handler (`access-view/`) cuts per app and counts what it hides. The gate reads no app role.
    for (const action of ['accessPeople', 'accessDecisions', 'accessChecks'] as const) {
      const { g, reads } = gate({ control: 'read', web: 'read', api: null });
      const r = await g.check(ALICE, action, {});
      expect(r).toMatchObject({ ok: true, visible: { kind: 'all' } });
      expect(reads.map((x) => x.repo)).toEqual(['control']);
      expect(reads.every((x) => x.cached)).toBe(true);
    }
    // A stranger: the public control repository's `read` counts only for a collaborator, so the
    // role reader says none, and nothing is minted.
    for (const action of ['accessPeople', 'accessDecisions', 'accessChecks'] as const) {
      const { g, minted } = gate({ control: null, web: 'admin' });
      expect(await g.check(ALICE, action, {})).toMatchObject({ ok: false, refusal: { rule: 'role-none' } });
      expect(minted).toEqual([]);
    }
    // GitHub unreadable: refused (fail closed).
    expect(await gate({ control: 'unreadable' }).g.check(ALICE, 'accessPeople', {})).toMatchObject({
      ok: false,
      refusal: { rule: 'role-unreadable' },
    });
  });

  it('the configured owner acts at ship; everyone else is never ship', async () => {
    const owner = await gate({ control: 'admin' }, { forgeId: OWNER }).g.check(OWNER, 'pause', {});
    expect(owner).toMatchObject({ ok: true, person: { opaqueId: 'p-1', level: 'ship' } });
    const admin = await gate({ control: 'admin' }).g.check(ALICE, 'pause', {});
    expect(admin).toMatchObject({ ok: true, person: { level: 'build' } });
  });

  it('whoami-like person rows need no role (no forge read)', async () => {
    const { g, reads } = gate({});
    expect((await g.check(ALICE, 'whoami', {})).ok).toBe(true);
    expect(reads).toEqual([]);
  });
});

describe('createRoleGate: what a refusal was judged on (SA-7)', () => {
  it('the logged actions are the gated ones of DECISION_REFUSAL_ACTIONS; reads are not', () => {
    expect([...ROLE_REFUSAL_LOGGED].sort()).toEqual(
      ['close', 'kill', 'onboard', 'pause', 'request', 'resume', 'retry'].sort(),
    );
    for (const a of ROLE_REFUSAL_LOGGED) expect(RUN_READ_ROLE_ACTIONS.has(a)).toBe(true);
    expect(isRoleRefusalLogged('status')).toBe(false);
    expect(isRoleRefusalLogged('accessDecisions')).toBe(false);
  });

  it('pause: the control repository and the role read there', async () => {
    expect(await gate({ control: 'write' }).g.check(ALICE, 'pause', {})).toEqual({
      ok: false,
      refusal: expect.objectContaining({ rule: 'role-too-low' }),
      judged: { scope: 'control', role: 'write' },
    });
    expect(await gate({}).g.check(ALICE, 'pause', {})).toMatchObject({
      refusal: { rule: 'role-none' },
      judged: { scope: 'control', role: 'none' },
    });
    expect(await gate({ control: 'unreadable' }).g.check(ALICE, 'pause', {})).toMatchObject({
      refusal: { rule: 'role-unreadable' },
      judged: { scope: 'control', role: null },
    });
  });

  it('an app action: the named app, by key or by name, and the role on its repository', async () => {
    expect(await gate({ web: 'triage' }).g.check(ALICE, 'retry', { key: 'WEB-1' })).toMatchObject({
      refusal: { rule: 'role-too-low' },
      judged: { scope: 'app', app: 'web', role: 'triage' },
    });
    expect(await gate({ web: 'write', control: 'write' }).g.check(ALICE, 'kill', { app: 'web' })).toMatchObject({
      refusal: { rule: 'role-too-low' },
      judged: { scope: 'app', app: 'web', role: 'write' },
    });
    expect(await gate({ web: 'unreadable' }).g.check(ALICE, 'request', { app: 'web' })).toMatchObject({
      refusal: { rule: 'role-unreadable' },
      judged: { scope: 'app', app: 'web', role: null },
    });
    expect(await gate({ web: 'admin' }).g.check(ALICE, 'request', {})).toMatchObject({
      refusal: { rule: 'role-no-app' },
      judged: { scope: 'app', role: null },
    });
  });

  it('a name outside the configuration is never put on the row (request text)', async () => {
    const r = await gate({ control: 'write' }).g.check(ALICE, 'request', { app: 'not-an-app' });
    expect(r).toMatchObject({ refusal: { rule: 'role-none' }, judged: { scope: 'control', role: 'write' } });
    expect(r.ok === false && r.judged && 'app' in r.judged).toBe(false);
    const k = await gate({}).g.check(ALICE, 'retry', { key: 'NOPE-1' });
    expect(k).toMatchObject({ refusal: { rule: 'role-none' }, judged: { scope: 'app', role: null } });
    const onboard = await gate({ control: 'admin' }).g.check(ALICE, 'onboard', { app: 'brand-new' });
    expect(onboard).toEqual({
      ok: false,
      refusal: expect.objectContaining({ rule: 'role-too-low' }),
      judged: { scope: 'control', role: null },
    });
  });
});

describe('filterRoleRows', () => {
  const some: AppVisibility = { kind: 'some', apps: new Set(['web']) };
  const itemApp = async (k: string) => ITEMS[k] ?? null;

  it('all: the answer is the same object', async () => {
    const out = { rows: [{ app: 'api' }] };
    expect(await filterRoleRows('needsYou', out, { kind: 'all' }, itemApp)).toBe(out);
  });

  it('status: rows, checks, trackers and the live step of other apps go; factory health stays', async () => {
    const out = {
      kind: 'factory',
      health: {
        ciCheck: [
          { app: 'web', ok: true },
          { app: 'api', ok: false },
        ],
      },
      paused: false,
      liveStep: { key: 'API-1', kind: 'build', startedAt: 't' },
      items: [
        { key: 'WEB-1', app: 'web' },
        { key: 'API-1', app: 'api' },
      ],
      merged: [{ key: 'API-2', app: 'api' }],
      autoMerge: { mode: 'off', apps: [{ app: 'api', reviews: 'required' }] },
    };
    expect(await filterRoleRows('status', out, some, itemApp)).toEqual({
      kind: 'factory',
      health: { ciCheck: [{ app: 'web', ok: true }] },
      paused: false,
      liveStep: null,
      items: [{ key: 'WEB-1', app: 'web' }],
      merged: [],
      autoMerge: { mode: 'off', apps: [] },
    });
    expect(out.items).toHaveLength(2);
  });

  it('needsYou: totals counted again from the rows left; agent-item counts left out', async () => {
    const out = {
      rows: [
        { kind: 'brief', app: 'web' },
        { kind: 'brief', app: 'api' },
        { kind: 'session-pr', app: 'api' },
      ],
      briefsTotal: 2,
      openSessionPrs: 1,
      sessionLane: [
        { app: 'web', max: 1, held: 0, waiting: 0 },
        { app: 'api', max: 1, held: 1, waiting: 0 },
      ],
      forgeUnavailable: false,
      raisedTotal: 3,
      raisedUnverified: 0,
      raisedPending: 0,
      raisedPrivate: 1,
    };
    expect(await filterRoleRows('needsYou', out, some, itemApp)).toEqual({
      rows: [{ kind: 'brief', app: 'web' }],
      briefsTotal: 1,
      openSessionPrs: 0,
      sessionLane: [{ app: 'web', max: 1, held: 0, waiting: 0 }],
      forgeUnavailable: false,
    });
  });

  it('operations: app scopes, paused apps and app drift go; factory rows stay', async () => {
    const out = {
      operations: { paused: false, pausedApps: ['web', 'api'] },
      code: { pausedApps: ['api'] },
      scopes: [
        { scope: { kind: 'factory' } },
        { scope: { kind: 'app', app: 'api' } },
        { scope: { kind: 'app', app: 'web' } },
      ],
      drift: { checkedAt: null, items: [{ check: 'c', app: 'api' }, { check: 'd' }] },
    };
    expect(await filterRoleRows('operations', out, some, itemApp)).toEqual({
      operations: { paused: false, pausedApps: ['web'] },
      code: { pausedApps: [] },
      scopes: [{ scope: { kind: 'factory' } }, { scope: { kind: 'app', app: 'web' } }],
      drift: { checkedAt: null, items: [{ check: 'd' }] },
    });
  });

  it('slots: a live step of another app is hidden, the slot stays', async () => {
    const out = {
      slots: [
        { slot: 1, liveStep: { key: 'API-1', kind: 'build' } },
        { slot: 2, liveStep: { key: 'WEB-1', kind: 'build' } },
        { slot: 3, liveStep: null },
      ],
    };
    expect(await filterRoleRows('slots', out, some, itemApp)).toEqual({
      slots: [
        { slot: 1, liveStep: null },
        { slot: 2, liveStep: { key: 'WEB-1', kind: 'build' } },
        { slot: 3, liveStep: null },
      ],
    });
  });
});

describe('filterRoleRows: the cut answers still parse', () => {
  const some: AppVisibility = { kind: 'some', apps: new Set(['web']) };
  const itemApp = async (k: string) => ITEMS[k] ?? null;
  const T = '2026-12-21T10:00:00.000Z';
  const item = (key: string, app: string) => ({
    key,
    app,
    state: 'running',
    reason: null,
    title: null,
    runState: null,
    waitKind: null,
    tier: null,
    prNumber: null,
    prUrl: null,
    updatedAt: T,
  });
  const brief = (key: string, app: string) => ({
    kind: 'brief',
    id: `brief:${key}:1`,
    key,
    app,
    title: 'x',
    route: 'brief',
    acceptable: true,
    version: 1,
    acceptanceCount: 1,
    questionCount: 0,
    expiresAt: T,
  });

  it('status (factory)', async () => {
    const out = {
      kind: 'factory',
      health: {
        postgres: { status: 'ok' },
        vm: { status: 'ok' },
        harnessPin: { status: 'ok', pinned: null, found: null },
        config: { status: 'ok', appliedCommit: null, lastFailedCommit: null },
        ciCheck: [],
        extraUsageOffConfirmedAt: null,
      },
      paused: false,
      pauseReason: null,
      dailyRuns: { used: 0, cap: 1 },
      liveStep: { key: 'API-1', kind: 'build', startedAt: T },
      items: [item('WEB-1', 'web'), item('API-1', 'api'), item('NEW-1', 'onboarding')],
    };
    expect(ACTIONS.status.output.safeParse(out).success).toBe(true);
    const cut = (await filterRoleRows('status', out, some, itemApp)) as typeof out;
    expect(ACTIONS.status.output.safeParse(cut).success).toBe(true);
    expect(cut.items.map((i) => i.key)).toEqual(['WEB-1']);
    expect(cut.liveStep).toBeNull();
  });

  it('needsYou', async () => {
    const out = {
      rows: [brief('WEB-1', 'web'), brief('API-1', 'api')],
      briefsTotal: 2,
      openSessionPrs: 0,
      forgeUnavailable: false,
      raisedTotal: 0,
      raisedUnverified: 0,
      raisedPending: 0,
      raisedPrivate: 0,
    };
    expect(ACTIONS.needsYou.output.safeParse(out).success).toBe(true);
    const cut = await filterRoleRows('needsYou', out, some, itemApp);
    expect(ACTIONS.needsYou.output.safeParse(cut).success).toBe(true);
    expect(cut).toMatchObject({ briefsTotal: 1, rows: [{ key: 'WEB-1' }] });
  });

  it('slots and operations', async () => {
    const slots = {
      slots: [{ slot: 1, vm: 'ok', toolchains: null, login: 'ok', liveStep: { key: 'API-1', kind: 'build' } }],
    };
    expect(OPTIONAL_ACTIONS.slots.output.safeParse(slots).success).toBe(true);
    const cutSlots = await filterRoleRows('slots', slots, some, itemApp);
    expect(OPTIONAL_ACTIONS.slots.output.safeParse(cutSlots).success).toBe(true);
    expect(cutSlots).toMatchObject({ slots: [{ slot: 1, liveStep: null }] });
    const ops = {
      appliedCommit: null,
      operations: {
        paused: false,
        pauseReason: '',
        pausedApps: ['api', 'web'],
        dailyRunCap: 1,
        liveSteps: 1,
        sessionPollSeconds: 60,
      },
      code: { pausedApps: ['api'] },
      scopes: [
        {
          scope: { kind: 'app', app: 'api' },
          paused: true,
          emergency: true,
          codePaused: false,
          stopPr: null,
          resumePr: null,
          stopPrPending: true,
          notInCode: false,
        },
      ],
      restartNeeded: [],
      drift: { checkedAt: null, items: [{ check: 'c', level: 'notice', app: 'api', reason: 'r' }] },
    };
    expect(OPTIONAL_ACTIONS.operations.output.safeParse(ops).success).toBe(true);
    const cut = await filterRoleRows('operations', ops, some, itemApp);
    expect(OPTIONAL_ACTIONS.operations.output.safeParse(cut).success).toBe(true);
    expect(cut).toMatchObject({ operations: { pausedApps: ['web'] }, scopes: [], drift: { items: [] } });
  });

  it('a row with no app (app: null) is factory-wide and stays', async () => {
    const out = {
      steps: [
        { app: null, n: 1 },
        { app: 'api', n: 2 },
        { app: 'web', n: 3 },
      ],
    };
    expect(await filterRoleRows('digest', out, some, itemApp)).toEqual({
      steps: [
        { app: null, n: 1 },
        { app: 'web', n: 3 },
      ],
    });
  });
});

// Sign-in plan item 8: the run-control and read gates read the role table, per app.
import { ACTION_ROLES, type GitHubRole, type Repo, type RoleAction } from '@asf/api';
import { describe, expect, it } from 'vitest';
import {
  type AppVisibility,
  createRoleGate,
  filterRoleRows,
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

function gate(roles: Roles, opts: { forgeId?: number } = {}) {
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
    apps: () => APPS,
    controlRepo: CONTROL,
    ownerId: OWNER,
    itemApp: async (key) => ITEMS[key] ?? null,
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
        'close',
        'onboard',
        'request',
        'retry',
        'settingsPropose',
        'whoami',
      ].sort(),
    );
  });

  it('run control and the state-changing reads are live; other reads may use the 60 s cache', () => {
    for (const a of ['kill', 'pause', 'resume', 'replay', 'takeover', 'undo'] as const) {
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
    expect((await gate({ control: 'maintain' }).g.check(ALICE, 'takeover', { key: 'WEB-1', runId: 'x' })).ok).toBe(
      false,
    );
    expect((await gate({ web: 'admin' }).g.check(ALICE, 'undo', { key: 'WEB-1' })).ok).toBe(true);
    expect((await gate({ control: 'admin' }).g.check(ALICE, 'undo', { app: 'api', to: 'a'.repeat(40) })).ok).toBe(true);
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
    expect(await gate({ web: 'read', api: 'unreadable' }).g.check(ALICE, 'needsYou', {})).toMatchObject({
      ok: false,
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

  it('a person who reads every app sees everything; one who reads none is refused', async () => {
    expect(await gate({ web: 'read', api: 'admin' }).g.check(ALICE, 'history', {})).toMatchObject({
      ok: true,
      visible: { kind: 'all' },
    });
    expect(await gate({}).g.check(ALICE, 'history', {})).toMatchObject({ ok: false, refusal: { rule: 'role-none' } });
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

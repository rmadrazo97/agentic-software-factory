// inv-78: a person acts at their level (decision 60: the configured owner Ship, the control
// repository's writers Build, its readers Propose); missing data means non-member. Table: person ×
// action. Forge down → refused. A level removed mid-run: the next step waits. Sign-in plan item 9:
// the host-team `policy.levels` are gone; an old config that still sets them leaves the owner alone.
import { ApiError, type PersonLevel } from '@asf/api';
import { describe, expect, it } from 'vitest';
import { judgeAuthor } from '../items/gate.js';
import {
  ACTION_LEVELS,
  atLeast,
  createPeople,
  mergeReach,
  type PersonAction,
  peopleRefusal,
  personActor,
} from './index.js';
import { FakeTeams, MemoryPersonStore } from './testing/fakes.js';

const PERSON_ACTOR_RE = /^person:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}@(?:cli|slack|mcp)$/;

const OWNER_ID = 9;
const WRITER = 202;
const ADMIN = 203;
const READER = 303;
const STRANGER = 404; // no permission on the control repository
const CONTROL = { owner: 'acme', name: 'control' };

function world(o: { applied?: boolean; ownerOnly?: boolean } = {}) {
  const forge = new FakeTeams('acme');
  forge.perms.set(WRITER, 'write').set(ADMIN, 'admin').set(READER, 'read');
  const store = new MemoryPersonStore();
  const people = createPeople({
    forge,
    store,
    builtIn: () => (o.applied === false ? null : OWNER_ID),
    ownerOnly: () => o.ownerOnly === true,
    writersRepo: CONTROL,
  });
  return { forge, store, people };
}

const ACTIONS = Object.keys(ACTION_LEVELS) as PersonAction[];
const WHO: [string, number, PersonLevel | null][] = [
  ['the configured owner', OWNER_ID, 'ship'],
  ['a control-repo writer', WRITER, 'build'],
  ['a control-repo admin', ADMIN, 'build'],
  ['a control-repo reader', READER, 'propose'],
  ['a stranger', STRANGER, null],
];

describe('inv-78: person × action', () => {
  const rows = WHO.flatMap(([who, id, level]) => ACTIONS.map((a) => [who, id, level, a] as const));
  it.each(rows)('%s (%i, level %s) → %s', async (_who, id, level, action) => {
    const { people, store } = world();
    const r = await people.authorize(id, action);
    if (level === null) {
      expect(r).toEqual({ ok: false, rule: 'not-a-member' });
      expect(store.rows.size).toBe(0);
    } else if (atLeast(level, ACTION_LEVELS[action])) {
      expect(r.ok).toBe(true);
      if (r.ok) expect(r.person.level).toBe(level);
    } else {
      expect(r).toEqual({ ok: false, rule: 'level-too-low' });
      expect(store.rows.size).toBe(0);
    }
  });

  it('replay is Ship only; reads and request are Propose; deciding and stopping are Build', () => {
    expect(ACTION_LEVELS.replay).toBe('ship');
    for (const a of ['request', 'status', 'digest', 'needsYou', 'config', 'getStepInput'] as const)
      expect(ACTION_LEVELS[a]).toBe('propose');
    for (const a of ['accept', 'answer', 'retry', 'close', 'onboard', 'kill', 'pause', 'resume'] as const)
      expect(ACTION_LEVELS[a]).toBe('build');
  });
});

describe('decision 60: the control repository permission, read from the forge', () => {
  it('reads the control repository permission, never a team; the owner reads nothing', async () => {
    const { people, forge, store } = world();
    expect(await people.levelOf(OWNER_ID)).toEqual({ kind: 'level', level: 'ship' });
    expect(forge.permissionCalls).toHaveLength(0);
    expect(await people.levelOf(WRITER)).toEqual({ kind: 'level', level: 'build' });
    expect(await people.levelOf(READER)).toEqual({ kind: 'level', level: 'propose' });
    expect(await people.levelOf(STRANGER)).toEqual({ kind: 'non-member' });
    expect(forge.calls).toHaveLength(0);
    expect(forge.permissionCalls.every((c) => c.repo === CONTROL)).toBe(true);
    expect(store.rows.size).toBe(0);
  });

  it('the forge down: refused for everyone but the owner (stopping never waits on the forge)', async () => {
    const { people, forge, store } = world();
    forge.permissionDown = true;
    expect(await people.authorize(WRITER, 'status')).toEqual({ ok: false, rule: 'level-unreadable' });
    expect(await people.authorize(READER, 'request')).toEqual({ ok: false, rule: 'level-unreadable' });
    expect((await people.authorize(OWNER_ID, 'kill')).ok).toBe(true);
    expect(store.rows.size).toBe(1);
    const e = peopleRefusal('level-unreadable');
    expect(e).toBeInstanceOf(ApiError);
    expect(e.code).toBe('refused');
    expect(e.rule).toBe('level-unreadable');
  });

  it('no applied configuration: unreadable for everyone, the forge is not even asked', async () => {
    const { people, forge } = world({ applied: false });
    for (const [, id] of WHO) expect(await people.levelOf(id)).toEqual({ kind: 'unreadable', why: 'policy' });
    expect(forge.permissionCalls).toHaveLength(0);
  });

  it('no repository to read, or a forge without the read: unreadable (fail closed)', async () => {
    const forge = new FakeTeams('acme');
    forge.perms.set(WRITER, 'write');
    const store = new MemoryPersonStore();
    const noRepo = createPeople({ forge, store, builtIn: () => OWNER_ID });
    expect(await noRepo.levelOf(WRITER)).toEqual({ kind: 'unreadable', why: 'forge' });
    const noRead = createPeople({ forge: {}, store, builtIn: () => OWNER_ID, writersRepo: CONTROL });
    expect(await noRead.levelOf(WRITER)).toEqual({ kind: 'unreadable', why: 'forge' });
    expect(await noRead.levelOf(OWNER_ID)).toEqual({ kind: 'level', level: 'ship' });
  });

  it('bad forge IDs are never members, and the forge is not asked', async () => {
    const { people, forge } = world();
    for (const id of [0, -1, 1.5, Number.NaN]) expect(await people.levelOf(id)).toEqual({ kind: 'non-member' });
    expect(forge.permissionCalls).toHaveLength(0);
  });

  it('no cache: every call reads the forge', async () => {
    const { people, forge } = world();
    await people.authorize(WRITER, 'status');
    await people.authorize(WRITER, 'status');
    expect(forge.permissionCalls).toHaveLength(2);
  });
});

describe('SA-5 (decision github-signin §5.5): read on a public control repository gives nothing', () => {
  const STRANGER_PUBLIC = 505; // GitHub answers `read` for any account on a public repository
  const TRIAGER = 606;
  function publicWorld() {
    const w = world();
    // Not a collaborator: the legacy `permission` says read, the collaborator check did not answer 204.
    w.forge.access.set(`acme/control#${STRANGER_PUBLIC}`, { permission: 'read', roleName: null });
    w.forge.access.set(`acme/control#${TRIAGER}`, { permission: 'read', roleName: 'triage' });
    return w;
  }

  it('a stranger who reads only because the repository is public is no member, and gets no person row', async () => {
    const { people, store } = publicWorld();
    expect(await people.levelOf(STRANGER_PUBLIC)).toEqual({ kind: 'non-member' });
    for (const a of ['request', 'status', 'whoami'] as const) {
      expect(await people.authorize(STRANGER_PUBLIC, a)).toEqual({ ok: false, rule: 'not-a-member' });
    }
    expect(store.rows.size).toBe(0);
  });

  it('a confirmed read or triage collaborator is Propose; a writer is Build; the owner is Ship with no read', async () => {
    const { people, forge } = publicWorld();
    expect(await people.levelOf(READER)).toEqual({ kind: 'level', level: 'propose' });
    expect(await people.levelOf(TRIAGER)).toEqual({ kind: 'level', level: 'propose' });
    expect(await people.levelOf(WRITER)).toEqual({ kind: 'level', level: 'build' });
    expect(await people.levelOf(ADMIN)).toEqual({ kind: 'level', level: 'build' });
    const before = forge.permissionCalls.length;
    expect(await people.levelOf(OWNER_ID)).toEqual({ kind: 'level', level: 'ship' });
    expect(forge.permissionCalls).toHaveLength(before);
  });

  it('GitHub cannot answer: unreadable for the stranger too, never a level (fail closed)', async () => {
    const { people, forge, store } = publicWorld();
    forge.permissionDown = true;
    expect(await people.levelOf(STRANGER_PUBLIC)).toEqual({ kind: 'unreadable', why: 'forge' });
    expect(await people.authorize(STRANGER_PUBLIC, 'request')).toEqual({ ok: false, rule: 'level-unreadable' });
    expect(store.rows.size).toBe(0);
  });

  it("the tracker poll: a public stranger's labelled issue is gated (no level); a collaborator's is not", async () => {
    const { people } = publicWorld();
    expect(await judgeAuthor({ forgeId: STRANGER_PUBLIC, reason: 'user' }, people)).toEqual({
      gated: true,
      reason: 'no-level',
    });
    expect(await judgeAuthor({ forgeId: READER, reason: 'user' }, people)).toMatchObject({
      gated: false,
      level: 'propose',
    });
  });
});

describe('sign-in plan item 9: an old config that still sets the removed `levels`', () => {
  it('the configured owner alone acts (Ship, whatever the old team lists said); nobody else is a member', async () => {
    const { people, forge, store } = world({ ownerOnly: true });
    expect(await people.levelOf(OWNER_ID)).toEqual({ kind: 'level', level: 'ship' });
    for (const id of [WRITER, ADMIN, READER, STRANGER]) {
      expect(await people.authorize(id, 'status')).toEqual({ ok: false, rule: 'not-a-member' });
    }
    expect((await people.authorize(OWNER_ID, 'replay')).ok).toBe(true);
    // No team and no permission is read: the old host-team lists are never consulted.
    expect(forge.calls).toHaveLength(0);
    expect(forge.permissionCalls).toHaveLength(0);
    expect(store.rows.size).toBe(1);
  });
});

describe('identity 8: the level is read again at each step start', () => {
  it("a writer's access removed or unreadable: the step waits; restored, it goes", async () => {
    const { people, forge, store } = world();
    const ok = await people.authorize(WRITER, 'accept');
    const id = ok.ok ? ok.person.opaqueId : '';
    expect(await people.stepStart(id)).toEqual({ go: true, level: 'build' });
    forge.permissionDown = true;
    expect(await people.stepStart(id)).toEqual({ go: false, why: 'level-unreadable' });
    forge.permissionDown = false;
    forge.perms.set(WRITER, 'read');
    expect(await people.stepStart(id)).toEqual({ go: false, why: 'level-too-low' });
    forge.perms.delete(WRITER);
    expect(await people.stepStart(id)).toEqual({ go: false, why: 'not-a-member' });
    forge.perms.set(WRITER, 'write');
    expect(await people.stepStart(id)).toEqual({ go: true, level: 'build' });
    expect(store.rows.size).toBe(1);
  });

  it('a forgotten or unknown person is gone', async () => {
    const { people, store } = world();
    const ok = await people.authorize(OWNER_ID, 'accept');
    const id = ok.ok ? ok.person.opaqueId : '';
    await store.forgetPerson(id);
    expect(await people.stepStart(id)).toEqual({ go: false, why: 'not-a-member' });
    expect(await people.stepStart('00000000-0000-4000-8000-000000000000')).toEqual({ go: false, why: 'not-a-member' });
  });
});

describe('opaque IDs and reach', () => {
  it('one opaque ID per person, stable; the actor carries it, never the forge ID', async () => {
    const { people } = world();
    const a = await people.authorize(WRITER, 'status');
    const b = await people.authorize(WRITER, 'accept');
    expect(a.ok && b.ok && a.person.opaqueId === b.person.opaqueId).toBe(true);
    const actor = personActor(a.ok ? a.person.opaqueId : '', 'cli');
    expect(actor).toMatch(PERSON_ACTOR_RE);
    // As a number of its own: a random ID may hold the same three digits.
    expect(actor).not.toMatch(new RegExp(`(^|[^0-9a-z])${WRITER}([^0-9a-z]|$)`));
  });

  it('merge reach follows the level (F-005)', () => {
    expect(mergeReach('ship')).toBe('merge-tiers');
    expect(mergeReach('build')).toBe('pull-request');
    expect(mergeReach('propose')).toBe('none');
    expect(mergeReach(null)).toBe('none');
  });
});

// inv-78: a person acts at their level from host teams; missing data means non-member.
// Table: team × action. Forge down → refused. A level removed mid-run: the next step waits.
import { ApiError, type EffectiveLevels, type PersonLevel } from '@asf/api';
import { describe, expect, it } from 'vitest';
import {
  ACTION_LEVELS,
  atLeast,
  createPeople,
  levelFromRoster,
  mergeReach,
  namedSlugs,
  type PersonAction,
  parseHostTeam,
  peopleRefusal,
  personActor,
} from './index.js';
import { FakeTeams, MemoryPersonStore } from './testing/fakes.js';

const PERSON_ACTOR_RE = /^person:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}@(?:cli|slack|mcp)$/;

const SHIP = 101;
const BUILD = 202;
const MEMBER = 303; // in the organisation, in no team
const STRANGER = 404; // not in the organisation
const LEVELS: EffectiveLevels = { ship: ['@acme/leads'], build: ['@acme/devs'], propose: ['*'] };

function world(levels: EffectiveLevels | null = LEVELS) {
  const forge = new FakeTeams('acme').addTeam('leads', SHIP).addTeam('devs', BUILD);
  forge.members.add(MEMBER);
  const store = new MemoryPersonStore();
  const people = createPeople({ forge, store, org: 'acme', levels: () => levels });
  return { forge, store, people };
}

const ACTIONS = Object.keys(ACTION_LEVELS) as PersonAction[];
const WHO: [string, number, PersonLevel | null][] = [
  ['ship team', SHIP, 'ship'],
  ['build team', BUILD, 'build'],
  ['org member, no team (propose: *)', MEMBER, 'propose'],
  ['stranger', STRANGER, null],
];

describe('inv-78: team × action', () => {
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

  it('(bv) a Propose-level accept is refused, a Build-level one runs; a person in no team is a non-member', async () => {
    const levels = { ship: [], build: ['@acme/devs'], propose: ['@acme/sales'] };
    const { people, forge } = world(levels);
    forge.addTeam('sales', 505);
    expect(await people.authorize(505, 'accept')).toEqual({ ok: false, rule: 'level-too-low' });
    expect((await people.authorize(BUILD, 'accept')).ok).toBe(true);
    // Without '*', an organisation member in no named team holds nothing.
    expect(await people.authorize(MEMBER, 'request')).toEqual({ ok: false, rule: 'not-a-member' });
  });

  it('replay is Ship only; reads and request are Propose; deciding and stopping are Build', () => {
    expect(ACTION_LEVELS.replay).toBe('ship');
    for (const a of ['request', 'status', 'digest', 'needsYou', 'config', 'getStepInput'] as const)
      expect(ACTION_LEVELS[a]).toBe('propose');
    for (const a of ['accept', 'answer', 'retry', 'close', 'onboard', 'kill', 'pause', 'resume'] as const)
      expect(ACTION_LEVELS[a]).toBe('build');
  });
});

describe('inv-78: missing data means non-member', () => {
  it('forge down → refused, and no person row is created', async () => {
    const { people, forge, store } = world();
    forge.down = true;
    for (const id of [SHIP, BUILD, MEMBER]) {
      expect(await people.authorize(id, 'status')).toEqual({ ok: false, rule: 'level-unreadable' });
    }
    expect(store.rows.size).toBe(0);
    const e = peopleRefusal('level-unreadable');
    expect(e).toBeInstanceOf(ApiError);
    expect(e.code).toBe('refused');
    expect(e.rule).toBe('level-unreadable');
  });

  it('no applied Policy → unreadable, the forge is not even asked', async () => {
    const { people, forge } = world(null);
    expect(await people.levelOf(SHIP)).toEqual({ kind: 'unreadable', why: 'policy' });
    expect(forge.calls).toHaveLength(0);
  });

  it('empty levels → everyone is a non-member', async () => {
    const { people } = world({ ship: [], build: [], propose: [] });
    for (const [, id] of WHO) expect(await people.levelOf(id)).toEqual({ kind: 'non-member' });
  });

  it('a team of another organisation, an unknown slug or a nested path grants nobody', async () => {
    const { people, forge } = world({
      ship: ['@other/leads', '@acme/ghosts', '@acme/leads/sub'],
      build: [],
      propose: [],
    });
    forge.addTeam('ghosts'); // exists, holds nobody
    expect(await people.levelOf(SHIP)).toEqual({ kind: 'non-member' });
    expect(forge.calls[0]?.only).toEqual(['ghosts']);
  });

  it('a team member missing from the organisation member list is not trusted', () => {
    const roster = { org: 'acme', members: [BUILD], teams: [{ slug: 'leads', memberIds: [SHIP] }] };
    expect(levelFromRoster(SHIP, LEVELS, roster)).toBeNull();
  });

  it('a roster for another organisation is unreadable', async () => {
    const forge = new FakeTeams('evil').addTeam('leads', SHIP);
    const people = createPeople({
      forge: { teams: (_o, only) => forge.teams('evil', only) },
      store: new MemoryPersonStore(),
      org: 'acme',
      levels: () => LEVELS,
    });
    expect(await people.levelOf(SHIP)).toEqual({ kind: 'unreadable', why: 'forge' });
  });

  it('bad forge IDs are never members', () => {
    const roster = { org: 'acme', members: [0, -1], teams: [{ slug: 'leads', memberIds: [0, -1] }] };
    for (const id of [0, -1, 1.5, Number.NaN]) expect(levelFromRoster(id, LEVELS, roster)).toBeNull();
  });

  it('the highest level wins; case is ignored as on GitHub', async () => {
    const { people } = world({ ship: ['@ACME/Leads'], build: ['@acme/leads', '@acme/devs'], propose: ['*'] });
    expect(await people.levelOf(SHIP)).toEqual({ kind: 'level', level: 'ship' });
    expect(await people.levelOf(BUILD)).toEqual({ kind: 'level', level: 'build' });
  });
});

describe('identity 8: the level is read again at each step start', () => {
  it('a level removed mid-run: the next step waits; restored, it goes', async () => {
    const { people, forge, store } = world();
    const ok = await people.authorize(BUILD, 'accept');
    expect(ok.ok).toBe(true);
    const id = ok.ok ? ok.person.opaqueId : '';
    expect(await people.stepStart(id)).toEqual({ go: true, level: 'build' });
    forge.removeFromTeam('devs', BUILD); // still an org member: Propose through '*'
    expect(await people.stepStart(id)).toEqual({ go: false, why: 'level-too-low' });
    forge.members.delete(BUILD);
    expect(await people.stepStart(id)).toEqual({ go: false, why: 'not-a-member' });
    forge.members.add(BUILD);
    forge.addTeam('devs', BUILD);
    expect(await people.stepStart(id)).toEqual({ go: true, level: 'build' });
    expect(store.rows.size).toBe(1);
  });

  it('forge down at a step start: the step waits, never goes', async () => {
    const { people, forge } = world();
    const ok = await people.authorize(SHIP, 'accept');
    forge.down = true;
    expect(await people.stepStart(ok.ok ? ok.person.opaqueId : '')).toEqual({ go: false, why: 'level-unreadable' });
  });

  it('a forgotten or unknown person is gone', async () => {
    const { people, store } = world();
    const ok = await people.authorize(SHIP, 'accept');
    const id = ok.ok ? ok.person.opaqueId : '';
    await store.forgetPerson(id);
    expect(await people.stepStart(id)).toEqual({ go: false, why: 'not-a-member' });
    expect(await people.stepStart('00000000-0000-4000-8000-000000000000')).toEqual({ go: false, why: 'not-a-member' });
  });

  it('no cache: every call reads the forge', async () => {
    const { people, forge } = world();
    await people.authorize(SHIP, 'status');
    await people.authorize(SHIP, 'status');
    expect(forge.calls).toHaveLength(2);
    expect(forge.calls[0]).toEqual({ org: 'acme', only: ['devs', 'leads'] });
  });
});

describe('opaque IDs and reach', () => {
  it('one opaque ID per person, stable; the actor carries it, never the forge ID', async () => {
    const { people } = world();
    const a = await people.authorize(SHIP, 'status');
    const b = await people.authorize(SHIP, 'replay');
    expect(a.ok && b.ok && a.person.opaqueId === b.person.opaqueId).toBe(true);
    const actor = personActor(a.ok ? a.person.opaqueId : '', 'cli');
    expect(actor).toMatch(PERSON_ACTOR_RE);
    expect(actor).not.toContain(String(SHIP));
  });

  it('merge reach follows the level (F-005)', () => {
    expect(mergeReach('ship')).toBe('merge-tiers');
    expect(mergeReach('build')).toBe('pull-request');
    expect(mergeReach('propose')).toBe('none');
    expect(mergeReach(null)).toBe('none');
  });

  it('parses host teams against the linked organisation', () => {
    expect(parseHostTeam('*', 'acme')).toEqual({ kind: 'members' });
    expect(parseHostTeam('@Acme/Devs', 'acme')).toEqual({ kind: 'team', slug: 'devs' });
    expect(parseHostTeam('@other/devs', 'acme')).toEqual({ kind: 'none', why: 'other-org' });
    expect(parseHostTeam('@acme/a/b', 'acme')).toEqual({ kind: 'none', why: 'bad-shape' });
    expect(parseHostTeam('acme/devs', 'acme')).toEqual({ kind: 'none', why: 'bad-shape' });
    expect(namedSlugs({ ship: ['@acme/b', '*'], build: ['@acme/a', '@x/c'], propose: ['@acme/b'] }, 'acme')).toEqual([
      'a',
      'b',
    ]);
  });
});

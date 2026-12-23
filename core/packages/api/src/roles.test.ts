import { describe, expect, it } from 'vitest';
import { ACTION_NAMES, OPTIONAL_ACTION_NAMES, TEAM_CHAT_DECISION_NAMES, UNDO_ACTION } from './actions.js';
import {
  ACTION_ROLES,
  CHAT_DECISION_ROLE_AS,
  GITHUB_ROLES,
  GitHubRoleSchema,
  type RoleAction,
  roleAtLeast,
  roleMeets,
  roleNeedFor,
} from './roles.js';

describe('GitHub roles (sign-in plan item 3, §5.5)', () => {
  it("are GitHub's five, weakest first", () => {
    expect(GITHUB_ROLES).toEqual(['read', 'triage', 'write', 'maintain', 'admin']);
    expect(GitHubRoleSchema.safeParse('ship').success).toBe(false);
    expect(GitHubRoleSchema.safeParse('none').success).toBe(false);
  });

  it('rank in order; null holds nothing', () => {
    expect(roleAtLeast('admin', 'read')).toBe(true);
    expect(roleAtLeast('write', 'write')).toBe(true);
    expect(roleAtLeast('triage', 'write')).toBe(false);
    expect(roleAtLeast('maintain', 'admin')).toBe(false);
    expect(roleAtLeast(null, 'read')).toBe(false);
  });

  it('has a row for every catalogue action, every optional action and undo, and nothing else', () => {
    const all: string[] = [...ACTION_NAMES, ...OPTIONAL_ACTION_NAMES, UNDO_ACTION.name];
    expect(Object.keys(ACTION_ROLES).sort()).toEqual([...new Set(all)].sort());
  });

  it('reads, triage, decisions, maintain and admin follow the table of §5.5', () => {
    expect(roleNeedFor('status')).toEqual({ scope: 'apps', role: 'read' });
    expect(roleNeedFor('request')).toEqual({ scope: 'app', role: 'triage' });
    // Decision 103: approving a plan needs no right to push.
    for (const a of ['accept', 'adjust'] as const) expect(roleNeedFor(a)).toEqual({ scope: 'app', role: 'triage' });
    for (const a of ['cancel', 'answer', 'retry', 'close'] as const) {
      expect(roleNeedFor(a)).toEqual({ scope: 'app', role: 'write' });
    }
    expect(roleNeedFor('pause')).toEqual({ scope: 'factory', role: 'maintain' });
    expect(roleNeedFor('settingsPropose')).toEqual({ scope: 'factory', role: 'write' });
    expect(roleNeedFor('whoami')).toEqual({ scope: 'person' });
  });

  it('kill and resume need what their input reaches', () => {
    expect(roleNeedFor('kill', { key: 'ASF-1' })).toEqual({ scope: 'app', role: 'write' });
    expect(roleNeedFor('kill', { app: 'shop' })).toEqual({ scope: 'app', role: 'maintain', orFactory: 'admin' });
    expect(roleNeedFor('kill', { all: true })).toEqual({ scope: 'factory', role: 'admin' });
    expect(roleNeedFor('resume', {})).toEqual({ scope: 'factory', role: 'maintain' });
    expect(roleNeedFor('resume', { app: 'shop' })).toEqual({ scope: 'app', role: 'maintain', orFactory: 'maintain' });
  });

  it('an unknown input shape fails closed to the control repository admin', () => {
    expect(roleNeedFor('kill', {})).toEqual({ scope: 'factory', role: 'admin' });
    expect(roleNeedFor('kill', null)).toEqual({ scope: 'factory', role: 'admin' });
    expect(roleNeedFor('kill')).toEqual({ scope: 'factory', role: 'admin' });
  });

  it('an input holding two kill shapes gets the wider need', () => {
    expect(roleNeedFor('kill', { key: 'ASF-1', all: true })).toEqual({ scope: 'factory', role: 'admin' });
    expect(roleNeedFor('kill', { key: 'ASF-1', app: 'shop' })).toEqual({
      scope: 'app',
      role: 'maintain',
      orFactory: 'admin',
    });
    expect(roleNeedFor('resume', { app: 'shop', extra: 1 })).toEqual({ scope: 'factory', role: 'maintain' });
  });

  it("the factory's view of one app needs read on both repositories; machines need maintain", () => {
    for (const a of ['pipeline', 'skills', 'agents'] as const) {
      const need = roleNeedFor(a);
      expect(roleMeets(need, { factoryRole: 'read', appRole: 'read' })).toBe(true);
      expect(roleMeets(need, { factoryRole: 'admin', appRole: null })).toBe(false);
      expect(roleMeets(need, { factoryRole: null, appRole: 'admin' })).toBe(false);
    }
    for (const a of ['machines', 'slots', 'vmToolchains'] as const) {
      expect(roleMeets(roleNeedFor(a), { factoryRole: 'write' })).toBe(false);
      expect(roleMeets(roleNeedFor(a), { factoryRole: 'maintain' })).toBe(true);
    }
  });

  it('a triage collaborator asks for work and approves its plan, and can neither merge nor stop it', () => {
    const t = { appRole: 'triage', factoryRole: null } as const;
    for (const a of ['request', 'accept', 'adjust'] as const) expect(roleMeets(roleNeedFor(a), t)).toBe(true);
    for (const a of ['approve', 'requestChanges', 'cancel', 'answer', 'retry', 'close', 'undo', 'takeover'] as const) {
      expect([a, roleMeets(roleNeedFor(a), t)]).toEqual([a, false]);
    }
    expect(roleMeets(roleNeedFor('kill', { key: 'ASF-1' }), t)).toBe(false);
    expect(roleMeets(roleNeedFor('accept'), { appRole: 'read' })).toBe(false);
  });

  it('a write collaborator decides on their app but cannot undo, take over, pause or stop everything', () => {
    const w = { appRole: 'write', factoryRole: null } as const;
    expect(roleMeets(roleNeedFor('accept'), w)).toBe(true);
    expect(roleMeets(roleNeedFor('kill', { key: 'ASF-1' }), w)).toBe(true);
    expect(roleMeets(roleNeedFor('kill', { app: 'shop' }), w)).toBe(false);
    expect(roleMeets(roleNeedFor('kill', { all: true }), w)).toBe(false);
    expect(roleMeets(roleNeedFor('undo'), w)).toBe(false);
    expect(roleMeets(roleNeedFor('takeover'), w)).toBe(false);
    expect(roleMeets(roleNeedFor('pause'), w)).toBe(false);
    expect(roleMeets(roleNeedFor('config'), w)).toBe(false);
  });

  it('the control repository opens no app: a factory role alone reads no app data', () => {
    const f = { appRole: null, factoryRole: 'admin' } as const;
    expect(roleMeets(roleNeedFor('status'), f)).toBe(false);
    expect(roleMeets(roleNeedFor('contextFiles'), f)).toBe(false);
    expect(roleMeets(roleNeedFor('accept'), f)).toBe(false);
    // Admin's "undo and takeover anywhere".
    expect(roleMeets(roleNeedFor('undo'), f)).toBe(true);
    expect(roleMeets(roleNeedFor('takeover'), f)).toBe(true);
    expect(roleMeets(roleNeedFor('kill', { all: true }), f)).toBe(true);
    expect(roleMeets(roleNeedFor('kill', { app: 'shop' }), f)).toBe(true);
    expect(roleMeets(roleNeedFor('resume', { app: 'shop' }), f)).toBe(true);
  });

  it('factory reads that carry rows of several apps filter them by the app role', () => {
    expect(roleNeedFor('digest')).toEqual({ scope: 'factory', role: 'read', rowsByApp: 'read' });
    expect(roleNeedFor('operations')).toEqual({ scope: 'factory', role: 'read', rowsByApp: 'read' });
    expect(roleNeedFor('slots')).toEqual({ scope: 'factory', role: 'maintain', rowsByApp: 'read' });
    expect(roleNeedFor('replay')).toEqual({ scope: 'factory', role: 'maintain', rowsByApp: 'maintain' });
    // The Security & access screen: people and decisions only on the apps the person reads.
    expect(roleNeedFor('accessPeople')).toEqual({ scope: 'factory', role: 'read', rowsByApp: 'read' });
    expect(roleNeedFor('accessDecisions')).toEqual({ scope: 'factory', role: 'read', rowsByApp: 'read' });
    expect(roleNeedFor('accessChecks')).toEqual({ scope: 'factory', role: 'read' });
    // Reviews from the console: the card reads the item's app; approving and requesting changes decide on it.
    expect(roleNeedFor('reviewCard')).toEqual({ scope: 'app', role: 'read' });
    expect(roleNeedFor('approve')).toEqual({ scope: 'app', role: 'write' });
    expect(roleNeedFor('requestChanges')).toEqual({ scope: 'app', role: 'write' });
  });

  it('orFactory below admin does not reach admin-only actions', () => {
    const m = { appRole: null, factoryRole: 'maintain' } as const;
    expect(roleMeets(roleNeedFor('undo'), m)).toBe(false);
    expect(roleMeets(roleNeedFor('takeover'), m)).toBe(false);
    expect(roleMeets(roleNeedFor('kill', { app: 'shop' }), m)).toBe(false);
    expect(roleMeets(roleNeedFor('resume', { app: 'shop' }), m)).toBe(true);
    expect(roleMeets(roleNeedFor('resume', { app: 'shop' }), { factoryRole: 'write' })).toBe(false);
  });

  it('every team chat decision route counts as a catalogue action', () => {
    expect(Object.keys(CHAT_DECISION_ROLE_AS).sort()).toEqual([...TEAM_CHAT_DECISION_NAMES].sort());
    expect(roleNeedFor(CHAT_DECISION_ROLE_AS.confirm)).toEqual({ scope: 'app', role: 'triage' });
    expect(roleNeedFor(CHAT_DECISION_ROLE_AS.decisionDoor)).toEqual({ scope: 'person' });
  });

  it('onboard needs write on the control repository and admin on the repository it names', () => {
    const need = roleNeedFor('onboard');
    expect(roleMeets(need, { factoryRole: 'write', targetRole: 'admin' })).toBe(true);
    expect(roleMeets(need, { factoryRole: 'write', targetRole: 'write' })).toBe(false);
    expect(roleMeets(need, { factoryRole: 'write' })).toBe(false);
    expect(roleMeets(need, { factoryRole: 'read', targetRole: 'admin' })).toBe(false);
  });

  it('no role is needed below read anywhere, and nothing but person needs no role', () => {
    for (const a of Object.keys(ACTION_ROLES) as RoleAction[]) {
      const need = roleNeedFor(a, {});
      if (need.scope === 'person') expect(['whoami', 'chatWhoami', 'chatLinkCode', 'chatUnlink']).toContain(a);
      else expect(['app', 'apps', 'factory']).toContain(need.scope);
    }
    const persons = (Object.keys(ACTION_ROLES) as RoleAction[]).filter((a) => roleNeedFor(a, {}).scope === 'person');
    expect(persons.sort()).toEqual(['chatLinkCode', 'chatUnlink', 'chatWhoami', 'whoami']);
    for (const a of Object.keys(ACTION_ROLES) as RoleAction[]) {
      const need = roleNeedFor(a, {});
      if (need.scope !== 'person') expect(roleMeets(need, {})).toBe(false);
    }
  });
});

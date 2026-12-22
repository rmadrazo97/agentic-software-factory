// `factory access [people | checks | log]`: the Security & access screen, view only. People and their
// GitHub role per app ("not known" where GitHub did not answer, "no access" where they hold none),
// the owner only while the switch is off; the sign-in App, the review App (device flow on is a
// problem) and the chat door; recent decisions with "someone no longer listed" and the two counts
// kept apart; all three with no view; --json as served; a plain line for an older service.
import { type AccessChecksOutput, type AccessDecisionsOutput, type AccessPeopleOutput, ApiError } from '@asf/api';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { makeTestEnv, type TestEnv } from './testing/env.js';

let t: TestEnv;
beforeEach(async () => {
  t = await makeTestEnv();
});
afterEach(async () => {
  await t.cleanup();
});

// The test clock is 2026-11-30T10:00:00Z.
const PEOPLE: AccessPeopleOutput = {
  fromGitHub: true,
  owner: { login: 'octo-owner', id: 101 },
  readAt: '2026-11-30T09:59:20.000Z',
  apps: [
    { app: null, repo: { owner: 'octo-owner', name: 'control' }, control: true, state: 'ok', personal: true },
    { app: 'shop', repo: { owner: 'octo-owner', name: 'shop-web' }, control: false, state: 'ok', personal: true },
    { app: 'blog', repo: { owner: 'octo-owner', name: 'blog' }, control: false, state: 'unreadable', personal: true },
  ],
  people: [
    {
      login: 'octo-owner',
      id: 101,
      name: 'Octo Owner',
      roles: [
        { app: null, role: 'admin' },
        { app: 'shop', role: 'admin' },
      ],
    },
    { login: 'pat-dev', id: 202, name: 'Pat \u001b[31mDev', roles: [{ app: 'shop', role: 'write' }] },
  ],
  hiddenApps: 2,
  more: true,
};

const PEOPLE_OFF: AccessPeopleOutput = {
  fromGitHub: false,
  owner: { login: 'octo-owner', id: 101 },
  readAt: null,
  apps: [],
  people: [],
  hiddenApps: 0,
  more: false,
};

const CHECKS: AccessChecksOutput = {
  signIn: {
    clientId: 'Iv1.signin0000',
    kind: 'github-app',
    slug: 'example-signin',
    deviceFlow: 'on',
    checkedAt: '2026-11-30T09:55:00.000Z',
    callbacks: [
      { url: 'http://127.0.0.1/_console/signin/callback', use: 'console-local' },
      { url: 'http://127.0.0.1/callback', use: 'mcp-local' },
    ],
  },
  reviewApp: { clientId: 'Iv1.review0000', deviceFlow: 'on' },
  mcp: {
    public: {
      url: 'https://factory.example.test/mcp',
      clientId: 'Iv1.door0000',
      tools: ['whoami', 'status'],
      who: 'owner',
      text: false,
      write: false,
    },
  },
  github: 'not-answering',
  since: '2026-11-30T09:50:00.000Z',
};

const LOG: AccessDecisionsOutput = {
  rows: [
    {
      at: '2026-11-30T09:48:00.000Z',
      login: 'pat-dev',
      verb: 'accepted',
      key: 'SHOP-29',
      app: 'shop',
      role: 'write',
      door: 'console',
    },
    {
      at: '2026-11-30T08:00:00.000Z',
      login: null,
      verb: 'refused',
      role: 'write',
      door: 'console',
      refused: { action: 'pause', rule: 'not-owner' },
    },
    { at: '2026-11-29T10:00:00.000Z', login: 'octo-owner', verb: 'paused', role: 'owner', door: 'cli' },
  ],
  hidden: 3,
  unnamedRefusals: 1,
};

describe('factory access', () => {
  it('people: a role per app, "not known" where GitHub did not answer, "no access" where none, the notes', async () => {
    t.server.onOptional('accessPeople', () => PEOPLE);
    expect(await t.run('access', 'people')).toBe(0);
    const out = t.stdout();
    expect(out).toContain('GitHub as the access list: on. GitHub roles decide (read 40s ago).');
    expect(out).toContain('octo-owner/control (control repo)');
    expect(out).toContain('shop-web');
    expect(out).toContain('blog');
    expect(out).toContain('GitHub did not answer: roles not known');
    expect(out).toContain('https://github.com/octo-owner/shop-web/settings/access');
    expect(out).toContain('@octo-owner (owner)  control repo: admin · shop: admin · blog: not known  (Octo Owner)');
    expect(out).toContain('@pat-dev  control repo: no access · shop: write · blog: not known  (Pat \\u{1b}[31mDev)');
    expect(out).toContain('2 apps are hidden: you hold no role on them.');
    expect(out).toContain('A list was cut');
    expect(out).toContain('a collaborator is always write and the owner admin');
    expect(out).not.toContain('\u001b');
  });

  it('people with the switch off: the owner only, nothing read from GitHub', async () => {
    t.server.onOptional('accessPeople', () => PEOPLE_OFF);
    expect(await t.run('access', 'people')).toBe(0);
    const out = t.stdout();
    expect(out).toContain('GitHub as the access list: off. Only the owner decides.');
    expect(out).toContain('Owner: @octo-owner');
    expect(out).toContain('Roles on GitHub are not read');
    expect(out).not.toContain('People\n');
  });

  it('people: one hidden app, no read time, a person with no profile name', async () => {
    t.server.onOptional('accessPeople', () => ({
      ...PEOPLE,
      readAt: null,
      hiddenApps: 1,
      more: false,
      people: [{ login: 'sam-ops', id: 303, roles: [{ app: 'shop', role: 'maintain' }] }],
    }));
    expect(await t.run('access', 'people')).toBe(0);
    const out = t.stdout();
    expect(out).toContain('GitHub as the access list: on. GitHub roles decide.\n');
    expect(out).toContain('  @sam-ops  control repo: no access · shop: maintain · blog: not known\n');
    expect(out).toContain('1 app is hidden: you hold no role on it.');
    expect(out).not.toContain('A list was cut');
  });

  it('a name cannot come before the login it belongs to', async () => {
    t.server.onOptional('accessPeople', () => ({
      ...PEOPLE,
      people: [{ login: 'pat-dev', id: 202, name: 'Octo Owner @octo-owner (owner)', roles: [] }],
    }));
    expect(await t.run('access', 'people')).toBe(0);
    expect(t.stdout()).toContain('  @pat-dev  control repo: no access');
  });

  it('checks: the sign-in App and its callbacks, review App device flow on is a problem, the chat door, GitHub down', async () => {
    t.server.onOptional('accessChecks', () => CHECKS);
    expect(await t.run('access', 'checks')).toBe(0);
    const out = t.stdout();
    expect(out).toContain(
      'Sign-in App      example-signin (Iv1.signin0000) · github-app · device flow on, checked 5m00s ago',
    );
    expect(out).toContain('http://127.0.0.1/_console/signin/callback  the console on this computer, any port');
    expect(out).toContain('http://127.0.0.1/callback                  agents on this computer (MCP)');
    expect(out).toContain('Review App       Iv1.review0000 · device flow on: a problem, it must be off');
    expect(out).toContain('Chat connector   on · https://factory.example.test/mcp · App Iv1.door0000');
    expect(out).toContain('tools whoami, status · the owner only');
    expect(out).toContain('run text in answers: off · changes from chat: off');
    expect(out).toContain('GitHub           not answering since 10m00s ago');
  });

  it('checks with nothing set up: not configured, the door off, GitHub answering', async () => {
    t.server.onOptional('accessChecks', () => ({ signIn: null, reviewApp: null, mcp: { public: null }, github: 'ok' }));
    expect(await t.run('access', 'checks')).toBe(0);
    const out = t.stdout();
    expect(out).toContain('Sign-in App      not configured');
    expect(out).toContain('Review App       not configured\n');
    expect(out).toContain('Chat connector   off: no public listener');
    expect(out).toContain('GitHub           answering');
  });

  it('log: newest first, "someone no longer listed", refusals with their rule, the two counts apart', async () => {
    t.server.onOptional('accessDecisions', () => LOG);
    expect(await t.run('access', 'log')).toBe(0);
    const out = t.stdout();
    expect(out).toContain('12m00s ago  @pat-dev                  accepted SHOP-29 · shop · as write · console');
    expect(out).toContain(
      '2h00m ago   someone no longer listed  refused pause (not-owner) · the factory · as write · console',
    );
    expect(out).toContain('1d00h ago   @octo-owner               paused · the factory · as owner · CLI');
    expect(out).toContain('3 rows on apps you hold no role on are hidden.');
    expect(out).toContain('1 refusal by people the log does not name.');
    expect(out).toContain('Sign-ins are not listed');
  });

  it('log with no rows says so', async () => {
    t.server.onOptional('accessDecisions', () => ({ rows: [], hidden: 0, unnamedRefusals: 0 }));
    expect(await t.run('access', 'log')).toBe(0);
    expect(t.stdout()).toContain('No decisions or refusals in the recent log.');
    expect(t.stdout()).not.toContain('hidden');
  });

  it('no view: all three, in the screen’s order', async () => {
    t.server.onOptional('accessPeople', () => PEOPLE);
    t.server.onOptional('accessChecks', () => CHECKS);
    t.server.onOptional('accessDecisions', () => LOG);
    expect(await t.run('access')).toBe(0);
    const out = t.stdout();
    const at = ['== People ==', '== Sign-in and doors ==', '== Recent decisions =='].map((h) => out.indexOf(h));
    expect(at.every((i) => i >= 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
  });

  it('--json prints one view as served, or all three as one object', async () => {
    t.server.onOptional('accessPeople', () => PEOPLE);
    t.server.onOptional('accessChecks', () => CHECKS);
    t.server.onOptional('accessDecisions', () => LOG);
    expect(await t.run('access', 'checks', '--json')).toBe(0);
    expect(JSON.parse(t.stdout())).toEqual(CHECKS);
  });

  it('--json for people and for the log prints each as served', async () => {
    t.server.onOptional('accessPeople', () => PEOPLE);
    expect(await t.run('access', 'people', '--json')).toBe(0);
    expect(JSON.parse(t.stdout())).toEqual(PEOPLE);
    t.server.onOptional('accessDecisions', () => LOG);
    const out = t.stdout().length;
    expect(await t.run('access', 'log', '--json')).toBe(0);
    expect(JSON.parse(t.stdout().slice(out))).toEqual(LOG);
  });

  it('no view: one read refused fails the command, nothing half-printed', async () => {
    t.server.onOptional('accessPeople', () => PEOPLE);
    t.server.onOptional('accessChecks', () => {
      throw new ApiError('forbidden', 'needs read on the control repository', 'role-none');
    });
    t.server.onOptional('accessDecisions', () => LOG);
    expect(await t.run('access')).not.toBe(0);
    expect(t.stderr()).toContain('forbidden/role-none');
    expect(t.stdout()).not.toContain('== People ==');
  });

  it('--json with no view: { people, checks, log }', async () => {
    t.server.onOptional('accessPeople', () => PEOPLE_OFF);
    t.server.onOptional('accessChecks', () => CHECKS);
    t.server.onOptional('accessDecisions', () => LOG);
    expect(await t.run('access', '--json')).toBe(0);
    expect(JSON.parse(t.stdout())).toEqual({ people: PEOPLE_OFF, checks: CHECKS, log: LOG });
  });

  it('a refusal at the role gate is printed with its rule', async () => {
    t.server.onOptional('accessPeople', () => {
      throw new ApiError('forbidden', 'needs read on the control repository', 'role-none');
    });
    expect(await t.run('access', 'people')).not.toBe(0);
    expect(t.stderr()).toContain('forbidden/role-none');
  });

  it('an older service: says it does not serve the reads yet', async () => {
    expect(await t.run('access', 'people')).not.toBe(0);
    expect(t.stderr()).toContain('does not serve the Security & access reads yet');
  });

  it('refuses a view it does not know', async () => {
    expect(await t.run('access', 'everyone')).not.toBe(0);
    expect(t.stderr()).toContain('one of people, checks, log');
  });
});

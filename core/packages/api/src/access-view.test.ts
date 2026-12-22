import { describe, expect, it } from 'vitest';
import {
  ACCESS_LIMITS,
  ACCESS_REFUSED_ACTIONS,
  ACCESS_REFUSED_RULES,
  ACCESS_SIGN_IN_KINDS,
  AccessChecksInputSchema,
  AccessChecksOutputSchema,
  AccessDecisionsInputSchema,
  AccessDecisionsOutputSchema,
  AccessPeopleInputSchema,
  AccessPeopleOutputSchema,
  CONSOLE_CALLBACK_PATH,
  LOOPBACK_CALLBACK_USES,
  LOOPBACK_CALLBACKS,
} from './access-view.js';
import { ACTION_NAMES, MCP_SESSION_ACTION_NAMES, OPTIONAL_ACTIONS } from './actions.js';
import { LOG_EVENTS } from './events.js';
import { GitHubAppSlugSchema, IdentityAppSchema, ReviewAppSchema } from './host.js';
import { MCP_PUBLIC_TOOLS } from './remote-mcp.js';
import { ACTION_ROLES } from './roles.js';

const AT = '2026-12-21T10:00:00.000Z';
const people = {
  fromGitHub: true,
  owner: { login: 'owner-one', id: 1 },
  readAt: AT,
  apps: [
    { app: null, repo: { owner: 'owner-one', name: 'control' }, control: true, state: 'ok', personal: true },
    { app: 'shop', repo: { owner: 'owner-one', name: 'shop' }, control: false, state: 'unreadable', personal: true },
  ],
  people: [
    {
      login: 'helper-two',
      id: 2,
      name: 'Helper Two',
      roles: [
        { app: null, role: 'read' },
        { app: 'shop', role: 'write' },
      ],
    },
  ],
  hiddenApps: 1,
  more: false,
};
const checks = {
  signIn: {
    clientId: 'Iv23liSignIn',
    kind: 'github-app',
    slug: 'factory-sign-in',
    deviceFlow: 'on',
    checkedAt: AT,
    callbacks: [
      ...LOOPBACK_CALLBACKS.map((url) => ({ url, use: LOOPBACK_CALLBACK_USES[url] })),
      { url: `https://factory.example.com${CONSOLE_CALLBACK_PATH}`, use: 'console-served' },
    ],
  },
  reviewApp: { clientId: 'Iv23liReview', deviceFlow: 'off' },
  mcp: {
    public: {
      url: 'https://mcp.example.com/mcp',
      clientId: 'Iv23liMcp',
      tools: ['status', 'needs_you'],
      who: 'owner',
      text: false,
      write: false,
    },
  },
  github: 'not-answering',
  since: AT,
};
const row = {
  at: AT,
  login: 'helper-two',
  verb: 'accepted',
  key: 'GH-12',
  app: 'shop',
  role: 'write',
  door: 'console',
};
const decisions = {
  rows: [
    row,
    { at: AT, login: null, verb: 'refused', door: 'cli', refused: { action: 'pause', rule: 'not-owner' } },
    { at: AT, login: 'owner-one', verb: 'paused', role: 'owner', door: 'cli' },
  ],
  hidden: 2,
  unnamedRefusals: 1,
};

describe('the Security & access actions', () => {
  it('are three optional reads on the cli and console doors, with no MCP tool', () => {
    for (const [n, path] of [
      ['accessPeople', '/v1/access/people'],
      ['accessChecks', '/v1/access/checks'],
      ['accessDecisions', '/v1/access/decisions'],
    ] as const) {
      const a = OPTIONAL_ACTIONS[n];
      expect(a.name).toBe(n);
      expect(a.path).toBe(path);
      expect([...a.doors]).toEqual(['cli', 'console']);
      expect(a.mcpTool).toBeNull();
      expect(a.mutates).toBe(false);
      expect(ACTION_NAMES as readonly string[]).not.toContain(n);
      expect(MCP_SESSION_ACTION_NAMES as readonly string[]).not.toContain(n);
    }
  });

  it('need read on the control repository; people and decisions are cut per app', () => {
    expect(ACTION_ROLES.accessPeople).toEqual({ scope: 'factory', role: 'read', rowsByApp: 'read' });
    expect(ACTION_ROLES.accessDecisions).toEqual({ scope: 'factory', role: 'read', rowsByApp: 'read' });
    expect(ACTION_ROLES.accessChecks).toEqual({ scope: 'factory', role: 'read' });
  });

  it('take strict inputs', () => {
    expect(AccessPeopleInputSchema.safeParse({}).success).toBe(true);
    expect(AccessPeopleInputSchema.safeParse({ app: 'shop' }).success).toBe(false);
    expect(AccessChecksInputSchema.safeParse({}).success).toBe(true);
    expect(AccessChecksInputSchema.safeParse({ x: 1 }).success).toBe(false);
    expect(AccessDecisionsInputSchema.safeParse({}).success).toBe(true);
    expect(AccessDecisionsInputSchema.safeParse({ limit: 100, person: 'helper-two' }).success).toBe(true);
    for (const limit of [0, 101, 1.5]) {
      expect(AccessDecisionsInputSchema.safeParse({ limit }).success, String(limit)).toBe(false);
    }
    expect(AccessDecisionsInputSchema.safeParse({ person: 'not a login' }).success).toBe(false);
    expect(AccessDecisionsInputSchema.safeParse({ app: 'shop' }).success).toBe(false);
  });
});

describe('the copies kept to avoid an import cycle', () => {
  it('take every tool the remote MCP door lists (remote-mcp.ts imports actions.ts)', () => {
    const pub = checks.mcp.public;
    const tools = [...MCP_PUBLIC_TOOLS];
    expect(AccessChecksOutputSchema.safeParse({ ...checks, mcp: { public: { ...pub, tools } } }).success).toBe(true);
  });

  it('match host.ts', () => {
    expect([...ACCESS_SIGN_IN_KINDS]).toEqual(IdentityAppSchema.shape.kind.unwrap().options);
    const base = checks.reviewApp;
    for (const clientId of ['Iv23liReview', 'a.b_c-1', '', 'x'.repeat(65), 'has space', 'é']) {
      const host = ReviewAppSchema.safeParse({ clientId }).success;
      const here = AccessChecksOutputSchema.safeParse({ ...checks, reviewApp: { ...base, clientId } }).success;
      expect(here, clientId).toBe(host);
    }
    for (const slug of ['factory-review', 'a', '-a', 'Upper', 'a_b', 'a'.repeat(65)]) {
      const host = GitHubAppSlugSchema.safeParse(slug).success;
      const here = AccessChecksOutputSchema.safeParse({ ...checks, reviewApp: { ...base, slug } }).success;
      expect(here, slug).toBe(host);
    }
  });
});

describe('accessPeople', () => {
  it('parses a full answer, and the switch-off answer', () => {
    expect(AccessPeopleOutputSchema.parse(people)).toEqual(people);
    const off = { ...people, fromGitHub: false, readAt: null, apps: [], people: [], hiddenApps: 0 };
    expect(AccessPeopleOutputSchema.safeParse(off).success).toBe(true);
  });

  it('reads nothing from GitHub with the switch off, and shows roles only on listed repositories', () => {
    const off = { ...people, fromGitHub: false, readAt: null, hiddenApps: 0 };
    expect(AccessPeopleOutputSchema.safeParse({ ...off, people: [] }).success).toBe(false);
    expect(AccessPeopleOutputSchema.safeParse({ ...off, apps: [] }).success).toBe(false);
    expect(AccessPeopleOutputSchema.safeParse({ ...off, apps: [], people: [], hiddenApps: 1 }).success).toBe(false);
    const p = people.people[0];
    const hidden = { ...people, people: [{ ...p, roles: [{ app: 'secret', role: 'write' }] }] };
    expect(AccessPeopleOutputSchema.safeParse(hidden).success).toBe(false);
  });

  it('names the control repository by no app, and every app by its name', () => {
    const [control, shop] = people.apps;
    for (const apps of [[{ ...control, app: 'control' }], [{ ...shop, app: null }], [{ ...shop, control: true }]]) {
      expect(AccessPeopleOutputSchema.safeParse({ ...people, apps }).success).toBe(false);
    }
  });

  it('serves no e-mail, avatar, team or extra field, and only GitHub roles', () => {
    const p = people.people[0];
    for (const extra of [{ email: 'x@example.com' }, { avatarUrl: 'https://example.com/a.png' }, { teams: [] }]) {
      expect(AccessPeopleOutputSchema.safeParse({ ...people, people: [{ ...p, ...extra }] }).success).toBe(false);
    }
    const role = { ...people, people: [{ ...p, roles: [{ app: 'shop', role: 'owner' }] }] };
    expect(AccessPeopleOutputSchema.safeParse(role).success).toBe(false);
    expect(AccessPeopleOutputSchema.safeParse({ ...people, extra: 1 }).success).toBe(false);
    const longName = { ...people, people: [{ ...p, name: 'n'.repeat(ACCESS_LIMITS.name + 1) }] };
    expect(AccessPeopleOutputSchema.safeParse(longName).success).toBe(false);
  });

  it('caps the lists', () => {
    const p = people.people[0];
    const many = Array.from({ length: ACCESS_LIMITS.people + 1 }, (_, i) => ({ ...p, id: i + 1 }));
    expect(AccessPeopleOutputSchema.safeParse({ ...people, people: many }).success).toBe(false);
    const app = people.apps[1];
    const apps = Array.from({ length: ACCESS_LIMITS.apps + 1 }, (_, i) => ({ ...app, app: `a${i}` }));
    expect(AccessPeopleOutputSchema.safeParse({ ...people, apps }).success).toBe(false);
  });
});

describe('accessChecks', () => {
  it('parses a full answer and an empty one', () => {
    expect(AccessChecksOutputSchema.parse(checks)).toEqual(checks);
    const none = { signIn: null, reviewApp: null, mcp: { public: null }, github: 'ok' };
    expect(AccessChecksOutputSchema.safeParse(none).success).toBe(true);
  });

  it('gives a since only while GitHub is not answering', () => {
    expect(AccessChecksOutputSchema.safeParse({ ...checks, github: 'ok' }).success).toBe(false);
    const { since: _since, ...ok } = checks;
    expect(AccessChecksOutputSchema.safeParse({ ...ok, github: 'ok' }).success).toBe(true);
  });

  it('carries no secret, and the MCP door stays owner-only; text and write are the policy switches (P6)', () => {
    const secret = { ...checks, reviewApp: { ...checks.reviewApp, clientSecret: 'x' } };
    expect(AccessChecksOutputSchema.safeParse(secret).success).toBe(false);
    const pub = checks.mcp.public;
    for (const bad of [{ who: 'anyone' }, { text: 'yes' }, { write: 1 }]) {
      expect(AccessChecksOutputSchema.safeParse({ ...checks, mcp: { public: { ...pub, ...bad } } }).success).toBe(
        false,
      );
    }
    for (const ok of [{ text: true }, { write: true }, { text: true, write: true }]) {
      expect(AccessChecksOutputSchema.safeParse({ ...checks, mcp: { public: { ...pub, ...ok } } }).success).toBe(true);
    }
  });

  it('takes only http(s) callbacks of a known use, at most ten', () => {
    const signIn = checks.signIn;
    const cb = (url: string, use = 'console-served') => ({
      ...checks,
      signIn: { ...signIn, callbacks: [{ url, use }] },
    });
    expect(AccessChecksOutputSchema.safeParse(cb('javascript:alert(1)')).success).toBe(false);
    for (const url of [
      'https://user:pass@a.example.com/x',
      'https://user@a.example.com/x',
      'https://a.example.com/x?token=abc',
      'https://a.example.com/x?',
      'https://a.example.com/x#token=abc',
    ]) {
      expect(AccessChecksOutputSchema.safeParse(cb(url)).success, url).toBe(false);
      const pub = { ...checks.mcp.public, url };
      expect(AccessChecksOutputSchema.safeParse({ ...checks, mcp: { public: pub } }).success, url).toBe(false);
    }
    expect(AccessChecksOutputSchema.safeParse(cb('https://a.example.com/x', 'other')).success).toBe(false);
    const eleven = Array.from({ length: 11 }, (_, i) => ({
      url: `https://a${i}.example.com/x`,
      use: 'console-served',
    }));
    expect(AccessChecksOutputSchema.safeParse({ ...checks, signIn: { ...signIn, callbacks: eleven } }).success).toBe(
      false,
    );
    expect(AccessChecksOutputSchema.safeParse({ ...checks, signIn: { ...signIn, deviceFlow: 'maybe' } }).success).toBe(
      false,
    );
  });

  it('the loopback callbacks are where the CLI had them, each with its use', () => {
    expect(CONSOLE_CALLBACK_PATH).toBe('/_console/signin/callback');
    expect([...LOOPBACK_CALLBACKS]).toEqual([
      'http://127.0.0.1/_console/signin/callback',
      'http://127.0.0.1/callback',
      'http://localhost/callback',
    ]);
    expect(Object.keys(LOOPBACK_CALLBACK_USES).sort()).toEqual([...LOOPBACK_CALLBACKS].sort());
  });
});

describe('accessDecisions', () => {
  it('parses rows, refusals and counts', () => {
    expect(AccessDecisionsOutputSchema.parse(decisions)).toEqual(decisions);
    expect(AccessDecisionsOutputSchema.safeParse({ rows: [], hidden: 0, unnamedRefusals: 0 }).success).toBe(true);
  });

  it('a refused row, and only one, says what was refused and why', () => {
    const r = (x: object) => AccessDecisionsOutputSchema.safeParse({ ...decisions, rows: [{ ...row, ...x }] }).success;
    expect(r({ verb: 'refused' })).toBe(false);
    expect(r({ refused: { action: 'retry', rule: 'not-owner' } })).toBe(false);
    expect(r({ verb: 'refused', refused: { action: 'accept', rule: 'stale-version' } })).toBe(true);
    expect(r({ verb: 'refused', refused: { action: 'request', rule: 'paused' } })).toBe(true);
    expect(r({ verb: 'refused', refused: { action: 'approve', rule: 'self-review' } })).toBe(true);
    expect(r({ verb: 'refused', refused: { action: 'pause', rule: 'role-too-low' } })).toBe(false);
    expect(r({ verb: 'refused', refused: { action: 'deploy', rule: 'not-owner' } })).toBe(false);
  });

  it('takes known verbs, doors and roles only, and no stored person ID', () => {
    const r = (x: object) => AccessDecisionsOutputSchema.safeParse({ ...decisions, rows: [{ ...row, ...x }] }).success;
    expect(r({ verb: 'merged' })).toBe(false);
    expect(r({ door: 'slack' })).toBe(false);
    expect(r({ door: 'github', verb: 'changes-requested' })).toBe(true);
    expect(r({ role: 'other' })).toBe(false);
    expect(r({ role: 'none' })).toBe(false);
    expect(r({ actor: 'person:abc' })).toBe(false);
    expect(r({ key: '#12' })).toBe(false);
  });

  it('a refusal row takes every check and action the stored refusal events can hold', () => {
    const rules = new Set<string>(ACCESS_REFUSED_RULES);
    for (const e of ['brief.refused', 'decision.refused', 'request.refused'] as const) {
      for (const c of LOG_EVENTS[e].shape.check.options) expect(rules.has(c), `${e} ${c}`).toBe(true);
    }
    const actions = new Set<string>(ACCESS_REFUSED_ACTIONS);
    for (const a of LOG_EVENTS['decision.refused'].shape.action.options) expect(actions.has(a), a).toBe(true);
    expect(actions.has('accept') && actions.has('request')).toBe(true);
  });

  it('caps the rows', () => {
    const rows = Array.from({ length: ACCESS_LIMITS.decisions + 1 }, () => row);
    expect(AccessDecisionsOutputSchema.safeParse({ ...decisions, rows }).success).toBe(false);
  });
});

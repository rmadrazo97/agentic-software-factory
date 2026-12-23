// GitHub sign-in: with `access.fromGitHub` on, the console's token alone reads nothing but `config`
// and `whoami`, and its named reads ask GitHub about one token at most once a minute. With the
// switch off, and on the other doors, answers and GitHub checks are as before.
import {
  ACTIONS,
  CONSOLE_ACTIONS,
  CONSOLE_SIGNED_IN_ACTIONS,
  HTTP_ACTION_NAMES,
  type HttpActionName,
  OPTIONAL_ACTION_NAMES,
  OPTIONAL_ACTIONS,
  USER_TOKEN_HEADER,
} from '@asf/api';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ACTION_OWNERS, type ActionHandler, type ServiceLogger } from './context.js';
import { CONSOLE_KEY_ALONE, createHttpApi, type HttpApi, type OptionalActionHandlers } from './http.js';
import type { RoleGate } from './people/role-gate.js';

const TOKEN = 'T'.repeat(48);
const CONSOLE_TOKEN = 'C'.repeat(48);
const OWNER = { login: 'octo', id: 4242 };
const ALICE = { login: 'alice', id: 77 };
const KEY = 'WEB-1';

let api: HttpApi;
let url: string;
/** The applied switch, and what the console must do (they differ only while nothing is applied). */
let rolesOn: boolean;
let needsPerson: boolean | undefined;
let handled: string[];
let checks: string[];
let revoked: boolean;
let logged: string;

/** One body each action's schema takes; the rest take `{}`. */
const BODIES: Record<string, unknown> = {
  accept: {
    key: KEY,
    confirmKey: KEY,
    version: 1,
    sha256: 'a'.repeat(64),
    userToken: 'ghu_alice',
    nonce: 'n'.repeat(43),
  },
  request: { app: 'web', text: 'add a page' },
  retry: { key: KEY },
  close: { key: KEY, reason: 'wrong' },
  kill: { all: true },
  onboard: { repo: 'https://github.com/acme/web', name: 'web' },
  ask: { question: 'what waits?' },
  contextFiles: { app: 'web' },
  contextFile: { app: 'web', step: '00000000-0000-4000-8000-000000000001' },
  pipeline: { app: 'web' },
  skills: { app: 'web' },
  agents: { app: 'web' },
  reviewCard: { key: KEY },
};
const GETS = ['visuals', 'visuals/home', 'explain', 'explain.json'].map((p) => `/v1/items/${KEY}/${p}`);
const consoleOptional = OPTIONAL_ACTION_NAMES.filter((n) =>
  (OPTIONAL_ACTIONS[n].doors as readonly string[]).includes('console'),
);

beforeEach(async () => {
  rolesOn = true;
  needsPerson = undefined;
  handled = [];
  checks = [];
  revoked = false;
  logged = '';
  const log = (event: string, fields?: unknown) => {
    logged += JSON.stringify([event, fields]);
  };
  const optional = Object.fromEntries(
    consoleOptional.map((n) => [
      n,
      async () => {
        handled.push(n);
        return {};
      },
    ]),
  ) as unknown as OptionalActionHandlers;
  api = createHttpApi({
    apiToken: TOKEN,
    consoleApiToken: CONSOLE_TOKEN,
    owner: OWNER,
    log: { info: log, warn: log, error: log } as ServiceLogger,
    verifyUser: async (t) => {
      checks.push(t);
      if (t === 'ghu_hang') return new Promise(() => {});
      if (t === 'ghu_down') throw Object.assign(new Error('down'), { code: 'unavailable' });
      if (t === 'ghu_alice' && !revoked) return ALICE;
      if (t === 'ghu_owner') return OWNER;
      throw Object.assign(new Error('bad'), { code: 'bad-token' });
    },
    authorizeCall: async () => ({ ok: true, person: null }),
    rolesOn: () => rolesOn,
    consoleNeedsPerson: () => needsPerson ?? rolesOn,
    readTokenWaitMs: 50,
    roleGate: {
      check: async () => ({
        ok: true,
        person: { opaqueId: '00000000-0000-4000-8000-000000000077', level: 'build' },
        visible: { kind: 'all' },
      }),
      filter: async (_a, out) => out,
    } as RoleGate,
    optional,
    learnOn: () => true,
    settingsOn: () => true,
    operationsOn: () => true,
    visuals: async () => {
      handled.push('visuals');
      return {} as never;
    },
    explain: async () => {
      handled.push('explain');
      return {} as never;
    },
  });
  for (const name of HTTP_ACTION_NAMES) {
    const handler: ActionHandler<HttpActionName> = async () => {
      handled.push(name);
      return {} as never;
    };
    api.forModule(ACTION_OWNERS[name]).handle(name, handler);
  }
  url = await api.listen(0);
});
afterEach(async () => {
  vi.useRealTimers();
  await api.close();
});

async function call(path: string, o: { method?: string; body?: unknown; user?: string; token?: string } = {}) {
  const method = o.method ?? 'POST';
  const res = await fetch(`${url}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${o.token ?? CONSOLE_TOKEN}`,
      ...(method === 'POST' ? { 'content-type': 'application/json' } : {}),
      ...(o.user ? { [USER_TOKEN_HEADER]: o.user } : {}),
    },
    ...(method === 'POST' ? { body: JSON.stringify(o.body ?? {}) } : {}),
  });
  const json = (await res.json()) as { error?: { code?: string; rule?: string; message?: string } };
  return { status: res.status, error: json.error ?? {} };
}
const status = (user?: string, token?: string) =>
  call(ACTIONS.status.path, { ...(user ? { user } : {}), ...(token ? { token } : {}) });

/** Every read the console's token reaches: catalogue, optional and item pages. */
const reads: { name: string; method: string; path: string }[] = [
  ...CONSOLE_ACTIONS.filter(
    (n) => !CONSOLE_KEY_ALONE.has(n) && !(CONSOLE_SIGNED_IN_ACTIONS as readonly string[]).includes(n),
  ).map((n) => ({ name: n, method: 'POST', path: ACTIONS[n].path as string })),
  ...consoleOptional
    .filter((n) => !CONSOLE_KEY_ALONE.has(n) && n !== 'settingsPropose')
    .map((n) => ({ name: n, method: 'POST', path: OPTIONAL_ACTIONS[n].path as string })),
  ...GETS.map((path) => ({ name: path, method: 'GET', path })),
];

describe('the console door with no signed-in person', () => {
  it('covers the reads the console shows (so an empty list cannot pass)', () => {
    const names = reads.map((r) => r.name);
    for (const n of ['status', 'needsYou', 'history', 'digest', 'slots', 'agents', 'accessPeople', 'reviewCard'])
      expect(names).toContain(n);
  });

  it.each(reads)('switch on: $name is refused sign-in-again before its handler', async ({ name, method, path }) => {
    const r = await call(path, { method, body: BODIES[name] });
    expect(r).toMatchObject({ status: 422, error: { code: 'refused', rule: 'sign-in-again' } });
    expect(handled).toEqual([]);
    expect(checks).toEqual([]);
  });

  it.each(reads)('switch off: $name goes through as before', async ({ name, method, path }) => {
    rolesOn = false;
    const r = await call(path, { method, body: BODIES[name] });
    expect(r.error.rule).not.toBe('sign-in-again');
    expect(handled).toHaveLength(1);
    expect(checks).toEqual([]);
  });

  it('switch on: config and whoami answer the token alone; the decisions reach their handler, which verifies the body', async () => {
    for (const n of ['config', 'whoami', 'accept'] as const) await call(ACTIONS[n].path, { body: BODIES[n] });
    expect(handled).toEqual(['config', 'whoami', 'accept']);
    expect([...CONSOLE_KEY_ALONE].sort()).toEqual(
      ['accept', 'adjust', 'answer', 'approve', 'cancel', 'config', 'requestChanges', 'whoami'].sort(),
    );
  });

  it('config {refresh} naming no person: refused with the switch on (or last known on), served with it off', async () => {
    const refresh = () => call(ACTIONS.config.path, { body: { refresh: true } });
    expect(await refresh()).toMatchObject({ status: 422, error: { code: 'refused', rule: 'sign-in-again' } });
    rolesOn = false;
    needsPerson = true;
    expect((await refresh()).error.rule).toBe('sign-in-again');
    needsPerson = false;
    await refresh();
    expect(handled).toEqual(['config']);
    rolesOn = true;
    needsPerson = undefined;
    await call(ACTIONS.config.path, { body: { refresh: true }, token: TOKEN });
    expect(handled).toEqual(['config', 'config']);
  });

  it('nothing applied, the switch last known on: refused all the same; last known off: as before', async () => {
    rolesOn = false;
    needsPerson = true;
    expect((await status()).error.rule).toBe('sign-in-again');
    needsPerson = false;
    await status();
    expect(handled).toEqual(['status']);
  });

  it('switch on: the CLI’s token alone reads as before', async () => {
    await status(undefined, TOKEN);
    expect(handled).toEqual(['status']);
  });
});

describe('the console’s token checks', () => {
  it('switch on: a person’s reads ask GitHub once a minute, whichever read it is', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    for (const r of reads.filter((x) => x.name !== 'ask'))
      await call(r.path, { method: r.method, body: BODIES[r.name], user: 'ghu_alice' });
    await call(ACTIONS.whoami.path, { user: 'ghu_alice' });
    expect(checks).toEqual(['ghu_alice']);
    vi.setSystemTime(Date.now() + 60_000);
    await status('ghu_alice');
    expect(checks).toHaveLength(2);
  });

  it('switch off, and on the CLI: every named read asks GitHub, as before', async () => {
    rolesOn = false;
    for (let i = 0; i < 3; i += 1) await status('ghu_alice');
    rolesOn = true;
    for (let i = 0; i < 3; i += 1) await status('ghu_alice', TOKEN);
    expect(checks).toHaveLength(6);
  });

  it.each([
    ['pause', ACTIONS.pause.path, {}],
    ['resume', ACTIONS.resume.path, {}],
    ['kill', ACTIONS.kill.path, BODIES.kill],
    ['request', ACTIONS.request.path, BODIES.request],
    ['retry', ACTIONS.retry.path, BODIES.retry],
    ['close', ACTIONS.close.path, BODIES.close],
    ['onboard', ACTIONS.onboard.path, BODIES.onboard],
    ['config {refresh}', ACTIONS.config.path, { refresh: true }],
    ['digest {claimPost}', ACTIONS.digest.path, { claimPost: true }],
    ['settingsPropose', OPTIONAL_ACTIONS.settingsPropose.path, {}],
    ['ask', OPTIONAL_ACTIONS.ask.path, BODIES.ask],
  ])('switch on: %s asks GitHub each time, and a revoked token is refused at once', async (_n, path, body) => {
    await status('ghu_alice');
    await call(path, { body, user: 'ghu_alice' });
    expect(checks).toHaveLength(2);
    revoked = true;
    const r = await call(path, { body, user: 'ghu_alice' });
    expect(r).toMatchObject({ status: 401, error: { rule: 'user-token' } });
    // That refusal also ends the token's reads, before the minute is over.
    expect((await status('ghu_alice')).status).toBe(401);
  });

  it('switch on: a revoked token reads until its minute is over, then is refused and never kept', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    await status('ghu_alice');
    revoked = true;
    await status('ghu_alice');
    expect(handled).toEqual(['status', 'status']);
    vi.setSystemTime(Date.now() + 60_000);
    expect((await status('ghu_alice')).status).toBe(401);
    expect((await status('ghu_alice')).status).toBe(401);
    expect(checks).toHaveLength(3);
  });

  it('switch on: a GitHub that hangs or is down refuses the read, whoami included, and is asked again', async () => {
    for (const user of ['ghu_hang', 'ghu_down']) {
      for (const path of [ACTIONS.status.path, ACTIONS.whoami.path]) {
        expect(await call(path, { user })).toMatchObject({ status: 503, error: { code: 'unavailable' } });
      }
    }
    expect(checks).toEqual(['ghu_hang', 'ghu_hang', 'ghu_down', 'ghu_down']);
    expect(handled).toEqual([]);
  });

  it.each([
    ['the CLI, switch on', TOKEN, true],
    ['the CLI, switch off', TOKEN, false],
    ['the console, switch off', CONSOLE_TOKEN, false],
  ])('%s: a named read stops waiting on a GitHub that hangs, whoami included', async (_n, token, on) => {
    rolesOn = on;
    for (const path of [ACTIONS.status.path, ACTIONS.whoami.path, OPTIONAL_ACTIONS.pipeline.path]) {
      const r = await call(path, { user: 'ghu_hang', token, body: path.endsWith('pipeline') ? { app: 'web' } : {} });
      expect(r).toMatchObject({ status: 503, error: { code: 'unavailable' } });
    }
    expect(handled).toEqual([]);
    expect(checks).toHaveLength(3);
  });

  it('no token is in an answer or a log line', async () => {
    const seen: string[] = [];
    for (const user of ['ghu_alice', 'ghu_hang', 'ghu_down', 'ghu_revoked'])
      seen.push(JSON.stringify(await status(user)));
    expect(seen.join('') + logged).not.toContain('ghu_');
  });
});

// Sign-in [12]: the device flow with clipboard and browser, the keychain record and the silent
// refresh. Every OS tool is a fake: no browser, clipboard, keychain or GitHub is ever reached.
import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DeviceSignIn, SecretStore } from './deps.js';
import { canOpenBrowser, deviceSignIn, forgetSignIn, GITHUB_TOKEN_URL, isGitHubPage, signedInToken } from './signin.js';
import { CLIENT_ID, makeTestEnv, type TestEnv } from './testing/env.js';
import { briefView, DRAFT, itemStatus, RUN_ID } from './testing/fixtures.js';

const HOUR = 3600_000;

function memoryStore(kind: SecretStore['kind'] = 'keychain') {
  const m = new Map<string, string>();
  const calls: string[] = [];
  const store: SecretStore = {
    kind,
    get: async (k) => {
      calls.push(`get ${k}`);
      return m.get(k) ?? null;
    },
    set: async (k, v) => {
      calls.push(`set ${k}`);
      m.set(k, v);
    },
    delete: async (k) => {
      calls.push(`delete ${k}`);
      return m.delete(k);
    },
  };
  return { store, m, calls };
}

let t: TestEnv;
let mem: ReturnType<typeof memoryStore>;
let copied: string[];
let opened: string[];
let flows: { clientId: string; kind: string }[];
let fetches: { url: string; body: string }[];
let answers: { status: number; body: unknown }[];
let serviceFetch: TestEnv['deps']['fetch'];

function signInFlow(o: { refresh?: boolean; uri?: string } = {}): DeviceSignIn {
  return async ({ clientId, kind, onVerification }) => {
    flows.push({ clientId, kind });
    onVerification({
      verificationUri: o.uri ?? 'https://github.com/login/device',
      userCode: 'WXYZ-9876',
      expiresInSeconds: 900,
    });
    const now = t.clock.now.getTime();
    return {
      token: 'ghu_first',
      expiresAt: new Date(now + 8 * HOUR),
      refreshToken: o.refresh === false ? null : 'ghr_first',
      refreshExpiresAt: o.refresh === false ? null : new Date(now + 184 * 24 * HOUR),
    };
  };
}

async function setUp(o: { interactive?: boolean; env?: Record<string, string>; refresh?: boolean; uri?: string } = {}) {
  t = await makeTestEnv({ interactive: o.interactive, env: o.env });
  mem = memoryStore();
  copied = [];
  opened = [];
  flows = [];
  fetches = [];
  answers = [];
  serviceFetch = t.deps.fetch;
  t.deps.secretStore = mem.store;
  t.deps.deviceSignIn = signInFlow(o);
  t.deps.copyText = async (s) => {
    copied.push(s);
    return true;
  };
  t.deps.openUrl = async (u) => {
    opened.push(u);
    return true;
  };
  t.deps.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    fetches.push({ url: String(url), body: String(init?.body ?? '') });
    const a = answers.shift();
    if (!a) throw new TypeError('fetch failed');
    return new Response(JSON.stringify(a.body), { status: a.status, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
}

afterEach(async () => {
  await t.cleanup();
});

const record = () => JSON.parse(mem.m.get('local.default') ?? 'null');

describe('device sign-in (Sign-in [12])', () => {
  beforeEach(() => setUp());

  it('copies the code, opens GitHub, and keeps both tokens in the keychain', async () => {
    expect(await deviceSignIn(t.deps, 'darwin')).toBe('ghu_first');
    expect(flows).toEqual([{ clientId: CLIENT_ID, kind: 'github-app' }]);
    expect(copied).toEqual(['WXYZ-9876']);
    expect(opened).toEqual(['https://github.com/login/device']);
    expect(t.stderr()).toContain('your code is WXYZ-9876 (copied to the clipboard)');
    expect(t.stderr()).toContain('Paste it on the page that opened: https://github.com/login/device');
    expect(t.stderr()).not.toContain('ghu_');
    expect(t.stderr()).not.toContain('ghr_');
    expect(record()).toMatchObject({
      v: 1,
      clientId: CLIENT_ID,
      token: 'ghu_first',
      refreshToken: 'ghr_first',
      expiresAt: '2026-11-30T18:00:00.000Z',
    });
  });

  it('writes nothing to the 8-hour user-token file of today', async () => {
    await deviceSignIn(t.deps, 'darwin');
    await expect(stat(join(t.home, '.config/asf/user-token'))).rejects.toThrow();
    await expect(stat(join(t.home, '.config/asf/act-as-person'))).rejects.toThrow();
  });

  it('never opens a page that is not https://github.com', async () => {
    await t.cleanup();
    await setUp({ uri: 'https://github.com.evil.example/login/device' });
    await deviceSignIn(t.deps, 'darwin');
    expect(opened).toEqual([]);
    expect(copied).toEqual([]);
    expect(t.stderr()).toContain('Open https://github.com.evil.example/login/device and enter it.');
    expect(isGitHubPage('http://github.com/login/device')).toBe(false);
    expect(isGitHubPage('https://user@github.com/login/device')).toBe(false);
    expect(isGitHubPage('https://github.com/login/device')).toBe(true);
  });

  it('fails with a fixed line and keeps nothing when the person denies', async () => {
    t.deps.deviceSignIn = async () => {
      throw Object.assign(new Error('denied dc_secret'), { response: { data: { error: 'access_denied' } } });
    };
    await expect(deviceSignIn(t.deps, 'darwin')).rejects.toThrow('GitHub device sign-in failed (access_denied)');
    expect(mem.m.size).toBe(0);
  });
});

describe('headless and SSH sessions print the code only', () => {
  it('not a terminal', async () => {
    await setUp({ interactive: false });
    await deviceSignIn(t.deps, 'darwin');
    expect(copied).toEqual([]);
    expect(opened).toEqual([]);
    expect(t.stderr()).toContain('your code is WXYZ-9876.');
    expect(t.stderr()).toContain('Open https://github.com/login/device and enter it.');
  });

  it('over SSH, with ASF_NO_BROWSER, or on Linux with no display', async () => {
    const io = { isInteractive: () => true } as TestEnv['deps']['io'];
    expect(canOpenBrowser({ io, env: { SSH_CONNECTION: '1 2 3 4' } }, 'darwin')).toBe(false);
    expect(canOpenBrowser({ io, env: { SSH_TTY: '/dev/ttys001' } }, 'darwin')).toBe(false);
    expect(canOpenBrowser({ io, env: { ASF_NO_BROWSER: '1' } }, 'darwin')).toBe(false);
    expect(canOpenBrowser({ io, env: {} }, 'linux')).toBe(false);
    expect(canOpenBrowser({ io, env: { DISPLAY: ':0' } }, 'linux')).toBe(true);
    expect(canOpenBrowser({ io, env: {} }, 'darwin')).toBe(true);
    await setUp({ env: { SSH_CONNECTION: '1 2 3 4' } });
    await deviceSignIn(t.deps, 'darwin');
    expect(opened).toEqual([]);
    expect(copied).toEqual([]);
  });
});

describe('silent refresh', () => {
  beforeEach(async () => {
    await setUp();
    await deviceSignIn(t.deps, 'darwin');
  });

  it('uses the access token while it is good, with no GitHub call', async () => {
    t.clock.advance(7 * HOUR);
    expect(await signedInToken(t.deps)).toBe('ghu_first');
    expect(fetches).toEqual([]);
  });

  it('refreshes with the client id only, keeps the rotated pair, then uses it', async () => {
    t.clock.advance(8 * HOUR);
    answers.push({
      status: 200,
      body: {
        access_token: 'ghu_second',
        expires_in: 28800,
        refresh_token: 'ghr_second',
        refresh_token_expires_in: 15897600,
      },
    });
    expect(await signedInToken(t.deps)).toBe('ghu_second');
    expect(fetches).toHaveLength(1);
    expect(fetches[0]?.url).toBe(GITHUB_TOKEN_URL);
    const body = new URLSearchParams(fetches[0]?.body);
    expect(Object.fromEntries(body)).toEqual({
      client_id: CLIENT_ID,
      grant_type: 'refresh_token',
      refresh_token: 'ghr_first',
    });
    expect(record()).toMatchObject({
      token: 'ghu_second',
      refreshToken: 'ghr_second',
      expiresAt: '2026-12-01T02:00:00.000Z',
    });
    expect(t.stderr()).not.toContain('ghr_');
    // No prompt, no browser, no device flow on a refresh.
    expect(flows).toHaveLength(1);
    expect(opened).toHaveLength(1);
  });

  it('ends the sign-in when GitHub refuses the refresh token, with a fixed line', async () => {
    t.clock.advance(8 * HOUR);
    answers.push({ status: 200, body: { error: 'bad_refresh_token', error_description: 'ghr_first is bad' } });
    expect(await signedInToken(t.deps)).toBeNull();
    expect(mem.m.size).toBe(0);
    expect(t.stderr()).toContain('The GitHub sign-in ended (bad_refresh_token): sign in again.');
    expect(t.stderr()).not.toContain('ghr_first is bad');
  });

  it('uses the pair another CLI process just rotated instead of ending the sign-in', async () => {
    t.clock.advance(8 * HOUR);
    const later = new Date(t.clock.now.getTime() + 8 * HOUR).toISOString();
    t.deps.fetch = (async () => {
      // Another process won the race and wrote the new pair first.
      mem.m.set(
        'local.default',
        JSON.stringify({ ...record(), token: 'ghu_other', refreshToken: 'ghr_other', expiresAt: later }),
      );
      return new Response(JSON.stringify({ error: 'bad_refresh_token' }), { status: 200 });
    }) as typeof fetch;
    expect(await signedInToken(t.deps)).toBe('ghu_other');
    expect(record().refreshToken).toBe('ghr_other');
  });

  it('keeps the sign-in when GitHub cannot be reached', async () => {
    t.clock.advance(8 * HOUR);
    await expect(signedInToken(t.deps)).rejects.toThrow('could not reach GitHub to refresh the sign-in');
    answers.push({ status: 502, body: {} });
    await expect(signedInToken(t.deps)).rejects.toThrow('HTTP 502');
    expect(record().refreshToken).toBe('ghr_first');
  });

  it('ends a sign-in whose refresh token expired, without calling GitHub', async () => {
    t.clock.advance(185 * 24 * HOUR);
    expect(await signedInToken(t.deps)).toBeNull();
    expect(fetches).toEqual([]);
    expect(mem.m.size).toBe(0);
  });

  it('ignores, without deleting, a sign-in made for another identity client', async () => {
    t.deps.env = { ...t.deps.env, ASF_IDENTITY_CLIENT_ID: 'Iv1.anotherclient0000' };
    expect(await signedInToken(t.deps)).toBeNull();
    expect(record().token).toBe('ghu_first');
  });

  it('leaves a record of a later CLI version alone', async () => {
    mem.m.set('local.default', JSON.stringify({ ...record(), v: 2, extra: true }));
    expect(await signedInToken(t.deps)).toBeNull();
    expect(record().v).toBe(2);
  });

  it('two commands refreshing at once: one refresh at GitHub, both get the new token, nothing deleted', async () => {
    t.clock.advance(8 * HOUR);
    let calls = 0;
    t.deps.fetch = (async () => {
      calls += 1;
      await new Promise((r) => setTimeout(r, 50));
      if (calls > 1) return new Response(JSON.stringify({ error: 'bad_refresh_token' }), { status: 200 });
      return new Response(
        JSON.stringify({ access_token: 'ghu_second', expires_in: 28800, refresh_token: 'ghr_second' }),
        { status: 200 },
      );
    }) as typeof fetch;
    const [a, b] = await Promise.all([signedInToken(t.deps), signedInToken(t.deps)]);
    expect([a, b]).toEqual(['ghu_second', 'ghu_second']);
    expect(calls).toBe(1);
    expect(record().refreshToken).toBe('ghr_second');
  });

  it('forgets the sign-in', async () => {
    expect(await forgetSignIn(t.deps)).toBe(true);
    expect(await signedInToken(t.deps)).toBeNull();
    expect(await forgetSignIn(t.deps)).toBe(false);
  });
});

describe('an access token with no refresh (OAuth App or expiry off)', () => {
  it('is used until it expires, then the sign-in ends', async () => {
    await setUp({ refresh: false });
    await deviceSignIn(t.deps, 'darwin');
    expect(t.stderr()).toContain('until the token expires');
    t.clock.advance(8 * HOUR);
    expect(await signedInToken(t.deps)).toBeNull();
    expect(fetches).toEqual([]);
  });
});

describe('with the switch off, today is unchanged', () => {
  it('`factory login` and `logout` use the 8-hour file and never the keychain, clipboard or browser', async () => {
    await setUp();
    expect(await t.run('login')).toBe(0);
    expect(mem.calls).toEqual([]);
    expect(copied).toEqual([]);
    expect(opened).toEqual([]);
    expect(flows).toEqual([]);
    expect(t.deviceFlows).toHaveLength(1);
    expect(t.stderr()).toContain(
      'GitHub sign-in (at most once per 8 hours): open https://github.com/login/device and enter ABCD-1234',
    );
    const cached = JSON.parse(await readFile(join(t.home, '.config/asf/user-token'), 'utf8'));
    expect(cached.expiresAt).toBe('2026-11-30T18:00:00.000Z');
    expect(JSON.stringify(cached)).not.toContain('ghr_');
    expect(await t.run('logout')).toBe(0);
    expect(mem.calls).toEqual([]);
  });

  it('`factory accept` and `adjust` never touch the keychain, clipboard or browser', async () => {
    await setUp();
    t.deps.fetch = serviceFetch; // the test service, not the fake GitHub
    t.server.on('status', () => itemStatus({ state: 'triaged', brief: briefView({}, DRAFT) }));
    t.server.on('accept', (i) => ({ key: i.key, runId: RUN_ID, state: 'queued' }));
    t.server.on('adjust', (i) => ({ key: i.key, runId: RUN_ID, state: 'queued' }));
    t.answers.push('ASF-1', 'ASF-1');
    expect(await t.run('accept', 'ASF-1')).toBe(0);
    expect(await t.run('adjust', 'ASF-1', '--note', 'keep the header')).toBe(0);
    expect(t.server.callsOf('accept')).toHaveLength(1);
    expect(t.server.callsOf('adjust')).toHaveLength(1);
    expect(mem.calls).toEqual([]);
    expect(copied).toEqual([]);
    expect(opened).toEqual([]);
    expect(flows).toEqual([]);
  });
});

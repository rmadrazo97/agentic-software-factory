// Sign-in [13]: with `access.fromGitHub` on, any command that needs a person signs in on demand
// (item 12's keychain sign-in), `factory logout` deletes it and says it cannot revoke at GitHub,
// and `factory whoami` says who is signed in here. With the switch off, today is unchanged.
// Every OS tool is a fake: no browser, clipboard, keychain or GitHub is ever reached.
import { stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ApiError } from '@asf/api';
import { afterEach, describe, expect, it } from 'vitest';
import type { SecretStore } from './deps.js';
import { GITHUB_AUTHORIZATIONS_URL, readAccessSwitch } from './person.js';
import { main } from './program.js';
import { makeTestEnv, type TestEnv } from './testing/env.js';
import { briefView, configView, DRAFT, itemStatus, RUN_ID } from './testing/fixtures.js';
import { readCachedUserToken } from './user-token.js';

const HOUR = 3600_000;

let t: TestEnv;
let kept: Map<string, string>;
let storeCalls: string[];
let flows: number;
let switchReads: number;

async function setUp(o: { on?: boolean; interactive?: boolean; env?: Record<string, string> } = {}) {
  t = await makeTestEnv({ interactive: o.interactive, env: o.env });
  kept = new Map();
  storeCalls = [];
  flows = 0;
  switchReads = 0;
  const store: SecretStore = {
    kind: 'keychain',
    get: async (k) => {
      storeCalls.push(`get ${k}`);
      return kept.get(k) ?? null;
    },
    set: async (k, v) => {
      storeCalls.push(`set ${k}`);
      kept.set(k, v);
    },
    delete: async (k) => {
      storeCalls.push(`delete ${k}`);
      return kept.delete(k);
    },
  };
  t.deps.secretStore = store;
  t.deps.copyText = async () => false;
  t.deps.openUrl = async () => false;
  t.deps.deviceSignIn = async ({ onVerification }) => {
    flows += 1;
    onVerification({
      verificationUri: 'https://github.com/login/device',
      userCode: 'WXYZ-9876',
      expiresInSeconds: 900,
    });
    const now = t.clock.now.getTime();
    return {
      token: `ghu_person${flows}`,
      expiresAt: new Date(now + 8 * HOUR),
      refreshToken: `ghr_person${flows}`,
      refreshExpiresAt: new Date(now + 184 * 24 * HOUR),
    };
  };
  t.deps.readAccessSwitch = async () => {
    switchReads += 1;
    return o.on === true;
  };
}

afterEach(async () => {
  await t.cleanup();
});

const marker = () => join(t.home, '.config/asf/signin-local.default.on');
const exists = (p: string) =>
  stat(p).then(
    () => true,
    () => false,
  );

const whoamiAnswer = {
  login: 'octo',
  level: null,
  owner: false,
  canDecide: true,
  canAct: true,
  decisionDoors: ['cli' as const, 'console' as const],
};

describe('the switch is read from the config answer', () => {
  it('absent, false, or unreadable reads as off; only true is on', async () => {
    await setUp();
    expect(await readAccessSwitch({ config: async () => ({}) as never })).toBe(false);
    expect(await readAccessSwitch({ config: async () => ({ access: { fromGitHub: false } }) as never })).toBe(false);
    expect(await readAccessSwitch({ config: async () => ({ access: { fromGitHub: 'yes' } }) as never })).toBe(false);
    expect(
      await readAccessSwitch({
        config: async () => {
          throw new Error('down');
        },
      }),
    ).toBe(false);
    expect(await readAccessSwitch({ config: async () => ({ access: { fromGitHub: true } }) as never })).toBe(true);
  });

  it('a config answer with no access (the switch off): the real reader keeps the switch off', async () => {
    await setUp();
    delete t.deps.readAccessSwitch;
    t.server.on('whoami', () => whoamiAnswer);
    expect(await t.run('whoami')).toBe(0);
    expect(t.stdout()).not.toContain('GitHub sign-in on this computer');
    expect(storeCalls).toEqual([]);
  });
});

describe('with access.fromGitHub on', () => {
  it('a decision with nobody signed in starts the GitHub sign-in at a terminal, once, and carries it', async () => {
    await setUp({ on: true });
    t.server.on('cancel', (i) => ({ key: i.key, state: 'cancelled' }));
    expect(await t.run('cancel', 'ASF-9')).toBe(0);
    expect(flows).toBe(1);
    expect(t.deviceFlows).toHaveLength(0);
    expect(t.server.callsOf('cancel').map((c) => c.userToken)).toEqual(['ghu_person1']);
    expect(JSON.parse(kept.get('local.default') ?? 'null')).toMatchObject({ token: 'ghu_person1' });
    expect(await exists(marker())).toBe(true);
    // Nothing went to the 8-hour file of today.
    expect(await readCachedUserToken(t.deps.homeDir, t.deps.now())).toBeNull();
    expect(t.stderr()).not.toContain('ghu_');
  });

  it('after the sign-in, every call but a stop carries it (resume too) and no second flow starts', async () => {
    await setUp({ on: true });
    expect(await t.run('login')).toBe(0);
    t.server.on('resume', () => ({ paused: false }));
    t.server.on('answer', (i) => ({ key: i.key, runId: RUN_ID, state: 'queued' }));
    expect(await t.run('resume')).toBe(0);
    expect(await t.run('answer', 'ASF-9', '1', 'JSON and CSV')).toBe(0);
    expect(flows).toBe(1);
    expect(t.server.callsOf('resume').map((c) => c.userToken)).toEqual(['ghu_person1']);
    expect(t.server.callsOf('answer').map((c) => c.userToken)).toEqual(['ghu_person1']);
  });

  it('a call refused for naming no person is sent once more as the person, signed in on demand', async () => {
    await setUp({ on: true });
    let refused = 0;
    t.server.on('kill', () => {
      if (refused === 0) {
        refused += 1;
        throw new ApiError('refused', 'kill needs your sign-in', 'sign-in-again');
      }
      return { cancelled: [], paused: false, killedLiveStep: false };
    });
    expect(await t.run('kill', 'ASF-9')).toBe(0);
    expect(refused).toBe(1);
    expect(flows).toBe(1);
    expect(t.server.callsOf('kill').map((c) => c.userToken)).toEqual([undefined, 'ghu_person1']);
  });

  it('in an agent session or without a terminal: refused before the call, naming factory login', async () => {
    for (const o of [{ env: { CLAUDECODE: '1' } }, { interactive: false }]) {
      await setUp({ on: true, ...o });
      t.server.on('answer', (i) => ({ key: i.key, runId: RUN_ID, state: 'queued' }));
      expect(await t.run('answer', 'ASF-9', '1', 'JSON and CSV')).toBe(1);
      expect(t.stderr()).toContain('nobody is signed in on this computer');
      expect(t.stderr()).toContain('run `factory login` in your terminal, then try again');
      expect(t.server.callsOf('answer')).toHaveLength(0);
      expect(flows).toBe(0);
      await t.cleanup();
    }
    await setUp();
  });

  it('a sign-in the service refuses is deleted from this computer, and the next decision asks again', async () => {
    await setUp({ on: true });
    expect(await t.run('login')).toBe(0);
    t.server.on('answer', () => {
      throw new ApiError('unauthorized', 'the user token was refused; sign in again', 'user-token');
    });
    expect(await t.run('answer', 'ASF-9', '1', 'JSON and CSV')).toBe(1);
    expect(t.stderr()).toContain('GitHub did not accept your sign-in (it was deleted from this computer)');
    expect(kept.size).toBe(0);
    expect(await exists(marker())).toBe(false);
  });

  it('accept sends the GitHub sign-in in its body', async () => {
    await setUp({ on: true });
    t.server.on('status', () => itemStatus({ state: 'triaged', brief: briefView({}, DRAFT) }));
    t.server.on('accept', (i) => ({ key: i.key, runId: RUN_ID, state: 'queued' }));
    t.answers.push('ASF-1');
    expect(await t.run('accept', 'ASF-1')).toBe(0);
    expect(flows).toBe(1);
    expect(t.deviceFlows).toHaveLength(0);
    expect(t.server.callsOf('accept').map((c) => (c.body as { userToken?: string }).userToken)).toEqual([
      'ghu_person1',
    ]);
  });

  it('login signs in once per computer; logout deletes it and says it cannot revoke at GitHub', async () => {
    await setUp({ on: true });
    t.server.on('whoami', () => whoamiAnswer);
    expect(await t.run('login')).toBe(0);
    expect(t.stdout()).toContain('Signed in: this CLI now acts as you, with your GitHub role on each repo');
    expect(await t.run('login')).toBe(0);
    expect(t.stdout()).toContain('Already signed in with GitHub on this computer as octo.');
    expect(flows).toBe(1);
    expect(await t.run('logout')).toBe(0);
    const out = t.stdout();
    expect(out).toContain('Signed out: deleted your GitHub sign-in from the keychain on this computer.');
    expect(out).toContain('It is not revoked at GitHub');
    expect(out).toContain('client secret');
    expect(out).toContain(GITHUB_AUTHORIZATIONS_URL);
    expect(kept.size).toBe(0);
    expect(await exists(marker())).toBe(false);
    expect(await t.run('logout')).toBe(0);
    expect(t.stdout().trim().split('\n').at(-1)).toBe('No cached GitHub token.');
  });

  it('logout needs no service: it reads no switch', async () => {
    await setUp({ on: true });
    expect(await t.run('login')).toBe(0);
    const reads = switchReads;
    expect(await t.run('logout')).toBe(0);
    expect(switchReads).toBe(reads);
  });

  it('whoami adds the sign-in on this computer and the GitHub roles of the answer; never a token', async () => {
    await setUp({ on: true });
    t.server.on('whoami', () => ({ ...whoamiAnswer, roles: { factory: null, apps: [] } }));
    expect(await t.run('whoami')).toBe(0);
    expect(t.stdout()).toContain('GitHub sign-in on this computer: none.');
    expect(t.stdout()).toContain('GitHub roles: none shown, nobody is signed in here');
    t.server.on('whoami', () => whoamiAnswer);
    expect(await t.run('login')).toBe(0);
    expect(await t.run('whoami')).toBe(0);
    const out = t.stdout();
    expect(out).toContain('GitHub sign-in on this computer: kept in the keychain, refreshed without asking');
    // An older service: no `roles` in its answer.
    expect(out).toContain('GitHub roles: this service does not send them');
    t.server.on('whoami', () => ({
      ...whoamiAnswer,
      roles: { factory: null, apps: [{ app: 'web', role: 'write' as const }], unreadable: true as const },
    }));
    expect(await t.run('whoami')).toBe(0);
    expect(t.stdout()).toContain('GitHub roles: control repo none · apps web write');
    expect(t.stdout()).toContain('GitHub could not be read for every repo just now');
    expect(out).not.toContain('ghu_');
    expect(out).not.toContain('ghr_');
    expect(t.server.callsOf('whoami').at(-1)?.userToken).toBe('ghu_person1');
  });
});

describe('with access.fromGitHub on and a sign-in kept here, a stop never depends on GitHub', () => {
  const STOPS = [['kill', 'ASF-9'], ['kill', '--app', 'web'], ['kill', '--all'], ['pause']];
  /** GitHub calls the CLI made. */
  let github: string[];

  /** Signed in here, the switch read as the service sends it; each stop is its own process. */
  async function signedIn(fetchGitHub: () => Promise<Response>) {
    await setUp({ on: true });
    expect(await t.run('login')).toBe(0);
    delete t.deps.readAccessSwitch;
    t.server.on('config', () => ({ ...configView(), access: { fromGitHub: true } }));
    t.server.on('kill', () => ({ cancelled: [], paused: false, killedLiveStep: false }));
    t.server.on('pause', () => ({ paused: true }));
    github = [];
    const real = t.deps.fetch ?? fetch;
    t.deps.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      if (new URL(String(url)).hostname === '127.0.0.1') return real(url, init);
      github.push(String(url));
      return fetchGitHub();
    }) as typeof fetch;
    storeCalls = [];
  }

  /** Every stop reached its handler on the door token alone; GitHub, the keychain and the sign-in untouched. */
  async function stopsGo() {
    const before = [...kept];
    for (const argv of STOPS) expect(await main(argv, { ...t.deps }), argv.join(' ')).toBe(0);
    expect(t.server.callsOf('kill').map((c) => c.body)).toEqual([{ key: 'ASF-9' }, { app: 'web' }, { all: true }]);
    expect(t.server.callsOf('pause')).toHaveLength(1);
    for (const c of [...t.server.callsOf('kill'), ...t.server.callsOf('pause')]) expect(c.userToken).toBeUndefined();
    expect(github).toEqual([]);
    expect(storeCalls).toEqual([]);
    expect([...kept]).toEqual(before);
    expect(await exists(marker())).toBe(true);
  }

  it('the sign-in was revoked at GitHub', async () => {
    await signedIn(async () => new Response('{}', { status: 401 }));
    for (const name of ['kill', 'pause'] as const) refusePerson(name, 'unauthorized', 'user-token');
    await stopsGo();
  });

  it('the sign-in expired and GitHub hangs, with another command holding the refresh lock', async () => {
    await signedIn(() => new Promise(() => {}));
    t.clock.advance(9 * HOUR);
    await writeFile(join(t.home, '.config/asf/signin-local.default.lock'), '');
    await stopsGo();
  });

  it('GitHub gives the owner too low a role on the control repository, or none', async () => {
    for (const rule of ['role-too-low', 'role-none']) {
      await signedIn(async () => new Response('{}', { status: 200 }));
      for (const name of ['kill', 'pause'] as const) refusePerson(name, 'refused', rule);
      await stopsGo();
      if (rule === 'role-too-low') await t.cleanup();
    }
  });

  /** As the service: a stop that names the person is refused, the door token's goes. */
  function refusePerson(name: 'kill' | 'pause', code: 'refused' | 'unauthorized', rule: string) {
    t.server.on(name, () => {
      if (t.server.callsOf(name).at(-1)?.userToken !== undefined) throw new ApiError(code, 'refused', rule);
      return (name === 'kill' ? { cancelled: [], paused: false, killedLiveStep: false } : { paused: true }) as never;
    });
  }
});

describe('with access.fromGitHub on, a sign-in GitHub no longer accepts', () => {
  const refuseToken = () => () => {
    throw new ApiError('unauthorized', 'the user token was refused; sign in again', 'user-token');
  };

  it('a read that carried it deletes it and names the fix; the next decision signs in again', async () => {
    await setUp({ on: true });
    expect(await t.run('login')).toBe(0);
    let n = 0;
    t.server.on('whoami', () => {
      n += 1;
      if (n === 1) return refuseToken()();
      return whoamiAnswer;
    });
    expect(await t.run('whoami')).toBe(1);
    expect(t.stderr()).toContain('GitHub did not accept your sign-in (it was deleted from this computer)');
    expect(kept.size).toBe(0);
    expect(await exists(marker())).toBe(false);
    t.server.on('cancel', (i) => ({ key: i.key, state: 'cancelled' }));
    expect(await t.run('cancel', 'ASF-9')).toBe(0);
    expect(flows).toBe(2);
    expect(t.server.callsOf('cancel').map((c) => c.userToken)).toEqual(['ghu_person2']);
  });

  it('login does not trust it: it signs in again', async () => {
    await setUp({ on: true });
    expect(await t.run('login')).toBe(0);
    t.server.on('whoami', refuseToken());
    expect(await t.run('login')).toBe(0);
    expect(t.stdout()).not.toContain('Already signed in');
    expect(flows).toBe(2);
    expect(JSON.parse(kept.get('local.default') ?? 'null')).toMatchObject({ token: 'ghu_person2' });
  });

  it('a pair another command rotated meanwhile is kept, and the decision is sent once more with it', async () => {
    await setUp({ on: true });
    expect(await t.run('login')).toBe(0);
    let n = 0;
    t.server.on('answer', (i) => {
      n += 1;
      if (n === 1) {
        // Another command refreshed the pair while this one was refused.
        const rec = JSON.parse(kept.get('local.default') ?? 'null');
        kept.set('local.default', JSON.stringify({ ...rec, token: 'ghu_rotated' }));
        return refuseToken()();
      }
      return { key: i.key, runId: RUN_ID, state: 'queued' };
    });
    expect(await t.run('answer', 'ASF-9', '1', 'JSON and CSV')).toBe(0);
    expect(t.server.callsOf('answer').map((c) => c.userToken)).toEqual(['ghu_person1', 'ghu_rotated']);
    expect(JSON.parse(kept.get('local.default') ?? 'null')).toMatchObject({ token: 'ghu_rotated' });
    expect(await exists(marker())).toBe(true);
  });

  it('accept: a refusal that is not about the token leaves the sign-in alone', async () => {
    await setUp({ on: true });
    expect(await t.run('login')).toBe(0);
    t.server.on('status', () => itemStatus({ state: 'triaged', brief: briefView({}, DRAFT) }));
    t.server.on('accept', () => {
      throw new ApiError('refused', 'only the configured owner can accept', 'not-owner');
    });
    t.answers.push('ASF-1');
    expect(await t.run('accept', 'ASF-1')).toBe(1);
    expect(kept.size).toBe(1);
    expect(await exists(marker())).toBe(true);
    t.server.on('accept', () => {
      throw new ApiError('refused', 'the user token was refused', 'bad-token');
    });
    t.answers.push('ASF-1');
    expect(await t.run('accept', 'ASF-1')).toBe(1);
    expect(t.stderr()).toContain('Your GitHub sign-in was deleted from this computer; the next accept signs in again.');
    expect(kept.size).toBe(0);
  });

  it('logout: a keychain delete that fails is said, and the marker stays for another try', async () => {
    await setUp({ on: true });
    expect(await t.run('login')).toBe(0);
    const store = t.deps.secretStore as SecretStore;
    t.deps.secretStore = { ...store, kind: store.kind, delete: async () => false };
    expect(await t.run('logout')).toBe(2);
    expect(t.stderr()).toContain('Could not delete your GitHub sign-in from the keychain');
    expect(t.stdout()).not.toContain('Signed out');
    expect(await exists(marker())).toBe(true);
    t.deps.secretStore = store;
    expect(await t.run('logout')).toBe(0);
    expect(t.stdout()).toContain('Signed out');
  });
});

describe('with access.fromGitHub off (the default), today is unchanged', () => {
  it('whoami prints only the service answer and reads no keychain', async () => {
    await setUp();
    t.server.on('whoami', () => whoamiAnswer);
    expect(await t.run('whoami')).toBe(0);
    expect(t.stdout()).toBe(
      [
        'octo · level not read',
        'decide here (accept, adjust, cancel, answer): yes',
        'run control here (retry, close, pause, resume, kill, onboard): yes',
        'decision doors: cli, console',
      ].join('\n'),
    );
    expect(storeCalls).toEqual([]);
  });

  it('a decision uses the 8-hour file and its device flow; no keychain, no marker', async () => {
    await setUp();
    t.server.on('cancel', (i) => ({ key: i.key, state: 'cancelled' }));
    expect(await t.run('cancel', 'ASF-9')).toBe(0);
    expect(flows).toBe(0);
    expect(t.deviceFlows).toHaveLength(1);
    expect(storeCalls).toEqual([]);
    expect(await exists(marker())).toBe(false);
  });

  it('a refused read is not retried', async () => {
    await setUp();
    t.server.on('kill', () => {
      throw new ApiError('refused', 'kill needs your sign-in', 'sign-in-again');
    });
    expect(await t.run('kill', 'ASF-9')).not.toBe(0);
    expect(t.server.callsOf('kill')).toHaveLength(1);
    expect(flows).toBe(0);
    expect(t.deviceFlows).toHaveLength(0);
  });

  it('a sign-in kept from when the switch was on is not carried or refreshed once it is off', async () => {
    await setUp({ on: true });
    expect(await t.run('login')).toBe(0);
    storeCalls = [];
    // A new command (one process each): the switch now reads off.
    const off = { ...t.deps, readAccessSwitch: async () => false };
    t.server.on('kill', () => ({ cancelled: [], paused: false, killedLiveStep: false }));
    expect(await main(['kill', 'ASF-9'], off)).toBe(0);
    expect(t.server.callsOf('kill').map((c) => c.userToken)).not.toContain('ghu_person1');
    expect(storeCalls).toEqual([]);
  });

  it('logout prints the two lines of today and touches no keychain', async () => {
    await setUp();
    expect(await t.run('logout')).toBe(0);
    expect(t.stdout()).toBe('No cached GitHub token.');
    expect(storeCalls).toEqual([]);
  });
});

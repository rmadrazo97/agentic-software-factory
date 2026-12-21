// signin 0.2 (decision "sign in with GitHub" §10 step 2): the service refuses a CLI decision that
// names no signed-in person, so the CLI sends the person's GitHub user token with each decision
// (adjust, cancel, answer, takeover): the cached sign-in, else the device flow at a terminal, else a
// refusal that names `factory login`. Reads and the stop actions are sent as before.
import { ApiError } from '@asf/api';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PERSON_DECISIONS, withPersonDecisions } from './connect.js';
import { makeTestEnv, type TestEnv, type TestEnvOptions } from './testing/env.js';
import { configView, RUN_ID } from './testing/fixtures.js';
import { readCachedUserToken, writeCachedUserToken } from './user-token.js';

let t: TestEnv;
async function env(o: TestEnvOptions = {}): Promise<void> {
  await t.cleanup();
  t = await makeTestEnv(o);
}
beforeEach(async () => {
  t = await makeTestEnv();
});
afterEach(async () => {
  await t.cleanup();
});

const signIn = (token = 'ghu_cached') =>
  writeCachedUserToken(t.deps.homeDir, token, new Date(t.deps.now().getTime() + 8 * 3600_000), t.deps.now());

describe('signin 0.2: a CLI decision names the signed-in person', () => {
  it('the decisions are exactly the four the service gates', () => {
    expect([...PERSON_DECISIONS].sort()).toEqual(['adjust', 'answer', 'cancel', 'takeover']);
  });

  it('with a cached sign-in, answer and cancel carry it; kill and a read carry none; no device flow', async () => {
    await signIn();
    t.server.on('answer', (i) => ({ key: i.key, runId: RUN_ID, state: 'queued' }));
    t.server.on('cancel', (i) => ({ key: i.key, state: 'cancelled' }));
    t.server.on('kill', () => ({ cancelled: [], paused: false, killedLiveStep: false }));
    expect(await t.run('answer', 'ASF-9', '1', 'JSON and CSV')).toBe(0);
    expect(await t.run('cancel', 'ASF-9')).toBe(0);
    expect(await t.run('kill', 'ASF-9')).toBe(0);
    expect(t.server.callsOf('answer').map((c) => c.userToken)).toEqual(['ghu_cached']);
    expect(t.server.callsOf('cancel').map((c) => c.userToken)).toEqual(['ghu_cached']);
    expect(t.server.callsOf('kill').map((c) => c.userToken)).toEqual([undefined]);
    expect(t.deviceFlows).toHaveLength(0);
  });

  it('with no sign-in, at a terminal: the device flow runs once, as for accept, and the decision carries it', async () => {
    t.server.on('cancel', (i) => ({ key: i.key, state: 'cancelled' }));
    expect(await t.run('cancel', 'ASF-9')).toBe(0);
    expect(t.deviceFlows).toHaveLength(1);
    expect(t.server.callsOf('cancel').map((c) => c.userToken)).toEqual(['ghu_testtoken1']);
    expect(await readCachedUserToken(t.deps.homeDir, t.deps.now())).toBe('ghu_testtoken1');
  });

  it('with no sign-in in an agent session or without a terminal: refused before any call, naming factory login', async () => {
    for (const o of [{ env: { CLAUDECODE: '1' } }, { interactive: false }] satisfies TestEnvOptions[]) {
      await env(o);
      t.server.on('answer', (i) => ({ key: i.key, runId: RUN_ID, state: 'queued' }));
      expect(await t.run('answer', 'ASF-9', '1', 'JSON and CSV')).toBe(1);
      expect(t.stderr()).toContain('run `factory login` in your terminal, then try again');
      expect(t.server.callsOf('answer')).toHaveLength(0);
      expect(t.deviceFlows).toHaveLength(0);
    }
  });

  it('a sign-in the service refuses is dropped, and the line names factory login', async () => {
    await signIn('ghu_revoked');
    t.server.on('answer', () => {
      throw new ApiError('unauthorized', 'the user token was refused; sign in again', 'user-token');
    });
    expect(await t.run('answer', 'ASF-9', '1', 'JSON and CSV')).toBe(1);
    expect(t.stderr()).toContain('GitHub did not accept your cached sign-in (it was dropped)');
    expect(t.stderr()).toContain('factory login');
    expect(await readCachedUserToken(t.deps.homeDir, t.deps.now())).toBeNull();
  });

  it('withPersonDecisions: only the four decisions go through the signed-in client; the rest is untouched', async () => {
    await signIn();
    const seen: string[] = [];
    const base = new Proxy({} as Record<string, unknown>, {
      get: (_t, name: string) => async () => `base:${name}`,
      ownKeys: () => ['status', 'kill', ...PERSON_DECISIONS],
      getOwnPropertyDescriptor: () => ({ enumerable: true, configurable: true }),
    });
    const wrapped = withPersonDecisions(t.deps, base as never, async (token) => {
      seen.push(token);
      return Object.fromEntries(PERSON_DECISIONS.map((n) => [n, async () => `person:${n}`])) as never;
    }) as unknown as Record<string, () => Promise<string>>;
    for (const n of ['status', 'kill', ...PERSON_DECISIONS]) {
      expect(await wrapped[n]?.(), n).toBe(
        (PERSON_DECISIONS as readonly string[]).includes(n) ? `person:${n}` : `base:${n}`,
      );
    }
    // One sign-in for the whole command.
    expect(seen).toEqual(['ghu_cached']);
  });

  it('factory start: a takeover with no sign-in (no terminal) is refused, printed with the fix, and never sent', async () => {
    let recorded: unknown = 'not asked';
    await env({
      interactive: false,
      launcher: async (_opts, d) => {
        recorded = await d.api.takeover({ key: 'ASF-2', runId: RUN_ID }).then(
          (m) => m,
          () => null,
        );
        return {
          ok: true,
          worktree: '/tmp/my-app-ASF-2',
          branch: 'session/ASF-2',
          created: false,
          from: 'base' as const,
          exitCode: 0,
          signal: null,
        };
      },
    });
    t.server.on('config', () => configView());
    expect(await t.run('start', 'ASF-2', '--agent', 'claude')).toBe(0);
    expect(recorded).toBeNull();
    expect(t.stderr()).toContain('factory: the takeover was not recorded:');
    expect(t.stderr()).toContain('run `factory login` in your terminal, then try again');
    expect(t.server.callsOf('takeover')).toHaveLength(0);
  });

  it('factory start: with a cached sign-in the takeover marker carries it', async () => {
    await env({
      launcher: async (_opts, d) => {
        await d.api.takeover({ key: 'ASF-2', runId: RUN_ID });
        return {
          ok: true,
          worktree: '/tmp/my-app-ASF-2',
          branch: 'session/ASF-2',
          created: false,
          from: 'base' as const,
          exitCode: 0,
          signal: null,
        };
      },
    });
    await signIn();
    t.server.on('config', () => configView());
    t.server.on('takeover', (i) => ({ key: i.key, runId: i.runId, expiresAt: '2026-11-30T11:00:00.000Z' }));
    expect(await t.run('start', 'ASF-2', '--agent', 'claude')).toBe(0);
    expect(t.server.callsOf('takeover').map((c) => c.userToken)).toEqual(['ghu_cached']);
  });
});

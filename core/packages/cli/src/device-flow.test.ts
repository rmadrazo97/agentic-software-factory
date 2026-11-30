import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import nock from 'nock';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { githubDeviceFlow } from './device-flow.js';
import { CLIENT_ID, makeTestEnv, type TestEnv } from './testing/env.js';
import { briefView, itemStatus, RUN_ID } from './testing/fixtures.js';

const DATE = 'Mon, 30 Nov 2026 10:00:00 GMT';

beforeAll(() => {
  nock.disableNetConnect();
  // The stub API server; GitHub is never reached.
  nock.enableNetConnect('127.0.0.1');
});
afterAll(() => {
  nock.enableNetConnect();
});

let t: TestEnv;
beforeEach(async () => {
  t = await makeTestEnv({ deviceFlow: githubDeviceFlow });
  t.server.on('status', () => itemStatus({ state: 'triaged', brief: briefView() }));
  t.server.on('accept', (i) => ({ key: i.key, runId: RUN_ID, state: 'queued' }));
});
afterEach(async () => {
  nock.cleanAll();
  await t.cleanup();
});

function userTokenOf(i: number): unknown {
  return (t.server.callsOf('accept')[i]?.body as { userToken?: unknown } | undefined)?.userToken;
}

function deviceCode() {
  return nock('https://github.com')
    .post('/login/device/code', (b: Record<string, unknown>) => b.client_id === CLIENT_ID)
    .reply(200, {
      device_code: 'dc_123',
      user_code: 'WXYZ-9876',
      verification_uri: 'https://github.com/login/device',
      expires_in: 900,
      interval: 0,
    });
}

function accessToken(reply: Record<string, unknown>) {
  return nock('https://github.com')
    .post(
      '/login/oauth/access_token',
      (b: Record<string, unknown>) =>
        b.client_id === CLIENT_ID &&
        b.device_code === 'dc_123' &&
        b.grant_type === 'urn:ietf:params:oauth:grant-type:device_code' &&
        !('client_secret' in b),
    )
    .reply(200, reply, { Date: DATE });
}

describe('GitHub device flow (nock)', () => {
  it('signs in once, keeps only the access token 0600, and reuses it within 8 hours', async () => {
    const scopes = [
      deviceCode(),
      accessToken({ error: 'authorization_pending', error_description: 'pending', error_uri: 'x' }),
      accessToken({
        access_token: 'ghu_fromdeviceflow',
        token_type: 'bearer',
        scope: '',
        expires_in: 28800,
        refresh_token: 'ghr_mustneverbestored',
        refresh_token_expires_in: 15897600,
      }),
    ];
    t.answers.push('ASF-1', 'ASF-1');
    expect(await t.run('accept', 'ASF-1')).toBe(0);
    for (const s of scopes) expect(s.isDone()).toBe(true);
    expect(t.stderr()).toContain('open https://github.com/login/device and enter WXYZ-9876');

    expect(userTokenOf(0)).toBe('ghu_fromdeviceflow');
    const path = join(t.home, '.config/asf/user-token');
    expect((await stat(path)).mode & 0o777).toBe(0o600);
    const cached = await readFile(path, 'utf8');
    expect(cached).toContain('ghu_fromdeviceflow');
    expect(cached).not.toContain('ghr_');
    expect(JSON.parse(cached).expiresAt).toBe('2026-11-30T18:00:00.000Z');

    // A second accept an hour later: no GitHub call at all (nock has no interceptor left).
    t.clock.advance(3600_000);
    expect(await t.run('accept', 'ASF-1')).toBe(0);
    expect(userTokenOf(1)).toBe('ghu_fromdeviceflow');
    expect(nock.pendingMocks()).toEqual([]);
  });

  it('fails closed with a fixed line when the person denies access, and sends no accept', async () => {
    deviceCode();
    accessToken({ error: 'access_denied', error_description: 'denied dc_123', error_uri: 'x' });
    t.answers.push('ASF-1');
    expect(await t.run('accept', 'ASF-1')).toBe(1);
    expect(t.stderr()).toContain('GitHub device sign-in failed (access_denied)');
    expect(t.stderr()).not.toContain('dc_123');
    expect(t.server.callsOf('accept')).toHaveLength(0);
  });
});

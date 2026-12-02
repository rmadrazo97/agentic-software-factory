import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { GitHubWebFlow, IdentityRefused, pkceChallenge } from './idp.js';
import { FACTORY_CLIENT, FakeIdp, IDENTITY_CLIENT, OWNER } from './testing/index.js';

const CALLBACK = 'http://127.0.0.1:9/callback';
let idp: FakeIdp;
let flow: GitHubWebFlow;

beforeAll(async () => {
  idp = await FakeIdp.start();
  idp.addClient({ ...IDENTITY_CLIENT, kind: 'github-app', callbackUrl: CALLBACK });
  idp.addClient({ ...FACTORY_CLIENT, kind: 'github-app' });
  idp.addUser(OWNER);
});
afterAll(() => idp.close());
beforeEach(() => {
  idp.quirks = {};
  flow = new GitHubWebFlow({
    webBaseUrl: idp.baseUrl,
    apiBaseUrl: idp.apiBaseUrl,
    identity: { kind: 'github-app', ...IDENTITY_CLIENT },
    factoryClientId: FACTORY_CLIENT.clientId,
    fetch,
    now: () => 1_000_000,
  });
});

/** The browser's part: authorize, approve, take the code from the redirect. */
async function codeFor(verifier: string): Promise<string> {
  idp.signInAs(OWNER.login);
  const url = flow.authorizeUrl({ redirectUri: CALLBACK, state: 's', codeChallenge: pkceChallenge(verifier) });
  const res = await fetch(url, { redirect: 'manual' });
  const loc = new URL(res.headers.get('location') ?? '');
  return loc.searchParams.get('code') ?? '';
}

async function codeOf(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    if (e instanceof IdentityRefused) {
      expect(e.message).not.toMatch(/gh[uor]_/);
      return e.code;
    }
    throw e;
  }
  return 'ok';
}

const V = 'v'.repeat(43);

describe('GitHub web flow on the identity-only client', () => {
  it('builds the documented authorize URL with state and PKCE S256', () => {
    const u = new URL(flow.authorizeUrl({ redirectUri: CALLBACK, state: 'st', codeChallenge: 'cc', login: 'Owner' }));
    expect(u.pathname).toBe('/login/oauth/authorize');
    expect(Object.fromEntries(u.searchParams)).toEqual({
      client_id: IDENTITY_CLIENT.clientId,
      redirect_uri: CALLBACK,
      state: 'st',
      code_challenge: 'cc',
      code_challenge_method: 'S256',
      allow_signup: 'false',
      login: 'Owner',
    });
  });

  it('exchanges the code, keeps only the access token, and names the person', async () => {
    const t = await flow.exchange({ code: await codeFor(V), redirectUri: CALLBACK, codeVerifier: V });
    expect(Object.keys(t).sort()).toEqual(['expiresAt', 'token']);
    expect(t.token.startsWith('ghu_')).toBe(true);
    expect(t.expiresAt).toBe(1_000_000 + 28_800_000);
    await expect(flow.identify(t.token)).resolves.toEqual(OWNER);
  });

  it('a code is single use, and needs the PKCE verifier', async () => {
    const code = await codeFor(V);
    expect(await codeOf(flow.exchange({ code, redirectUri: CALLBACK, codeVerifier: 'w'.repeat(43) }))).toBe(
      'idp-error',
    );
    expect(await codeOf(flow.exchange({ code, redirectUri: CALLBACK, codeVerifier: V }))).toBe('idp-error');
  });

  it("refuses a token GitHub names as the factory App's", async () => {
    idp.quirks = { tokenClientId: FACTORY_CLIENT.clientId };
    const t = await flow.exchange({ code: await codeFor(V), redirectUri: CALLBACK, codeVerifier: V });
    expect(await codeOf(flow.identify(t.token))).toBe('bad-token');
    expect(await codeOf(flow.identify(idp.mintToken(OWNER.login, FACTORY_CLIENT.clientId)))).toBe('bad-token');
  });

  it('refuses a token with any scope', async () => {
    idp.quirks = { scope: 'repo' };
    expect(await codeOf(flow.exchange({ code: await codeFor(V), redirectUri: CALLBACK, codeVerifier: V }))).toBe(
      'bad-token',
    );
    expect(await codeOf(flow.identify(idp.mintToken(OWNER.login, IDENTITY_CLIENT.clientId, 'repo')))).toBe('bad-token');
  });

  it('fails closed when GitHub does not name the client', async () => {
    const t = idp.mintToken(OWNER.login, IDENTITY_CLIENT.clientId);
    idp.quirks = { omitClientHeader: true };
    expect(await codeOf(flow.identify(t))).toBe('bad-token');
  });

  it('refuses an IdP error, an unknown token and a malformed one', async () => {
    idp.quirks = { tokenError: 'bad_verification_code' };
    expect(await codeOf(flow.exchange({ code: 'abc', redirectUri: CALLBACK, codeVerifier: V }))).toBe('idp-error');
    expect(await codeOf(flow.identify(`ghu_${'0'.repeat(36)}`))).toBe('bad-token');
    expect(await codeOf(flow.identify('ghp_personalAccessToken000000'))).toBe('bad-token');
    expect(await codeOf(flow.exchange({ code: 'a b', redirectUri: CALLBACK, codeVerifier: V }))).toBe('idp-error');
  });
});

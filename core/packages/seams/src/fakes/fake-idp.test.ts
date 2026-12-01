// FakeIdp (plan-v0.3 §5; V3-0 acceptance: "the fake IdP completes a PKCE flow with the SDK's
// client"). seams does not depend on the MCP SDK (no dependency is added in v0.3), so the SDK's
// client is loaded from `@asf/mcp`'s own dependency, test-only, by path.
import { createHash, randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { afterEach, describe, expect, it } from 'vitest';
import { FakeIdp } from './fake-idp.js';
import { FakeForge } from './forge.js';

const CLIENT_ID = 'Iv1.fakeappclient';
const REDIRECT = 'http://127.0.0.1:53682/callback';

/** The part of the SDK's `client/auth.js` this test uses. */
interface SdkOAuthProvider {
  readonly redirectUrl: string;
  readonly clientMetadata: Record<string, unknown>;
  clientInformation(): { client_id: string } | undefined;
  tokens(): { access_token: string } | undefined;
  saveTokens(t: { access_token: string; token_type: string }): void;
  redirectToAuthorization(url: URL): Promise<void>;
  saveCodeVerifier(v: string): void;
  codeVerifier(): string;
}
type SdkAuth = (
  provider: SdkOAuthProvider,
  o: { serverUrl: string; authorizationCode?: string },
) => Promise<'AUTHORIZED' | 'REDIRECT'>;

/**
 * The SDK's client module, resolved from `@asf/mcp` (seams has no SDK dependency, so the name is
 * not a static import of this package: dependency-cruiser would rightly call it unresolvable).
 */
const SDK_CLIENT_AUTH = '@modelcontextprotocol/sdk/client/auth.js';

/** Node's own `require` (not the test transform) of the SDK build `@asf/mcp` resolves. */
function loadSdkAuth(): SdkAuth {
  const require = createRequire(new URL('../../../mcp/package.json', import.meta.url));
  return (require(SDK_CLIENT_AUTH) as { auth: SdkAuth }).auth;
}

const pkce = () => {
  const verifier = randomBytes(32).toString('base64url');
  return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') };
};

describe('FakeIdp', () => {
  let forge: FakeForge;
  let idp: FakeIdp;
  let now = new Date('2026-12-01T09:00:00Z');
  afterEach(async () => {
    await idp?.close();
  });
  async function start(o: { tokenTtlSeconds?: number } = {}) {
    now = new Date('2026-12-01T09:00:00Z');
    forge = new FakeForge({ now: () => now });
    idp = await FakeIdp.forForge(forge, { clientId: CLIENT_ID, now: () => now, ...o });
  }
  async function authorize(params: Record<string, string>): Promise<Response> {
    const url = new URL(`${idp.issuer}/authorize`);
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
    return fetch(url, { redirect: 'manual' });
  }
  async function token(form: Record<string, string>): Promise<Response> {
    return fetch(`${idp.issuer}/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(form).toString(),
    });
  }
  async function codeFor(challenge: string, extra: Record<string, string> = {}): Promise<string> {
    const r = await authorize({
      response_type: 'code',
      client_id: CLIENT_ID,
      redirect_uri: REDIRECT,
      code_challenge: challenge,
      code_challenge_method: 'S256',
      state: 'st',
      ...extra,
    });
    expect(r.status).toBe(302);
    const to = new URL(r.headers.get('location') ?? '');
    expect(to.origin + to.pathname).toBe(REDIRECT);
    expect(to.searchParams.get('state')).toBe('st');
    return to.searchParams.get('code') ?? '';
  }

  it('serves loopback metadata naming S256 and public clients only', async () => {
    await start();
    expect(idp.issuer).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    const m = await (await fetch(idp.metadataUrl)).json();
    expect(m).toEqual(idp.metadata());
    expect(m).toMatchObject({
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'],
    });
    expect(m).not.toHaveProperty('registration_endpoint');
  });

  it('a PKCE flow issues a token the fake forge accepts as the owner, until it expires', async () => {
    await start({ tokenTtlSeconds: 3600 });
    const p = pkce();
    const code = await codeFor(p.challenge);
    const r = await token({
      grant_type: 'authorization_code',
      code,
      code_verifier: p.verifier,
      redirect_uri: REDIRECT,
      client_id: CLIENT_ID,
    });
    expect(r.status).toBe(200);
    const body = (await r.json()) as { access_token: string; token_type: string; expires_in: number };
    expect(body).toMatchObject({ token_type: 'bearer', expires_in: 3600 });
    expect(body.access_token).toMatch(/^gho_[A-Za-z0-9_-]{36}$/);
    await expect(forge.verifyUserSession(body.access_token)).resolves.toEqual(forge.owner);
    expect(idp.issued).toBe(1);
    now = new Date(now.getTime() + 3600_000);
    await expect(forge.verifyUserSession(body.access_token)).rejects.toMatchObject({ code: 'bad-token' });
  });

  it('signs in another user after setUser (the door must refuse not-owner)', async () => {
    await start();
    idp.setUser({ login: 'mallory', id: 666 });
    const p = pkce();
    const code = await codeFor(p.challenge);
    const r = await token({
      grant_type: 'authorization_code',
      code,
      code_verifier: p.verifier,
      redirect_uri: REDIRECT,
      client_id: CLIENT_ID,
    });
    const { access_token } = (await r.json()) as { access_token: string };
    await expect(forge.verifyUserSession(access_token)).resolves.toEqual({ login: 'mallory', id: 666 });
  });

  it.each([
    ['another client', { client_id: 'other' }, 'invalid_client'],
    ['a non-loopback redirect', { redirect_uri: 'https://evil.example/cb' }, 'invalid_request'],
    ['the plain method', { code_challenge_method: 'plain' }, 'invalid_request'],
    ['no challenge', { code_challenge: '' }, 'invalid_request'],
    ['an implicit grant', { response_type: 'token' }, 'unsupported_response_type'],
  ])('authorize refuses %s, with no redirect', async (_label, over, error) => {
    await start();
    const r = await authorize({
      response_type: 'code',
      client_id: CLIENT_ID,
      redirect_uri: REDIRECT,
      code_challenge: pkce().challenge,
      code_challenge_method: 'S256',
      ...over,
    });
    expect(r.status).toBeGreaterThanOrEqual(400);
    expect(r.headers.get('location')).toBeNull();
    expect(await r.json()).toEqual({ error });
  });

  it('token refuses a wrong verifier, a reused code, another redirect and an old code; issues nothing', async () => {
    await start();
    const p = pkce();
    const base = { grant_type: 'authorization_code', redirect_uri: REDIRECT, client_id: CLIENT_ID };
    const wrong = await codeFor(p.challenge);
    expect((await token({ ...base, code: wrong, code_verifier: pkce().verifier })).status).toBe(400);
    // The code is spent by the failed attempt too.
    expect((await token({ ...base, code: wrong, code_verifier: p.verifier })).status).toBe(400);
    const other = await codeFor(p.challenge);
    expect(
      (await token({ ...base, code: other, code_verifier: p.verifier, redirect_uri: 'http://127.0.0.1:1/x' })).status,
    ).toBe(400);
    const old = await codeFor(p.challenge);
    now = new Date(now.getTime() + 61_000);
    expect((await token({ ...base, code: old, code_verifier: p.verifier })).status).toBe(400);
    expect(idp.issued).toBe(0);
  });

  it("completes a PKCE flow with the MCP SDK's client (pre-registered client ID)", async () => {
    await start();
    const auth = loadSdkAuth();
    const saved: { tokens?: { access_token: string }; verifier?: string; code?: string } = {};
    const provider: SdkOAuthProvider = {
      redirectUrl: REDIRECT,
      clientMetadata: {
        client_name: 'asf-test',
        redirect_uris: [REDIRECT],
        grant_types: ['authorization_code'],
        response_types: ['code'],
        token_endpoint_auth_method: 'none',
      },
      clientInformation: () => ({ client_id: CLIENT_ID }),
      tokens: () => saved.tokens,
      saveTokens: (t) => {
        saved.tokens = t;
      },
      redirectToAuthorization: async (url) => {
        // The person's browser: the fake signs in at once and redirects with the code.
        const r = await fetch(url, { redirect: 'manual' });
        saved.code = new URL(r.headers.get('location') ?? '').searchParams.get('code') ?? undefined;
      },
      saveCodeVerifier: (v) => {
        saved.verifier = v;
      },
      codeVerifier: () => saved.verifier ?? '',
    };
    await expect(auth(provider, { serverUrl: idp.issuer })).resolves.toBe('REDIRECT');
    expect(saved.code).toBeTruthy();
    await expect(auth(provider, { serverUrl: idp.issuer, authorizationCode: saved.code })).resolves.toBe('AUTHORIZED');
    const t = saved.tokens?.access_token ?? '';
    await expect(forge.verifyUserSession(t)).resolves.toEqual(forge.owner);
  });
});

import { describe, expect, it } from 'vitest';
import { AcceptScreenConfigError, type ResolveDeps, resolveAcceptScreen } from './config.js';
import { acceptLink } from './routes.js';
import { startAcceptScreen } from './server.js';
import { FACTORY_CLIENT, IDENTITY_CLIENT, OWNER, StubService } from './testing/index.js';

const backend = new StubService({ owner: OWNER, apiBaseUrl: 'http://127.0.0.1:1', identityClientId: 'x' });
const deps = (over: Partial<ResolveDeps> = {}): ResolveDeps => ({
  credential: (n) => (n === 'accept-identity' ? { kind: 'github-app', ...IDENTITY_CLIENT } : null),
  factoryClientId: FACTORY_CLIENT.clientId,
  owner: OWNER,
  backend,
  ...over,
});
const ok = { url: 'https://accept.example.org', oauthClient: 'accept-identity' };

function ruleOf(f: () => unknown): string {
  try {
    f();
  } catch (e) {
    if (e instanceof AcceptScreenConfigError) {
      // inv-X-4: it names itself, and never repeats a value.
      expect(e.message.startsWith('accept screen:')).toBe(true);
      expect(e.message).not.toContain(IDENTITY_CLIENT.clientSecret);
      return e.rule;
    }
    throw e;
  }
  return 'no error';
}

describe('off switch (plan-v1.x §1, inv-X-4)', () => {
  it('is off when DeployConfig.accept is absent: nothing to bind', () => {
    expect(resolveAcceptScreen(undefined, deps())).toBeNull();
    expect(resolveAcceptScreen(null, deps())).toBeNull();
  });

  it('resolves a good config with the defaults', () => {
    const o = resolveAcceptScreen(ok, deps());
    expect(o?.origin).toBe('https://accept.example.org');
    expect(o?.listen).toEqual({ host: '127.0.0.1', port: 7463 });
    expect(o?.idp).toEqual({ webBaseUrl: 'https://github.com', apiBaseUrl: 'https://api.github.com' });
  });

  it.each([
    ['unknown field', { ...ok, extra: 1 }, 'invalid'],
    ['a secret value instead of a name', { ...ok, oauthClient: 'Iv1.ABC/secret' }, 'invalid'],
    ['listening beyond loopback', { ...ok, listen: { host: '0.0.0.0', port: 7463 } }, 'invalid'],
    ['plain http off loopback', { ...ok, url: 'http://accept.example.org' }, 'url'],
    ['a path in the URL', { ...ok, url: 'https://accept.example.org/x' }, 'url'],
    ['credentials in the URL', { ...ok, url: 'https://u:p@accept.example.org' }, 'url'],
    ['a registry name with no entry', { ...ok, oauthClient: 'missing' }, 'no-credential'],
  ])('fails closed on %s', (_n, raw, rule) => {
    expect(ruleOf(() => resolveAcceptScreen(raw, deps()))).toBe(rule);
  });

  it('refuses the factory App as the identity client (never its tokens)', () => {
    const d = deps({ credential: () => ({ kind: 'github-app', ...FACTORY_CLIENT }) });
    expect(ruleOf(() => resolveAcceptScreen(ok, d))).toBe('factory-client');
  });

  it('refuses an incomplete identity client and a missing owner', () => {
    expect(
      ruleOf(() =>
        resolveAcceptScreen(
          ok,
          deps({ credential: () => ({ kind: 'github-app', clientId: 'a b', clientSecret: 's' }) }),
        ),
      ),
    ).toBe('identity-client');
    expect(ruleOf(() => resolveAcceptScreen(ok, deps({ owner: { id: 0, login: '' } })))).toBe('owner');
  });

  it('refuses a plain-http identity provider off loopback', () => {
    expect(ruleOf(() => resolveAcceptScreen(ok, deps({ idp: { webBaseUrl: 'http://github.example' } })))).toBe('idp');
  });

  it('allows plain http on loopback only', () => {
    expect(resolveAcceptScreen({ ...ok, url: 'http://127.0.0.1:7463' }, deps())?.origin).toBe('http://127.0.0.1:7463');
  });

  it('the listener refuses a non-loopback host even when the schema is bypassed', async () => {
    const o = resolveAcceptScreen(ok, deps());
    if (!o) throw new Error('off');
    const bad = { ...o, listen: { host: '0.0.0.0', port: 0 } } as unknown as typeof o;
    await expect(startAcceptScreen(bad)).rejects.toBeInstanceOf(AcceptScreenConfigError);
  });
});

describe('the link (ACC-3)', () => {
  it('holds the item key only', () => {
    expect(acceptLink('https://accept.example.org', 'ASF-7')).toBe('https://accept.example.org/accept/ASF-7');
  });

  it('refuses anything that is not a key', () => {
    expect(() => acceptLink('https://accept.example.org', '../x')).toThrow();
    expect(() => acceptLink('https://accept.example.org', 'ASF-1?token=x')).toThrow();
  });
});

// GitHub sign-in §5.7 (plan item 18): the host file's `signIn.urls` and the HTTPS rule the console and
// the CLI apply. Every client ID, host and path here is made up; no secret is read.
import { describe, expect, it } from 'vitest';
import {
  checkSignInOrigin,
  checkSignInUrl,
  GITHUB_APP_KEY_SECRET,
  HostConfigSchema,
  hostMovedKeys,
  isLoopbackSignInOrigin,
  SIGNIN_CALLBACK_PATH,
  SIGNIN_URLS_MAX,
} from './host.js';

const HOST = {
  controlRepo: 'octo/factory-control',
  owner: { login: 'octo', id: 4242 },
  githubApp: { appId: 12, clientId: 'Iv1.factory' },
  identityApp: { clientId: 'Iv23liSIGNIN' },
  postgres: { url: 'postgresql://asf@localhost/asf?host=/home/octo/.local/state/asf/pg' },
  vm: { sshTarget: 'asf-ctl@lima-asf', sshKeyPath: '/home/octo/.lima/_config/user' },
  harnessBinaryPath: '/opt/asf/harness/2.1.7/claude',
  secrets: { [GITHUB_APP_KEY_SECRET]: { file: '/home/octo/.config/asf/fake-app.pem', use: 'github-app' } },
};
const withUrls = (urls: unknown): unknown => ({ ...HOST, signIn: { urls } });
const errs = (raw: unknown): string[] => {
  const r = HostConfigSchema.safeParse(raw);
  return r.success ? [] : r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`);
};

describe('sign-in plan item 18: host.yaml signIn.urls', () => {
  it('is optional: a host file without it parses as before, with no signIn key', () => {
    expect(HostConfigSchema.parse(HOST)).not.toHaveProperty('signIn');
  });

  it('takes https origins on any host and http on 127.0.0.1, each normalised to its origin', () => {
    const h = HostConfigSchema.parse(
      withUrls([
        'https://Factory.Example.com/',
        'https://factory.tail1234.ts.net:443',
        'https://factory.lan:8443',
        'http://127.0.0.1:5174',
      ]),
    );
    expect(h.signIn?.urls).toEqual([
      'https://factory.example.com',
      'https://factory.tail1234.ts.net',
      'https://factory.lan:8443',
      'http://127.0.0.1:5174',
    ]);
  });

  it('the HTTPS rule: plain http off 127.0.0.1, other schemes, paths, queries and credentials are refused', () => {
    for (const url of [
      'http://factory.example.com',
      'http://localhost:5174',
      'http://[::1]:5174',
      'http://192.168.1.20:5174',
      'ftp://factory.example.com',
      'https://factory.example.com/console',
      `https://factory.example.com${SIGNIN_CALLBACK_PATH}`,
      'https://factory.example.com/?a=1',
      'https://factory.example.com?',
      'https://factory.example.com/#x',
      'https://u:p@factory.example.com',
      'factory.example.com',
    ]) {
      expect(errs(withUrls([url])).length, url).toBeGreaterThan(0);
      expect(errs(withUrls([url]))[0], url).toMatch(/^signIn\.urls\.0: /);
    }
    expect(errs(withUrls(['http://localhost:5174']))).toEqual(['signIn.urls.0: must be https (or http on 127.0.0.1)']);
  });

  it('at least one, each once, and at most 7 besides 127.0.0.1 (GitHub keeps 10 callbacks; 3 are loopback)', () => {
    expect(SIGNIN_URLS_MAX).toBe(7);
    expect(errs(withUrls([])).length).toBeGreaterThan(0);
    expect(errs(withUrls(['https://a.example.com', 'https://A.example.com/']))).toEqual(['signIn.urls: each URL once']);
    const seven = Array.from({ length: 7 }, (_, i) => `https://f${i}.example.com`);
    expect(errs(withUrls([...seven, 'http://127.0.0.1:5174']))).toEqual([]);
    expect(errs(withUrls([...seven, 'https://f7.example.com']))).toEqual([
      'signIn.urls: at most 7 URLs besides http://127.0.0.1',
    ]);
    expect(errs(withUrls(['http://127.0.0.1:5174', 'http://127.0.0.1:5175']))).toEqual([
      'signIn.urls: http://127.0.0.1 at most once (any port signs in)',
    ]);
  });

  it('is strict, and holds no secret key', () => {
    expect(errs({ ...HOST, signIn: { urls: ['https://f.example.com'], clientSecret: 'x' } }).length).toBeGreaterThan(0);
    expect(hostMovedKeys(withUrls(['https://f.example.com']))).toEqual([]);
  });

  it('may name the remote MCP door’s host: the two are separate blocks on separate paths', () => {
    const h = HostConfigSchema.parse({
      ...HOST,
      oauth: { issuer: 'https://github.com/login/oauth', clientId: 'Iv23liSIGNIN' },
      mcp: { public: { url: 'https://factory.example.com', clientId: 'Iv23liREMOTE' } },
      signIn: { urls: ['https://factory.example.com'] },
    });
    expect(h.signIn?.urls).toEqual([h.mcp?.public?.url]);
  });
});

describe('sign-in plan item 18: the HTTPS rule for a sign-in origin', () => {
  it('checkSignInUrl: https anywhere, http on 127.0.0.1 alone', () => {
    expect(checkSignInUrl('https://factory.example.com')).toBeNull();
    expect(checkSignInUrl('http://127.0.0.1:5174')).toBeNull();
    expect(checkSignInUrl('http://127.0.0.1')).toBeNull();
    expect(checkSignInUrl('http://localhost:5174')).toBe('must be https (or http on 127.0.0.1)');
    expect(checkSignInUrl('http://factory.example.com')).toBe('must be https (or http on 127.0.0.1)');
    expect(checkSignInUrl('ws://factory.example.com')).toBe('must be https');
    expect(checkSignInUrl('null')).toBe('not a URL');
  });

  it('isLoopbackSignInOrigin: http://127.0.0.1 on any port, as an exact origin', () => {
    expect(isLoopbackSignInOrigin('http://127.0.0.1:5174')).toBe(true);
    expect(isLoopbackSignInOrigin('http://127.0.0.1:61234')).toBe(true);
    expect(isLoopbackSignInOrigin('https://127.0.0.1:5174')).toBe(false);
    expect(isLoopbackSignInOrigin('http://localhost:5174')).toBe(false);
    expect(isLoopbackSignInOrigin('http://127.0.0.1:5174/')).toBe(false);
  });

  it('checkSignInOrigin: loopback on any port, else exactly a listed URL', () => {
    const urls = ['https://factory.example.com'];
    expect(checkSignInOrigin('http://127.0.0.1:5174', [])).toBeNull();
    expect(checkSignInOrigin('https://factory.example.com', urls)).toBeNull();
    expect(checkSignInOrigin('https://factory.example.com', [])).toBe('not a listed sign-in URL (signIn.urls)');
    expect(checkSignInOrigin('https://evil.example.com', urls)).toBe('not a listed sign-in URL (signIn.urls)');
    expect(checkSignInOrigin('https://factory.example.com:8443', urls)).toBe('not a listed sign-in URL (signIn.urls)');
    // Plain http off loopback is refused even when listed by mistake.
    expect(checkSignInOrigin('http://factory.example.com', ['http://factory.example.com'])).toBe(
      'must be https (or http on 127.0.0.1)',
    );
    expect(checkSignInOrigin('null', urls)).toBe('not a URL');
  });
});

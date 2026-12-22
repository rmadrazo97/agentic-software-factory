// Remote MCP door (spec 3.1): the host file's `mcp.public` block, and the refusals at load, each
// naming its field. Every client ID, path and port here is made up; no secret is read.
import { describe, expect, it } from 'vitest';
import { GITHUB_APP_KEY_SECRET, HOST_MOVED_KEYS, HostConfigSchema, hostMovedKeys } from './host.js';
import { DEFAULT_PORTS } from './local.js';
import { MCP_PUBLIC_DEFAULT_PORT, MCP_PUBLIC_ISSUER } from './remote-mcp.js';

const HOST = {
  controlRepo: 'octo/factory-control',
  owner: { login: 'octo', id: 4242 },
  githubApp: { appId: 12, clientId: 'Iv1.factory' },
  identityApp: { clientId: 'Iv23liSIGNIN' },
  oauth: { issuer: 'https://github.com/login/oauth', clientId: 'Iv23liSIGNIN' },
  postgres: { url: 'postgresql://asf@localhost/asf?host=/home/octo/.local/state/asf/pg' },
  vm: { sshTarget: 'asf-ctl@lima-asf', sshKeyPath: '/home/octo/.lima/_config/user' },
  harnessBinaryPath: '/opt/asf/harness/2.1.7/claude',
  secrets: { [GITHUB_APP_KEY_SECRET]: { file: '/home/octo/.config/asf/fake-app.pem', use: 'github-app' } },
};
const PUBLIC = { url: 'https://factory.example.com', clientId: 'Iv23liREMOTE' };

const withPublic = (pub: object, over: object = {}): unknown => ({ ...HOST, ...over, mcp: { public: pub } });
const errs = (raw: unknown): string[] => {
  const r = HostConfigSchema.safeParse(raw);
  return r.success ? [] : r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`);
};

describe('remote MCP door, spec 3.1: host.yaml mcp.public', () => {
  it('is optional: a host file without it parses as before, with no mcp key', () => {
    const h = HostConfigSchema.parse(HOST);
    expect(h).not.toHaveProperty('mcp');
    expect(HostConfigSchema.parse({ ...HOST, mcp: {} }).mcp).toEqual({});
  });

  it('takes url, clientId, port and origins; port defaults off the API, MCP and accept ports; origins to none', () => {
    const h = HostConfigSchema.parse(withPublic(PUBLIC));
    expect(h.mcp?.public).toEqual({ ...PUBLIC, port: MCP_PUBLIC_DEFAULT_PORT, origins: [] });
    expect(Object.values(DEFAULT_PORTS)).not.toContain(MCP_PUBLIC_DEFAULT_PORT);
    const full = HostConfigSchema.parse(
      withPublic({ ...PUBLIC, url: 'https://Factory.Example.com/', port: 7480, origins: ['https://claude.ai'] }),
    );
    // Normalised to the origin, so `<url>/mcp` never holds `//`.
    expect(full.mcp?.public).toEqual({ ...PUBLIC, port: 7480, origins: ['https://claude.ai'] });
  });

  it('url: an https origin only', () => {
    for (const url of [
      'http://factory.example.com',
      'https://factory.example.com/mcp',
      'https://factory.example.com:8443',
      'https://u:p@factory.example.com',
      'https://factory.example.com/?a=1',
      'https://factory.example.com/#x',
      'factory.example.com',
      // Spec 5.1: never a loopback, IP or one-label host, and no trailing dot (checkPublicHostname).
      'https://127.0.0.1',
      'https://2130706433',
      'https://0x7f.1',
      'https://localhost',
      'https://api.localhost',
      'https://[::1]',
      'https://factory',
      'https://factory.example.com.',
      'https://*.example.com',
    ]) {
      const e = errs(withPublic({ ...PUBLIC, url }));
      expect(e.length, url).toBeGreaterThan(0);
      expect(
        e.every((m) => m.startsWith('mcp.public.url: ')),
        `${url}: ${e.join('; ')}`,
      ).toBe(true);
    }
  });

  it('is strict and has no secret: an unknown key, a secret or a secret path is refused', () => {
    for (const extra of [{ secret: 'x' }, { clientSecret: 'x' }, { secretPath: '/tmp/fake' }, { resource: 'x' }]) {
      expect(errs(withPublic({ ...PUBLIC, ...extra })).join('; ')).toMatch(/^mcp\.public: /);
    }
    expect(errs({ ...HOST, mcp: { public: PUBLIC, private: {} } }).join('; ')).toMatch(/^mcp: /);
  });

  it('origins: exact https origins of public host names, each once, at most 16', () => {
    for (const o of [
      'https://claude.ai/',
      'http://claude.ai',
      'claude.ai',
      'null',
      'https://claude.ai/x',
      'https://*.claude.ai',
      'https://*',
      'https://127.0.0.1',
      'https://localhost',
      'https://[::1]',
      'https://claude.ai.',
    ]) {
      expect(errs(withPublic({ ...PUBLIC, origins: [o] })).join('; '), o).toMatch(/^mcp\.public\.origins\.0: /);
    }
    expect(errs(withPublic({ ...PUBLIC, origins: ['https://claude.ai', 'https://claude.ai'] }))).toEqual([
      'mcp.public.origins: each origin once',
    ]);
    expect(errs(withPublic({ ...PUBLIC, origins: ['https://claude.ai', 'https://app.example.com:8443'] }))).toEqual([]);
    const many = Array.from({ length: 17 }, (_, i) => `https://o${i}.example.com`);
    expect(errs(withPublic({ ...PUBLIC, origins: many })).join('; ')).toMatch(/^mcp\.public\.origins: /);
  });

  it('clientId: not the factory App, not the sign-in App, not the oauth client', () => {
    expect(errs(withPublic({ ...PUBLIC, clientId: HOST.githubApp.clientId }))).toEqual([
      'mcp.public.clientId: must not be the factory App',
    ]);
    expect(errs(withPublic({ ...PUBLIC, clientId: HOST.identityApp.clientId }))).toEqual([
      'mcp.public.clientId: must not be identityApp.clientId',
      'mcp.public.clientId: must not be oauth.clientId',
    ]);
    expect(errs(withPublic({ ...PUBLIC, clientId: 'bad id!' }))[0]).toMatch(/^mcp\.public\.clientId: /);
  });

  it('the review App must not be the remote door App', () => {
    expect(errs(withPublic(PUBLIC, { reviewApp: { clientId: PUBLIC.clientId } }))).toEqual([
      'reviewApp.clientId: must not be mcp.public.clientId',
    ]);
    expect(errs(withPublic(PUBLIC, { reviewApp: { clientId: 'Iv23liREVIEW' } }))).toEqual([]);
  });

  it('needs oauth, with a GitHub issuer and mode direct (absent mode is direct)', () => {
    const { oauth: _o, ...noOauth } = HOST;
    expect(errs({ ...noOauth, mcp: { public: PUBLIC } })).toEqual([
      'oauth: required with mcp.public (a GitHub issuer, mode: direct)',
    ]);
    const fake = { issuer: 'http://127.0.0.1:9999', clientId: 'Iv23liFAKE' };
    expect(errs(withPublic(PUBLIC, { oauth: fake }))).toContain(
      'oauth.issuer: must be https://github.com/login/oauth with mcp.public',
    );
    // Pinned to MCP_PUBLIC_ISSUER, not just GitHub's host name.
    for (const issuer of [
      'https://github.com/evil/path',
      'https://github.com:8443/login/oauth',
      'https://github.com/login/oauth/',
      'https://GitHub.com/login/oauth',
    ]) {
      expect(errs(withPublic(PUBLIC, { oauth: { ...HOST.oauth, issuer } })), issuer).toContain(
        `oauth.issuer: must be ${MCP_PUBLIC_ISSUER} with mcp.public`,
      );
    }
    expect(errs(withPublic(PUBLIC, { oauth: { ...HOST.oauth, mode: 'proxy' } }))).toEqual([
      'oauth.mode: must be direct with mcp.public',
    ]);
    expect(errs(withPublic(PUBLIC, { oauth: { ...HOST.oauth, mode: 'direct' } }))).toEqual([]);
    // Without the block, a fake issuer and proxy mode stay as they were.
    expect(errs({ ...HOST, oauth: { ...HOST.oauth, mode: 'proxy' } })).toEqual([]);
  });

  it("port: never the accept page's default port", () => {
    expect(errs(withPublic({ ...PUBLIC, port: DEFAULT_PORTS.accept }))).toEqual([
      `mcp.public.port: must not be ${DEFAULT_PORTS.accept}, the accept page's port`,
    ]);
  });

  it('port: differs from ports.api and ports.mcp, the hooks listener and the seat port', () => {
    for (const p of [DEFAULT_PORTS.api, DEFAULT_PORTS.mcp]) {
      expect(errs(withPublic({ ...PUBLIC, port: p }))).toEqual([
        'mcp.public.port: must differ from ports.api and ports.mcp',
      ]);
    }
    expect(errs(withPublic({ ...PUBLIC, port: 7600 }, { ports: { api: 7600, mcp: 7601 } }))).toEqual([
      'mcp.public.port: must differ from ports.api and ports.mcp',
    ]);
    expect(
      errs(withPublic({ ...PUBLIC, port: 7464 }, { hooks: { listen: { host: '127.0.0.1', port: 7464 } } })),
    ).toEqual(['mcp.public.port: must differ from hooks.listen.port']);
    expect(errs(withPublic({ ...PUBLIC, port: 70000 }))[0]).toMatch(/^mcp\.public\.port: /);
  });

  it('mcp is a host key: no moved-key row names it, and a host file with it reports no moved key', () => {
    expect(Object.keys(HOST_MOVED_KEYS).filter((k) => k === 'mcp' || k.startsWith('mcp.'))).toEqual([]);
    expect(hostMovedKeys(withPublic(PUBLIC))).toEqual([]);
  });
});

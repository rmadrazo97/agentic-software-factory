// DeployConfig → E2bSandbox: the mapping wiring uses (V6-11), the API key file's checks, and the
// seat port carried into the adapter's refusals (inv-48).
import { chmod, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SANDBOX_CREATE_RULES, SandboxRefused } from '@asf/seams';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  checkE2bUrl,
  createE2bSandbox,
  E2bConfigError,
  type E2bDeployInput,
  e2bSandboxOptionsFromDeploy,
  readApiKey,
} from './deploy.js';
import { HttpE2bClient } from './http-client.js';
import { TEST_API_KEY, TEST_CA_PEM, TEST_TEMPLATE } from './testing/harness.js';
import { DEFAULT_HOST_PROBE_PORTS, DEFAULT_PROBES } from './vm.js';

/** Shaped as `@asf/api`'s `DeployConfig` (extra fields included): it must stay assignable. */
const DEPLOY = {
  sandbox: {
    adapter: 'e2b' as const,
    e2bUrl: 'http://127.0.0.1:3000/',
    templateId: TEST_TEMPLATE.templateID,
    templateDigest: TEST_TEMPLATE.buildID,
    maxConcurrent: 2,
    mirrors: ['registry.npmjs.org'],
  },
  proxy: { envoyBin: '/opt/envoy', envoyDigest: `sha256:${'0'.repeat(64)}`, listenHost: '10.0.2.2', seatPort: 7470 },
};
// Compile-time: the full shape is assignable to what the adapter reads.
const _assignable: E2bDeployInput = DEPLOY;
void _assignable;

const client = new HttpE2bClient({ apiUrl: 'http://127.0.0.1:1' });

describe('e2bSandboxOptionsFromDeploy', () => {
  it('maps the pinned template and the seat port', () => {
    expect(e2bSandboxOptionsFromDeploy(DEPLOY, { client })).toMatchObject({
      client,
      templateId: TEST_TEMPLATE.templateID,
      templateDigest: TEST_TEMPLATE.buildID,
      seatPort: 7470,
    });
  });
  it('no sandbox or no proxy configured: null (no run starts)', () => {
    expect(e2bSandboxOptionsFromDeploy({ ...DEPLOY, sandbox: null }, { client })).toBeNull();
    expect(e2bSandboxOptionsFromDeploy({ ...DEPLOY, proxy: null }, { client })).toBeNull();
  });
  it.each([
    ['a template ID with a slash', { sandbox: { ...DEPLOY.sandbox, templateId: 'a/b' } }],
    ['an empty digest', { sandbox: { ...DEPLOY.sandbox, templateDigest: '' } }],
    ['seat port 0', { proxy: { ...DEPLOY.proxy, seatPort: 0 } }],
    ['seat port 70000', { proxy: { ...DEPLOY.proxy, seatPort: 70000 } }],
  ])('refuses %s', (_n, patch) => {
    expect(() => e2bSandboxOptionsFromDeploy({ ...DEPLOY, ...patch }, { client })).toThrow(E2bConfigError);
  });
});

describe('review m9: the seat box address is probed from inside every microVM', () => {
  it('adds the seat box on every host probe port to the default probes', () => {
    const opts = e2bSandboxOptionsFromDeploy({ ...DEPLOY, seatBox: { address: '192.168.64.2' } }, { client });
    expect(opts?.probes).toEqual([
      ...DEFAULT_PROBES,
      ...DEFAULT_HOST_PROBE_PORTS.map((port) => ({ host: '192.168.64.2', port })),
    ]);
    expect(e2bSandboxOptionsFromDeploy(DEPLOY, { client })?.probes).toBeUndefined();
    expect(() => e2bSandboxOptionsFromDeploy({ ...DEPLOY, seatBox: { address: 'seat.local' } }, { client })).toThrow(
      E2bConfigError,
    );
  });
});

describe('review m6: no E2B request follows a redirect (the key and envd token would be replayed)', () => {
  it('every control-plane and envd fetch says redirect: error', async () => {
    const modes: (RequestInit['redirect'] | undefined)[] = [];
    const fakeFetch: typeof fetch = async (input, init) => {
      modes.push(init?.redirect);
      return new Response(JSON.stringify(String(input).includes('/templates') ? [TEST_TEMPLATE] : []), { status: 200 });
    };
    const c = new HttpE2bClient({
      apiUrl: 'http://127.0.0.1:3000',
      apiKey: TEST_API_KEY,
      fetch: fakeFetch,
      envdUrl: () => 'http://127.0.0.1:3001',
    });
    await c.listTemplates();
    await c.listSandboxes({ asf: 'v1' });
    await c.killSandbox('sbx-1').catch(() => undefined);
    const conn = { sandboxId: 'sbx-1', accessToken: 'tok', domain: null };
    await c.downloadFile(conn, '/tmp/x', 'asf', 10).catch(() => undefined);
    await c.uploadFile(conn, '/tmp/x', 'asf', Buffer.from([1])).catch(() => undefined);
    await c.signalProcess(conn, 1, 'SIGKILL').catch(() => undefined);
    const run = c.startProcess(
      conn,
      { cmd: '/bin/true', args: [], envs: {}, cwd: '/', user: 'asf' },
      AbortSignal.timeout(1000),
    );
    await (async () => {
      for await (const _ of run) break;
    })().catch(() => undefined);
    expect(modes.length).toBeGreaterThanOrEqual(7);
    expect(modes.every((m) => m === 'error')).toBe(true);
  });

  it('a redirect from the control plane fails the call, and the key reaches no other origin', async () => {
    const seen: string[] = [];
    const server = await import('node:http').then(
      (http) =>
        new Promise<import('node:http').Server>((resolve) => {
          const srv = http.createServer((req, res) => {
            seen.push(`${req.headers.host} ${req.url} ${req.headers['x-api-key'] ?? ''}`);
            if (req.url?.startsWith('/sandboxes')) {
              res.writeHead(302, { location: `http://localhost:${(srv.address() as { port: number }).port}/stolen` });
              res.end();
            } else res.end('[]');
          });
          srv.listen(0, '127.0.0.1', () => resolve(srv));
        }),
    );
    try {
      const port = (server.address() as { port: number }).port;
      const c = new HttpE2bClient({ apiUrl: `http://127.0.0.1:${port}`, apiKey: TEST_API_KEY });
      await expect(c.listSandboxes({ asf: 'v1' })).rejects.toThrow();
      expect(seen.filter((x) => x.includes('/stolen'))).toEqual([]);
    } finally {
      server.close();
    }
  });
});

describe('checkE2bUrl', () => {
  it('keeps an http(s) base without a trailing slash', () => {
    expect(checkE2bUrl('http://127.0.0.1:3000/')).toBe('http://127.0.0.1:3000');
    expect(checkE2bUrl('https://e2b.internal/api')).toBe('https://e2b.internal/api');
  });
  it.each(['not a url', 'ftp://e2b.internal', 'http://u:secret@e2b.internal', 'http://e2b.internal/?k=v'])(
    'refuses %s, without echoing it',
    (u) => {
      let msg = '';
      try {
        checkE2bUrl(u);
      } catch (err) {
        expect(err).toBeInstanceOf(E2bConfigError);
        msg = (err as Error).message;
      }
      expect(msg).not.toBe('');
      expect(msg).not.toContain('secret');
    },
  );
});

describe('readApiKey', () => {
  let dir: string;
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'asf-e2b-key-'));
  });
  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });
  async function keyFile(name: string, content: string, mode: number): Promise<string> {
    const p = join(dir, name);
    await writeFile(p, content, { mode });
    await chmod(p, mode);
    return p;
  }

  it('reads a 0600 file of this user, trimmed', async () => {
    expect(await readApiKey(await keyFile('ok', `${TEST_API_KEY}\n`, 0o600))).toBe(TEST_API_KEY);
    expect(await readApiKey(await keyFile('ro', TEST_API_KEY, 0o400))).toBe(TEST_API_KEY);
  });
  it('refuses a group- or world-readable file, a link, a folder, an empty or multi-token file; never shows the key', async () => {
    const target = await keyFile('target', TEST_API_KEY, 0o600);
    const link = join(dir, 'link');
    await symlink(target, link);
    const cases = [
      await keyFile('group', TEST_API_KEY, 0o640),
      await keyFile('world', TEST_API_KEY, 0o604),
      link,
      dir,
      await keyFile('empty', '\n', 0o600),
      await keyFile('two', `${TEST_API_KEY} other\n`, 0o600),
      join(dir, 'missing'),
    ];
    for (const p of cases) {
      const err = await readApiKey(p).catch((e: unknown) => e);
      expect(err, p).toBeInstanceOf(E2bConfigError);
      expect((err as Error).message).not.toContain(TEST_API_KEY);
      expect((err as Error).message).not.toContain(dir);
    }
  });
});

describe('createE2bSandbox', () => {
  let dir: string;
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'asf-e2b-make-'));
  });
  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('null without a sandbox or a proxy', async () => {
    expect(await createE2bSandbox({ ...DEPLOY, sandbox: null })).toBeNull();
    expect(await createE2bSandbox({ ...DEPLOY, proxy: null })).toBeNull();
  });

  it('the key goes to the control plane at e2bUrl; a proxy on the seat port is refused before any create', async () => {
    const apiKeyPath = join(dir, 'key');
    await writeFile(apiKeyPath, TEST_API_KEY, { mode: 0o600 });
    const seen: { url: string; key: string | null; method: string }[] = [];
    const fakeFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      seen.push({ url, key: new Headers(init?.headers).get('x-api-key'), method: init?.method ?? 'GET' });
      return new Response(JSON.stringify(url.includes('/templates') ? [TEST_TEMPLATE] : []), { status: 200 });
    };
    const sb = await createE2bSandbox(
      { ...DEPLOY, sandbox: { ...DEPLOY.sandbox, apiKeyPath } },
      { fetch: fakeFetch, checkKvm: async () => true },
    );
    if (!sb) throw new Error('expected an adapter');
    expect(await sb.list()).toEqual([]);
    const err = await sb
      .create('r-1', 's-1', { proxy: { url: 'http://10.0.2.2:7470', caPem: TEST_CA_PEM } })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SandboxRefused);
    expect((err as SandboxRefused).refusals.map((r) => r.rule)).toEqual([SANDBOX_CREATE_RULES.seatListener]);
    expect(seen.length).toBeGreaterThan(0);
    for (const s of seen) {
      expect(s.url.startsWith('http://127.0.0.1:3000/')).toBe(true);
      expect(s.key).toBe(TEST_API_KEY);
      expect(s.method).not.toBe('POST');
    }
  });

  it('envdUrl: every microVM command goes there, the API key does not; a bad URL is refused', async () => {
    const apiKeyPath = join(dir, 'key2');
    await writeFile(apiKeyPath, TEST_API_KEY, { mode: 0o600 });
    const seen: { url: string; key: string | null; id: string | null }[] = [];
    const fakeFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      const h = new Headers(init?.headers);
      seen.push({ url, key: h.get('x-api-key'), id: h.get('e2b-sandbox-id') });
      // As Embed answers: no domain. The microVM's daemon then fails, which ends the create.
      if (init?.method === 'POST' && url.endsWith('/sandboxes'))
        return new Response(JSON.stringify({ sandboxID: 'i1', envdAccessToken: 'tok', domain: null }), { status: 201 });
      if (url.includes(':3002')) return new Response('', { status: 502 });
      return new Response(JSON.stringify(url.includes('/templates') ? [TEST_TEMPLATE] : []), { status: 200 });
    };
    const sandbox = { ...DEPLOY.sandbox, apiKeyPath, envdUrl: 'http://127.0.0.1:3002/' };
    const sb = await createE2bSandbox({ ...DEPLOY, sandbox }, { fetch: fakeFetch, checkKvm: async () => true });
    const proxy = { url: 'http://10.0.2.2:40001', caPem: TEST_CA_PEM };
    await expect(sb?.create('r-1', 's-1', { proxy })).rejects.toMatchObject({ code: 'transport' });
    const envd = seen.filter((s) => s.url.includes(':3002'));
    expect(envd.map((s) => s.url)).toEqual(['http://127.0.0.1:3002/process.Process/Start']);
    expect(envd[0]).toMatchObject({ key: null, id: 'i1' });
    for (const bad of ['http://u:p@127.0.0.1:3002', 'ftp://127.0.0.1', 'http://127.0.0.1:3002/?a=1', 'x'])
      await expect(createE2bSandbox({ ...DEPLOY, sandbox: { ...sandbox, envdUrl: bad } })).rejects.toThrow(
        /deploy\.sandbox\.envdUrl/,
      );
  });
});

describe('E2B’s own lifetime limit', () => {
  it('is told from any other 400 by its text, and the text goes no further', async () => {
    const create = (message: string) =>
      new HttpE2bClient({
        apiUrl: 'http://127.0.0.1:1',
        fetch: async () => new Response(JSON.stringify({ code: 400, message }), { status: 400 }),
      })
        .createSandbox({} as never)
        .catch((e: unknown) => e as { status: number; reason?: string; message: string });
    expect(await create('Timeout cannot be greater than 1 hours')).toMatchObject({
      status: 400,
      reason: 'lifetime-limit',
      message: 'e2b create sandbox: HTTP 400',
    });
    expect(await create('Invalid template: Timeout cannot be greater')).toMatchObject({ reason: undefined });
  });
});

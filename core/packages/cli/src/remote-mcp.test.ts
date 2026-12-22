// Remote MCP door P5: `factory setup remote-mcp` (the remote door App from a manifest, its client ID
// into `mcp.public`, its client secret to a 0600 file) and the `factory doctor` rows, in a temp home.
// The browser is a fake that follows the local page to a made-up GitHub redirect; GitHub's two
// endpoints are a fake `fetch`; the public listener is a made-up loopback server. Nothing reaches
// GitHub, claude.ai or a tunnel.
import { chmod, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { createServer, request, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { HostConfigSchema } from '@asf/api';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { REMOTE_DOOR_CALLBACKS, REMOTE_DOOR_SECRET_FILE } from './commands/remote-mcp.js';
import { realDeps } from './real-deps.js';
import { makeTestEnv, type TestEnv } from './testing/env.js';

const FACTORY = 'Iv1.factoryapp000000';
const SIGNIN = 'Iv23liSIGNIN';
const NEW = 'Iv23liREMOTEDOOR';
const SECRET = 'made-up-remote-door-secret-0123456789';
const PEM = '-----BEGIN MADE UP KEY-----';
const HOOK = 'made-up-hook-secret';
const CODE = 'manifestcode456';
const URL_ = 'https://factory.example.com';
const ISSUER = 'https://github.com/login/oauth';

let t: TestEnv;
let dir: string;
let device: 'on' | 'off' | 'unknown';
let deviceCalls: number;
let conversions: string[];
let opened: string[];
let rebind: number | null;
let manifest: Record<string, unknown> | null;
let formAction: string | null;
let servers: Server[];
/** The account GitHub says the new App is on (the conversion's `owner`). */
let convOwner: { id: number; login: string };
let convPermissions: Record<string, string>;
/** Runs while the browser is on GitHub (the setup is waiting). */
let duringWait: (() => Promise<void>) | null;

const OAUTH = `oauth:\n  issuer: ${ISSUER}\n  clientId: ${SIGNIN}\n  mode: direct\n`;

function hostYaml(extra = '', oauth = OAUTH): string {
  return (
    `# the host half\ncontrolRepo: octo-org/factory-control\norganisation: octo-org\nowner:\n  login: octo\n  id: 4242\n` +
    `githubApp:\n  appId: 12\n  clientId: ${FACTORY}\n` +
    `identityApp:\n  clientId: ${SIGNIN}\n${oauth}` +
    `postgres:\n  url: postgresql://asf@localhost/asf?host=/home/octo/pg\n` +
    `vm:\n  sshTarget: asf-ctl@lima-asf\n  sshKeyPath: /home/octo/.lima/_config/user\n` +
    `harnessBinaryPath: /opt/asf/harness/claude\n` +
    `secrets:\n  GITHUB_APP_PRIVATE_KEY:\n    file: /home/octo/.config/asf/fake-app.pem\n    use: github-app\n` +
    `  ASF_API_TOKEN:\n    file: /home/octo/.config/asf/fake-cli-token\n    use: door-cli\n${extra}`
  );
}

/** A `service.yaml` the service would start on (a legacy install). */
function serviceYaml(extra = '', oauth = OAUTH): string {
  return (
    `controlRepo: octo/my-app\nowner:\n  login: octo\n  id: 4242\n` +
    `githubApp:\n  appId: 12\n  clientId: ${FACTORY}\n  privateKeyPath: /home/octo/.config/asf/app.pem\n` +
    `identityApp:\n  clientId: ${SIGNIN}\n${oauth}` +
    `postgres:\n  url: postgresql://asf@localhost/asf?host=/home/octo/.local/state/asf/pg\n` +
    `vm:\n  sshTarget: asf-ctl@lima-asf\n  sshKeyPath: /home/octo/.lima/_config/user\n` +
    `harnessBinaryPath: /opt/asf/harness/2.1.7/claude\n${extra}`
  );
}

function block(port: number | null, clientId = NEW, url = URL_): string {
  return `mcp:\n  public:\n    url: ${url}\n    clientId: ${clientId}\n${port === null ? '' : `    port: ${port}\n`}`;
}

async function writeConfig(host: string | null, service: string | null): Promise<void> {
  if (host !== null) await writeFile(join(dir, 'host.yaml'), host, { mode: 0o600 });
  if (service !== null) await writeFile(join(dir, 'service.yaml'), service, { mode: 0o600 });
}

function unescapeHtml(s: string): string {
  return s
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

/** The service's own check of service.yaml (the one piece of the service the CLI loads). */
function useRealServiceCheck(): void {
  const real = realDeps().loadServiceConfigApi;
  if (!real) throw new Error('realDeps has no loadServiceConfigApi');
  t.deps.loadServiceConfigApi = real;
}

function seen(): string {
  return `${t.stdout()}\n${t.stderr()}`;
}

type Row = { check: string; status: string; detail: string };

function rowsOf(from: number): Row[] {
  return (JSON.parse(t.stdout().slice(from)) as { rows: Row[] }).rows;
}

/** A made-up public listener on loopback; records the Host it was asked for. */
async function fakeListener(answer: (host: string | undefined) => { status: number; body: string }): Promise<{
  port: number;
  hosts: (string | undefined)[];
}> {
  const hosts: (string | undefined)[] = [];
  const s = createServer((req, res) => {
    hosts.push(req.headers.host);
    const a = answer(req.headers.host);
    res.writeHead(a.status, { 'content-type': 'application/json' }).end(a.body);
  });
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', () => r()));
  servers.push(s);
  return { port: (s.address() as AddressInfo).port, hosts };
}

/** A loopback port nothing listens on. */
async function closedPort(): Promise<number> {
  const s = createServer();
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', () => r()));
  const port = (s.address() as AddressInfo).port;
  await new Promise<void>((r) => s.close(() => r()));
  return port;
}

const metadata = (resource: string) =>
  JSON.stringify({ resource, authorization_servers: [ISSUER], resource_name: 'asf-factory' });

beforeEach(async () => {
  t = await makeTestEnv({ writeServiceConfig: false });
  dir = join(t.home, '.config/asf');
  device = 'off';
  deviceCalls = 0;
  conversions = [];
  opened = [];
  rebind = null;
  manifest = null;
  formAction = null;
  servers = [];
  convOwner = { id: 4242, login: 'octo' };
  convPermissions = {};
  duringWait = null;
  t.deps.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url === 'https://github.com/login/device/code') {
      deviceCalls += 1;
      expect(String(init?.body)).toMatch(/^client_id=[A-Za-z0-9.]+$/);
      if (device === 'unknown') return new Response('{"error":"Not Found"}', { status: 404 });
      return new Response(
        JSON.stringify(
          device === 'on' ? { device_code: 'dc', user_code: 'ABCD-1234' } : { error: 'device_flow_disabled' },
        ),
        { status: 200 },
      );
    }
    const m = /^https:\/\/api\.github\.com\/app-manifests\/([^/]+)\/conversions$/.exec(url);
    if (m && init?.method === 'POST') {
      conversions.push(m[1] as string);
      return new Response(
        JSON.stringify({
          id: 101,
          slug: 'factory-mcp-octo',
          client_id: NEW,
          client_secret: SECRET,
          pem: PEM,
          webhook_secret: HOOK,
          html_url: 'https://github.com/apps/factory-mcp-octo',
          owner: convOwner,
          permissions: convPermissions,
        }),
        { status: 201 },
      );
    }
    throw new Error(`unexpected fetch ${url}`);
  }) as typeof fetch;
  t.deps.openUrl = async (url) => {
    opened.push(url);
    if (!url.endsWith('/start')) return true;
    const html = await (await fetch(url)).text();
    formAction = unescapeHtml(/action="([^"]+)"/.exec(html)?.[1] ?? '');
    manifest = JSON.parse(unescapeHtml(/name="manifest" value="([^"]+)"/.exec(html)?.[1] ?? '{}'));
    const state = new URL(formAction).searchParams.get('state') ?? '';
    const back = new URL(String(manifest?.redirect_url));
    back.searchParams.set('code', CODE);
    rebind = await new Promise<number>((res, rej) => {
      const r = request(
        {
          host: '127.0.0.1',
          port: Number(back.port),
          path: `/done${back.search}`,
          headers: { host: `evil.example:${back.port}` },
        },
        (x) => {
          x.resume();
          res(x.statusCode ?? 0);
        },
      );
      r.on('error', rej);
      r.end();
    });
    back.searchParams.set('state', state);
    if (duringWait) await duringWait();
    await fetch(back);
    return true;
  };
});
afterEach(async () => {
  for (const s of servers) await new Promise<void>((r) => s.close(() => r()));
  await t.cleanup();
});

describe('remote MCP door P5: factory setup remote-mcp', () => {
  it('one click: a private App with no permission and the claude.ai callbacks; the block; the secret file', async () => {
    useRealServiceCheck();
    await writeConfig(hostYaml(), serviceYaml());
    expect(await t.run('setup', 'remote-mcp', '--url', URL_)).toBe(0);

    // The owner's own account, not the organisation's (spec 9.1).
    expect(formAction).toMatch(/^https:\/\/github\.com\/settings\/apps\/new\?state=[0-9a-f]{32}$/);
    expect(manifest).toMatchObject({
      name: 'factory-mcp-octo',
      url: URL_,
      public: false,
      default_permissions: {},
      default_events: [],
      request_oauth_on_install: false,
      callback_urls: [...REMOTE_DOOR_CALLBACKS],
    });
    expect(REMOTE_DOOR_CALLBACKS).toEqual([
      'https://claude.ai/api/mcp/auth_callback',
      'https://claude.com/api/mcp/auth_callback',
    ]);
    expect(manifest).not.toHaveProperty('hook_attributes');
    expect(String(manifest?.redirect_url)).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/done$/);
    expect(conversions).toEqual([CODE]);
    expect(rebind).toBe(421);
    // Nothing asks GitHub about device flow on the way.
    expect(deviceCalls).toBe(0);

    const secretFile = join(dir, REMOTE_DOOR_SECRET_FILE);
    expect(await readFile(secretFile, 'utf8')).toBe(SECRET);
    expect((await stat(secretFile)).mode & 0o777).toBe(0o600);
    // No sign-in secret is touched.
    expect((await readdir(dir)).filter((f) => f.startsWith('signin-'))).toEqual([]);

    const host = await readFile(join(dir, 'host.yaml'), 'utf8');
    expect(host.startsWith('# the host half\n')).toBe(true);
    const parsed = parse(host);
    expect(parsed.mcp).toEqual({ public: { url: URL_, clientId: NEW, port: 7465 } });
    expect(parsed.identityApp).toEqual({ clientId: SIGNIN });
    expect(parsed.oauth).toEqual({ issuer: ISSUER, clientId: SIGNIN, mode: 'direct' });
    expect(HostConfigSchema.safeParse(parsed).success).toBe(true);
    expect((await stat(join(dir, 'host.yaml'))).mode & 0o777).toBe(0o600);
    // Which file start reads is the applied format's choice: service.yaml gets the block too.
    expect(parse(await readFile(join(dir, 'service.yaml'), 'utf8')).mcp).toEqual(parsed.mcp);
    expect(t.stderr()).toContain('scripts/poc-setup.sh rerun rewrites service.yaml');

    const out = t.stdout();
    expect(out).toContain(`Saved: mcp.public (url ${URL_}, clientId ${NEW}, port 7465) in host.yaml and service.yaml.`);
    expect(out).toContain(`URL ${URL_}/mcp`);
    expect(out).toContain(`rm ${secretFile}`);
    expect(out).toContain(
      "curl -s -H 'host: factory.example.com' http://127.0.0.1:7465/.well-known/oauth-protected-resource",
    );
    expect(out).toContain('Expire user authorization tokens');
    // Nothing is restarted, and the secret, key, webhook secret and one-time code are never shown.
    expect(t.scripts).toEqual([]);
    for (const s of [SECRET, PEM, HOOK, CODE]) expect(seen()).not.toContain(s);
  });

  it('a legacy install: the block goes into service.yaml, inside this instance’s port block', async () => {
    useRealServiceCheck();
    await writeConfig(null, serviceYaml('ports:\n  api: 7471\n  mcp: 7472\n', ''));
    expect(await t.run('setup', 'remote-mcp', '--url', URL_)).toBe(2);
    expect(t.stderr()).toContain('oauth required with mcp.public');
    await writeConfig(null, serviceYaml('ports:\n  api: 7471\n  mcp: 7472\n'));
    expect(await t.run('setup', 'remote-mcp', '--url', `${URL_}/`)).toBe(0);
    expect(parse(await readFile(join(dir, 'service.yaml'), 'utf8')).mcp).toEqual({
      public: { url: URL_, clientId: NEW, port: 7475 },
    });
    expect(t.stderr()).toContain('scripts/poc-setup.sh rerun rewrites service.yaml and drops the block');

    // Without the service's config functions, nothing is written to service.yaml.
    t.deps.loadServiceConfigApi = undefined;
    expect(await t.run('setup', 'remote-mcp', '--url', URL_, '--client-id', 'Iv23liOTHER', '--replace')).toBe(2);
    expect(t.stderr()).toContain('cannot read the service config');
    expect(parse(await readFile(join(dir, 'service.yaml'), 'utf8')).mcp.public.clientId).toBe(NEW);
  });

  it('both files, and service.yaml cannot take the block: host.yaml only, and why', async () => {
    useRealServiceCheck();
    await writeConfig(hostYaml(), serviceYaml('', ''));
    const before = await readFile(join(dir, 'service.yaml'), 'utf8');
    device = 'off';
    expect(await t.run('setup', 'remote-mcp', '--url', URL_, '--client-id', NEW)).toBe(0);
    expect(parse(await readFile(join(dir, 'host.yaml'), 'utf8')).mcp.public.clientId).toBe(NEW);
    expect(await readFile(join(dir, 'service.yaml'), 'utf8')).toBe(before);
    expect(t.stdout()).toContain('in host.yaml.');
    expect(t.stderr()).toContain('service.yaml is left as it was');
    expect(t.stderr()).toContain('oauth required with mcp.public');
    expect(t.stderr()).toContain('a legacy-format one reads service.yaml');
  });

  it('checked before anything exists on GitHub: no oauth, a mode: proxy, a bad file, a bad URL, an agent, no terminal', async () => {
    await writeConfig(hostYaml('', ''), null);
    expect(await t.run('setup', 'remote-mcp', '--url', URL_)).toBe(2);
    expect(t.stderr()).toContain('oauth: required with mcp.public');
    expect(t.stderr()).toContain('nothing was created');

    await writeConfig(hostYaml('', OAUTH.replace('direct', 'proxy')), null);
    expect(await t.run('setup', 'remote-mcp', '--url', URL_)).toBe(2);
    expect(t.stderr()).toContain('oauth.mode: must be direct with mcp.public');

    await writeConfig(hostYaml('', `${OAUTH}surprise: 1\n`), null);
    expect(await t.run('setup', 'remote-mcp', '--url', URL_)).toBe(2);
    expect(t.stderr()).toContain('is not valid as the service reads it');

    await writeConfig(hostYaml(), null);
    expect(await t.run('setup', 'remote-mcp')).toBe(2);
    expect(t.stderr()).toContain('--url is needed');
    expect(await t.run('setup', 'remote-mcp', '--url', 'http://factory.example.com')).toBe(2);
    expect(t.stderr()).toContain('must be https');
    expect(await t.run('setup', 'remote-mcp', '--url', `${URL_}/mcp`)).toBe(2);
    expect(t.stderr()).toContain('an https origin only');

    t.deps.env = { ...t.deps.env, CLAUDECODE: '1' };
    expect(await t.run('setup', 'remote-mcp', '--url', URL_)).toBe(2);
    expect(t.stderr()).toContain('agent session');

    expect(opened).toEqual([]);
    expect(conversions).toEqual([]);
    expect(deviceCalls).toBe(0);
    expect(parse(await readFile(join(dir, 'host.yaml'), 'utf8')).mcp).toBeUndefined();
    expect(await readdir(dir)).not.toContain(REMOTE_DOOR_SECRET_FILE);

    const quiet = await makeTestEnv({ writeServiceConfig: false, interactive: false });
    try {
      await writeFile(join(quiet.home, '.config/asf/host.yaml'), hostYaml(), { mode: 0o600 });
      expect(await quiet.run('setup', 'remote-mcp', '--url', URL_)).toBe(2);
      expect(quiet.stderr()).toContain('needs you at a terminal');
    } finally {
      await quiet.cleanup();
    }
    const empty = await makeTestEnv({ writeServiceConfig: false });
    try {
      expect(await empty.run('setup', 'remote-mcp', '--url', URL_)).toBe(2);
      expect(empty.stderr()).toContain('run scripts/poc-setup.sh first');
    } finally {
      await empty.cleanup();
    }
  });

  it('--client-id: never the factory App, the sign-in App or one GitHub does not know', async () => {
    await writeConfig(hostYaml(), null);
    expect(await t.run('setup', 'remote-mcp', '--url', URL_, '--client-id', FACTORY)).toBe(2);
    expect(t.stderr()).toContain('mcp.public.clientId: must not be the factory App');
    expect(await t.run('setup', 'remote-mcp', '--url', URL_, '--client-id', SIGNIN)).toBe(2);
    expect(t.stderr()).toContain('mcp.public.clientId: must not be identityApp.clientId');
    expect(deviceCalls).toBe(0);
    device = 'unknown';
    expect(await t.run('setup', 'remote-mcp', '--url', URL_, '--client-id', NEW)).toBe(2);
    expect(t.stderr()).toContain(`GitHub does not know client ID ${NEW}`);
    expect(parse(await readFile(join(dir, 'host.yaml'), 'utf8')).mcp).toBeUndefined();

    // An App made by hand (spec 9.1): written, nothing on GitHub changes, no secret file.
    device = 'off';
    expect(await t.run('setup', 'remote-mcp', '--url', URL_, '--client-id', NEW)).toBe(0);
    expect(parse(await readFile(join(dir, 'host.yaml'), 'utf8')).mcp.public.clientId).toBe(NEW);
    expect(opened).toEqual([]);
    expect(conversions).toEqual([]);
    expect(await readdir(dir)).not.toContain(REMOTE_DOOR_SECRET_FILE);
    expect(t.stdout()).toContain('never save it');
  });

  it('a block already set is kept; --client-id changes its URL; another App needs --replace', async () => {
    await writeConfig(hostYaml(`${block(7465)}    origins: []\n`), null);
    const before = await readFile(join(dir, 'host.yaml'), 'utf8');
    expect(await t.run('setup', 'remote-mcp')).toBe(0);
    expect(t.stdout()).toContain(`client ID ${NEW}) is kept; nothing changed`);
    expect(await t.run('setup', 'remote-mcp', '--url', 'https://other.example.com')).toBe(1);
    expect(await t.run('setup', 'remote-mcp', '--client-id', 'Iv23liANOTHER')).toBe(1);
    expect(t.stderr()).toContain('add --replace');
    expect(await readFile(join(dir, 'host.yaml'), 'utf8')).toBe(before);
    expect(opened).toEqual([]);

    expect(await t.run('setup', 'remote-mcp', '--client-id', NEW, '--url', 'https://other.example.com')).toBe(0);
    expect(parse(await readFile(join(dir, 'host.yaml'), 'utf8')).mcp).toEqual({
      public: { url: 'https://other.example.com', clientId: NEW, port: 7465, origins: [] },
    });

    // --replace makes a new App and keeps the chosen port and origins.
    await writeConfig(hostYaml(`${block(7466, 'Iv23liOLDDOOR')}    origins: []\n`), null);
    expect(await t.run('setup', 'remote-mcp', '--replace')).toBe(0);
    expect(conversions).toEqual([CODE]);
    expect(t.stdout()).toContain("the old App's tokens (client ID Iv23liOLDDOOR)");
    expect(parse(await readFile(join(dir, 'host.yaml'), 'utf8')).mcp).toEqual({
      public: { url: URL_, clientId: NEW, port: 7466, origins: [] },
    });
  });

  it('--client-id with device flow on is refused: a device-flow token needs no client secret', async () => {
    await writeConfig(hostYaml(), null);
    device = 'on';
    expect(await t.run('setup', 'remote-mcp', '--url', URL_, '--client-id', NEW)).toBe(2);
    expect(t.stderr()).toContain('device flow is on');
    expect(t.stderr()).toContain('nothing was written');
    expect(deviceCalls).toBe(1);
    expect(parse(await readFile(join(dir, 'host.yaml'), 'utf8')).mcp).toBeUndefined();
  });

  it('an App GitHub made on another account is refused before its secret is kept', async () => {
    await writeConfig(hostYaml(), null);
    convOwner = { id: 999, login: 'someone-else' };
    expect(await t.run('setup', 'remote-mcp', '--url', URL_)).toBe(2);
    expect(conversions).toEqual([CODE]);
    expect(t.stderr()).toContain('is on another GitHub account (someone-else)');
    expect(await readdir(dir)).not.toContain(REMOTE_DOOR_SECRET_FILE);
    expect(parse(await readFile(join(dir, 'host.yaml'), 'utf8')).mcp).toBeUndefined();
    for (const s of [SECRET, PEM, HOOK, CODE]) expect(seen()).not.toContain(s);

    // An App with a permission is refused the same way; metadata:read alone is not a permission here.
    convOwner = { id: 4242, login: 'octo' };
    convPermissions = { contents: 'read' };
    expect(await t.run('setup', 'remote-mcp', '--url', URL_)).toBe(2);
    expect(t.stderr()).toContain('has permissions');
    expect(await readdir(dir)).not.toContain(REMOTE_DOOR_SECRET_FILE);
    expect(parse(await readFile(join(dir, 'host.yaml'), 'utf8')).mcp).toBeUndefined();
    convPermissions = { metadata: 'read' };
    expect(await t.run('setup', 'remote-mcp', '--url', URL_)).toBe(0);
    expect(parse(await readFile(join(dir, 'host.yaml'), 'utf8')).mcp.public.clientId).toBe(NEW);
  });

  it('--replace overwrites a secret file left behind (still 0600); a change made during the wait is kept', async () => {
    await writeConfig(hostYaml(block(7465, 'Iv23liOLDDOOR')), null);
    await writeFile(join(dir, REMOTE_DOOR_SECRET_FILE), 'made-up-old-secret', { mode: 0o600 });
    duringWait = async () => {
      const p = join(dir, 'host.yaml');
      await writeFile(
        p,
        `${await readFile(p, 'utf8')}# added while the browser was on GitHub
`,
        { mode: 0o600 },
      );
    };
    expect(await t.run('setup', 'remote-mcp', '--replace')).toBe(0);
    const secretFile = join(dir, REMOTE_DOOR_SECRET_FILE);
    expect(await readFile(secretFile, 'utf8')).toBe(SECRET);
    expect((await stat(secretFile)).mode & 0o777).toBe(0o600);
    const host = await readFile(join(dir, 'host.yaml'), 'utf8');
    expect(host).toContain('# added while the browser was on GitHub');
    expect(parse(host).mcp.public.clientId).toBe(NEW);
  });

  it('a YAML alias is not valid YAML: refused, not a crash', async () => {
    await writeConfig(hostYaml('x-a: &a 1\nx-b: *a\n'), null);
    expect(await t.run('setup', 'remote-mcp', '--url', URL_)).toBe(2);
    expect(t.stderr()).toContain('not valid YAML');
    expect(opened).toEqual([]);
  });

  it('two files with different ports: both are printed', async () => {
    useRealServiceCheck();
    await writeConfig(hostYaml(block(7466)), serviceYaml());
    expect(await t.run('setup', 'remote-mcp', '--client-id', NEW)).toBe(0);
    expect(parse(await readFile(join(dir, 'host.yaml'), 'utf8')).mcp.public.port).toBe(7466);
    expect(parse(await readFile(join(dir, 'service.yaml'), 'utf8')).mcp.public.port).toBe(7465);
    expect(t.stdout()).toContain('in host.yaml (port 7466) and service.yaml (port 7465).');
    expect(t.stderr()).toContain('The two files hold different ports');
  });
});

describe('remote MCP door P5: factory doctor', () => {
  it('no block: no remote-mcp row at all', async () => {
    await writeConfig(hostYaml(), null);
    const from = t.stdout().length;
    await t.run('doctor', '--offline', '--json');
    expect(rowsOf(from).filter((r) => r.check.startsWith('remote-mcp'))).toEqual([]);
  });

  it('all well: the block, the listener for the public Host, the App known with device flow off', async () => {
    const l = await fakeListener(() => ({ status: 200, body: metadata(`${URL_}/mcp`) }));
    await writeConfig(hostYaml(block(l.port)), null);
    device = 'off';
    const from = t.stdout().length;
    await t.run('doctor', '--json');
    const rows = rowsOf(from).filter((r) => r.check.startsWith('remote-mcp'));
    expect(rows.map((r) => [r.check, r.status])).toEqual([
      ['remote-mcp.block', 'ok'],
      ['remote-mcp.listener', 'ok'],
      ['remote-mcp.app', 'ok'],
      ['remote-mcp.github-app', 'look'],
      ['remote-mcp.tunnel', 'look'],
    ]);
    expect(rows[0]?.detail).toBe(`url ${URL_}, client ID ${NEW}, port ${l.port} (host.yaml)`);
    // The guard refuses a loopback Host: the probe names the public one, and only on loopback.
    expect(l.hosts).toEqual(['factory.example.com']);
  });

  it('problems: another listener on the port, a secret left too open, an App GitHub does not know', async () => {
    const l = await fakeListener(() => ({ status: 200, body: metadata('https://elsewhere.example.com/mcp') }));
    await writeConfig(hostYaml(block(l.port)), null);
    await writeFile(join(dir, REMOTE_DOOR_SECRET_FILE), SECRET, { mode: 0o600 });
    await chmod(join(dir, REMOTE_DOOR_SECRET_FILE), 0o644);
    device = 'unknown';
    const from = t.stdout().length;
    expect(await t.run('doctor', '--json')).toBe(1);
    const by = Object.fromEntries(rowsOf(from).map((r) => [r.check, r]));
    expect(by['remote-mcp.listener']?.status).toBe('problem');
    expect(by['remote-mcp.listener']?.detail).toContain(`a resource that is not ${URL_}/mcp`);
    expect(by['remote-mcp.app']?.status).toBe('problem');
    expect(by['remote-mcp.secret-file']?.status).toBe('problem');
    expect(by['remote-mcp.secret-file']?.detail).toContain('is 644');
    expect(seen()).not.toContain(SECRET);
  });

  it('nothing listening is a warning; a secret file left behind is a warning; --offline asks nobody', async () => {
    const port = await closedPort();
    await writeConfig(hostYaml(block(port)), null);
    await writeFile(join(dir, REMOTE_DOOR_SECRET_FILE), SECRET, { mode: 0o600 });
    const from = t.stdout().length;
    await t.run('doctor', '--offline', '--json');
    const by = Object.fromEntries(rowsOf(from).map((r) => [r.check, r]));
    expect(by['remote-mcp.listener']?.status).toBe('warn');
    expect(by['remote-mcp.listener']?.detail).toContain(`nothing listens on 127.0.0.1:${port}`);
    expect(by['remote-mcp.app']?.status).toBe('unknown');
    expect(by['remote-mcp.secret-file']?.status).toBe('warn');
    expect(by['remote-mcp.secret-file']?.detail).toContain(`rm ${join(dir, REMOTE_DOOR_SECRET_FILE)}`);
    expect(deviceCalls).toBe(0);
    expect(seen()).not.toContain(SECRET);
  });

  it('the block in service.yaml only: checked and probed there, with a warning about the two files', async () => {
    useRealServiceCheck();
    const l = await fakeListener(() => ({ status: 200, body: metadata(`${URL_}/mcp`) }));
    // This instance's port block holds the listener's port.
    await writeConfig(hostYaml(), serviceYaml(`ports:\n  api: ${l.port - 4}\n  mcp: ${l.port - 3}\n${block(l.port)}`));
    const from = t.stdout().length;
    await t.run('doctor', '--offline', '--json');
    const by = Object.fromEntries(rowsOf(from).map((r) => [r.check, r]));
    expect(by['remote-mcp.block']?.status).toBe('ok');
    expect(by['remote-mcp.block']?.detail).toContain('(service.yaml)');
    expect(by['remote-mcp.listener']?.status).toBe('ok');
    expect(l.hosts).toEqual(['factory.example.com']);
    expect(by['remote-mcp.config-agree']?.status).toBe('warn');
    expect(by['remote-mcp.config-agree']?.detail).toContain('only service.yaml has the mcp.public block');
  });

  it('device flow on is a problem', async () => {
    const port = await closedPort();
    await writeConfig(hostYaml(block(port)), null);
    device = 'on';
    const from = t.stdout().length;
    expect(await t.run('doctor', '--json')).toBe(1);
    const by = Object.fromEntries(rowsOf(from).map((r) => [r.check, r]));
    expect(by['remote-mcp.app']?.status).toBe('problem');
    expect(by['remote-mcp.app']?.detail).toContain('device flow is on');
  });

  it('a YAML alias beside the block is a problem row, not a crash', async () => {
    const port = await closedPort();
    await writeConfig(hostYaml(`${block(port)}x-a: &a 1\nx-b: *a\n`), null);
    const from = t.stdout().length;
    expect(await t.run('doctor', '--offline', '--json')).toBe(1);
    const by = Object.fromEntries(rowsOf(from).map((r) => [r.check, r]));
    expect(by['remote-mcp.block']?.status).toBe('problem');
    expect(by['remote-mcp.block']?.detail).toContain('not valid YAML');
  });

  it('a block the service would refuse is a problem, and the listener is not probed', async () => {
    const l = await fakeListener(() => ({ status: 200, body: metadata(`${URL_}/mcp`) }));
    await writeConfig(hostYaml(block(l.port, SIGNIN)), null);
    const from = t.stdout().length;
    expect(await t.run('doctor', '--offline', '--json')).toBe(1);
    const by = Object.fromEntries(rowsOf(from).map((r) => [r.check, r]));
    expect(by['remote-mcp.block']?.status).toBe('problem');
    expect(by['remote-mcp.block']?.detail).toContain('mcp.public.clientId: must not be identityApp.clientId');
    expect(by['remote-mcp.listener']).toBeUndefined();
    expect(l.hosts).toEqual([]);
  });
});

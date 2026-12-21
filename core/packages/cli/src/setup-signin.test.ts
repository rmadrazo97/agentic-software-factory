// Sign-in plan item 25: `factory setup signin` (the sign-in App from a manifest) and `factory
// doctor`, in a temp home. The browser is a fake that follows the local page to a made-up GitHub
// redirect; GitHub's two endpoints are a fake `fetch`. Nothing reaches GitHub.
import { chmod, mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { request } from 'node:http';
import { join } from 'node:path';
import { HostConfigSchema } from '@asf/api';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import {
  CONSOLE_CALLBACK_PATH,
  LOOPBACK_CALLBACKS,
  SIGNIN_SECRET_APP_FILE,
  SIGNIN_SECRET_FILE,
} from './commands/signin-app.js';
import { makeTestEnv, type TestEnv } from './testing/env.js';

const FACTORY = 'Iv1.factoryapp000000';
const OLD = 'Iv23liOLDSIGNIN';
const NEW = 'Iv23liNEWSIGNIN';
const SECRET = 'made-up-client-secret-0123456789';
const PEM = '-----BEGIN MADE UP KEY-----';
const CODE = 'manifestcode123';
const LIVE_SECRET = 'the-live-apps-secret-9876543210';

let t: TestEnv;
let dir: string;
let device: 'on' | 'off' | 'unknown';
let deviceCalls: number;
let conversions: string[];
let opened: string[];
let browser: 'follow' | 'wrong-state' | 'none';
let conversionStatus: number;
let rebind: number | null;
let manifest: Record<string, unknown> | null;
let formAction: string | null;

function hostYaml(extra = ''): string {
  return (
    `# the host half\ncontrolRepo: octo/factory-control\nowner:\n  login: octo\n  id: 4242\n` +
    `githubApp:\n  appId: 12\n  clientId: ${FACTORY}\n` +
    `postgres:\n  url: postgresql://asf@localhost/asf?host=/home/octo/pg\n` +
    `vm:\n  sshTarget: asf-ctl@lima-asf\n  sshKeyPath: /home/octo/.lima/_config/user\n` +
    `harnessBinaryPath: /opt/asf/harness/claude\n` +
    `secrets:\n  GITHUB_APP_PRIVATE_KEY:\n    file: /home/octo/.config/asf/fake-app.pem\n    use: github-app\n` +
    `  ASF_API_TOKEN:\n    file: /home/octo/.config/asf/fake-cli-token\n    use: door-cli\n${extra}`
  );
}

function serviceYaml(extra = ''): string {
  return `githubApp:\n  appId: 12\n  clientId: ${FACTORY}\n  privateKeyPath: /nowhere/key.pem\nports:\n  api: 1\n  mcp: 2\n${extra}`;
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

/** Everything the person saw. */
function seen(): string {
  return `${t.stdout()}\n${t.stderr()}`;
}

beforeEach(async () => {
  t = await makeTestEnv({ writeServiceConfig: false });
  dir = join(t.home, '.config/asf');
  device = 'off';
  deviceCalls = 0;
  conversions = [];
  opened = [];
  browser = 'follow';
  conversionStatus = 201;
  rebind = null;
  manifest = null;
  formAction = null;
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
      if (conversionStatus !== 201) return new Response('{"message":"Gone"}', { status: conversionStatus });
      return new Response(
        JSON.stringify({
          id: 99,
          slug: 'factory-signin-octo',
          client_id: NEW,
          client_secret: SECRET,
          pem: PEM,
          webhook_secret: 'made-up-hook-secret',
          html_url: 'https://github.com/apps/factory-signin-octo',
        }),
        { status: 201 },
      );
    }
    throw new Error(`unexpected fetch ${url}`);
  }) as typeof fetch;
  // The fake browser: loads the local page, reads the form, and comes back as GitHub would.
  t.deps.openUrl = async (url) => {
    opened.push(url);
    if (!url.endsWith('/start') || browser === 'none') return true;
    const html = await (await fetch(url)).text();
    formAction = unescapeHtml(/action="([^"]+)"/.exec(html)?.[1] ?? '');
    manifest = JSON.parse(unescapeHtml(/name="manifest" value="([^"]+)"/.exec(html)?.[1] ?? '{}'));
    const state = new URL(formAction).searchParams.get('state') ?? '';
    const back = new URL(String(manifest?.redirect_url));
    back.searchParams.set('code', CODE);
    // DNS rebinding: a page on another name that resolves to 127.0.0.1 is refused.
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
    if (browser === 'wrong-state') {
      // A stray answer with another state is refused and ignored; the real one still finishes.
      back.searchParams.set('state', 'f'.repeat(32));
      expect((await fetch(back)).status).toBe(400);
    }
    back.searchParams.set('state', state);
    await fetch(back);
    return true;
  };
});
afterEach(async () => {
  await t.cleanup();
});

describe('sign-in item 25: factory setup signin', () => {
  it('one click: the manifest, the secret file (0600) and the client ID once device flow is on', async () => {
    await writeConfig(hostYaml(), serviceYaml());
    t.answers.push(''); // "press Enter" after ticking
    const ticked = t.deps.io.prompt;
    t.deps.io.prompt = async (q) => {
      device = 'on';
      return ticked(q);
    };
    expect(await t.run('setup', 'signin', '--url', 'https://factory.example.com')).toBe(0);

    expect(formAction).toMatch(/^https:\/\/github\.com\/settings\/apps\/new\?state=[0-9a-f]{32}$/);
    expect(manifest).toMatchObject({
      name: 'factory-signin-octo',
      url: 'https://github.com/octo',
      public: true,
      default_permissions: {},
      default_events: [],
      request_oauth_on_install: false,
      callback_urls: [...LOOPBACK_CALLBACKS, `https://factory.example.com${CONSOLE_CALLBACK_PATH}`],
    });
    expect(String(manifest?.redirect_url)).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/done$/);
    expect(conversions).toEqual([CODE]);

    const secretFile = join(dir, SIGNIN_SECRET_FILE);
    // Exact bytes, no newline; the client ID it belongs to beside it; no pending file left.
    expect(await readFile(secretFile, 'utf8')).toBe(SECRET);
    expect((await stat(secretFile)).mode & 0o777).toBe(0o600);
    expect(await readFile(join(dir, SIGNIN_SECRET_APP_FILE), 'utf8')).toBe(`${NEW}\n`);
    expect((await readdir(dir)).filter((f) => f.includes('pending'))).toEqual([]);
    expect(rebind).toBe(421);
    const host = await readFile(join(dir, 'host.yaml'), 'utf8');
    expect(host.startsWith('# the host half\n')).toBe(true);
    expect(parse(host).identityApp).toEqual({ clientId: NEW, kind: 'github-app' });
    expect(HostConfigSchema.safeParse(parse(host)).success).toBe(true);
    expect(parse(await readFile(join(dir, 'service.yaml'), 'utf8')).identityApp).toEqual({
      clientId: NEW,
      kind: 'github-app',
    });
    expect((await stat(join(dir, 'host.yaml'))).mode & 0o777).toBe(0o600);

    // The App's page is opened for the device-flow tick; the callbacks are listed.
    expect(opened.at(-1)).toBe('https://github.com/settings/apps/factory-signin-octo');
    expect(t.stdout()).toContain('Enable Device Flow');
    expect(t.stdout()).toContain(`http://127.0.0.1${CONSOLE_CALLBACK_PATH}  (the console on this computer, any port)`);
    expect(t.stdout()).toContain('access.fromGitHub: true');
    // Neither the secret, the private key nor the one-time code is ever shown.
    expect(seen()).not.toContain(SECRET);
    expect(seen()).not.toContain(PEM);
    expect(seen()).not.toContain(CODE);
    expect(seen()).not.toContain('made-up-hook-secret');
  });

  it('an organisation’s App is made on the organisation’s page', async () => {
    await writeConfig(hostYaml('organisation: octo-org\n').replace('octo/factory-control', 'octo-org/control'), null);
    device = 'on';
    expect(await t.run('setup', 'signin', '--name', 'my-signin', '--private')).toBe(0);
    expect(formAction).toMatch(/^https:\/\/github\.com\/organizations\/octo-org\/settings\/apps\/new\?state=/);
    expect(manifest).toMatchObject({ name: 'my-signin', public: false, url: 'https://github.com/octo-org' });
    expect(opened.at(-1)).toBe('https://github.com/organizations/octo-org/settings/apps/factory-signin-octo');
  });

  it('a sign-in App already set is adopted: its secret pasted hidden, nothing on GitHub or in config changes', async () => {
    await writeConfig(
      hostYaml(`identityApp:\n  clientId: ${OLD}\n`),
      serviceYaml(`identityApp:\n  clientId: ${OLD}\n`),
    );
    const before = await readFile(join(dir, 'host.yaml'), 'utf8');
    device = 'on';
    const asked: string[] = [];
    t.deps.io.promptSecret = async (q) => {
      asked.push(q);
      return `${LIVE_SECRET}\n`;
    };
    expect(await t.run('setup', 'signin', '--url', 'https://factory.example.com')).toBe(0);
    expect(asked).toHaveLength(1);
    expect(opened).toEqual([]);
    expect(conversions).toEqual([]);
    expect(await readFile(join(dir, 'host.yaml'), 'utf8')).toBe(before);
    expect(await readFile(join(dir, SIGNIN_SECRET_FILE), 'utf8')).toBe(LIVE_SECRET);
    expect(await readFile(join(dir, SIGNIN_SECRET_APP_FILE), 'utf8')).toBe(`${OLD}\n`);
    expect(t.stdout()).toContain(`  http://127.0.0.1${CONSOLE_CALLBACK_PATH}`);
    expect(t.stdout()).toContain(`  https://factory.example.com${CONSOLE_CALLBACK_PATH}`);
    expect(seen()).not.toContain(LIVE_SECRET);

    // Run again: the secret is saved for this App, so nothing is asked.
    expect(await t.run('setup', 'signin')).toBe(0);
    expect(asked).toHaveLength(1);
    expect(t.stdout()).toContain('already saved');

    // A terminal that cannot hide input is never asked for a secret.
    await writeFile(join(dir, SIGNIN_SECRET_APP_FILE), `${NEW}\n`, { mode: 0o600 });
    t.deps.io.promptSecret = undefined;
    expect(await t.run('setup', 'signin')).toBe(2);
    expect(t.stderr()).toContain('cannot hide what you type');
    // --client-id for another App without --replace is refused.
    expect(await t.run('setup', 'signin', '--client-id', NEW)).toBe(1);
    expect(t.stderr()).toContain('add --replace');
  });

  it('refused inside an agent session, before anything is read or opened', async () => {
    await writeConfig(hostYaml(), null);
    t.deps.env = { ...t.deps.env, CLAUDECODE: '1' };
    expect(await t.run('setup', 'signin', '--client-id', NEW)).toBe(2);
    expect(t.stderr()).toContain('agent session');
    expect(deviceCalls).toBe(0);
    expect(opened).toEqual([]);
  });

  it('GitHub refuses the conversion: nothing is saved', async () => {
    await writeConfig(hostYaml(), null);
    conversionStatus = 422;
    expect(await t.run('setup', 'signin')).toBe(2);
    expect(t.stderr()).toContain('GitHub refused to finish the App (HTTP 422)');
    expect((await readdir(dir)).filter((f) => f.startsWith('signin-'))).toEqual([]);
  });

  it('--replace moves the MCP door’s GitHub client with it, and nothing else', async () => {
    const oauth = `oauth:\n  issuer: https://github.com/login/oauth\n  clientId: ${OLD}\n`;
    await writeConfig(
      hostYaml(`identityApp:\n  clientId: ${OLD}\n${oauth}`),
      serviceYaml(`identityApp:\n  clientId: ${OLD}\n`),
    );
    // scripts/poc-setup.sh's state: it renders identityApp and oauth from it on every run.
    await mkdir(join(dir, 'setup'), { mode: 0o700 });
    for (const [k, v] of [
      ['identity-client-id', OLD],
      ['identity-client-kind', 'github-app'],
      ['oauth-client-id', OLD],
      ['owner-login', 'octo'],
    ]) {
      await writeFile(join(dir, 'setup', k as string), `${v}\n`, { mode: 0o600 });
    }
    device = 'on';
    expect(await t.run('setup', 'signin', '--replace')).toBe(0);
    const state = async (k: string) => readFile(join(dir, 'setup', k), 'utf8');
    expect(await state('identity-client-id')).toBe(`${NEW}\n`);
    expect(await state('identity-client-kind')).toBe('github-app\n');
    expect(await state('oauth-client-id')).toBe(`${NEW}\n`);
    expect(await state('owner-login')).toBe('octo\n');
    const host = parse(await readFile(join(dir, 'host.yaml'), 'utf8'));
    expect(host.identityApp.clientId).toBe(NEW);
    expect(host.oauth).toEqual({ issuer: 'https://github.com/login/oauth', clientId: NEW });
    expect(host.githubApp).toEqual({ appId: 12, clientId: FACTORY });
    expect(parse(await readFile(join(dir, 'service.yaml'), 'utf8')).identityApp.clientId).toBe(NEW);
  });

  it('device flow never ticked: the new secret waits beside the live one, and --client-id finishes later', async () => {
    await writeConfig(hostYaml(`identityApp:\n  clientId: ${OLD}\n`), null);
    await writeFile(join(dir, SIGNIN_SECRET_FILE), LIVE_SECRET, { mode: 0o600 });
    await writeFile(join(dir, SIGNIN_SECRET_APP_FILE), `${OLD}\n`, { mode: 0o600 });
    t.answers.push('q');
    expect(await t.run('setup', 'signin', '--replace')).toBe(1);
    expect(t.stderr()).toContain(`factory setup signin --client-id ${NEW} --replace`);
    expect(parse(await readFile(join(dir, 'host.yaml'), 'utf8')).identityApp.clientId).toBe(OLD);
    // The live pair is untouched; the new App's secret is pending.
    expect(await readFile(join(dir, SIGNIN_SECRET_FILE), 'utf8')).toBe(LIVE_SECRET);
    expect(await readFile(join(dir, SIGNIN_SECRET_APP_FILE), 'utf8')).toBe(`${OLD}\n`);
    expect(await readFile(join(dir, `${SIGNIN_SECRET_FILE}.pending-${NEW}`), 'utf8')).toBe(SECRET);

    expect(await t.run('setup', 'signin', '--client-id', NEW, '--replace')).toBe(1);
    expect(t.stderr()).toContain('device flow is off');
    device = 'on';
    expect(await t.run('setup', 'signin', '--client-id', NEW, '--replace')).toBe(0);
    expect(parse(await readFile(join(dir, 'host.yaml'), 'utf8')).identityApp.clientId).toBe(NEW);
    expect(await readFile(join(dir, SIGNIN_SECRET_FILE), 'utf8')).toBe(SECRET);
    expect(await readFile(join(dir, SIGNIN_SECRET_APP_FILE), 'utf8')).toBe(`${NEW}\n`);
    await expect(stat(join(dir, `${SIGNIN_SECRET_FILE}.pending-${NEW}`))).rejects.toThrow();
  });

  it('an answer with another state is refused and ignored; the real one still finishes', async () => {
    await writeConfig(hostYaml(), null);
    browser = 'wrong-state';
    device = 'on';
    expect(await t.run('setup', 'signin')).toBe(0);
    expect(conversions).toEqual([CODE]);
    expect(parse(await readFile(join(dir, 'host.yaml'), 'utf8')).identityApp.clientId).toBe(NEW);
  });

  it('refuses the factory App’s client ID, plain http, too many URLs, no terminal and no config', async () => {
    await writeConfig(hostYaml(), null);
    expect(await t.run('setup', 'signin', '--client-id', FACTORY)).toBe(2);
    expect(t.stderr()).toContain('factory App’s client ID');
    expect(await t.run('setup', 'signin', '--url', 'http://factory.example.com')).toBe(2);
    expect(t.stderr()).toContain('must be https');
    expect(await t.run('setup', 'signin', '--url', 'https://factory.example.com/path')).toBe(2);
    const many = Array.from({ length: 8 }, (_, i) => ['--url', `https://f${i}.example.com`]).flat();
    expect(await t.run('setup', 'signin', ...many)).toBe(2);
    expect(t.stderr()).toContain('at most 10 callback URLs');
    expect(opened).toEqual([]);
    expect(deviceCalls).toBe(0);

    const quiet = await makeTestEnv({ writeServiceConfig: false, interactive: false });
    try {
      await writeFile(join(quiet.home, '.config/asf/host.yaml'), hostYaml(), { mode: 0o600 });
      expect(await quiet.run('setup', 'signin')).toBe(2);
      expect(quiet.stderr()).toContain('needs you at a terminal');
    } finally {
      await quiet.cleanup();
    }
    const empty = await makeTestEnv({ writeServiceConfig: false });
    try {
      expect(await empty.run('setup', 'signin')).toBe(2);
      expect(empty.stderr()).toContain('run scripts/poc-setup.sh first');
    } finally {
      await empty.cleanup();
    }
  });
});

describe('sign-in item 25: factory doctor', () => {
  it('all well: client ID, secret file 0600 (not read), device flow on, callbacks to look at', async () => {
    await writeConfig(hostYaml(`identityApp:\n  clientId: ${NEW}\n`), null);
    await writeFile(join(dir, SIGNIN_SECRET_FILE), SECRET, { mode: 0o600 });
    await writeFile(join(dir, SIGNIN_SECRET_APP_FILE), `${NEW}\n`, { mode: 0o600 });
    device = 'on';
    expect(await t.run('doctor')).toBe(0);
    expect(t.stdout()).toMatch(/signin\.secret-app\s+ok/);
    const out = t.stdout();
    expect(out).toMatch(/signin\.client\s+ok\s+client ID Iv23liNEWSIGNIN \(github-app, host\.yaml\)/);
    expect(out).toMatch(/signin\.secret-file\s+ok\s+.*0600 and yours \(not read\)/);
    expect(out).toMatch(/signin\.device-flow\s+ok/);
    expect(out).toMatch(/signin\.callbacks\s+look\s+.*wildcard matching off/);
    expect(out).not.toContain(SECRET);
  });

  it('problems: device flow off, secret file too open, the factory App’s ID; exit 1', async () => {
    await writeConfig(hostYaml(), serviceYaml(`identityApp:\n  clientId: ${FACTORY}\n`));
    await writeFile(join(dir, SIGNIN_SECRET_FILE), `${SECRET}\n`, { mode: 0o600 });
    await chmod(join(dir, SIGNIN_SECRET_FILE), 0o644);
    expect(await t.run('doctor', '--json')).toBe(1);
    const rows = (JSON.parse(t.stdout()) as { rows: { check: string; status: string; detail: string }[] }).rows;
    expect(rows.map((r) => [r.check, r.status])).toEqual([
      ['signin.client', 'ok'],
      ['signin.not-factory-app', 'problem'],
      ['signin.secret-file', 'problem'],
      ['signin.device-flow', 'problem'],
      ['signin.callbacks', 'look'],
    ]);
    expect(rows[2]?.detail).toContain('is 644, must be 600');
    expect(rows[3]?.detail).toContain('Enable Device Flow');
  });

  it('no sign-in App yet: a problem; the missing secret file is a warning; --offline asks nobody', async () => {
    await writeConfig(hostYaml(), null);
    expect(await t.run('doctor', '--offline')).toBe(1);
    expect(t.stdout()).toMatch(/signin\.client\s+problem\s+no identityApp\.clientId: run factory setup signin/);
    expect(t.stdout()).toMatch(/signin\.secret-file\s+warn/);
    expect(deviceCalls).toBe(0);
  });

  it('a secret for another App, files that disagree, and an unreadable config are rows, not crashes', async () => {
    await writeConfig(
      hostYaml(`identityApp:\n  clientId: ${OLD}\n`),
      serviceYaml(`identityApp:\n  clientId: ${NEW}\n`),
    );
    await writeFile(join(dir, SIGNIN_SECRET_FILE), SECRET, { mode: 0o600 });
    await writeFile(join(dir, SIGNIN_SECRET_APP_FILE), `${OLD}\n`, { mode: 0o600 });
    expect(await t.run('doctor', '--offline', '--json')).toBe(1);
    const rows = (JSON.parse(t.stdout()) as { rows: { check: string; status: string; detail: string }[] }).rows;
    const by = Object.fromEntries(rows.map((r) => [r.check, r]));
    expect(by['signin.client']?.detail).toContain(`client ID ${NEW} (github-app, service.yaml)`);
    expect(by['signin.config-agree']?.status).toBe('problem');
    expect(by['signin.secret-app']?.status).toBe('problem');
    expect(by['signin.secret-app']?.detail).toContain(`the secret is for client ID ${OLD}`);

    await chmod(join(dir, 'service.yaml'), 0o644);
    const before = t.stdout().length;
    expect(await t.run('doctor', '--offline', '--json')).toBe(1);
    const again = JSON.parse(t.stdout().slice(before)) as { rows: { check: string; status: string }[] };
    expect(again.rows.map((r) => [r.check, r.status])).toEqual([['config', 'problem']]);
  });
});

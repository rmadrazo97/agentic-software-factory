// Console reviews RV-8: `factory setup review` (the review App from a manifest, `reviewApp` in the
// host file, its client secret to a 0600 file for the console) and the six `review.*` rows of
// `factory doctor`, in a temp home. The browser is a fake that follows the local page to a made-up
// GitHub redirect; GitHub's two endpoints are a fake `fetch`. Nothing reaches GitHub.
import { chmod, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { request } from 'node:http';
import { join } from 'node:path';
import { HostConfigSchema } from '@asf/api';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { REVIEW_LOOPBACK_CALLBACK, REVIEW_SECRET_APP_FILE, REVIEW_SECRET_FILE } from './commands/setup-review.js';
import { realDeps } from './real-deps.js';
import { makeTestEnv, type TestEnv } from './testing/env.js';

const FACTORY = 'Iv1.factoryapp000000';
const SIGNIN = 'Iv23liSIGNIN';
const NEW = 'Iv23liREVIEWAPP';
const OLD = 'Iv23liOLDREVIEW';
const SECRET = 'made-up-review-secret-0123456789';
const PEM = '-----BEGIN MADE UP KEY-----';
const HOOK = 'made-up-hook-secret';
const CODE = 'manifestcode789';
const URL_ = 'https://console.example.com';
const ISSUER = 'https://github.com/login/oauth';
const SLUG = 'factory-reviews-octo-org';

let t: TestEnv;
let dir: string;
let device: 'on' | 'off' | 'unknown' | 'down';
let deviceCalls: number;
let conversions: string[];
let opened: string[];
let rebind: number | null;
let manifest: Record<string, unknown> | null;
let formAction: string | null;
let convOwner: { id: number; login: string } | undefined;
let convPermissions: Record<string, string> | undefined;

const OAUTH = `oauth:\n  issuer: ${ISSUER}\n  clientId: ${SIGNIN}\n  mode: direct\n`;

function hostYaml(extra = ''): string {
  return (
    `# the host half\ncontrolRepo: octo-org/factory-control\norganisation: octo-org\nowner:\n  login: octo\n  id: 4242\n` +
    `githubApp:\n  appId: 12\n  clientId: ${FACTORY}\n` +
    `identityApp:\n  clientId: ${SIGNIN}\n${OAUTH}` +
    `postgres:\n  url: postgresql://asf@localhost/asf?host=/home/octo/pg\n` +
    `vm:\n  sshTarget: asf-ctl@lima-asf\n  sshKeyPath: /home/octo/.lima/_config/user\n` +
    `harnessBinaryPath: /opt/asf/harness/claude\n` +
    `secrets:\n  GITHUB_APP_PRIVATE_KEY:\n    file: /home/octo/.config/asf/fake-app.pem\n    use: github-app\n` +
    `  ASF_API_TOKEN:\n    file: /home/octo/.config/asf/fake-cli-token\n    use: door-cli\n${extra}`
  );
}

/** A `service.yaml` the service would start on (a legacy install). */
function serviceYaml(extra = ''): string {
  return (
    `controlRepo: octo/my-app\nowner:\n  login: octo\n  id: 4242\n` +
    `githubApp:\n  appId: 12\n  clientId: ${FACTORY}\n  privateKeyPath: /home/octo/.config/asf/app.pem\n` +
    `identityApp:\n  clientId: ${SIGNIN}\n${OAUTH}` +
    `postgres:\n  url: postgresql://asf@localhost/asf?host=/home/octo/.local/state/asf/pg\n` +
    `vm:\n  sshTarget: asf-ctl@lima-asf\n  sshKeyPath: /home/octo/.lima/_config/user\n` +
    `harnessBinaryPath: /opt/asf/harness/2.1.7/claude\n${extra}`
  );
}

const reviewBlock = (id: string, slug = 'factory-reviews-old') => `reviewApp:\n  clientId: ${id}\n  slug: ${slug}\n`;

async function writeConfig(host: string | null, service: string | null): Promise<void> {
  if (host !== null) await writeFile(join(dir, 'host.yaml'), host, { mode: 0o600 });
  if (service !== null) await writeFile(join(dir, 'service.yaml'), service, { mode: 0o600 });
}

async function writeSecret(clientId: string | null, mode = 0o600): Promise<void> {
  await writeFile(join(dir, REVIEW_SECRET_FILE), 'a-saved-review-secret-00000000', { mode });
  await chmod(join(dir, REVIEW_SECRET_FILE), mode);
  if (clientId !== null) await writeFile(join(dir, REVIEW_SECRET_APP_FILE), `${clientId}\n`, { mode: 0o600 });
}

function unescapeHtml(s: string): string {
  return s
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

function useRealServiceCheck(): void {
  const real = realDeps().loadServiceConfigApi;
  if (!real) throw new Error('realDeps has no loadServiceConfigApi');
  t.deps.loadServiceConfigApi = real;
}

function seen(): string {
  return `${t.stdout()}\n${t.stderr()}`;
}

type Row = { check: string; status: string; detail: string };

async function reviewRows(...args: string[]): Promise<{ code: number; rows: Row[] }> {
  const from = t.stdout().length;
  const code = await t.run('doctor', '--json', ...args);
  const rows = (JSON.parse(t.stdout().slice(from)) as { rows: Row[] }).rows;
  return { code, rows: rows.filter((r) => r.check.startsWith('review.')) };
}

async function noReviewFiles(): Promise<void> {
  expect((await readdir(dir)).filter((f) => f.startsWith('review-'))).toEqual([]);
}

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
  convOwner = { id: 777, login: 'octo-org' };
  convPermissions = { pull_requests: 'write', metadata: 'read' };
  t.deps.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url === 'https://github.com/login/device/code') {
      deviceCalls += 1;
      expect(String(init?.body)).toMatch(/^client_id=[A-Za-z0-9.]+$/);
      if (device === 'down') throw new Error('github.com cannot be reached');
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
          id: 303,
          slug: SLUG,
          client_id: NEW,
          client_secret: SECRET,
          pem: PEM,
          webhook_secret: HOOK,
          html_url: `https://github.com/apps/${SLUG}`,
          owner: convOwner,
          permissions: convPermissions,
        }),
        { status: 201 },
      );
    }
    throw new Error(`unexpected fetch ${url}`);
  }) as typeof fetch;
  // The fake browser: loads the local page, reads the form, and comes back as GitHub would.
  t.deps.openUrl = async (url) => {
    opened.push(url);
    if (!url.endsWith('/start')) return true;
    const html = await (await fetch(url)).text();
    formAction = unescapeHtml(/action="([^"]+)"/.exec(html)?.[1] ?? '');
    manifest = JSON.parse(unescapeHtml(/name="manifest" value="([^"]+)"/.exec(html)?.[1] ?? '{}'));
    const state = new URL(formAction).searchParams.get('state') ?? '';
    const back = new URL(String(manifest?.redirect_url));
    back.searchParams.set('code', CODE);
    // A request for another Host (DNS rebinding) is refused and does not end the setup.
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
    await fetch(back);
    return true;
  };
});
afterEach(async () => {
  await t.cleanup();
});

describe('RV-8: factory setup review', () => {
  it('one click: a private App with pull requests write only; reviewApp in both files; the secret 0600', async () => {
    useRealServiceCheck();
    await writeConfig(hostYaml(), serviceYaml());
    expect(await t.run('setup', 'review', '--url', URL_)).toBe(0);

    expect(formAction).toMatch(
      /^https:\/\/github\.com\/organizations\/octo-org\/settings\/apps\/new\?state=[0-9a-f]{32}$/,
    );
    expect(manifest).toMatchObject({
      name: SLUG,
      public: false,
      default_permissions: { pull_requests: 'write' },
      default_events: [],
      request_oauth_on_install: false,
      callback_urls: [REVIEW_LOOPBACK_CALLBACK, `${URL_}/_console/review/callback`],
    });
    expect(REVIEW_LOOPBACK_CALLBACK).toBe('http://127.0.0.1/_console/review/callback');
    expect(Object.keys(manifest?.default_permissions as object)).toEqual(['pull_requests']);
    expect(manifest).not.toHaveProperty('hook_attributes');
    expect(String(manifest?.redirect_url)).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/done$/);
    expect(conversions).toEqual([CODE]);
    expect(rebind).toBe(421);
    // Device flow is asked once, after the App exists, and must be off.
    expect(deviceCalls).toBe(1);

    const secretFile = join(dir, REVIEW_SECRET_FILE);
    expect(await readFile(secretFile, 'utf8')).toBe(SECRET);
    expect((await stat(secretFile)).mode & 0o777).toBe(0o600);
    expect(await readFile(join(dir, REVIEW_SECRET_APP_FILE), 'utf8')).toBe(`${NEW}\n`);
    expect((await stat(join(dir, REVIEW_SECRET_APP_FILE))).mode & 0o777).toBe(0o600);
    // No other App's secret is touched, and the key and webhook secret are never written.
    expect((await readdir(dir)).filter((f) => f.startsWith('signin-') || f.startsWith('remote-door'))).toEqual([]);
    for (const f of await readdir(dir)) {
      const text = await readFile(join(dir, f), 'utf8').catch(() => '');
      expect(text).not.toContain(PEM);
      expect(text).not.toContain(HOOK);
    }

    const host = await readFile(join(dir, 'host.yaml'), 'utf8');
    expect(host.startsWith('# the host half\n')).toBe(true);
    const parsed = parse(host);
    expect(parsed.reviewApp).toEqual({ clientId: NEW, slug: SLUG });
    expect(parsed.identityApp).toEqual({ clientId: SIGNIN });
    expect(HostConfigSchema.safeParse(parsed).success).toBe(true);
    expect(parse(await readFile(join(dir, 'service.yaml'), 'utf8')).reviewApp).toEqual(parsed.reviewApp);
    expect(t.stderr()).toContain('scripts/poc-setup.sh rerun rewrites service.yaml and drops reviewApp');

    const out = t.stdout();
    expect(out).toContain(`Saved: reviewApp (client ID ${NEW}, slug ${SLUG}) in host.yaml and service.yaml.`);
    expect(out).toContain(`https://github.com/apps/${SLUG}/installations/new`);
    expect(out).toContain('Only select repositories');
    expect(out).toContain('Expire user authorization tokens');
    expect(out).toContain('only on this account');
    // Nothing is restarted, and the secret, key, webhook secret and one-time code are never shown.
    expect(t.scripts).toEqual([]);
    for (const s of [SECRET, PEM, HOOK, CODE]) expect(seen()).not.toContain(s);
  });

  it('--public only with --replace (D4); without an organisation the App is made on the owner’s own account', async () => {
    const own = hostYaml()
      .replace('organisation: octo-org\n', '')
      .replace('controlRepo: octo-org/', 'controlRepo: octo/');
    await writeConfig(own, null);
    convOwner = { id: 4242, login: 'octo' };
    // A first run is always private: --public, with or without --replace, is refused before GitHub.
    expect(await t.run('setup', 'review', '--public')).toBe(1);
    expect(await t.run('setup', 'review', '--public', '--replace')).toBe(1);
    expect(t.stderr()).toContain('the review App starts private (D4)');
    expect(conversions).toEqual([]);
    expect(opened).toEqual([]);

    expect(await t.run('setup', 'review')).toBe(0);
    expect(formAction).toMatch(/^https:\/\/github\.com\/settings\/apps\/new\?state=/);
    expect(manifest).toMatchObject({
      name: 'factory-reviews-octo',
      public: false,
      callback_urls: [REVIEW_LOOPBACK_CALLBACK],
    });

    // Once one is set, --public --replace makes a public one.
    expect(await t.run('setup', 'review', '--public', '--replace')).toBe(0);
    expect(manifest).toMatchObject({ public: true });
    expect(t.stdout()).toContain('pull requests write only, public');

    // A new App on another account than owner.id is refused before its secret is kept.
    await writeConfig(own, null);
    await rm(join(dir, REVIEW_SECRET_FILE));
    await rm(join(dir, REVIEW_SECRET_APP_FILE));
    convOwner = { id: 999, login: 'someone-else' };
    const calls = deviceCalls;
    expect(await t.run('setup', 'review')).toBe(2);
    expect(t.stderr()).toContain("is on another GitHub account (someone-else), not the owner's");
    expect(deviceCalls).toBe(calls);
    expect(parse(await readFile(join(dir, 'host.yaml'), 'utf8')).reviewApp).toBeUndefined();
    await noReviewFiles();
  });

  it('device flow unreachable after the App exists: nothing is written', async () => {
    await writeConfig(hostYaml(), null);
    device = 'down';
    t.answers.push('', '', '');
    expect(await t.run('setup', 'review')).toBe(1);
    expect(conversions).toEqual([CODE]);
    expect(deviceCalls).toBe(4);
    expect(t.stderr()).toContain('could not ask GitHub whether device flow is off');
    expect(t.stderr()).toContain('nothing was written');
    expect(parse(await readFile(join(dir, 'host.yaml'), 'utf8')).reviewApp).toBeUndefined();
    await noReviewFiles();
    expect(seen()).not.toContain(SECRET);
  });

  it('device flow on: nothing is written until it is unticked', async () => {
    await writeConfig(hostYaml(), null);
    device = 'on';
    t.answers.push('', 'q');
    expect(await t.run('setup', 'review')).toBe(1);
    expect(conversions).toEqual([CODE]);
    expect(deviceCalls).toBe(2);
    expect(t.prompts.join('\n')).toContain('Untick "Enable Device Flow"');
    expect(t.stderr()).toContain('nothing was written');
    expect(parse(await readFile(join(dir, 'host.yaml'), 'utf8')).reviewApp).toBeUndefined();
    await noReviewFiles();
    expect(seen()).not.toContain(SECRET);

    // Unticked while setup waits: then it writes.
    t.deps.io.prompt = async () => {
      device = 'off';
      return '';
    };
    device = 'on';
    expect(await t.run('setup', 'review')).toBe(0);
    expect(parse(await readFile(join(dir, 'host.yaml'), 'utf8')).reviewApp.clientId).toBe(NEW);
    expect(await readFile(join(dir, REVIEW_SECRET_FILE), 'utf8')).toBe(SECRET);
  });

  it('refused inside an agent session, with no terminal, on a bad file or URL, before anything exists on GitHub', async () => {
    await writeConfig(hostYaml(), null);
    t.deps.env = { ...t.deps.env, CLAUDECODE: '1' };
    expect(await t.run('setup', 'review')).toBe(2);
    expect(t.stderr()).toContain('setup review refuses to run inside an agent session (CLAUDECODE is set)');
    t.deps.env = { ...t.deps.env, CLAUDECODE: '', CLAUDE_CODE_ENTRYPOINT: 'cli' };
    expect(await t.run('setup', 'review')).toBe(2);
    expect(t.stderr()).toContain('(CLAUDE_CODE_ENTRYPOINT is set)');
    t.deps.env = { ...t.deps.env, CLAUDE_CODE_ENTRYPOINT: '' };

    expect(await t.run('setup', 'review', '--url', 'http://console.example.com')).toBe(2);
    expect(t.stderr()).toContain('must be https');

    await writeConfig(hostYaml('surprise: 1\n'), null);
    expect(await t.run('setup', 'review')).toBe(2);
    expect(t.stderr()).toContain('is not valid as the service reads it');
    expect(t.stderr()).toContain('nothing was created');

    expect(opened).toEqual([]);
    expect(conversions).toEqual([]);
    expect(deviceCalls).toBe(0);
    await noReviewFiles();

    const quiet = await makeTestEnv({ writeServiceConfig: false, interactive: false });
    try {
      await writeFile(join(quiet.home, '.config/asf/host.yaml'), hostYaml(), { mode: 0o600 });
      expect(await quiet.run('setup', 'review')).toBe(2);
      expect(quiet.stderr()).toContain('needs you at a terminal');
    } finally {
      await quiet.cleanup();
    }
    const empty = await makeTestEnv({ writeServiceConfig: false });
    try {
      expect(await empty.run('setup', 'review')).toBe(2);
      expect(empty.stderr()).toContain('run scripts/poc-setup.sh first');
    } finally {
      await empty.cleanup();
    }
  });

  it('an App with another permission, or on another account, is refused before its secret is kept', async () => {
    await writeConfig(hostYaml(), null);
    convPermissions = { pull_requests: 'write', contents: 'write' };
    expect(await t.run('setup', 'review')).toBe(2);
    expect(t.stderr()).toContain('has permissions beyond pull_requests: write (contents:write)');
    convPermissions = { pull_requests: 'write' };
    convOwner = { id: 999, login: 'someone-else' };
    expect(await t.run('setup', 'review')).toBe(2);
    expect(t.stderr()).toContain('is on another GitHub account (someone-else), not octo-org');
    // An answer that leaves out the owner or the permissions is refused too.
    convOwner = undefined;
    expect(await t.run('setup', 'review')).toBe(2);
    expect(t.stderr()).toContain('does not say which account it is on');
    convOwner = { id: 777, login: 'octo-org' };
    convPermissions = undefined;
    expect(await t.run('setup', 'review')).toBe(2);
    expect(t.stderr()).toContain('does not say it has pull_requests: write');
    convPermissions = { metadata: 'read' };
    expect(await t.run('setup', 'review')).toBe(2);
    expect(t.stderr()).toContain('does not say it has pull_requests: write');
    expect(deviceCalls).toBe(0);
    expect(parse(await readFile(join(dir, 'host.yaml'), 'utf8')).reviewApp).toBeUndefined();
    await noReviewFiles();
    expect(seen()).not.toContain(SECRET);
  });

  it('an App already set is kept and nothing changes; --url prints the callback and opens its page; --replace switches', async () => {
    await writeConfig(hostYaml(reviewBlock(OLD)), null);
    await writeSecret(OLD);
    const before = await readFile(join(dir, 'host.yaml'), 'utf8');
    expect(await t.run('setup', 'review', '--url', URL_)).toBe(0);
    expect(t.stdout()).toContain(`client ID ${OLD}) is kept; nothing on GitHub changed`);
    expect(t.stdout()).toContain(`  ${URL_}/_console/review/callback`);
    expect(t.stdout()).toContain('https://github.com/apps/factory-reviews-old/installations/new');
    expect(opened).toEqual(['https://github.com/organizations/octo-org/settings/apps/factory-reviews-old']);
    expect(t.stderr()).not.toContain('No client secret is saved');
    expect(await readFile(join(dir, 'host.yaml'), 'utf8')).toBe(before);
    expect(conversions).toEqual([]);

    await writeSecret(null);
    await writeFile(join(dir, REVIEW_SECRET_APP_FILE), 'Iv23liSOMEONEELSE\n', { mode: 0o600 });
    expect(await t.run('setup', 'review')).toBe(0);
    expect(t.stderr()).toContain('No client secret is saved for it');

    // --public and --name make a new App: without --replace they are refused, not ignored.
    expect(await t.run('setup', 'review', '--public')).toBe(1);
    expect(await t.run('setup', 'review', '--name', 'another-name')).toBe(1);
    expect(t.stderr()).toContain('--public and --name make a new App, add --replace');
    expect(conversions).toEqual([]);

    expect(await t.run('setup', 'review', '--replace')).toBe(0);
    expect(conversions).toEqual([CODE]);
    expect(deviceCalls).toBe(1);
    expect(parse(await readFile(join(dir, 'host.yaml'), 'utf8')).reviewApp).toEqual({ clientId: NEW, slug: SLUG });
    expect(await readFile(join(dir, REVIEW_SECRET_FILE), 'utf8')).toBe(SECRET);
    expect(await readFile(join(dir, REVIEW_SECRET_APP_FILE), 'utf8')).toBe(`${NEW}\n`);
    expect(t.stdout()).toContain(`The old review App (client ID ${OLD}) is no longer used`);
  });
});

describe('RV-8: after a scripts/poc-setup.sh rerun', () => {
  it('a plain run writes nothing and prints the lines; --restore copies host.yaml into service.yaml once device flow is off', async () => {
    useRealServiceCheck();
    await writeConfig(hostYaml(reviewBlock(NEW, SLUG)), serviceYaml());
    await writeSecret(NEW);
    const service = await readFile(join(dir, 'service.yaml'), 'utf8');
    expect(await t.run('setup', 'review')).toBe(0);
    expect(await readFile(join(dir, 'service.yaml'), 'utf8')).toBe(service);
    expect(t.stderr()).toContain('Only host.yaml has reviewApp; service.yaml has none, and nothing was written');
    expect(t.stderr()).toContain('If you removed it to stop reviews, remove it from host.yaml too');
    expect(t.stderr()).toContain(`  clientId: ${NEW}`);
    expect(t.stderr()).toContain('--restore');
    expect(deviceCalls).toBe(0);

    // --restore asks GitHub first: on or unreachable, nothing is written.
    device = 'on';
    expect(await t.run('setup', 'review', '--restore')).toBe(1);
    expect(t.stderr()).toContain('device flow is on');
    device = 'down';
    expect(await t.run('setup', 'review', '--restore')).toBe(1);
    expect(t.stderr()).toContain('could not ask GitHub whether device flow is off');
    expect(await readFile(join(dir, 'service.yaml'), 'utf8')).toBe(service);
    expect(deviceCalls).toBe(2);

    device = 'off';
    expect(await t.run('setup', 'review', '--restore')).toBe(0);
    expect(deviceCalls).toBe(3);
    expect(parse(await readFile(join(dir, 'service.yaml'), 'utf8')).reviewApp).toEqual({ clientId: NEW, slug: SLUG });
    expect(t.stdout()).toContain(`Restored: reviewApp (client ID ${NEW}) in service.yaml, copied from host.yaml`);
    expect(conversions).toEqual([]);
    expect(opened).toEqual([]);
  });

  it('host.yaml without reviewApp (the spec’s stop) is never written from service.yaml', async () => {
    useRealServiceCheck();
    await writeConfig(hostYaml(), serviceYaml(reviewBlock(NEW, SLUG)));
    const host = await readFile(join(dir, 'host.yaml'), 'utf8');
    expect(await t.run('setup', 'review')).toBe(0);
    expect(t.stderr()).toContain('Only service.yaml has reviewApp; host.yaml has none, and nothing was written');
    expect(t.stderr()).toContain('remove it from service.yaml too');
    expect(await t.run('setup', 'review', '--restore')).toBe(1);
    expect(await t.run('setup', 'review', '--url', URL_)).toBe(0);
    expect(await readFile(join(dir, 'host.yaml'), 'utf8')).toBe(host);
    expect(deviceCalls).toBe(0);
    expect(conversions).toEqual([]);
  });

  it('--restore with no App set, or with --replace, is refused before GitHub', async () => {
    await writeConfig(hostYaml(), serviceYaml());
    expect(await t.run('setup', 'review', '--restore')).toBe(1);
    expect(t.stderr()).toContain('nothing to restore');
    expect(await t.run('setup', 'review', '--restore', '--replace')).toBe(1);
    expect(t.stderr()).toContain('does not go with --replace');
    expect(conversions).toEqual([]);
    expect(opened).toEqual([]);
    expect(deviceCalls).toBe(0);
    await noReviewFiles();
  });

  it('service.yaml only: the setup line says to put it back by hand', async () => {
    useRealServiceCheck();
    await writeConfig(null, serviceYaml());
    convOwner = { id: 4242, login: 'octo' };
    expect(await t.run('setup', 'review')).toBe(0);
    expect(t.stderr()).toContain(`put it back by hand after one (clientId ${NEW}, slug ${SLUG})`);
  });
});

describe('RV-8: factory doctor review rows', () => {
  it('none on a default install', async () => {
    await writeConfig(hostYaml(), null);
    const r = await reviewRows('--offline');
    expect(r.rows).toEqual([]);
  });

  it('the six rows, in order, all well', async () => {
    useRealServiceCheck();
    await writeConfig(hostYaml(reviewBlock(NEW, SLUG)), serviceYaml(reviewBlock(NEW, SLUG)));
    await writeSecret(NEW);
    const r = await reviewRows();
    expect(r.rows.map((x) => [x.check, x.status])).toEqual([
      ['review.client', 'ok'],
      ['review.not-other-apps', 'ok'],
      ['review.device-flow', 'ok'],
      ['review.secret-file', 'ok'],
      ['review.secret-app', 'ok'],
      ['review.callbacks', 'look'],
    ]);
    expect(r.rows[5]?.detail).toContain(REVIEW_LOOPBACK_CALLBACK);
    expect(r.rows[3]?.detail).toContain('(not read)');
    // Mode only: the secret is never read or shown.
    expect(seen()).not.toContain('a-saved-review-secret');

    const off = await reviewRows('--offline');
    expect(off.rows.find((x) => x.check === 'review.device-flow')?.status).toBe('unknown');
  });

  it('problems: device flow on, another App’s client, a wide secret file, a secret of another App', async () => {
    await writeConfig(hostYaml(reviewBlock(NEW, SLUG)), null);
    await writeSecret(NEW);
    device = 'on';
    let r = await reviewRows();
    expect(r.code).toBe(1);
    expect(r.rows.find((x) => x.check === 'review.device-flow')).toMatchObject({ status: 'problem' });
    device = 'unknown';
    r = await reviewRows();
    expect(r.rows.find((x) => x.check === 'review.device-flow')?.detail).toContain('does not know');

    await writeConfig(hostYaml(reviewBlock(SIGNIN, SLUG)), null);
    r = await reviewRows('--offline');
    expect(r.rows.find((x) => x.check === 'review.not-other-apps')).toMatchObject({ status: 'problem' });
    expect(r.rows.find((x) => x.check === 'review.not-other-apps')?.detail).toContain(
      'must not be identityApp.clientId',
    );
    await writeConfig(hostYaml(reviewBlock(FACTORY, SLUG)), null);
    r = await reviewRows('--offline');
    expect(r.rows.find((x) => x.check === 'review.not-other-apps')?.detail).toContain('must not be the factory App');

    await writeConfig(hostYaml(reviewBlock(NEW, SLUG)), null);
    await writeSecret(OLD);
    r = await reviewRows('--offline');
    expect(r.rows.find((x) => x.check === 'review.secret-app')).toMatchObject({ status: 'problem' });
    await writeSecret(NEW, 0o644);
    r = await reviewRows('--offline');
    expect(r.rows.find((x) => x.check === 'review.secret-file')).toMatchObject({ status: 'problem' });
    expect(r.rows.find((x) => x.check === 'review.secret-app')?.status).toBe('unknown');
  });

  it('a secret file without reviewApp, and reviewApp without a secret file', async () => {
    await writeConfig(hostYaml(), null);
    await writeSecret(NEW);
    let r = await reviewRows('--offline');
    expect(r.rows.map((x) => [x.check, x.status])).toEqual([
      ['review.client', 'warn'],
      ['review.secret-file', 'ok'],
    ]);
    await writeConfig(hostYaml(reviewBlock(NEW, SLUG)), serviceYaml());
    await t.run('doctor'); // human form also works
    await rm(join(dir, REVIEW_SECRET_FILE));
    r = await reviewRows('--offline');
    expect(r.rows.find((x) => x.check === 'review.client')).toMatchObject({ status: 'warn' });
    expect(r.rows.find((x) => x.check === 'review.client')?.detail).toContain('only host.yaml has reviewApp');
    expect(r.rows.find((x) => x.check === 'review.client')?.detail).toContain('remove it from host.yaml too');
    expect(r.rows.find((x) => x.check === 'review.client')?.detail).toContain(
      'factory setup review --restore copies it',
    );
    expect(r.rows.find((x) => x.check === 'review.secret-file')).toMatchObject({ status: 'warn' });
  });
});

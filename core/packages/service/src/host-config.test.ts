// plan-ofs WP6a (§7.2): the applied tree's format picks the host file; `host.yaml` is strict and
// refuses behaviour keys with `moved-to-code`; the host-only refinements of `service.yaml` are ported
// with today's messages. Every file here is a fake in a temp folder; no secret value exists.
import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type FactoryFormat, HOST_MOVED_KEYS, HostConfigSchema } from '@asf/api';
import { migrate, StoreFormatError, StoreRoleError } from '@asf/store';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { stringify } from 'yaml';
import {
  HostFormatError,
  hostConfigPathBeside,
  loadHostConfig,
  loadServiceConfig,
  loadStartConfig,
  MAX_LIVE_STEPS,
  ServiceConfigError,
  ServiceConfigSchema,
} from './config.js';
import { main } from './main.js';

const PG = 'postgresql://asf@localhost/asf?host=/nonexistent-socket-dir';

const LEGACY = {
  controlRepo: 'octo/my-app',
  owner: { login: 'octo', id: 4242 },
  githubApp: { appId: 12, clientId: 'Iv1.abc123', privateKeyPath: '/nonexistent/fake-app.pem' },
  identityApp: { clientId: 'Iv23liIDENTITY' },
  postgres: { url: PG },
  vm: { sshTarget: 'asf-ctl@lima-asf', sshKeyPath: '/nonexistent/vm-key' },
  harnessBinaryPath: '/opt/asf/harness/2.1.7/claude',
  apiTokenPath: '/nonexistent/fake-api-token',
};

const HOST = {
  controlRepo: 'octo/my-app',
  owner: { login: 'octo', id: 4242 },
  githubApp: { appId: 12, clientId: 'Iv1.abc123' },
  identityApp: { clientId: 'Iv23liIDENTITY' },
  postgres: { url: PG },
  vm: { sshTarget: 'asf-ctl@lima-asf', sshKeyPath: '/nonexistent/vm-key' },
  harnessBinaryPath: '/opt/asf/harness/2.1.7/claude',
  secrets: {
    GITHUB_APP_PRIVATE_KEY: { file: '/nonexistent/fake-app.pem', use: 'github-app' },
    ASF_API_TOKEN: { file: '/nonexistent/fake-api-token', use: 'door-cli' },
  },
};

let dir: string;
let n = 0;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'asf-ofs-wp6a-'));
  await chmod(dir, 0o700);
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

/** A fresh folder holding the given files (mode 0600 unless named). */
async function folder(files: Record<string, unknown>, mode = 0o600): Promise<string> {
  const d = join(dir, `i${n++}`);
  await mkdir(d, { mode: 0o700 });
  for (const [name, body] of Object.entries(files)) {
    const p = join(d, name);
    await writeFile(p, typeof body === 'string' ? body : stringify(body));
    await chmod(p, mode);
  }
  return d;
}

async function refusal(p: Promise<unknown>): Promise<ServiceConfigError> {
  const e = await p.then(
    () => null,
    (x: unknown) => x,
  );
  expect(e).toBeInstanceOf(ServiceConfigError);
  return e as ServiceConfigError;
}

describe('plan-ofs §7.2: loadHostConfig', () => {
  it('reads a valid host.yaml, expanding ~/ in paths', async () => {
    const secrets = {
      ...HOST.secrets,
      GITHUB_APP_PRIVATE_KEY: { file: '~/.config/asf/fake-app.pem', use: 'github-app' },
    };
    const d = await folder({ 'host.yaml': { ...HOST, secrets } });
    const h = await loadHostConfig(join(d, 'host.yaml'), '/home/octo');
    expect(h.secrets.GITHUB_APP_PRIVATE_KEY?.file).toBe('/home/octo/.config/asf/fake-app.pem');
    expect(h.controlRepo).toEqual({ owner: 'octo', name: 'my-app' });
  });

  it('a missing host file refuses start with the command to run', async () => {
    const d = await folder({});
    const e = await refusal(loadHostConfig(join(d, 'host.yaml')));
    expect(e.code).toBe('missing');
    expect(e.message).toContain('factory migrate --write');
    expect(e.message).toContain(join(d, 'host.yaml'));
  });

  it('refuses a file wider than 0600, as service.yaml', async () => {
    const d = await folder({ 'host.yaml': HOST }, 0o644);
    expect((await refusal(loadHostConfig(join(d, 'host.yaml')))).code).toBe('mode');
  });

  it('a behaviour key → moved-to-code, naming the key and its destination, never the value', async () => {
    const d = await folder({ 'host.yaml': { ...HOST, dailyRunCap: 77, run: { maxLiveSteps: 2 } } });
    const e = await refusal(loadHostConfig(join(d, 'host.yaml')));
    expect(e.code).toBe('moved-to-code');
    expect(e.fields).toEqual(['dailyRunCap', 'run.maxLiveSteps']);
    expect(e.message).toContain('dailyRunCap -> factory.yaml x-asf.operations.dailyRunCap');
    expect(e.message).toContain('run.maxLiveSteps -> factory.yaml x-asf.operations.liveSteps');
    expect(e.message).not.toContain('77');
  });

  it('identityApp is required to start, as in service.yaml', async () => {
    const { identityApp: _, ...noIdentity } = HOST;
    const d = await folder({ 'host.yaml': noIdentity });
    const e = await refusal(loadHostConfig(join(d, 'host.yaml')));
    expect(e.code).toBe('invalid');
    expect(e.fields).toEqual(['identityApp']);
    expect(e.message).toBe(
      'host config invalid: identityApp (the identity-only GitHub client; run scripts/poc-setup.sh)',
    );
  });

  it('a legacy secret path names its binding (a host rename, not code)', async () => {
    const d = await folder({ 'host.yaml': { ...HOST, apiTokenPath: '/nonexistent/fake-api-token' } });
    const e = await refusal(loadHostConfig(join(d, 'host.yaml')));
    expect(e.code).toBe('invalid');
    expect(e.message).toContain('apiTokenPath -> host.yaml secrets (use: door-cli)');
  });

  it('a copied service.yaml → refused, every moved key listed', async () => {
    const d = await folder({ 'host.yaml': { ...LEGACY, deploy: { mode: 'local', clientWork: false } } });
    const e = await refusal(loadHostConfig(join(d, 'host.yaml')));
    expect(e.code).toBe('moved-to-code');
    expect(e.fields).toEqual(['apiTokenPath', 'deploy.clientWork', 'deploy.mode', 'githubApp.privateKeyPath']);
  });
});

describe('plan-ofs §7.2: the applied format picks the host file', () => {
  const formats = (f: FactoryFormat) => {
    const seen: string[] = [];
    const read = async (url: string): Promise<FactoryFormat> => {
      seen.push(url);
      return f;
    };
    return { seen, read };
  };

  it('legacy (every install today): service.yaml, exactly as loadServiceConfig reads it', async () => {
    const d = await folder({ 'service.yaml': LEGACY, 'host.yaml': { ...HOST, dailyRunCap: 5 } });
    const f = formats('legacy');
    const got = await loadStartConfig(join(d, 'service.yaml'), f.read);
    expect(got).toEqual(await loadServiceConfig(join(d, 'service.yaml')));
    expect(f.seen).toEqual([PG]);
  });

  it('ofs with no host.yaml: start refuses and names factory migrate --write', async () => {
    const d = await folder({ 'service.yaml': LEGACY });
    const e = await refusal(loadStartConfig(join(d, 'service.yaml'), formats('ofs').read));
    expect(e.code).toBe('missing');
    expect(e.message).toContain('factory migrate --write');
  });

  it('ofs with a bad host.yaml: refused with the host file’s own error', async () => {
    const d = await folder({ 'service.yaml': LEGACY, 'host.yaml': { ...HOST, sessionPollSeconds: 60 } });
    expect((await refusal(loadStartConfig(join(d, 'service.yaml'), formats('ofs').read))).code).toBe('moved-to-code');
  });

  it('ofs with a valid host.yaml but no applied settings: refused (never started on guessed settings)', async () => {
    const d = await folder({ 'service.yaml': LEGACY, 'host.yaml': HOST });
    await expect(loadStartConfig(join(d, 'service.yaml'), formats('ofs').read)).rejects.toBeInstanceOf(HostFormatError);
    await expect(
      loadStartConfig(join(d, 'service.yaml'), formats('ofs').read, undefined, async () => null),
    ).rejects.toBeInstanceOf(HostFormatError);
  });

  it('host.yaml sits beside service.yaml (default, per instance, cloud)', () => {
    expect(hostConfigPathBeside('/home/o/.config/asf/service.yaml')).toBe('/home/o/.config/asf/host.yaml');
    expect(hostConfigPathBeside('/home/o/.config/asf/instances/acme/service.yaml')).toBe(
      '/home/o/.config/asf/instances/acme/host.yaml',
    );
    expect(hostConfigPathBeside('/etc/asf/service.yaml')).toBe('/etc/asf/host.yaml');
  });

  it('main: an OFS format with no host.yaml refuses the start with the command to run', async () => {
    const d = await folder({ 'service.yaml': LEGACY });
    const e = await refusal(main(['--config', join(d, 'service.yaml')], { readFormat: async () => 'ofs' }));
    expect(e.message).toContain('factory migrate --write');
  });

  it.each([
    [
      'an un-migrated store (no factory_state)',
      Object.assign(new Error('relation'), { code: '42P01' }),
      'postgres',
      'Postgres is not reachable or not migrated',
    ],
    [
      'no grant on factory_state',
      Object.assign(new Error('permission denied'), { code: '42501' }),
      'postgres',
      'Postgres is not reachable or not migrated',
    ],
    [
      'a login that is not the service role',
      new StoreRoleError('store connections must run as asf_service'),
      'postgres',
      'Postgres is not reachable or the login is not the service role',
    ],
    [
      'a format this release does not know',
      new StoreFormatError('factory_state.format holds a value this release does not know'),
      'config',
      'factory_state.format holds a value this release does not know',
    ],
  ])('main: %s refuses with its own reason', async (_label, err, code, message) => {
    const d = await folder({ 'service.yaml': LEGACY });
    const e = await main(['--config', join(d, 'service.yaml')], {
      readFormat: async () => {
        throw err;
      },
    }).catch((x: unknown) => x);
    expect(e).toMatchObject({ name: 'ServiceStartError', code, message });
  });

  it('main: a format that cannot be read refuses as an unreachable store does today', async () => {
    const d = await folder({ 'service.yaml': LEGACY });
    const e = await main(['--config', join(d, 'service.yaml')], {
      readFormat: async () => {
        throw new Error('connect ECONNREFUSED');
      },
    }).catch((x: unknown) => x);
    expect(e).toMatchObject({
      name: 'ServiceStartError',
      code: 'postgres',
      message: 'Postgres is not reachable or the login is not the service role',
    });
  });
});

describe('plan-ofs §7.2: every service.yaml key has a home', () => {
  it('each top-level key is a host key or in the moved-to-code table', () => {
    const hostKeys = new Set(Object.keys(HostConfigSchema.shape));
    for (const k of Object.keys(ServiceConfigSchema.shape)) {
      expect(hostKeys.has(k) || HOST_MOVED_KEYS[k] !== undefined, k).toBe(true);
    }
  });

  it('the host slot count follows decision 93', async () => {
    const { MAX_SLOT_VMS } = await import('@asf/api');
    expect(MAX_SLOT_VMS).toBe(MAX_LIVE_STEPS - 1);
  });
});

// ---- the refinement ports: each host-only cross-field rule of service.yaml, same message ----

type Case = readonly [label: string, legacy: Record<string, unknown>, host: Record<string, unknown>, message: string];
const SEAT = { sshTarget: 'asf-seat@lima-asf', sshKeyPath: '/nonexistent/vm-key' };
const PROXY = {
  envoyBin: '/opt/asf/envoy/envoy',
  listenHost: '10.0.0.1',
  seatPort: 7462,
  envoyUser: { uid: 990, gid: 990 },
  runRoot: '/var/lib/asf/envoy',
};
const CASES: readonly Case[] = [
  [
    'api and mcp ports',
    { ports: { api: 7000, mcp: 7000 } },
    { ports: { api: 7000, mcp: 7000 } },
    'api and mcp ports must differ',
  ],
  [
    'control repo outside the owner',
    { controlRepo: 'else/x' },
    { controlRepo: 'else/x' },
    'must be in the owner account',
  ],
  [
    'identity app is the factory App',
    { identityApp: { clientId: 'Iv1.abc123' } },
    { identityApp: { clientId: 'Iv1.abc123' } },
    'must not be the factory App',
  ],
  [
    'door client is the factory App',
    { oauth: { issuer: 'https://idp.example.com', clientId: 'Iv1.abc123' } },
    { oauth: { issuer: 'https://idp.example.com', clientId: 'Iv1.abc123' } },
    'must not be the factory App',
  ],
  [
    'review App is the factory App',
    { reviewApp: { clientId: 'Iv1.abc123' } },
    { reviewApp: { clientId: 'Iv1.abc123' } },
    'must not be the factory App',
  ],
  [
    'review App is the sign-in App',
    { reviewApp: { clientId: 'Iv23liIDENTITY' } },
    { reviewApp: { clientId: 'Iv23liIDENTITY' } },
    'must not be identityApp.clientId',
  ],
  [
    'review App is the door client',
    { oauth: { issuer: 'https://idp.example.com', clientId: 'Iv23liDOOR' }, reviewApp: { clientId: 'Iv23liDOOR' } },
    { oauth: { issuer: 'https://idp.example.com', clientId: 'Iv23liDOOR' }, reviewApp: { clientId: 'Iv23liDOOR' } },
    'must not be oauth.clientId',
  ],
  [
    'GitHub issuer with another client',
    { oauth: { issuer: 'https://github.com/login/oauth', clientId: 'Iv23liOTHER' } },
    { oauth: { issuer: 'https://github.com/login/oauth', clientId: 'Iv23liOTHER' } },
    'must be identityApp.clientId',
  ],
  [
    'seat box key is the VM key',
    { deploy: { mode: 'local', clientWork: false, seatBox: SEAT } },
    { seatBox: SEAT },
    'must differ from vm.sshKeyPath',
  ],
  [
    'proxy seat port is the MCP port',
    { deploy: { sandbox: null, proxy: { ...PROXY, envoyDigest: `sha256:${'a'.repeat(64)}` } } },
    { proxy: PROXY },
    'must differ from ports.mcp',
  ],
  [
    'two slot VMs on one target',
    { vm: { ...LEGACY.vm, slots: [{ sshTarget: LEGACY.vm.sshTarget, sshKeyPath: '/nonexistent/k2' }] } },
    { vm: { ...HOST.vm, slots: [{ sshTarget: HOST.vm.sshTarget, sshKeyPath: '/nonexistent/k2' }] } },
    'each slot VM needs its own sshTarget',
  ],
  [
    'two slot VMs on one key',
    { vm: { ...LEGACY.vm, slots: [{ sshTarget: 'asf-ctl@lima-asf-2', sshKeyPath: LEGACY.vm.sshKeyPath }] } },
    { vm: { ...HOST.vm, slots: [{ sshTarget: 'asf-ctl@lima-asf-2', sshKeyPath: HOST.vm.sshKeyPath }] } },
    'each slot VM needs its own sshKeyPath',
  ],
];

describe('plan-ofs §7.1a: the refinement ports (host-only rules, today’s messages)', () => {
  const messages = (r: { success: boolean; error?: { issues: { message: string }[] } }) =>
    r.success ? [] : (r.error?.issues ?? []).map((i) => i.message);

  it.each(CASES)('%s: refused by both files with one message', (_label, legacy, host, message) => {
    expect(messages(ServiceConfigSchema.safeParse({ ...LEGACY, ...legacy }))).toContain(message);
    expect(messages(HostConfigSchema.safeParse({ ...HOST, ...host }))).toContain(message);
  });

  it('the bases themselves pass', () => {
    expect(ServiceConfigSchema.safeParse(LEGACY).success).toBe(true);
    expect(HostConfigSchema.safeParse(HOST).success).toBe(true);
  });

  it('on a client organisation the control repo is the organisation’s (decision 47; v0.8 review 1)', () => {
    expect(HostConfigSchema.safeParse({ ...HOST, organisation: 'acme', controlRepo: 'acme/control' }).success).toBe(
      true,
    );
    expect(messages(HostConfigSchema.safeParse({ ...HOST, organisation: 'acme' }))).toContain(
      'must be in organisation',
    );
  });

  it('the door token files: the legacy *TokenPath rule, now over door bindings', () => {
    const legacy = ServiceConfigSchema.safeParse({ ...LEGACY, slackApiTokenPath: LEGACY.apiTokenPath });
    expect(messages(legacy)).toContain('must differ from apiTokenPath');
    const host = HostConfigSchema.safeParse({
      ...HOST,
      secrets: { ...HOST.secrets, SLACK_DOOR_TOKEN: { file: HOST.secrets.ASF_API_TOKEN.file, use: 'door-slack' } },
    });
    expect(messages(host)).toContain('each door reads its own token file');
  });
});

// ---- the real store read: main() with @asf/store's readFactoryFormat on real Postgres ----

const baseUrl = process.env.DATABASE_URL;
/** The service refuses a password in its URL; a CI password goes to PGPASSWORD (as main.test.ts). */
const urlFor = (db: string) => {
  const u = new URL(baseUrl ?? '');
  if (u.password) process.env.PGPASSWORD = decodeURIComponent(u.password);
  u.password = '';
  u.pathname = `/${db}`;
  return u.toString();
};
async function admin(url: string, sql: string): Promise<void> {
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  try {
    await c.query(sql);
  } finally {
    await c.end();
  }
}

describe.skipIf(!baseUrl)('plan-ofs §7.2: main() reads factory_state.format from the real store', () => {
  const dbName = `asf_wp6a_main_${Date.now().toString(36)}`;
  let dbUrl = '';
  beforeAll(async () => {
    await admin(urlFor('postgres'), `CREATE DATABASE ${dbName}`);
    dbUrl = urlFor(dbName);
    await migrate({ databaseUrl: dbUrl });
  }, 60_000);
  afterAll(async () => {
    if (baseUrl) await admin(urlFor('postgres'), `DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
  });

  it('no format column: legacy, so start goes past the format read to wiring (no postgres refusal)', async () => {
    const d = await folder({ 'service.yaml': { ...LEGACY, postgres: { url: dbUrl } } });
    const e = await main(['--config', join(d, 'service.yaml')]).then(
      async (svc) => {
        await svc.stop();
        return null;
      },
      (x: unknown) => x,
    );
    // The fake App key does not exist, so wiring refuses; what matters is that the store read passed.
    expect(e).not.toMatchObject({ name: 'ServiceStartError', code: 'postgres' });
    expect(e).toMatchObject({ name: 'ServiceConfigError', message: 'file not found: /nonexistent/fake-app.pem' });
  });

  it('plan-ofs WP6b: format ofs with host.yaml and applied settings: start merges them and goes on to wiring', async () => {
    await admin(dbUrl, `UPDATE factory_state SET format = 'ofs', applied_settings = '{"ask": {}}'::jsonb`);
    try {
      const d = await folder({
        'service.yaml': { ...LEGACY, postgres: { url: dbUrl } },
        'host.yaml': {
          ...HOST,
          postgres: { url: dbUrl },
          secrets: {
            ...HOST.secrets,
            GITHUB_APP_PRIVATE_KEY: { file: '/nonexistent/host-app.pem', use: 'github-app' },
          },
        },
      });
      const e = await main(['--config', join(d, 'service.yaml')]).then(
        async (svc) => {
          await svc.stop();
          return null;
        },
        (x: unknown) => x,
      );
      // The App key host.yaml binds (not service.yaml's) does not exist, so wiring refuses: the merge passed.
      expect(e).toMatchObject({ name: 'ServiceConfigError', message: 'file not found: /nonexistent/host-app.pem' });
    } finally {
      await admin(dbUrl, 'UPDATE factory_state SET format = NULL, applied_settings = NULL');
    }
  });

  it('format ofs (the WP6b migration’s column): start refuses for the missing host.yaml', async () => {
    await admin(dbUrl, "UPDATE factory_state SET format = 'ofs'");
    const d = await folder({ 'service.yaml': { ...LEGACY, postgres: { url: dbUrl } } });
    const e = await refusal(main(['--config', join(d, 'service.yaml')]));
    expect(e.code).toBe('missing');
    expect(e.message).toContain('factory migrate --write');
  });
});

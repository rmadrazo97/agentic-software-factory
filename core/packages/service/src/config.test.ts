import { execFileSync } from 'node:child_process';
import { chmod, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  BUILT_LIVE_STEPS,
  checkPostgresUrl,
  DEFAULT_DAILY_RUN_CAP,
  defaultDailyRunCap,
  LOCAL_DAILY_RUN_CAP,
  liveStepsProblem,
  loadServiceConfig,
  MAX_DAILY_RUN_CAP,
  MAX_LIVE_STEPS,
  parseServiceConfig,
  readApiToken,
  readPrivateFile,
  readSlackApiToken,
  ServiceConfigError,
} from './config.js';

const VALID = {
  controlRepo: 'octo/my-app',
  owner: { login: 'octo', id: 4242 },
  githubApp: { appId: 12, clientId: 'Iv1.abc123', privateKeyPath: '/home/octo/.config/asf/app.pem' },
  postgres: { url: 'postgresql://asf@localhost/asf?host=/home/octo/.local/state/asf/pg' },
  vm: { sshTarget: 'asf-ctl@lima-asf', sshKeyPath: '/home/octo/.lima/_config/user' },
  harnessBinaryPath: '/opt/asf/harness/2.1.7/claude',
  apiTokenPath: '/home/octo/.config/asf/api-token',
};

let dir: string;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'asf-wp10-config-'));
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

async function file(name: string, content: string, mode = 0o600): Promise<string> {
  const p = join(dir, name);
  await writeFile(p, content);
  await chmod(p, mode);
  return p;
}

function codeOf(fn: () => unknown): string | null {
  try {
    fn();
    return null;
  } catch (e) {
    return e instanceof ServiceConfigError ? e.code : 'other';
  }
}

describe('parseServiceConfig', () => {
  it('review M3: the session lane polls every 60 s by default, never more often than every 30 s', () => {
    expect(parseServiceConfig(VALID).sessionPollSeconds).toBe(60);
    expect(parseServiceConfig({ ...VALID, sessionPollSeconds: 120 }).sessionPollSeconds).toBe(120);
    for (const bad of [0, 2, 29, 3601, 1.5]) {
      expect(codeOf(() => parseServiceConfig({ ...VALID, sessionPollSeconds: bad }))).toBe('invalid');
    }
  });

  it('fills defaults and splits owner/name', () => {
    const c = parseServiceConfig(VALID);
    expect(c.controlRepo).toEqual({ owner: 'octo', name: 'my-app' });
    expect(c.ports).toEqual({ api: 7461, mcp: 7462 });
    expect(c.dailyRunCap).toBe(10);
    expect(c.extraUsageOffConfirmedAt).toBeNull();
    expect(c.environment).toBe('local');
    expect(c.workerId).toMatch(/^[A-Za-z0-9-]+$/);
  });

  it('refuses a control repo outside the owner account (decision 47)', () => {
    expect(codeOf(() => parseServiceConfig({ ...VALID, controlRepo: 'someone/else' }))).toBe('not-owner-repo');
  });

  it("v0.8 correctness review 1: on a client organisation the control repo is the organisation's", () => {
    const org = { ...VALID, controlRepo: 'acme/factory', deploy: { sandbox: null, proxy: null, organisation: 'acme' } };
    expect(parseServiceConfig(org).controlRepo).toEqual({ owner: 'acme', name: 'factory' });
    expect(codeOf(() => parseServiceConfig({ ...org, controlRepo: 'octo/my-app' }))).toBe('not-owner-repo');
  });

  it('refuses unknown keys and inline secrets', () => {
    expect(codeOf(() => parseServiceConfig({ ...VALID, apiToken: 'x'.repeat(40) }))).toBe('invalid');
    expect(codeOf(() => parseServiceConfig({ ...VALID, githubApp: { ...VALID.githubApp, privateKey: 'pem' } }))).toBe(
      'invalid',
    );
  });

  it('refuses relative paths, equal ports and a bad extra-usage date', () => {
    expect(codeOf(() => parseServiceConfig({ ...VALID, apiTokenPath: 'api-token' }))).toBe('invalid');
    expect(codeOf(() => parseServiceConfig({ ...VALID, ports: { api: 9000, mcp: 9000 } }))).toBe('invalid');
    expect(codeOf(() => parseServiceConfig({ ...VALID, extraUsageOffConfirmedAt: 'yesterday' }))).toBe('invalid');
    expect(parseServiceConfig({ ...VALID, extraUsageOffConfirmedAt: '2026-11-30' }).extraUsageOffConfirmedAt).toBe(
      '2026-11-30',
    );
  });

  it('takes an identity-only client that is not the factory App (review M1)', () => {
    const c = parseServiceConfig({ ...VALID, identityApp: { clientId: 'Iv23liIDENTITY' } });
    expect(c.identityApp).toEqual({ clientId: 'Iv23liIDENTITY', kind: 'github-app' });
    expect(parseServiceConfig({ ...VALID, identityApp: { clientId: 'Ov1.x', kind: 'oauth-app' } }).identityApp).toEqual(
      { clientId: 'Ov1.x', kind: 'oauth-app' },
    );
    expect(codeOf(() => parseServiceConfig({ ...VALID, identityApp: { clientId: 'Iv1.abc123' } }))).toBe('invalid');
    expect(codeOf(() => parseServiceConfig({ ...VALID, identityApp: { clientId: 'x', kind: 'pat' } }))).toBe('invalid');
  });

  it('SA/RV H-1: takes a review App and a sign-in App slug; refuses a secret or a shared client', () => {
    const V = { ...VALID, identityApp: { clientId: 'Iv23liIDENTITY', slug: 'octo-signin' } };
    const c = parseServiceConfig({ ...V, reviewApp: { clientId: 'Iv23liREVIEW', slug: 'octo-review' } });
    expect(c).toMatchObject({
      identityApp: { clientId: 'Iv23liIDENTITY', kind: 'github-app', slug: 'octo-signin' },
      reviewApp: { clientId: 'Iv23liREVIEW', slug: 'octo-review' },
    });
    expect(parseServiceConfig(VALID)).not.toHaveProperty('reviewApp');
    for (const reviewApp of [
      { clientId: 'Iv23liREVIEW', clientSecretPath: '/nonexistent/fake-review-secret' },
      { clientId: 'Iv23liREVIEW', slug: 'Octo Review' },
      { clientId: 'Iv1.abc123' },
      { clientId: 'Iv23liIDENTITY' },
    ]) {
      expect(codeOf(() => parseServiceConfig({ ...V, reviewApp }))).toBe('invalid');
    }
    expect(codeOf(() => parseServiceConfig({ ...V, identityApp: { clientId: 'Iv23liIDENTITY', slug: '../x' } }))).toBe(
      'invalid',
    );
  });

  it('v0.3 (request V3-16): takes the oauth block setup writes, never with the factory App as client', () => {
    const oauth = { issuer: 'https://github.com/login/oauth', clientId: 'Iv23liIDENTITY', mode: 'direct' };
    const V = { ...VALID, identityApp: { clientId: 'Iv23liIDENTITY' } };
    expect(parseServiceConfig({ ...V, oauth }).oauth).toEqual(oauth);
    expect(parseServiceConfig({ ...V, oauth: { ...oauth, mode: undefined } }).oauth?.mode).toBeUndefined();
    // The fake IdP in tests: loopback http only.
    expect(parseServiceConfig({ ...V, oauth: { ...oauth, issuer: 'http://127.0.0.1:4567' } }).oauth?.issuer).toBe(
      'http://127.0.0.1:4567',
    );
    for (const issuer of ['http://github.com/login/oauth', 'https://u:p@github.com/x', 'https://x/?a=1', 'nope']) {
      expect(codeOf(() => parseServiceConfig({ ...V, oauth: { ...oauth, issuer } }))).toBe('invalid');
    }
    expect(codeOf(() => parseServiceConfig({ ...V, oauth: { ...oauth, clientId: 'Iv1.abc123' } }))).toBe('invalid');
    expect(codeOf(() => parseServiceConfig({ ...V, oauth: { ...oauth, mode: 'open' } }))).toBe('invalid');
    expect(codeOf(() => parseServiceConfig({ ...V, oauth: { ...oauth, secret: 'x' } }))).toBe('invalid');
    // m5: with GitHub as issuer the door's client is the identity client (the only one whose
    // tokens `verifyUserSession` takes); a test server's client may differ.
    expect(codeOf(() => parseServiceConfig({ ...V, oauth: { ...oauth, clientId: 'Iv23liOTHER' } }))).toBe('invalid');
    expect(codeOf(() => parseServiceConfig({ ...VALID, oauth }))).toBe('invalid');
    expect(
      parseServiceConfig({ ...V, oauth: { ...oauth, issuer: 'http://127.0.0.1:4567', clientId: 'test-client' } }).oauth
        ?.clientId,
    ).toBe('test-client');
    // Spike S3 answers and the pack cache are optional.
    const c = parseServiceConfig({
      ...VALID,
      packCacheDir: '/home/octo/.cache/asf/packs',
      spikeS3: { settingsMayLoadMidRun: false, mcpAuthMode: 'direct' },
    });
    expect(c.packCacheDir).toBe('/home/octo/.cache/asf/packs');
    expect(c.spikeS3).toEqual({ settingsMayLoadMidRun: false, mcpAuthMode: 'direct' });
    expect(codeOf(() => parseServiceConfig({ ...VALID, packCacheDir: 'packs' }))).toBe('invalid');
  });

  it('takes an optional ssh config file for the VM and a Slack token path apart from the CLI one', () => {
    const vm = { ...VALID.vm, sshConfigPath: '/home/octo/.config/asf/ssh_config' };
    expect(parseServiceConfig({ ...VALID, vm }).vm.sshConfigPath).toBe('/home/octo/.config/asf/ssh_config');
    expect(codeOf(() => parseServiceConfig({ ...VALID, vm: { ...VALID.vm, sshConfigPath: 'ssh_config' } }))).toBe(
      'invalid',
    );
    expect(codeOf(() => parseServiceConfig({ ...VALID, slackApiTokenPath: VALID.apiTokenPath }))).toBe('invalid');
  });

  it('GH-115 part 2: the console token path differs from every other door token path', () => {
    const consoleApiTokenPath = '/home/octo/.config/asf/api-token-console';
    expect(parseServiceConfig({ ...VALID, consoleApiTokenPath }).consoleApiTokenPath).toBe(consoleApiTokenPath);
    expect(codeOf(() => parseServiceConfig({ ...VALID, consoleApiTokenPath: VALID.apiTokenPath }))).toBe('invalid');
    const slack = '/home/octo/.config/asf/api-token-slack';
    const team = '/home/octo/.config/asf/api-token-slack-team';
    expect(codeOf(() => parseServiceConfig({ ...VALID, slackApiTokenPath: slack, consoleApiTokenPath: slack }))).toBe(
      'invalid',
    );
    expect(codeOf(() => parseServiceConfig({ ...VALID, slackTeamApiTokenPath: team, consoleApiTokenPath: team }))).toBe(
      'invalid',
    );
  });

  it('names fields, never values, in its error', () => {
    try {
      parseServiceConfig({ ...VALID, vm: { sshTarget: 'ghp_secretvalue123', sshKeyPath: '/k' } });
      expect.unreachable();
    } catch (e) {
      expect((e as ServiceConfigError).fields).toContain('vm.sshTarget');
      expect((e as Error).message).not.toContain('ghp_secretvalue123');
    }
  });
});

describe('checkPostgresUrl', () => {
  it('accepts a unix socket or loopback, refuses remote hosts and passwords', () => {
    expect(checkPostgresUrl('postgresql://postgres@localhost:5432/postgres?host=/tmp/pg')).toBeNull();
    expect(checkPostgresUrl('postgres://asf@127.0.0.1/asf')).toBeNull();
    expect(checkPostgresUrl('postgres://asf@db.example.com/asf')).not.toBeNull();
    expect(checkPostgresUrl('postgres://asf:hunter2@localhost/asf')).not.toBeNull();
    expect(checkPostgresUrl('postgres://asf@localhost/asf?host=relative')).not.toBeNull();
    expect(checkPostgresUrl('mysql://localhost/x')).not.toBeNull();
    expect(codeOf(() => parseServiceConfig({ ...VALID, postgres: { url: 'postgres://a:b@localhost/x' } }))).toBe(
      'postgres-url',
    );
  });
});

describe('loadServiceConfig', () => {
  const yaml = [
    'controlRepo: octo/my-app',
    'owner: { login: octo, id: 4242 }',
    'githubApp: { appId: 12, clientId: Iv1.abc123, privateKeyPath: ~/.config/asf/app.pem }',
    'identityApp: { clientId: Iv23liIDENTITY }',
    'postgres: { url: "postgresql://asf@localhost/asf?host=/run/asf-pg" }',
    'vm: { sshTarget: asf-ctl@lima-asf, sshKeyPath: ~/.lima/_config/user }',
    'harnessBinaryPath: /opt/asf/harness/2.1.7/claude',
    'extraUsageOffConfirmedAt: 2026-11-30',
    '',
  ].join('\n');

  it('reads a 0600 file, expands ~ and defaults the token path', async () => {
    const p = await file('service.yaml', yaml);
    const c = await loadServiceConfig(p, '/home/octo');
    expect(c.githubApp.privateKeyPath).toBe('/home/octo/.config/asf/app.pem');
    expect(c.apiTokenPath).toBe('/home/octo/.config/asf/api-token');
    expect(c.slackApiTokenPath).toBe('/home/octo/.config/asf/api-token-slack');
    expect(c.consoleApiTokenPath).toBe('/home/octo/.config/asf/api-token-console');
    expect(c.packCacheDir).toBe('/home/octo/.cache/asf/packs');
    expect(c.extraUsageOffConfirmedAt).toBe('2026-11-30');
  });

  it('v0.3 (request V3-16): reads the oauth block exactly as poc-setup.sh writes it', async () => {
    const setup = `${yaml}oauth:\n  issuer: "https://github.com/login/oauth"\n  clientId: "Iv23liIDENTITY"\n  mode: direct\n`;
    const c = await loadServiceConfig(await file('oauth.yaml', setup), '/home/octo');
    expect(c.oauth).toEqual({ issuer: 'https://github.com/login/oauth', clientId: 'Iv23liIDENTITY', mode: 'direct' });
    // `--no-oauth`: no block, OAuth off.
    expect((await loadServiceConfig(await file('no-oauth.yaml', yaml), '/home/octo')).oauth).toBeUndefined();
  });

  it('refuses a config with no identity client: accept could never be verified (review M1)', async () => {
    const p = await file('no-identity.yaml', yaml.replace(/^identityApp:.*\n/m, ''));
    await expect(loadServiceConfig(p, '/home/octo')).rejects.toMatchObject({
      code: 'invalid',
      fields: ['identityApp'],
    });
  });

  it('v0.4 §3.1 step 9: export is never configured in service.yaml (OTEL_* only); no block means off', async () => {
    expect((await loadServiceConfig(await file('no-telemetry.yaml', yaml), '/home/octo')).telemetry).toBeUndefined();
    const p = await file('telemetry.yaml', `${yaml}telemetry: { enabled: true }\n`);
    await expect(loadServiceConfig(p, '/home/octo')).rejects.toMatchObject({ code: 'invalid', fields: ['telemetry'] });
    // The parsed shape (set by `main` from the environment) holds two fields and nothing else.
    expect(parseServiceConfig({ ...VALID, telemetry: { enabled: true, environment: 'pilot' } }).telemetry).toEqual({
      enabled: true,
      environment: 'pilot',
    });
    expect(
      codeOf(() => parseServiceConfig({ ...VALID, telemetry: { enabled: true, endpoint: 'https://x.example' } })),
    ).toBe('invalid');
  });

  it('refuses a file wider than 0600', async () => {
    const p = await file('wide.yaml', yaml, 0o644);
    await expect(loadServiceConfig(p, '/home/octo')).rejects.toMatchObject({ code: 'mode' });
  });

  it('refuses YAML aliases and duplicate keys', async () => {
    const p = await file('dup.yaml', `${yaml}dailyRunCap: 3\ndailyRunCap: 4\n`);
    await expect(loadServiceConfig(p, '/home/octo')).rejects.toMatchObject({ code: 'yaml' });
  });

  it('refuses a missing file and a symlink', async () => {
    await expect(loadServiceConfig(join(dir, 'nope.yaml'))).rejects.toMatchObject({ code: 'missing' });
    const target = await file('target.yaml', yaml);
    const link = join(dir, 'link.yaml');
    await symlink(target, link);
    await expect(readPrivateFile(link)).rejects.toMatchObject({ code: 'not-a-file' });
  });

  it('refuses a FIFO at once instead of hanging (review m3)', async () => {
    const fifo = join(dir, 'fifo.yaml');
    execFileSync('mkfifo', ['-m', '600', fifo]);
    await expect(loadServiceConfig(fifo, '/home/octo')).rejects.toMatchObject({ code: 'not-a-file' });
  });
});

describe('readApiToken', () => {
  it('reads a 0600 token and refuses a wide or short one', async () => {
    const good = 'a'.repeat(43);
    expect(await readApiToken(await file('tok', `${good}\n`))).toBe(good);
    await expect(readApiToken(await file('tok-wide', good, 0o640))).rejects.toMatchObject({ code: 'mode' });
    await expect(readApiToken(await file('tok-short', 'short'))).rejects.toMatchObject({ code: 'token' });
  });

  it("the Slack door's token: null when unset or absent, refused when wide", async () => {
    const good = 'b'.repeat(43);
    expect(await readSlackApiToken(undefined)).toBeNull();
    expect(await readSlackApiToken(join(dir, 'no-slack-token'))).toBeNull();
    expect(await readSlackApiToken(await file('slack-tok', `${good}\n`))).toBe(good);
    await expect(readSlackApiToken(await file('slack-wide', good, 0o644))).rejects.toMatchObject({ code: 'mode' });
  });
});

describe('v0.6: deploy (the sandbox adapter, the run proxy, the seat box)', () => {
  const DEPLOY = {
    sandbox: {
      adapter: 'e2b',
      e2bUrl: 'http://127.0.0.1:3000',
      templateId: 'asf-runner',
      templateDigest: 'build-1',
      maxConcurrent: 1,
      mirrors: ['registry.npmjs.org', 'pypi.org'],
      apiKeyPath: '/home/octo/.config/asf/e2b-key',
    },
    proxy: {
      envoyBin: '/opt/asf/envoy/1.34.1/envoy',
      envoyDigest: `sha256:${'a'.repeat(64)}`,
      listenHost: '10.0.0.1',
      seatPort: 7470,
      envoyUser: { uid: 990, gid: 990 },
      runRoot: '/var/lib/asf/envoy',
    },
    seatBox: { sshTarget: 'asf-seat@lima-asf', sshKeyPath: '/home/octo/.config/asf/seat-key' },
  };
  const parse = (deploy: unknown) => parseServiceConfig({ ...VALID, deploy });
  const fieldsOf = (deploy: unknown): string[] => {
    try {
      parse(deploy);
      return [];
    } catch (e) {
      return e instanceof ServiceConfigError ? e.fields : ['other'];
    }
  };

  it('absent (a v0.5 config) or both null: valid, and nothing is configured', () => {
    expect(parseServiceConfig(VALID).deploy).toBeUndefined();
    expect(parse({ sandbox: null, proxy: null }).deploy).toEqual({ sandbox: null, proxy: null });
  });

  it('a whole deployment parses as given (paths and pins only)', () => {
    expect(parse(DEPLOY).deploy).toEqual(DEPLOY);
  });

  it('refuses what would widen or leak: credentials in the URL, IP or wildcard mirrors, a loose pin, root Envoy', () => {
    const sb = DEPLOY.sandbox;
    const px = DEPLOY.proxy;
    expect(fieldsOf({ ...DEPLOY, sandbox: { ...sb, e2bUrl: 'http://k:secret@127.0.0.1:3000' } })).toContain(
      'deploy.sandbox.e2bUrl',
    );
    expect(fieldsOf({ ...DEPLOY, sandbox: { ...sb, e2bUrl: 'file:///etc/passwd' } })).toContain(
      'deploy.sandbox.e2bUrl',
    );
    // `envdUrl`: optional, the same rules (a microVM's access token goes there).
    const envdUrl = 'http://127.0.0.1:3002';
    expect(parse({ ...DEPLOY, sandbox: { ...sb, envdUrl } }).deploy?.sandbox?.envdUrl).toBe(envdUrl);
    for (const bad of ['http://k:secret@127.0.0.1:3002', 'http://127.0.0.1:3002/?id=1', 'file:///etc/passwd', ''])
      expect(fieldsOf({ ...DEPLOY, sandbox: { ...sb, envdUrl: bad } }), bad).toContain('deploy.sandbox.envdUrl');
    for (const m of ['10.0.0.5', '*.npmjs.org', 'npmjs.org:443', 'localhost', 'Registry.npmjs.org'])
      expect(fieldsOf({ ...DEPLOY, sandbox: { ...sb, mirrors: [m] } })).toEqual(['deploy.sandbox.mirrors.0']);
    expect(fieldsOf({ ...DEPLOY, sandbox: { ...sb, injection: 'on' } })).toEqual(['deploy.sandbox']);
    expect(fieldsOf({ ...DEPLOY, proxy: { ...px, envoyDigest: 'latest' } })).toEqual(['deploy.proxy.envoyDigest']);
    expect(fieldsOf({ ...DEPLOY, proxy: { ...px, envoyUser: { uid: 0, gid: 0 } } })).toContain(
      'deploy.proxy.envoyUser.uid',
    );
    expect(fieldsOf({ ...DEPLOY, proxy: { ...px, listenHost: 'proxy.local' } })).toEqual(['deploy.proxy.listenHost']);
    expect(fieldsOf({ ...DEPLOY, proxy: { ...px, runRoot: 'envoy' } })).toEqual(['deploy.proxy.runRoot']);
  });

  it('review m1: listenHost is one unicast address: never 0.0.0.0 (an open relay), multicast or broadcast', () => {
    const px = DEPLOY.proxy;
    for (const a of ['0.0.0.0', '0.1.2.3', '224.0.0.1', '239.1.1.1', '255.255.255.255'])
      expect(fieldsOf({ ...DEPLOY, proxy: { ...px, listenHost: a } }), a).toEqual(['deploy.proxy.listenHost']);
    for (const a of ['10.0.0.1', '192.168.64.1', '172.17.0.1', '127.0.0.1'])
      expect(fieldsOf({ ...DEPLOY, proxy: { ...px, listenHost: a } }), a).toEqual([]);
  });

  it('review m9: the seat box address is an optional IPv4 literal', () => {
    const seat = DEPLOY.seatBox;
    expect(fieldsOf({ ...DEPLOY, seatBox: { ...seat, address: '192.168.64.2' } })).toEqual([]);
    for (const a of ['seat.local', '192.168.64.2:22', ''])
      expect(fieldsOf({ ...DEPLOY, seatBox: { ...seat, address: a } }), a).toEqual(['deploy.seatBox.address']);
  });

  it('v0.7 (request V7-10b §4): a key-route deployment names its key file and builds no seat box', () => {
    const key = {
      modelKey: { file: '/etc/asf/model-key', secretRef: 'model-key' },
      modelAccount: { spendLimitUsd: 300, tierUsd: 500, checkedOn: '2026-11-20', dedicated: true },
      harness: { digests: { '2.1.3': `sha256:${'a'.repeat(64)}` } },
      meter: { usage: { anthropic: false } },
    };
    expect(fieldsOf({ ...DEPLOY, seatBox: undefined, ...key })).toEqual([]);
    expect(fieldsOf({ ...DEPLOY, ...key })).toEqual(['deploy.seatBox']);
    expect(fieldsOf({ ...DEPLOY, seatBox: undefined, ...key, harness: { digests: { '2.1.3': 'abc' } } })).toEqual([
      'deploy.harness.digests.2.1.3',
    ]);
    expect(fieldsOf({ ...DEPLOY, seatBox: undefined, ...key, meter: { usage: { other: true } } })).not.toEqual([]);
    expect(
      fieldsOf({ ...DEPLOY, seatBox: undefined, ...key, modelKey: { file: 'relative', secretRef: 'model-key' } }),
    ).not.toEqual([]);
  });

  it('a sandbox needs its proxy and its seat box; the seat key is not the v0.1 runner key', () => {
    expect(fieldsOf({ ...DEPLOY, seatBox: undefined })).toEqual(['deploy.seatBox']);
    expect(fieldsOf({ ...DEPLOY, proxy: null })).toEqual(['deploy.proxy']);
    expect(fieldsOf({ ...DEPLOY, seatBox: { ...DEPLOY.seatBox, sshKeyPath: VALID.vm.sshKeyPath } })).toEqual([
      'deploy.seatBox.sshKeyPath',
    ]);
    expect(
      (() => {
        try {
          parseServiceConfig({ ...VALID, ports: { api: 7461, mcp: 7470 }, deploy: DEPLOY });
          return [];
        } catch (e) {
          return (e as ServiceConfigError).fields;
        }
      })(),
    ).toEqual(['deploy.proxy.seatPort']);
  });
});

// AU-11: the daily run cap has one source of truth (this parser); named instances keep their own mirrors.
describe('AU-11: dailyRunCap by mode, mirrorRoot', () => {
  const local = { ...VALID, deploy: { mode: 'local' } };
  it('absent: 1000 in local mode, 10 otherwise (as before); a number always wins', () => {
    expect(parseServiceConfig(local).dailyRunCap).toBe(LOCAL_DAILY_RUN_CAP);
    expect(LOCAL_DAILY_RUN_CAP).toBe(1000);
    expect(parseServiceConfig(VALID).dailyRunCap).toBe(DEFAULT_DAILY_RUN_CAP);
    expect(defaultDailyRunCap(undefined)).toBe(10);
    expect(defaultDailyRunCap('local')).toBe(1000);
    expect(parseServiceConfig({ ...local, dailyRunCap: 10 }).dailyRunCap).toBe(10);
    expect(parseServiceConfig({ ...local, dailyRunCap: 0 }).dailyRunCap).toBe(0);
    expect(parseServiceConfig({ ...VALID, dailyRunCap: 1000 }).dailyRunCap).toBe(1000);
  });

  it('a cap over 1000, negative or fractional is refused, never clamped', () => {
    expect(MAX_DAILY_RUN_CAP).toBe(1000);
    for (const bad of [1001, -1, 2.5, '50']) {
      expect(
        codeOf(() => parseServiceConfig({ ...local, dailyRunCap: bad })),
        String(bad),
      ).toBe('invalid');
    }
  });

  it('mirrorRoot: absent as before; an absolute folder is taken; a relative one is refused', () => {
    expect(parseServiceConfig(VALID).mirrorRoot).toBeUndefined();
    const root = '/home/octo/.local/share/asf/instances/acme/mirrors';
    expect(parseServiceConfig({ ...VALID, mirrorRoot: root }).mirrorRoot).toBe(root);
    expect(codeOf(() => parseServiceConfig({ ...VALID, mirrorRoot: 'mirrors' }))).toBe('invalid');
  });
});

// Decision 93: `run.maxLiveSteps`. One Lima VM per live step, so a value above the slot VMs (`vm`
// plus `vm.slots`, local mode only) is refused with its reason, never clamped.
describe('decision 93: run.maxLiveSteps', () => {
  const local = { ...VALID, deploy: { mode: 'local' } };

  it('absent, or an empty block, is 1: behaviour is unchanged by default', () => {
    expect(BUILT_LIVE_STEPS).toBe(1);
    expect(parseServiceConfig(VALID).run).toEqual({ maxLiveSteps: 1 });
    expect(parseServiceConfig(local).run).toEqual({ maxLiveSteps: 1 });
    expect(parseServiceConfig({ ...local, run: {} }).run).toEqual({ maxLiveSteps: 1 });
    expect(parseServiceConfig({ ...local, run: { maxLiveSteps: 1 } }).run).toEqual({ maxLiveSteps: 1 });
  });

  const slot2 = { sshTarget: 'asf-ctl@asf-2-vm', sshKeyPath: '/home/octo/.config/asf/vm_ed25519-2' };
  const twoVms = { ...local, vm: { ...VALID.vm, slots: [slot2] } };

  it('above 1 is refused outside local mode, naming the field', () => {
    for (const n of [2, 4, MAX_LIVE_STEPS]) {
      try {
        parseServiceConfig({ ...VALID, vm: { ...VALID.vm, slots: [slot2] }, run: { maxLiveSteps: n } });
        expect.unreachable(String(n));
      } catch (e) {
        expect(e).toBeInstanceOf(ServiceConfigError);
        expect((e as ServiceConfigError).code).toBe('invalid');
        expect((e as ServiceConfigError).fields).toEqual(['run.maxLiveSteps']);
        expect((e as Error).message).toContain('local mode only, one Lima VM per slot (decision 93)');
        expect((e as Error).message).toContain('Set it to 1 or delete the line');
      }
    }
  });

  it('above the slot VMs in local mode is refused, naming the field and the missing slot VM', () => {
    for (const [base, n] of [
      [local, 2],
      [local, MAX_LIVE_STEPS],
      [twoVms, 3],
    ] as const) {
      try {
        parseServiceConfig({ ...base, run: { maxLiveSteps: n } });
        expect.unreachable(String(n));
      } catch (e) {
        expect(e).toBeInstanceOf(ServiceConfigError);
        expect((e as ServiceConfigError).code).toBe('invalid');
        expect((e as ServiceConfigError).fields).toEqual(['run.maxLiveSteps']);
        expect((e as Error).message).toContain('own slot VM (decision 93)');
        expect((e as Error).message).toContain('scripts/poc-setup.sh --slots <n>');
      }
    }
  });

  it('up to the slot VMs in local mode is taken: one VM per slot', () => {
    expect(parseServiceConfig({ ...twoVms, run: { maxLiveSteps: 2 } }).run).toEqual({ maxLiveSteps: 2 });
    expect(parseServiceConfig({ ...twoVms, run: { maxLiveSteps: 2 } }).vm.slots).toEqual([slot2]);
    // Slot VMs without the setting change nothing: one step at once.
    expect(parseServiceConfig(twoVms).run).toEqual({ maxLiveSteps: 1 });
    const four = {
      ...local,
      vm: {
        ...VALID.vm,
        slots: [2, 3, 4].map((k) => ({ sshTarget: `asf-ctl@asf-${k}-vm`, sshKeyPath: `/k/vm_ed25519-${k}` })),
      },
    };
    expect(parseServiceConfig({ ...four, run: { maxLiveSteps: MAX_LIVE_STEPS } }).run).toEqual({
      maxLiveSteps: MAX_LIVE_STEPS,
    });
    expect(liveStepsProblem(1, { local: false, slotVms: 1 })).toBeNull();
    expect(liveStepsProblem(2, { local: true, slotVms: 2 })).toBeNull();
    expect(liveStepsProblem(2, { local: true, slotVms: 1 })).toContain('run.maxLiveSteps');
    expect(liveStepsProblem(2, { local: false, slotVms: 2 })).toContain('local mode only');
  });

  it('slot VMs sharing a target or a key, or more than three, are refused', () => {
    const shared = [
      { ...VALID.vm, slots: [{ ...slot2, sshTarget: VALID.vm.sshTarget }] },
      { ...VALID.vm, slots: [{ ...slot2, sshKeyPath: VALID.vm.sshKeyPath }] },
      { ...VALID.vm, slots: [slot2, slot2] },
      { ...VALID.vm, slots: [2, 3, 4, 5].map((k) => ({ sshTarget: `asf-ctl@asf-${k}-vm`, sshKeyPath: `/k/${k}` })) },
      { ...VALID.vm, slots: [{ ...slot2, sshKeyPath: 'vm_ed25519-2' }] },
      { ...VALID.vm, slots: [{ ...slot2, extra: 1 }] },
    ];
    for (const vm of shared) {
      expect(
        codeOf(() => parseServiceConfig({ ...local, vm })),
        JSON.stringify(vm),
      ).toBe('invalid');
    }
  });

  it('zero, negative, fractional, too large, a string or an unknown key is refused', () => {
    for (const run of [
      { maxLiveSteps: 0 },
      { maxLiveSteps: -1 },
      { maxLiveSteps: 1.5 },
      { maxLiveSteps: MAX_LIVE_STEPS + 1 },
      { maxLiveSteps: '1' },
      { maxLiveSteps: 1, maxConcurrent: 2 },
      null,
    ]) {
      expect(
        codeOf(() => parseServiceConfig({ ...local, run })),
        JSON.stringify(run),
      ).toBe('invalid');
    }
  });

  it('loadServiceConfig reads the block from service.yaml and refuses 2 with the reason', async () => {
    const base = [
      'controlRepo: octo/my-app',
      'owner: { login: octo, id: 4242 }',
      'githubApp: { appId: 12, clientId: Iv1.abc123, privateKeyPath: /k/app.pem }',
      'identityApp: { clientId: Iv1.identity }',
      "postgres: { url: 'postgresql://asf@localhost/asf?host=/tmp/pg' }",
      'vm: { sshTarget: asf-ctl@lima-asf, sshKeyPath: /k/vm }',
      'harnessBinaryPath: /opt/asf/harness/2.1.7/claude',
      'deploy: { mode: local, clientWork: false }',
    ].join('\n');
    const one = await file('live-1.yaml', `${base}\nrun:\n  maxLiveSteps: 1\n`);
    expect((await loadServiceConfig(one, '/home/octo')).run).toEqual({ maxLiveSteps: 1 });
    const two = await file('live-2.yaml', `${base}\nrun:\n  maxLiveSteps: 2\n`);
    await expect(loadServiceConfig(two, '/home/octo')).rejects.toThrow(/own slot VM \(decision 93\)/);
    const slotted = base.replace(
      'vm: { sshTarget: asf-ctl@lima-asf, sshKeyPath: /k/vm }',
      'vm:\n  sshTarget: asf-ctl@lima-asf\n  sshKeyPath: /k/vm\n  slots:\n    - { sshTarget: asf-ctl@asf-2-vm, sshKeyPath: /k/vm-2 }',
    );
    const withSlot = await file('live-2-slot.yaml', `${slotted}\nrun:\n  maxLiveSteps: 2\n`);
    const parsed = await loadServiceConfig(withSlot, '/home/octo');
    expect(parsed.run).toEqual({ maxLiveSteps: 2 });
    expect(parsed.vm.slots).toEqual([{ sshTarget: 'asf-ctl@asf-2-vm', sshKeyPath: '/k/vm-2' }]);
  });
});

describe('Remote MCP door (spec 3.1): mcp.public', () => {
  const ISSUER = 'https://github.com/login/oauth';
  const V = {
    ...VALID,
    identityApp: { clientId: 'Iv23liIDENTITY' },
    oauth: { issuer: ISSUER, clientId: 'Iv23liIDENTITY', mode: 'direct' },
  };
  const PUB = { url: 'https://factory.example.com', clientId: 'Iv23liREMOTE' };

  /** The refusal's fields and message (never a value). */
  function refusal(raw: unknown): { code: string; fields: string[]; message: string } {
    try {
      parseServiceConfig(raw);
    } catch (e) {
      if (!(e instanceof ServiceConfigError)) throw e;
      return { code: e.code, fields: e.fields, message: e.message };
    }
    throw new Error('accepted');
  }

  it('the block round-trips with its defaults; absent, nothing is set', () => {
    const c = parseServiceConfig({ ...V, mcp: { public: PUB } });
    expect(c.mcp).toEqual({
      public: { url: 'https://factory.example.com', clientId: 'Iv23liREMOTE', port: 7465, origins: [] },
    });
    const full = { ...PUB, url: 'https://factory.example.com/', port: 7466, origins: ['https://claude.ai'] };
    const again = parseServiceConfig({ ...V, mcp: { public: full } });
    expect(again.mcp?.public).toEqual({ ...full, url: 'https://factory.example.com' });
    // Parsed twice (the OFS merge parses the host file's block again): the same.
    expect(parseServiceConfig({ ...V, mcp: again.mcp }).mcp).toEqual(again.mcp);
    expect(parseServiceConfig(V)).not.toHaveProperty('mcp');
    expect(parseServiceConfig({ ...V, mcp: {} }).mcp).toEqual({});
  });

  it('each refusal names its field, with the reason, never a value', () => {
    const cases: [unknown, string, RegExp][] = [
      [{ ...V, mcp: { public: { ...PUB, url: 'http://factory.example.com' } } }, 'mcp.public.url', /must be https/],
      [{ ...V, mcp: { public: { ...PUB, url: 'https://factory.example.com/mcp' } } }, 'mcp.public.url', /origin only/],
      [{ ...V, mcp: { public: { ...PUB, url: 'https://127.0.0.1' } } }, 'mcp.public.url', /./],
      [{ ...V, mcp: { public: { ...PUB, origins: ['https://*.claude.ai'] } } }, 'mcp.public.origins.0', /./],
      [{ ...V, mcp: { public: { ...PUB, secret: 'x' } } }, 'mcp.public', /./],
      [{ ...V, mcp: { public: PUB, path: '/x' } }, 'mcp', /./],
      [{ ...VALID, mcp: { public: PUB } }, 'oauth', /oauth required with mcp\.public/],
      [
        { ...V, oauth: { ...V.oauth, issuer: 'http://127.0.0.1:4567', clientId: 'test' }, mcp: { public: PUB } },
        'oauth.issuer',
        /must be https:\/\/github\.com\/login\/oauth with mcp\.public/,
      ],
      [{ ...V, mcp: { public: { ...PUB, clientId: 'Iv1.abc123' } } }, 'mcp.public.clientId', /the factory App/],
      [{ ...V, mcp: { public: { ...PUB, clientId: 'Iv23liIDENTITY' } } }, 'mcp.public.clientId', /identityApp/],
      [{ ...V, mcp: { public: { ...PUB, port: 7461 } } }, 'mcp.public.port', /ports\.api and ports\.mcp/],
      [{ ...V, mcp: { public: { ...PUB, port: 7462 } } }, 'mcp.public.port', /ports\.api and ports\.mcp/],
      [{ ...V, mcp: { public: { ...PUB, port: 7463 } } }, 'mcp.public.port', /accept page's port/],
      [{ ...V, mcp: { public: { ...PUB, port: 7475 } } }, 'mcp.public.port', /port block/],
      [{ ...V, mcp: { public: { ...PUB, port: 70000 } } }, 'mcp.public.port', /./],
    ];
    for (const [raw, field, why] of cases) {
      const r = refusal(raw);
      expect(r.code, field).toBe('invalid');
      expect(r.fields, field).toContain(field);
      if (r.fields.length === 1 && field.startsWith('mcp.public.') && !field.endsWith('.0')) {
        expect(r.message, field).toMatch(why);
      }
      expect(r.message).not.toContain('Iv23liREMOTE');
    }
    // The refinement's reasons are in the message.
    expect(refusal({ ...VALID, mcp: { public: PUB } }).message).toMatch(/oauth required with mcp\.public/);
  });

  it('mode: proxy still refuses to start, whichever key sets it', () => {
    const proxy = refusal({ ...V, oauth: { ...V.oauth, mode: 'proxy' }, mcp: { public: PUB } });
    expect(proxy).toMatchObject({ code: 'invalid', fields: ['oauth.mode'] });
    expect(proxy.message).toMatch(/oauth\.mode must be direct with mcp\.public/);
    const spike = refusal({
      ...V,
      oauth: { issuer: ISSUER, clientId: 'Iv23liIDENTITY' },
      spikeS3: { mcpAuthMode: 'proxy' },
      mcp: { public: PUB },
    });
    expect(spike).toMatchObject({ code: 'invalid', fields: ['spikeS3.mcpAuthMode'] });
    // `oauth.mode: direct` wins over the spike's answer, as at start.
    const direct = { ...V, spikeS3: { mcpAuthMode: 'proxy' }, mcp: { public: PUB } };
    expect(parseServiceConfig(direct).mcp?.public?.port).toBe(7465);
    // Without the block, proxy is refused at door start as before, not here.
    expect(parseServiceConfig({ ...V, oauth: { ...V.oauth, mode: 'proxy' } }).oauth?.mode).toBe('proxy');
  });

  it("refuses the accept page's, the hooks route's and the seat proxy's ports; port 0 (tests) skips the port rules", () => {
    const accept = { url: 'https://accept.example.com', oauthClient: 'identity' };
    const withAccept = (listen?: { host: '127.0.0.1'; port: number }) => ({
      ...V,
      ports: { api: 7461, mcp: 7462 },
      deploy: { mode: 'local', clientWork: false, accept: { ...accept, ...(listen ? { listen } : {}) } },
      mcp: { public: { ...PUB, port: 7466 } },
    });
    expect(parseServiceConfig(withAccept()).mcp?.public?.port).toBe(7466);
    expect(refusal(withAccept({ host: '127.0.0.1', port: 7466 })).message).toMatch(/deploy\.accept\.listen\.port/);
    // A non-default instance (AU-11: its own port block) must move the public port with it.
    const second = { ...V, ports: { api: 7471, mcp: 7472 } };
    expect(refusal({ ...second, mcp: { public: PUB } }).fields).toEqual(['mcp.public.port']);
    expect(parseServiceConfig({ ...second, mcp: { public: { ...PUB, port: 7475 } } }).mcp?.public?.port).toBe(7475);
    expect(parseServiceConfig({ ...V, ports: { api: 0, mcp: 0 }, mcp: { public: { ...PUB, port: 0 } } }).mcp).toEqual({
      public: { ...PUB, port: 0, origins: [] },
    });
  });

  it('loadServiceConfig reads the block as the runbook writes it', async () => {
    const base = [
      'controlRepo: octo/my-app',
      'owner: { login: octo, id: 4242 }',
      'githubApp: { appId: 12, clientId: Iv1.abc123, privateKeyPath: /k/app.pem }',
      'identityApp: { clientId: Iv23liIDENTITY }',
      "postgres: { url: 'postgresql://asf@localhost/asf?host=/tmp/pg' }",
      'vm: { sshTarget: asf-ctl@lima-asf, sshKeyPath: /k/vm }',
      'harnessBinaryPath: /opt/asf/harness/2.1.7/claude',
      'oauth: { issuer: "https://github.com/login/oauth", clientId: Iv23liIDENTITY, mode: direct }',
      'mcp:',
      '  public:',
      '    url: https://factory.example.com',
      '    clientId: Iv23liREMOTE',
      '    port: 7465',
      '    origins: []',
      '',
    ].join('\n');
    const c = await loadServiceConfig(await file('mcp-public.yaml', base), '/home/octo');
    expect(c.mcp?.public).toEqual({
      url: 'https://factory.example.com',
      clientId: 'Iv23liREMOTE',
      port: 7465,
      origins: [],
    });
    const proxy = base.replace('mode: direct', 'mode: proxy');
    await expect(loadServiceConfig(await file('mcp-public-proxy.yaml', proxy), '/home/octo')).rejects.toMatchObject({
      code: 'invalid',
      fields: ['oauth.mode'],
    });
  });
});

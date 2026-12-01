import { execFileSync } from 'node:child_process';
import { chmod, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  checkPostgresUrl,
  loadServiceConfig,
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

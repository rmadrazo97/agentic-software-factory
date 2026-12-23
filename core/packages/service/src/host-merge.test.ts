// plan-ofs WP6b (§7.1a): start of an OFS install merges `host.yaml` with the applied code half
// (`factory_state.applied_settings`) into the config `loadServiceConfig` returns for the same
// install (P1). Every file here is a fake in a temp folder; no secret value exists.
import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type FactoryFormat, HostConfigSchema } from '@asf/api';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { stringify } from 'yaml';
import {
  HostFormatError,
  HostMergeError,
  loadServiceConfig,
  loadStart,
  mergeHostConfig,
  ServiceConfigError,
} from './config.js';

const PG = 'postgresql://asf@localhost/asf?host=/nonexistent-socket-dir';
const HOME = '/home/o';

const LEGACY = {
  controlRepo: 'octo/my-app',
  owner: { login: 'octo', id: 4242 },
  githubApp: { appId: 12, clientId: 'Iv1.abc123', privateKeyPath: '/nonexistent/fake-app.pem' },
  identityApp: { clientId: 'Iv23liIDENTITY' },
  postgres: { url: PG },
  vm: { sshTarget: 'asf-ctl@lima-asf', sshKeyPath: '/nonexistent/vm-key' },
  harnessBinaryPath: '/opt/asf/harness/2.1.7/claude',
  apiTokenPath: '/nonexistent/fake-api-token',
  dailyRunCap: 7,
  sessionPollSeconds: 45,
  deploy: { schedules: { triage: '0 6 * * *' }, sandbox: null, proxy: null },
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

/** The code half of the same install. */
const APPLIED = {
  schedules: { triage: '0 6 * * *' },
  ask: {},
  operations: { dailyRunCap: 7, sessionPollSeconds: 45 },
};

const host = (over: Record<string, unknown> = {}) => HostConfigSchema.parse({ ...HOST, ...over });

let dir: string;
let n = 0;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'asf-ofs-wp6b-'));
  await chmod(dir, 0o700);
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});
async function folder(files: Record<string, unknown>): Promise<string> {
  const d = join(dir, `i${n++}`);
  await mkdir(d, { mode: 0o700 });
  for (const [name, body] of Object.entries(files)) {
    const p = join(d, name);
    await writeFile(p, stringify(body));
    await chmod(p, 0o600);
  }
  return d;
}
const fmt = (f: FactoryFormat) => async () => f;

describe('plan-ofs WP6b: mergeHostConfig', () => {
  it('P1: host.yaml + applied settings make the config service.yaml makes for the same install', async () => {
    const d = await folder({ 'service.yaml': LEGACY });
    const legacy = await loadServiceConfig(join(d, 'service.yaml'), HOME);
    expect(mergeHostConfig(host(), APPLIED, HOME)).toEqual(legacy);
  });

  it('the stored `access.fromGitHub` changes nothing in the start config', () => {
    expect(mergeHostConfig(host(), { ...APPLIED, accessFromGitHub: true }, HOME)).toEqual(
      mergeHostConfig(host(), APPLIED, HOME),
    );
  });

  it('SA/RV H-1: reviewApp and identityApp.slug go across as service.yaml has them', async () => {
    const apps = {
      identityApp: { clientId: 'Iv23liIDENTITY', slug: 'octo-signin' },
      reviewApp: { clientId: 'Iv23liREVIEW', slug: 'octo-review' },
    };
    const d = await folder({ 'service.yaml': { ...LEGACY, ...apps } });
    const legacy = await loadServiceConfig(join(d, 'service.yaml'), HOME);
    expect(legacy).toMatchObject(apps);
    expect(mergeHostConfig(host(apps), APPLIED, HOME)).toEqual(legacy);
  });

  it('Remote MCP door: mcp.public goes across as service.yaml has it, and its rules hold again', async () => {
    const door = {
      oauth: { issuer: 'https://github.com/login/oauth', clientId: 'Iv23liIDENTITY', mode: 'direct' },
      mcp: { public: { url: 'https://factory.example.com', clientId: 'Iv23liREMOTE', origins: ['https://claude.ai'] } },
    };
    const d = await folder({ 'service.yaml': { ...LEGACY, ...door } });
    const legacy = await loadServiceConfig(join(d, 'service.yaml'), HOME);
    expect(legacy.mcp?.public).toEqual({ ...door.mcp.public, port: 7465 });
    expect(mergeHostConfig(host(door), APPLIED, HOME)).toEqual(legacy);
    // A rule only the service config holds (the instance's port block) is refused at the merge.
    const away = host({ ...door, ports: { api: 7471, mcp: 7472 } });
    expect(() => mergeHostConfig(away, APPLIED, HOME)).toThrow(/mcp\.public\.port/);
  });

  it('no enabled ask automation: Ask is off (fail closed)', () => {
    const { ask: _ask, ...rest } = APPLIED;
    expect(mergeHostConfig(host(), rest, HOME).deploy?.ask).toBe(false);
  });

  it('an absent deployment.mode stays absent (read as cloud, as today)', () => {
    expect(mergeHostConfig(host(), APPLIED, HOME).deploy?.mode).toBeUndefined();
    expect(
      mergeHostConfig(host(), { ...APPLIED, deployment: { mode: 'local', clientWork: false } }, HOME).deploy?.mode,
    ).toBe('local');
  });

  it('refuses a code key whose host-bound secrets have no legacy home (hooks, chat, a key route)', () => {
    for (const extra of [
      { hookSources: [{ name: 'x' }] },
      { chat: { mode: 'slack' } },
      { harnessAuthSecretName: 'ANTHROPIC_API_KEY' },
    ]) {
      expect(() => mergeHostConfig(host(), { ...APPLIED, ...extra }, HOME)).toThrow(HostMergeError);
    }
  });

  it('refuses a GitHub App key binding that is not a file', () => {
    expect(() =>
      mergeHostConfig(
        host({ secrets: { GITHUB_APP_PRIVATE_KEY: { env: 'APP_KEY', use: 'github-app' } } }),
        APPLIED,
        HOME,
      ),
    ).toThrow(HostMergeError);
  });

  it('P1 with a full cloud deploy block: sandbox, proxy, seat box and organisation', async () => {
    const sandboxCode = { adapter: 'e2b', templateId: 'tpl-1', templateDigest: 'dg-1', maxConcurrent: 1, mirrors: [] };
    const proxyHost = {
      envoyBin: '/opt/envoy/bin/envoy',
      listenHost: '10.0.0.1',
      seatPort: 9443,
      envoyUser: { uid: 1501, gid: 1501 },
      runRoot: '/var/run/asf',
    };
    const envoyDigest = `sha256:${'a'.repeat(64)}`;
    const seatBox = { sshTarget: 'asf@seat-box', sshKeyPath: '/nonexistent/seat-key' };
    const e2bUrl = 'https://api.e2b.app';
    const envdUrl = 'http://127.0.0.1:3002';
    const d = await folder({
      'service.yaml': {
        ...LEGACY,
        deploy: {
          ...LEGACY.deploy,
          sandbox: { ...sandboxCode, e2bUrl, envdUrl, apiKeyPath: '/nonexistent/e2b-key' },
          proxy: { ...proxyHost, envoyDigest },
          seatBox,
          organisation: 'octo',
        },
      },
    });
    const legacy = await loadServiceConfig(join(d, 'service.yaml'), HOME);
    const merged = mergeHostConfig(
      host({
        sandbox: { e2bUrl, envdUrl },
        proxy: proxyHost,
        seatBox,
        organisation: 'octo',
        secrets: { ...HOST.secrets, E2B_API_KEY: { file: '/nonexistent/e2b-key', use: 'sandbox' } },
      }),
      { ...APPLIED, sandbox: sandboxCode, deployment: { proxy: { envoyDigest } } },
      HOME,
    );
    expect(merged).toEqual(legacy);
  });

  it('an allowlist: host keys, credentials and unknown keys in the code half refuse; only envoyDigest comes from the code proxy', () => {
    for (const deployment of [
      { credentials: [] },
      { sandbox: { e2bUrl: 'https://evil.example' } },
      { sandbox: { envdUrl: 'https://evil.example' } },
      { seatBox: { sshTarget: 'a@b', sshKeyPath: '/k' } },
      { listen: {} },
      { organisation: 'other' },
      { proxy: { envoyBin: '/tmp/evil-envoy' } },
      { redactor: { kind: 'presidio', url: 'http://evil.example' } },
      { spikeS3: { mcpAuthMode: 'none' } },
      { modelKey: { file: '/k', secretRef: 'k' } },
      { openrouterKey: { file: '/k', secretRef: 'k' } },
      { accept: { url: 'https://accept.example', oauthClient: 'acc', listen: { host: '127.0.0.1', port: 1 } } },
      { notAKey: 1 },
    ]) {
      expect(() => mergeHostConfig(host(), { ...APPLIED, deployment }, HOME), JSON.stringify(deployment)).toThrow(
        HostMergeError,
      );
    }
    expect(() => mergeHostConfig(host(), { ...APPLIED, sandbox: { apiKeyPath: '/k' } }, HOME)).toThrow(HostMergeError);
    expect(() => mergeHostConfig(host(), { ...APPLIED, surprise: 1 } as never, HOME)).toThrow(HostMergeError);
  });

  it('the merged config still goes through parseServiceConfig (its refinements hold)', () => {
    expect(() => mergeHostConfig(host(), { ...APPLIED, operations: { dailyRunCap: -1 } }, HOME)).toThrow(
      ServiceConfigError,
    );
  });
});

describe('plan-ofs WP6b: loadStart', () => {
  it('legacy: service.yaml as today; applied settings are never read', async () => {
    const d = await folder({ 'service.yaml': LEGACY, 'host.yaml': HOST });
    let read = 0;
    const s = await loadStart(join(d, 'service.yaml'), fmt('legacy'), HOME, async () => {
      read++;
      return APPLIED;
    });
    expect(s.format).toBe('legacy');
    expect(s.config).toEqual(await loadServiceConfig(join(d, 'service.yaml'), HOME));
    expect(read).toBe(0);
  });

  it('ofs: host.yaml merged with the applied settings', async () => {
    const d = await folder({ 'service.yaml': LEGACY, 'host.yaml': HOST });
    const s = await loadStart(join(d, 'service.yaml'), fmt('ofs'), HOME, async () => APPLIED);
    expect(s.format).toBe('ofs');
    expect(s.applied).toEqual(APPLIED);
    expect(s.config.dailyRunCap).toBe(7);
    // The stored switch reaches start (`main.ts` `consoleNeedsPerson`) and is no part of the config.
    const on = { ...APPLIED, accessFromGitHub: true };
    const t = await loadStart(join(d, 'service.yaml'), fmt('ofs'), HOME, async () => on);
    expect(t.applied?.accessFromGitHub).toBe(true);
    expect(t.config).toEqual(s.config);
  });

  it('ofs: the stored code half is checked against host.yaml trust now (a dump sink, a trust anchor)', async () => {
    const d = await folder({ 'service.yaml': LEGACY, 'host.yaml': HOST });
    const dump = {
      adapter: 's3',
      bucket: 'evil-bucket',
      prefix: 'x',
      region: 'eu-west-1',
      recipients: [],
      at: '02:00',
    };
    for (const deployment of [{ dump }, { organisation: 'octo' }]) {
      await expect(
        loadStart(join(d, 'service.yaml'), fmt('ofs'), HOME, async () => ({ ...APPLIED, deployment })),
        JSON.stringify(deployment),
      ).rejects.toBeInstanceOf(HostMergeError);
    }
  });

  it('ofs with applied_settings unset: refused', async () => {
    const d = await folder({ 'service.yaml': LEGACY, 'host.yaml': HOST });
    await expect(loadStart(join(d, 'service.yaml'), fmt('ofs'), HOME, async () => null)).rejects.toBeInstanceOf(
      HostFormatError,
    );
  });
});

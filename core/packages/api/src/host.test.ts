// plan-ofs WP6a (§7.2, §7.3): `host.yaml`'s schema, its typed secret bindings, `trust.*`, and the
// `moved-to-code` table. Every secret here is a fake name or path; no value is read.
import { describe, expect, it } from 'vitest';
import { DeploySchema } from './deploy.js';
import {
  GITHUB_APP_KEY_SECRET,
  HOST_MOVED_KEYS,
  HostConfigSchema,
  hostMovedKeys,
  LEGACY_DEPLOY_KEYS,
  reviewAppClashes,
  SECRET_USES,
  SERVICE_SECRET_USES,
  SecretBindingSchema,
} from './host.js';

const HOST = {
  controlRepo: 'octo/factory-control',
  owner: { login: 'octo', id: 4242 },
  githubApp: { appId: 12, clientId: 'Iv1.abc123' },
  identityApp: { clientId: 'Iv23liIDENTITY' },
  postgres: { url: 'postgresql://asf@localhost/asf?host=/home/octo/.local/state/asf/pg' },
  vm: { sshTarget: 'asf-ctl@lima-asf', sshKeyPath: '/home/octo/.lima/_config/user' },
  harnessBinaryPath: '/opt/asf/harness/2.1.7/claude',
  secrets: {
    [GITHUB_APP_KEY_SECRET]: { file: '/home/octo/.config/asf/fake-app.pem', use: 'github-app' },
    ASF_API_TOKEN: { file: '/home/octo/.config/asf/fake-cli-token', use: 'door-cli' },
  },
};

const errs = (raw: unknown): string[] => {
  const r = HostConfigSchema.safeParse(raw);
  return r.success ? [] : r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`);
};

describe('plan-ofs §7.2: HostConfigSchema', () => {
  it('takes the bindings, trust anchors, trust lists and secret bindings, with defaults', () => {
    const h = HostConfigSchema.parse({
      ...HOST,
      organisation: 'octo',
      oauth: { issuer: 'https://github.com/login/oauth', clientId: 'Iv23liIDENTITY', mode: 'proxy' },
      trust: {
        dumpSinks: [{ bucket: 'acme-dumps', recipients: [`age1${'q'.repeat(58)}`] }],
        pageOrigins: ['https://hooks.example.com'],
        imageRepositories: ['ghcr.io/acme/asf'],
        modelUpstreams: ['anthropic'],
      },
      vm: { ...HOST.vm, slots: [{ sshTarget: 'asf-ctl@lima-asf-2', sshKeyPath: '/home/octo/.lima/_config/user2' }] },
      sandbox: { e2bUrl: 'http://127.0.0.1:3000' },
      seatBox: { sshTarget: 'asf-seat@lima-asf', sshKeyPath: '/home/octo/.config/asf/seat-key' },
      listen: { host: '10.0.0.2', names: ['factory.internal.example'] },
      hooks: { listen: { host: '127.0.0.1', port: 7464 } },
      redactor: { url: 'http://presidio.internal:5002' },
      secrets: {
        ...HOST.secrets,
        NPM_READ_TOKEN: { file: '/home/octo/.config/asf/keys/fake-npm', use: 'run', hosts: ['registry.npmjs.org'] },
        ANTHROPIC_API_KEY: { file: '/home/octo/.config/asf/keys/fake-anthropic', use: 'model' },
        ALERT_SIGNING_KEY: { env: 'ASF_ALERT_SECRET', use: 'hook' },
        E2B_API_KEY: { secretRef: 'e2b-key', use: 'sandbox' },
      },
    });
    expect(h.controlRepo).toEqual({ owner: 'octo', name: 'factory-control' });
    expect(h.ports).toEqual({ api: 7461, mcp: 7462 });
    expect(h.workerId).toBe('asf-service');
    expect(HostConfigSchema.parse(HOST).trust).toEqual({});
  });

  it('is strict: an unknown key is refused', () => {
    expect(errs({ ...HOST, colour: 'blue' })).not.toEqual([]);
  });

  it('refuses telemetry (row 38: the OTEL_* environment only)', () => {
    expect(errs({ ...HOST, telemetry: { enabled: true } })).not.toEqual([]);
    expect(hostMovedKeys({ telemetry: {} })).toMatchObject([{ path: 'telemetry', kind: 'env' }]);
  });

  it('needs the factory App key as a use: github-app binding (row 33)', () => {
    const { [GITHUB_APP_KEY_SECRET]: _, ...rest } = HOST.secrets;
    expect(errs({ ...HOST, secrets: rest })).toContain(`secrets.${GITHUB_APP_KEY_SECRET}: required (use: github-app)`);
    expect(
      errs({
        ...HOST,
        secrets: {
          ...HOST.secrets,
          [GITHUB_APP_KEY_SECRET]: { file: '/k/fake.pem', use: 'run', hosts: ['a.example.com'] },
        },
      }),
    ).toContain(`secrets.${GITHUB_APP_KEY_SECRET}.use: must be github-app`);
  });

  it('keeps only the host half of the split keys (rows 11, 12, 26, 31)', () => {
    expect(errs({ ...HOST, sandbox: { e2bUrl: 'http://127.0.0.1:3000', templateId: 't' } })).not.toEqual([]);
    expect(
      errs({
        ...HOST,
        proxy: {
          envoyBin: '/opt/envoy',
          listenHost: '10.0.0.1',
          seatPort: 7470,
          envoyUser: { uid: 990, gid: 990 },
          runRoot: '/var/lib/asf/envoy',
        },
      }),
    ).toEqual([]);
    expect(errs({ ...HOST, hooks: { listen: { host: '127.0.0.1', port: 7464 }, sources: [] } })).not.toEqual([]);
    expect(errs({ ...HOST, redactor: { url: 'http://presidio.internal:5002', kind: 'presidio' } })).not.toEqual([]);
    expect(
      errs({
        ...HOST,
        redactor: { url: 'http://presidio.internal:5002', anonymizerUrl: 'http://presidio.internal:5001' },
      }),
    ).toEqual([]);
    expect(errs({ ...HOST, hooks: { listen: { host: '127.0.0.1', port: 7464, extra: 1 } } })).not.toEqual([]);
  });

  it('trust lists take origins, buckets and repositories only', () => {
    expect(errs({ ...HOST, trust: { pageOrigins: ['https://hooks.example.com/path'] } })).not.toEqual([]);
    expect(errs({ ...HOST, trust: { pageOrigins: ['http://hooks.example.com'] } })).not.toEqual([]);
    expect(errs({ ...HOST, trust: { imageRepositories: ['ghcr.io/acme/asf:latest'] } })).not.toEqual([]);
    expect(errs({ ...HOST, trust: { anything: [] } })).not.toEqual([]);
  });
});

describe('SA/RV H-1: reviewApp and identityApp.slug', () => {
  const REVIEW = { clientId: 'Iv23liREVIEW', slug: 'acme-factory-review' };

  it('takes a review App and a sign-in App slug; both stay optional', () => {
    const h = HostConfigSchema.parse({
      ...HOST,
      identityApp: { clientId: 'Iv23liIDENTITY', slug: 'acme-factory-signin' },
      reviewApp: REVIEW,
    });
    expect(h.reviewApp).toEqual(REVIEW);
    expect(h.identityApp).toEqual({ clientId: 'Iv23liIDENTITY', kind: 'github-app', slug: 'acme-factory-signin' });
    expect(HostConfigSchema.parse({ ...HOST, reviewApp: { clientId: 'Iv23liREVIEW' } }).reviewApp).toEqual({
      clientId: 'Iv23liREVIEW',
    });
    const bare = HostConfigSchema.parse(HOST);
    expect(bare.reviewApp).toBeUndefined();
    expect(bare.identityApp).toEqual({ clientId: 'Iv23liIDENTITY', kind: 'github-app' });
  });

  it('is strict: no secret, kind or other key on reviewApp; no other key on identityApp', () => {
    expect(errs({ ...HOST, reviewApp: { ...REVIEW, clientSecret: 'fake' } })).not.toEqual([]);
    expect(errs({ ...HOST, reviewApp: { ...REVIEW, secretPath: '/home/octo/.config/asf/fake' } })).not.toEqual([]);
    expect(errs({ ...HOST, reviewApp: { ...REVIEW, kind: 'github-app' } })).not.toEqual([]);
    expect(errs({ ...HOST, reviewApp: {} })).not.toEqual([]);
    expect(errs({ ...HOST, identityApp: { clientId: 'Iv23liIDENTITY', colour: 'blue' } })).not.toEqual([]);
  });

  it('a slug is a link segment only: lowercase letters, digits and hyphens', () => {
    for (const slug of ['Acme', 'acme/../x', 'acme review', '-acme', '', 'a'.repeat(65), 'acme?x=1']) {
      expect(errs({ ...HOST, reviewApp: { clientId: 'Iv23liREVIEW', slug } }), slug).not.toEqual([]);
      expect(errs({ ...HOST, identityApp: { clientId: 'Iv23liIDENTITY', slug } }), slug).not.toEqual([]);
    }
    expect(errs({ ...HOST, reviewApp: { clientId: 'Iv23liREVIEW', slug: 'a'.repeat(64) } })).toEqual([]);
    expect(errs({ ...HOST, reviewApp: { clientId: 'bad client id' } })).not.toEqual([]);
  });

  it('refuses a review client that is the factory App, the sign-in App or the MCP door client', () => {
    expect(errs({ ...HOST, reviewApp: { clientId: HOST.githubApp.clientId } })).toEqual([
      'reviewApp.clientId: must not be the factory App',
    ]);
    expect(errs({ ...HOST, reviewApp: { clientId: HOST.identityApp.clientId } })).toEqual([
      'reviewApp.clientId: must not be identityApp.clientId',
    ]);
    const oauth = { issuer: 'https://idp.example.com', clientId: 'Iv23liDOOR' };
    expect(errs({ ...HOST, oauth, reviewApp: { clientId: 'Iv23liDOOR' } })).toEqual([
      'reviewApp.clientId: must not be oauth.clientId',
    ]);
    // With GitHub as the issuer, the door client is the sign-in App: both messages.
    const github = { issuer: 'https://github.com/login/oauth', clientId: HOST.identityApp.clientId };
    expect(errs({ ...HOST, oauth: github, reviewApp: { clientId: HOST.identityApp.clientId } })).toEqual([
      'reviewApp.clientId: must not be identityApp.clientId',
      'reviewApp.clientId: must not be oauth.clientId',
    ]);
    expect(errs({ ...HOST, oauth: github, reviewApp: REVIEW })).toEqual([]);
  });

  it('refuses a review client that is the remote MCP door App (mcp.public.clientId)', () => {
    const peers = { githubApp: HOST.githubApp, identityApp: HOST.identityApp };
    const mcp = { public: { clientId: 'Iv23liMCPDOOR' } };
    expect(reviewAppClashes({ clientId: 'Iv23liMCPDOOR' }, { ...peers, mcp })).toEqual([
      'must not be mcp.public.clientId',
    ]);
    expect(reviewAppClashes(REVIEW, { ...peers, mcp })).toEqual([]);
    expect(reviewAppClashes({ clientId: 'Iv23liMCPDOOR' }, { ...peers, mcp: {} })).toEqual([]);
    expect(reviewAppClashes({ clientId: 'Iv23liMCPDOOR' }, peers)).toEqual([]);
  });

  it('reviewApp is a host key, not a moved one', () => {
    expect(hostMovedKeys({ reviewApp: REVIEW, identityApp: { clientId: 'x', slug: 'y' } })).toEqual([]);
  });
});

describe('plan-ofs §7.3: typed secret bindings', () => {
  const ok = (b: unknown) => SecretBindingSchema.safeParse(b).success;

  it('knows the thirteen uses, eight of them service-only', () => {
    expect(SECRET_USES).toHaveLength(13);
    expect(SERVICE_SECRET_USES).toHaveLength(8);
  });

  it('names exactly one of file, env and secretRef', () => {
    expect(ok({ file: '/k/fake', use: 'model' })).toBe(true);
    expect(ok({ env: 'ASF_ALERT_SECRET', use: 'hook' })).toBe(true);
    expect(ok({ secretRef: 'e2b-key', use: 'sandbox' })).toBe(true);
    expect(ok({ use: 'model' })).toBe(false);
    expect(ok({ file: '/k/fake', env: 'X', use: 'model' })).toBe(false);
  });

  it('a run binding lists its hosts; no other use does', () => {
    expect(ok({ file: '/k/fake', use: 'run' })).toBe(false);
    expect(ok({ file: '/k/fake', use: 'run', hosts: ['registry.npmjs.org'] })).toBe(true);
    expect(ok({ file: '/k/fake', use: 'model', hosts: ['api.anthropic.com'] })).toBe(false);
    expect(ok({ file: '/k/fake', use: 'run', hosts: ['10.0.0.1'] })).toBe(false);
  });

  it('refuses an unknown use, a relative file and a lower-case name', () => {
    expect(ok({ file: '/k/fake', use: 'anything' })).toBe(false);
    expect(ok({ file: 'keys/fake', use: 'model' })).toBe(false);
    expect(errs({ ...HOST, secrets: { ...HOST.secrets, npm_token: { file: '/k/fake', use: 'model' } } })).not.toEqual(
      [],
    );
  });

  it('a clientId sits only on an oauth-app or slack-oauth binding', () => {
    expect(ok({ file: '/k/fake', use: 'oauth-app', clientId: 'Iv23liX' })).toBe(true);
    expect(ok({ file: '/k/fake', use: 'model', clientId: 'Iv23liX' })).toBe(false);
  });

  it('ports the door token rules: one binding per door use, never one file for two doors', () => {
    const twoCli = { ...HOST.secrets, OTHER: { file: '/k/fake-2', use: 'door-cli' } };
    expect(errs({ ...HOST, secrets: twoCli })).toContain('secrets: at most one binding with use: door-cli');
    const shared = { ...HOST.secrets, SLACK_DOOR: { file: HOST.secrets.ASF_API_TOKEN.file, use: 'door-slack' } };
    expect(errs({ ...HOST, secrets: shared })).toContain('secrets: each door reads its own token file');
    expect(errs({ ...HOST, consoleApiTokenPath: HOST.secrets.ASF_API_TOKEN.file })).toContain(
      'secrets: each door reads its own token file',
    );
  });
});

describe('plan-ofs §7.2: the moved-to-code table', () => {
  it('lists every legacy deploy key', () => {
    expect([...LEGACY_DEPLOY_KEYS].sort()).toEqual(Object.keys(DeploySchema.shape).sort());
    for (const k of LEGACY_DEPLOY_KEYS) expect(HOST_MOVED_KEYS[`deploy.${k}`], k).toBeDefined();
  });

  it.each(Object.entries(HOST_MOVED_KEYS))('%s is refused, naming its destination', (path, moved) => {
    const raw: Record<string, unknown> = {};
    let at = raw;
    const parts = path.split('.');
    for (const p of parts.slice(0, -1)) {
      const next: Record<string, unknown> = {};
      at[p] = next;
      at = next;
    }
    at[parts[parts.length - 1] as string] = 'fake';
    const hits = hostMovedKeys(raw);
    expect(hits).toEqual([{ path, ...moved }]);
    expect(moved.to.length).toBeGreaterThan(0);
  });

  it('behaviour keys go to code; secret files and renamed host keys say their new host key', () => {
    const kinds = (p: string) => HOST_MOVED_KEYS[p]?.kind;
    for (const p of [
      'dailyRunCap',
      'run.maxLiveSteps',
      'sessionPollSeconds',
      'environment',
      'dump',
      'pages',
      'image',
    ]) {
      expect(kinds(p), p).toBe('code');
    }
    for (const p of [
      'githubApp.privateKeyPath',
      'apiTokenPath',
      'deploy.modelKey',
      'deploy.seatBox',
      'spikeS3.mcpAuthMode',
    ]) {
      expect(kinds(p), p).toBe('host');
    }
    expect(HOST_MOVED_KEYS.dailyRunCap?.to).toBe('factory.yaml x-asf.operations.dailyRunCap');
    expect(HOST_MOVED_KEYS['deploy.schedules']?.to).toBe('automations/<lane>/automation.md schedule.cron');
  });

  it('a host file with no moved key has no hit, and values are never read', () => {
    expect(hostMovedKeys(HOST)).toEqual([]);
    const hits = hostMovedKeys({ dailyRunCap: 'sk-ant-fake-value' });
    expect(JSON.stringify(hits)).not.toContain('sk-ant');
  });

  it('a copied service.yaml deploy block is reported key by key', () => {
    const hits = hostMovedKeys({ deploy: { mode: 'local', clientWork: false, organisation: 'octo' } });
    expect(hits.map((h) => h.path)).toEqual(['deploy.clientWork', 'deploy.mode', 'deploy.organisation']);
    expect(hits.find((h) => h.path === 'deploy.organisation')).toMatchObject({
      kind: 'host',
      to: 'host.yaml organisation',
    });
  });
});

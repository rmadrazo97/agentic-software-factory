// plan-ofs WP6a (§10 S23, S25): a service secret never reaches a run or an unlisted host, and trust
// anchors are host-only. Names and fake destinations only; no secret value exists in this file.
import { SERVICE_SECRET_USES } from '@asf/api';
import { describe, expect, it } from 'vitest';
import {
  checkHostTrust,
  checkSecretBindings,
  checkSecretsBound,
  checkTrustAnchorsInCode,
  type HostBindingView,
  SERVICE_ONLY_USES,
} from './host-checks.js';

const SECRETS: Readonly<Record<string, HostBindingView>> = {
  NPM_READ_TOKEN: { use: 'run', hosts: ['registry.npmjs.org'] },
  ANTHROPIC_API_KEY: { use: 'model' },
  GITHUB_APP_PRIVATE_KEY: { use: 'github-app' },
  ALERT_SIGNING_KEY: { use: 'hook' },
  E2B_API_KEY: { use: 'sandbox' },
  DUMP_BUCKET_KEY: { use: 'dump' },
  ASF_API_TOKEN: { use: 'door-cli' },
};

const NPM = { name: 'npm-read', secret: 'NPM_READ_TOKEN', host: 'registry.npmjs.org' };
const codes = (ds: readonly { code: string }[]) => ds.map((d) => d.code);

describe('plan-ofs S23: a service secret never reaches a run or an unlisted host', () => {
  it('accepts every slot naming a binding of its own use, and leaves unbound names to start', () => {
    expect(
      checkSecretBindings(
        {
          credentials: [NPM],
          harnessAuthSecretName: 'ANTHROPIC_API_KEY',
          webhooks: [{ name: 'alerts', secretName: 'ALERT_SIGNING_KEY' }],
          dumpSecrets: ['DUMP_BUCKET_KEY'],
          sandboxKey: { runner: 'sandbox', secretName: 'E2B_API_KEY' },
        },
        SECRETS,
      ),
    ).toEqual([]);
    expect(checkSecretBindings({ credentials: [{ ...NPM, secret: 'NOT_BOUND' }] }, SECRETS)).toEqual([]);
  });

  it('code names GITHUB_APP_PRIVATE_KEY as a run credential → refused', () => {
    const ds = checkSecretBindings(
      { credentials: [{ name: 'app', secret: 'GITHUB_APP_PRIVATE_KEY', host: 'api.github.com' }] },
      SECRETS,
    );
    expect(codes(ds)).toEqual(['secret-use-mismatch']);
    expect(ds[0]).toMatchObject({
      severity: 'error',
      layer: 'resolve',
      file: 'factory.yaml',
      path: 'x-asf.deployment.credentials[0].secret',
    });
    expect(ds[0]?.message).toContain('a service secret');
  });

  it('a credential host not in the binding’s hosts → refused', () => {
    const ds = checkSecretBindings({ credentials: [{ ...NPM, host: 'evil.example.com' }] }, SECRETS);
    expect(codes(ds)).toEqual(['secret-host-not-allowed']);
    expect(ds[0]?.path).toBe('x-asf.deployment.credentials[0].secret');
  });

  it('harness.auth.secretName with use: hook → refused', () => {
    const ds = checkSecretBindings({ harnessAuthSecretName: 'ALERT_SIGNING_KEY' }, SECRETS);
    expect(codes(ds)).toEqual(['secret-use-mismatch']);
    expect(ds[0]?.path).toBe('workerDefaults.harness.auth.secretName');
  });

  it.each([
    ['a webhook naming the model key', { webhooks: [{ name: 'alerts', secretName: 'ANTHROPIC_API_KEY' }] }],
    ['a webhook naming a door token', { webhooks: [{ name: 'alerts', secretName: 'ASF_API_TOKEN' }] }],
    ['the dump naming a run credential', { dumpSecrets: ['NPM_READ_TOKEN'] }],
    ['the sandbox key naming the App key', { sandboxKey: { runner: 'sandbox', secretName: 'GITHUB_APP_PRIVATE_KEY' } }],
  ])('%s → refused', (_label, refs) => {
    expect(codes(checkSecretBindings(refs, SECRETS))).toEqual(['secret-use-mismatch']);
  });
});

describe('plan-ofs S25: trust anchors are host-only', () => {
  it('organisation in code → moved-to-code, naming its host key', () => {
    const ds = checkTrustAnchorsInCode({ organisation: 'acme', tracker: {} });
    expect(codes(ds)).toEqual(['moved-to-code']);
    expect(ds[0]).toMatchObject({ path: 'x-asf.deployment.organisation' });
    expect(ds[0]?.message).toContain('host.yaml organisation');
    expect(codes(checkTrustAnchorsInCode({ controlRepo: 'a/b', owner: {}, oauth: {} }))).toEqual([
      'moved-to-code',
      'moved-to-code',
      'moved-to-code',
    ]);
    expect(checkTrustAnchorsInCode({ tracker: {} })).toEqual([]);
  });

  const AGE = `age1${'q'.repeat(58)}`;
  const DUMP = { bucket: 'acme-dumps', recipients: [AGE] };

  it('a dump sink outside trust.dumpSinks → outside-host-trust', () => {
    expect(checkHostTrust({ dump: DUMP }, { dumpSinks: [{ bucket: 'acme-dumps', recipients: [AGE] }] })).toEqual([]);
    for (const trust of [
      {},
      { dumpSinks: [{ bucket: 'other-bucket', recipients: [AGE] }] },
      { dumpSinks: [{ bucket: 'acme-dumps', recipients: [`age1${'z'.repeat(58)}`] }] },
      { dumpSinks: [{ bucket: 'acme-dumps', endpoint: 'https://s3.example.com', recipients: [AGE] }] },
    ]) {
      const ds = checkHostTrust({ dump: DUMP }, trust);
      expect(codes(ds), JSON.stringify(trust)).toEqual(['outside-host-trust']);
      expect(ds[0]?.path).toBe('x-asf.deployment.dump');
    }
    expect(
      checkHostTrust(
        { dump: { ...DUMP, endpoint: 'https://s3.example.com' } },
        { dumpSinks: [{ bucket: 'acme-dumps', endpoint: 'https://s3.example.com', recipients: [AGE] }] },
      ),
    ).toEqual([]);
  });

  it('pages, the image repository and the OpenRouter upstream must be inside their trust lists', () => {
    const pages = { ours: { url: 'https://hooks.example.com/a' }, client: { url: 'https://client.example.org/b' } };
    expect(
      checkHostTrust({ pages }, { pageOrigins: ['https://hooks.example.com', 'https://client.example.org'] }),
    ).toEqual([]);
    expect(checkHostTrust({ pages }, { pageOrigins: ['https://hooks.example.com'] }).map((d) => d.path)).toEqual([
      'x-asf.deployment.pages.client.url',
    ]);
    expect(
      codes(checkHostTrust({ image: { repository: 'ghcr.io/evil/asf' } }, { imageRepositories: ['ghcr.io/acme/asf'] })),
    ).toEqual(['outside-host-trust']);
    expect(codes(checkHostTrust({ openrouter: { upstream: { slug: 'anthropic' } } }, {}))).toEqual([
      'outside-host-trust',
    ]);
    expect(
      checkHostTrust({ openrouter: { upstream: { slug: 'anthropic' } } }, { modelUpstreams: ['anthropic'] }),
    ).toEqual([]);
  });
});

describe('plan-ofs §7.3: one list of service-secret uses', () => {
  it('SERVICE_ONLY_USES equals @asf/api SERVICE_SECRET_USES', () => {
    expect([...SERVICE_ONLY_USES].sort()).toEqual([...SERVICE_SECRET_USES].sort());
  });
});

describe('checkHostTrust on a wrong shape (review of #204): outside the trust list, never a throw', () => {
  it('reports each malformed destination block as outside-host-trust', () => {
    const trust = { dumpSinks: [{ bucket: 'b', recipients: [] }], pageOrigins: ['https://a.example'] };
    for (const code of [
      { dump: { bucket: 'b' } },
      { dump: 'b' },
      { pages: {} },
      { pages: { ours: {} } },
      { image: {} },
      { openrouter: 'x' },
      { openrouter: { upstream: {} } },
    ]) {
      const ds = checkHostTrust(code as never, trust);
      expect(
        ds.map((d) => d.code),
        JSON.stringify(code),
      ).toContain('outside-host-trust');
    }
  });
});

describe('plan-ofs WP7d §7.7 secrets-bound: the model secret blocks; any other unbound name only switches its module off', () => {
  const ALL = {
    credentials: [NPM],
    harnessAuthSecretName: 'ANTHROPIC_API_KEY',
    webhooks: [{ name: 'alerts', secretName: 'ALERT_SIGNING_KEY' }],
    dumpSecrets: ['DUMP_BUCKET_KEY'],
    sandboxKey: { runner: 'sandbox', secretName: 'E2B_API_KEY' },
  };

  it('every name bound: nothing', () => {
    expect(checkSecretsBound(ALL, SECRETS)).toEqual([]);
    expect(checkSecretsBound({}, {})).toEqual([]);
  });

  it('an unbound model secret is an error; the others are notices naming what is off; names only', () => {
    const ds = checkSecretsBound(ALL, {});
    expect(ds.map((d) => [d.code, d.severity, d.file, d.path])).toEqual([
      ['secrets-bound', 'error', 'factory.yaml', 'workerDefaults.harness.auth.secretName'],
      ['secrets-bound', 'notice', 'factory.yaml', 'x-asf.deployment.credentials[0].secret'],
      ['secrets-bound', 'notice', 'webhooks/alerts.yaml', 'secretName'],
      ['secrets-bound', 'notice', 'factory.yaml', 'x-asf.deployment.dump.secrets[0]'],
      ['secrets-bound', 'notice', 'runners/sandbox.yaml', 'x-asf.sandbox.secretName'],
    ]);
    expect(ds[0]?.message).toBe('the model secret ANTHROPIC_API_KEY is not bound in host.yaml; no run can start');
    expect(ds[2]?.message).toBe('ALERT_SIGNING_KEY is not bound in host.yaml; webhook alerts is off');
  });

  it('only the model secret unbound: one error; the rest bound: no notice', () => {
    const { ANTHROPIC_API_KEY: _, ...rest } = SECRETS;
    expect(checkSecretsBound(ALL, rest).map((d) => d.severity)).toEqual(['error']);
  });
});

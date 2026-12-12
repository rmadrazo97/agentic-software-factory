// The credential registry (plan-v0.8 3.1, inv-79; identity 5, decision 7): the start check refuses a
// production entry, a duplicate, a file anyone else can read and a known live prefix; a run's app
// gets exactly the names it lists; an unregistered name fails apply and refuses the plan. No value
// appears in a problem, a refusal or an error. Fixture values are built by concatenation.
import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DeployConfig, EffectiveConfig, RunCredential } from '@asf/api';
import type { InjectRule } from '@asf/seams';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  appCredentialNames,
  appCredentials,
  CREDENTIAL_RULES as C,
  CredentialRefused,
  checkCredentialRegistry,
  credentialSecrets,
  hasLivePrefix,
  MODEL_CREDENTIAL,
  modelCredentialFile,
  modelCredentialProblem,
  readCredentialFile,
  registryProblems,
  unregisteredCredentialProblems,
} from './index.js';

const TEST_VALUE = ['sk', 'test', 'a1b2c3'].join('_');
const LIVE_VALUE = ['sk', 'live', 'a1b2c3'].join('_');

function entry(over: Partial<RunCredential> = {}): RunCredential {
  return {
    name: 'payments',
    file: '/run/secrets/payments',
    host: 'api.payments.example',
    methods: ['GET', 'POST'],
    pathPrefixes: ['/v1/'],
    header: 'authorization',
    owner: 'platform-team',
    rotatesOn: '2027-03-01',
    production: false,
    ...over,
  };
}

const deploy = (credentials: unknown[]): DeployConfig => ({ credentials }) as unknown as DeployConfig;

function policyWith(apps: Record<string, string[] | undefined>): Pick<EffectiveConfig, 'policy'> {
  return {
    policy: {
      decisionDoors: ['cli', 'console'],
      name: 'local',
      apps: Object.fromEntries(
        Object.entries(apps).map(([a, c]) => [a, { triggers: ['request'], ...(c ? { credentials: c } : {}) }]),
      ),
      areas: [],
      approveMerge: { maxLines: 200, require: [] },
      ceilings: { maxTurns: 80, timeoutMinutes: 60, maxOpenPRs: 3, models: [] },
      deny: [],
    },
  };
}

let dir = '';
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'asf-creds-'));
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

async function secretFile(name: string, value: string, mode = 0o600): Promise<string> {
  const p = join(dir, name);
  await writeFile(p, `${value}\n`, { mode });
  await chmod(p, mode);
  return p;
}

describe('the registry start check (3.1; decision 7)', () => {
  it('a production entry, an unknown key and a duplicate name are refused, by entry, never by value', () => {
    const problems = registryProblems(
      deploy([
        entry(),
        entry({ production: true as unknown as false }),
        { ...entry({ name: 'extra' }), token: 'x' },
        entry(),
        entry({ name: 'model', methods: ['GET'] }),
      ]),
    );
    expect(problems).toEqual([
      { rule: C.badEntry, entry: '#1' },
      { rule: C.badEntry, entry: '#2' },
      { rule: C.duplicate, entry: 'payments' },
      { rule: C.modelBinding, entry: 'model' },
    ]);
    expect(registryProblems(undefined)).toEqual([]);
  });

  it('reads every file: a known live prefix, a group-readable file and a missing file each fail start', async () => {
    const ok = await secretFile('ok', TEST_VALUE);
    const live = await secretFile('live', LIVE_VALUE);
    const loose = await secretFile('loose', TEST_VALUE, 0o640);
    const d = deploy([
      entry({ name: 'ok', file: ok }),
      entry({ name: 'live', file: live }),
      entry({ name: 'loose', file: loose }),
      entry({ name: 'gone', file: join(dir, 'nope') }),
    ]);
    const problems = await checkCredentialRegistry(d);
    expect(problems).toEqual([
      { rule: C.livePrefix, entry: 'live' },
      { rule: C.fileMode, entry: 'loose' },
      { rule: C.unreadable, entry: 'gone' },
    ]);
    expect(JSON.stringify(problems)).not.toContain(TEST_VALUE);
    expect(JSON.stringify(problems)).not.toContain(LIVE_VALUE);
    expect(await checkCredentialRegistry(deploy([entry({ name: 'ok', file: ok })]))).toEqual([]);
  });

  it('a malformed registry fails start before any file is read', async () => {
    const read = async () => {
      throw new Error('must not read');
    };
    expect(await checkCredentialRegistry(deploy([entry({ production: true as unknown as false })]), read)).toEqual([
      { rule: C.badEntry, entry: '#0' },
    ]);
  });

  it('live prefixes are matched case-insensitively; test keys pass', async () => {
    expect(hasLivePrefix(LIVE_VALUE)).toBe(true);
    expect(hasLivePrefix(LIVE_VALUE.toUpperCase())).toBe(true);
    expect(hasLivePrefix(['rk', 'live', 'x'].join('_'))).toBe(true);
    expect(hasLivePrefix(TEST_VALUE)).toBe(false);
    expect(await readCredentialFile(await secretFile('trim', TEST_VALUE))).toBe(TEST_VALUE);
  });
});

describe('a run gets only its app’s credentials (inv-79)', () => {
  const registry = deploy([entry(), entry({ name: 'mail', host: 'api.mail.example', header: 'x-api-key' })]);

  it('resolves exactly the listed names; `model` is the route’s and never an inject entry', () => {
    const cfg = policyWith({ shop: ['payments', 'model'], blog: ['mail'], bare: undefined });
    expect(appCredentialNames(cfg, 'shop')).toEqual(['model', 'payments']);
    expect(appCredentialNames(cfg, 'bare')).toEqual([]);
    expect(appCredentialNames(cfg, 'unknown')).toEqual([]);
    const shop = appCredentials(appCredentialNames(cfg, 'shop'), registry);
    expect(shop).toEqual({ ok: true, entries: [entry()] });
    const blog = appCredentials(appCredentialNames(cfg, 'blog'), registry);
    expect(blog.ok && blog.entries.map((e) => e.name)).toEqual(['mail']);
  });

  it('an unregistered or unknown name refuses the set', () => {
    expect(appCredentials(['payments', 'npm-token'], registry)).toEqual({ ok: false, unregistered: ['npm-token'] });
    expect(appCredentials(null, registry)).toEqual({ ok: false, unregistered: [] });
    expect(appCredentials(['payments'], undefined)).toEqual({ ok: false, unregistered: ['payments'] });
  });

  it('an unregistered name fails apply, one problem per app and name', () => {
    const cfg = policyWith({ shop: ['payments', 'model', 'npm-token'], blog: ['mail'] });
    const problems = unregisteredCredentialProblems(cfg, registry);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatchObject({ rule: 'credentials.unregistered', layer: 'subset', line: null });
    expect(problems[0]?.message).toContain('npm-token');
    expect(unregisteredCredentialProblems(cfg, deploy([]))).toHaveLength(3);
    expect(unregisteredCredentialProblems(policyWith({ shop: ['model'] }), undefined)).toEqual([]);
  });

  it('v0.8 agentic defence (v1.x D2): a service-side secret is never a run’s; listing one fails apply as not-for-runs', () => {
    const hook = { ...entry({ name: 'hook-ci' }), kind: 'hook-secret' } as Record<string, unknown>;
    for (const k of ['host', 'methods', 'pathPrefixes', 'header']) delete hook[k];
    const withHook = deploy([entry(), hook]);
    expect(registryProblems(withHook)).toEqual([]);
    expect(appCredentials(['payments', 'hook-ci'], withHook)).toEqual({ ok: false, unregistered: ['hook-ci'] });
    const problems = unregisteredCredentialProblems(policyWith({ shop: ['payments', 'hook-ci'] }), withHook);
    expect(problems.map((p) => p.rule)).toEqual(['credentials.not-for-runs']);
  });

  it('the secrets for a plan’s rules are read now, only for its names, and a live value refuses', async () => {
    const file = await secretFile('payments', TEST_VALUE);
    const liveFile = await secretFile('mail', LIVE_VALUE);
    const d = deploy([entry({ file }), entry({ name: 'mail', file: liveFile })]);
    const rule = (secretRef: string): InjectRule => ({
      host: 'api.payments.example',
      methods: ['GET'],
      pathPrefix: '/v1/',
      header: 'authorization',
      secretRef,
    });
    expect(await credentialSecrets([rule('payments'), rule('payments')], d)).toEqual({ payments: TEST_VALUE });
    const live = await credentialSecrets([rule('mail')], d).catch((e: unknown) => e);
    expect(live).toBeInstanceOf(CredentialRefused);
    expect(live).toMatchObject({ rule: C.livePrefix, entry: 'mail' });
    expect(String((live as Error).message)).not.toContain(LIVE_VALUE);
    await expect(credentialSecrets([rule('other')], d)).rejects.toMatchObject({ rule: C.unregistered });
    await expect(credentialSecrets([rule(MODEL_CREDENTIAL)], d)).rejects.toMatchObject({ rule: C.unregistered });
  });
});

describe('`model` is modelKey.file’s successor (3.1)', () => {
  it('its file is the key file; it must be bound to the route’s model host and POST', () => {
    const d = deploy([
      entry({ name: 'model', file: '/run/secrets/model', host: 'api.anthropic.com', methods: ['POST'] }),
    ]);
    expect(modelCredentialFile(d)).toBe('/run/secrets/model');
    expect(modelCredentialFile(deploy([entry()]))).toBeUndefined();
    expect(modelCredentialProblem(d, { host: 'api.anthropic.com' })).toBeNull();
    expect(modelCredentialProblem(d, { host: 'openrouter.ai' })).toEqual({ rule: C.modelBinding, entry: 'model' });
    expect(modelCredentialProblem(d, null)).toEqual({ rule: C.modelBinding, entry: 'model' });
    expect(modelCredentialProblem(deploy([]), { host: 'api.anthropic.com' })).toBeNull();
  });
});

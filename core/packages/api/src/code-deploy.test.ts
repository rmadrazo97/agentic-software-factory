// plan-ofs §6.3, §7.1 (WP2c): the code half of the deploy block.
import { describe, expect, it } from 'vitest';
import { CodeDeploySchema } from './code-deploy.js';

const run = { name: 'npm-read', kind: 'run', owner: 'ops', rotatesOn: 'on-departure', production: false };
/** DeploySchema's sandbox and proxy are required (nullable); the code half inherits that shape. */
const slots = { sandbox: null, proxy: null };
const target = { host: 'registry.npmjs.org', methods: ['GET'], pathPrefixes: ['/'], header: 'authorization' };

describe('CodeDeploySchema', () => {
  it('accepts a run credential that names its binding, and a model key secretRef', () => {
    const r = CodeDeploySchema.safeParse({
      ...slots,
      mode: 'local',
      environment: 'pilot',
      spikeS3: { settingsMayLoadMidRun: true },
      modelKey: { secretRef: 'anthropic-key' },
      credentials: [{ ...run, ...target, secret: 'NPM_READ_TOKEN' }],
    });
    expect(r.success).toBe(true);
  });

  it('requires secret on a run credential, and refuses its file (the file is a host binding)', () => {
    expect(CodeDeploySchema.safeParse({ ...slots, credentials: [{ ...run, ...target }] }).success).toBe(false);
    expect(
      CodeDeploySchema.safeParse({
        ...slots,
        credentials: [{ ...run, ...target, secret: 'NPM_READ_TOKEN', file: '/k/npm' }],
      }).success,
    ).toBe(false);
  });

  it('refuses the host half of the sandbox in code: both URLs and the key file', () => {
    const sandbox = { adapter: 'e2b', templateId: 'tpl', templateDigest: 'b1', maxConcurrent: 1, mirrors: [] };
    expect(CodeDeploySchema.safeParse({ ...slots, sandbox }).success).toBe(true);
    for (const host of [
      { e2bUrl: 'http://127.0.0.1:3000' },
      { envdUrl: 'http://127.0.0.1:3002' },
      { apiKeyPath: '/k/e2b' },
    ])
      expect(CodeDeploySchema.safeParse({ ...slots, sandbox: { ...sandbox, ...host } }).success).toBe(false);
  });

  it('refuses a model key file in code', () => {
    expect(CodeDeploySchema.safeParse({ ...slots, modelKey: { file: '/k/m', secretRef: 'm' } }).success).toBe(false);
  });
});

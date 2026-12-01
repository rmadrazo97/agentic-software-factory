// inv-82's config half (request ahead-v08-ops 3, 4): `DeployConfig.dump` holds no identity, and
// `install.restore_checked` holds codes and numbers only.
import { describe, expect, it } from 'vitest';
import { DeployDumpSchema } from './deploy.js';
import { RestoreCheckedDataSchema } from './launch.js';

const recipient = `age1${'q'.repeat(58)}`;
const good = {
  adapter: 's3',
  bucket: 'acme-asf-dumps',
  prefix: 'asf/shop-host',
  region: 'eu-central-1',
  recipients: [recipient],
  at: '02:30',
};

describe('inv-82: DeployConfig.dump holds no identity', () => {
  it('accepts the recipient (public half) only', () => {
    expect(DeployDumpSchema.safeParse(good).success).toBe(true);
    expect(DeployDumpSchema.safeParse({ ...good, endpoint: 'https://s3.example.net' }).success).toBe(true);
  });

  it('has exactly these fields: none is an identity, key, token or secret', () => {
    const fields = Object.keys(DeployDumpSchema.shape).sort();
    expect(fields).toEqual(['adapter', 'at', 'bucket', 'endpoint', 'prefix', 'recipients', 'region']);
    for (const f of fields) expect(f).not.toMatch(/identity|secret|key|token|password|credential/i);
  });

  it('refuses an identity field, an identity as a recipient or anywhere else, and credentials in the endpoint', () => {
    const identity = ['AGE-SECRET-KEY-1', 'Q'.repeat(58)].join('');
    for (const bad of [
      { ...good, identity },
      { ...good, identityFile: '/etc/asf/dump.key' },
      { ...good, recipients: [identity] },
      { ...good, recipients: [] },
      { ...good, prefix: identity.toLowerCase() },
      { ...good, accessKeyId: 'x' },
      { ...good, endpoint: 'http://s3.example.net' },
      { ...good, endpoint: 'https://k:s@s3.example.net' },
      { ...good, endpoint: 'https://s3.example.net/bucket' },
      { ...good, at: '24:00' },
      { ...good, recipients: [recipient, recipient, recipient, recipient, recipient] },
    ]) {
      expect(DeployDumpSchema.safeParse(bad).success, JSON.stringify(Object.keys(bad))).toBe(false);
    }
  });
});

describe('install.restore_checked', () => {
  it('install.restore_checked holds codes and numbers only, ok exactly without a failure', () => {
    const okRow = { ok: true, dump: 'asf-20261201T023000Z.dump.age', tables: 31, mismatched: 0, failure: null };
    expect(RestoreCheckedDataSchema.safeParse(okRow).success).toBe(true);
    expect(RestoreCheckedDataSchema.safeParse({ ...okRow, ok: false }).success).toBe(false);
    expect(RestoreCheckedDataSchema.safeParse({ ...okRow, ok: false, failure: 'counts' }).success).toBe(true);
    expect(RestoreCheckedDataSchema.safeParse({ ...okRow, identity: '/tmp/k' }).success).toBe(false);
    expect(RestoreCheckedDataSchema.safeParse({ ...okRow, dump: '../x' }).success).toBe(false);
  });
});

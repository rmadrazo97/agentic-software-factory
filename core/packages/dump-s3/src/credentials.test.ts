// The instance role through the fake IMDSv2: token first, role, credentials; cached until five
// minutes before expiry; every failure is `unavailable` with a code; no other address is asked.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { instanceRoleCredentials } from './credentials.js';
import { DumpStoreError } from './proposed-contract.js';
import { FakeImdsServer } from './testing/fake-imds-server.js';
import { FakeS3Server } from './testing/fake-s3-server.js';

describe('instanceRoleCredentials', () => {
  let creds = FakeS3Server.newCredentials();
  let imds: FakeImdsServer;
  let url: string;
  beforeEach(async () => {
    creds = FakeS3Server.newCredentials();
    imds = new FakeImdsServer(() => creds);
    url = await imds.start();
  });
  afterEach(async () => {
    await imds.stop();
  });

  it('reads the role with an IMDSv2 token and caches the credentials', async () => {
    const src = instanceRoleCredentials({ imdsUrl: url });
    const c = await src();
    expect(c).toMatchObject({ accessKeyId: creds.accessKeyId, sessionToken: creds.sessionToken });
    expect(c.expiration).toBeInstanceOf(Date);
    await src();
    expect(imds.served).toBe(1);
    expect(imds.seen).toEqual([
      'PUT /latest/api/token',
      'GET /latest/meta-data/iam/security-credentials/',
      'GET /latest/meta-data/iam/security-credentials/asf-dump-role',
    ]);
  });

  it('refreshes five minutes before expiry, and after invalidate', async () => {
    let now = Date.now();
    imds.expiration = () => new Date(now + 10 * 60_000);
    const src = instanceRoleCredentials({ imdsUrl: url, now: () => new Date(now) });
    await src();
    now += 4 * 60_000;
    await src();
    expect(imds.served).toBe(1);
    now += 2 * 60_000;
    await src();
    expect(imds.served).toBe(2);
    src.invalidate();
    await src();
    expect(imds.served).toBe(3);
  });

  it('concurrent callers share one read', async () => {
    const src = instanceRoleCredentials({ imdsUrl: url });
    await Promise.all([src(), src(), src()]);
    expect(imds.served).toBe(1);
  });

  it('no role attached, no metadata service: unavailable, with a code only', async () => {
    imds.role = null;
    await expect(instanceRoleCredentials({ imdsUrl: url })()).rejects.toMatchObject({
      code: 'unavailable',
      reason: 'no-instance-role',
    });
    await imds.stop();
    await expect(instanceRoleCredentials({ imdsUrl: url, timeoutMs: 500 })()).rejects.toMatchObject({
      code: 'unavailable',
      reason: 'metadata-unreachable',
    });
  });

  it('asks only the link-local metadata address (or loopback for tests), over plain http, with no path', () => {
    for (const bad of [
      'http://metadata.example.com',
      'https://169.254.169.254',
      'http://10.0.0.1',
      'http://169.254.169.254/x',
    ]) {
      expect(() => instanceRoleCredentials({ imdsUrl: bad }), bad).toThrow(DumpStoreError);
    }
    expect(() => instanceRoleCredentials()).not.toThrow();
    expect(() => instanceRoleCredentials({ imdsUrl: 'http://[fd00:ec2::254]' })).not.toThrow();
  });
});

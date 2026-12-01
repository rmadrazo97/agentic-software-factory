// dump-s3 against the local fake S3 server and the fake instance metadata service: the seam's
// contract, then what only an S3 adapter can get wrong (signing, the one prefix, the role's three
// permissions, multipart, conditional writes, expired role credentials, errors that hold no secret).
import { randomBytes } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { instanceRoleCredentials } from './credentials.js';
import { AGE_MAGIC, DumpStoreError } from './proposed-contract.js';
import { MIB, MIN_PART_SIZE, S3DumpStore } from './s3.js';
import { dumpStoreContract } from './testing/dump-store-contract.js';
import { FakeImdsServer } from './testing/fake-imds-server.js';
import { FakeS3Server } from './testing/fake-s3-server.js';
import { ageFile, clearSqlDump, readAll, streamOf } from './testing/fixtures.js';

async function setup(
  o: { allow?: ('put' | 'get' | 'list' | 'abort' | 'delete')[]; maxKeys?: number; now?: () => Date } = {},
) {
  const s3 = new FakeS3Server({ ...o });
  const imds = new FakeImdsServer(() => s3.credentials);
  const endpoint = await s3.start();
  const imdsUrl = await imds.start();
  const store = new S3DumpStore({
    bucket: s3.bucket,
    prefix: s3.prefix,
    region: s3.region,
    endpoint,
    partSize: MIN_PART_SIZE,
    credentials: instanceRoleCredentials({ imdsUrl }),
    ...(o.now ? { now: o.now } : {}),
  });
  return {
    s3,
    imds,
    endpoint,
    imdsUrl,
    store,
    cleanup: async () => {
      await s3.stop();
      await imds.stop();
    },
  };
}

dumpStoreContract('dump-s3 on the fake S3 server', async () => {
  const e = await setup();
  return { store: e.store, received: () => e.s3.received, largeSize: 12 * MIB, cleanup: e.cleanup };
});

describe('dump-s3: S3 specifics', () => {
  let e: Awaited<ReturnType<typeof setup>>;
  beforeEach(async () => {
    e = await setup();
  });
  afterEach(async () => {
    await e.cleanup();
  });

  it('every request is signed with the instance role and stays under the one prefix', async () => {
    await e.store.put('asf-1.dump.age', streamOf(ageFile()));
    await e.store.latest();
    await readAll(await e.store.get('asf-1.dump.age'));
    expect(e.s3.requests.length).toBe(3);
    for (const r of e.s3.requests) {
      expect(r.error).toBeNull();
      expect(r.headers['x-amz-security-token']).toBe(e.s3.credentials.sessionToken);
      const inPrefix = r.path.startsWith(`/${e.s3.bucket}/${e.s3.prefix}/`) || r.query.prefix === `${e.s3.prefix}/`;
      expect(inPrefix).toBe(true);
    }
    expect(Object.keys(e.s3.objects)).toEqual([]);
    expect([...e.s3.objects.keys()]).toEqual([`${e.s3.prefix}/asf-1.dump.age`]);
    // The metadata service was asked once, with IMDSv2's session token.
    expect(e.imds.served).toBe(1);
    expect(e.imds.seen[0]).toBe('PUT /latest/api/token');
  });

  it('a small dump is one conditional PutObject; a large one is a multipart upload of 5 MiB parts', async () => {
    await e.store.put('asf-small.dump.age', streamOf(ageFile(randomBytes(1000))));
    const put = e.s3.requests.at(-1);
    expect(put?.method).toBe('PUT');
    expect(put?.headers['if-none-match']).toBe('*');
    const big = ageFile(randomBytes(11 * MIB));
    await e.store.put('asf-big.dump.age', streamOf(big, 64 * 1024));
    const multi = e.s3.requests.slice(1).map((r) => `${r.method} ${Object.keys(r.query).sort().join(',')}`);
    expect(multi).toEqual([
      'POST uploads',
      'PUT partNumber,uploadId',
      'PUT partNumber,uploadId',
      'PUT partNumber,uploadId',
      'POST uploadId',
    ]);
    expect(e.s3.requests.at(-1)?.headers['if-none-match']).toBe('*');
    expect(e.s3.requests.slice(2, 4).map((r) => r.bodyLength)).toEqual([MIN_PART_SIZE, MIN_PART_SIZE]);
    expect((await readAll(await e.store.get('asf-big.dump.age'))).equals(big)).toBe(true);
  });

  it('a dump of exactly one part is one PutObject', async () => {
    const exact = ageFile(randomBytes(MIN_PART_SIZE - 200));
    const data = Buffer.concat([exact, randomBytes(MIN_PART_SIZE - exact.length)]);
    expect(data.length).toBe(MIN_PART_SIZE);
    await e.store.put('asf-exact.dump.age', streamOf(data, 1000));
    expect(e.s3.requests.map((r) => r.method)).toEqual(['PUT']);
  });

  it('inv-82: a clear-text dump never makes a request at all', async () => {
    const canary = `CANARY-${randomBytes(6).toString('hex')}`;
    await expect(e.store.put('asf-x.dump.age', streamOf(clearSqlDump(canary)))).rejects.toMatchObject({
      code: 'refused',
      reason: 'not-age',
    });
    expect(e.s3.requests).toEqual([]);
    expect(e.imds.seen).toEqual([]);
  });

  it('a part cut mid-upload fails the put; nothing appears under the name; no clear text was sent', async () => {
    e.s3.cutPart = 2;
    await expect(
      e.store.put('asf-cut.dump.age', streamOf(ageFile(randomBytes(11 * MIB)), 65536)),
    ).rejects.toMatchObject({
      code: 'unavailable',
    });
    expect(e.s3.objects.size).toBe(0);
    expect(await e.store.latest()).toBeNull();
    // The role cannot abort: the attempt is made and denied; the bucket's lifecycle rule cleans up.
    expect(e.s3.requests.some((r) => r.method === 'DELETE' && r.error === 'AccessDenied')).toBe(true);
    for (const b of e.s3.received.slice(0, 1)) expect(b.subarray(0, AGE_MAGIC.length).toString()).toBe(AGE_MAGIC);
  });

  it('with abort allowed, a failed multipart upload is aborted', async () => {
    e.s3.allow.add('abort');
    e.s3.cutPart = 2;
    await expect(e.store.put('asf-cut.dump.age', streamOf(ageFile(randomBytes(11 * MIB))))).rejects.toBeInstanceOf(
      DumpStoreError,
    );
    expect(e.s3.uploads.size).toBe(0);
  });

  it('expired role credentials are read again once, and the request is retried', async () => {
    await e.store.put('asf-1.dump.age', streamOf(ageFile()));
    expect(e.imds.served).toBe(1);
    const old = e.s3.credentials.sessionToken;
    e.s3.rotate();
    expect(await e.store.latest()).toMatchObject({ name: 'asf-1.dump.age' });
    expect(e.imds.served).toBe(2);
    const [expired, retried] = e.s3.requests.slice(-2);
    expect(expired?.error).toBe('ExpiredToken');
    expect(expired?.headers['x-amz-security-token']).toBe(old);
    expect(retried?.error).toBeNull();
    // Unknown credentials are denied and not retried.
    const unknown = new S3DumpStore({
      bucket: e.s3.bucket,
      prefix: e.s3.prefix,
      region: e.s3.region,
      endpoint: e.endpoint,
      credentials: async () => ({ ...FakeS3Server.newCredentials() }),
    });
    await expect(unknown.latest()).rejects.toMatchObject({ code: 'denied', reason: 'InvalidAccessKeyId' });
  });

  it('the role is refused outside its prefix and for actions it lacks', async () => {
    const other = new S3DumpStore({
      bucket: e.s3.bucket,
      prefix: 'asf/another-host',
      region: e.s3.region,
      endpoint: e.endpoint,
      credentials: instanceRoleCredentials({ imdsUrl: e.imdsUrl }),
    });
    await expect(other.put('asf-1.dump.age', streamOf(ageFile()))).rejects.toMatchObject({
      code: 'denied',
      reason: 'AccessDenied',
    });
    await expect(other.latest()).rejects.toMatchObject({ code: 'denied' });
    e.s3.allow.delete('get');
    await e.store.put('asf-1.dump.age', streamOf(ageFile()));
    await expect(e.store.get('asf-1.dump.age')).rejects.toMatchObject({ code: 'denied' });
  });

  it('a wrong signature, a wrong region or a skewed clock is denied, with codes only', async () => {
    const wrongRegion = new S3DumpStore({
      bucket: e.s3.bucket,
      prefix: e.s3.prefix,
      region: 'us-east-1',
      endpoint: e.endpoint,
      credentials: instanceRoleCredentials({ imdsUrl: e.imdsUrl }),
    });
    await expect(wrongRegion.latest()).rejects.toMatchObject({
      code: 'unavailable',
      reason: 'AuthorizationHeaderMalformed',
    });
    const skewed = new S3DumpStore({
      bucket: e.s3.bucket,
      prefix: e.s3.prefix,
      region: e.s3.region,
      endpoint: e.endpoint,
      now: () => new Date(Date.now() - 3600_000),
      credentials: instanceRoleCredentials({ imdsUrl: e.imdsUrl }),
    });
    await expect(skewed.latest()).rejects.toMatchObject({ code: 'denied', reason: 'RequestTimeTooSkewed' });
    const forged = new S3DumpStore({
      bucket: e.s3.bucket,
      prefix: e.s3.prefix,
      region: e.s3.region,
      endpoint: e.endpoint,
      credentials: async () => ({ ...e.s3.credentials, secretAccessKey: 'x'.repeat(40) }),
    });
    const err = await forged.latest().catch((x: unknown) => x as DumpStoreError);
    expect(err).toMatchObject({ code: 'denied', reason: 'SignatureDoesNotMatch' });
    expect(String((err as Error).message)).not.toContain(e.s3.credentials.sessionToken);
    expect(String((err as Error).message)).not.toContain(e.s3.credentials.accessKeyId);
  });

  it('latest pages through a long listing and ignores keys that are not dump names', async () => {
    const t0 = Date.parse('2026-12-01T02:30:00Z');
    let now = t0;
    const paged = await setup({ maxKeys: 2, now: () => new Date(now) });
    try {
      for (let d = 1; d <= 5; d += 1) {
        now = t0 + d * 86_400_000;
        await paged.store.put(`asf-2026120${d}T023000Z.dump.age`, streamOf(ageFile()));
      }
      paged.s3.objects.set(`${paged.s3.prefix}/sub/zzz`, {
        data: Buffer.alloc(1),
        lastModified: new Date(now + 1e9),
        etag: '"x"',
      });
      const l = await paged.store.latest();
      expect(l).toEqual({ name: 'asf-20261205T023000Z.dump.age', at: new Date(t0 + 5 * 86_400_000) });
      expect(paged.s3.requests.filter((r) => r.query['list-type'] === '2').length).toBe(3);
    } finally {
      await paged.cleanup();
    }
  });

  it('an object that is not age is refused on the way back too', async () => {
    e.s3.objects.set(`${e.s3.prefix}/planted.dump.age`, {
      data: clearSqlDump('row'),
      lastModified: new Date(),
      etag: '"p"',
    });
    await expect(e.store.get('planted.dump.age')).rejects.toMatchObject({ code: 'refused', reason: 'not-age' });
  });

  it('a server error is unavailable; an unreachable endpoint is unavailable', async () => {
    e.s3.failNext = { status: 503, code: 'SlowDown' };
    await expect(e.store.latest()).rejects.toMatchObject({ code: 'unavailable', reason: 'SlowDown' });
    await e.cleanup();
    await expect(e.store.latest()).rejects.toMatchObject({ code: 'unavailable' });
  });

  it('a dump over the size limit is refused while streaming', async () => {
    const small = new S3DumpStore({
      bucket: e.s3.bucket,
      prefix: e.s3.prefix,
      region: e.s3.region,
      endpoint: e.endpoint,
      partSize: MIN_PART_SIZE,
      maxBytes: 6 * MIB,
      credentials: instanceRoleCredentials({ imdsUrl: e.imdsUrl }),
    });
    await expect(small.put('asf-huge.dump.age', streamOf(ageFile(randomBytes(7 * MIB)), MIB))).rejects.toMatchObject({
      code: 'refused',
      reason: 'too-large',
    });
    expect(e.s3.objects.size).toBe(0);
  });
});

describe('dump-s3: configuration', () => {
  const base = { bucket: 'client-dumps', prefix: 'asf/host-1', region: 'eu-central-1' };
  it('AWS S3 by default: virtual-hosted, https', () => {
    expect(
      () => new S3DumpStore({ ...base, credentials: async () => ({ accessKeyId: 'a', secretAccessKey: 'b' }) }),
    ).not.toThrow();
  });
  it('refuses plain http off loopback, credentials or paths in the endpoint, and bad names', () => {
    const bad: Partial<typeof base & { endpoint: string; partSize: number }>[] = [
      { endpoint: 'http://storage.example.com' },
      { endpoint: 'https://user:pw@storage.example.com' },
      { endpoint: 'https://storage.example.com/path' },
      { endpoint: 'https://storage.example.com/?x=1' },
      { endpoint: 'ftp://127.0.0.1' },
      { bucket: 'Bad_Bucket' },
      { prefix: '/abs' },
      { prefix: 'a/../b' },
      { region: 'nowhere' },
      { partSize: 1024 },
    ];
    for (const b of bad) expect(() => new S3DumpStore({ ...base, ...b }), JSON.stringify(b)).toThrow(DumpStoreError);
    expect(() => new S3DumpStore({ ...base, endpoint: 'http://127.0.0.1:9000' })).not.toThrow();
    expect(() => new S3DumpStore({ ...base, endpoint: 'https://storage.example.com' })).not.toThrow();
  });
});

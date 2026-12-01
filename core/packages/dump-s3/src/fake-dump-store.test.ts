// The seam's fake passes the same contract as the adapter, and the whole path with the real `age`
// binary: encrypt on the "host" with the recipient only, store, fetch, decrypt with the identity
// given on a pipe. The recipient alone cannot decrypt (inv-82: what the host holds cannot read it).
import { randomBytes } from 'node:crypto';
import { checkAgeHeader, DumpStoreError } from '@asf/seams';
import { dumpStoreContract } from '@asf/seams/contract';
import { FakeDumpStore } from '@asf/seams/fakes';
import { describe, expect, it } from 'vitest';
import { MIN_PART_SIZE, S3DumpStore } from './s3.js';
import { FakeS3Server } from './testing/fake-s3-server.js';
import {
  ageDecrypt,
  ageEncrypt,
  ageFile,
  ageKeyPair,
  clearSqlDump,
  hasAge,
  readAll,
  streamOf,
} from './testing/fixtures.js';

dumpStoreContract('FakeDumpStore', async () => {
  const store = new FakeDumpStore();
  return { store, received: () => store.received };
});

describe('FakeDumpStore', () => {
  it('can be made to fail as storage would, after its own checks', async () => {
    const f = new FakeDumpStore();
    f.down = 'unavailable';
    await expect(f.latest()).rejects.toMatchObject({ code: 'unavailable' });
    await expect(f.put('a.age', streamOf(clearSqlDump('x')))).rejects.toMatchObject({ code: 'refused' });
    await expect(f.put('a.age', streamOf(ageFile()))).rejects.toBeInstanceOf(DumpStoreError);
  });
});

describe.skipIf(!hasAge())('the whole path with the real age binary', () => {
  it('host encrypts to the recipient; only the identity on a pipe decrypts; the recipient cannot', async () => {
    const { recipient, identity } = ageKeyPair();
    const canary = `CANARY-${randomBytes(8).toString('hex')}`;
    const dump = clearSqlDump(canary);
    const s3 = new FakeS3Server();
    const endpoint = await s3.start();
    try {
      const store = new S3DumpStore({
        bucket: s3.bucket,
        prefix: s3.prefix,
        region: s3.region,
        endpoint,
        partSize: MIN_PART_SIZE,
        credentials: async () => s3.credentials,
      });
      await store.put('asf-20261201T023000Z.dump.age', streamOf(ageEncrypt(dump, recipient)));
      expect(Buffer.concat(s3.received).includes(canary)).toBe(false);
      const back = await readAll(await store.get('asf-20261201T023000Z.dump.age'));
      expect(ageDecrypt(back, identity).equals(dump)).toBe(true);
      expect(() => ageDecrypt(back, recipient)).toThrow();
      expect(() => ageDecrypt(back, ageKeyPair().identity)).toThrow();
    } finally {
      await s3.stop();
    }
  });
});

describe('checkAgeHeader on real age output', () => {
  it.skipIf(!hasAge())('accepts what the real `age -r` writes', () => {
    const { recipient } = ageKeyPair();
    const enc = ageEncrypt(randomBytes(1000), recipient);
    expect(checkAgeHeader(enc).ok).toBe(true);
  });
});

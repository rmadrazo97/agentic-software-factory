// `dumpStoreContract` (plan v0.8 §5; its own file, not `small.ts`; request ahead-v08-ops 2).
// Run on `FakeDumpStore` and on `dump-s3` against its fake server. inv-82's storage half: no byte
// that is not a binary `age` file to an X25519 recipient reaches storage, and a dump is never replaced.
import { randomBytes } from 'node:crypto';
import type { Readable } from 'node:stream';
import { AGE_MAGIC } from '@asf/api';
import { describe, expect, it } from 'vitest';
import { type DumpStore, DumpStoreError } from '../dump-store.js';
import {
  ageFile,
  armoredAge,
  clearDump,
  clearSqlDump,
  failingStream,
  readAll,
  scryptAgeFile,
  sshAgeFile,
  streamOf,
} from './dump-fixtures.js';

export interface DumpStoreContractEnv {
  store: DumpStore;
  /** Every body that reached storage (bytes the backing store received), in order. */
  received(): Buffer[];
  /** A dump size that spans several upload parts, if the adapter has parts. Default 64 KiB. */
  largeSize?: number;
  cleanup?(): Promise<void>;
}

const refused = (code: string, reason?: string) =>
  expect.objectContaining({ name: 'DumpStoreError', code, ...(reason ? { reason } : {}) });

async function expectRefused(p: Promise<unknown>, code: string, reason?: string): Promise<void> {
  await expect(p).rejects.toBeInstanceOf(DumpStoreError);
  await expect(p).rejects.toEqual(refused(code, reason));
}

export function dumpStoreContract(name: string, make: () => Promise<DumpStoreContractEnv>): void {
  describe(`dumpStoreContract: ${name}`, () => {
    const withEnv = (fn: (env: DumpStoreContractEnv) => Promise<void>) => async () => {
      const env = await make();
      try {
        await fn(env);
      } finally {
        await env.cleanup?.();
      }
    };

    it(
      'an empty store has no latest dump; an unknown name is not-found',
      withEnv(async ({ store }) => {
        expect(await store.latest()).toBeNull();
        await expectRefused(store.get('asf-20261201T023000Z.dump.age'), 'not-found');
      }),
    );

    it(
      'round-trips an age file byte for byte; latest names it with a time',
      withEnv(async ({ store, received }) => {
        const data = ageFile(randomBytes(3000));
        const before = Date.now();
        await store.put('asf-20261201T023000Z.dump.age', streamOf(data, 100));
        const l = await store.latest();
        expect(l?.name).toBe('asf-20261201T023000Z.dump.age');
        expect(l?.at).toBeInstanceOf(Date);
        expect(Math.abs((l?.at.getTime() ?? 0) - before)).toBeLessThan(60_000);
        expect((await readAll(await store.get('asf-20261201T023000Z.dump.age'))).equals(data)).toBe(true);
        expect(Buffer.concat(received()).includes(data.subarray(-100))).toBe(true);
      }),
    );

    it(
      'latest is the newest of several (ties broken by name)',
      withEnv(async ({ store }) => {
        await store.put('asf-20261201T023000Z.dump.age', streamOf(ageFile()));
        await store.put('asf-20261202T023000Z.dump.age', streamOf(ageFile()));
        expect((await store.latest())?.name).toBe('asf-20261202T023000Z.dump.age');
      }),
    );

    it(
      'a dump larger than one upload part round-trips',
      withEnv(async ({ store, largeSize }) => {
        const data = ageFile(randomBytes(largeSize ?? 64 * 1024));
        await store.put('asf-big.dump.age', streamOf(data, 256 * 1024));
        expect((await readAll(await store.get('asf-big.dump.age'))).equals(data)).toBe(true);
      }),
    );

    it(
      'inv-82: clear text, armored, passphrase and SSH-key files are refused before any byte is stored',
      withEnv(async ({ store, received }) => {
        const canary = `CANARY-${randomBytes(8).toString('hex')}`;
        const cases: [Buffer, string][] = [
          [clearDump(), 'not-age'],
          [clearSqlDump(canary), 'not-age'],
          [armoredAge(), 'not-age'],
          [scryptAgeFile(), 'age-recipient'],
          [sshAgeFile(), 'age-recipient'],
          [Buffer.from(AGE_MAGIC), 'not-age'],
          [Buffer.from(`${AGE_MAGIC}--- ${'A'.repeat(43)}\n`), 'not-age'],
          [Buffer.alloc(0), 'empty'],
        ];
        for (const [data, reason] of cases) {
          await expectRefused(store.put('asf-x.dump.age', streamOf(data, 5)), 'refused', reason);
        }
        expect(await store.latest()).toBeNull();
        expect(received()).toEqual([]);
      }),
    );

    it(
      'inv-82: everything that reached storage starts with an age header',
      withEnv(async ({ store, received, largeSize }) => {
        await store.put('asf-a.dump.age', streamOf(ageFile(randomBytes(500), { grease: true, recipients: 2 })));
        await store.put('asf-b.dump.age', streamOf(ageFile(randomBytes(largeSize ?? 64 * 1024)), 4096));
        const bodies = received();
        expect(bodies.length).toBeGreaterThan(0);
        // Each stored object (the concatenation of its parts) starts with the magic line.
        for (const n of ['asf-a.dump.age', 'asf-b.dump.age']) {
          const back = await readAll(await store.get(n));
          expect(back.subarray(0, AGE_MAGIC.length).toString('latin1')).toBe(AGE_MAGIC);
        }
        expect(bodies[0]?.subarray(0, AGE_MAGIC.length).toString('latin1')).toBe(AGE_MAGIC);
      }),
    );

    it(
      'a dump is never replaced: a second put of the same name is `exists`, the first is intact',
      withEnv(async ({ store }) => {
        const first = ageFile(Buffer.from('first'));
        await store.put('asf-same.dump.age', streamOf(first));
        await expectRefused(store.put('asf-same.dump.age', streamOf(ageFile(Buffer.from('second')))), 'exists');
        expect((await readAll(await store.get('asf-same.dump.age'))).equals(first)).toBe(true);
      }),
    );

    it(
      'names are one safe path segment',
      withEnv(async ({ store }) => {
        for (const bad of ['', '../x', 'a/b', '.hidden', 'a b', 'x'.repeat(129), 'a..b', 'ü.age', 'a\nb']) {
          await expectRefused(store.put(bad, streamOf(ageFile())), 'refused', 'name');
          await expectRefused(store.get(bad), 'refused', 'name');
        }
      }),
    );

    it(
      'a source stream that fails is refused and leaves nothing under the name',
      withEnv(async ({ store, largeSize }) => {
        const head = ageFile(randomBytes(largeSize ?? 64 * 1024));
        await expectRefused(store.put('asf-died.dump.age', failingStream(head) as Readable), 'refused', 'source');
        expect(await store.latest()).toBeNull();
        await expectRefused(store.get('asf-died.dump.age'), 'not-found');
      }),
    );
  });
}

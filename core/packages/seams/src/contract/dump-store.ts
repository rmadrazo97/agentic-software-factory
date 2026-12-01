// `dumpStoreContract` (plan-v0.8 §5, inv-82): run on `FakeDumpStore` and on `dump-s3` against its
// fake server. A store takes only the service's dump names and `age` bytes, never overwrites, and
// gives back exactly what was put. (Plan §5 puts it in `small.ts`; its own file keeps the v0.7 and
// v0.8 additions apart.)
import { Readable } from 'node:stream';
import { afterEach, describe, expect, it } from 'vitest';
import { AGE_HEADER, type DumpStore, DumpStoreError } from '../tracker.js';

export interface DumpStoreContractEnv {
  store: DumpStore;
  cleanup(): Promise<void>;
}

const ageBytes = (body: string): Buffer => Buffer.from(`${AGE_HEADER}-> X25519 fake\n--- mac\n${body}`, 'utf8');
const stream = (b: Buffer): Readable => Readable.from([b]);

async function read(r: Readable): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const c of r) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c as Uint8Array));
  return Buffer.concat(chunks);
}

async function refusal(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    return e instanceof DumpStoreError ? e.code : 'other-error';
  }
  return 'accepted';
}

export function dumpStoreContract(name: string, make: () => Promise<DumpStoreContractEnv>): void {
  describe(`dumpStoreContract: ${name}`, () => {
    let env: DumpStoreContractEnv | null = null;
    const store = async (): Promise<DumpStore> => {
      env = await make();
      return env.store;
    };
    afterEach(async () => {
      await env?.cleanup();
      env = null;
    });

    it('is empty at first', async () => {
      const s = await store();
      expect(await s.latest()).toBeNull();
    });

    it('gives back exactly what was put, and names the newest', async () => {
      const s = await store();
      const a = ageBytes('first');
      const b = ageBytes('second');
      await s.put('asf-20261201T020000Z.sql.age', stream(a));
      await s.put('asf-20261202T020000Z.sql.age', stream(b));
      const latest = await s.latest();
      expect(latest?.name).toBe('asf-20261202T020000Z.sql.age');
      expect(latest?.at).toBeInstanceOf(Date);
      expect((await read(await s.get('asf-20261201T020000Z.sql.age'))).equals(a)).toBe(true);
      expect((await read(await s.get('asf-20261202T020000Z.sql.age'))).equals(b)).toBe(true);
    });

    it('refuses a clear dump (inv-82): only age bytes leave the host', async () => {
      const s = await store();
      const clear = Buffer.from('-- PostgreSQL database dump\nCOPY run_log FROM stdin;\n', 'utf8');
      expect(await refusal(s.put('asf-20261201T020000Z.sql.age', stream(clear)))).toBe('not-age');
      expect(await s.latest()).toBeNull();
    });

    it('refuses a name that is not a dump name', async () => {
      const s = await store();
      for (const bad of ['../asf-20261201T020000Z.sql.age', 'asf-20261201T020000Z.sql', 'x/asf-1.sql.age', '']) {
        expect(await refusal(s.put(bad, stream(ageBytes('x'))))).toBe('bad-name');
      }
      expect(await s.latest()).toBeNull();
    });

    it('never overwrites a stored dump', async () => {
      const s = await store();
      const first = ageBytes('first');
      await s.put('asf-20261201T020000Z.sql.age', stream(first));
      expect(await refusal(s.put('asf-20261201T020000Z.sql.age', stream(ageBytes('second'))))).toBe('exists');
      expect((await read(await s.get('asf-20261201T020000Z.sql.age'))).equals(first)).toBe(true);
    });

    it('rejects an unknown name on get', async () => {
      const s = await store();
      expect(await refusal(s.get('asf-20261201T020000Z.sql.age'))).toBe('not-found');
    });
  });
}

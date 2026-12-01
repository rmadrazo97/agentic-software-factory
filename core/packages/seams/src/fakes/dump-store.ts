// `FakeDumpStore` (plan v0.8 §5 `fakes/`; request ahead-v08-ops 2): an in-memory dump store
// with the seam's rules (names, `age` only, no overwrite) and a record of every byte it accepted,
// so a service test can assert inv-82: what reached storage starts with an `age` header.
import { Readable } from 'node:stream';
import { AGE_HEADER_MAX, checkAgeHeader, isDumpName } from '@asf/api';
import { type DumpStore, DumpStoreError } from '../dump-store.js';

export class FakeDumpStore implements DumpStore {
  readonly objects = new Map<string, { data: Buffer; at: Date }>();
  /** Every accepted dump's bytes, in order. Refused data never lands here. */
  readonly received: Buffer[] = [];
  /** Set to make every call fail as storage would. */
  down: 'unavailable' | 'denied' | null = null;
  constructor(private readonly now: () => Date = () => new Date()) {}

  private check(): void {
    if (this.down) throw new DumpStoreError(this.down, 'fake-down');
  }

  async put(name: string, data: Readable): Promise<void> {
    if (!isDumpName(name)) {
      data.destroy();
      throw new DumpStoreError('refused', 'name');
    }
    const chunks: Buffer[] = [];
    try {
      for await (const c of data) chunks.push(Buffer.from(c as Uint8Array));
    } catch {
      throw new DumpStoreError('refused', 'source');
    }
    const all = Buffer.concat(chunks);
    if (all.length === 0) throw new DumpStoreError('refused', 'empty');
    const c = checkAgeHeader(all.subarray(0, AGE_HEADER_MAX));
    if (!c.ok) throw new DumpStoreError('refused', c.reason === 'need-more' ? 'not-age' : c.reason);
    this.check();
    if (this.objects.has(name)) throw new DumpStoreError('exists', 'name-taken');
    this.received.push(all);
    this.objects.set(name, { data: all, at: new Date(Math.floor(this.now().getTime() / 1000) * 1000) });
  }

  async latest(): Promise<{ name: string; at: Date } | null> {
    this.check();
    let best: { name: string; at: Date } | null = null;
    for (const [name, o] of this.objects) {
      if (!best || o.at > best.at || (o.at.getTime() === best.at.getTime() && name > best.name)) {
        best = { name, at: o.at };
      }
    }
    return best;
  }

  async get(name: string): Promise<Readable> {
    if (!isDumpName(name)) throw new DumpStoreError('refused', 'name');
    this.check();
    const o = this.objects.get(name);
    if (!o) throw new DumpStoreError('not-found', 'no-such-key');
    return Readable.from([o.data], { objectMode: false });
  }
}

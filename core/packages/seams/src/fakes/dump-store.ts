// `FakeDumpStore` (plan-v0.8 §5): an in-memory dump store with the seam's rules (service names
// only, no overwrite, `age` bytes only). It records every `put`'s first bytes so a test can show
// that nothing but `age` headers reached it (inv-82). Passes `dumpStoreContract`.
import { Readable } from 'node:stream';
import { AGE_HEADER, DUMP_NAME_RE, type DumpStore, DumpStoreError } from '../tracker.js';

export class FakeDumpStore implements DumpStore {
  private readonly objects = new Map<string, { data: Buffer; at: Date }>();
  /** The first line of every accepted `put`, in order. */
  readonly headers: string[] = [];
  /** Every `put` the store refused, by code. */
  readonly refused: DumpStoreError['code'][] = [];
  /** When true, every call rejects `unavailable` (a store that is down). */
  down = false;

  constructor(private readonly now: () => Date = () => new Date()) {}

  async put(name: string, data: Readable): Promise<void> {
    this.check();
    const refuse = (code: DumpStoreError['code'], msg: string): never => {
      this.refused.push(code);
      throw new DumpStoreError(code, msg);
    };
    if (!DUMP_NAME_RE.test(name)) refuse('bad-name', 'not a dump name');
    if (this.objects.has(name)) refuse('exists', 'a dump of that name is stored');
    const chunks: Buffer[] = [];
    for await (const c of data) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c as Uint8Array));
    const bytes = Buffer.concat(chunks);
    if (!bytes.subarray(0, AGE_HEADER.length).equals(Buffer.from(AGE_HEADER, 'utf8'))) {
      refuse('not-age', 'not an age file');
    }
    this.objects.set(name, { data: bytes, at: this.now() });
    this.headers.push(AGE_HEADER.trimEnd());
  }

  async latest(): Promise<{ name: string; at: Date } | null> {
    this.check();
    const names = [...this.objects.keys()].sort();
    const name = names.at(-1);
    if (name === undefined) return null;
    return { name, at: (this.objects.get(name) as { at: Date }).at };
  }

  async get(name: string): Promise<Readable> {
    this.check();
    const o = this.objects.get(name);
    if (!o) throw new DumpStoreError('not-found', 'no such dump');
    return Readable.from([Buffer.from(o.data)]);
  }

  /** The names stored, oldest first. */
  names(): string[] {
    return [...this.objects.keys()].sort();
  }

  private check(): void {
    if (this.down) throw new DumpStoreError('unavailable', 'dump store unavailable');
  }
}

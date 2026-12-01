// In-memory `DeliveryLedger`: for a single-process service and for tests. The durable one is a
// store table (see the request file); this one forgets on restart, which the notes record.
import type { Clock } from '@asf/seams';
import { systemClock } from '@asf/seams';
import type { DeliveryLedger } from './contract.js';

export class MemoryDeliveryLedger implements DeliveryLedger {
  /** Forgets keys of a delivery that did not wake (the intake's `release`). */
  async release(source: string, keys: readonly string[]): Promise<void> {
    for (const k of keys) this.rows.delete(`${source}\u0000${k}`);
  }

  private readonly rows = new Map<string, number>();

  constructor(private readonly opts: { maxEntries?: number; clock?: Clock } = {}) {}

  private get clock(): Clock {
    return this.opts.clock ?? systemClock;
  }

  get size(): number {
    return this.rows.size;
  }

  private prune(now: number): void {
    for (const [k, exp] of this.rows) if (exp <= now) this.rows.delete(k);
  }

  async claim(source: string, keys: readonly string[], expiresAt: Date): Promise<'new' | 'seen' | 'full'> {
    const now = this.clock.now().getTime();
    const ids = keys.map((k) => `${source}\u0000${k}`);
    for (const id of ids) {
      const exp = this.rows.get(id);
      if (exp !== undefined && exp > now) return 'seen';
    }
    const max = this.opts.maxEntries ?? 100_000;
    if (this.rows.size + ids.length > max) {
      this.prune(now);
      // Fail closed: forgetting live rows to make room would reopen a replay.
      if (this.rows.size + ids.length > max) return 'full';
    }
    for (const id of ids) this.rows.set(id, expiresAt.getTime());
    return 'new';
  }
}

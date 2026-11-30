// The executor every query runs on: the pool outside a transaction, one client inside it.
// `atomic` opens a transaction on the pool, or a savepoint inside an open transaction, so a
// method that throws leaves nothing behind even when it joined a caller's `tx` (the port's
// "nothing was written" promise on StoreConflictError).
import type pg from 'pg';
import { mapPgError } from './errors.js';

export type Row = Record<string, unknown>;

export interface Db {
  query<R extends Row = Row>(text: string, params?: readonly unknown[]): Promise<R[]>;
  /** Runs `fn` all or nothing: a transaction, or a savepoint when already inside one. */
  atomic<T>(fn: (db: Db) => Promise<T>): Promise<T>;
}

async function run<R extends Row>(
  q: pg.Pool | pg.PoolClient,
  text: string,
  params: readonly unknown[] | undefined,
): Promise<R[]> {
  try {
    const res = await q.query<R>(text, params as unknown[] | undefined);
    return res.rows;
  } catch (e) {
    throw mapPgError(e);
  }
}

/** Serialises async sections, so concurrent calls on one transaction cannot interleave savepoints. */
class Serial {
  private tail: Promise<unknown> = Promise.resolve();
  run<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.tail.then(fn, fn);
    this.tail = next.catch(() => undefined);
    return next;
  }
}

export class PoolDb implements Db {
  constructor(private readonly pool: pg.Pool) {}

  query<R extends Row = Row>(text: string, params?: readonly unknown[]): Promise<R[]> {
    return run<R>(this.pool, text, params);
  }

  async atomic<T>(fn: (db: Db) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    let broken = false;
    try {
      await client.query('BEGIN');
      const value = await fn(new TxDb(client, { n: 0 }));
      await client.query('COMMIT');
      return value;
    } catch (e) {
      try {
        await client.query('ROLLBACK');
      } catch {
        broken = true;
      }
      throw mapPgError(e);
    } finally {
      client.release(broken);
    }
  }
}

export class TxDb implements Db {
  private readonly serial = new Serial();

  constructor(
    private readonly client: pg.PoolClient,
    private readonly savepoints: { n: number },
  ) {}

  query<R extends Row = Row>(text: string, params?: readonly unknown[]): Promise<R[]> {
    return run<R>(this.client, text, params);
  }

  atomic<T>(fn: (db: Db) => Promise<T>): Promise<T> {
    return this.serial.run(async () => {
      this.savepoints.n += 1;
      const name = `asf_sp_${this.savepoints.n}`;
      await this.client.query(`SAVEPOINT ${name}`);
      try {
        const value = await fn(new TxDb(this.client, this.savepoints));
        await this.client.query(`RELEASE SAVEPOINT ${name}`);
        return value;
      } catch (e) {
        await this.client.query(`ROLLBACK TO SAVEPOINT ${name}`);
        await this.client.query(`RELEASE SAVEPOINT ${name}`);
        throw mapPgError(e);
      }
    });
  }
}

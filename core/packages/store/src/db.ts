// The executor every query runs on: the pool outside a transaction, one client inside it.
// `atomic` opens a transaction on the pool, or a savepoint inside an open transaction, so a
// method that throws leaves nothing behind even when it joined a caller's `tx` (the port's
// "nothing was written" promise on StoreConflictError). The open transaction is also kept in
// AsyncLocalStorage, so a nested `store.tx` (or a store call made inside one) joins it instead
// of taking a second connection that would wait on the first one's row locks.
import { AsyncLocalStorage } from 'node:async_hooks';
import type pg from 'pg';
import { mapPgError } from './errors.js';

export type Row = Record<string, unknown>;

export interface Db {
  query<R extends Row = Row>(text: string, params?: readonly unknown[]): Promise<R[]>;
  /** Runs `fn` all or nothing: a transaction, or a savepoint when already inside one. */
  atomic<T>(fn: (db: Db) => Promise<T>): Promise<T>;
  /** True when `query` runs inside an open transaction (so a transaction lock lasts until it ends). */
  inTransaction(): boolean;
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

interface TxState {
  savepoints: number;
  closed: boolean;
}

const current = new AsyncLocalStorage<TxDb>();

export class TxDb implements Db {
  private readonly serial = new Serial();

  constructor(
    private readonly client: pg.PoolClient,
    private readonly state: TxState,
  ) {}

  private checkOpen(): void {
    if (this.state.closed) throw new Error('store transaction already finished');
  }

  inTransaction(): boolean {
    return !this.state.closed;
  }

  async query<R extends Row = Row>(text: string, params?: readonly unknown[]): Promise<R[]> {
    this.checkOpen();
    return run<R>(this.client, text, params);
  }

  async atomic<T>(fn: (db: Db) => Promise<T>): Promise<T> {
    this.checkOpen();
    // Called on an outer level while an inner savepoint is open: nest inside the inner one.
    const inner = current.getStore();
    if (inner && inner !== this && inner.client === this.client) return inner.atomic(fn);
    return this.serial.run(async () => {
      this.state.savepoints += 1;
      const name = `asf_sp_${this.state.savepoints}`;
      await this.client.query(`SAVEPOINT ${name}`);
      const child = new TxDb(this.client, this.state);
      try {
        const value = await current.run(child, () => fn(child));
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

/** The pool; joins the caller's open transaction when there is one. */
export class PoolDb implements Db {
  constructor(private readonly pool: pg.Pool) {}

  inTransaction(): boolean {
    return current.getStore() !== undefined;
  }

  query<R extends Row = Row>(text: string, params?: readonly unknown[]): Promise<R[]> {
    const tx = current.getStore();
    return tx ? tx.query<R>(text, params) : run<R>(this.pool, text, params);
  }

  async atomic<T>(fn: (db: Db) => Promise<T>): Promise<T> {
    const tx = current.getStore();
    if (tx) return tx.atomic(fn);
    const client = await this.pool.connect();
    const state: TxState = { savepoints: 0, closed: false };
    let broken = false;
    try {
      await client.query('BEGIN');
      const root = new TxDb(client, state);
      const value = await current.run(root, () => fn(root));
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
      state.closed = true;
      client.release(broken);
    }
  }
}

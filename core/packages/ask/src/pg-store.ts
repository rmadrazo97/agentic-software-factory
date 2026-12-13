// `AskLogStore` on Postgres (`ask_log`: `@asf/store` migration `20261208000000005_ask.sql`).
// The cap is enforced here, not by the caller (ASK-4): `admit` takes a per-person transaction lock
// (`ASK_LOCK`, keyed by the person's UUID hash), counts the last 24 hours and inserts, so two
// concurrent asks at 19 cannot both pass. Typed against a minimal pool shape, so shipped code
// imports no driver: the service passes its own `pg.Pool`.
import { ASK_LIMITS, ASK_LOCK, type AskAdmission, type AskLogRow, type AskLogStore } from './contract.js';

export interface PgClientLike {
  query(text: string, values?: unknown[]): Promise<{ rows: Record<string, unknown>[]; rowCount: number | null }>;
  release(): void;
}
export interface PgPoolLike {
  connect(): Promise<PgClientLike>;
  query(text: string, values?: unknown[]): Promise<{ rows: Record<string, unknown>[]; rowCount: number | null }>;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function checkPerson(personId: string): void {
  if (!UUID.test(personId)) throw new Error('ask log: person must be an opaque UUID');
}

export class PgAskLogStore implements AskLogStore {
  constructor(private readonly pool: PgPoolLike) {}

  async countSince(personId: string, since: Date): Promise<number> {
    checkPerson(personId);
    const r = await this.pool.query('SELECT count(*)::int AS n FROM ask_log WHERE person = $1 AND at > $2', [
      personId,
      since,
    ]);
    return Number(r.rows[0]?.n ?? 0);
  }

  async admit(i: {
    runId: string;
    personId: string;
    maskedQuestion: string;
    at: Date;
    perDay: number;
  }): Promise<AskAdmission> {
    checkPerson(i.personId);
    const c = await this.pool.connect();
    try {
      await c.query('BEGIN');
      await c.query('SELECT pg_advisory_xact_lock($1, hashtext($2::text) # $3)', [
        ASK_LOCK.namespace,
        i.personId,
        ASK_LOCK.key,
      ]);
      const n = await c.query('SELECT count(*)::int AS n FROM ask_log WHERE person = $1 AND at > $2', [
        i.personId,
        new Date(i.at.getTime() - DAY_MS),
      ]);
      if (Number(n.rows[0]?.n ?? 0) >= i.perDay) {
        await c.query('ROLLBACK');
        return { refused: 'cap-per-day' };
      }
      const r = await c.query(
        'INSERT INTO ask_log (person, at, masked_question, run_id) VALUES ($1, $2, $3, $4) RETURNING id::text AS id',
        [i.personId, i.at, i.maskedQuestion, i.runId],
      );
      await c.query('COMMIT');
      return { admitted: { id: String(r.rows[0]?.id) } };
    } catch (e) {
      await c.query('ROLLBACK').catch(() => undefined);
      throw e;
    } finally {
      c.release();
    }
  }

  async cited(id: string, paths: readonly string[]): Promise<void> {
    // Set once: a row that already holds paths is not rewritten (the database trigger refuses too).
    await this.pool.query("UPDATE ask_log SET paths = $2 WHERE id = $1::bigint AND paths = '{}'", [
      id,
      [...paths].slice(0, ASK_LIMITS.claimsMax),
    ]);
  }

  async withdraw(id: string): Promise<void> {
    await this.pool.query('DELETE FROM ask_log WHERE id = $1::bigint', [id]);
  }

  async expire(now: Date): Promise<number> {
    const r = await this.pool.query('DELETE FROM ask_log WHERE at <= $1', [
      new Date(now.getTime() - ASK_LIMITS.logDays * DAY_MS),
    ]);
    return r.rowCount ?? 0;
  }

  /** Test and ops read: every row of one person, oldest first. */
  async rows(personId: string): Promise<AskLogRow[]> {
    checkPerson(personId);
    const r = await this.pool.query(
      'SELECT id::text AS id, run_id::text AS run_id, person::text AS person, at, masked_question, paths FROM ask_log WHERE person = $1 ORDER BY id',
      [personId],
    );
    return r.rows.map((x) => ({
      id: String(x.id),
      runId: String(x.run_id),
      personId: String(x.person),
      at: x.at as Date,
      maskedQuestion: String(x.masked_question),
      paths: (x.paths as string[]) ?? [],
    }));
  }
}

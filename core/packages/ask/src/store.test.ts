// The ask log store contract on the in-memory reference and on Postgres (the store's migrations,
// `ask_log` among them since the v1.x wave 1 contracts: `…_ask.sql`). Postgres needs DATABASE_URL, e.g.
// `scripts/dev-pg.sh run -- pnpm --filter @asf/ask test`; without it the Postgres half skips
// (and fails in CI, as the store package's tests do).
import { randomBytes, randomUUID } from 'node:crypto';
import { migrate } from '@asf/store';
import pg from 'pg';
import { afterAll, describe, expect, it } from 'vitest';
import { PgAskLogStore } from './pg-store.js';
import { askLogStoreContract } from './testing/index.js';
import { MemoryAskLogStore } from './testing/memory-store.js';

const baseUrl = process.env.DATABASE_URL;
if (!baseUrl && process.env.CI) throw new Error('DATABASE_URL must be set in CI');

askLogStoreContract('memory reference', async () => {
  const store = new MemoryAskLogStore();
  return {
    store,
    newPerson: async () => randomUUID(),
    newRun: async () => randomUUID(),
    rows: (p) => store.rows(p),
    cleanup: async () => {},
  };
});

describe('the contract has teeth', () => {
  it('a store that awaits between count and insert admits past the cap', async () => {
    class Unlocked extends MemoryAskLogStore {
      override async admit(i: { runId: string; personId: string; maskedQuestion: string; at: Date; perDay: number }) {
        const n = await this.countSince(i.personId, new Date(i.at.getTime() - 86_400_000));
        await new Promise((r) => setTimeout(r, 1));
        if (n >= i.perDay) return { refused: 'cap-per-day' as const };
        this.rowsAll.push({
          id: randomUUID(),
          runId: i.runId,
          personId: i.personId,
          at: i.at,
          maskedQuestion: i.maskedQuestion,
          paths: [],
        });
        return { admitted: { id: 'x' } };
      }
    }
    const s = new Unlocked();
    const p = randomUUID();
    const out = await Promise.all(
      Array.from({ length: 30 }, () =>
        s.admit({ runId: randomUUID(), personId: p, maskedQuestion: 'q', at: new Date(), perDay: 20 }),
      ),
    );
    expect(out.filter((o) => 'admitted' in o).length).toBeGreaterThan(20);
  });
});

const created: string[] = [];
const pools: pg.Pool[] = [];

function dbUrl(name: string): string {
  const u = new URL(baseUrl as string);
  u.pathname = `/${name}`;
  return u.toString();
}

async function freshDb(): Promise<{ pool: pg.Pool; url: string }> {
  const name = `asf_ask_${randomBytes(6).toString('hex')}`;
  const admin = new pg.Client({ connectionString: baseUrl });
  await admin.connect();
  await admin.query(`CREATE DATABASE ${name}`);
  await admin.end();
  created.push(name);
  const url = dbUrl(name);
  await migrate({ databaseUrl: url });
  const pool = new pg.Pool({ connectionString: url, max: 12 });
  pools.push(pool);
  return { pool, url };
}

/** An `ask` run row (D3: trigger `ask`, no item, brief, branch or pull request). */
async function askRun(pool: pg.Pool): Promise<string> {
  const sha = 'a'.repeat(40);
  const r = await pool.query(
    `INSERT INTO runs (app, lane, agent, trigger, state, route, spend_note, isolation_delivered, egress_delivered,
       harness_type, harness_version, model_tier, model_id, factory_commit, app_commit)
     VALUES ('control', 'ask', 'core:answer', 'ask', 'queued', 'seat', 'seat, uncounted', 'vm', 'none',
       'claude-code', '2.1.3', 'tier/coding-mid', 'claude-sonnet-4-5', $1, $1) RETURNING id::text AS id`,
    [sha],
  );
  return String(r.rows[0]?.id);
}

afterAll(async () => {
  for (const p of pools) await p.end();
  if (!baseUrl) return;
  const admin = new pg.Client({ connectionString: baseUrl });
  await admin.connect();
  for (const n of created) await admin.query(`DROP DATABASE IF EXISTS ${n} WITH (FORCE)`);
  await admin.end();
});

describe.skipIf(!baseUrl)('Postgres', () => {
  askLogStoreContract('postgres', async () => {
    const { pool } = await freshDb();
    const store = new PgAskLogStore(pool);
    return {
      store,
      newPerson: async () => {
        const r = await pool.query('INSERT INTO person_ids (forge_id) VALUES ($1) RETURNING opaque_id::text AS id', [
          1 + Math.floor(Math.random() * 2 ** 40),
        ]);
        return String(r.rows[0]?.id);
      },
      newRun: () => askRun(pool),
      rows: (p) => store.rows(p),
      cleanup: async () => {},
    };
  });

  describe('the migration', () => {
    it('refuses an unknown person, a changed question and paths set twice; a forgotten person forgets their asks', async () => {
      const { pool } = await freshDb();
      const store = new PgAskLogStore(pool);
      await expect(
        store.admit({
          runId: await askRun(pool),
          personId: randomUUID(),
          maskedQuestion: 'q',
          at: new Date(),
          perDay: 5,
        }),
      ).rejects.toThrow(/foreign key/);
      const person = String(
        (await pool.query('INSERT INTO person_ids (forge_id) VALUES (77) RETURNING opaque_id::text AS id')).rows[0]?.id,
      );
      // D3: a row names a real `ask` run, once.
      await expect(
        store.admit({ runId: randomUUID(), personId: person, maskedQuestion: 'q', at: new Date(), perDay: 5 }),
      ).rejects.toThrow(/foreign key/);
      const run = await askRun(pool);
      const a = await store.admit({ runId: run, personId: person, maskedQuestion: 'q', at: new Date(), perDay: 5 });
      if (!('admitted' in a)) throw new Error('not admitted');
      await expect(
        store.admit({ runId: run, personId: person, maskedQuestion: 'q2', at: new Date(), perDay: 5 }),
      ).rejects.toThrow(/duplicate key/);
      await expect(pool.query("UPDATE ask_log SET masked_question = 'other'")).rejects.toThrow(/fixed/);
      await store.cited(a.admitted.id, ['control/AGENTS.md']);
      await expect(pool.query("UPDATE ask_log SET paths = '{control/x.md}'")).rejects.toThrow(/set once/);
      await expect(pool.query("UPDATE ask_log SET paths = '{a,b,c,d,e,f,g,h,i,j,k}'")).rejects.toThrow();
      await pool.query('DELETE FROM person_ids WHERE opaque_id = $1', [person]);
      expect((await pool.query('SELECT count(*)::int AS n FROM ask_log')).rows[0]?.n).toBe(0);
    });

    it('the service role may insert and set paths, not rewrite the question', async () => {
      const { pool } = await freshDb();
      const grants = await pool.query(
        "SELECT privilege_type FROM information_schema.role_table_grants WHERE table_name = 'ask_log' AND grantee = 'asf_service' ORDER BY 1",
      );
      expect(grants.rows.map((r) => r.privilege_type)).toEqual(['DELETE', 'INSERT', 'SELECT']);
      const cols = await pool.query(
        "SELECT column_name FROM information_schema.column_privileges WHERE table_name = 'ask_log' AND grantee = 'asf_service' AND privilege_type = 'UPDATE'",
      );
      expect(cols.rows.map((r) => r.column_name)).toEqual(['paths']);
    });

    it('refuses a person that is not a UUID before any query', async () => {
      const store = new PgAskLogStore({
        connect: async () => {
          throw new Error('no query expected');
        },
        query: async () => {
          throw new Error('no query expected');
        },
      });
      await expect(store.countSince("x' OR 1=1 --", new Date())).rejects.toThrow(/opaque UUID/);
    });
  });
});

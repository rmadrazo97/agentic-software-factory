// V4-0 acceptance for migrations/20261203000000000_observation.sql (plan-v0.4 §6, §8): it applies
// over a v0.3 database holding rows; `person_ids` is the service's to read, add and delete; the
// export cursor starts at 0; a redacted brief can hold no body; old text expiries are clamped to
// 30 days; and the run log loses only rows past 12 months by the database clock, for owner and
// service alike, while UPDATE and TRUNCATE stay refused (inv-35 at the database). Needs Postgres
// (DATABASE_URL, or `scripts/dev-pg.sh run -- pnpm --filter @asf/store test`). V4-1 owns this file
// after wave A.
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const run = promisify(execFile);
const storeDir = fileURLToPath(new URL('..', import.meta.url));
const migrationsDir = fileURLToPath(new URL('../migrations', import.meta.url));
const migrateBin = fileURLToPath(new URL('../node_modules/node-pg-migrate/bin/node-pg-migrate.js', import.meta.url));
const baseUrl = process.env.DATABASE_URL;
if (!baseUrl && process.env.CI) throw new Error('DATABASE_URL must be set in CI');

/**
 * V8-14: this file's checks run on the schema before decision 56's removal
 * (`20261207000000002_request_text_out`, its own test in request-text-out-migration.test.ts), which
 * refuses a database holding open items outside the tracker: this file's migrate leaves it out.
 */
const SKIP_REQUEST_TEXT_OUT = '\\..*|20261207000000002_request_text_out\\.sql';

const MIGRATION = '20261203000000000_observation';
/** v0.1's two, v0.2's one and v0.3's one. */
const V03_MIGRATIONS = 4;
/** Migrations after this one (v0.5 gates, v0.6 sandbox, v0.7 key route x2, v0.8 launch, v0.8 agentic defence x3; v1.x: trg_schedule, ask, cht, map), applied by a plain `migrate(url)` too. */
// Autonomy (plan-autonomy, `20261209…`): counted from the folder, so parallel AU merges don't collide.
const LATER_MIGRATIONS =
  15 +
  readdirSync(fileURLToPath(new URL('../migrations', import.meta.url))).filter(
    (f) => f.endsWith('.sql') && f >= '20261209',
  ).length;
const created: string[] = [];

function urlFor(database: string): string {
  const url = new URL(baseUrl ?? '');
  url.pathname = `/${database}`;
  return url.toString();
}

async function withClient<T>(url: string, fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

async function freshDatabase(): Promise<string> {
  const name = `asf_v40_${randomBytes(6).toString('hex')}`;
  await withClient(urlFor('postgres'), (c) => c.query(`CREATE DATABASE ${name}`));
  created.push(name);
  return urlFor(name);
}

async function migrate(url: string, count?: number): Promise<void> {
  await run(
    process.execPath,
    [
      migrateBin,
      'up',
      ...(count === undefined ? [] : [String(count)]),
      '--ignore-pattern',
      SKIP_REQUEST_TEXT_OUT,
      '--migrations-dir',
      'migrations',
      '--database-url-var',
      'DATABASE_URL',
    ],
    { cwd: storeDir, env: { ...process.env, DATABASE_URL: url } },
  );
}

async function errorOf(p: Promise<unknown>): Promise<{ code?: string; message: string }> {
  try {
    await p;
  } catch (e) {
    return e as { code?: string; message: string };
  }
  throw new Error('expected a refusal');
}

async function appliedNames(c: pg.Client): Promise<string[]> {
  return (await c.query<{ name: string }>('SELECT name FROM pgmigrations ORDER BY id')).rows.map((r) => r.name);
}

async function columns(c: pg.Client, table: string): Promise<string[]> {
  const rows = await c.query<{ column_name: string }>(
    `SELECT column_name FROM information_schema.columns WHERE table_name = $1 ORDER BY column_name`,
    [table],
  );
  return rows.rows.map((r) => r.column_name);
}

interface Seeded {
  item: string;
  brief: string;
  longText: string;
  shortText: string;
}

/** An item with an accepted brief, two text rows (one expiring after 90 days) and a log row (v0.3 shapes). */
async function seed(c: pg.Client): Promise<Seeded> {
  const long = await c.query<{ id: string }>(
    `INSERT INTO run_text (kind, body, expires_at) VALUES ('request', 'please add a page', now() + interval '90 days') RETURNING id`,
  );
  const short = await c.query<{ id: string }>(
    `INSERT INTO run_text (kind, body, expires_at) VALUES ('question', '[]', now() + interval '14 days') RETURNING id`,
  );
  const item = await c.query<{ id: string }>(
    `INSERT INTO work_items (app, requester_id, requester_login, state, route, request_text_id)
     VALUES ('my-app', 1, 'owner', 'in_review', 'brief', $1) RETURNING id`,
    [long.rows[0]?.id],
  );
  const itemId = item.rows[0]?.id ?? '';
  const brief = await c.query<{ id: string }>(
    `INSERT INTO briefs (work_item_id, version, status, body, sha256, accepted_by, accepted_at, expires_at)
     VALUES ($1, 1, 'accepted', '{"title":"Add a page"}', $2, 1, now(), now() + interval '14 days') RETURNING id`,
    [itemId, 'b'.repeat(64)],
  );
  await c.query(
    `INSERT INTO run_log (work_item_id, event, decision, actor, data) VALUES ($1, 'brief.accepted', 'ok', 'owner:1@cli', '{}')`,
    [itemId],
  );
  return {
    item: itemId,
    brief: brief.rows[0]?.id ?? '',
    longText: long.rows[0]?.id ?? '',
    shortText: short.rows[0]?.id ?? '',
  };
}

describe('observation migration file', () => {
  const text = readFileSync(`${migrationsDir}/${MIGRATION}.sql`, 'utf8');
  it('is forward only, with one up marker on line 1 and no other marker line', () => {
    expect(text.startsWith('-- Up Migration\n')).toBe(true);
    expect(text.match(/^\s*--[\s-]*up\s+migration/gim)).toHaveLength(1);
    expect(text).not.toMatch(/^\s*--[\s-]*down\s+migration/im);
  });
  it('sorts after every v0.1 to v0.3 migration', () => {
    const files = readdirSync(migrationsDir)
      .filter((f) => f.endsWith('.sql'))
      .sort((a, b) => a.localeCompare(b));
    // + 1: V8-14's removal, which this file's migrate leaves out.
    expect(files).toHaveLength(V03_MIGRATIONS + 1 + LATER_MIGRATIONS + 1);
    expect(files[V03_MIGRATIONS]).toBe(`${MIGRATION}.sql`);
  });
  it('the trigger function tests TG_OP before it reads OLD, and reads no table', () => {
    const fn = text.slice(text.indexOf('CREATE OR REPLACE FUNCTION'), text.indexOf('$$;'));
    expect(fn.indexOf("TG_OP = 'DELETE'")).toBeLessThan(fn.indexOf('OLD.at'));
    expect(fn).toMatch(/RETURN OLD;/);
    expect(fn.replace(/--.*$/gm, '')).not.toMatch(/\b(from|join)\b/i);
  });
});

describe.skipIf(!baseUrl)('observation migration', () => {
  afterAll(async () => {
    if (!baseUrl) return;
    await withClient(urlFor('postgres'), async (c) => {
      for (const name of created.splice(0)) await c.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    });
  });

  it('applies over a v0.3 database with rows, keeping every row and clamping long text expiries', async () => {
    const url = await freshDatabase();
    await migrate(url, V03_MIGRATIONS);
    const ids = await withClient(url, async (c) => {
      expect(await columns(c, 'briefs')).not.toContain('redacted_at');
      return seed(c);
    });
    await migrate(url, 1);
    await withClient(url, async (c) => {
      const names = await appliedNames(c);
      expect(names).toHaveLength(V03_MIGRATIONS + 1);
      expect(names[names.length - 1]).toBe(MIGRATION);
      expect(await columns(c, 'person_ids')).toEqual(['created_at', 'forge_id', 'opaque_id']);
      expect(await columns(c, 'factory_state')).toContain('export_cursor');
      expect(await columns(c, 'briefs')).toContain('redacted_at');
      expect((await c.query('SELECT export_cursor FROM factory_state')).rows).toEqual([{ export_cursor: '0' }]);
      const b = await c.query('SELECT body, redacted_at, sha256 FROM briefs WHERE id = $1', [ids.brief]);
      expect(b.rows[0]).toEqual({ body: { title: 'Add a page' }, redacted_at: null, sha256: 'b'.repeat(64) });
      const t = await c.query<{ id: string; days: number }>(
        `SELECT id, round(extract(epoch FROM expires_at - created_at) / 86400)::int AS days FROM run_text ORDER BY days`,
      );
      expect(t.rows).toEqual([
        { id: ids.shortText, days: 14 },
        { id: ids.longText, days: 30 },
      ]);
      expect((await c.query('SELECT count(*)::int AS n FROM run_log')).rows[0]).toEqual({ n: 1 });
      expect((await c.query('SELECT count(*)::int AS n FROM person_ids')).rows[0]).toEqual({ n: 0 });
      const idx = await c.query(`SELECT indexdef FROM pg_indexes WHERE indexname = 'run_log_at'`);
      expect(idx.rows[0]?.indexdef).toMatch(/ON public\.run_log USING btree \(at\)/);
      // Review M1: the digest's reads by event and time stay bounded on a flooded log.
      const byEvent = await c.query(`SELECT indexdef FROM pg_indexes WHERE indexname = 'run_log_event_at'`);
      expect(byEvent.rows[0]?.indexdef).toMatch(/ON public\.run_log USING btree \(event, at\)/);
    });
    // The later migrations apply on top; this one stays in its place.
    await migrate(url);
    await withClient(url, async (c) => {
      const names = await appliedNames(c);
      expect(names).toHaveLength(V03_MIGRATIONS + 1 + LATER_MIGRATIONS);
      expect(names[V03_MIGRATIONS]).toBe(MIGRATION);
    });
  }, 60_000);

  describe('after it', () => {
    let url = '';
    beforeAll(async () => {
      url = await freshDatabase();
      await migrate(url);
    }, 60_000);

    async function inTx<T>(fn: (c: pg.Client, ids: Seeded) => Promise<T>): Promise<T> {
      return withClient(url, async (c) => {
        await c.query('BEGIN');
        try {
          return await fn(c, await seed(c));
        } finally {
          await c.query('ROLLBACK');
        }
      });
    }

    async function logRow(c: pg.Client, age: string): Promise<string> {
      const r = await c.query<{ id: string }>(
        `INSERT INTO run_log (at, event, decision, actor, data) VALUES (now() - $1::interval, 'factory.resumed', 'ok', 'service', '{}') RETURNING id`,
        [age],
      );
      return r.rows[0]?.id ?? '';
    }

    it('person_ids: the service reads, adds and deletes; one row per forge ID; no update', async () => {
      await inTx(async (c) => {
        await c.query('SET LOCAL ROLE asf_service');
        const row = await c.query<{ opaque_id: string }>(
          `INSERT INTO person_ids (forge_id) VALUES (1001) RETURNING opaque_id`,
        );
        expect(row.rows[0]?.opaque_id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
        await c.query('SAVEPOINT s');
        expect((await errorOf(c.query(`INSERT INTO person_ids (forge_id) VALUES (1001)`))).code).toBe('23505');
        await c.query('ROLLBACK TO SAVEPOINT s');
        expect((await errorOf(c.query(`INSERT INTO person_ids (forge_id) VALUES (0)`))).code).toBe('23514');
        await c.query('ROLLBACK TO SAVEPOINT s');
        expect((await errorOf(c.query(`UPDATE person_ids SET forge_id = 1002`))).code).toBe('42501');
        await c.query('ROLLBACK TO SAVEPOINT s');
        expect((await c.query(`DELETE FROM person_ids WHERE forge_id = 1001`)).rowCount).toBe(1);
      });
    });

    it('person_ids is not readable by a role without the grant', async () => {
      await withClient(url, async (c) => {
        const r = await c.query(
          `SELECT has_table_privilege('public', 'person_ids', 'SELECT') AS pub,
                  has_table_privilege('asf_service', 'person_ids', 'UPDATE') AS upd`,
        );
        expect(r.rows[0]).toEqual({ pub: false, upd: false });
      });
    });

    it('the service moves the export cursor', async () => {
      await inTx(async (c) => {
        await c.query('SET LOCAL ROLE asf_service');
        await c.query('UPDATE factory_state SET export_cursor = GREATEST(export_cursor, 42)');
        expect((await c.query('SELECT export_cursor FROM factory_state')).rows).toEqual([{ export_cursor: '42' }]);
      });
    });

    it('a brief is redacted to {} with its sha256 kept, and a redacted brief holds no body', async () => {
      await inTx(async (c, ids) => {
        await c.query('SET LOCAL ROLE asf_service');
        await c.query('SAVEPOINT s');
        expect((await errorOf(c.query(`UPDATE briefs SET redacted_at = now() WHERE id = $1`, [ids.brief]))).code).toBe(
          '23514',
        );
        await c.query('ROLLBACK TO SAVEPOINT s');
        await c.query(`UPDATE briefs SET body = '{}', redacted_at = now() WHERE id = $1`, [ids.brief]);
        const b = await c.query('SELECT body, sha256 FROM briefs WHERE id = $1', [ids.brief]);
        expect(b.rows[0]).toEqual({ body: {}, sha256: 'b'.repeat(64) });
        expect(
          (await errorOf(c.query(`UPDATE briefs SET body = '{"title":"back"}' WHERE id = $1`, [ids.brief]))).code,
        ).toBe('23514');
      });
    });

    for (const role of ['owner', 'service'] as const) {
      describe(`run_log retention (inv-35), as the ${role}`, () => {
        async function asRole<T>(fn: (c: pg.Client) => Promise<T>): Promise<T> {
          return withClient(url, async (c) => {
            await c.query('BEGIN');
            try {
              const young = await logRow(c, '11 months');
              const old = await logRow(c, '13 months');
              const now = await logRow(c, '0 seconds');
              await c.query('SAVEPOINT rows');
              if (role === 'service') await c.query('SET LOCAL ROLE asf_service');
              (c as pg.Client & { ids?: string[] }).ids = [young, old, now];
              return await fn(c);
            } finally {
              await c.query('ROLLBACK');
            }
          });
        }
        const idsOf = (c: pg.Client) => (c as pg.Client & { ids?: string[] }).ids ?? [];

        it('deletes a row older than 12 months, sent or not, and keeps every newer row', async () => {
          await asRole(async (c) => {
            const [young, old, now] = idsOf(c);
            const del = await c.query(`DELETE FROM run_log WHERE id = $1`, [old]);
            expect(del.rowCount).toBe(1);
            const left = await c.query<{ id: string }>(`SELECT id FROM run_log WHERE id = ANY($1::bigint[])`, [
              [young, old, now],
            ]);
            expect(left.rows.map((r) => r.id).sort()).toEqual([young, now].sort());
          });
        });

        it('refuses to delete an 11-month row', async () => {
          await asRole(async (c) => {
            const err = await errorOf(c.query(`DELETE FROM run_log WHERE id = $1`, [idsOf(c)[0]]));
            expect(err.code).toBe('42501');
            expect(err.message).toMatch(/run_log is append-only: DELETE refused/);
          });
        });

        it('a delete of old and young rows together deletes nothing', async () => {
          await asRole(async (c) => {
            const err = await errorOf(c.query(`DELETE FROM run_log`));
            expect(err.code).toBe('42501');
          });
        });

        it.each([
          ['UPDATE of a 13-month row', `UPDATE run_log SET event = 'forged' WHERE at < now() - interval '12 months'`],
          ['TRUNCATE', 'TRUNCATE run_log'],
        ])('refuses %s', async (_label, sql) => {
          await asRole(async (c) => {
            const err = await errorOf(c.query(sql));
            expect(err.code).toBe('42501');
          });
        });
      });
    }
  });
});

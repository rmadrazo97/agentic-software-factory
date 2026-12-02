// v1.x wave 1 acceptance for migrations/20261210000000000_trg.sql and 20261208000000005_ask.sql
// (V1x contracts design §6): both sort after every v0.8 migration; their tables are empty on a fresh
// install (inv-X-1); the run form admits `alert` and `ask` runs with no item, brief, branch or pull
// request and `schedule` runs with no item or brief, and keeps every v0.8 form; an alert delivery is
// stored once per source and a run cites at most one alert (C9); grants are insert-only where the
// design says so. Needs Postgres (DATABASE_URL, or `scripts/dev-pg.sh run -- pnpm --filter @asf/store test`).
import { randomBytes } from 'node:crypto';
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { RUN_TRIGGERS } from '@asf/api';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrate } from './migrate.js';

const migrationsDir = fileURLToPath(new URL('../migrations', import.meta.url));
const baseUrl = process.env.DATABASE_URL;
if (!baseUrl && process.env.CI) throw new Error('DATABASE_URL must be set in CI');

// v0.8 agentic defence moved TRG's alert half to `20261208000000000_trg.sql`; v1.x keeps the clock.
const TRG = '20261208000000004_trg_schedule.sql';
const ASK = '20261208000000005_ask.sql';
/** main's last migration when the v1.x files were dated (agentic defence). */
const MAIN_LAST = '20261208000000003_dep_denied.sql';
const SHA = 'a'.repeat(40);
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

async function codeOf(p: Promise<unknown>): Promise<string | undefined> {
  try {
    await p;
  } catch (e) {
    return (e as { code?: string }).code;
  }
  throw new Error('expected a refusal');
}

/** A run row of `trigger` with the given optional columns (no item, brief or branch unless given). */
function runSql(trigger: string, cols: Record<string, string> = {}): { text: string; values: string[] } {
  const names = Object.keys(cols);
  return {
    text: `INSERT INTO runs (app, lane, agent, trigger, state, route, spend_note, isolation_delivered, egress_delivered,
       harness_type, harness_version, model_tier, model_id, factory_commit, app_commit${names.map((n) => `, ${n}`).join('')})
     VALUES ('my-app', 'maintenance', 'core:sre', '${trigger}', 'running', 'seat', 'seat, uncounted', 'vm', 'none',
       'claude-code', '2.1.3', 'tier/coding-mid', 'claude-sonnet-4-5', '${SHA}', '${SHA}'${names.map((_, i) => `, $${i + 1}`).join('')})
     RETURNING id`,
    values: Object.values(cols),
  };
}

describe('v1.x wave 1 migration files', () => {
  it('sort right after main’s last migration, TRG before ASK', () => {
    const files = readdirSync(migrationsDir)
      .filter((f) => f.endsWith('.sql'))
      .sort((a, b) => a.localeCompare(b));
    // v1.x wave 1 fix (correctness review 4): `checkOrder` refuses an unrun file that sorts before
    // a run one, so a v1.x file dated after main's next migration would stop main's start. They
    // follow main's last file directly, with the next sequence numbers of its day.
    const at = files.indexOf(MAIN_LAST);
    expect(at).toBeGreaterThanOrEqual(0);
    expect(files.slice(at + 1, at + 3)).toEqual([TRG, ASK]);
    // Every v1.x file (the four modules' tables) carries main's last day, so a later-dated main file
    // never sorts before one (it runs after them on a database that ran v1.x).
    const v1x = files.filter((f) => /_(trg_schedule|ask|cht|map)\.sql$/.test(f));
    expect(v1x).toHaveLength(4);
    expect(v1x.every((f) => f > MAIN_LAST && f.startsWith(MAIN_LAST.slice(0, 8)))).toBe(true);
  });

  it('the run trigger check names exactly the api’s run triggers (session and backlog kept)', () => {
    expect([...RUN_TRIGGERS].sort()).toEqual(
      [
        'request',
        'retry',
        'ci-failure',
        'dependency-update',
        'security-update',
        'replay',
        'schedule',
        'alert',
        'ask',
      ].sort(),
    );
  });
});

describe.skipIf(!baseUrl)('v1.x wave 1 migrations', () => {
  let url = '';

  beforeAll(async () => {
    const name = `asf_v1x_${randomBytes(6).toString('hex')}`;
    await withClient(urlFor('postgres'), (c) => c.query(`CREATE DATABASE ${name}`));
    created.push(name);
    url = urlFor(name);
    await migrate({ databaseUrl: url });
  }, 60_000);

  afterAll(async () => {
    if (!baseUrl) return;
    await withClient(urlFor('postgres'), async (c) => {
      for (const name of created) await c.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    });
  });

  it('inv-X-1: every new table is empty on a fresh install', async () => {
    await withClient(url, async (c) => {
      for (const t of ['schedules', 'hook_deliveries', 'alert_events', 'ask_log']) {
        expect((await c.query(`SELECT count(*)::int AS n FROM ${t}`)).rows[0], t).toEqual({ n: 0 });
      }
    });
  });

  it('the run form: alert and ask runs carry no item, brief, branch or pull request; schedule no item or brief', async () => {
    await withClient(url, async (c) => {
      for (const t of ['alert', 'ask', 'schedule']) {
        const s = runSql(t);
        expect((await c.query(s.text, s.values)).rows).toHaveLength(1);
      }
      const branch = { branch: 'factory/x-r1' };
      for (const t of ['alert', 'ask']) {
        const s = runSql(t, branch);
        expect(await codeOf(c.query(s.text, s.values)), t).toBe('23514');
      }
      const sched = runSql('schedule', branch);
      expect((await c.query(sched.text, sched.values)).rows).toHaveLength(1);
      // v0.8's forms stand: a request run needs an item, a brief and a branch.
      const req = runSql('request');
      expect(await codeOf(c.query(req.text, req.values))).toBe('23514');
      const unknown = runSql('webhook');
      expect(await codeOf(c.query(unknown.text, unknown.values))).toBe('23514');
    });
  });

  it('C9: one alert row per source and delivery, and a run cites at most one alert', async () => {
    await withClient(url, async (c) => {
      const s = runSql('alert');
      const run = (await c.query<{ id: string }>(s.text, s.values)).rows[0]?.id as string;
      const insert = (delivery: string, runId: string | null) =>
        c.query(
          `INSERT INTO alert_events (source, delivery_id, app, fields, run_id) VALUES ('ci-alerts', $1, 'my-app', '{"count": 3}', $2)`,
          [delivery, runId],
        );
      await insert('d-1', run);
      expect(await codeOf(insert('d-1', null))).toBe('23505');
      expect(await codeOf(insert('d-2', run))).toBe('23505');
      expect(
        await codeOf(
          c.query(
            `INSERT INTO alert_events (source, delivery_id, app, fields) VALUES ('ci-alerts', 'd-3', 'my-app', '[1]')`,
          ),
        ),
      ).toBe('23514');
    });
  });

  it('grants: alert events insert-only; the ledger and the clock as the design says; ask_log paths set once', async () => {
    await withClient(url, async (c) => {
      const grants = async (table: string) =>
        (
          await c.query<{ p: string }>(
            `SELECT privilege_type AS p FROM information_schema.role_table_grants
             WHERE table_name = $1 AND grantee = 'asf_service' ORDER BY 1`,
            [table],
          )
        ).rows.map((r) => r.p);
      expect(await grants('alert_events')).toEqual(['INSERT', 'SELECT']);
      expect(await grants('hook_deliveries')).toEqual(['DELETE', 'INSERT', 'SELECT']);
      expect(await grants('schedules')).toEqual(['INSERT', 'SELECT', 'UPDATE']);
      expect(await grants('ask_log')).toEqual(['DELETE', 'INSERT', 'SELECT']);
      const person = (
        await c.query<{ id: string }>('INSERT INTO person_ids (forge_id) VALUES (91) RETURNING opaque_id::text AS id')
      ).rows[0]?.id as string;
      const s = runSql('ask');
      const run = (await c.query<{ id: string }>(s.text, s.values)).rows[0]?.id as string;
      await c.query(`INSERT INTO ask_log (person, masked_question, run_id) VALUES ($1, 'q', $2)`, [person, run]);
      expect(
        await codeOf(
          c.query(`INSERT INTO ask_log (person, masked_question, run_id) VALUES ($1, 'q2', $2)`, [person, run]),
        ),
      ).toBe('23505');
      await expect(c.query('UPDATE ask_log SET run_id = NULL')).rejects.toThrow(/fixed/);
      // D3 (wave 2): an ask runs under a run row; a run-less ask row is refused.
      expect(await codeOf(c.query(`INSERT INTO ask_log (person, masked_question) VALUES ($1, 'q3')`, [person]))).toBe(
        '23502',
      );
    });
  });
});

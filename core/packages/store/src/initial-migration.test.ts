// WP-0c acceptance for migrations/20261130000000000_initial.sql: it applies cleanly through the
// package's `migrate` command (node-pg-migrate), and the run log is append-only for the service
// role (plan §8, §13). Needs Postgres: DATABASE_URL, or `scripts/dev-pg.sh run -- pnpm --filter
// @asf/store test`. Each test file uses its own databases in the shared cluster.
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const run = promisify(execFile);
const storeDir = fileURLToPath(new URL('..', import.meta.url));
const migrateBin = fileURLToPath(new URL('../node_modules/node-pg-migrate/bin/node-pg-migrate.js', import.meta.url));
const baseUrl = process.env.DATABASE_URL;
if (!baseUrl && process.env.CI) throw new Error('DATABASE_URL must be set in CI');

/**
 * V8-14: this file's checks run on the schema before decision 56's removal
 * (`20261207000000002_request_text_out`, its own test in request-text-out-migration.test.ts), which
 * refuses a database holding open items outside the tracker: this file's migrate leaves it out.
 */
const SKIP_REQUEST_TEXT_OUT = '\\..*|20261207000000002_request_text_out\\.sql';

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
  const name = `asf_0c_${randomBytes(6).toString('hex')}`;
  await withClient(urlFor('postgres'), (c) => c.query(`CREATE DATABASE ${name}`));
  created.push(name);
  return urlFor(name);
}

// The package's own `migrate` script: node-pg-migrate up over migrations/.
async function migrate(url: string): Promise<string> {
  const { stdout } = await run(
    process.execPath,
    [
      migrateBin,
      'up',
      '--ignore-pattern',
      SKIP_REQUEST_TEXT_OUT,
      '--migrations-dir',
      'migrations',
      '--database-url-var',
      'DATABASE_URL',
    ],
    { cwd: storeDir, env: { ...process.env, DATABASE_URL: url } },
  );
  return stdout;
}

// The first `n` migrations only (`node-pg-migrate up <n>`).
async function migrateFirst(url: string, n: number): Promise<void> {
  await run(
    process.execPath,
    [migrateBin, 'up', String(n), '--migrations-dir', 'migrations', '--database-url-var', 'DATABASE_URL'],
    { cwd: storeDir, env: { ...process.env, DATABASE_URL: url } },
  );
}

// Runs `sql` as asf_service (the service's role) inside a transaction that is rolled back.
async function asService(c: pg.Client, sql: string, params: unknown[] = []): Promise<pg.QueryResult> {
  await c.query('BEGIN');
  try {
    await c.query('SET LOCAL ROLE asf_service');
    return await c.query(sql, params);
  } finally {
    await c.query('ROLLBACK');
  }
}

async function errorOf(p: Promise<unknown>): Promise<{ code?: string; message: string }> {
  try {
    await p;
  } catch (e) {
    return e as { code?: string; message: string };
  }
  throw new Error('expected the statement to be refused');
}

const SHA = 'a'.repeat(40);

// Inserts an item, an accepted brief and a queued run; returns their ids.
async function seed(c: pg.Client): Promise<{ item: string; brief: string; run: string }> {
  const item = await c.query<{ id: string }>(
    `INSERT INTO work_items (app, requester_id, requester_login, state) VALUES ('my-app', 1, 'owner', 'queued') RETURNING id`,
  );
  const itemId = item.rows[0]?.id ?? '';
  const brief = await c.query<{ id: string }>(
    `INSERT INTO briefs (work_item_id, version, status, body, sha256, accepted_by, accepted_at, expires_at)
     VALUES ($1, 1, 'accepted', '{}', $2, 1, now(), now() + interval '14 days') RETURNING id`,
    [itemId, 'b'.repeat(64)],
  );
  const briefId = brief.rows[0]?.id ?? '';
  const runRow = await c.query<{ id: string }>(
    `INSERT INTO runs (work_item_id, brief_id, app, lane, agent, trigger, route, spend_note, isolation_delivered,
       egress_delivered, harness_type, harness_version, model_tier, model_id, factory_commit, app_commit, branch)
     VALUES ($1, $2, 'my-app', 'development', 'core:implementer', 'request', 'seat', 'seat, uncounted', 'poc-vm', 'open',
       'claude-code', '2.1.3', 'tier/coding-mid', 'claude-sonnet-4-5', $3, $3, 'factory/ASF-1-r1') RETURNING id`,
    [itemId, briefId, SHA],
  );
  return { item: itemId, brief: briefId, run: runRow.rows[0]?.id ?? '' };
}

// node-pg-migrate splits a .sql file at comment lines starting with "up migration" or "down
// migration". Migrations are forward only: exactly one up marker, on the first line, and no down.
describe('migration files', () => {
  const dir = fileURLToPath(new URL('../migrations', import.meta.url));
  const files = readdirSync(dir);
  it('are timestamped .sql files', () => {
    expect(files.length).toBeGreaterThan(0);
    for (const f of files) expect(f).toMatch(/^[0-9]{17}_[a-z0-9_]+\.sql$/);
  });
  it.each(files)('%s is forward only', (f) => {
    const text = readFileSync(`${dir}/${f}`, 'utf8');
    expect(text.match(/^\s*--[\s-]*up\s+migration/gim)).toHaveLength(1);
    expect(text.startsWith('-- Up Migration\n')).toBe(true);
    expect(text).not.toMatch(/^\s*--[\s-]*down\s+migration/im);
  });
});

describe.skipIf(!baseUrl)('initial migration', () => {
  let url = '';

  beforeAll(async () => {
    url = await freshDatabase();
    await migrate(url);
  }, 60_000);

  afterAll(async () => {
    if (!baseUrl) return;
    await withClient(urlFor('postgres'), async (c) => {
      for (const name of created) await c.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    });
  });

  it('creates the tables of plan §8 and the singleton factory_state row', async () => {
    await withClient(url, async (c) => {
      const tables = await c.query<{ table_name: string }>(
        `SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' ORDER BY table_name`,
      );
      expect(tables.rows.map((r) => r.table_name)).toEqual([
        // v0.7 review fix S4: every admitted model call, written at admit.
        'admitted_calls',
        // v0.8 agentic defence (plan-v0.8-security §4): TRG's alert rows, SEC's paged keys, the watch.
        // v1.x (V1x contracts design §6): ASK's log, CHT's links, MAP's legs, TRG's schedules; each
        // empty while its module is off.
        'alert_events',
        'alert_pages',
        'app_checks',
        'ask_log',
        'briefs',
        // v0.7 (plan-v0.7 §6): the three tables of the key route.
        'budget_notices',
        // v1.x wave 2: CHT's links and MAP's legs.
        'chat_links',
        'credential_leases',
        'cross_app_legs',
        'dep_denied',
        'depwatch_runs',
        'egress_denials',
        'factory_state',
        'hook_deliveries',
        // AU-2 (plan-autonomy §3): owner comments made follow-ups; empty while AU-2 is off.
        'item_follow_ups',
        // AU-19: the visual pack's item visuals (empty unless the pack is pinned).
        'item_visuals',
        // AU-17 (plan-autonomy §3): lessons and lessons proposals; empty while `learn` is off.
        'lesson_proposals',
        'lessons',
        'model_calls',
        // v0.4 (plan-v0.4 §6) and v0.5 (plan-v0.5 §6): the two tables added since v0.1.
        'person_ids',
        'pgmigrations',
        'raise_occurrences',
        // v0.8 (plan-v0.8 §6): replay sets and results.
        'replay_results',
        'replay_sets',
        'run_log',
        'run_steps',
        'run_text',
        'runs',
        'schedules',
        // v0.8: the tracker poll's cursor.
        'tracker_cursor',
        // AU-2: status comments claimed (no text); empty while `tracker.updates` is absent.
        'tracker_updates',
        'work_items',
      ]);
      const state = await c.query('SELECT id, paused FROM factory_state');
      expect(state.rows).toEqual([{ id: 1, paused: false }]);
    });
  });

  it('is a no-op when run again', async () => {
    expect(await migrate(url)).toMatch(/No migrations to run/);
  }, 60_000);

  it('applies in a second database of the same cluster (the role already exists)', async () => {
    const second = await freshDatabase();
    await migrate(second);
    await withClient(second, async (c) => {
      expect((await c.query('SELECT count(*)::int AS n FROM run_log')).rows).toEqual([{ n: 0 }]);
    });
  }, 60_000);

  describe('run_log is append-only (inv: §8 "INSERT and SELECT only")', () => {
    it('lets the service role insert and select', async () => {
      await withClient(url, async (c) => {
        await c.query('BEGIN');
        await c.query('SET LOCAL ROLE asf_service');
        const inserted = await c.query<{ id: string }>(
          `INSERT INTO run_log (event, actor, data) VALUES ('run.state', 'service', '{"n": 1}') RETURNING id`,
        );
        const rows = await c.query('SELECT event, actor, data FROM run_log WHERE id = $1', [inserted.rows[0]?.id]);
        expect(rows.rows).toEqual([{ event: 'run.state', actor: 'service', data: { n: 1 } }]);
        await c.query('ROLLBACK');
      });
    });

    // v0.4 (§6) grants DELETE for retention: a row younger than 12 months is refused by the trigger.
    it.each([
      ['UPDATE', `UPDATE run_log SET event = 'forged'`, /permission denied for table run_log/],
      ['DELETE', 'DELETE FROM run_log', /run_log is append-only: DELETE refused/],
      ['TRUNCATE', 'TRUNCATE run_log', /permission denied for table run_log/],
    ])('denies %s to the service role', async (_op, sql, message) => {
      await withClient(url, async (c) => {
        await c.query(`INSERT INTO run_log (event, actor) VALUES ('run.state', 'service')`);
        const err = await errorOf(asService(c, sql));
        expect(err.code).toBe('42501');
        expect(err.message).toMatch(message);
      });
    });

    it.each([
      ['UPDATE', `UPDATE run_log SET event = 'forged'`],
      ['DELETE', 'DELETE FROM run_log'],
      ['TRUNCATE', 'TRUNCATE run_log'],
    ])('refuses %s even to the table owner (trigger)', async (_op, sql) => {
      await withClient(url, async (c) => {
        await c.query(`INSERT INTO run_log (event, actor) VALUES ('run.state', 'service')`);
        const err = await errorOf(c.query(sql));
        expect(err.code).toBe('42501');
        expect(err.message).toMatch(/run_log is append-only/);
      });
    });

    it('does not let the service role choose the id', async () => {
      await withClient(url, async (c) => {
        const err = await errorOf(asService(c, `INSERT INTO run_log (id, event, actor) VALUES (1, 'x', 'service')`));
        expect(err.message).toMatch(/cannot insert a non-DEFAULT value into column "id"/);
      });
    });

    it('refuses free text in code columns', async () => {
      await withClient(url, async (c) => {
        const err = await errorOf(
          c.query(`INSERT INTO run_log (event, actor) VALUES ('Harness said: oops', 'service')`),
        );
        expect(err.code).toBe('23514');
      });
    });
  });

  describe('service role grants', () => {
    it('allows the work the service does', async () => {
      await withClient(url, async (c) => {
        await c.query('BEGIN');
        await c.query('SET LOCAL ROLE asf_service');
        const ids = await seed(c);
        await c.query(`UPDATE runs SET state = 'running', claimed_by = 'w1', claimed_at = now() WHERE id = $1`, [
          ids.run,
        ]);
        await c.query(`UPDATE factory_state SET paused = true, pause_reason = 'owner' WHERE id = 1`);
        const key = await c.query<{ key: string }>('SELECT key FROM work_items WHERE id = $1', [ids.item]);
        expect(key.rows[0]?.key).toMatch(/^ASF-[1-9][0-9]*$/);
        await c.query('ROLLBACK');
      });
    });

    it.each([
      ['delete a run', 'DELETE FROM runs'],
      ['delete a work item', 'DELETE FROM work_items'],
      ['add a factory_state row', 'INSERT INTO factory_state (id) VALUES (1)'],
      ['delete factory_state', 'DELETE FROM factory_state'],
      ['read the migrations table', 'SELECT * FROM pgmigrations'],
      ['create a table', 'CREATE TABLE sneaky (id int)'],
    ])('denies the service role: %s', async (_label, sql) => {
      await withClient(url, async (c) => {
        const err = await errorOf(asService(c, sql));
        expect(err.code).toBe('42501');
      });
    });
  });

  describe('constraints', () => {
    it('allows one live run per item and one accepted brief per item', async () => {
      await withClient(url, async (c) => {
        await c.query('BEGIN');
        const ids = await seed(c);
        const secondRun = await errorOf(
          c.query(
            `INSERT INTO runs (work_item_id, brief_id, app, lane, agent, trigger, route, spend_note,
               isolation_delivered, egress_delivered, harness_type, harness_version, model_tier, model_id,
               factory_commit, app_commit, branch)
             SELECT work_item_id, brief_id, app, lane, agent, trigger, route, spend_note, isolation_delivered,
               egress_delivered, harness_type, harness_version, model_tier, model_id, factory_commit, app_commit,
               'factory/ASF-1-r2' FROM runs WHERE id = $1`,
            [ids.run],
          ),
        );
        expect(secondRun.code).toBe('23505');
        await c.query('ROLLBACK');
        await c.query('BEGIN');
        const again = await seed(c);
        const secondBrief = await errorOf(
          c.query(
            `INSERT INTO briefs (work_item_id, version, status, body, sha256, accepted_by, accepted_at, expires_at)
             VALUES ($1, 2, 'accepted', '{}', $2, 1, now(), now())`,
            [again.item, 'c'.repeat(64)],
          ),
        );
        expect(secondBrief.code).toBe('23505');
        await c.query('ROLLBACK');
      });
    });

    it('allows at most one running step (the sandbox slot), triage included', async () => {
      await withClient(url, async (c) => {
        await c.query('BEGIN');
        const ids = await seed(c);
        await c.query(`INSERT INTO run_steps (work_item_id, seq, kind) VALUES ($1, 1, 'triage')`, [ids.item]);
        const err = await errorOf(
          c.query(`INSERT INTO run_steps (run_id, work_item_id, seq, kind) VALUES ($1, $2, 1, 'build')`, [
            ids.run,
            ids.item,
          ]),
        );
        expect(err.code).toBe('23505');
        await c.query('ROLLBACK');
      });
    });

    it.each([
      [
        'a build step without a run',
        `INSERT INTO run_steps (work_item_id, seq, kind) SELECT id, 1, 'build' FROM work_items`,
      ],
      ['a waiting run without wait_kind', `UPDATE runs SET state = 'waiting'`],
      ['a review wait without expiry', `UPDATE runs SET state = 'waiting', wait_kind = 'review', expires_at = NULL`],
      ['an actor outside the api form', `INSERT INTO run_log (event, actor) VALUES ('x', 'owner:octocat')`],
      ['a failed run without reason', `UPDATE runs SET state = 'failed'`],
      ['a third fix step', 'UPDATE runs SET fix_steps = 3'],
      ['a route other than seat', `UPDATE runs SET route = 'anthropic-api'`],
      ['an unknown item state', `UPDATE work_items SET state = 'done'`],
      ['a reason on an item that has not ended', `UPDATE work_items SET reason = 'limit'`],
      ['an unknown item reason', `UPDATE work_items SET state = 'failed', reason = 'oops'`],
    ])('refuses %s', async (_label, sql) => {
      await withClient(url, async (c) => {
        await c.query('BEGIN');
        await seed(c);
        const err = await errorOf(c.query(sql));
        expect(err.code).toBe('23514');
        await c.query('ROLLBACK');
      });
    });
  });
});

describe.skipIf(!baseUrl)('item reason migration (v0.1 close-out)', () => {
  afterAll(async () => {
    await withClient(urlFor('postgres'), async (c) => {
      for (const name of created.splice(0)) await c.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    });
  });

  it('backfills the reason of items that ended before it, from their last item.transition row', async () => {
    const url = await freshDatabase();
    await migrateFirst(url, 1);
    await withClient(url, async (c) => {
      const failed = await c.query(
        `INSERT INTO work_items (app, requester_id, requester_login, state) VALUES ('my-app', 1, 'owner', 'failed') RETURNING id`,
      );
      const live = await c.query(
        `INSERT INTO work_items (app, requester_id, requester_login, state) VALUES ('my-app', 1, 'owner', 'queued') RETURNING id`,
      );
      for (const id of [failed.rows[0]?.id, live.rows[0]?.id]) {
        await c.query(
          `INSERT INTO run_log (work_item_id, event, decision, reason, actor, data)
           VALUES ($1, 'item.transition', 'failed', 'harness', 'service', '{"from":"created","to":"failed"}')`,
          [id],
        );
      }
    });
    await migrate(url);
    await withClient(url, async (c) => {
      const rows = await c.query<{ state: string; reason: string | null }>(
        'SELECT state, reason FROM work_items ORDER BY state',
      );
      expect(rows.rows).toEqual([
        { state: 'failed', reason: 'harness' },
        { state: 'queued', reason: null },
      ]);
    });
  }, 60_000);
});

// V2-0 acceptance for migrations/20261201000000000_session_verify_steps.sql (plan-v0.2 §6, §8):
// it applies over a v0.1 database holding triage, build and verify step rows, it fails loudly
// when the unnamed v0.1 check is not found exactly once, and afterwards a `verify` step may have
// no run only when it names its head. Needs Postgres (DATABASE_URL, or `scripts/dev-pg.sh run --
// pnpm --filter @asf/store test`). V2-1 owns this file after wave A.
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

const MIGRATION = '20261201000000000_session_verify_steps';
/** v0.1's migrations: the initial one and the close-out's item reason. */
const V01_MIGRATIONS = 2;
const SHA = 'a'.repeat(40);
const HEAD = 'c'.repeat(40);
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
  const name = `asf_v20_${randomBytes(6).toString('hex')}`;
  await withClient(urlFor('postgres'), (c) => c.query(`CREATE DATABASE ${name}`));
  created.push(name);
  return urlFor(name);
}

/** The package's `migrate` command; `count` limits it to the first migrations not yet run. */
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

async function errorOf(p: Promise<unknown>): Promise<{ code?: string; message: string; stderr?: string }> {
  try {
    await p;
  } catch (e) {
    return e as { code?: string; message: string; stderr?: string };
  }
  throw new Error('expected a refusal');
}

async function appliedNames(c: pg.Client): Promise<string[]> {
  return (await c.query<{ name: string }>('SELECT name FROM pgmigrations ORDER BY id')).rows.map((r) => r.name);
}

async function checkNames(c: pg.Client): Promise<string[]> {
  const rows = await c.query<{ conname: string }>(
    `SELECT conname FROM pg_constraint WHERE conrelid = 'run_steps'::regclass AND contype = 'c' ORDER BY conname`,
  );
  return rows.rows.map((r) => r.conname);
}

/** An item, an accepted brief and a waiting run (v0.1 shapes). */
async function seed(c: pg.Client): Promise<{ item: string; run: string }> {
  const item = await c.query<{ id: string }>(
    `INSERT INTO work_items (app, requester_id, requester_login, state) VALUES ('my-app', 1, 'owner', 'in_review') RETURNING id`,
  );
  const itemId = item.rows[0]?.id ?? '';
  const brief = await c.query<{ id: string }>(
    `INSERT INTO briefs (work_item_id, version, status, body, sha256, accepted_by, accepted_at, expires_at)
     VALUES ($1, 1, 'accepted', '{}', $2, 1, now(), now() + interval '14 days') RETURNING id`,
    [itemId, 'b'.repeat(64)],
  );
  const runRow = await c.query<{ id: string }>(
    `INSERT INTO runs (work_item_id, brief_id, app, lane, agent, trigger, route, spend_note, isolation_delivered,
       egress_delivered, harness_type, harness_version, model_tier, model_id, factory_commit, app_commit, branch)
     VALUES ($1, $2, 'my-app', 'development', 'core:implementer', 'request', 'seat', 'seat, uncounted', 'poc-vm', 'open',
       'claude-code', '2.1.3', 'tier/coding-mid', 'claude-sonnet-4-5', $3, $3, 'factory/ASF-1-r1') RETURNING id`,
    [itemId, brief.rows[0]?.id, SHA],
  );
  return { item: itemId, run: runRow.rows[0]?.id ?? '' };
}

/** Ended steps of each v0.1 kind on one item: triage (no run), build and verify (with the run). */
async function seedV01Steps(c: pg.Client, ids: { item: string; run: string }): Promise<void> {
  const ended = `'ok', now(), now()`;
  await c.query(
    `INSERT INTO run_steps (run_id, work_item_id, seq, kind, state, started_at, ended_at) VALUES ($1, $2, 1, 'triage', ${ended})`,
    [null, ids.item],
  );
  await c.query(
    `INSERT INTO run_steps (run_id, work_item_id, seq, kind, state, started_at, ended_at, commit_sha)
     VALUES ($1, $2, 2, 'build', ${ended}, $3)`,
    [ids.run, ids.item, SHA],
  );
  await c.query(
    `INSERT INTO run_steps (run_id, work_item_id, seq, kind, state, started_at, ended_at) VALUES ($1, $2, 3, 'verify', ${ended})`,
    [ids.run, ids.item],
  );
}

describe('session verify migration file', () => {
  const dir = fileURLToPath(new URL('../migrations', import.meta.url));
  it('is forward only, with one up marker on line 1 and no other marker line', () => {
    const text = readFileSync(`${dir}/${MIGRATION}.sql`, 'utf8');
    expect(text.startsWith('-- Up Migration\n')).toBe(true);
    expect(text.match(/^\s*--[\s-]*up\s+migration/gim)).toHaveLength(1);
    expect(text).not.toMatch(/^\s*--[\s-]*down\s+migration/im);
  });
  it('sorts after both v0.1 migrations (same timestamp as item_reason: the name breaks the tie)', () => {
    // node-pg-migrate orders by the numeric prefix, then by the name.
    const files = readdirSync(dir).sort((a, b) => a.localeCompare(b));
    const at = files.indexOf(`${MIGRATION}.sql`);
    expect(at).toBeGreaterThan(files.indexOf('20261130000000000_initial.sql'));
    expect(at).toBeGreaterThan(files.indexOf('20261201000000000_item_reason.sql'));
  });
});

describe.skipIf(!baseUrl)('session verify migration', () => {
  afterAll(async () => {
    if (!baseUrl) return;
    await withClient(urlFor('postgres'), async (c) => {
      for (const name of created.splice(0)) await c.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    });
  });

  it('applies over a v0.1 database holding triage, build and verify step rows', async () => {
    const url = await freshDatabase();
    await migrate(url, V01_MIGRATIONS);
    const ids = await withClient(url, async (c) => {
      const s = await seed(c);
      await seedV01Steps(c, s);
      expect(await checkNames(c)).toContain('run_steps_check');
      return s;
    });
    await migrate(url);
    await withClient(url, async (c) => {
      // V3-0: later migrations (v0.3's full_line) follow it; this one is third.
      expect((await appliedNames(c)).slice(0, V01_MIGRATIONS + 1)).toEqual([
        '20261130000000000_initial',
        '20261201000000000_item_reason',
        MIGRATION,
      ]);
      const names = await checkNames(c);
      expect(names).not.toContain('run_steps_check');
      expect(names).toEqual(expect.arrayContaining(['run_steps_runless', 'run_steps_triage_runless']));
      const steps = await c.query<{ kind: string; run_id: string | null }>(
        'SELECT kind, run_id FROM run_steps WHERE work_item_id = $1 ORDER BY seq',
        [ids.item],
      );
      expect(steps.rows).toEqual([
        { kind: 'triage', run_id: null },
        { kind: 'build', run_id: ids.run },
        { kind: 'verify', run_id: ids.run },
      ]);
      const index = await c.query<{ indexdef: string }>(
        `SELECT indexdef FROM pg_indexes WHERE tablename = 'run_steps' AND indexname = 'run_steps_session_verify'`,
      );
      expect(index.rows[0]?.indexdef).toMatch(/\(work_item_id, commit_sha\) WHERE \(\(run_id IS NULL\) AND/);
    });
    // Idempotent: a second run applies nothing.
    await migrate(url);
    const files = readdirSync(fileURLToPath(new URL('../migrations', import.meta.url))).filter((f) =>
      f.endsWith('.sql'),
    );
    // - 1: V8-14's removal, which this file's migrate leaves out.
    await withClient(url, async (c) => expect(await appliedNames(c)).toHaveLength(files.length - 1));
  }, 60_000);

  describe('after it', () => {
    let url = '';
    beforeAll(async () => {
      url = await freshDatabase();
      await migrate(url);
    }, 60_000);
    async function inTx<T>(fn: (c: pg.Client, ids: { item: string; run: string }) => Promise<T>): Promise<T> {
      return withClient(url, async (c) => {
        await c.query('BEGIN');
        try {
          return await fn(c, await seed(c));
        } finally {
          await c.query('ROLLBACK');
        }
      });
    }

    it('allows a run-less verify step that names its head, as the service role', async () => {
      await inTx(async (c, ids) => {
        await c.query('SET LOCAL ROLE asf_service');
        const row = await c.query<{ commit_sha: string }>(
          `INSERT INTO run_steps (work_item_id, seq, kind, commit_sha) VALUES ($1, 1, 'verify', $2) RETURNING commit_sha`,
          [ids.item, HEAD],
        );
        expect(row.rows[0]?.commit_sha).toBe(HEAD);
      });
    });

    it('still allows triage with no run and verify with a run (no head needed)', async () => {
      await inTx(async (c, ids) => {
        await c.query(
          `INSERT INTO run_steps (work_item_id, seq, kind, state, ended_at) VALUES ($1, 1, 'triage', 'ok', now())`,
          [ids.item],
        );
        await c.query(`INSERT INTO run_steps (run_id, work_item_id, seq, kind) VALUES ($1, $2, 2, 'verify')`, [
          ids.run,
          ids.item,
        ]);
      });
    });

    it.each([
      [
        'a run-less verify step without a head',
        `INSERT INTO run_steps (work_item_id, seq, kind) VALUES ($1, 1, 'verify')`,
      ],
      [
        'a run-less build step, even with a head',
        `INSERT INTO run_steps (work_item_id, seq, kind, commit_sha) VALUES ($1, 1, 'build', '${HEAD}')`,
      ],
      [
        'a run-less fix step, even with a head',
        `INSERT INTO run_steps (work_item_id, seq, kind, commit_sha) VALUES ($1, 1, 'fix', '${HEAD}')`,
      ],
      [
        'a triage step with a run',
        `INSERT INTO run_steps (run_id, work_item_id, seq, kind) SELECT id, $1, 1, 'triage' FROM runs WHERE work_item_id = $1`,
      ],
    ])('refuses %s', async (_label, sql) => {
      await inTx(async (c, ids) => {
        const err = await errorOf(c.query(sql, [ids.item]));
        expect(err.code).toBe('23514');
      });
    });

    it('keeps one running step in the whole database, session verify steps included', async () => {
      await inTx(async (c, ids) => {
        await c.query(`INSERT INTO run_steps (work_item_id, seq, kind, commit_sha) VALUES ($1, 1, 'verify', $2)`, [
          ids.item,
          HEAD,
        ]);
        const err = await errorOf(
          c.query(`INSERT INTO run_steps (run_id, work_item_id, seq, kind) VALUES ($1, $2, 2, 'build')`, [
            ids.run,
            ids.item,
          ]),
        );
        expect(err.code).toBe('23505');
      });
    });
  });

  it.each([
    ['is missing', `ALTER TABLE run_steps DROP CONSTRAINT run_steps_check`, 'found 0'],
    [
      'matches twice',
      `ALTER TABLE run_steps ADD CONSTRAINT run_steps_twin CHECK ((kind = 'triage') = (run_id IS NULL))`,
      'found 2',
    ],
  ])(
    'fails loudly, changing nothing, when the v0.1 check %s',
    async (_label, tamper, found) => {
      const url = await freshDatabase();
      await migrate(url, V01_MIGRATIONS);
      await withClient(url, (c) => c.query(tamper));
      const before = await withClient(url, checkNames);
      const err = await errorOf(migrate(url));
      expect(`${err.message}\n${err.stderr ?? ''}`).toContain(
        `expected exactly one run_steps triage/run check, ${found}`,
      );
      await withClient(url, async (c) => {
        expect(await appliedNames(c)).not.toContain(MIGRATION);
        expect(await checkNames(c)).toEqual(before);
        const index = await c.query(`SELECT 1 FROM pg_indexes WHERE indexname = 'run_steps_session_verify'`);
        expect(index.rowCount).toBe(0);
      });
    },
    60_000,
  );
});

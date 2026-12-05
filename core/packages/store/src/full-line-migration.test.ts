// V3-0 acceptance for migrations/20261202000000000_full_line.sql (plan-v0.3 §6, §8): it applies
// over a v0.2 database holding rows, the four widened checks (and the run log's actor check)
// take the v0.3 values and still refuse anything else, the five columns behave, and a database
// whose generated check name differs fails loudly with nothing changed. Needs Postgres
// (DATABASE_URL, or `scripts/dev-pg.sh run -- pnpm --filter @asf/store test`). V3-1 owns this
// file after wave A.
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

const MIGRATION = '20261202000000000_full_line';
/** v0.1's two migrations and v0.2's one. */
const V02_MIGRATIONS = 3;
/** Migrations after this one (v0.4 to v0.8: observation, gates, sandbox, the two key-route, launch; v0.8 agentic defence: trg, sec, defence; v1.x: trg_schedule, ask, cht, map), applied by a plain `migrate(url)` too. */
// Autonomy (plan-autonomy, `20261209…`): counted from the folder, so parallel AU merges don't collide.
const LATER_MIGRATIONS =
  16 +
  readdirSync(fileURLToPath(new URL('../migrations', import.meta.url))).filter(
    (f) => f.endsWith('.sql') && f >= '20261209',
  ).length;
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
  const name = `asf_v30_${randomBytes(6).toString('hex')}`;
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

async function columns(c: pg.Client, table: string): Promise<string[]> {
  const rows = await c.query<{ column_name: string }>(
    `SELECT column_name FROM information_schema.columns WHERE table_name = $1 ORDER BY column_name`,
    [table],
  );
  return rows.rows.map((r) => r.column_name);
}

async function checkDef(c: pg.Client, table: string, name: string): Promise<string | null> {
  const rows = await c.query<{ def: string }>(
    `SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conrelid = $1::regclass AND conname = $2`,
    [table, name],
  );
  return rows.rows[0]?.def ?? null;
}

interface Seeded {
  item: string;
  brief: string;
  run: string;
}

/** An item in review, its accepted brief, a run waiting on review, steps and a log row (v0.2 shapes). */
async function seed(c: pg.Client): Promise<Seeded> {
  const text = await c.query<{ id: string }>(
    `INSERT INTO run_text (kind, body, expires_at) VALUES ('request', 'please add a page', now() + interval '30 days') RETURNING id`,
  );
  const item = await c.query<{ id: string }>(
    `INSERT INTO work_items (app, requester_id, requester_login, state, route, request_text_id)
     VALUES ('my-app', 1, 'owner', 'in_review', 'brief', $1) RETURNING id`,
    [text.rows[0]?.id],
  );
  const itemId = item.rows[0]?.id ?? '';
  const brief = await c.query<{ id: string }>(
    `INSERT INTO briefs (work_item_id, version, status, body, sha256, accepted_by, accepted_at, expires_at)
     VALUES ($1, 1, 'accepted', '{}', $2, 1, now(), now() + interval '14 days') RETURNING id`,
    [itemId, 'b'.repeat(64)],
  );
  const briefId = brief.rows[0]?.id ?? '';
  const runRow = await c.query<{ id: string }>(
    `INSERT INTO runs (work_item_id, brief_id, app, lane, agent, trigger, state, wait_kind, expires_at, route, spend_note,
       isolation_delivered, egress_delivered, harness_type, harness_version, model_tier, model_id, factory_commit,
       app_commit, branch, head_sha, pr_number)
     VALUES ($1, $2, 'my-app', 'development', 'core:implementer', 'request', 'waiting', 'review', now() + interval '14 days',
       'seat', 'seat, uncounted', 'poc-vm', 'open', 'claude-code', '2.1.3', 'tier/coding-mid', 'claude-sonnet-4-5', $3, $3,
       'factory/ASF-1-r1', $4, 7) RETURNING id`,
    [itemId, briefId, SHA, HEAD],
  );
  const runId = runRow.rows[0]?.id ?? '';
  const ended = `'ok', now(), now()`;
  await c.query(
    `INSERT INTO run_steps (run_id, work_item_id, seq, kind, state, started_at, ended_at) VALUES (NULL, $1, 1, 'triage', ${ended})`,
    [itemId],
  );
  await c.query(
    `INSERT INTO run_steps (run_id, work_item_id, seq, kind, state, started_at, ended_at, commit_sha)
     VALUES ($1, $2, 2, 'build', ${ended}, $3)`,
    [runId, itemId, HEAD],
  );
  await c.query(
    `INSERT INTO run_steps (run_id, work_item_id, seq, kind, state, started_at, ended_at, commit_sha)
     VALUES (NULL, $1, 3, 'verify', ${ended}, $2)`,
    [itemId, HEAD],
  );
  await c.query(
    `INSERT INTO run_log (work_item_id, run_id, event, decision, actor, data)
     VALUES ($1, $2, 'run.transition', 'ok', 'owner:1@cli', '{"from":"running","to":"waiting","waitKind":"review"}')`,
    [itemId, runId],
  );
  return { item: itemId, brief: briefId, run: runId };
}

describe('full line migration file', () => {
  it('is forward only, with one up marker on line 1 and no other marker line', () => {
    const text = readFileSync(`${migrationsDir}/${MIGRATION}.sql`, 'utf8');
    expect(text.startsWith('-- Up Migration\n')).toBe(true);
    expect(text.match(/^\s*--[\s-]*up\s+migration/gim)).toHaveLength(1);
    expect(text).not.toMatch(/^\s*--[\s-]*down\s+migration/im);
    const sql = text.replace(/--.*$/gm, '');
    // Drops by the generated name, never `IF EXISTS`: a different name must fail loudly.
    expect(sql).not.toMatch(/if\s+exists/i);
    // No table and no grant (§6).
    expect(sql).not.toMatch(/create\s+table|grant\s/i);
  });
  it('sorts after every v0.1 and v0.2 migration (v0.4 adds one after it)', () => {
    const files = readdirSync(migrationsDir)
      .filter((f) => f.endsWith('.sql'))
      .sort((a, b) => a.localeCompare(b));
    // + 1: V8-14's removal, which this file's migrate leaves out.
    expect(files).toHaveLength(V02_MIGRATIONS + 1 + LATER_MIGRATIONS + 1);
    expect(files[V02_MIGRATIONS]).toBe(`${MIGRATION}.sql`);
  });
});

describe.skipIf(!baseUrl)('full line migration', () => {
  afterAll(async () => {
    if (!baseUrl) return;
    await withClient(urlFor('postgres'), async (c) => {
      for (const name of created.splice(0)) await c.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    });
  });

  it('applies over a v0.2 database with rows, keeping every row', async () => {
    const url = await freshDatabase();
    await migrate(url, V02_MIGRATIONS);
    const ids = await withClient(url, async (c) => {
      expect(await columns(c, 'runs')).not.toContain('attempts');
      return seed(c);
    });
    await migrate(url);
    await withClient(url, async (c) => {
      const names = await appliedNames(c);
      expect(names).toHaveLength(V02_MIGRATIONS + 1 + LATER_MIGRATIONS);
      expect(names[V02_MIGRATIONS]).toBe(MIGRATION);
      expect(await columns(c, 'runs')).toEqual(
        expect.arrayContaining([
          'attempts',
          'question_text_id',
          'answer_text_id',
          'control_pr_number',
          'specs_text_id',
          'onboard_report_text_id',
        ]),
      );
      expect(await columns(c, 'run_steps')).toContain('seen_at');
      expect(await columns(c, 'work_items')).toContain('parent_id');
      const r = await c.query(
        `SELECT state, wait_kind, attempts, question_text_id, answer_text_id, control_pr_number, specs_text_id, brief_id FROM runs WHERE id = $1`,
        [ids.run],
      );
      expect(r.rows[0]).toEqual({
        state: 'waiting',
        wait_kind: 'review',
        attempts: 0,
        question_text_id: null,
        answer_text_id: null,
        control_pr_number: null,
        specs_text_id: null,
        brief_id: ids.brief,
      });
      const w = await c.query(`SELECT route, parent_id, state FROM work_items WHERE id = $1`, [ids.item]);
      expect(w.rows[0]).toEqual({ route: 'brief', parent_id: null, state: 'in_review' });
      const steps = await c.query<{ kind: string }>('SELECT kind FROM run_steps WHERE work_item_id = $1 ORDER BY seq', [
        ids.item,
      ]);
      expect(steps.rows.map((s) => s.kind)).toEqual(['triage', 'build', 'verify']);
      expect((await c.query('SELECT count(*)::int AS n FROM run_log')).rows[0]).toEqual({ n: 1 });
      // The widened checks keep their generated names; v0.2's run-less checks stay.
      expect(await checkDef(c, 'runs', 'runs_wait_kind_check')).toContain("'answer'");
      expect(await checkDef(c, 'run_steps', 'run_steps_kind_check')).toContain("'onboard'");
      expect(await checkDef(c, 'work_items', 'work_items_route_check')).toContain("'onboard'");
      expect(await checkDef(c, 'run_text', 'run_text_kind_check')).toContain("'onboard_report'");
      expect(await checkDef(c, 'run_log', 'run_log_actor_check')).toContain('mcp');
      expect(await checkDef(c, 'run_steps', 'run_steps_runless')).not.toBeNull();
      expect(await checkDef(c, 'run_steps', 'run_steps_triage_runless')).not.toBeNull();
    });
    // A second run applies nothing.
    await migrate(url);
    await withClient(url, async (c) =>
      expect(await appliedNames(c)).toHaveLength(V02_MIGRATIONS + 1 + LATER_MIGRATIONS),
    );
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

    it('takes every v0.3 value, as the service role', async () => {
      await inTx(async (c, ids) => {
        await c.query('SET LOCAL ROLE asf_service');
        const texts: Record<string, string> = {};
        for (const kind of ['question', 'answer', 'onboard_report']) {
          const t = await c.query<{ id: string }>(
            `INSERT INTO run_text (kind, body, expires_at) VALUES ($1, '[]', now() + interval '14 days') RETURNING id`,
            [kind],
          );
          texts[kind] = t.rows[0]?.id ?? '';
        }
        for (const wait of ['answer', 'accept']) {
          await c.query(`UPDATE runs SET wait_kind = $2 WHERE id = $1`, [ids.run, wait]);
        }
        await c.query(
          `UPDATE runs SET attempts = 3, question_text_id = $2, answer_text_id = $3, control_pr_number = 12 WHERE id = $1`,
          [ids.run, texts.question, texts.answer],
        );
        for (const [seq, kind] of [
          [4, 'spec'],
          [5, 'onboard'],
        ] as const) {
          await c.query(
            `INSERT INTO run_steps (run_id, work_item_id, seq, kind, state, ended_at) VALUES ($1, $2, $3, $4, 'ok', now())`,
            [ids.run, ids.item, seq, kind],
          );
        }
        const child = await c.query<{ parent_id: string; route: string }>(
          `INSERT INTO work_items (app, requester_id, requester_login, state, route, parent_id)
           VALUES ('shop', 1, 'owner', 'triaged', 'onboard', $1) RETURNING parent_id, route`,
          [ids.item],
        );
        expect(child.rows[0]).toEqual({ parent_id: ids.item, route: 'onboard' });
        await c.query(
          `INSERT INTO run_log (work_item_id, event, decision, actor, data) VALUES ($1, 'run.answered', 'ok', 'owner:1@mcp', '{"count":2}')`,
          [ids.item],
        );
      });
    });

    it('clears the question, answer and specs links when their text expires', async () => {
      await inTx(async (c, ids) => {
        const t = await c.query<{ id: string }>(
          `INSERT INTO run_text (kind, body, expires_at) VALUES ('question', '[]', now()) RETURNING id`,
        );
        await c.query(`UPDATE runs SET question_text_id = $2, answer_text_id = $2, specs_text_id = $2 WHERE id = $1`, [
          ids.run,
          t.rows[0]?.id,
        ]);
        await c.query(`DELETE FROM run_text WHERE id = $1`, [t.rows[0]?.id]);
        const r = await c.query(`SELECT question_text_id, answer_text_id, specs_text_id FROM runs WHERE id = $1`, [
          ids.run,
        ]);
        expect(r.rows[0]).toEqual({ question_text_id: null, answer_text_id: null, specs_text_id: null });
      });
    });

    it.each([
      ['a fourth attempt', `UPDATE runs SET attempts = 4 WHERE work_item_id = $1`],
      ['a negative attempt count', `UPDATE runs SET attempts = -1 WHERE work_item_id = $1`],
      ['an unknown wait kind', `UPDATE runs SET wait_kind = 'questions' WHERE work_item_id = $1`],
      ['a control pull request number of 0', `UPDATE runs SET control_pr_number = 0 WHERE work_item_id = $1`],
      [
        'an unknown step kind',
        `INSERT INTO run_steps (run_id, work_item_id, seq, kind) SELECT id, $1, 9, 'interview' FROM runs WHERE work_item_id = $1`,
      ],
      ['an unknown route', `UPDATE work_items SET route = 'session' WHERE id = $1`],
      [
        'an unknown text kind',
        `INSERT INTO run_text (kind, body, expires_at) SELECT 'spec', 'x', now() FROM work_items WHERE id = $1`,
      ],
      [
        'an actor of another door',
        `INSERT INTO run_log (work_item_id, event, decision, actor, data) VALUES ($1, 'factory.resumed', 'ok', 'owner:1@web', '{}')`,
      ],
      [
        'a run-less spec step (v0.2 run_steps_runless stays)',
        `INSERT INTO run_steps (work_item_id, seq, kind, commit_sha) VALUES ($1, 9, 'spec', '${HEAD}')`,
      ],
    ])('refuses %s', async (_label, sql) => {
      await inTx(async (c, ids) => {
        const err = await errorOf(c.query(sql, [ids.item]));
        expect(err.code).toBe('23514');
      });
    });

    it('refuses a parent that does not exist', async () => {
      await inTx(async (c, ids) => {
        const err = await errorOf(
          c.query(`UPDATE work_items SET parent_id = gen_random_uuid() WHERE id = $1`, [ids.item]),
        );
        expect(err.code).toBe('23503');
      });
    });

    it('a waiting run on answer or accept still needs its expiry', async () => {
      await inTx(async (c, ids) => {
        const err = await errorOf(
          c.query(`UPDATE runs SET wait_kind = 'answer', expires_at = NULL WHERE id = $1`, [ids.run]),
        );
        expect(err.code).toBe('23514');
      });
    });
  });

  it('fails loudly, changing nothing, when a check does not have its generated name', async () => {
    const url = await freshDatabase();
    await migrate(url, V02_MIGRATIONS);
    await withClient(url, (c) =>
      c.query(`ALTER TABLE run_text RENAME CONSTRAINT run_text_kind_check TO run_text_kind_v1`),
    );
    const err = await errorOf(migrate(url));
    expect(`${err.message}\n${err.stderr ?? ''}`).toMatch(/run_text_kind_check/);
    await withClient(url, async (c) => {
      expect(await appliedNames(c)).not.toContain(MIGRATION);
      expect(await columns(c, 'runs')).not.toContain('attempts');
      expect(await columns(c, 'work_items')).not.toContain('parent_id');
      expect(await checkDef(c, 'runs', 'runs_wait_kind_check')).not.toContain("'answer'");
    });
  }, 60_000);
});

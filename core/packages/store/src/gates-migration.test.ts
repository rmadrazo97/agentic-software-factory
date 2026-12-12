// V5-0 acceptance for migrations/20261204000000000_gates.sql (plan-v0.5 §6, §8): it applies over a
// v0.4 database holding rows (every row kept, as a person's item); an agent item has no requester
// and all three raise columns, a person's item the reverse; one open item per (app, private, key);
// one admitted raise per run across items and occurrences; origin, private, evidence and the
// requester are one-way (inv-42 at the database); the run's auto-merge report is consistent and
// names known blockers only; `run_text` takes kind `raised`; the service may read and add
// occurrences, never change or delete them. Needs Postgres (DATABASE_URL, or
// `scripts/dev-pg.sh run -- pnpm --filter @asf/store test`). V5-1 owns this file after wave A.
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { AUTO_MERGE_BLOCKERS, CLOSE_REASONS, RUN_TEXT_KINDS } from '@asf/api';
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

const MIGRATION = '20261204000000000_gates';
/** v0.1's two, v0.2's one, v0.3's one and v0.4's one. */
const V04_MIGRATIONS = 5;
/** Migrations after this one (v0.6 sandbox, v0.7 key route and its fixes, v0.8 launch, v0.8 agentic defence x3; v1.x: trg_schedule, ask, cht, map). */
// Autonomy (plan-autonomy, `20261209…`): counted from the folder, so parallel AU merges don't collide.
const LATER_MIGRATIONS =
  14 +
  readdirSync(fileURLToPath(new URL('../migrations', import.meta.url))).filter(
    (f) => f.endsWith('.sql') && f >= '20261209',
  ).length;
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

async function freshDatabase(): Promise<string> {
  const name = `asf_v50_${randomBytes(6).toString('hex')}`;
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

async function one<T extends Record<string, unknown>>(c: pg.Client, sql: string, params: unknown[] = []): Promise<T> {
  const r = await c.query<T>(sql, params);
  if (!r.rows[0]) throw new Error('no row');
  return r.rows[0];
}

/** A person's item with an accepted brief and a run of `state` (v0.4 shapes): what a raising run hangs off. */
async function personRun(c: pg.Client, state = 'running'): Promise<{ item: string; run: string }> {
  const item = await one<{ id: string }>(
    c,
    `INSERT INTO work_items (app, requester_id, requester_login, state, route) VALUES ('my-app', 1, 'owner', 'running', 'brief') RETURNING id`,
  );
  const brief = await one<{ id: string }>(
    c,
    `INSERT INTO briefs (work_item_id, version, status, body, sha256, accepted_by, accepted_at, expires_at)
     VALUES ($1, 1, 'accepted', '{"title":"Add a page"}', $2, 1, now(), now() + interval '14 days') RETURNING id`,
    [item.id, 'b'.repeat(64)],
  );
  const r = await one<{ id: string }>(
    c,
    `INSERT INTO runs (work_item_id, brief_id, app, lane, agent, trigger, state, route, spend_note, isolation_delivered,
       egress_delivered, harness_type, harness_version, model_tier, model_id, factory_commit, app_commit, branch)
     VALUES ($1, $2, 'my-app', 'development', 'core:implementer', 'request', $3, 'seat', 'seat, uncounted', 'poc-vm', 'open',
       'claude-code', '2.1.3', 'tier/coding-mid', 'claude-sonnet-4-5', $4, $4, $5) RETURNING id`,
    [item.id, brief.id, state, SHA, `factory/ASF-${randomBytes(3).toString('hex')}-r1`],
  );
  return { item: item.id, run: r.id };
}

interface AgentItem {
  runId: string;
  key?: string;
  private?: boolean;
  state?: string;
}

async function agentItem(c: pg.Client, a: AgentItem): Promise<string> {
  const r = await one<{ id: string }>(
    c,
    `INSERT INTO work_items (app, origin, raised_by, raised_run_id, dedupe_key, private, state)
     VALUES ('my-app', 'agent', 'core:implementer', $1, $2, $3, $4) RETURNING id`,
    [a.runId, a.key ?? 'TypeError:src/a.ts#f', a.private ?? false, a.state ?? 'created'],
  );
  return r.id;
}

describe('gates migration file', () => {
  const text = readFileSync(`${migrationsDir}/${MIGRATION}.sql`, 'utf8');
  it('is forward only, with one up marker on line 1 and no other marker line', () => {
    expect(text.startsWith('-- Up Migration\n')).toBe(true);
    expect(text.match(/^\s*--[\s-]*up\s+migration/gim)).toHaveLength(1);
    expect(text).not.toMatch(/^\s*--[\s-]*down\s+migration/im);
  });
  it('sorts after every v0.1 to v0.4 migration, before v0.6’s', () => {
    const files = readdirSync(migrationsDir)
      .filter((f) => f.endsWith('.sql'))
      .sort((a, b) => a.localeCompare(b));
    // + 1: V8-14's removal, which this file's migrate leaves out.
    expect(files).toHaveLength(V04_MIGRATIONS + 1 + LATER_MIGRATIONS + 1);
    expect(files[V04_MIGRATIONS]).toBe(`${MIGRATION}.sql`);
  });
  it('names exactly the api’s blockers, close reasons and text kinds', () => {
    // v0.8 adds `non-member`, `no-owner` and `below-ship` in its own migration (launch-migration.test.ts),
    // and its agentic defence `cooldown-exception` (defence-migration.test.ts).
    for (const b of AUTO_MERGE_BLOCKERS.filter(
      (x) => !['non-member', 'no-owner', 'below-ship', 'cooldown-exception'].includes(x),
    ))
      expect(text).toContain(`'${b}'`);
    const closeCheck = /close_reason IN \(([^)]*)\)/.exec(text)?.[1] ?? '';
    expect(closeCheck.match(/'[^']+'/g)?.map((w) => w.slice(1, -1))).toEqual([...CLOSE_REASONS]);
    const kinds = /run_text_kind_check\s+CHECK \(kind IN \(([^)]*)\)/.exec(text)?.[1] ?? '';
    // v0.8 (V8-14, inv-70): `request` left in the removal migration (request-text-out-migration.test.ts);
    // GH-143 appends `blocker` in its own migration (blocked-migration.test.ts).
    expect(kinds.match(/'[^']+'/g)?.map((w) => w.slice(1, -1))).toEqual([
      'request',
      ...RUN_TEXT_KINDS.filter((k) => k !== 'blocker'),
    ]);
  });
  it('keeps the two-value tier check (inv-43: no auto-merge tier)', () => {
    expect(text).not.toMatch(/runs_tier_check|auto-merge'/);
  });
});

describe.skipIf(!baseUrl)('gates migration', () => {
  afterAll(async () => {
    if (!baseUrl) return;
    await withClient(urlFor('postgres'), async (c) => {
      for (const name of created.splice(0)) await c.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    });
  });

  it('applies over a v0.4 database with rows; every item is a person’s, every run unreported', async () => {
    const url = await freshDatabase();
    await migrate(url, V04_MIGRATIONS);
    const seeded = await withClient(url, async (c) => {
      const r = await personRun(c);
      await c.query(
        `INSERT INTO run_text (kind, body, expires_at) VALUES ('request', 'please add a page', now() + interval '20 days')`,
      );
      await c.query(
        `INSERT INTO run_log (work_item_id, run_id, event, decision, actor, data) VALUES ($1, $2, 'run.claimed', 'ok', 'service', '{"workerId":"w"}')`,
        [r.item, r.run],
      );
      return r;
    });
    await migrate(url);
    await withClient(url, async (c) => {
      const names = await appliedNames(c);
      expect(names).toHaveLength(V04_MIGRATIONS + 1 + LATER_MIGRATIONS);
      expect(names[V04_MIGRATIONS]).toBe(MIGRATION);
      const item = await one(
        c,
        `SELECT origin, requester_id, requester_login, raised_by, raised_run_id, dedupe_key, private, evidence,
                evidence_tries, occurrences, close_reason, closed_at, regression_of FROM work_items WHERE id = $1`,
        [seeded.item],
      );
      expect(item).toEqual({
        origin: 'person',
        requester_id: '1',
        requester_login: 'owner',
        raised_by: null,
        raised_run_id: null,
        dedupe_key: null,
        private: false,
        evidence: null,
        evidence_tries: 0,
        occurrences: 1,
        close_reason: null,
        closed_at: null,
        regression_of: null,
      });
      const r = await one(c, 'SELECT tier, would_auto_merge, auto_merge_blockers FROM runs WHERE id = $1', [
        seeded.run,
      ]);
      expect(r).toEqual({ tier: null, would_auto_merge: null, auto_merge_blockers: null });
      expect((await one(c, 'SELECT count(*)::int AS n FROM run_log')).n).toBe(1);
      expect((await one(c, 'SELECT count(*)::int AS n FROM run_text')).n).toBe(1);
      expect((await one(c, 'SELECT count(*)::int AS n FROM raise_occurrences')).n).toBe(0);
    });
    await migrate(url);
    await withClient(url, async (c) =>
      expect(await appliedNames(c)).toHaveLength(V04_MIGRATIONS + 1 + LATER_MIGRATIONS),
    );
  }, 60_000);

  describe('after it, as the service', () => {
    let url = '';
    beforeAll(async () => {
      url = await freshDatabase();
      await migrate(url);
    }, 60_000);

    /**
     * Runs `fn` as `asf_service` in a transaction that is rolled back. `refused` runs one step in a
     * savepoint and answers the SQLSTATE that refused it (the step's own setup rolls back with it).
     */
    async function asService(
      fn: (c: pg.Client, refused: (step: () => Promise<unknown>) => Promise<string>) => Promise<void>,
    ) {
      await withClient(url, async (c) => {
        await c.query('BEGIN');
        try {
          await c.query('SET LOCAL ROLE asf_service');
          const refused = async (step: () => Promise<unknown>): Promise<string> => {
            await c.query('SAVEPOINT step');
            const err = await errorOf(step());
            await c.query('ROLLBACK TO SAVEPOINT step');
            return err.code ?? '';
          };
          await fn(c, refused);
        } finally {
          await c.query('ROLLBACK');
        }
      });
    }

    it('an agent item has no requester and all three raise columns; a person’s item the reverse', async () => {
      await asService(async (c, refused) => {
        const { run } = await personRun(c);
        const id = await agentItem(c, { runId: run });
        expect(await one(c, 'SELECT origin, requester_id, occurrences FROM work_items WHERE id = $1', [id])).toEqual({
          origin: 'agent',
          requester_id: null,
          occurrences: 1,
        });
        // A person's item needs a requester, and both requester columns go together.
        expect(await refused(async () => c.query(`INSERT INTO work_items (app) VALUES ('my-app')`))).toBe('23514');
        expect(
          await refused(async () => c.query(`INSERT INTO work_items (app, requester_id) VALUES ('my-app', 1)`)),
        ).toBe('23514');
        // An agent item needs all three raise columns.
        expect(
          await refused(async () =>
            c.query(
              `INSERT INTO work_items (app, origin, raised_by, raised_run_id) VALUES ('my-app', 'agent', 'core:implementer', $1)`,
              [(await personRun(c)).run],
            ),
          ),
        ).toBe('23514');
        // A person's item carries none of them, nor any raise state.
        for (const extra of ["dedupe_key = 'k'", 'private = true', "evidence = 'checked'", 'occurrences = 2']) {
          const [col, val] = extra.split(' = ') as [string, string];
          expect(
            await refused(async () =>
              c.query(
                `INSERT INTO work_items (app, requester_id, requester_login, ${col}) VALUES ('my-app', 1, 'owner', ${val})`,
              ),
            ),
            extra,
          ).toBe('23514');
        }
        expect(
          await refused(async () =>
            c.query(
              `INSERT INTO work_items (app, origin, requester_id, requester_login) VALUES ('my-app', 'robot', 1, 'o')`,
            ),
          ),
        ).toBe('23514');
      });
    });

    it('the dedupe key admits only its pattern, and raised_by only an agent name', async () => {
      await asService(async (c, refused) => {
        for (const key of ['has space', 'a'.repeat(129), '', 'line\nbreak', 'quote"']) {
          expect(await refused(async () => agentItem(c, { runId: (await personRun(c)).run, key })), key).toBe('23514');
        }
        const { run } = await personRun(c);
        expect(
          await refused(async () =>
            c.query(
              `INSERT INTO work_items (app, origin, raised_by, raised_run_id, dedupe_key) VALUES ('my-app', 'agent', 'Some Person', $1, 'k')`,
              [run],
            ),
          ),
        ).toBe('23514');
      });
    });

    it('one open item per (app, private, key); a merged or cancelled one frees the key', async () => {
      await asService(async (c, refused) => {
        const first = await agentItem(c, { runId: (await personRun(c)).run, key: 'k:1' });
        expect(await refused(async () => agentItem(c, { runId: (await personRun(c)).run, key: 'k:1' }))).toBe('23505');
        // A failed item stays open (3.3).
        await c.query(`UPDATE work_items SET state = 'failed' WHERE id = $1`, [first]);
        expect(await refused(async () => agentItem(c, { runId: (await personRun(c)).run, key: 'k:1' }))).toBe('23505');
        // A private item and a public one never share a key.
        await agentItem(c, { runId: (await personRun(c)).run, key: 'k:1', private: true });
        await c.query(
          `UPDATE work_items SET state = 'cancelled', close_reason = 'wrong', closed_at = now() WHERE id = $1`,
          [first],
        );
        await agentItem(c, { runId: (await personRun(c)).run, key: 'k:1' });
      });
    });

    it('one admitted raise per run, across items and occurrences (inv-39 backstop)', async () => {
      await asService(async (c, refused) => {
        const a = (await personRun(c)).run;
        const b = (await personRun(c)).run;
        const item = await agentItem(c, { runId: a, key: 'k:2' });
        // A second item from the same run.
        expect(await refused(async () => agentItem(c, { runId: a, key: 'k:3' }))).toBe('23505');
        // The raising run cannot add an occurrence, to its own item or another.
        expect(
          await refused(async () =>
            c.query('INSERT INTO raise_occurrences (work_item_id, run_id) VALUES ($1, $2)', [item, a]),
          ),
        ).toBe('23505');
        await c.query('INSERT INTO raise_occurrences (work_item_id, run_id) VALUES ($1, $2)', [item, b]);
        expect(
          await refused(async () =>
            c.query('INSERT INTO raise_occurrences (work_item_id, run_id) VALUES ($1, $2)', [item, b]),
          ),
        ).toBe('23505');
        // A run that added an occurrence cannot make an item.
        expect(await refused(async () => agentItem(c, { runId: b, key: 'k:4' }))).toBe('23505');
        // An occurrence belongs to an agent item.
        const person = await personRun(c);
        const other = (await personRun(c)).run;
        expect(
          await refused(async () =>
            c.query('INSERT INTO raise_occurrences (work_item_id, run_id) VALUES ($1, $2)', [person.item, other]),
          ),
        ).toBe('23514');
        // The service may not change or delete an occurrence.
        expect(await refused(async () => c.query('UPDATE raise_occurrences SET at = now()'))).toBe('42501');
        expect(await refused(async () => c.query('DELETE FROM raise_occurrences'))).toBe('42501');
      });
    });

    it('origin, private, evidence, the raise columns and the requester are one-way (inv-42)', async () => {
      await asService(async (c, refused) => {
        const id = await agentItem(c, { runId: (await personRun(c)).run, key: 'k:5' });
        const upd = (set: string, params: unknown[] = []) =>
          c.query(`UPDATE work_items SET ${set} WHERE id = $1`, [id, ...params]);
        expect(await refused(async () => upd(`origin = 'person', requester_id = 1, requester_login = 'owner'`))).toBe(
          '23514',
        );
        await upd('private = true');
        expect(await refused(async () => upd('private = false'))).toBe('23514');
        expect(await refused(async () => upd(`dedupe_key = 'k:other'`))).toBe('23514');
        expect(await refused(async () => upd(`raised_by = 'core:other'`))).toBe('23514');
        await upd(`evidence = 'unverified'`);
        expect(await refused(async () => upd(`evidence = 'checked'`))).toBe('23514');
        expect(await refused(async () => upd('evidence = NULL'))).toBe('23514');
        await upd('occurrences = 3, evidence_tries = 2');
        expect(await refused(async () => upd('occurrences = 2'))).toBe('23514');
        expect(await refused(async () => upd('evidence_tries = 4'))).toBe('23514');
        // Accept sets the requester once.
        await upd(`requester_id = 1001, requester_login = 'owner'`);
        expect(await refused(async () => upd(`requester_id = 1002, requester_login = 'other'`))).toBe('23514');
        expect(await refused(async () => upd('requester_id = NULL, requester_login = NULL'))).toBe('23514');
      });
    });

    it('a close reason only on a cancelled item, with its time', async () => {
      await asService(async (c, refused) => {
        const id = await agentItem(c, { runId: (await personRun(c)).run, key: 'k:6' });
        expect(
          await refused(async () =>
            c.query(`UPDATE work_items SET close_reason = 'later', closed_at = now() WHERE id = $1`, [id]),
          ),
        ).toBe('23514');
        expect(
          await refused(async () =>
            c.query(`UPDATE work_items SET state = 'cancelled', close_reason = 'later' WHERE id = $1`, [id]),
          ),
        ).toBe('23514');
        expect(
          await refused(async () =>
            c.query(
              `UPDATE work_items SET state = 'cancelled', close_reason = 'bored', closed_at = now() WHERE id = $1`,
              [id],
            ),
          ),
        ).toBe('23514');
        await c.query(
          `UPDATE work_items SET state = 'cancelled', close_reason = 'expired', closed_at = now() WHERE id = $1`,
          [id],
        );
      });
    });

    it('the run’s auto-merge report: would exactly with no blocker, known blockers only; tier keeps two values', async () => {
      await asService(async (c, refused) => {
        const { run } = await personRun(c);
        const upd = (set: string) => c.query(`UPDATE runs SET ${set} WHERE id = $1`, [run]);
        await upd(`would_auto_merge = true, auto_merge_blockers = '{}'`);
        await upd(`would_auto_merge = false, auto_merge_blockers = '{coverage-unknown,agent-raised}'`);
        expect(await refused(async () => upd(`would_auto_merge = true, auto_merge_blockers = '{coverage-red}'`))).toBe(
          '23514',
        );
        expect(await refused(async () => upd(`would_auto_merge = false, auto_merge_blockers = '{}'`))).toBe('23514');
        expect(await refused(async () => upd(`would_auto_merge = false, auto_merge_blockers = '{looks-fine}'`))).toBe(
          '23514',
        );
        expect(await refused(async () => upd(`would_auto_merge = NULL`))).toBe('23514');
        expect(await refused(async () => upd(`tier = 'auto-merge'`))).toBe('23514');
      });
    });

    it('run_text takes kind raised', async () => {
      await asService(async (c, refused) => {
        await c.query(
          `INSERT INTO run_text (kind, body, expires_at) VALUES ('raised', '{}', now() + interval '30 days')`,
        );
        expect(
          await refused(async () =>
            c.query(`INSERT INTO run_text (kind, body, expires_at) VALUES ('finding', '{}', now() + interval '1 day')`),
          ),
        ).toBe('23514');
      });
    });

    it('grants: the service reads and adds occurrences only; nobody else reads them', async () => {
      await withClient(url, async (c) => {
        const r = await c.query(
          `SELECT has_table_privilege('asf_service', 'raise_occurrences', 'SELECT') AS sel,
                  has_table_privilege('asf_service', 'raise_occurrences', 'INSERT') AS ins,
                  has_table_privilege('asf_service', 'raise_occurrences', 'UPDATE') AS upd,
                  has_table_privilege('asf_service', 'raise_occurrences', 'DELETE') AS del,
                  has_table_privilege('public', 'raise_occurrences', 'SELECT') AS pub`,
        );
        expect(r.rows[0]).toEqual({ sel: true, ins: true, upd: false, del: false, pub: false });
      });
    });
  });
});

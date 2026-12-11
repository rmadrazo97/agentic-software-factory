// V6-0 acceptance for migrations/20261205000000000_sandbox.sql (plan-v0.6 §6, §8): it applies over
// a v0.5 database holding `poc-vm` rows (kept, and still insertable until V6-12's migration); the
// fail reasons gain `isolation-unavailable` and `proxy-lost` on runs and items; a run's containment
// is set once and its denied count only grows; a step's sandbox, proxy and adapter are set once
// and go together; `egress_denials` holds one masked host per run and port, and the service may
// read, add, count up and prune it. Needs Postgres (DATABASE_URL, or
// `scripts/dev-pg.sh run -- pnpm --filter @asf/store test`). V6-1 owns this file after wave A.
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { CONTAINMENT, RUN_REASONS } from '@asf/api';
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

const MIGRATION = '20261205000000000_sandbox';
/** v0.1's two, v0.2's one, v0.3's one, v0.4's one and v0.5's one. */
const V05_MIGRATIONS = 6;
/** v0.7 key-route migrations (V7-0, fixes), v0.8 launch (V8-0) and v0.8 agentic defence (x3; v1.x: trg_schedule, ask, cht, map). */
// Autonomy (plan-autonomy, `20261209…`): counted from the folder, so parallel AU merges don't collide.
const LATER_MIGRATIONS =
  13 +
  readdirSync(fileURLToPath(new URL('../migrations', import.meta.url))).filter(
    (f) => f.endsWith('.sql') && f >= '20261209',
  ).length;
/** The reasons v0.7 added after this migration (its own CHECK names them, V7-0). */
const LATER_REASONS: readonly string[] = ['budget', 'route-changed', 'review', 'no-change', 'blocked-prerequisite'];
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
  const name = `asf_v60_${randomBytes(6).toString('hex')}`;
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

async function codeOf(p: Promise<unknown>): Promise<string | undefined> {
  try {
    await p;
  } catch (e) {
    return (e as { code?: string }).code;
  }
  throw new Error('expected a refusal');
}

async function one<T extends Record<string, unknown>>(c: pg.Client, sql: string, params: unknown[] = []): Promise<T> {
  const r = await c.query<T>(sql, params);
  if (!r.rows[0]) throw new Error('no row');
  return r.rows[0];
}

/** A person's item, an accepted brief and a `poc-vm` run of `state` (v0.5 shapes), with one step. */
async function pocVmRun(c: pg.Client, state = 'running'): Promise<{ item: string; run: string; step: string }> {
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
  const step = await one<{ id: string }>(
    c,
    `INSERT INTO run_steps (run_id, work_item_id, seq, kind, state, ended_at) VALUES ($1, $2, 1, 'build', 'ok', now()) RETURNING id`,
    [r.id, item.id],
  );
  return { item: item.id, run: r.id, step: step.id };
}

describe('sandbox migration file', () => {
  const text = readFileSync(`${migrationsDir}/${MIGRATION}.sql`, 'utf8');
  it('is forward only, with one up marker on line 1 and no other marker line', () => {
    expect(text.startsWith('-- Up Migration\n')).toBe(true);
    expect(text.match(/^\s*--[\s-]*up\s+migration/gim)).toHaveLength(1);
    expect(text).not.toMatch(/^\s*--[\s-]*down\s+migration/im);
  });
  it('sorts after every v0.1 to v0.5 migration, before v0.7', () => {
    const files = readdirSync(migrationsDir)
      .filter((f) => f.endsWith('.sql'))
      .sort((a, b) => a.localeCompare(b));
    // + 1: V8-14's removal, which this file's migrate leaves out.
    expect(files).toHaveLength(V05_MIGRATIONS + 1 + LATER_MIGRATIONS + 1);
    expect(files[V05_MIGRATIONS]).toBe(`${MIGRATION}.sql`);
  });
  it('names exactly the api’s fail reasons of v0.6 (twice) and containments', () => {
    const reasons = [...text.matchAll(/reason_check CHECK \(reason IN \(([^)]*)\)\)/g)].map((m) =>
      m[1]?.match(/'[^']+'/g)?.map((w) => w.slice(1, -1)),
    );
    const v06 = RUN_REASONS.filter((r) => !LATER_REASONS.includes(r));
    expect(reasons).toEqual([v06, v06]);
    const containment = /containment IN \(([^)]*)\)/.exec(text)?.[1] ?? '';
    expect(containment.match(/'[^']+'/g)?.map((w) => w.slice(1, -1))).toEqual([...CONTAINMENT]);
  });
  it('leaves poc-vm valid (V6-12 refuses it, after the real conformance run)', () => {
    const sql = text.replace(/--[^\n]*/g, '');
    expect(sql).not.toMatch(/isolation_delivered/);
  });
});

describe.skipIf(!baseUrl)('sandbox migration', () => {
  let url: string;
  beforeAll(async () => {
    url = await freshDatabase();
    await migrate(url);
  }, 60_000);
  afterAll(async () => {
    if (!baseUrl) return;
    await withClient(urlFor('postgres'), async (c) => {
      for (const name of created.splice(0)) await c.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    });
  });

  it('applies over a v0.5 database with poc-vm rows; they keep their values', async () => {
    const old = await freshDatabase();
    await migrate(old, V05_MIGRATIONS);
    const seeded = await withClient(old, (c) => pocVmRun(c));
    await migrate(old);
    await withClient(old, async (c) => {
      const names = (await c.query<{ name: string }>('SELECT name FROM pgmigrations ORDER BY id')).rows.map(
        (r) => r.name,
      );
      expect(names).toHaveLength(V05_MIGRATIONS + 1 + LATER_MIGRATIONS);
      expect(names[V05_MIGRATIONS]).toBe(MIGRATION);
      expect(
        await one(
          c,
          'SELECT isolation_delivered, egress_delivered, containment, egress_denied FROM runs WHERE id = $1',
          [seeded.run],
        ),
      ).toEqual({ isolation_delivered: 'poc-vm', egress_delivered: 'open', containment: null, egress_denied: 0 });
      expect(await one(c, 'SELECT sandbox_id, proxy_id, adapter FROM run_steps WHERE id = $1', [seeded.step])).toEqual({
        sandbox_id: null,
        proxy_id: null,
        adapter: null,
      });
      // Until V6-12, a new poc-vm run is still accepted (ring 0 can go back to the v0.5 release).
      expect((await pocVmRun(c, 'queued')).run).toMatch(/^[0-9a-f-]{36}$/);
    });
  }, 60_000);

  it('the fail reasons gain isolation-unavailable and proxy-lost, on runs and items', async () => {
    await withClient(url, async (c) => {
      for (const reason of ['isolation-unavailable', 'proxy-lost']) {
        const r = await pocVmRun(c);
        await c.query(`UPDATE runs SET state = 'failed', reason = $2 WHERE id = $1`, [r.run, reason]);
        await c.query(`UPDATE work_items SET state = 'failed', reason = $2 WHERE id = $1`, [r.item, reason]);
      }
      const r = await pocVmRun(c);
      expect(await codeOf(c.query(`UPDATE runs SET state = 'failed', reason = 'bogus' WHERE id = $1`, [r.run]))).toBe(
        '23514',
      );
      expect(
        await codeOf(c.query(`UPDATE work_items SET state = 'failed', reason = 'bogus' WHERE id = $1`, [r.item])),
      ).toBe('23514');
    });
  });

  it('containment is a known value, set once; the denied count only grows', async () => {
    await withClient(url, async (c) => {
      const r = await pocVmRun(c);
      expect(await codeOf(c.query(`UPDATE runs SET containment = 'vm' WHERE id = $1`, [r.run]))).toBe('23514');
      await c.query(`UPDATE runs SET containment = 'candidate-a' WHERE id = $1`, [r.run]);
      await c.query(`UPDATE runs SET containment = 'candidate-a' WHERE id = $1`, [r.run]);
      expect(await codeOf(c.query(`UPDATE runs SET containment = 'in-sandbox' WHERE id = $1`, [r.run]))).toBe('23514');
      expect(await codeOf(c.query(`UPDATE runs SET containment = NULL WHERE id = $1`, [r.run]))).toBe('23514');
      await c.query('UPDATE runs SET egress_denied = 3 WHERE id = $1', [r.run]);
      expect(await codeOf(c.query('UPDATE runs SET egress_denied = 2 WHERE id = $1', [r.run]))).toBe('23514');
      expect(await codeOf(c.query('UPDATE runs SET egress_denied = -1 WHERE id = $1', [r.run]))).toBe('23514');
    });
  });

  it("a step's sandbox, proxy and adapter go together and are set once", async () => {
    await withClient(url, async (c) => {
      const r = await pocVmRun(c);
      const set = (sandbox: string | null, proxy: string | null, adapter: string | null) =>
        c.query('UPDATE run_steps SET sandbox_id = $2, proxy_id = $3, adapter = $4 WHERE id = $1', [
          r.step,
          sandbox,
          proxy,
          adapter,
        ]);
      expect(await codeOf(set('sb-1', null, null))).toBe('23514');
      expect(await codeOf(set(null, 'px-1', null))).toBe('23514');
      expect(await codeOf(set('sb 1', null, 'e2b'))).toBe('23514');
      expect(await codeOf(set('sb-1', null, 'E2B'))).toBe('23514');
      await set('sb-1', 'np-run-1.abcd', 'e2b');
      expect(await codeOf(set('sb-2', 'np-run-1.abcd', 'e2b'))).toBe('23514');
      expect(await codeOf(set('sb-1', 'np-run-2', 'e2b'))).toBe('23514');
      expect(await codeOf(set(null, null, null))).toBe('23514');
    });
  });

  it('egress_denials: one masked host per run and port, counts positive', async () => {
    await withClient(url, async (c) => {
      const r = await pocVmRun(c);
      const add = (host: string, port = 443, count = 1) =>
        c.query('INSERT INTO egress_denials (run_id, host, port, internal, count) VALUES ($1, $2, $3, false, $4)', [
          r.run,
          host,
          port,
          count,
        ]);
      await add('evil.example.com');
      await add('evil.example.com', 22);
      await add('169.254.169.254', 80);
      expect(await codeOf(add('evil.example.com'))).toBe('23505');
      for (const bad of ['Evil.example.com', '[::1]', 'a b.example', `${'a'.repeat(250)}.com`, '', 'x/y.example']) {
        expect(await codeOf(add(bad)), bad).toBe('23514');
      }
      expect(await codeOf(add('ok.example', 70000))).toBe('23514');
      expect(await codeOf(add('zero.example', 443, 0))).toBe('23514');
      await c.query(
        `INSERT INTO egress_denials (run_id, host, port, internal, count) VALUES ($1, 'evil.example.com', 443, false, 4)
         ON CONFLICT (run_id, host, port) DO UPDATE SET count = egress_denials.count + EXCLUDED.count`,
        [r.run],
      );
      expect(
        await one(
          c,
          `SELECT count FROM egress_denials WHERE run_id = $1 AND host = 'evil.example.com' AND port = 443`,
          [r.run],
        ),
      ).toEqual({ count: 5 });
    });
  });

  it('grants: the service reads, adds, counts up and prunes denials; nobody else reads them', async () => {
    await withClient(url, async (c) => {
      const r = await c.query(
        `SELECT has_table_privilege('asf_service', 'egress_denials', 'SELECT') AS sel,
                has_table_privilege('asf_service', 'egress_denials', 'INSERT') AS ins,
                has_table_privilege('asf_service', 'egress_denials', 'UPDATE') AS upd,
                has_table_privilege('asf_service', 'egress_denials', 'DELETE') AS del,
                has_table_privilege('public', 'egress_denials', 'SELECT') AS pub`,
      );
      expect(r.rows[0]).toEqual({ sel: true, ins: true, upd: true, del: true, pub: false });
    });
  });
});

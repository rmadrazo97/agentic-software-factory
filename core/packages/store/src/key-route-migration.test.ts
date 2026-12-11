// V7-0 acceptance for migrations/20261206000000000_key_route.sql (plan-v0.7 §6, §8): it applies
// over a v0.6 database holding `seat` rows (kept, and still insertable until V7-11's migration); the
// routes gain the two key routes and the reasons `budget` and `route-changed`; a run's route and
// meter facts are fixed once set and its sums only grow; `model_calls` is insert-only, keyed by step
// and seq, charges only its step's run, and never stores a priced call with tokens at $0;
// `budget_notices` keeps one per period and kind; a lease only ends, once. Needs Postgres
// (DATABASE_URL, or `scripts/dev-pg.sh run -- pnpm --filter @asf/store test`). V7-1 owns this file
// after wave A.
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { BUDGET_NOTICE_KINDS, METER_MODES, MODEL_ROUTES, RUN_REASONS, START_CLASSES } from '@asf/api';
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

const MIGRATION = '20261206000000000_key_route';
/** v0.1's two, v0.2's one, v0.3's one, v0.4's one, v0.5's one and v0.6's one. */
const V06_MIGRATIONS = 7;
/** The v0.7 review fixes' migration (`20261206000000001_key_route_fixes`), v0.8's launch and agentic defence (x3) and v1.x (trg_schedule, ask, cht, map), after this one. */
// Autonomy (plan-autonomy, `20261209…`): counted from the folder, so parallel AU merges don't collide.
const LATER_MIGRATIONS =
  12 +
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
  const name = `asf_v70_${randomBytes(6).toString('hex')}`;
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

interface Seeded {
  item: string;
  run: string;
  step: string;
}

/** A person's item, an accepted brief and a run of `route` in `state`, with one ended build step. */
async function aRun(c: pg.Client, route: string, state = 'running'): Promise<Seeded> {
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
  const note = route === 'seat' ? 'seat, uncounted' : null;
  const r = await one<{ id: string }>(
    c,
    `INSERT INTO runs (work_item_id, brief_id, app, lane, agent, trigger, state, route, spend_note, isolation_delivered,
       egress_delivered, harness_type, harness_version, model_tier, model_id, factory_commit, app_commit, branch)
     VALUES ($1, $2, 'my-app', 'development', 'core:implementer', 'request', $3, $4, $5, 'vm', 'none',
       'claude-code', '2.1.3', 'tier/coding-mid', 'claude-sonnet-5-5', $6, $6, $7) RETURNING id`,
    [item.id, brief.id, state, route, note, SHA, `factory/ASF-${randomBytes(3).toString('hex')}-r1`],
  );
  const step = await one<{ id: string }>(
    c,
    `INSERT INTO run_steps (run_id, work_item_id, seq, kind, state, ended_at) VALUES ($1, $2, 1, 'build', 'ok', now()) RETURNING id`,
    [r.id, item.id],
  );
  return { item: item.id, run: r.id, step: step.id };
}

/** A triage step (no run row, decision 23). */
async function triageStep(c: pg.Client): Promise<string> {
  const item = await one<{ id: string }>(
    c,
    `INSERT INTO work_items (app, requester_id, requester_login, state) VALUES ('my-app', 1, 'owner', 'created') RETURNING id`,
  );
  const step = await one<{ id: string }>(
    c,
    `INSERT INTO run_steps (run_id, work_item_id, seq, kind, state, ended_at) VALUES (NULL, $1, 1, 'triage', 'ok', now()) RETURNING id`,
    [item.id],
  );
  return step.id;
}

type Call = Partial<{
  run: string | null;
  step: string;
  seq: number;
  model: string | null;
  provider: string | null;
  status: number;
  input: number | null;
  output: number | null;
  cacheRead: number | null;
  cacheWrite: number | null;
  usd: string;
  priced: boolean;
  priceRef: string;
}>;

function addCall(c: pg.Client, k: Call) {
  return c.query(
    `INSERT INTO model_calls (run_id, step_id, seq, model, provider, status, input, output, cache_read, cache_write, usd, priced, price_ref)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
    [
      k.run ?? null,
      k.step,
      k.seq ?? 1,
      k.model === undefined ? 'claude-sonnet-5-5' : k.model,
      k.provider ?? null,
      k.status ?? 200,
      k.input === undefined ? 1000 : k.input,
      k.output === undefined ? 500 : k.output,
      k.cacheRead === undefined ? 0 : k.cacheRead,
      k.cacheWrite === undefined ? 0 : k.cacheWrite,
      k.usd ?? '0.007000',
      k.priced ?? true,
      k.priceRef ?? `${SHA}:claude-sonnet-5-5`,
    ],
  );
}

/** The quoted words of the first `<column> IN (...)` list after `anchor`. */
function inList(text: string, anchor: RegExp): string[] {
  const m = anchor.exec(text);
  return m?.[1]?.match(/'[^']+'/g)?.map((w) => w.slice(1, -1)) ?? [];
}

describe('key-route migration file', () => {
  const text = readFileSync(`${migrationsDir}/${MIGRATION}.sql`, 'utf8');
  it('is forward only, with one up marker on line 1 and no other marker line', () => {
    expect(text.startsWith('-- Up Migration\n')).toBe(true);
    expect(text.match(/^\s*--[\s-]*up\s+migration/gim)).toHaveLength(1);
    expect(text).not.toMatch(/^\s*--[\s-]*down\s+migration/im);
  });
  it('sorts after every v0.1 to v0.6 migration, before the review fixes', () => {
    const files = readdirSync(migrationsDir)
      .filter((f) => f.endsWith('.sql'))
      .sort((a, b) => a.localeCompare(b));
    // + 1: V8-14's removal, which this file's migrate leaves out.
    expect(files).toHaveLength(V06_MIGRATIONS + 1 + LATER_MIGRATIONS + 1);
    expect(files[V06_MIGRATIONS]).toBe(`${MIGRATION}.sql`);
  });
  it('names exactly the api’s routes, reasons (twice), meter modes, start classes and notice kinds', () => {
    const reasons = [...text.matchAll(/reason_check CHECK \(reason IN \(([^)]*)\)\)/g)].map((m) =>
      m[1]?.match(/'[^']+'/g)?.map((w) => w.slice(1, -1)),
    );
    // Autonomy AU-3 appends `review` in its own migration (review-migration.test.ts), GH-105
    // `no-change` and `blocked-prerequisite` in theirs (no-change-migration.test.ts).
    const later: readonly string[] = ['review', 'no-change', 'blocked-prerequisite'];
    const v07 = RUN_REASONS.filter((r) => !later.includes(r));
    expect(reasons).toEqual([v07, v07]);
    expect(inList(text, /route IN \(([^)]*)\)/)).toEqual([...MODEL_ROUTES]);
    expect(inList(text, /meter_mode IN \(([^)]*)\)/)).toEqual([...METER_MODES]);
    // v0.8 agentic defence appends `security` in its own migration (defence-migration.test.ts).
    expect(inList(text, /start_class IN \(([^)]*)\)/)).toEqual(START_CLASSES.filter((c) => c !== 'security'));
    expect(inList(text, /kind IN \(([^)]*)\)/)).toEqual([...BUDGET_NOTICE_KINDS]);
  });
  it('leaves seat valid (V7-11 refuses it, after the real key-route run)', () => {
    const sql = text.replace(/--[^\n]*/g, '');
    expect(sql).toMatch(/route IN \('seat', /);
  });
});

describe.skipIf(!baseUrl)('key-route migration', () => {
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

  it('applies over a v0.6 database with seat rows; they keep their values', async () => {
    const old = await freshDatabase();
    await migrate(old, V06_MIGRATIONS);
    const seeded = await withClient(old, (c) => aRun(c, 'seat'));
    await migrate(old);
    await withClient(old, async (c) => {
      const names = (await c.query<{ name: string }>('SELECT name FROM pgmigrations ORDER BY id')).rows.map(
        (r) => r.name,
      );
      expect(names).toHaveLength(V06_MIGRATIONS + 1 + LATER_MIGRATIONS);
      expect(names[V06_MIGRATIONS]).toBe(MIGRATION);
      expect(
        await one(
          c,
          `SELECT route, spend_note, spend_usd::text AS spend, reported_usd, calls, call_cap, budget_usd, meter_mode,
             start_class, budget_queued_at FROM runs WHERE id = $1`,
          [seeded.run],
        ),
      ).toEqual({
        route: 'seat',
        spend_note: 'seat, uncounted',
        spend: '0.000000',
        reported_usd: null,
        calls: 0,
        call_cap: null,
        budget_usd: null,
        meter_mode: null,
        start_class: null,
        budget_queued_at: null,
      });
      // Until V7-11, a new seat run is still accepted (ring 0 can go back).
      expect((await aRun(c, 'seat', 'queued')).run).toMatch(/^[0-9a-f-]{36}$/);
    });
  }, 60_000);

  it('routes: the key routes join seat; spend_note is null exactly on a key route; a route never changes', async () => {
    await withClient(url, async (c) => {
      for (const route of ['anthropic-api', 'openrouter']) await aRun(c, route);
      expect(await codeOf(aRun(c, 'bedrock'))).toBe('23514');
      const k = await aRun(c, 'anthropic-api');
      expect(await codeOf(c.query(`UPDATE runs SET spend_note = 'seat, uncounted' WHERE id = $1`, [k.run]))).toBe(
        '23514',
      );
      const s = await aRun(c, 'seat');
      expect(await codeOf(c.query('UPDATE runs SET spend_note = NULL WHERE id = $1', [s.run]))).toBe('23514');
      expect(await codeOf(c.query(`UPDATE runs SET route = 'openrouter' WHERE id = $1`, [k.run]))).toBe('23514');
    });
  });

  it('the reasons gain budget and route-changed, on runs and items', async () => {
    await withClient(url, async (c) => {
      for (const reason of ['budget', 'route-changed']) {
        const r = await aRun(c, 'anthropic-api', 'queued');
        await c.query(`UPDATE runs SET state = 'cancelled', reason = $2 WHERE id = $1`, [r.run, reason]);
        await c.query(`UPDATE work_items SET state = 'cancelled', reason = $2 WHERE id = $1`, [r.item, reason]);
      }
    });
  });

  it('meter facts: never on seat; each mode needs its cap; set once; sums only grow', async () => {
    await withClient(url, async (c) => {
      const s = await aRun(c, 'seat');
      expect(await codeOf(c.query(`UPDATE runs SET meter_mode = 'count', call_cap = 4 WHERE id = $1`, [s.run]))).toBe(
        '23514',
      );
      expect(await codeOf(c.query('UPDATE runs SET spend_usd = 1 WHERE id = $1', [s.run]))).toBe('23514');
      const k = await aRun(c, 'anthropic-api');
      expect(await codeOf(c.query(`UPDATE runs SET meter_mode = 'count' WHERE id = $1`, [k.run]))).toBe('23514');
      expect(await codeOf(c.query(`UPDATE runs SET meter_mode = 'usage' WHERE id = $1`, [k.run]))).toBe('23514');
      expect(await codeOf(c.query(`UPDATE runs SET meter_mode = 'free', call_cap = 4 WHERE id = $1`, [k.run]))).toBe(
        '23514',
      );
      await c.query(
        `UPDATE runs SET meter_mode = 'usage', budget_usd = 6, start_class = 'person-accepted' WHERE id = $1`,
        [k.run],
      );
      // The same values again are fine; others are refused.
      await c.query(`UPDATE runs SET meter_mode = 'usage', budget_usd = 6 WHERE id = $1`, [k.run]);
      for (const sql of [
        `UPDATE runs SET meter_mode = 'count', call_cap = 4 WHERE id = $1`,
        'UPDATE runs SET budget_usd = 60 WHERE id = $1',
        `UPDATE runs SET start_class = 'background' WHERE id = $1`,
        'UPDATE runs SET meter_mode = NULL WHERE id = $1',
      ]) {
        expect(await codeOf(c.query(sql, [k.run])), sql).toBe('23514');
      }
      await c.query('UPDATE runs SET spend_usd = 1.5, calls = 3, reported_usd = 0.2 WHERE id = $1', [k.run]);
      for (const sql of [
        'UPDATE runs SET spend_usd = 1.4 WHERE id = $1',
        'UPDATE runs SET calls = 2 WHERE id = $1',
        'UPDATE runs SET reported_usd = 0.1 WHERE id = $1',
        'UPDATE runs SET reported_usd = NULL WHERE id = $1',
        'UPDATE runs SET spend_usd = -1 WHERE id = $1',
      ]) {
        expect(await codeOf(c.query(sql, [k.run])), sql).toBe('23514');
      }
    });
  });

  it('the budget queue holds queued runs only', async () => {
    await withClient(url, async (c) => {
      const q = await aRun(c, 'anthropic-api', 'queued');
      await c.query('UPDATE runs SET budget_queued_at = now() WHERE id = $1', [q.run]);
      expect(await codeOf(c.query(`UPDATE runs SET state = 'running' WHERE id = $1`, [q.run]))).toBe('23514');
      await c.query(`UPDATE runs SET budget_queued_at = NULL, state = 'running' WHERE id = $1`, [q.run]);
      expect(await codeOf(c.query('UPDATE runs SET budget_queued_at = now() WHERE id = $1', [q.run]))).toBe('23514');
    });
  });

  it('model_calls: one per step and seq; insert-only; only its step’s run; triage has none', async () => {
    await withClient(url, async (c) => {
      const k = await aRun(c, 'anthropic-api');
      const other = await aRun(c, 'anthropic-api');
      const triage = await triageStep(c);
      await addCall(c, { run: k.run, step: k.step, seq: 1 });
      expect(await codeOf(addCall(c, { run: k.run, step: k.step, seq: 1 }))).toBe('23505');
      expect(await codeOf(addCall(c, { run: other.run, step: k.step, seq: 2 }))).toBe('23514');
      expect(await codeOf(addCall(c, { run: null, step: k.step, seq: 3 }))).toBe('23514');
      await addCall(c, { run: null, step: triage, seq: 1 });
      expect(await codeOf(addCall(c, { run: k.run, step: triage, seq: 2 }))).toBe('23514');
      expect(await codeOf(c.query('UPDATE model_calls SET usd = 0 WHERE step_id = $1', [k.step]))).toBe('42501');
      expect(await codeOf(c.query('DELETE FROM model_calls WHERE step_id = $1', [k.step]))).toBe('42501');
      expect(await codeOf(c.query('TRUNCATE model_calls'))).toBe('42501');
      expect(await one(c, 'SELECT count(*)::int AS n FROM model_calls WHERE step_id = $1', [k.step])).toEqual({ n: 1 });
    });
  });

  it('model_calls: a priced call has every count and, with tokens, is never $0 (inv-61)', async () => {
    await withClient(url, async (c) => {
      const k = await aRun(c, 'anthropic-api');
      let seq = 0;
      const next = (over: Call) => addCall(c, { run: k.run, step: k.step, seq: ++seq, ...over });
      expect(await codeOf(next({ usd: '0' }))).toBe('23514');
      expect(await codeOf(next({ output: null }))).toBe('23514');
      // A lost count: unpriced at maxCallUsd. A non-2xx with no usage: $0, still a call.
      await next({ input: null, output: null, cacheRead: null, cacheWrite: null, usd: '6.56', priced: false });
      await next({
        status: 429,
        input: null,
        output: null,
        cacheRead: null,
        cacheWrite: null,
        usd: '0',
        priced: false,
      });
      // Count mode: no model, no counts, no dollars.
      await next({
        model: null,
        input: null,
        output: null,
        cacheRead: null,
        cacheWrite: null,
        usd: '0',
        priced: false,
      });
      for (const bad of [
        { status: 600 },
        { input: -1 },
        { usd: '-0.000001' },
        { seq: 0 },
        { model: 'claude sonnet' },
        { provider: 'x\ny' },
        { priceRef: 'not-a-ref' },
      ]) {
        expect(await codeOf(next(bad)), JSON.stringify(bad)).toBe('23514');
      }
    });
  });

  it('budget_notices: one per period and kind; month notices on the first day', async () => {
    await withClient(url, async (c) => {
      const put = (period: string, kind: string) =>
        c.query('INSERT INTO budget_notices (period, kind) VALUES ($1, $2)', [period, kind]);
      await put('2026-12-01', 'p80');
      await put('2026-12-01', 'p100');
      await put('2026-12-14', 'day');
      expect(await codeOf(put('2026-12-01', 'p80'))).toBe('23505');
      expect(await codeOf(put('2026-12-14', 'p80'))).toBe('23514');
      expect(await codeOf(put('2026-12-15', 'week'))).toBe('23514');
    });
  });

  it('credential_leases: names only; a lease only ends, once', async () => {
    await withClient(url, async (c) => {
      const k = await aRun(c, 'anthropic-api');
      const lease = await one<{ id: string }>(
        c,
        `INSERT INTO credential_leases (run_id, step_id, name, host) VALUES ($1, $2, 'model-key', 'api.anthropic.com') RETURNING id`,
        [k.run, k.step],
      );
      for (const [name, host] of [
        ['Model Key', 'api.anthropic.com'],
        ['model-key', 'API.anthropic.com'],
        ['model-key', 'api.anthropic.com:443'],
      ]) {
        expect(
          await codeOf(
            c.query('INSERT INTO credential_leases (run_id, step_id, name, host) VALUES ($1, $2, $3, $4)', [
              k.run,
              k.step,
              name,
              host,
            ]),
          ),
        ).toBe('23514');
      }
      await c.query('UPDATE credential_leases SET ended_at = now() WHERE id = $1', [lease.id]);
      expect(
        await codeOf(
          c.query(`UPDATE credential_leases SET ended_at = now() + interval '1 hour' WHERE id = $1`, [lease.id]),
        ),
      ).toBe('23514');
      expect(
        await codeOf(c.query(`UPDATE credential_leases SET host = 'openrouter.ai' WHERE id = $1`, [lease.id])),
      ).toBe('23514');
    });
  });

  it('grants: the service adds and reads calls, notices and leases, ends leases; nothing else', async () => {
    await withClient(url, async (c) => {
      const t = (table: string, p: string) => `has_table_privilege('asf_service', '${table}', '${p}')`;
      const r = await one(
        c,
        `SELECT ${t('model_calls', 'SELECT')} AS calls_sel, ${t('model_calls', 'INSERT')} AS calls_ins,
                ${t('model_calls', 'UPDATE')} AS calls_upd, ${t('model_calls', 'DELETE')} AS calls_del,
                ${t('budget_notices', 'INSERT')} AS notices_ins, ${t('budget_notices', 'DELETE')} AS notices_del,
                ${t('credential_leases', 'INSERT')} AS leases_ins, ${t('credential_leases', 'UPDATE')} AS leases_upd,
                has_column_privilege('asf_service', 'credential_leases', 'ended_at', 'UPDATE') AS leases_end,
                has_column_privilege('asf_service', 'credential_leases', 'host', 'UPDATE') AS leases_host,
                has_table_privilege('public', 'model_calls', 'SELECT') AS pub`,
      );
      expect(r).toEqual({
        calls_sel: true,
        calls_ins: true,
        calls_upd: false,
        calls_del: false,
        notices_ins: true,
        notices_del: false,
        leases_ins: true,
        leases_upd: false,
        leases_end: true,
        leases_host: false,
        pub: false,
      });
    });
  });
});

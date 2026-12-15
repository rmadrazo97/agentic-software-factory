// V8-0 acceptance for migrations/20261207000000000_launch.sql (plan-v0.8 §6): it applies over a
// v0.6/v0.7 database holding a person's item and gives the requester an opaque ID; keys widen to
// `<prefix>-<n>`; the tracker ID, the gate, the event kind and the requester are one-way; a tracker
// item needs no forge ID; replay runs have no item, brief or branch, and other runs keep all three;
// replay tables are insert-only; the blockers and the actor form gain v0.8's codes; factory_state
// gains its operations facts. V8-1: the opaque-ID rewrite over a v0.7 run log (actors and the four
// person fields; outsiders keep no forge ID and get no link row; the append-only trigger is back on
// after it), and a replay run against v0.7's `runs_spend_note_seat` and meter triggers. Needs Postgres
// (DATABASE_URL, or `scripts/dev-pg.sh run -- pnpm --filter @asf/store test`).
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { AUTO_MERGE_BLOCKERS, EVENT_KINDS, WAIT_KINDS } from '@asf/api';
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

const MIGRATION = '20261207000000000_launch';
const SHA = 'a'.repeat(40);
const SET = 'e'.repeat(64);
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
  const name = `asf_v80_${randomBytes(6).toString('hex')}`;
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

const migrationFiles = (): string[] =>
  readdirSync(migrationsDir)
    .filter((f) => f.endsWith('.sql'))
    .sort((a, b) => a.localeCompare(b));

/** A person's item (v0.7 shape: forge ID and login), an accepted brief and a run on it. */
async function personRun(c: pg.Client, forgeId = 1001): Promise<{ item: string; brief: string; run: string }> {
  const item = await one<{ id: string }>(
    c,
    `INSERT INTO work_items (app, requester_id, requester_login, state, route) VALUES ('my-app', $1, 'owner', 'running', 'brief') RETURNING id`,
    [forgeId],
  );
  const brief = await one<{ id: string }>(
    c,
    `INSERT INTO briefs (work_item_id, version, status, body, sha256, accepted_by, accepted_at, expires_at)
     VALUES ($1, 1, 'accepted', '{"title":"Add a page"}', $2, $3, now(), now() + interval '14 days') RETURNING id`,
    [item.id, 'b'.repeat(64), forgeId],
  );
  const r = await one<{ id: string }>(
    c,
    `INSERT INTO runs (work_item_id, brief_id, app, lane, agent, trigger, state, route, spend_note, isolation_delivered,
       egress_delivered, harness_type, harness_version, model_tier, model_id, factory_commit, app_commit, branch)
     VALUES ($1, $2, 'my-app', 'development', 'core:implementer', 'request', 'running', 'seat', 'seat, uncounted', 'vm', 'none',
       'claude-code', '2.1.3', 'tier/coding-mid', 'claude-sonnet-4-5', $3, $3, $4) RETURNING id`,
    [item.id, brief.id, SHA, `factory/ASF-${randomBytes(3).toString('hex')}-r1`],
  );
  return { item: item.id, brief: brief.id, run: r.id };
}

/** A replay run of set `SET` (its set must exist): no item, brief or branch. */
function replayRunSql(n: 1 | 2 | 3, extra = ''): string {
  return `INSERT INTO runs (app, lane, agent, trigger, state, route, spend_note, isolation_delivered, egress_delivered,
     harness_type, harness_version, model_tier, model_id, factory_commit, app_commit, replay_set_id, replay_plan_run_id${extra ? `, ${extra}` : ''})
   VALUES ('my-app', 'development', 'core:implementer', 'replay', 'running', 'seat', 'seat, uncounted', 'vm', 'none',
     'claude-code', '2.1.3', 'tier/coding-mid', 'claude-sonnet-4-5', '${SHA}', '${SHA}', '${SET}', '${planRun(n)}'${extra ? ', $1' : ''}) RETURNING id`;
}

const planRun = (n: 1 | 2 | 3, set = SET): string => `${set.slice(0, 16)}:GH-7:next:${n}`;
const planJson = (set: string): string =>
  JSON.stringify({ setId: set, runner: 'next', incumbent: 'default', fixedAt: '2026-12-01T00:00:00Z' });

describe('launch migration file', () => {
  const text = readFileSync(`${migrationsDir}/${MIGRATION}.sql`, 'utf8');
  it('is forward only, with one up marker on line 1 and no other marker line', () => {
    expect(text.startsWith('-- Up Migration\n')).toBe(true);
    expect(text.match(/^\s*--[\s-]*up\s+migration/gim)).toHaveLength(1);
    expect(text).not.toMatch(/^\s*--[\s-]*down\s+migration/im);
  });
  it("sorts after every earlier migration; only V8-14's two `items_out` parts and decision 63's offer follow it", () => {
    const files = migrationFiles();
    expect(files.slice(files.indexOf(`${MIGRATION}.sql`) + 1)).toEqual([
      '20261207000000001_items_out.sql',
      '20261207000000002_request_text_out.sql',
      '20261207000000003_offered_image.sql',
      // v0.8 agentic defence (plan-v0.8-security §3, §4).
      '20261208000000000_trg.sql',
      '20261208000000001_sec.sql',
      '20261208000000002_defence.sql',
      '20261208000000003_dep_denied.sql',
      // v1.x (V1x contracts design §6), every table empty while its module is off.
      '20261208000000004_trg_schedule.sql',
      '20261208000000005_ask.sql',
      '20261208000000006_cht.sql',
      '20261208000000007_map.sql',
      // AU-1 (plan-autonomy): the request origin, NULL on every earlier item.
      '20261209000000000_accept.sql',
      // AU-2 (plan-autonomy §3), every table empty while its switch is off.
      '20261209000000002_tracker_updates.sql',
      '20261209000000003_follow_ups.sql',
      // Autonomy AU-3: the reason `review`.
      '20261209000000004_review.sql',
      // AU-19: autonomy, the visual pack's item_visuals.
      '20261209000000010_visual.sql',
      // AU-17 (plan-autonomy §3): lessons and lessons proposals, empty while `learn` is off.
      '20261209000000011_learn.sql',
      // AU-20: the explain visual kind and the verify step kind on item_visuals.
      '20261209000000014_explain.sql',
      // Issue #37: a classified brief's hash rehashed over its served body (data only).
      '20261209000000015_brief_served_hash.sql',
      // Decision 93: run_steps.slot (1 on every earlier step) and one running step per slot.
      '20261210000000000_step_slots.sql',
      // GH-105: the reasons `no-change` and `blocked-prerequisite`.
      '20261211000000000_no_change.sql',
      // GH-104: runs.verify_incomplete and runs.budget_from_ms (null on every earlier run).
      '20261212000000000_verify_incomplete.sql',
      // GH-115 part 2: the run log's actor check allows the `console` door.
      '20261213000001000_console_door.sql',
      // GH-143: the wait kind `blocked`, the text kind `blocker` and runs.blocker_text_id.
      '20261213000002000_blocked.sql',
      // V1 plan, item 7: the step kind `undo`.
      '20261213000003000_undo_step.sql',
      // V1 plan, item 7: a redacted undo keeps what it took back.
      '20261213000004000_undo_kept.sql',
      // run_steps.report_text_id (null on every earlier step).
      '20261213000005000_step_report.sql',
      // plan-ofs WP6b: factory_state.format and applied_settings (NULL: legacy).
      '20261214000000000_ofs_format.sql',
      '20261215070000000_emergency_pause.sql',
    ]);
  });
  it('names exactly the api’s event kinds, auto-merge blockers and wait kinds', () => {
    const kinds = /event_kind IN \(([^)]*)\)/.exec(text)?.[1] ?? '';
    expect(kinds.match(/'[^']+'/g)?.map((w) => w.slice(1, -1))).toEqual([...EVENT_KINDS]);
    const blockers = /auto_merge_blockers <@ ARRAY\[([^\]]*)\]/.exec(text)?.[1] ?? '';
    // v0.8 agentic defence appends `cooldown-exception` in its own migration (defence-migration.test.ts).
    expect(blockers.match(/'[^']+'/g)?.map((w) => w.slice(1, -1))).toEqual(
      AUTO_MERGE_BLOCKERS.filter((b) => b !== 'cooldown-exception'),
    );
    const waits = /runs_wait_kind_check CHECK \(wait_kind IN \(([^)]*)\)/.exec(text)?.[1] ?? '';
    // GH-143 appends `blocked` in its own migration (blocked-migration.test.ts).
    expect(waits.match(/'[^']+'/g)?.map((w) => w.slice(1, -1))).toEqual(WAIT_KINDS.filter((w) => w !== 'blocked'));
  });
  it('adds no text column to work_items (inv-70)', () => {
    const added = [...text.matchAll(/ADD COLUMN (\w+) (\w+)/g)].map((m) => [m[1], m[2]]);
    for (const [col, type] of added) expect(`${col} ${type}`).not.toMatch(/title|body|text_id|login/);
  });
});

describe.skipIf(!baseUrl)('launch migration', () => {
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

  it('applies over the earlier database; a requester gets an opaque ID, other values stay', async () => {
    const before = migrationFiles().indexOf(`${MIGRATION}.sql`);
    const old = await freshDatabase();
    await migrate(old, before);
    const seeded = await withClient(old, (c) => personRun(c, 4242));
    await migrate(old);
    await withClient(old, async (c) => {
      const names = (await c.query<{ name: string }>('SELECT name FROM pgmigrations ORDER BY id')).rows.map(
        (r) => r.name,
      );
      expect(names[migrationFiles().indexOf(`${MIGRATION}.sql`)]).toBe(MIGRATION);
      const item = await one<{ key: string; requester: string; requester_id: string; gated: boolean }>(
        c,
        'SELECT key, requester, requester_id, gated FROM work_items WHERE id = $1',
        [seeded.item],
      );
      expect(item.key).toMatch(/^ASF-[1-9][0-9]*$/);
      expect(item.gated).toBe(false);
      expect(Number(item.requester_id)).toBe(4242);
      const p = await one<{ forge_id: string }>(c, 'SELECT forge_id FROM person_ids WHERE opaque_id = $1', [
        item.requester,
      ]);
      expect(Number(p.forge_id)).toBe(4242);
      expect(await one(c, 'SELECT trigger, replay_set_id FROM runs WHERE id = $1', [seeded.run])).toEqual({
        trigger: 'request',
        replay_set_id: null,
      });
    });
  }, 60_000);

  it('rewrites every forge ID in the v0.7 run log to an opaque ID, once, and leaves the log append-only', async () => {
    const before = migrationFiles().indexOf(`${MIGRATION}.sql`);
    const old = await freshDatabase();
    await migrate(old, before);
    const OWNER = 4242;
    const STRANGER = 777;
    const seeded = await withClient(old, async (c) => {
      const r = await personRun(c, OWNER);
      const row = async (event: string, actor: string, data: object, runId: string | null = r.run) =>
        (
          await one<{ id: string }>(
            c,
            `INSERT INTO run_log (work_item_id, run_id, event, decision, actor, data) VALUES ($1, $2, $3, 'ok', $4, $5) RETURNING id`,
            [r.item, runId, event, actor, JSON.stringify(data)],
          )
        ).id;
      return {
        ...r,
        created: await row(
          'item.created',
          `owner:${OWNER}@cli`,
          { key: 'ASF-1', app: 'my-app', requesterId: OWNER },
          null,
        ),
        accepted: await row('brief.accepted', `owner:${OWNER}@slack`, {
          briefId: r.brief,
          version: 1,
          sha256: 'b'.repeat(64),
          acceptorId: OWNER,
        }),
        takeover: await row('session.takeover', `owner:${OWNER}@cli`, {
          ownerId: OWNER,
          expiresAt: '2026-12-01T00:00:00.000Z',
        }),
        ownReview: await row('review.received', `forge:${OWNER}`, { reviewId: 1 }),
        strangerReview: await row('review.received', `forge:${STRANGER}`, { reviewId: 2 }),
        refusedStranger: await row('request.refused', 'service', { requesterId: STRANGER, check: 'not-owner' }, null),
        refusedOwner: await row(
          'request.refused',
          `owner:${OWNER}@mcp`,
          { requesterId: OWNER, check: 'unknown-app' },
          null,
        ),
        refusedAnon: await row('request.refused', 'service', { requesterId: null, check: 'not-owner' }, null),
        plain: await row('run.claimed', 'service', { workerId: 'w-1' }),
        count: Number((await one<{ n: string }>(c, 'SELECT count(*) AS n FROM run_log')).n),
      };
    });
    await migrate(old);
    await withClient(old, async (c) => {
      const people = await c.query<{ opaque_id: string; forge_id: string }>(
        'SELECT opaque_id, forge_id FROM person_ids',
      );
      expect(people.rows.map((p) => Number(p.forge_id))).toEqual([OWNER]);
      const o = people.rows[0]?.opaque_id as string;
      const at = async (id: string) =>
        one<{ actor: string; data: Record<string, unknown> }>(c, 'SELECT actor, data FROM run_log WHERE id = $1', [id]);
      expect(await at(seeded.created)).toEqual({
        actor: `person:${o}@cli`,
        data: { key: 'ASF-1', app: 'my-app', requesterId: o },
      });
      expect(await at(seeded.accepted)).toMatchObject({
        actor: `person:${o}@slack`,
        data: { acceptorId: o, version: 1 },
      });
      expect(await at(seeded.takeover)).toMatchObject({ actor: `person:${o}@cli`, data: { ownerId: o } });
      expect(await at(seeded.ownReview)).toEqual({ actor: `person:${o}`, data: { reviewId: 1 } });
      // An outsider keeps no forge ID and gets no link row.
      expect(await at(seeded.strangerReview)).toEqual({ actor: 'service', data: { reviewId: 2 } });
      expect(await at(seeded.refusedStranger)).toEqual({
        actor: 'service',
        data: { requesterId: null, check: 'not-owner' },
      });
      expect(await at(seeded.refusedOwner)).toEqual({
        actor: `person:${o}@mcp`,
        data: { requesterId: o, check: 'unknown-app' },
      });
      expect(await at(seeded.refusedAnon)).toEqual({
        actor: 'service',
        data: { requesterId: null, check: 'not-owner' },
      });
      expect(await at(seeded.plain)).toEqual({ actor: 'service', data: { workerId: 'w-1' } });
      // No forge ID is left in any actor or person field; nothing was added or removed.
      const left = await c.query(
        `SELECT id FROM run_log WHERE actor ~ '^(owner|forge):'
           OR jsonb_typeof(data -> 'requesterId') = 'number' OR jsonb_typeof(data -> 'acceptorId') = 'number'
           OR jsonb_typeof(data -> 'ownerId') = 'number'`,
      );
      expect(left.rows).toEqual([]);
      expect(Number((await one<{ n: string }>(c, 'SELECT count(*) AS n FROM run_log')).n)).toBe(seeded.count);
      expect(await codeOf(c.query(`UPDATE run_log SET actor = 'service' WHERE id = $1`, [seeded.plain]))).toBe('42501');
      expect(await codeOf(c.query('DELETE FROM run_log WHERE id = $1', [seeded.plain]))).toBe('42501');
      // The temporary helpers are gone with the migration's session.
      const helpers = await c.query(`SELECT proname FROM pg_proc WHERE proname LIKE 'launch_%'`);
      expect(helpers.rows).toEqual([]);
      // The item's requester and the log name the same opaque ID.
      expect(await one(c, 'SELECT requester FROM work_items WHERE id = $1', [seeded.item])).toEqual({ requester: o });
    });
  }, 60_000);

  it('a replay run keeps v0.7 key-route rules: seat has its spend note and no meter; route and meter are fixed', async () => {
    const set = 'd'.repeat(64);
    const insert = (route: string, note: string | null, n: 1 | 2 | 3, meter = '') =>
      `INSERT INTO runs (app, lane, agent, trigger, state, route, spend_note, isolation_delivered, egress_delivered,
         harness_type, harness_version, model_tier, model_id, factory_commit, app_commit, start_class, replay_set_id,
         replay_plan_run_id${meter ? ', meter_mode, budget_usd' : ''})
       VALUES ('my-app', 'development', 'core:implementer', 'replay', 'running', '${route}', ${note === null ? 'NULL' : `'${note}'`},
         'vm', 'none', 'claude-code', '2.1.3', 'tier/coding-mid', 'claude-sonnet-4-5', '${SHA}', '${SHA}', 'background',
         '${set}', '${planRun(n, set)}'${meter ? `, '${meter}', 2.5` : ''}) RETURNING id`;
    await withClient(url, async (c) => {
      await c.query(
        `INSERT INTO replay_sets (id, runner, incumbent, fixed_at, plan) VALUES ($1, 'next', 'default', now(), $2)`,
        [set, planJson(set)],
      );
      expect(await codeOf(c.query(insert('seat', null, 1)))).toBe('23514');
      expect(await codeOf(c.query(insert('anthropic-api', 'seat, uncounted', 1)))).toBe('23514');
      expect(await codeOf(c.query(insert('seat', 'seat, uncounted', 1, 'usage')))).toBe('23514');
      const seat = await one<{ id: string }>(c, insert('seat', 'seat, uncounted', 1));
      const key = await one<{ id: string }>(c, insert('anthropic-api', null, 2, 'usage'));
      expect(await codeOf(c.query(`UPDATE runs SET route = 'openrouter' WHERE id = $1`, [key.id]))).toBe('23514');
      expect(await codeOf(c.query(`UPDATE runs SET start_class = 'alert' WHERE id = $1`, [key.id]))).toBe('23514');
      expect(await codeOf(c.query('UPDATE runs SET budget_usd = 9 WHERE id = $1', [key.id]))).toBe('23514');
      expect(await codeOf(c.query(`UPDATE runs SET meter_mode = 'count', call_cap = 3 WHERE id = $1`, [seat.id]))).toBe(
        '23514',
      );
      // A count-mode replay run needs its call cap, as a live one does.
      expect(await codeOf(c.query(insert('openrouter', null, 3, 'count')))).toBe('23514');
    });
  });

  it('keys are <prefix>-<n>: GH-7 and ASF-7 pass, #7 and lower case fail', async () => {
    await withClient(url, async (c) => {
      for (const key of ['GH-7', 'ACME2-12']) {
        await c.query(`INSERT INTO work_items (key, app, tracker_id) VALUES ($1, 'my-app', $2)`, [
          key,
          randomBytes(4).toString('hex'),
        ]);
      }
      for (const key of ['#7', 'gh-7', 'G-7', 'GH-07', 'GH-0']) {
        expect(
          await codeOf(c.query(`INSERT INTO work_items (key, app, tracker_id) VALUES ($1, 'my-app', 'x1')`, [key])),
        ).toBe('23514');
      }
      // The v0.7 path (no key given) still mints `ASF-<n>`.
      const r = await personRun(c);
      const k = await one<{ key: string }>(c, 'SELECT key FROM work_items WHERE id = $1', [r.item]);
      expect(k.key).toMatch(/^ASF-[1-9][0-9]*$/);
    });
  });

  it('a tracker item needs no forge ID; an untracked person item still does', async () => {
    await withClient(url, async (c) => {
      await c.query(`INSERT INTO work_items (key, app, tracker_id) VALUES ('GH-101', 'my-app', '9001')`);
      expect(await codeOf(c.query(`INSERT INTO work_items (app) VALUES ('my-app')`))).toBe('23514');
      // The tracker ID is unique.
      expect(
        await codeOf(c.query(`INSERT INTO work_items (key, app, tracker_id) VALUES ('GH-102', 'my-app', '9001')`)),
      ).toBe('23505');
    });
  });

  it('gated never goes back; tracker ID set once; event kind never changes; requester set once (inv-71)', async () => {
    await withClient(url, async (c) => {
      const p1 = await one<{ opaque_id: string }>(
        c,
        `INSERT INTO person_ids (forge_id) VALUES (7001) RETURNING opaque_id`,
      );
      const p2 = await one<{ opaque_id: string }>(
        c,
        `INSERT INTO person_ids (forge_id) VALUES (7002) RETURNING opaque_id`,
      );
      const it = await one<{ id: string }>(
        c,
        `INSERT INTO work_items (key, app, tracker_id, gated) VALUES ('GH-201', 'my-app', '9201', true) RETURNING id`,
      );
      expect(await codeOf(c.query('UPDATE work_items SET gated = false WHERE id = $1', [it.id]))).toBe('23514');
      expect(await codeOf(c.query(`UPDATE work_items SET tracker_id = '9999' WHERE id = $1`, [it.id]))).toBe('23514');
      await c.query('UPDATE work_items SET requester = $2 WHERE id = $1', [it.id, p1.opaque_id]);
      expect(await codeOf(c.query('UPDATE work_items SET requester = $2 WHERE id = $1', [it.id, p2.opaque_id]))).toBe(
        '23514',
      );
      // Forgetting the person (deleting the link row) clears the requester; the item stays.
      await c.query('DELETE FROM person_ids WHERE opaque_id = $1', [p1.opaque_id]);
      expect(await one(c, 'SELECT requester, gated FROM work_items WHERE id = $1', [it.id])).toEqual({
        requester: null,
        gated: true,
      });
      const ev = await one<{ id: string }>(
        c,
        `INSERT INTO work_items (key, app, tracker_id, event_kind) VALUES ('GH-202', 'my-app', '9202', 'ci-failure') RETURNING id`,
      );
      expect(await codeOf(c.query(`UPDATE work_items SET event_kind = 'security-update' WHERE id = $1`, [ev.id]))).toBe(
        '23514',
      );
      // An event item has no requester and is not gated.
      expect(
        await codeOf(
          c.query(
            `INSERT INTO work_items (key, app, tracker_id, event_kind, gated) VALUES ('GH-203', 'my-app', '9203', 'ci-failure', true)`,
          ),
        ),
      ).toBe('23514');
      expect(
        await codeOf(
          c.query(
            `INSERT INTO work_items (key, app, tracker_id, event_kind) VALUES ('GH-204', 'my-app', '9204', 'backlog')`,
          ),
        ),
      ).toBe('23514');
    });
  });

  it('a replay run has no item, brief or branch; other runs keep all three; one row per plan run (inv-80)', async () => {
    await withClient(url, async (c) => {
      await c.query(
        `INSERT INTO replay_sets (id, runner, incumbent, fixed_at, plan) VALUES ($1, 'next', 'default', now(), $2)`,
        [SET, planJson(SET)],
      );
      expect((await one<{ id: string }>(c, replayRunSql(1))).id).toMatch(/^[0-9a-f-]{36}$/);
      expect(await codeOf(c.query(replayRunSql(1)))).toBe('23505');
      expect(await codeOf(c.query(replayRunSql(2, 'branch'), ['factory/GH-7-r1']))).toBe('23514');
      const r = await personRun(c);
      expect(await codeOf(c.query('UPDATE runs SET replay_set_id = $2 WHERE id = $1', [r.run, SET]))).toBe('23514');
      expect(await codeOf(c.query('UPDATE runs SET branch = NULL WHERE id = $1', [r.run]))).toBe('23514');
      expect(await codeOf(c.query(`UPDATE runs SET trigger = 'bogus' WHERE id = $1`, [r.run]))).toBe('23514');
    });
  });

  it('a replay set is fixed and ends once; results are bounded, insert-only rows', async () => {
    const set = 'f'.repeat(64);
    await withClient(url, async (c) => {
      expect(
        await codeOf(
          c.query(
            `INSERT INTO replay_sets (id, runner, incumbent, fixed_at, plan) VALUES ($1, 'next', 'default', now(), $2)`,
            [set, planJson(SET)],
          ),
        ),
      ).toBe('23514');
      await c.query(
        `INSERT INTO replay_sets (id, runner, incumbent, fixed_at, plan) VALUES ($1, 'next', 'default', now(), $2)`,
        [set, planJson(set)],
      );
      expect(await codeOf(c.query(`UPDATE replay_sets SET runner = 'other' WHERE id = $1`, [set]))).toBe('23514');
      await c.query(`UPDATE replay_sets SET ended = 'scored', ended_at = now() WHERE id = $1`, [set]);
      expect(await codeOf(c.query(`UPDATE replay_sets SET ended = 'killed' WHERE id = $1`, [set]))).toBe('23514');
      const run = await one<{ id: string }>(c, replayRunSql(3));
      const result = `INSERT INTO replay_results (set_id, plan_run_id, run_id, item, runner, n, outcome, usd)
        VALUES ($1, $2, $3, 'GH-7', 'next', 3, $4, 0.5)`;
      await c.query(result, [SET, planRun(3), run.id, 'infra']);
      expect(await codeOf(c.query(result, [SET, planRun(3), run.id, 'passed']))).toBe('23505');
      expect(await codeOf(c.query(result, [SET, planRun(2), run.id, 'flaky']))).toBe('23514');
      const grants = await c.query<{ table_name: string; privilege_type: string }>(
        `SELECT table_name, privilege_type FROM information_schema.role_table_grants
         WHERE grantee = 'asf_service' AND table_name IN ('replay_sets', 'replay_results', 'tracker_cursor')
         ORDER BY table_name, privilege_type`,
      );
      expect(grants.rows.map((g) => `${g.table_name}:${g.privilege_type}`)).toEqual([
        'replay_results:INSERT',
        'replay_results:SELECT',
        'replay_sets:INSERT',
        'replay_sets:SELECT',
        'replay_sets:UPDATE',
        'tracker_cursor:INSERT',
        'tracker_cursor:SELECT',
        'tracker_cursor:UPDATE',
      ]);
    });
  });

  it('the blockers gain non-member and no-owner; the actor gains the opaque form', async () => {
    await withClient(url, async (c) => {
      const r = await personRun(c);
      await c.query(
        `UPDATE runs SET would_auto_merge = false, auto_merge_blockers = ARRAY['non-member', 'no-owner'] WHERE id = $1`,
        [r.run],
      );
      expect(
        await codeOf(
          c.query(`UPDATE runs SET would_auto_merge = false, auto_merge_blockers = ARRAY['bogus'] WHERE id = $1`, [
            r.run,
          ]),
        ),
      ).toBe('23514');
      const opaque = '0f8b7a52-0b7e-4c47-9d0e-3d4b8e5a6c71';
      for (const actor of [`person:${opaque}`, `person:${opaque}@mcp`, 'owner:1001@cli', 'forge:7', 'service']) {
        await c.query(`INSERT INTO run_log (event, actor) VALUES ('item.gated', $1)`, [actor]);
      }
      for (const actor of ['person:alice', `person:${opaque}@web`, 'owner:alice@cli']) {
        expect(await codeOf(c.query(`INSERT INTO run_log (event, actor) VALUES ('item.gated', $1)`, [actor]))).toBe(
          '23514',
        );
      }
    });
  });

  it('factory_state gains the operations facts; an offered release goes with its time', async () => {
    await withClient(url, async (c) => {
      expect(
        await one(
          c,
          'SELECT restore_checked_at, last_dump_at, last_dump_name, last_dump_counts, last_offered_release, offered_at FROM factory_state',
        ),
      ).toEqual({
        restore_checked_at: null,
        last_dump_at: null,
        last_dump_name: null,
        last_dump_counts: null,
        last_offered_release: null,
        offered_at: null,
      });
      await c.query(
        `UPDATE factory_state SET last_offered_release = '0.8.0', offered_at = now(), restore_checked_at = now()`,
      );
      expect(await codeOf(c.query(`UPDATE factory_state SET offered_at = NULL`))).toBe('23514');
      expect(await codeOf(c.query(`UPDATE factory_state SET last_offered_release = 'latest'`))).toBe('23514');
    });
  });
});

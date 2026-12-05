// v1.x wave 2 acceptance for migrations/20261208000000006_cht.sql and …02_map.sql, and for SEC's
// `alert_pages` (moved to v0.8's `20261208000000001_sec.sql` by the agentic defence port) (V1x
// contracts design §6): they sort after wave 1, CHT then MAP (MAP last: it alters `runs`); their tables are empty on a fresh install (inv-X-1); a chat link is one per chat account
// and one per person and goes with the person; a paged key pages once and is insert-only; a merged
// leg is final and legs are never deleted; a cross-app item may run one live run per leg, an
// ordinary item still one, and item-less runs stay outside the index. Needs Postgres (DATABASE_URL,
// or `scripts/dev-pg.sh run -- pnpm --filter @asf/store test`).
import { randomBytes } from 'node:crypto';
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrate } from './migrate.js';

const migrationsDir = fileURLToPath(new URL('../migrations', import.meta.url));
const baseUrl = process.env.DATABASE_URL;
if (!baseUrl && process.env.CI) throw new Error('DATABASE_URL must be set in CI');

// v0.8 agentic defence moved TRG's alert half and SEC's `alert_pages` to `20261208000000000_trg.sql`
// and `…01_sec.sql`; v1.x keeps the clock half (`trg_schedule`), ASK, CHT and MAP.
const WAVE1 = ['20261208000000004_trg_schedule.sql', '20261208000000005_ask.sql'];
const WAVE2 = ['20261208000000006_cht.sql', '20261208000000007_map.sql'];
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

async function one<T extends Record<string, unknown>>(c: pg.Client, sql: string, params: unknown[] = []): Promise<T> {
  const r = await c.query<T>(sql, params);
  if (!r.rows[0]) throw new Error('no row');
  return r.rows[0];
}

/** An item with an accepted brief. */
async function item(c: pg.Client): Promise<{ item: string; brief: string }> {
  const i = await one<{ id: string }>(
    c,
    // v0.8 V8-14: request text and requester login live in the tracker; an item names its tracker ID.
    `INSERT INTO work_items (app, tracker_id, state) VALUES ('my-app', $1, 'running') RETURNING id`,
    [`t-${randomBytes(4).toString('hex')}`],
  );
  const b = await one<{ id: string }>(
    c,
    `INSERT INTO briefs (work_item_id, version, status, body, sha256, accepted_by, accepted_at, expires_at)
     VALUES ($1, 1, 'accepted', '{"title":"Add a page"}', $2, 1, now(), now() + interval '14 days') RETURNING id`,
    [i.id, 'b'.repeat(64)],
  );
  return { item: i.id, brief: b.id };
}

/** A live run of the item, as leg `leg` (null: an ordinary run). */
function itemRun(c: pg.Client, it: { item: string; brief: string }, leg: number | null): Promise<unknown> {
  return c.query(
    `INSERT INTO runs (work_item_id, brief_id, app, lane, agent, trigger, state, route, spend_note, isolation_delivered,
       egress_delivered, harness_type, harness_version, model_tier, model_id, factory_commit, app_commit, branch, cross_app_leg)
     VALUES ($1, $2, 'my-app', 'development', 'core:implementer', 'request', 'queued', 'seat', 'seat, uncounted', 'poc-vm', 'open',
       'claude-code', '2.1.3', 'tier/coding-mid', 'claude-sonnet-4-5', $3, $3, $4, $5)`,
    [it.item, it.brief, SHA, `factory/ASF-${randomBytes(3).toString('hex')}-r1`, leg],
  );
}

/** A live item-less run (`schedule`, `alert`, `ask`). */
function itemlessRun(c: pg.Client, trigger: string): Promise<unknown> {
  return c.query(
    `INSERT INTO runs (app, lane, agent, trigger, state, route, spend_note, isolation_delivered, egress_delivered,
       harness_type, harness_version, model_tier, model_id, factory_commit, app_commit)
     VALUES ('my-app', 'maintenance', 'core:sre', $1, 'queued', 'seat', 'seat, uncounted', 'vm', 'none',
       'claude-code', '2.1.3', 'tier/coding-mid', 'claude-sonnet-4-5', $2, $2)`,
    [trigger, SHA],
  );
}

describe('v1.x wave 2 migration files', () => {
  it('sort after wave 1, in the order CHT, MAP (MAP last: it alters runs)', () => {
    const files = readdirSync(migrationsDir)
      .filter((f) => f.endsWith('.sql'))
      .sort((a, b) => a.localeCompare(b));
    // AU-1: the autonomy migrations (20261209…) follow v1.x; among v1.x's, MAP is still last.
    expect(files.filter((f) => f < '20261209').slice(-4)).toEqual([...WAVE1, ...WAVE2]);
  });
});

describe.skipIf(!baseUrl)('v1.x wave 2 migrations', () => {
  let url = '';

  beforeAll(async () => {
    const name = `asf_v1x2_${randomBytes(6).toString('hex')}`;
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

  it('inv-X-1: every new table is empty and no run is a leg on a fresh install', async () => {
    await withClient(url, async (c) => {
      for (const t of ['chat_links', 'alert_pages', 'cross_app_legs']) {
        expect((await c.query(`SELECT count(*)::int AS n FROM ${t}`)).rows[0], t).toEqual({ n: 0 });
      }
      expect((await c.query('SELECT count(*)::int AS n FROM runs WHERE cross_app_leg IS NOT NULL')).rows[0]).toEqual({
        n: 0,
      });
    });
  });

  it('CHT: one link per chat account and per person; forgetting the person drops the link', async () => {
    await withClient(url, async (c) => {
      const person = async (forge: number) =>
        (
          await one<{ id: string }>(
            c,
            'INSERT INTO person_ids (forge_id) VALUES ($1) RETURNING opaque_id::text AS id',
            [forge],
          )
        ).id;
      const [a, b] = [await person(501), await person(502)];
      const link = (chat: string, p: string) =>
        c.query('INSERT INTO chat_links (chat_user, person) VALUES ($1, $2)', [chat, p]);
      await link('T0001:U0001', a);
      expect(await codeOf(link('T0001:U0001', b))).toBe('23505');
      expect(await codeOf(link('T0001:U0002', a))).toBe('23505');
      expect(await codeOf(link('not-a-chat-user', b))).toBe('23514');
      expect(await codeOf(link('T0001:U0003', '00000000-0000-4000-8000-000000000000'))).toBe('23503');
      await c.query('DELETE FROM person_ids WHERE opaque_id = $1', [a]);
      expect((await c.query('SELECT count(*)::int AS n FROM chat_links')).rows[0]).toEqual({ n: 0 });
    });
  });

  it('SEC: a key pages once; the table is insert-only for the service', async () => {
    await withClient(url, async (c) => {
      await c.query(`INSERT INTO alert_pages (item_key) VALUES ('ASF-7')`);
      expect(await codeOf(c.query(`INSERT INTO alert_pages (item_key) VALUES ('ASF-7')`))).toBe('23505');
      expect(await codeOf(c.query(`INSERT INTO alert_pages (item_key) VALUES ('not a key')`))).toBe('23514');
      const grants = await c.query<{ p: string }>(
        `SELECT privilege_type AS p FROM information_schema.role_table_grants
         WHERE table_name = 'alert_pages' AND grantee = 'asf_service' ORDER BY 1`,
      );
      expect(grants.rows.map((r) => r.p)).toEqual(['INSERT', 'SELECT']);
    });
  });

  it('MAP: a merged leg is final; legs are never deleted by the service', async () => {
    await withClient(url, async (c) => {
      const it = await item(c);
      const leg = (seq: number, phase: string) =>
        c.query(
          `INSERT INTO cross_app_legs (work_item_id, seq, phase, apps, repo_owner, repo_name) VALUES ($1, $2, $3, $4, 'acme', 'api')`,
          [it.item, seq, phase, ['api']],
        );
      await leg(1, 'expand');
      expect(await codeOf(leg(2, 'expand'))).toBe('23505');
      expect(await codeOf(leg(7, 'migrate'))).toBe('23514');
      await c.query(`UPDATE cross_app_legs SET state = 'merged' WHERE work_item_id = $1 AND seq = 1`, [it.item]);
      await expect(
        c.query(`UPDATE cross_app_legs SET state = 'closed' WHERE work_item_id = $1 AND seq = 1`, [it.item]),
      ).rejects.toThrow(/merged leg is final/);
      const grants = await c.query<{ p: string }>(
        `SELECT privilege_type AS p FROM information_schema.role_table_grants
         WHERE table_name = 'cross_app_legs' AND grantee = 'asf_service' ORDER BY 1`,
      );
      expect(grants.rows.map((r) => r.p)).toEqual(['INSERT', 'SELECT', 'UPDATE']);
    });
  });

  it('MAP: one live run per leg; an ordinary item keeps one live run; item-less runs stay outside', async () => {
    await withClient(url, async (c) => {
      const plain = await item(c);
      await itemRun(c, plain, null);
      expect(await codeOf(itemRun(c, plain, null))).toBe('23505');

      const cross = await item(c);
      await itemRun(c, cross, 1);
      await itemRun(c, cross, 2);
      expect(await codeOf(itemRun(c, cross, 2))).toBe('23505');
      expect(await codeOf(itemRun(c, cross, 9))).toBe('23514');

      for (const t of ['schedule', 'schedule', 'alert', 'alert', 'ask', 'ask']) await itemlessRun(c, t);
    });
  });
});

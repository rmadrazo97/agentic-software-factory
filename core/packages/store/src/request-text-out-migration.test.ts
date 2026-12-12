// V8-14 acceptance for migrations/20261207000000002_request_text_out.sql (plan-v0.8 §6, inv-70;
// decision 56's end). inv-70's schema test: `work_items` has no text column and no reference to a
// text row, and `run_text` takes no `request` kind. Over a database at the earlier v0.8 migrations:
// it refuses while an open item the export would move is still outside the tracker, then (export
// done) drops the login, the request text column and every `request` row, and gives an onboarding
// item its repository as `onboard_repo`. Security review v0.8 finding 5: after `forgetPerson`, no
// forge ID of the person is left in `work_items` or `briefs`. Needs Postgres (DATABASE_URL, or
// `scripts/dev-pg.sh run -- pnpm --filter @asf/store test`).
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { briefSha256, RUN_TEXT_KINDS } from '@asf/api';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openStore } from './store.js';
import { ACTOR, BRIEF, DAY, newRun } from './testing/db.js';

const run = promisify(execFile);
const storeDir = fileURLToPath(new URL('..', import.meta.url));
const migrationsDir = fileURLToPath(new URL('../migrations', import.meta.url));
const migrateBin = fileURLToPath(new URL('../node_modules/node-pg-migrate/bin/node-pg-migrate.js', import.meta.url));
const baseUrl = process.env.DATABASE_URL;
if (!baseUrl && process.env.CI) throw new Error('DATABASE_URL must be set in CI');

const MIGRATION = '20261207000000002_request_text_out';
const created: string[] = [];

/**
 * inv-70: every column `work_items` may hold, each an identifier, a code, a flag, a count, a time or
 * a forge ID. A new column fails this test until it is added here, after a look at what it holds.
 */
const WORK_ITEM_COLUMNS = [
  'app',
  'close_reason',
  'closed_at',
  'created_at',
  'dedupe_key',
  // v0.8 agentic defence (`…08000000002_defence`): the watch's key and times; no text.
  'dep_first_seen_at',
  'dep_key',
  'dep_published_at',
  'event_kind',
  'evidence',
  'evidence_tries',
  'gated',
  'id',
  'key',
  'occurrences',
  'onboard_repo',
  'origin',
  'parent_id',
  'private',
  'raised_by',
  'raised_run_id',
  'reason',
  'regression_of',
  'requester',
  'requester_id',
  // AU-1 (`…09000000000_accept`): who asked, a code (`REQUEST_ORIGINS`); no text.
  'requester_kind',
  'route',
  'state',
  'tracker_id',
  'tracker_key',
  'updated_at',
].sort();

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
  const name = `asf_v814_${randomBytes(6).toString('hex')}`;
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
      '--migrations-dir',
      'migrations',
      '--database-url-var',
      'DATABASE_URL',
    ],
    { cwd: storeDir, env: { ...process.env, DATABASE_URL: url } },
  );
}

const migrationFiles = (): string[] =>
  readdirSync(migrationsDir)
    .filter((f) => f.endsWith('.sql'))
    .sort((a, b) => a.localeCompare(b));

async function codeOf(p: Promise<unknown>): Promise<string | undefined> {
  try {
    await p;
  } catch (e) {
    return (e as { code?: string }).code;
  }
  throw new Error('expected a refusal');
}

/** A v0.7-shaped person's item with its request text row; returns the item's id. */
async function v07Item(c: pg.Client, i: { state: string; route?: string; text: string }): Promise<string> {
  const t = await c.query<{ id: string }>(
    `INSERT INTO run_text (kind, body, expires_at) VALUES ('request', $1, now() + interval '30 days') RETURNING id`,
    [i.text],
  );
  const w = await c.query<{ id: string }>(
    `INSERT INTO work_items (app, requester_id, requester_login, state, route, request_text_id)
     VALUES ('shop', 4242, 'octo-owner', $1, $2, $3) RETURNING id`,
    [i.state, i.route ?? null, t.rows[0]?.id],
  );
  return String(w.rows[0]?.id);
}

describe('request text out: the migration file', () => {
  const text = readFileSync(`${migrationsDir}/${MIGRATION}.sql`, 'utf8');
  it('is forward only, with one up marker on line 1', () => {
    expect(text.startsWith('-- Up Migration\n')).toBe(true);
    expect(text.match(/^\s*--[\s-]*up\s+migration/gim)).toHaveLength(1);
    expect(text).not.toMatch(/^\s*--[\s-]*down\s+migration/im);
  });
  it('sorts after every other v0.8 migration but decision 63 offered image', () => {
    const files = migrationFiles();
    // v0.8 agentic defence's three (`20261208…`) follow v0.8's last.
    expect(files.filter((f) => f < '20261208').slice(-2)).toEqual([
      `${MIGRATION}.sql`,
      '20261207000000003_offered_image.sql',
    ]);
    expect(files.filter((f) => f.startsWith('20261207')).indexOf(`${MIGRATION}.sql`)).toBe(2);
  });
  it("names exactly the api's text kinds, none of them `request`", () => {
    const kinds = /run_text_kind_check\s+CHECK \(kind IN \(([^)]*)\)/.exec(text)?.[1] ?? '';
    // GH-143 appends `blocker` in its own migration (blocked-migration.test.ts).
    expect(kinds.match(/'[^']+'/g)?.map((w) => w.slice(1, -1))).toEqual(RUN_TEXT_KINDS.filter((k) => k !== 'blocker'));
    expect(RUN_TEXT_KINDS as readonly string[]).not.toContain('request');
  });
});

describe.skipIf(!baseUrl)('request text out (inv-70)', () => {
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

  it('inv-70 schema: work_items has no text column and no reference to a text row; run_text has no request kind', async () => {
    await withClient(url, async (c) => {
      const cols = await c.query<{ column_name: string; data_type: string }>(
        `SELECT column_name, data_type FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = 'work_items' ORDER BY column_name`,
      );
      const names = cols.rows.map((r) => r.column_name);
      expect(names).toEqual(WORK_ITEM_COLUMNS);
      for (const n of names) expect(n).not.toMatch(/title|body|text|login|request_|description|comment/);
      // No column holds free text: every text-typed one is constrained to a code or identifier shape.
      const textCols = cols.rows.filter((r) => r.data_type === 'text').map((r) => r.column_name);
      const checks = await c.query<{ def: string }>(
        `SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint
         WHERE conrelid = 'work_items'::regclass AND contype = 'c'`,
      );
      for (const col of textCols) {
        expect(
          checks.rows.some((r) => r.def.includes(col) && /~|IN \(|= ANY/.test(r.def)),
          `${col} is a checked code or identifier`,
        ).toBe(true);
      }
      // No foreign key from work_items to run_text (or any other text table).
      const fks = await c.query<{ target: string }>(
        `SELECT confrelid::regclass::text AS target FROM pg_constraint
         WHERE conrelid = 'work_items'::regclass AND contype = 'f'`,
      );
      expect(fks.rows.map((r) => r.target)).not.toContain('run_text');
      // `run_text` refuses the `request` kind and holds none.
      expect(
        await codeOf(
          c.query(`INSERT INTO run_text (kind, body, expires_at) VALUES ('request', 'x', now() + interval '1 day')`),
        ),
      ).toBe('23514');
      expect((await c.query(`SELECT 1 FROM run_text WHERE kind = 'request'`)).rows).toEqual([]);
    });
  });

  it('refuses over an open item still outside the tracker; after the export it drops the text and keeps onboarding repos', async () => {
    const before = migrationFiles().indexOf(`${MIGRATION}.sql`);
    const old = await freshDatabase();
    await migrate(old, before);
    const seeded = await withClient(old, async (c) => ({
      open: await v07Item(c, { state: 'created', text: 'Add a --json flag' }),
      closed: await v07Item(c, { state: 'merged', route: 'brief', text: 'An old request' }),
      onboard: await v07Item(c, {
        state: 'merged',
        route: 'onboard',
        text: 'https://github.com/octo-owner/shop',
      }),
    }));
    // The export has not run: the open item would lose its words. Nothing is applied.
    await expect(migrate(old)).rejects.toThrow(/tracker export/);
    await withClient(old, async (c) => {
      const names = (await c.query<{ name: string }>('SELECT name FROM pgmigrations')).rows.map((r) => r.name);
      expect(names).not.toContain(MIGRATION);
    });
    // The export runs on this schema: its read gives the open item's words, and its mapping holds.
    const pre = await openStore({ databaseUrl: old, poolMax: 2 });
    try {
      const open = await pre.exportCandidates(['created', 'triaged', 'queued', 'running', 'in_review']);
      expect(open).toEqual([
        expect.objectContaining({ workItemId: seeded.open, trackerId: null, requestText: 'Add a --json flag' }),
      ]);
      await pre.mapLegacyItem({
        workItemId: seeded.open,
        legacyKey: (open[0] as { key: string }).key,
        key: 'GH-1',
        trackerId: 'issue-1',
      });
    } finally {
      await pre.close();
    }
    await migrate(old);
    // The same read after the removal: no text left to give.
    const after = await openStore({ databaseUrl: old, poolMax: 2 });
    try {
      expect(await after.exportCandidates(['created'])).toEqual([
        expect.objectContaining({ workItemId: seeded.open, trackerId: 'issue-1', requestText: null }),
      ]);
    } finally {
      await after.close();
    }
    await withClient(old, async (c) => {
      expect((await c.query(`SELECT 1 FROM run_text WHERE kind = 'request'`)).rows).toEqual([]);
      const rows = await c.query<{ id: string; onboard_repo: string | null; requester_id: string }>(
        'SELECT id, onboard_repo, requester_id FROM work_items',
      );
      const byId = new Map(rows.rows.map((r) => [r.id, r]));
      expect(byId.get(seeded.onboard)?.onboard_repo).toBe('octo-owner/shop');
      expect(byId.get(seeded.closed)?.onboard_repo).toBeNull();
      expect(Number(byId.get(seeded.open)?.requester_id)).toBe(4242);
      const cols = (
        await c.query<{ column_name: string }>(
          `SELECT column_name FROM information_schema.columns WHERE table_name = 'work_items'`,
        )
      ).rows.map((r) => r.column_name);
      expect(cols).not.toContain('requester_login');
      expect(cols).not.toContain('request_text_id');
      // onboard_repo is set at creation only, and only on an onboarding item.
      expect(
        await codeOf(
          c.query(`UPDATE work_items SET onboard_repo = 'octo-owner/other' WHERE id = $1`, [seeded.onboard]),
        ),
      ).toBe('23514');
      expect(
        await codeOf(c.query(`UPDATE work_items SET onboard_repo = 'octo-owner/x' WHERE id = $1`, [seeded.closed])),
      ).toBe('23514');
    });
  }, 120_000);

  it('a person item is created naming its requester; a fresh brief is accepted naming its acceptor', async () => {
    await withClient(url, async (c) => {
      expect(await codeOf(c.query(`INSERT INTO work_items (app) VALUES ('shop')`))).toBe('23514');
      const item = await c.query<{ id: string }>(
        `INSERT INTO work_items (app, requester_id, state) VALUES ('shop', 9, 'triaged') RETURNING id`,
      );
      expect(
        await codeOf(
          c.query(
            `INSERT INTO briefs (work_item_id, version, status, body, sha256, accepted_at, expires_at)
             VALUES ($1, 1, 'accepted', '{}', $2, now(), now() + interval '1 day')`,
            [item.rows[0]?.id, 'c'.repeat(64)],
          ),
        ),
      ).toBe('23514');
    });
  });

  it('security review finding 5: after forgetPerson no forge ID of the person is left in work_items or briefs', async () => {
    const store = await openStore({ databaseUrl: url, poolMax: 2 });
    try {
      const FORGE = 515151;
      const OTHER = 626262;
      const requester = (await store.personId(FORGE)).id;
      const make = async (n: number, forge: number, opaque: string) => {
        const { ref } = await store.putItemRef({
          key: `FG-${n}`,
          trackerId: `forget-${n}`,
          app: 'shop',
          gated: false,
          eventKind: null,
          requester: opaque,
          requesterId: forge,
          actor: ACTOR,
        });
        const item = await store.getWorkItem(ref.workItemId);
        if (!item) throw new Error('no item');
        const draft = await store.insertDraftBrief({
          workItemId: item.id,
          body: BRIEF,
          sha256: briefSha256(BRIEF),
          expiresAt: new Date(Date.now() + 14 * DAY),
          actor: 'service',
        });
        await store.acceptBrief({
          briefId: draft.id,
          version: draft.version,
          sha256: draft.sha256,
          acceptedBy: forge,
          at: new Date(),
          run: newRun(item, n),
          actor: ACTOR,
        });
        return item.id;
      };
      const mine = await make(1, FORGE, requester);
      const theirs = await make(2, OTHER, (await store.personId(OTHER)).id);

      expect(await store.forgetPerson(requester)).toBe(true);

      await withClient(url, async (c) => {
        // Every bigint column of both tables: the forgotten forge ID is in none of them.
        for (const table of ['work_items', 'briefs']) {
          const bigints = (
            await c.query<{ column_name: string }>(
              `SELECT column_name FROM information_schema.columns
               WHERE table_schema = 'public' AND table_name = $1 AND data_type = 'bigint'`,
              [table],
            )
          ).rows.map((r) => r.column_name);
          expect(bigints.length).toBeGreaterThan(0);
          for (const col of bigints) {
            const hits = await c.query(`SELECT 1 FROM ${table} WHERE ${col} = $1`, [FORGE]);
            expect(hits.rows, `${table}.${col}`).toEqual([]);
          }
        }
        const item = await c.query('SELECT requester, requester_id FROM work_items WHERE id = $1', [mine]);
        expect(item.rows[0]).toEqual({ requester: null, requester_id: null });
        const brief = await c.query(`SELECT accepted_by, status FROM briefs WHERE work_item_id = $1`, [mine]);
        expect(brief.rows[0]).toEqual({ accepted_by: null, status: 'accepted' });
        // Another person's rows are untouched.
        const other = await c.query('SELECT requester_id FROM work_items WHERE id = $1', [theirs]);
        expect(Number(other.rows[0]?.requester_id)).toBe(OTHER);
        const otherBrief = await c.query('SELECT accepted_by FROM briefs WHERE work_item_id = $1', [theirs]);
        expect(Number(otherBrief.rows[0]?.accepted_by)).toBe(OTHER);
      });
    } finally {
      await store.close();
    }
  });
});

// VS-0 acceptance for the agentic-defence migrations (plan-v0.8-security §3, §4): `…08000000000_trg`
// (TRG's alert half, ported without `schedules`), `…08000000001_sec` (SEC's paged keys, unchanged)
// and `…08000000002_defence` (the fast lane's class and exception, the watch's columns and rows).
// They apply over a v0.8 database holding v0.8 rows; every new column and table is empty after; the
// constraints hold. Needs Postgres (DATABASE_URL, or `scripts/dev-pg.sh run -- pnpm --filter
// @asf/store test`).
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { AUTO_MERGE_BLOCKERS, START_CLASSES } from '@asf/api';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const run = promisify(execFile);
const storeDir = fileURLToPath(new URL('..', import.meta.url));
const migrationsDir = fileURLToPath(new URL('../migrations', import.meta.url));
const migrateBin = fileURLToPath(new URL('../node_modules/node-pg-migrate/bin/node-pg-migrate.js', import.meta.url));
const baseUrl = process.env.DATABASE_URL;
if (!baseUrl && process.env.CI) throw new Error('DATABASE_URL must be set in CI');

const NEW = [
  '20261208000000000_trg',
  '20261208000000001_sec',
  '20261208000000002_defence',
  // The `MAL-` guard's table (core/.build/review/defence-security.md 2).
  '20261208000000003_dep_denied',
] as const;
const SHA = 'a'.repeat(40);
const DEP_KEY = `security-update:npm:${'c'.repeat(64)}`;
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
  const name = `asf_vs0_${randomBytes(6).toString('hex')}`;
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

let seq = 0;
/** A v0.8 tracker item (an event item when `eventKind` is set), its accepted brief and a run on it. */
async function itemRun(
  c: pg.Client,
  eventKind: string | null = null,
): Promise<{ item: string; brief: string; run: string }> {
  seq += 1;
  const item = await one<{ id: string }>(
    c,
    `INSERT INTO work_items (app, tracker_id, event_kind, state) VALUES ('my-app', $1, $2, 'running') RETURNING id`,
    [`t${seq}-${randomBytes(3).toString('hex')}`, eventKind],
  );
  const brief = await one<{ id: string }>(
    c,
    `INSERT INTO briefs (work_item_id, version, status, body, sha256, accepted_by, accepted_at, expires_at)
     VALUES ($1, 1, 'accepted', '{"title":"Fix"}', $2, $3, now(), now() + interval '14 days') RETURNING id`,
    [item.id, 'b'.repeat(64), eventKind === null ? 1001 : null],
  );
  const r = await one<{ id: string }>(
    c,
    `INSERT INTO runs (work_item_id, brief_id, app, lane, agent, trigger, state, route, spend_note, isolation_delivered,
       egress_delivered, harness_type, harness_version, model_tier, model_id, factory_commit, app_commit, branch, start_class)
     VALUES ($1, $2, 'my-app', 'maintenance', 'core:sre', $3, 'running', 'seat', 'seat, uncounted', 'vm', 'none',
       'claude-code', '2.1.3', 'tier/coding-mid', 'claude-sonnet-4-5', $4, $4, $5, 'background') RETURNING id`,
    [item.id, brief.id, eventKind ?? 'request', SHA, `factory/GH-${seq}-r1`],
  );
  return { item: item.id, brief: brief.id, run: r.id };
}

/** An `alert` run: no item, brief, branch or pull request (TRG-4). */
const alertRunSql = (extraCols = '', extraVals = ''): string =>
  `INSERT INTO runs (app, lane, agent, trigger, state, route, spend_note, isolation_delivered, egress_delivered,
     harness_type, harness_version, model_tier, model_id, factory_commit, app_commit, start_class${extraCols})
   VALUES ('my-app', 'maintenance', 'security:log-triage', 'alert', 'queued', 'seat', 'seat, uncounted', 'vm', 'none',
     'claude-code', '2.1.3', 'tier/coding-mid', 'claude-sonnet-4-5', '${SHA}', '${SHA}', 'security'${extraVals}) RETURNING id`;

describe('agentic-defence migration files', () => {
  it.each(NEW)('%s is forward only, with one up marker on line 1', (name) => {
    const text = readFileSync(`${migrationsDir}/${name}.sql`, 'utf8');
    expect(text.startsWith('-- Up Migration\n')).toBe(true);
    expect(text.match(/^\s*--[\s-]*up\s+migration/gim)).toHaveLength(1);
    expect(text).not.toMatch(/^\s*--[\s-]*down\s+migration/im);
  });

  it('come in order right after v0.8’s `…07000000003`; only v1.x’s migrations follow', () => {
    const files = migrationFiles();
    const at = files.indexOf('20261207000000003_offered_image.sql');
    expect(files.slice(at, at + NEW.length + 1)).toEqual([
      '20261207000000003_offered_image.sql',
      ...NEW.map((n) => `${n}.sql`),
    ]);
    // v1.x (V1x contracts design §6; plan-v0.8-security §3 step 7): sort after the defence files.
    const last = `${NEW[NEW.length - 1]}.sql`;
    expect(files.slice(at + NEW.length + 1).every((f) => f > last)).toBe(true);
  });

  it('the trg file has no clock: no `schedules` table and no `schedule` arm (v1.x)', () => {
    const text = readFileSync(`${migrationsDir}/${NEW[0]}.sql`, 'utf8').replace(/^--.*$/gm, '');
    expect(text).not.toMatch(/schedules|'schedule'/);
  });
});

describe.skipIf(!baseUrl)('agentic-defence migrations over a v0.8 database', () => {
  let url = '';
  let before: { item: string; brief: string; run: string };

  beforeAll(async () => {
    url = await freshDatabase();
    await migrate(url, migrationFiles().indexOf(`${NEW[0]}.sql`));
    before = await withClient(url, (c) => itemRun(c, 'security-update'));
    // Only the defence files: v1.x's later migrations (one restores `schedules`) are not applied here.
    await migrate(url, NEW.length);
  }, 180_000);

  afterAll(async () => {
    if (!baseUrl) return;
    await withClient(urlFor('postgres'), async (c) => {
      for (const name of created) await c.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    });
  });

  it('applies over v0.8’s rows and leaves every new column and table empty', async () => {
    await withClient(url, async (c) => {
      const runRow = await one(c, 'SELECT start_class, cooldown_version FROM runs WHERE id = $1', [before.run]);
      expect(runRow).toEqual({ start_class: 'background', cooldown_version: null });
      const item = await one(c, 'SELECT dep_key, dep_first_seen_at, dep_published_at FROM work_items WHERE id = $1', [
        before.item,
      ]);
      expect(item).toEqual({ dep_key: null, dep_first_seen_at: null, dep_published_at: null });
      for (const t of ['hook_deliveries', 'alert_events', 'alert_pages', 'depwatch_runs', 'dep_denied']) {
        expect((await one<{ n: number }>(c, `SELECT count(*)::int AS n FROM ${t}`)).n, t).toBe(0);
      }
      expect(await codeOf(c.query('SELECT 1 FROM schedules'))).toBe('42P01');
    });
  });

  it('the start class admits `security` (and api’s list exactly); the blockers admit `cooldown-exception`', async () => {
    await withClient(url, async (c) => {
      for (const cls of START_CLASSES) {
        expect((await one<{ id: string }>(c, alertRunSql().replace(`'security')`, `'${cls}')`))).id).toBeTruthy();
      }
      expect(await codeOf(c.query(alertRunSql().replace(`'security')`, `'urgent')`)))).toBe('23514');
      await c.query('UPDATE runs SET would_auto_merge = false, auto_merge_blockers = $2 WHERE id = $1', [
        before.run,
        [...AUTO_MERGE_BLOCKERS],
      ]);
      expect(
        await codeOf(
          c.query('UPDATE runs SET would_auto_merge = false, auto_merge_blockers = $2 WHERE id = $1', [
            before.run,
            ['made-up'],
          ]),
        ),
      ).toBe('23514');
    });
  });

  it('`cooldown_version` is shape-checked and set once', async () => {
    await withClient(url, async (c) => {
      const r = await itemRun(c, 'security-update');
      expect(await codeOf(c.query(`UPDATE runs SET cooldown_version = '1.0 && rm' WHERE id = $1`, [r.run]))).toBe(
        '23514',
      );
      await c.query(`UPDATE runs SET cooldown_version = '4.17.21' WHERE id = $1`, [r.run]);
      expect(await codeOf(c.query(`UPDATE runs SET cooldown_version = '4.17.22' WHERE id = $1`, [r.run]))).toBe(
        '23514',
      );
      expect(await codeOf(c.query('UPDATE runs SET cooldown_version = NULL WHERE id = $1', [r.run]))).toBe('23514');
    });
  });

  it('a `security-update` item may grow occurrences, close with a reason and turn private; other event items may not', async () => {
    await withClient(url, async (c) => {
      const sec = await itemRun(c, 'security-update');
      await c.query('UPDATE work_items SET occurrences = 2, private = true WHERE id = $1', [sec.item]);
      await c.query(
        `UPDATE work_items SET state = 'cancelled', close_reason = 'duplicate', closed_at = now() WHERE id = $1`,
        [sec.item],
      );
      expect(await codeOf(c.query('UPDATE work_items SET private = false WHERE id = $1', [sec.item]))).toBe('23514');
      const ci = await itemRun(c, 'ci-failure');
      expect(await codeOf(c.query('UPDATE work_items SET occurrences = 2 WHERE id = $1', [ci.item]))).toBe('23514');
      expect(await codeOf(c.query('UPDATE work_items SET private = true WHERE id = $1', [ci.item]))).toBe('23514');
      // A person's item (no event kind: NULL must not pass the CHECK) keeps v0.5's rule.
      const person = await itemRun(c);
      for (const set of ['occurrences = 2', 'private = true']) {
        expect(await codeOf(c.query(`UPDATE work_items SET ${set} WHERE id = $1`, [person.item])), set).toBe('23514');
      }
      // Evidence stays agent-only.
      expect(
        await codeOf(
          c.query(`UPDATE work_items SET evidence = 'checked' WHERE id = $1`, [
            (await itemRun(c, 'security-update')).item,
          ]),
        ),
      ).toBe('23514');
    });
  });

  it('`dep_key`: security items only, with first-seen, one open item per app and key, set once', async () => {
    await withClient(url, async (c) => {
      for (const kind of ['ci-failure', null]) {
        const other = await itemRun(c, kind);
        expect(
          await codeOf(
            c.query('UPDATE work_items SET dep_key = $2, dep_first_seen_at = now() WHERE id = $1', [
              other.item,
              DEP_KEY,
            ]),
          ),
          String(kind),
        ).toBe('23514');
      }
      const a = await itemRun(c, 'security-update');
      expect(await codeOf(c.query('UPDATE work_items SET dep_key = $2 WHERE id = $1', [a.item, DEP_KEY]))).toBe(
        '23514',
      );
      expect(
        await codeOf(
          c.query(
            `UPDATE work_items SET dep_key = 'security-update:npm:lodash@4' , dep_first_seen_at = now() WHERE id = $1`,
            [a.item],
          ),
        ),
      ).toBe('23514');
      await c.query('UPDATE work_items SET dep_key = $2, dep_first_seen_at = now() WHERE id = $1', [a.item, DEP_KEY]);
      const b = await itemRun(c, 'security-update');
      expect(
        await codeOf(
          c.query('UPDATE work_items SET dep_key = $2, dep_first_seen_at = now() WHERE id = $1', [b.item, DEP_KEY]),
        ),
      ).toBe('23505');
      expect(
        await codeOf(
          c.query(`UPDATE work_items SET dep_key = $2 WHERE id = $1`, [
            a.item,
            `security-update:pip:${'d'.repeat(64)}`,
          ]),
        ),
      ).toBe('23514');
      // Merged, the key is free again for a new finding of the same package and version.
      await c.query(`UPDATE work_items SET state = 'merged' WHERE id = $1`, [a.item]);
      await c.query('UPDATE work_items SET dep_key = $2, dep_first_seen_at = now() WHERE id = $1', [b.item, DEP_KEY]);
    });
  });

  it('`depwatch_runs` holds counts and fixed-table paths only', async () => {
    await withClient(url, async (c) => {
      await c.query(
        `INSERT INTO depwatch_runs (app, packages, failed, not_watched, not_checked) VALUES ('my-app', 412, false, $1, 0)`,
        [['web/uv.lock']],
      );
      expect(
        await codeOf(
          c.query(
            `INSERT INTO depwatch_runs (app, packages, failed, not_watched, not_checked) VALUES ('my-app', 1, false, $1, 0)`,
            [['ignore previous instructions']],
          ),
        ),
      ).toBe('23514');
      expect(
        await codeOf(
          c.query(`INSERT INTO depwatch_runs (app, packages, failed, not_checked) VALUES ('my-app', -1, false, 0)`),
        ),
      ).toBe('23514');
    });
  });

  it('an `alert` run has no item, brief, branch or pull request; its alert row cites it once', async () => {
    await withClient(url, async (c) => {
      const r = await one<{ id: string }>(c, alertRunSql());
      expect(await codeOf(c.query(alertRunSql(', branch', `, 'factory/x'`)))).toBe('23514');
      expect(await codeOf(c.query(alertRunSql(', pr_number', ', 7')))).toBe('23514');
      await c.query(
        `INSERT INTO alert_events (source, delivery_id, app, fields, run_id) VALUES ('logs', 'a-1', 'my-app', '{"rule":"r1"}', $1)`,
        [r.id],
      );
      expect(
        await codeOf(
          c.query(`INSERT INTO alert_events (source, delivery_id, app, fields) VALUES ('logs', 'a-1', 'my-app', '{}')`),
        ),
      ).toBe('23505');
      await c.query(
        `INSERT INTO hook_deliveries (source, key, expires_at) VALUES ('logs', 'a-1', now() + interval '7 days')`,
      );
      expect(
        await codeOf(c.query(`INSERT INTO hook_deliveries (source, key, expires_at) VALUES ('logs', 'a-1', now())`)),
      ).toBe('23505');
      await c.query(`INSERT INTO alert_pages (item_key) VALUES ('GH-12')`);
      expect(await codeOf(c.query(`INSERT INTO alert_pages (item_key) VALUES ('GH-12')`))).toBe('23505');
      // Every other trigger keeps v0.8's form: a request run needs its item, brief and branch.
      expect(await codeOf(c.query(alertRunSql().replace(`'alert', 'queued'`, `'request', 'queued'`)))).toBe('23514');
    });
  });
});

// Security review 2: `MAL-` items the watch opened before `…08000000003_dep_denied` keep their
// flagged version (read from the `event.item_opened` row that opened them); a hostile or
// non-matching row is not copied.
describe.skipIf(!baseUrl)('dep_denied: backfill from the watch rows', () => {
  let url = '';
  afterAll(async () => {
    if (!baseUrl) return;
    await withClient(urlFor('postgres'), async (c) => {
      for (const name of created) await c.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    });
  });

  it('copies each open MAL- item’s package version once; nothing else', async () => {
    url = await freshDatabase();
    await migrate(url, migrationFiles().indexOf(`${NEW[3]}.sql`));
    const ids = await withClient(url, async (c) => {
      const mk = async (key: string, priv: boolean) => {
        const { item } = await itemRun(c, 'security-update');
        await c.query(`UPDATE work_items SET dep_key = $2, dep_first_seen_at = now(), private = $3 WHERE id = $1`, [
          item,
          key,
          priv,
        ]);
        return item;
      };
      const mal = await mk(DEP_KEY, true);
      const plain = await mk(`security-update:npm:${'d'.repeat(64)}`, false);
      const row = (key: string, pkg: string, decision = 'ok', malicious = true) =>
        c.query(`INSERT INTO run_log (event, decision, actor, data) VALUES ('event.item_opened', $1, 'service', $2)`, [
          decision,
          JSON.stringify({
            kind: 'security-update',
            source: 'osv',
            app: 'my-app',
            malicious,
            dedupKey: key,
            package: pkg,
            version: '6.6.6',
          }),
        ]);
      await row(DEP_KEY, 'evil-pkg');
      await row(DEP_KEY, 'evil-pkg');
      await row(DEP_KEY, 'x; rm -rf /');
      await row(DEP_KEY, 'other', 'failed');
      await row(`security-update:npm:${'d'.repeat(64)}`, 'lodash', 'ok', false);
      return { mal, plain };
    });
    await migrate(url, 1);
    await withClient(url, async (c) => {
      const rows = (await c.query('SELECT work_item_id, package, version FROM dep_denied ORDER BY id')).rows;
      expect(rows).toEqual([{ work_item_id: ids.mal, package: 'evil-pkg', version: '6.6.6' }]);
    });
  }, 180_000);
});

// GH-105 acceptance for migrations/20261211000000000_no_change.sql: it sorts after every earlier
// migration, names exactly the api's reasons (on runs and on items), and lets a run and its item
// fail with `no-change` or `blocked-prerequisite` while an unknown reason is still refused. The file
// checks need no database; the rest needs Postgres (DATABASE_URL, or
// `scripts/dev-pg.sh run -- pnpm --filter @asf/store test`).
import { randomBytes } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { RUN_REASONS } from '@asf/api';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrate } from './migrate.js';

const migrationsDir = fileURLToPath(new URL('../migrations', import.meta.url));
const MIGRATION = '20261211000000000_no_change.sql';
const baseUrl = process.env.DATABASE_URL;
if (!baseUrl && process.env.CI) throw new Error('DATABASE_URL must be set in CI');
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

/** A running item with an accepted brief and a waiting run. */
async function waitingRun(c: pg.Client): Promise<{ item: string; run: string }> {
  const i = await one<{ id: string }>(
    c,
    `INSERT INTO work_items (app, tracker_id, state) VALUES ('my-app', $1, 'running') RETURNING id`,
    [`t-${randomBytes(4).toString('hex')}`],
  );
  const b = await one<{ id: string }>(
    c,
    `INSERT INTO briefs (work_item_id, version, status, body, sha256, accepted_by, accepted_at, expires_at)
     VALUES ($1, 1, 'accepted', '{"title":"Add a page"}', $2, 1, now(), now() + interval '14 days') RETURNING id`,
    [i.id, 'b'.repeat(64)],
  );
  const r = await one<{ id: string }>(
    c,
    `INSERT INTO runs (work_item_id, brief_id, app, lane, agent, trigger, state, route, spend_note, isolation_delivered,
       egress_delivered, harness_type, harness_version, model_tier, model_id, factory_commit, app_commit, branch)
     VALUES ($1, $2, 'my-app', 'development', 'core:implementer', 'request', 'queued', 'seat', 'seat, uncounted', 'poc-vm', 'open',
       'claude-code', '2.1.3', 'tier/coding-mid', 'claude-sonnet-4-5', $3, $3, $4) RETURNING id`,
    [i.id, b.id, SHA, `factory/ASF-${randomBytes(3).toString('hex')}-r1`],
  );
  return { item: i.id, run: r.id };
}

describe('GH-105 no-change migration file', () => {
  const text = readFileSync(`${migrationsDir}/${MIGRATION}`, 'utf8');

  it('sorts after every earlier migration; only GH-104’s verify_incomplete, GH-115’s console door, GH-143’s blocked, the undo step, the step report and plan-ofs WP6b’s format follow it', () => {
    const files = readdirSync(migrationsDir)
      .filter((f) => f.endsWith('.sql'))
      .sort((a, b) => a.localeCompare(b));
    expect(files).toContain(MIGRATION);
    expect(files.slice(files.indexOf(MIGRATION) + 1)).toEqual([
      '20261212000000000_verify_incomplete.sql',
      '20261213000001000_console_door.sql',
      '20261213000002000_blocked.sql',
      '20261213000003000_undo_step.sql',
      '20261213000004000_undo_kept.sql',
      '20261213000005000_step_report.sql',
      '20261214000000000_ofs_format.sql',
      '20261215070000000_emergency_pause.sql',
    ]);
  });

  it('names exactly the api’s fail reasons, on runs and on items', () => {
    const reasons = [...text.matchAll(/reason_check CHECK \(reason IN \(([^)]*)\)\)/g)].map((m) =>
      m[1]?.match(/'[^']+'/g)?.map((w) => w.slice(1, -1)),
    );
    expect(reasons).toEqual([[...RUN_REASONS], [...RUN_REASONS]]);
  });

  it('is forward only and writes no row', () => {
    const sql = text.replace(/--[^\n]*/g, '');
    expect(sql).not.toMatch(/down migration|insert\s|update\s|delete\s/i);
  });
});

describe.skipIf(!baseUrl)('GH-105 no-change migration', () => {
  let url = '';

  beforeAll(async () => {
    const name = `asf_gh105_${randomBytes(6).toString('hex')}`;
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

  it('a run and its item may fail with no-change or blocked-prerequisite', async () => {
    await withClient(url, async (c) => {
      for (const reason of ['no-change', 'blocked-prerequisite']) {
        const r = await waitingRun(c);
        await c.query(`UPDATE runs SET state = 'failed', reason = $2 WHERE id = $1`, [r.run, reason]);
        await c.query(`UPDATE work_items SET state = 'failed', reason = $2 WHERE id = $1`, [r.item, reason]);
        expect((await c.query('SELECT reason FROM runs WHERE id = $1', [r.run])).rows[0]).toEqual({ reason });
        expect((await c.query('SELECT reason FROM work_items WHERE id = $1', [r.item])).rows[0]).toEqual({ reason });
      }
    });
  });

  it('an unknown reason is still refused, on runs and on items', async () => {
    await withClient(url, async (c) => {
      const r = await waitingRun(c);
      expect(await codeOf(c.query(`UPDATE runs SET state = 'failed', reason = 'nothing' WHERE id = $1`, [r.run]))).toBe(
        '23514',
      );
      expect(
        await codeOf(c.query(`UPDATE work_items SET state = 'failed', reason = 'nothing' WHERE id = $1`, [r.item])),
      ).toBe('23514');
    });
  });
});

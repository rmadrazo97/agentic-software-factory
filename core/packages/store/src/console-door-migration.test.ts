// GH-115 part 2 acceptance for migrations/20261213000001000_console_door.sql: the run log's actor
// check allows the `console` door in the `owner:` and `person:` forms, and still refuses an unknown
// door. A console accept's rows are written through the real store. The file checks need no
// database; the rest needs Postgres (DATABASE_URL, or `scripts/dev-pg.sh run -- pnpm --filter
// @asf/store test`).
import { randomBytes, randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DOOR_KINDS } from '@asf/api';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrate } from './migrate.js';
import { openStore } from './store.js';

const migrationsDir = fileURLToPath(new URL('../migrations', import.meta.url));
const MIGRATION = '20261213000001000_console_door.sql';
const baseUrl = process.env.DATABASE_URL;
if (!baseUrl && process.env.CI) throw new Error('DATABASE_URL must be set in CI');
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

const insertLog = (c: pg.Client, actor: string) =>
  c.query(
    `INSERT INTO run_log (event, data, decision, actor) VALUES ('brief.refused', '{"check":"bad-nonce"}', 'refused', $1)`,
    [actor],
  );

describe('GH-115 console door migration file', () => {
  const text = readFileSync(`${migrationsDir}/${MIGRATION}`, 'utf8');

  it('sorts after every earlier migration; only GH-143’s blocked, the undo’s two, the step report and plan-ofs WP6b’s format follow it', () => {
    const files = readdirSync(migrationsDir)
      .filter((f) => f.endsWith('.sql'))
      .sort((a, b) => a.localeCompare(b));
    expect(files).toContain(MIGRATION);
    expect(files.slice(files.indexOf(MIGRATION) + 1)).toEqual([
      '20261213000002000_blocked.sql',
      '20261213000003000_undo_step.sql',
      '20261213000004000_undo_kept.sql',
      '20261213000005000_step_report.sql',
      '20261214000000000_ofs_format.sql',
      '20261215070000000_emergency_pause.sql',
    ]);
  });

  it('names every door kind of the api, in both actor forms', () => {
    // Sign-in plan item 18 adds the `cli-https` door to the api's contract only. Nothing writes its
    // actor until the service serves the door (plan item 19), whose migration widens the check.
    const kinds = DOOR_KINDS.filter((k) => k !== 'cli-https');
    const groups = [...text.matchAll(/@\(([a-z|]+)\)/g)].map((m) => m[1]?.split('|'));
    expect(groups).toEqual([kinds, kinds]);
    expect(DOOR_KINDS).toContain('console');
  });

  it('is forward only and writes no row', () => {
    expect(text.startsWith('-- Up Migration\n')).toBe(true);
    const sql = text.replace(/--[^\n]*/g, '');
    expect(sql).not.toMatch(/down migration|insert\s|update\s|delete\s/i);
  });
});

describe.skipIf(!baseUrl)('GH-115 console door migration', () => {
  let url = '';

  beforeAll(async () => {
    const name = `asf_gh115_${randomBytes(6).toString('hex')}`;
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

  it('accepts @console actors, owner and person forms, and every earlier door still', async () => {
    await withClient(url, async (c) => {
      for (const actor of [
        'owner:1@console',
        `person:${randomUUID()}@console`,
        'owner:1@cli',
        'owner:1@slack',
        'owner:1@mcp',
        `person:${randomUUID()}@mcp`,
        `person:${randomUUID()}`,
        'service',
      ]) {
        await insertLog(c, actor);
      }
      const n = await c.query<{ n: number }>(`SELECT count(*)::int AS n FROM run_log WHERE actor LIKE '%@console'`);
      expect(n.rows[0]?.n).toBe(2);
    });
  });

  it('still refuses an unknown door', async () => {
    await withClient(url, async (c) => {
      expect(await codeOf(insertLog(c, 'owner:1@web'))).toBe('23514');
      expect(await codeOf(insertLog(c, `person:${randomUUID()}@chat`))).toBe('23514');
      expect(await codeOf(insertLog(c, 'owner:1@consoles'))).toBe('23514');
    });
  });

  it('the store writes a console row through appendLog', async () => {
    const store = await openStore({ databaseUrl: url, poolMax: 2 });
    try {
      await store.appendLog({
        event: 'brief.refused',
        data: { check: 'stale-proof', unverified: true, door: 'console' },
        workItemId: null,
        runId: null,
        stepId: null,
        decision: 'refused',
        reason: null,
        actor: 'service',
      });
      await store.appendLog({
        event: 'brief.refused',
        data: { check: 'not-owner' },
        workItemId: null,
        runId: null,
        stepId: null,
        decision: 'refused',
        reason: null,
        actor: 'owner:2@console',
      });
      const rows = await store.listLog({ limit: 10 });
      expect(rows.map((r) => r.actor)).toContain('owner:2@console');
    } finally {
      await store.close();
    }
  });
});

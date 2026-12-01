// Real Postgres for the scenarios (plan §15): the dev-pg cluster named by DATABASE_URL. Each test
// file migrates one template database once; every world gets its own copy of it, so no two
// scenarios (and no two files) ever share rows.
import { randomBytes } from 'node:crypto';
import { migrate } from '@asf/store';
import pg from 'pg';

if (!process.env.DATABASE_URL && process.env.CI) throw new Error('DATABASE_URL must be set in CI');
/**
 * DATABASE_URL without its password. The service refuses a password in its Postgres URL
 * (`checkPostgresUrl`); CI's Postgres takes one over TCP, so it goes where `pg` and libpq read it,
 * PGPASSWORD, and no URL here holds it.
 */
export const baseUrl = passwordToEnv(process.env.DATABASE_URL);

function passwordToEnv(raw: string | undefined): string | undefined {
  if (!raw) return raw;
  const url = new URL(raw);
  if (url.password === '') return raw;
  process.env.PGPASSWORD = decodeURIComponent(url.password);
  url.password = '';
  return url.toString();
}
/** `describe.skipIf(!hasDatabase)`: without DATABASE_URL the scenarios cannot run. */
export const hasDatabase = Boolean(baseUrl);

export function urlFor(database: string): string {
  const url = new URL(baseUrl ?? '');
  url.pathname = `/${database}`;
  return url.toString();
}

export async function withAdmin<T>(database: string, fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: urlFor(database) });
  client.on('error', () => undefined);
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end().catch(() => undefined);
  }
}

export interface Database {
  name: string;
  url: string;
  drop(): Promise<void>;
}

const templates = new Map<string, Promise<string>>();

/** A migrated template for this test file (one per tag, created on first use). */
function template(tag: string): Promise<string> {
  let t = templates.get(tag);
  if (!t) {
    t = (async () => {
      const name = `asf_e2e_${tag}_tpl_${randomBytes(4).toString('hex')}`;
      await withAdmin('postgres', (c) => c.query(`CREATE DATABASE ${name}`));
      await migrate({ databaseUrl: urlFor(name) });
      return name;
    })();
    templates.set(tag, t);
  }
  return t;
}

/** A fresh, migrated database for one scenario. */
export async function freshDatabase(tag: string): Promise<Database> {
  const tpl = await template(tag);
  const name = `asf_e2e_${tag}_${randomBytes(5).toString('hex')}`;
  await withAdmin('postgres', (c) => c.query(`CREATE DATABASE ${name} TEMPLATE ${tpl}`));
  return {
    name,
    url: urlFor(name),
    drop: () => withAdmin('postgres', (c) => c.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`)).then(() => {}),
  };
}

/** Drops this file's templates (afterAll). */
export async function dropTemplates(): Promise<void> {
  for (const t of templates.values()) {
    const name = await t.catch(() => null);
    if (name) await withAdmin('postgres', (c) => c.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`));
  }
  templates.clear();
}

/**
 * What a crashed service process leaves behind: every connection it held is gone (its advisory
 * slot lock with it). Ends every backend on `database` except the caller's.
 */
export async function dropConnections(database: string): Promise<number> {
  return withAdmin('postgres', async (c) => {
    const r = await c.query(
      'SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()',
      [database],
    );
    return r.rowCount ?? 0;
  });
}

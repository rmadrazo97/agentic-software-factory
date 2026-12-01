// Test support: one database per test file in the shared dev-pg cluster (DATABASE_URL), as the
// store's own tests do. The service has no `pg` dependency, so the database is created and
// dropped with `psql` (installed with the PostgreSQL 16 binaries dev-pg.sh uses).
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { promisify } from 'node:util';
import type { Store } from '@asf/api';
import { migrate, openStore } from '@asf/store';

const run = promisify(execFile);

export const baseUrl = process.env.DATABASE_URL;
if (!baseUrl && process.env.CI) throw new Error('DATABASE_URL must be set in CI');

function urlFor(database: string): string {
  const url = new URL(baseUrl ?? '');
  url.pathname = `/${database}`;
  return url.toString();
}

async function psql(sql: string, database = 'postgres'): Promise<void> {
  await run('psql', [urlFor(database), '-v', 'ON_ERROR_STOP=1', '-qc', sql]);
}

export interface TestDb {
  store: Store;
  /** Runs one SQL statement on this database, for a column no store query writes yet. */
  sql(statement: string): Promise<void>;
  drop(): Promise<void>;
}

export async function freshDatabase(tag: string): Promise<TestDb> {
  const name = `asf_wp14_${tag}_${randomBytes(5).toString('hex')}`;
  await psql(`CREATE DATABASE ${name}`);
  const url = urlFor(name);
  await migrate({ databaseUrl: url });
  const store = await openStore({ databaseUrl: url, poolMax: 4 });
  return {
    store,
    sql: (statement) => psql(statement, name),
    async drop() {
      await store.close().catch(() => undefined);
      await psql(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    },
  };
}

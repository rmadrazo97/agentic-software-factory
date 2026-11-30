// Migration runner: node-pg-migrate over this package's `migrations/` (plain SQL, forward only).
// Runs as the login the URL names, which becomes the owner of the tables; the service itself
// never connects as that role (see connection.ts).
import { fileURLToPath } from 'node:url';
import { runner } from 'node-pg-migrate';

/** `migrations/` beside `src/` and `dist/`. */
export const MIGRATIONS_DIR = fileURLToPath(new URL('../migrations', import.meta.url));

export interface MigrateOptions {
  databaseUrl: string;
  /** Receives node-pg-migrate's progress lines; silent by default. */
  log?: (line: string) => void;
}

/** Applies every pending migration in one transaction; returns the names applied. */
export async function migrate(o: MigrateOptions): Promise<string[]> {
  const log = o.log ?? (() => undefined);
  const applied = await runner({
    databaseUrl: o.databaseUrl,
    dir: MIGRATIONS_DIR,
    direction: 'up',
    migrationsTable: 'pgmigrations',
    checkOrder: true,
    singleTransaction: true,
    // Two processes starting together: the second waits for the first, then finds nothing to do.
    advisoryLockMode: 'wait',
    logger: { debug: () => undefined, info: log, warn: log, error: log },
  });
  return applied.map((m) => m.name);
}

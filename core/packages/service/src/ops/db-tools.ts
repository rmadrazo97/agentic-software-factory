// The Postgres and `age` tools the dump and the restore check drive (plan-v0.8 3.1, inv-82;
// request ahead-v08-ops 5). Real ones spawn `psql`, `pg_dump`, `pg_restore` and `age` from the
// service image (the Dockerfile installs the client of the server's major and `age`); tests pass
// fakes. Nothing here writes a file: the clear dump flows from `pg_dump` into `age` on a pipe, and
// the identity reaches `age -d` on a pipe, never a path on disk.
//
// Connection: the URL's login role (the database owner in compose.yaml), not the store's
// `asf_service` role, so the dump holds every table. A password in the URL goes to the children
// as `PGPASSWORD`, never on a command line. Children get a minimal environment (no service
// variable reaches them). Errors are codes; a child's stderr is drained and never shown.
import { type ChildProcess, spawn } from 'node:child_process';
import { PassThrough, type Readable } from 'node:stream';
import type { RowCounts } from './rules.js';

/** The scratch database the restore check restores into, on the same server (created, compared, dropped). */
export const RESTORE_SCRATCH_DB = 'asf_restore_check';

/** A transaction held open at REPEATABLE READ whose snapshot `pg_dump --snapshot` dumps. */
export interface DbSnapshot {
  readonly id: string;
  /** Rows per table (`schema.table`), counted in the same snapshot. */
  readonly counts: RowCounts;
  /** Ends the transaction. Idempotent. */
  release(): Promise<void>;
}

export interface DbTools {
  /** Opens the snapshot and counts every table in it. */
  snapshot(): Promise<DbSnapshot>;
  /**
   * `pg_dump --format=custom` of the snapshot, piped through `age -r <recipient>…`. `data` holds
   * only `age` bytes and errors (never ends) if either process fails, so no store completes a
   * broken dump; `done` settles when both have exited.
   */
  dumpEncrypted(snapshotId: string, recipients: readonly string[]): { data: Readable; done: Promise<void> };
  /**
   * Decrypts `encrypted` with `identity` (in memory, on fd 3) and restores it into the scratch
   * database, dropped and created first. Returns the scratch database's row counts.
   */
  restoreScratch(encrypted: Readable, identity: Buffer): Promise<RowCounts>;
  /** Drops the scratch database. Idempotent. */
  dropScratch(): Promise<void>;
}

export const DB_TOOL_FAILURES = ['snapshot', 'dump', 'encrypt', 'decrypt', 'restore', 'count', 'scratch'] as const;
export type DbToolFailure = (typeof DB_TOOL_FAILURES)[number];

export class DbToolError extends Error {
  override readonly name = 'DbToolError';
  constructor(readonly code: DbToolFailure) {
    super(`database tool failed: ${code}`);
  }
}

/** Counts every ordinary table outside the system schemas, as one JSON line (names escape safely). */
export const COUNT_ROWS_SQL = `SELECT 'counts ' || coalesce(json_object_agg(t.name, t.n ORDER BY t.name), '{}'::json)::text FROM (
  SELECT format('%s.%s', n.nspname, c.relname) AS name,
         (xpath('/row/c/text()', query_to_xml(format('SELECT count(*) AS c FROM %I.%I', n.nspname, c.relname), false, true, '')))[1]::text::bigint AS n
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE c.relkind = 'r' AND n.nspname NOT IN ('pg_catalog', 'information_schema') AND n.nspname NOT LIKE 'pg\\_%'
) t;`;

const DB_NAME_RE = /^[a-z_][a-z0-9_]{0,62}$/;
const SNAPSHOT_RE = /^[0-9A-F]+-[0-9A-F]+-[0-9]+$/;

export interface PgCliToolsOptions {
  /** `ServiceConfig.postgres.url`: the login role, the server, the database. */
  url: string;
  /** Default `asf_restore_check`. */
  scratch?: string;
  /** Default: `PATH` lookup in the image. */
  bin?: { psql?: string; pgDump?: string; pgRestore?: string; age?: string; bash?: string };
}

interface Conn {
  conn: string;
  env: NodeJS.ProcessEnv;
}

/** The URL without its password (that goes to `PGPASSWORD`), for database `db` when given. */
export function connOf(url: string, db?: string): Conn {
  const u = new URL(url);
  if (u.protocol !== 'postgresql:' && u.protocol !== 'postgres:') throw new DbToolError('scratch');
  const env: NodeJS.ProcessEnv = { PATH: process.env.PATH ?? '/usr/local/bin:/usr/bin:/bin', LC_ALL: 'C' };
  if (u.password) env.PGPASSWORD = decodeURIComponent(u.password);
  u.password = '';
  u.searchParams.delete('options');
  if (db !== undefined) {
    if (!DB_NAME_RE.test(db)) throw new DbToolError('scratch');
    u.pathname = `/${db}`;
  }
  return { conn: u.toString(), env };
}

function parseCounts(line: string): RowCounts | null {
  if (!line.startsWith('counts ')) return null;
  try {
    const v: unknown = JSON.parse(line.slice('counts '.length));
    if (v === null || typeof v !== 'object' || Array.isArray(v)) return null;
    const out: Record<string, number> = {};
    for (const [k, n] of Object.entries(v)) {
      if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < 0) return null;
      out[k] = n;
    }
    return out;
  } catch {
    return null;
  }
}

/** Resolves with the exit code (or -1 when the child could not start). */
function exited(p: ChildProcess): Promise<number> {
  return new Promise((resolve) => {
    if (p.exitCode !== null) {
      resolve(p.exitCode);
      return;
    }
    p.once('error', () => resolve(-1));
    p.once('close', (code) => resolve(code ?? -1));
  });
}

/** Drains a child's stderr (never shown: it may name tables) and keeps EPIPE from throwing. */
function quiet(p: ChildProcess): void {
  p.stderr?.resume();
  p.stdin?.on('error', () => undefined);
  p.stdout?.on('error', () => undefined);
}

export function pgCliTools(o: PgCliToolsOptions): DbTools {
  const scratch = o.scratch ?? RESTORE_SCRATCH_DB;
  if (!DB_NAME_RE.test(scratch)) throw new DbToolError('scratch');
  const bin = { psql: 'psql', pgDump: 'pg_dump', pgRestore: 'pg_restore', age: 'age', bash: 'bash', ...o.bin };
  const main = connOf(o.url);
  const scratchConn = connOf(o.url, scratch);

  /** Runs SQL through `psql` and returns its stdout lines. */
  async function psql(c: Conn, sql: string, failure: DbToolFailure): Promise<string[]> {
    const p = spawn(bin.psql, ['-X', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=1', '-d', c.conn], {
      env: c.env,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    quiet(p);
    const chunks: Buffer[] = [];
    p.stdout?.on('data', (b: Buffer) => chunks.push(b));
    p.stdin?.end(sql);
    if ((await exited(p)) !== 0) throw new DbToolError(failure);
    return Buffer.concat(chunks).toString('utf8').split('\n');
  }

  async function counts(c: Conn): Promise<RowCounts> {
    const lines = await psql(c, `${COUNT_ROWS_SQL}\n`, 'count');
    for (const l of lines) {
      const r = parseCounts(l);
      if (r) return r;
    }
    throw new DbToolError('count');
  }

  async function dropScratch(): Promise<void> {
    await psql(main, `DROP DATABASE IF EXISTS "${scratch}" WITH (FORCE);\n`, 'scratch');
  }

  return {
    snapshot() {
      return new Promise<DbSnapshot>((resolve, reject) => {
        const p = spawn(bin.psql, ['-X', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=1', '-d', main.conn], {
          env: main.env,
          stdio: ['pipe', 'pipe', 'pipe'],
        });
        quiet(p);
        const done = exited(p);
        let buf = '';
        let id: string | null = null;
        let settled = false;
        const fail = () => {
          if (settled) return;
          settled = true;
          p.kill('SIGTERM');
          reject(new DbToolError('snapshot'));
        };
        void done.then(() => fail());
        p.stdout?.on('data', (b: Buffer) => {
          buf += b.toString('utf8');
          let nl = buf.indexOf('\n');
          while (nl >= 0 && !settled) {
            const line = buf.slice(0, nl);
            buf = buf.slice(nl + 1);
            nl = buf.indexOf('\n');
            if (line.startsWith('snapshot ')) {
              const s = line.slice('snapshot '.length);
              if (!SNAPSHOT_RE.test(s)) return fail();
              id = s;
              continue;
            }
            const c = parseCounts(line);
            if (c === null) continue;
            if (id === null) return fail();
            settled = true;
            let released: Promise<void> | null = null;
            const snapshotId = id;
            resolve({
              id: snapshotId,
              counts: c,
              release() {
                released ??= (async () => {
                  p.stdin?.end('COMMIT;\n');
                  await done;
                })();
                return released;
              },
            });
          }
        });
        p.stdin?.write(
          'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;\n' +
            "SELECT 'snapshot ' || pg_export_snapshot();\n" +
            `${COUNT_ROWS_SQL}\n`,
        );
      });
    },

    dumpEncrypted(snapshotId, recipients) {
      const data = new PassThrough();
      if (!SNAPSHOT_RE.test(snapshotId) || recipients.length === 0) {
        const err = new DbToolError('dump');
        data.destroy(err);
        return { data, done: Promise.reject(err) };
      }
      const dump = spawn(
        bin.pgDump,
        ['--format=custom', '--no-owner', `--snapshot=${snapshotId}`, `--dbname=${main.conn}`],
        { env: main.env, stdio: ['ignore', 'pipe', 'pipe'] },
      );
      const age = spawn(
        bin.age,
        recipients.flatMap((r) => ['-r', r]),
        {
          env: { PATH: main.env.PATH, LC_ALL: 'C' },
          stdio: ['pipe', 'pipe', 'pipe'],
        },
      );
      quiet(dump);
      quiet(age);
      if (dump.stdout && age.stdin) dump.stdout.pipe(age.stdin);
      // `end: false`: the stream ends only once both processes exited 0 (else it errors).
      age.stdout?.pipe(data, { end: false });
      const done = (async () => {
        const [d, a] = await Promise.all([exited(dump), exited(age)]);
        if (d !== 0 || a !== 0) {
          const err = new DbToolError(d !== 0 ? 'dump' : 'encrypt');
          data.destroy(err);
          throw err;
        }
        data.end();
      })();
      done.catch(() => undefined);
      return { data, done };
    },

    async restoreScratch(encrypted, identity) {
      await dropScratch();
      await psql(main, `CREATE DATABASE "${scratch}";\n`, 'scratch');
      // Node's extra stdio is a socket, which `age` cannot open as `/dev/fd/3`; bash's process
      // substitution turns it into a pipe (`/dev/fd/63`). Still no file: the key is only in memory.
      const age = spawn(bin.bash, ['-c', 'exec "$0" -d -i <(exec cat <&3) 3<&-', bin.age], {
        env: { PATH: main.env.PATH, LC_ALL: 'C' },
        stdio: ['pipe', 'pipe', 'pipe', 'pipe'],
      });
      const restore = spawn(
        bin.pgRestore,
        [
          '--no-owner',
          '--no-privileges',
          '--disable-triggers',
          '--exit-on-error',
          '--single-transaction',
          `--dbname=${scratchConn.conn}`,
        ],
        { env: scratchConn.env, stdio: ['pipe', 'ignore', 'pipe'] },
      );
      quiet(age);
      quiet(restore);
      const keyPipe = age.stdio[3] as NodeJS.WritableStream & { on(e: 'error', f: () => void): void };
      keyPipe.on('error', () => undefined);
      keyPipe.end(identity);
      encrypted.on('error', () => age.stdin?.destroy());
      if (age.stdin) encrypted.pipe(age.stdin);
      if (age.stdout && restore.stdin) age.stdout.pipe(restore.stdin);
      const [a, r] = await Promise.all([exited(age), exited(restore)]);
      if (a !== 0) throw new DbToolError('decrypt');
      if (r !== 0) throw new DbToolError('restore');
      return counts(scratchConn);
    },

    dropScratch,
  };
}

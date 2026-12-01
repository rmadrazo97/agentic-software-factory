// inv-82 on the real tools: `psql`, `pg_dump`, `pg_restore` and `age` against a throwaway
// Postgres (`scripts/dev-pg.sh run -- …`; skipped without `DATABASE_URL` or the binaries). The
// dump that reaches the store is `age` to the recipient and holds no clear row; the host's
// recipient cannot read it; the client's identity restores it into the scratch database with the
// counts of the dump's own snapshot; a wrong identity fails as `decrypt`; the scratch is dropped.
import { execFileSync, spawnSync } from 'node:child_process';
import { checkAgeHeader, dumpName } from '@asf/api';
import { FakeDumpStore } from '@asf/seams/fakes';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connOf, pgCliTools } from './db-tools.js';
import { runDump } from './dump.js';
import { runRestoreCheck } from './restore.js';
import { FakeOpsStore, silentLog } from './testing/fake-ops-store.js';

const URL_ = process.env.DATABASE_URL;
// Resolve each tool to the absolute path the shell finds: on some runners Node's own PATH lookup
// misses a binary that `command -v` sees, which failed this suite as `spawnSync age-keygen ENOENT`.
function which(b: string): string | null {
  const r = spawnSync('sh', ['-c', `command -v ${b}`], { encoding: 'utf8' });
  const p = r.status === 0 ? r.stdout.trim() : '';
  return p.startsWith('/') ? p : null;
}
const AGE_KEYGEN = which('age-keygen');
const haveBins = ['psql', 'pg_dump', 'pg_restore', 'age'].every((b) => which(b) !== null) && AGE_KEYGEN !== null;
const DB = `asf_ops_tools_${process.pid}`;
const SCRATCH = `asf_ops_scratch_${process.pid}`;
const CANARY = 'CANARY-ROW-5512-clear-text';

function psql(sql: string, db?: string): string {
  const c = connOf(URL_ as string, db);
  return execFileSync('psql', ['-X', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=1', '-d', c.conn, '-c', sql], {
    env: c.env,
    encoding: 'utf8',
  });
}

function keypair(): { identity: string; recipient: string } {
  const identity = execFileSync(AGE_KEYGEN as string, [], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  const recipient = execFileSync(AGE_KEYGEN as string, ['-y'], { input: identity, encoding: 'utf8' }).trim();
  return { identity, recipient };
}

describe.skipIf(!URL_ || !haveBins)('inv-82 on real pg_dump, pg_restore and age', () => {
  const url = () => {
    const u = new URL(URL_ as string);
    u.pathname = `/${DB}`;
    return u.toString();
  };
  // Made in beforeAll, never at collection: a skipped suite still runs its describe body.
  let client: { identity: string; recipient: string };

  beforeAll(() => {
    client = keypair();
    psql(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`);
    psql(`CREATE DATABASE ${DB}`);
    psql(
      `CREATE TABLE runs (id int PRIMARY KEY, note text);
       INSERT INTO runs SELECT g, '${CANARY}' FROM generate_series(1, 25) g;
       CREATE SCHEMA other;
       CREATE TABLE other."odd name" (v int);
       INSERT INTO other."odd name" VALUES (1), (2);
       CREATE TABLE empty_one (v int);
       -- An insert-blocking trigger, like the log's append-only and one-way ones: the restore
       -- loads data with triggers off.
       CREATE TABLE guarded (v int);
       INSERT INTO guarded VALUES (7);
       CREATE FUNCTION refuse() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'no'; END $$;
       CREATE TRIGGER guarded_refuse BEFORE INSERT ON guarded FOR EACH ROW EXECUTE FUNCTION refuse();`,
      DB,
    );
  });

  afterAll(() => {
    psql(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`);
    psql(`DROP DATABASE IF EXISTS ${SCRATCH} WITH (FORCE)`);
  });

  function env() {
    const now = new Date('2026-12-01T02:30:00Z');
    const store = new FakeOpsStore(() => now);
    const dumpStore = new FakeDumpStore(() => now);
    const tools = pgCliTools({ url: url(), scratch: SCRATCH });
    const deps = {
      dump: { recipients: [client.recipient], at: '02:30' },
      store,
      dumpStore,
      tools,
      now: () => now,
      log: silentLog,
    };
    return { store, dumpStore, tools, deps, now };
  }

  it('dumps the snapshot as age only, counts every table in it, and restores with the identity', async () => {
    const e = env();
    const r = await runDump(e.deps);
    expect(r).toEqual({ status: 'done', name: dumpName(e.now), tables: 4 });
    const bytes = e.dumpStore.received[0] as Buffer;
    expect(checkAgeHeader(bytes).ok).toBe(true);
    expect(bytes.includes(Buffer.from(CANARY))).toBe(false);
    expect(bytes.includes(Buffer.from('PGDMP'))).toBe(false);
    expect(e.store.state.lastDumpCounts).toEqual({
      'other.odd name': 2,
      'public.empty_one': 0,
      'public.guarded': 1,
      'public.runs': 25,
    });

    // Rows written after the dump change nothing: the counts are the snapshot's.
    psql('INSERT INTO runs VALUES (1000, null)', DB);
    const ok = await runRestoreCheck(e.deps, Buffer.from(client.identity));
    expect(ok).toEqual({ ok: true, dump: dumpName(e.now), tables: 4, mismatched: 0, failure: null });
    expect(psql(`SELECT count(*) FROM pg_database WHERE datname = '${SCRATCH}'`).trim()).toBe('0');

    // The host's recipient is not an identity; another identity cannot decrypt.
    const host = await runRestoreCheck(e.deps, Buffer.from(`${client.recipient}\n`));
    expect(host.failure).toBe('identity');
    const stranger = await runRestoreCheck(e.deps, Buffer.from(keypair().identity));
    expect(stranger).toMatchObject({ ok: false, failure: 'decrypt' });
    const decrypt = spawnSync('age', ['-d', '-i', '/dev/stdin'], { input: Buffer.concat([bytes]) });
    expect(decrypt.status).not.toBe(0);

    // Counts that differ from the restore's: `counts`, with how many tables, never which.
    e.store.state.lastDumpCounts = { ...e.store.state.lastDumpCounts, 'public.runs': 24 };
    expect(await runRestoreCheck(e.deps, Buffer.from(client.identity))).toMatchObject({
      ok: false,
      failure: 'counts',
      mismatched: 1,
    });
    expect(JSON.stringify(e.store.log)).not.toMatch(/AGE-SECRET-KEY|runs|odd name/);
    expect(psql(`SELECT count(*) FROM pg_database WHERE datname = '${SCRATCH}'`).trim()).toBe('0');
  }, 60_000);

  it('a dump whose pg_dump fails stores nothing (the stream errors, never ends)', async () => {
    const e = env();
    const tools = pgCliTools({ url: url(), scratch: SCRATCH, bin: { pgDump: 'false' } });
    expect(await runDump({ ...e.deps, tools })).toEqual({ status: 'failed', reason: 'dump' });
    expect(e.dumpStore.objects.size).toBe(0);
  }, 30_000);
});

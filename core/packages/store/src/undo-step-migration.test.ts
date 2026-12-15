// V1 plan, item 7 (U2) acceptance for migrations/20261213000003000_undo_step.sql: it sorts after every
// earlier migration and lets a run have an `undo` step, keeping every step kind there was. The
// backstop of the sandbox slots is as before: two running steps in one slot are refused, whatever
// their kinds, an undo included. A database that holds steps keeps them as they are. The store starts, ends and gives up an undo step as any other. The
// file checks need no database; the rest needs Postgres (DATABASE_URL, or
// `scripts/dev-pg.sh run -- pnpm --filter @asf/store test`).
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { RUN_STEP_KINDS, type RunStepKind, type Store } from '@asf/api';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openStore } from './store.js';
import { baseUrl, createItem, freshDatabase, queuedRun, type TestDb, urlFor, withAdmin } from './testing/db.js';

const migrationsDir = fileURLToPath(new URL('../migrations', import.meta.url));
const MIGRATION = '20261213000003000_undo_step.sql';
/** The last migration that set the kind check before this one. */
const BEFORE = '20261208000000005_ask.sql';
const read = (file: string) => readFileSync(`${migrationsDir}/${file}`, 'utf8');
const kindsOf = (file: string) =>
  /run_steps_kind_check\s+CHECK \(kind IN \(([^)]*)\)/
    .exec(read(file))?.[1]
    ?.match(/'[^']+'/g)
    ?.map((w) => w.slice(1, -1));

describe('undo step migration file', () => {
  it('sorts after every earlier migration; only what an undo keeps, the step report and plan-ofs WP6b’s format follow it', () => {
    const files = readdirSync(migrationsDir)
      .filter((f) => f.endsWith('.sql'))
      .sort((a, b) => a.localeCompare(b));
    expect(files.slice(files.indexOf(MIGRATION))).toEqual([
      MIGRATION,
      '20261213000004000_undo_kept.sql',
      '20261213000005000_step_report.sql',
      '20261214000000000_ofs_format.sql',
      '20261215070000000_emergency_pause.sql',
    ]);
  });

  it('adds `undo` to the step kinds there were, and nothing else', () => {
    expect(kindsOf(BEFORE)).toHaveLength(8);
    expect(kindsOf(MIGRATION)).toEqual([...(kindsOf(BEFORE) ?? []), 'undo']);
    expect(RUN_STEP_KINDS).toEqual(expect.arrayContaining(kindsOf(MIGRATION) ?? []));
  });

  it('is forward only and writes no row', () => {
    expect(read(MIGRATION).startsWith('-- Up Migration\n')).toBe(true);
    const sql = read(MIGRATION).replace(/--[^\n]*/g, '');
    expect(sql).not.toMatch(/down migration|insert\s|update\s|delete\s/i);
  });
});

describe.skipIf(!baseUrl)('undo step migration', () => {
  let db: TestDb;
  let s: Store;

  beforeAll(async () => {
    db = await freshDatabase('undo_step');
    s = await db.store();
  }, 60_000);

  afterAll(async () => {
    await db?.drop();
  });

  /** A running step written as SQL, in slot 1 (the default); `run` null: a step with no run. */
  const insertStep = (kind: string, item: string, run: string | null) =>
    withAdmin(db.url, (c) =>
      c.query(
        `INSERT INTO run_steps (run_id, work_item_id, seq, kind)
         VALUES ($1, $2, (SELECT coalesce(max(seq), 0) + 1 FROM run_steps WHERE work_item_id = $2), $3)`,
        [run, item, kind],
      ),
    );
  const endAll = () =>
    withAdmin(db.url, (c) =>
      c.query(`UPDATE run_steps SET state = 'ok', ended_at = now() WHERE state = 'running' RETURNING kind`),
    );

  const slotTaken = { code: '23505', constraint: 'run_steps_one_running_per_slot' };

  it('a run may have an undo step', async () => {
    const { item, run } = await queuedRun(s);
    await insertStep('undo', item.id, run.id);
    expect((await endAll()).rows).toEqual([{ kind: 'undo' }]);
  });

  it('no step of any kind starts in the slot of a running undo, a second undo of its run included', async () => {
    const [a, b] = [await queuedRun(s), await queuedRun(s)];
    await insertStep('undo', a.item.id, a.run.id);
    await expect(insertStep('undo', a.item.id, a.run.id)).rejects.toMatchObject(slotTaken);
    for (const kind of ['build', 'fix', 'verify', 'spec', 'onboard', 'scan', 'ask', 'undo']) {
      await expect(insertStep(kind, b.item.id, b.run.id), kind).rejects.toMatchObject(slotTaken);
    }
    await expect(insertStep('triage', b.item.id, null)).rejects.toMatchObject(slotTaken);
    await endAll();
  });

  it('an undo does not start in the slot of another running step', async () => {
    const [a, b] = [await queuedRun(s), await queuedRun(s)];
    await insertStep('build', a.item.id, a.run.id);
    await expect(insertStep('undo', b.item.id, b.run.id)).rejects.toMatchObject(slotTaken);
    await endAll();
  });

  const start = (kind: RunStepKind, q: Awaited<ReturnType<typeof queuedRun>>, mcpTokenHash: string | null = null) =>
    s.startStep({ runId: q.run.id, workItemId: q.item.id, kind, mcpTokenHash, actor: 'service' });
  const stepLog = async (item: string) =>
    (await s.listLog({ workItemId: item })).filter((e) => e.event.startsWith('step.')).map((e) => [e.event, e.data]);

  it('the store starts and ends an undo step, and logs both', async () => {
    const q = await queuedRun(s);
    const step = await start('undo', q);
    expect(step).toMatchObject({ kind: 'undo', state: 'running', slot: 1, mcpTokenHash: null });
    expect(await s.getRunningSteps()).toMatchObject([{ id: step.id, kind: 'undo' }]);
    const end = { exitCode: null, timedOut: false, turns: null, reportedCostUsd: null, permissionDenials: 0 };
    const ended = await s.finishStep(step.id, { ...end, state: 'ok', errorCode: null, wallMs: 40 }, 'service');
    expect(ended).toMatchObject({ kind: 'undo', state: 'ok' });
    expect((await s.getRun(q.run.id))?.wallMs).toBe(40);
    expect(await stepLog(q.item.id)).toEqual([
      ['step.started', { kind: 'undo', seq: step.seq }],
      ['step.ended', expect.objectContaining({ kind: 'undo', state: 'ok', wallMs: 40 })],
    ]);
  });

  it('an undo step whose service is gone is ended, which frees its slot', async () => {
    const [a, b] = [await queuedRun(s), await queuedRun(s)];
    const lost = await start('undo', a);
    await expect(start('build', b)).rejects.toMatchObject({
      name: 'StoreConflictError',
      code: 'unique',
      message: expect.stringContaining(slotTaken.constraint),
    });
    expect(await s.failOrphanStep(lost.id, 'service')).toMatchObject({ kind: 'undo', state: 'failed' });
    expect((await stepLog(a.item.id)).at(-1)).toEqual([
      'step.ended',
      expect.objectContaining({ kind: 'undo', state: 'failed' }),
    ]);
    expect((await start('build', b)).state).toBe('running');
    await endAll();
  });

  it('the store refuses an undo step with no run, with no request or with a run token', async () => {
    const q = await queuedRun(s);
    const undo = {
      runId: q.run.id,
      workItemId: q.item.id,
      kind: 'undo',
      mcpTokenHash: null,
      actor: 'service',
    } as const;
    for (const bad of [{ runId: null }, { workItemId: null }, { mcpTokenHash: 'f'.repeat(64) }]) {
      await expect(s.startStep({ ...undo, ...bad }), JSON.stringify(bad)).rejects.toMatchObject({
        name: 'StoreInputError',
      });
    }
    expect(await s.getRunningSteps()).toEqual([]);
  });

  it('an undo with no run and an unknown kind are refused', async () => {
    const { item, run } = await queuedRun(s);
    await expect(insertStep('undo', (await createItem(s)).id, null)).rejects.toMatchObject({
      code: '23514',
      constraint: 'run_steps_runless',
    });
    await expect(insertStep('redo', item.id, run.id)).rejects.toMatchObject({
      code: '23514',
      constraint: 'run_steps_kind_check',
    });
  });
});

describe.skipIf(!baseUrl)('undo step migration on a database that holds steps', () => {
  const name = `asf_undo_up_${randomBytes(5).toString('hex')}`;
  const migrate = (count: number) =>
    promisify(execFile)(
      process.execPath,
      [
        fileURLToPath(new URL('../node_modules/node-pg-migrate/bin/node-pg-migrate.js', import.meta.url)),
        ...['up', String(count), '--migrations-dir', 'migrations', '--database-url-var', 'DATABASE_URL'],
      ],
      { cwd: fileURLToPath(new URL('..', import.meta.url)), env: { ...process.env, DATABASE_URL: urlFor(name) } },
    );
  let s: Store | undefined;

  beforeAll(async () => {
    await withAdmin(urlFor('postgres'), (c) => c.query(`CREATE DATABASE ${name}`));
    const files = readdirSync(migrationsDir).filter((f) => f.endsWith('.sql'));
    await migrate(files.sort((a, b) => a.localeCompare(b)).indexOf(MIGRATION));
    s = await openStore({ databaseUrl: urlFor(name), poolMax: 2 });
  }, 120_000);

  afterAll(async () => {
    await s?.close();
    await withAdmin(urlFor('postgres'), (c) => c.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`));
  });

  it('keeps every step, ended or running, and takes an undo only after it', async () => {
    const { item, run } = await queuedRun(s as Store);
    await withAdmin(urlFor(name), async (c) => {
      const insert = (kind: string, seq: number, state: string) =>
        c.query(
          `INSERT INTO run_steps (run_id, work_item_id, seq, kind, state, ended_at)
           VALUES ($1, $2, $3, $4, $5, CASE WHEN $5 = 'running' THEN NULL ELSE now() END)`,
          [kind === 'triage' ? null : run.id, item.id, seq, kind, state],
        );
      const rows = async () => (await c.query('SELECT * FROM run_steps ORDER BY seq')).rows;
      const kinds = kindsOf(BEFORE) ?? [];
      for (const [i, kind] of kinds.entries()) await insert(kind, i + 1, i % 2 === 0 ? 'ok' : 'failed');
      await insert('build', 9, 'running');
      const before = await rows();
      expect(before.map((r) => r.kind)).toEqual([...kinds, 'build']);
      await expect(insert('undo', 10, 'ok')).rejects.toMatchObject({ constraint: 'run_steps_kind_check' });

      await migrate(1);
      const last = await c.query('SELECT name FROM pgmigrations ORDER BY id DESC LIMIT 1');
      expect(`${last.rows[0]?.name}.sql`).toBe(MIGRATION);
      expect(await rows()).toEqual(before);
      // The step that runs still holds its slot.
      await expect(insert('undo', 10, 'running')).rejects.toMatchObject({
        constraint: 'run_steps_one_running_per_slot',
      });
      await c.query(`UPDATE run_steps SET state = 'ok', ended_at = now() WHERE state = 'running'`);
      await insert('undo', 10, 'running');
      expect((await rows()).at(-1)).toMatchObject({ kind: 'undo', state: 'running' });
    });
  }, 60_000);
});

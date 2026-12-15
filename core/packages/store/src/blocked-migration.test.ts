// GH-143 acceptance for migrations/20261213000002000_blocked.sql (spec GH-121/3): it sorts after every
// earlier migration, widens runs_wait_kind_check and run_text_kind_check by one value each while
// keeping every existing value, and `blockRun` parks a running run `waiting (blocked)` with its
// masked reason in one `blocker` text row and a `run.blocked` log row that holds no text. The file
// checks need no database; the rest needs Postgres (DATABASE_URL, or
// `scripts/dev-pg.sh run -- pnpm --filter @asf/store test`).
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { RUN_TEXT_KINDS, type Store, StoreConflictError, WAIT_KINDS } from '@asf/api';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { StoreInputError } from './errors.js';
import { baseUrl, DAY, freshDatabase, queuedRun, type TestDb, withAdmin } from './testing/db.js';

const migrationsDir = fileURLToPath(new URL('../migrations', import.meta.url));
const MIGRATION = '20261213000002000_blocked.sql';
const quoted = (list: string | undefined) => list?.match(/'[^']+'/g)?.map((w) => w.slice(1, -1));

describe('GH-143 blocked migration file', () => {
  const text = readFileSync(`${migrationsDir}/${MIGRATION}`, 'utf8');

  it('sorts after every earlier migration; only the undo’s two, the step report and plan-ofs WP6b’s format follow it', () => {
    const files = readdirSync(migrationsDir).filter((f) => f.endsWith('.sql'));
    expect(files).toContain(MIGRATION);
    expect(
      files
        .filter(
          (f) => f !== MIGRATION && !/_(undo_step|undo_kept|step_report|ofs_format|emergency_pause)\.sql$/.test(f),
        )
        .every((f) => f.localeCompare(MIGRATION) < 0),
    ).toBe(true);
  });

  it('names exactly the api’s wait kinds and text kinds, every earlier value kept', () => {
    const waits = quoted(/runs_wait_kind_check CHECK \(wait_kind IN \(([^)]*)\)/.exec(text)?.[1]);
    expect(waits).toEqual([...WAIT_KINDS]);
    expect(waits).toEqual(['ci', 'review', 'answer', 'accept', 'level', 'blocked']);
    // Two branches: the api's list, and the same list after `request` for a database that has not run
    // `20261207000000002_request_text_out` (whose check still allows `request`). Nothing else.
    const lists = [...text.matchAll(/run_text_kind_check\s+CHECK \(kind IN \(([^)]*)\)/g)].map((m) => quoted(m[1]));
    expect(lists).toHaveLength(2);
    const kinds = lists.find((l) => !l?.includes('request'));
    expect(kinds).toEqual([...RUN_TEXT_KINDS]);
    expect(kinds).toEqual([
      'brief',
      'report',
      'review_brief',
      'review_text',
      'question',
      'answer',
      'onboard_report',
      'raised',
      'blocker',
    ]);
    expect(lists.find((l) => l?.includes('request'))).toEqual(['request', ...RUN_TEXT_KINDS]);
    // `request` is kept only where the current check already allows it.
    expect(text).toMatch(/pg_get_constraintdef\(oid\) LIKE '%''request''%' INTO keeps_request/);
    expect(text).toMatch(/IF keeps_request IS NULL THEN\s+RAISE EXCEPTION/);
  });

  it('is forward only and writes no row', () => {
    expect(text.startsWith('-- Up Migration\n')).toBe(true);
    const sql = text.replace(/--[^\n]*/g, '');
    expect(sql).not.toMatch(/down migration/i);
    expect(sql).not.toMatch(/\b(INSERT\s+INTO|UPDATE\s+\w+\s+SET|DELETE\s+FROM|TRUNCATE|COPY)\b/i);
    // The one DO block only drops and re-adds the text kind check.
    const blocks = [...sql.matchAll(/DO \$\$([\s\S]*?)\$\$;/g)].map((m) => m[1] ?? '');
    expect(blocks).toHaveLength(1);
    const altered = [...(blocks[0] ?? '').matchAll(/ALTER TABLE (\w+) (DROP|ADD) CONSTRAINT (\w+)/g)].map((m) =>
      m.slice(1).join(' '),
    );
    expect(altered).toEqual([
      'run_text DROP run_text_kind_check',
      'run_text ADD run_text_kind_check',
      'run_text ADD run_text_kind_check',
    ]);
    // Every other statement is an ALTER TABLE (`ON DELETE SET NULL` is the new column's reference rule).
    const statements = sql
      .replace(/DO \$\$[\s\S]*?\$\$;/g, '')
      .split(';')
      .map((x) => x.trim())
      .filter(Boolean);
    expect(statements.length).toBe(3);
    for (const st of statements) expect(st).toMatch(/^ALTER TABLE runs /);
  });
});

describe.skipIf(!baseUrl)('GH-143 blocked runs', () => {
  let db: TestDb;
  let s: Store;

  beforeAll(async () => {
    db = await freshDatabase('blocked');
    s = await db.store();
  }, 60_000);

  afterAll(async () => {
    await db?.drop();
  });

  async function runningRun() {
    const r = await queuedRun(s, 'my-app');
    const run = await s.moveRun(r.run.id, {
      from: 'queued',
      to: 'running',
      actor: 'service',
      item: { from: 'queued', to: 'running' },
    });
    // The step that reported the blocker has ended (one step, one sandbox lifetime).
    const step = await s.startStep({
      runId: run.id,
      workItemId: r.item.id,
      kind: 'build',
      mcpTokenHash: null,
      actor: 'service',
    });
    await s.finishStep(
      step.id,
      {
        state: 'ok',
        exitCode: 0,
        timedOut: false,
        turns: 1,
        reportedCostUsd: null,
        permissionDenials: 0,
        errorCode: null,
        wallMs: 1000,
      },
      'service',
    );
    return { item: r.item, run, stepId: step.id };
  }

  it('parks a running run waiting (blocked), the reason in one blocker text row, no text in the log', async () => {
    const { item, run, stepId } = await runningRun();
    const expiresAt = new Date(Date.now() + 14 * DAY);
    const parked = await s.blockRun({
      runId: run.id,
      stepId,
      step: 'build',
      kind: 'missing-access',
      maskedReason: 'no access to the deploy key',
      expiresAt,
      actor: 'service',
    });
    expect(parked).toMatchObject({ state: 'waiting', waitKind: 'blocked' });
    expect(parked.expiresAt?.getTime()).toBe(expiresAt.getTime());
    expect(parked.blockerTextId).toEqual(expect.any(String));
    expect(await s.getText(parked.blockerTextId as string)).toBe('no access to the deploy key');
    // The item is not moved.
    expect((await s.getWorkItem(item.id))?.state).toBe('running');
    const rows = await s.listLog({ runId: run.id });
    const blocked = rows.filter((e) => e.event === 'run.blocked');
    expect(blocked.map((e) => e.data)).toEqual([{ step: 'build', kind: 'missing-access' }]);
    expect(JSON.stringify(rows)).not.toContain('deploy key');
    await withAdmin(db.url, async (c) => {
      const t = await c.query(`SELECT kind FROM run_text WHERE id = $1`, [parked.blockerTextId]);
      expect(t.rows).toEqual([{ kind: 'blocker' }]);
    });
  });

  it('refuses a run that is not running, and a reason over 300 characters, writing nothing', async () => {
    const { run, stepId } = await runningRun();
    const base = { runId: run.id, stepId, step: 'fix' as const, kind: 'other' as const, actor: 'service' as const };
    await expect(
      s.blockRun({ ...base, maskedReason: 'x'.repeat(301), expiresAt: new Date(Date.now() + DAY) }),
    ).rejects.toBeInstanceOf(StoreInputError);
    await s.moveRun(run.id, { from: 'running', to: 'cancelled', reason: 'killed', actor: 'service' });
    await expect(
      s.blockRun({ ...base, maskedReason: 'late', expiresAt: new Date(Date.now() + DAY) }),
    ).rejects.toBeInstanceOf(StoreConflictError);
    expect((await s.listLog({ runId: run.id })).some((e) => e.event === 'run.blocked')).toBe(false);
    expect((await s.getRun(run.id))?.blockerTextId ?? null).toBeNull();
  });

  it('an unknown wait kind or text kind is still refused by the database', async () => {
    const { run } = await runningRun();
    await withAdmin(db.url, async (c) => {
      await expect(
        c.query(`UPDATE runs SET state = 'waiting', wait_kind = 'nothing', expires_at = now() WHERE id = $1`, [run.id]),
      ).rejects.toMatchObject({ code: '23514' });
      await expect(
        c.query(`INSERT INTO run_text (kind, body, expires_at) VALUES ('nothing', 'x', now() + interval '1 day')`),
      ).rejects.toMatchObject({ code: '23514' });
    });
  });
});

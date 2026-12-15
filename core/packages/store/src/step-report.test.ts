// migrations/20261213000005000_step_report.sql and the two methods over it: a step's masked report is
// one `report` text row the step points to, stored with the pointer or not at all, read back in step
// order, and gone with the other run text while the step stays. The file checks need no database; the
// rest needs Postgres (DATABASE_URL, or `scripts/dev-pg.sh run -- pnpm --filter @asf/store test`).
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { RunStepKind, Store } from '@asf/api';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { baseUrl, DAY, freshDatabase, queuedRun, type TestDb, withAdmin } from './testing/db.js';

const migrationsDir = fileURLToPath(new URL('../migrations', import.meta.url));
const MIGRATION = '20261213000005000_step_report.sql';
const NOBODY = '00000000-0000-4000-8000-000000000000';

describe('step report migration file', () => {
  it('sorts after every earlier one (only plan-ofs WP6b’s format follows), is forward only, adds one column and its index', () => {
    const files = readdirSync(migrationsDir)
      .filter((f) => f.endsWith('.sql'))
      .sort((a, b) => a.localeCompare(b));
    expect(files.slice(files.indexOf(MIGRATION) + 1)).toEqual([
      '20261214000000000_ofs_format.sql',
      '20261215070000000_emergency_pause.sql',
    ]);
    const text = readFileSync(`${migrationsDir}/${MIGRATION}`, 'utf8');
    expect(text.startsWith('-- Up Migration\n')).toBe(true);
    expect(
      text
        .replace(/--[^\n]*/g, '')
        .trim()
        .split(/\n+/),
    ).toEqual([
      'ALTER TABLE run_steps ADD COLUMN report_text_id uuid REFERENCES run_text (id) ON DELETE SET NULL;',
      'CREATE INDEX run_steps_report_text ON run_steps (report_text_id) WHERE report_text_id IS NOT NULL;',
    ]);
  });
});

describe.skipIf(!baseUrl)('step reports', () => {
  let db: TestDb;
  let s: Store;

  beforeAll(async () => {
    db = await freshDatabase('step_report');
    s = await db.store();
  }, 60_000);

  afterAll(async () => {
    await db?.drop();
  });

  const soon = () => new Date(Date.now() + 30 * DAY);
  const admin = async (sql: string, params: unknown[] = []) =>
    (await withAdmin(db.url, (c) => c.query(sql, params))).rows;
  const texts = async () => (await admin('SELECT count(*)::int AS n FROM run_text'))[0]?.n;

  /** An ended step of the run. */
  async function endedStep(q: Awaited<ReturnType<typeof queuedRun>>, kind: RunStepKind): Promise<string> {
    const step = await s.startStep({
      runId: q.run.id,
      workItemId: q.item.id,
      kind,
      mcpTokenHash: null,
      actor: 'service',
    });
    const end = { exitCode: 0, timedOut: false, turns: 1, reportedCostUsd: null, permissionDenials: 0 };
    await s.finishStep(step.id, { ...end, state: 'ok', errorCode: null, wallMs: 10 }, 'service');
    return step.id;
  }

  it('reads the reports of one run in step order, whatever order they were stored in', async () => {
    const [a, b] = [await queuedRun(s), await queuedRun(s)];
    const build = await endedStep(a, 'build');
    const silent = await endedStep(a, 'verify');
    const fix = await endedStep(a, 'fix');
    const other = await endedStep(b, 'build');
    const logBefore = await s.listLog({ workItemId: a.item.id });
    await s.setStepReport({ runId: a.run.id, stepId: fix, maskedReport: 'the fix', expiresAt: soon() });
    await s.setStepReport({ runId: a.run.id, stepId: build, maskedReport: 'the build', expiresAt: soon() });
    await s.setStepReport({ runId: b.run.id, stepId: other, maskedReport: 'another run', expiresAt: soon() });

    const steps = await s.listSteps({ runId: a.run.id });
    const seq = (id: string) => steps.find((x) => x.id === id)?.seq;
    expect(await s.listStepReports(a.run.id)).toEqual([
      { stepId: build, seq: seq(build), kind: 'build', body: 'the build' },
      { stepId: fix, seq: seq(fix), kind: 'fix', body: 'the fix' },
    ]);
    const pointer = (await s.getStep(build))?.reportTextId;
    expect(await s.getText(pointer as string)).toBe('the build');
    expect(await admin('SELECT kind FROM run_text WHERE id = $1', [pointer])).toEqual([{ kind: 'report' }]);
    // A step with no report reads as before, and the log says nothing of one.
    expect(await s.getStep(silent)).not.toHaveProperty('reportTextId');
    expect(await s.listLog({ workItemId: a.item.id })).toEqual(logBefore);
    expect(await s.listStepReports(NOBODY)).toEqual([]);
    expect(await s.listStepReports('not-a-uuid')).toEqual([]);
  });

  it('stored again, the newer report counts', async () => {
    const q = await queuedRun(s);
    const build = await endedStep(q, 'build');
    for (const maskedReport of ['first', 'second']) {
      await s.setStepReport({ runId: q.run.id, stepId: build, maskedReport, expiresAt: soon() });
    }
    expect((await s.listStepReports(q.run.id)).map((r) => r.body)).toEqual(['second']);
  });

  it('refuses a step that is not the run’s, and leaves no text behind', async () => {
    const [a, b] = [await queuedRun(s), await queuedRun(s)];
    const step = await endedStep(a, 'build');
    const before = await texts();
    for (const [runId, stepId] of [
      [b.run.id, step],
      [a.run.id, NOBODY],
      [a.run.id, 'not-a-uuid'],
    ] as const) {
      await expect(s.setStepReport({ runId, stepId, maskedReport: 'stray', expiresAt: soon() })).rejects.toMatchObject({
        name: 'StoreConflictError',
        code: 'not-found',
      });
    }
    expect(await texts()).toBe(before);
    expect(await s.listStepReports(a.run.id)).toEqual([]);
  });

  it('an expired report is not read, and the sweep takes the text and leaves the step', async () => {
    const q = await queuedRun(s);
    const [build, fix, last] = [await endedStep(q, 'build'), await endedStep(q, 'fix'), await endedStep(q, 'fix')];
    // Past its expiry; kept too long by its caller (the 30-day backstop); still young.
    await s.setStepReport({
      runId: q.run.id,
      stepId: build,
      maskedReport: 'expired',
      expiresAt: new Date(Date.now() - 1000),
    });
    await s.setStepReport({
      runId: q.run.id,
      stepId: fix,
      maskedReport: 'too old',
      expiresAt: new Date(Date.now() + 90 * DAY),
    });
    await s.setStepReport({ runId: q.run.id, stepId: last, maskedReport: 'young', expiresAt: soon() });
    await admin(
      `UPDATE run_text SET created_at = now() - interval '31 days'
       WHERE id = (SELECT report_text_id FROM run_steps WHERE id = $1)`,
      [fix],
    );
    // Before the sweep the pointer is still there, and the expired text is not handed out.
    expect((await s.getStep(build))?.reportTextId).toEqual(expect.any(String));
    expect((await s.listStepReports(q.run.id)).map((r) => r.body)).toEqual(['too old', 'young']);

    expect(await s.deleteExpiredTexts(new Date())).toBe(2);
    expect((await s.listStepReports(q.run.id)).map((r) => r.body)).toEqual(['young']);
    expect(await admin(`SELECT 1 FROM run_text WHERE body IN ('expired', 'too old')`)).toEqual([]);
    const steps = await s.listSteps({ runId: q.run.id });
    expect(steps.map((x) => x.id)).toEqual([build, fix, last]);
    expect(steps.map((x) => typeof x.reportTextId)).toEqual(['undefined', 'undefined', 'string']);
  });
});

// `listAppStepReports`, the context browser's short memory: one app's unexpired build and fix reports,
// newest first, with the run's key and the text's dates. Another app's are never read, and no new index
// is needed: the plan starts from the partial `run_steps_report_text` index. Needs Postgres
// (DATABASE_URL, or `scripts/dev-pg.sh run -- pnpm --filter @asf/store test`).
import type { RunStepKind, Store } from '@asf/api';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { baseUrl, DAY, freshDatabase, queuedRun, type TestDb, withAdmin } from './testing/db.js';

describe.skipIf(!baseUrl)('an app’s step reports', () => {
  let db: TestDb;
  let s: Store;

  beforeAll(async () => {
    db = await freshDatabase('app_step_reports');
    s = await db.store();
  }, 60_000);

  afterAll(async () => {
    await db?.drop();
  });

  const soon = () => new Date(Date.now() + 30 * DAY);
  const admin = async (sql: string, params: unknown[] = []) =>
    (await withAdmin(db.url, (c) => c.query(sql, params))).rows;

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

  /** Sets a report's `created_at`, minutes ago, so the order is the test's. */
  const age = (stepId: string, minutes: number) =>
    admin(
      `UPDATE run_text SET created_at = now() - ($2::int * interval '1 minute')
       WHERE id = (SELECT report_text_id FROM run_steps WHERE id = $1)`,
      [stepId, minutes],
    );

  it('reads only the app’s unexpired reports, newest first, with key, run and dates', async () => {
    const a = await queuedRun(s, 'shop');
    const b = await queuedRun(s, 'shop');
    const other = await queuedRun(s, 'blog');
    const build = await endedStep(a, 'build');
    const fix = await endedStep(a, 'fix');
    await endedStep(a, 'verify'); // no report
    const later = await endedStep(b, 'build');
    const gone = await endedStep(b, 'fix');
    const theirs = await endedStep(other, 'build');
    const expiresAt = soon();
    await s.setStepReport({ runId: a.run.id, stepId: build, maskedReport: 'a build', expiresAt });
    await s.setStepReport({ runId: a.run.id, stepId: fix, maskedReport: 'a fix', expiresAt });
    await s.setStepReport({ runId: b.run.id, stepId: later, maskedReport: 'b build', expiresAt });
    await s.setStepReport({
      runId: b.run.id,
      stepId: gone,
      maskedReport: 'expired',
      expiresAt: new Date(Date.now() - 1000),
    });
    await s.setStepReport({ runId: other.run.id, stepId: theirs, maskedReport: 'blog build', expiresAt });
    await age(build, 30);
    await age(fix, 20);
    await age(later, 10);
    await age(theirs, 1);

    const got = await s.listAppStepReports('shop', { limit: 200 });
    expect(got.map((r) => r.body)).toEqual(['b build', 'a fix', 'a build']);
    const first = got[0];
    expect(first).toMatchObject({ runId: b.run.id, key: b.item.key, stepId: later, kind: 'build', seq: 1 });
    expect(first?.createdAt).toBeInstanceOf(Date);
    expect(first?.expiresAt.getTime()).toBe(expiresAt.getTime());
    expect(Object.keys(first ?? {}).sort()).toEqual(
      ['body', 'createdAt', 'expiresAt', 'key', 'kind', 'runId', 'seq', 'stepId'].sort(),
    );
    expect((await s.listAppStepReports('blog', { limit: 200 })).map((r) => r.body)).toEqual(['blog build']);
    expect(await s.listAppStepReports('nobody', { limit: 200 })).toEqual([]);
  });

  it('keeps to the limit, newest first', async () => {
    const q = await queuedRun(s, 'cap');
    const ids: string[] = [];
    for (let i = 0; i < 3; i++) {
      const id = await endedStep(q, 'fix');
      await s.setStepReport({ runId: q.run.id, stepId: id, maskedReport: `fix ${i}`, expiresAt: soon() });
      await age(id, 10 - i);
      ids.push(id);
    }
    expect((await s.listAppStepReports('cap', { limit: 2 })).map((r) => r.body)).toEqual(['fix 2', 'fix 1']);
    expect((await s.listAppStepReports('cap', { limit: 0 })).map((r) => r.body)).toEqual(['fix 2']);
  });

  it('needs no new index: with many steps and few reports the plan starts from the report pointer', async () => {
    // Many steps without a report, a few with one, then fresh statistics.
    await admin(
      `INSERT INTO run_steps (run_id, work_item_id, seq, kind, state, started_at, ended_at)
       SELECT r.id, r.work_item_id, 100 + g, 'verify', 'ok', now(), now()
       FROM runs r CROSS JOIN generate_series(1, 4000) g
       WHERE r.app = 'shop'`,
    );
    await admin('ANALYZE run_steps');
    await admin('ANALYZE run_text');
    await admin('ANALYZE runs');
    await admin('ANALYZE work_items');
    const plan = (
      await admin(
        `EXPLAIN SELECT s.id, s.seq, s.kind, t.body, s.run_id, w.key, t.created_at, t.expires_at
         FROM run_steps s
         JOIN run_text t ON t.id = s.report_text_id AND t.expires_at > now()
         JOIN runs r ON r.id = s.run_id AND r.app = $1
         JOIN work_items w ON w.id = r.work_item_id
         WHERE s.report_text_id IS NOT NULL
         ORDER BY t.created_at DESC, s.seq DESC, s.id
         LIMIT $2`,
        ['shop', 200],
      )
    )
      .map((r: Record<string, string>) => r['QUERY PLAN'])
      .join('\n');
    expect(plan).toMatch(/run_steps_report_text/);
    expect(plan).not.toMatch(/Seq Scan on run_steps/);
  });
});

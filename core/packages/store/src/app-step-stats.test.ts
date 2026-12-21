// `appStepStats`, the pipeline screen's stats: one app's steps grouped by kind, run or no run, and the
// run's agent only where it tells a stage apart (an event run's `core:sre`, a scan's agent). The
// window's steps and the running ones; another app's and replay runs' never; a step with no run
// (triage, a session review) through its item's app. Needs Postgres (DATABASE_URL, or
// `scripts/dev-pg.sh run -- pnpm --filter @asf/store test`).
import type { AppStepStatsGroup, Store } from '@asf/api';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { baseUrl, DAY, freshDatabase, queuedRun, SHA, type TestDb, withAdmin } from './testing/db.js';

describe.skipIf(!baseUrl)('an app’s step stats', () => {
  let db: TestDb;
  let s: Store;

  beforeAll(async () => {
    db = await freshDatabase('app_step_stats');
    s = await db.store();
  }, 60_000);

  afterAll(async () => {
    await db?.drop();
  });

  const admin = async (sql: string, params: unknown[] = []) =>
    (await withAdmin(db.url, (c) => c.query(sql, params))).rows;

  let seq = 100;
  /** A step row `daysAgo` old that lasted `ms` (null: still running, in `slot`). */
  async function step(
    o: { runId: string | null; itemId: string; kind: string; state: string; daysAgo: number; ms: number | null },
    slot = 1,
  ) {
    seq += 1;
    await admin(
      `INSERT INTO run_steps (run_id, work_item_id, seq, kind, state, started_at, ended_at, commit_sha, slot)
       VALUES ($1, $2, $3, $4, $5, now() - ($6::float * interval '1 day'),
               CASE WHEN $7::float IS NULL THEN NULL
                    ELSE now() - ($6::float * interval '1 day') + ($7::float * interval '1 millisecond') END,
               $8, $9)`,
      [o.runId, o.itemId, seq, o.kind, o.state, o.daysAgo, o.ms, o.kind === 'verify' && !o.runId ? SHA : null, slot],
    );
  }

  const by = (rows: AppStepStatsGroup[], kind: string, inRun = true, agent: string | null = null) =>
    rows.find((r) => r.kind === kind && r.inRun === inRun && r.agent === agent);

  it('groups the app’s window by kind, run and the agent that tells a stage apart', async () => {
    const a = await queuedRun(s, 'shop');
    const ev = await queuedRun(s, 'shop');
    const scan = await queuedRun(s, 'shop');
    const replay = await queuedRun(s, 'shop');
    const other = await queuedRun(s, 'blog');
    await admin(`UPDATE runs SET agent = 'core:sre', trigger = 'ci-failure' WHERE id = $1`, [ev.run.id]);
    await admin(`UPDATE runs SET agent = 'security:scanner' WHERE id = $1`, [scan.run.id]);
    // A replay run is no pipeline's: marked by its trigger only here (its other columns do not matter
    // to the read), with the form check off for the update.
    await admin('ALTER TABLE runs DROP CONSTRAINT runs_form');
    await admin('ALTER TABLE runs DROP CONSTRAINT IF EXISTS runs_replay_plan_run');
    await admin(`UPDATE runs SET trigger = 'replay' WHERE id = $1`, [replay.run.id]);

    const run = (q: typeof a) => ({ runId: q.run.id, itemId: q.item.id });
    await step({ ...run(a), kind: 'build', state: 'ok', daysAgo: 3, ms: 1000 });
    await step({ ...run(a), kind: 'build', state: 'failed', daysAgo: 2, ms: 3000 });
    await step({ ...run(a), kind: 'build', state: 'killed', daysAgo: 1, ms: 5000 });
    await step({ ...run(a), kind: 'build', state: 'ok', daysAgo: 40, ms: 9 }); // outside the window
    await step({ ...run(a), kind: 'build', state: 'running', daysAgo: 0.01, ms: null }, 2);
    await step({ ...run(a), kind: 'verify', state: 'ok', daysAgo: 1, ms: 200 });
    await step({ ...run(a), kind: 'fix', state: 'ok', daysAgo: 1, ms: 200 });
    await step({ ...run(ev), kind: 'build', state: 'ok', daysAgo: 1, ms: 400 });
    await step({ ...run(ev), kind: 'fix', state: 'failed', daysAgo: 0.5, ms: 400 });
    // An event run's verify is the verify stage's: one group with the request runs' verify.
    await step({ ...run(ev), kind: 'verify', state: 'ok', daysAgo: 0.5, ms: 400 });
    await step({ ...run(scan), kind: 'scan', state: 'ok', daysAgo: 1, ms: 10 });
    await step({ ...run(replay), kind: 'build', state: 'ok', daysAgo: 1, ms: 10 });
    await step({ runId: null, itemId: a.item.id, kind: 'triage', state: 'ok', daysAgo: 4, ms: 50 });
    await step({ runId: null, itemId: a.item.id, kind: 'verify', state: 'failed', daysAgo: 2, ms: 70 });
    await step({ ...run(other), kind: 'build', state: 'ok', daysAgo: 1, ms: 10 });
    await step({ runId: null, itemId: other.item.id, kind: 'triage', state: 'ok', daysAgo: 1, ms: 10 });

    const got = await s.appStepStats('shop', { since: new Date(Date.now() - 30 * DAY), recent: 12 });
    const rows = got.groups;
    expect(by(rows, 'build')).toEqual({
      kind: 'build',
      inRun: true,
      agent: null,
      started: 4,
      running: 1,
      medianMs: 3000,
      recent: ['ok', 'failed', 'killed', 'running'],
    });
    expect(by(rows, 'build', true, 'core:sre')).toMatchObject({ started: 1, recent: ['ok'] });
    expect(by(rows, 'fix', true, 'core:sre')).toMatchObject({ started: 1, recent: ['failed'] });
    expect(by(rows, 'fix')).toMatchObject({ started: 1 });
    expect(by(rows, 'verify')).toMatchObject({ started: 2, medianMs: 300, recent: ['ok', 'ok'] });
    expect(by(rows, 'verify', false)).toMatchObject({ started: 1, recent: ['failed'], medianMs: 70 });
    expect(by(rows, 'triage', false)).toMatchObject({ started: 1, medianMs: 50 });
    expect(by(rows, 'scan', true, 'security:scanner')).toMatchObject({ started: 1 });
    // No other groups: the replay run, the out-of-window step and the blog's steps are not read.
    expect(rows).toHaveLength(8);

    expect(got.reviewWaits).toBe(0);
    await admin(
      `UPDATE runs SET state = 'waiting', wait_kind = 'review', expires_at = now() + interval '1 day' WHERE id IN ($1, $2, $3)`,
      [a.run.id, other.run.id, replay.run.id],
    );
    // Only the app's own pipeline runs wait on review here: another app's and a replay run's are not counted.
    expect((await s.appStepStats('shop', { since: new Date(), recent: 1 })).reviewWaits).toBe(1);

    const capped = (await s.appStepStats('shop', { since: new Date(Date.now() - 30 * DAY), recent: 2 })).groups;
    expect(by(capped, 'build')?.recent).toEqual(['killed', 'running']);
    expect(await s.appStepStats('nobody', { since: new Date(0), recent: 12 })).toEqual({ groups: [], reviewWaits: 0 });
    const blog = (await s.appStepStats('blog', { since: new Date(Date.now() - 30 * DAY), recent: 12 })).groups;
    expect(blog.map((r) => [r.kind, r.inRun])).toEqual([
      ['build', true],
      ['triage', false],
    ]);
  });
});

// v0.4 scenario (au), plan-v0.4 §3.5 and invariant 35: rows planted 13 months back (the trigger and
// `pruneLog` use the database's clock, which a test clock cannot move) are pruned, sent or not, by
// the start-up sweep of a restarted service and by the daily prune of the hourly sweep. `log.pruned`
// counts the unsent ones; every newer row, an 11-month one included, remains.
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { dropTemplates, hasDatabase, withAdmin } from './support/db.js';
import { drainExport, OtlpCollector, otelEnv } from './support/otlp.js';
import { World } from './support/world.js';

const HOUR = 60 * 60 * 1000;

/** Plants one `kill_switch` row `age` back by the database clock (as the table owner: inserts only). */
async function plant(w: World, age: string): Promise<number> {
  const r = await withAdmin(w.db.name, (c) =>
    c.query(
      `INSERT INTO run_log (at, event, data, decision, reason, actor)
       VALUES (now() - $1::interval, 'kill_switch', '{"scope":"factory","killLive":false}', 'cancelled', 'killed', 'service')
       RETURNING id::int AS id`,
      [age],
    ),
  );
  return r.rows[0].id;
}

async function ids(w: World): Promise<number[]> {
  const r = await withAdmin(w.db.name, (c) => c.query('SELECT id::int AS id FROM run_log ORDER BY id'));
  return r.rows.map((x: { id: number }) => x.id);
}

describe.skipIf(!hasDatabase)('(au) run-log retention', () => {
  let w: World;
  let collector: OtlpCollector | null = null;
  afterEach(async () => {
    await w?.close();
    await collector?.close();
    collector = null;
  });
  afterAll(dropTemplates);

  it('prunes rows past 12 months, sent or not, counts the unsent, and keeps every newer row', async () => {
    collector = await OtlpCollector.start();
    w = await World.create('au', { otelEnv: otelEnv(collector) });
    await w.accepted();

    // Two old rows are exported (sent), one more is not; an 11-month row stays whatever happens.
    const sent = [await plant(w, '13 months'), await plant(w, '14 months')];
    await drainExport(w);
    expect(collector.spans.filter((s) => s.name === 'kill_switch')).toHaveLength(2);
    const kept11 = await plant(w, '11 months');
    const unsent = await plant(w, '13 months');
    const before = await ids(w);

    // A restart: the start-up sweep prunes (its first sweep always does).
    await w.svc.stop();
    await w.start();
    const pruned = (await w.events()).filter((e) => e.event === 'log.pruned');
    expect(pruned.map((e) => e.data)).toEqual([{ rows: 3, unsent: 1 }]);
    const after = await ids(w);
    for (const id of [...sent, unsent]) expect(after).not.toContain(id);
    for (const id of before.filter((id) => ![...sent, unsent].includes(id))) expect(after).toContain(id);
    expect(after).toContain(kept11);

    // The hourly sweep prunes once a day: within the day nothing more, a day later the next old row.
    const late = await plant(w, '13 months');
    expect((await w.svc.ctx.retention.sweep()).logRows).toBe(0);
    expect(await ids(w)).toContain(late);
    w.clock.advance(25 * HOUR);
    expect((await w.svc.ctx.retention.sweep()).logRows).toBe(1);
    expect(await ids(w)).not.toContain(late);
    expect((await w.events()).filter((e) => e.event === 'log.pruned').map((e) => e.data)).toEqual([
      { rows: 3, unsent: 1 },
      { rows: 1, unsent: 1 },
    ]);

    // The service cannot delete a newer row or rewrite one (the trigger, by the database clock).
    await expect(w.store.pruneLog()).resolves.toEqual({ rows: 0, unsent: 0 });
    expect(await ids(w)).toContain(kept11);
  }, 90_000);
});

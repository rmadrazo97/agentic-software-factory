// v0.4 scenario (ap), plan-v0.4 §3.4 and invariant 34: the clock moves 31 days. The sweep deletes
// the request, report and review text and redacts the brief bodies; the record stays. The brief's
// reader (the taken-over session's `get_step_input` on `/session`) answers `text-expired`, `retry`
// is refused with the same code, and `status <key>` still lists every log event, with no title.
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { dropTemplates, hasDatabase, withAdmin } from './support/db.js';
import { sessionUrl, signIn, tool } from './support/mcp.js';
import { World } from './support/world.js';

const DAY = 24 * 60 * 60 * 1000;

async function textRows(w: World): Promise<Record<string, number>> {
  const r = await withAdmin(w.db.name, (c) => c.query('SELECT kind, count(*)::int AS n FROM run_text GROUP BY kind'));
  return Object.fromEntries(r.rows.map((x: { kind: string; n: number }) => [x.kind, x.n]));
}

describe.skipIf(!hasDatabase)('(ap) text expiry', () => {
  let w: World;
  afterEach(async () => w?.close());
  afterAll(dropTemplates);

  it('31 days later the text is gone and the record stays; readers answer text-expired', async () => {
    w = await World.create('ap', { oauth: true });
    // A merged change and a failed one (retry, takeover), each with its brief.
    const merged = await w.accepted();
    await w.tick();
    await w.ci(merged.key, 'success');
    await w.tick();
    await w.review(merged.key, 'approved');
    await w.tick();
    expect((await w.item(merged.key)).item.state).toBe('merged');
    const failed = await w.accepted('Add a --yaml flag to the export command');
    w.script('touch-forbidden');
    await w.tick();
    expect((await w.item(failed.key)).item.state).toBe('failed');
    w.script('edit');

    // v0.8 (inv-70): the request text is in the tracker, so `run_text` holds none of it; a build report
    // and a review brief go to the pull request (the repo's record, outside this job: plan-v0.4 §7)
    // and only their codes to the log. Short memory: the published build's masked report is kept too,
    // so a fix can be told of it. It and the briefs are the text that expires here.
    const before = await textRows(w);
    expect(before).toEqual({ report: 1 });
    const eventsOf = async (key: string) => {
      const s = await w.item(key);
      return s.events.map((e) => `${e.at}:${e.event}`);
    };
    const eventsBefore = { merged: await eventsOf(merged.key), failed: await eventsOf(failed.key) };
    const shaBefore = (await w.item(failed.key)).brief?.sha256;

    // Day 31: one sweep (the hourly timer's call).
    w.clock.advance(31 * DAY);
    const swept = await w.svc.ctx.retention.sweep();
    expect(swept.texts).toBe(Object.values(before).reduce((a, b) => a + b, 0));
    expect(swept.briefs).toBe(2);
    expect(await textRows(w)).toEqual({});
    const briefs = await withAdmin(w.db.name, (c) =>
      c.query("SELECT count(*)::int AS n FROM briefs WHERE body = '{}'::jsonb AND redacted_at IS NOT NULL"),
    );
    expect(briefs.rows[0].n).toBe(2);
    expect((await w.events()).filter((e) => e.event === 'text.expired').map((e) => e.data)).toEqual([
      { texts: swept.texts, briefs: 2 },
    ]);
    // Idempotent.
    expect(await w.svc.ctx.retention.sweep()).toMatchObject({ texts: 0, briefs: 0 });

    // `status` still answers: every log event of the item is still there; no title, no brief text.
    for (const [key, list] of [
      [merged.key, eventsBefore.merged],
      [failed.key, eventsBefore.failed],
    ] as const) {
      const s = await w.item(key);
      expect(s.item.title).toBeNull();
      expect(s.brief).toBeNull();
      const now = s.events.map((e) => `${e.at}:${e.event}`);
      for (const e of list) expect(now).toContain(e);
    }
    const sha = await withAdmin(w.db.name, (c) => c.query('SELECT sha256 FROM briefs WHERE status = $1', ['accepted']));
    expect(sha.rows.map((r: { sha256: string }) => r.sha256)).toContain(shaBefore);

    // `retry` on the redacted brief is refused; nothing is created.
    const runsBefore = (await w.store.listRuns({})).length;
    await expect(w.client.retry({ key: failed.key })).rejects.toMatchObject({ code: 'refused', rule: 'text-expired' });
    expect((await w.store.listRuns({})).length).toBe(runsBefore);

    // The brief's reader: `factory start` takes the failed run over; its session reads `text-expired`.
    // signin 0.2: takeover is a decision: it names the owner's sign-in.
    await w.personClient().takeover({ key: failed.key, runId: failed.runId });
    const bearer = await signIn(w, sessionUrl(w));
    const read = await tool(w, bearer, 'get_step_input', { key: failed.key }, sessionUrl(w));
    expect(read).toMatchObject({ ok: false, error: { error: { code: 'refused', rule: 'text-expired' } } });
    // Slack's `brief` and the CLI read the same action; an ended item serves no plain session at all.
    await expect(w.client.getStepInput({ key: failed.key })).rejects.toMatchObject({ code: 'not-found' });
  }, 120_000);
});

// v0.5 scenarios (av), (aw) and (ax), plan-v0.5 §3.1 to §3.3 and invariants 38 to 41: agent
// requests. A build step calls the `raise` tool over its run token (the fake agent, behaviour
// `raise`, as an MCP client), the service admits it as an agent item with no requester, the
// evidence is re-run by the service (never believed), the caps and dedupe hold under the advisory
// lock, `close` blocks the key, and the daily tick expires undecided public items.
import { CLOSE_REASONS, type NeedsYouRow } from '@asf/api';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { cacheUserToken, ensureCliBuilt, factory, factoryAtTerminal } from './support/cli.js';
import { dropTemplates, hasDatabase } from './support/db.js';
import { answerOf, DAY_MS, raiseInput, raisingRun, toNoonUtc } from './support/raise.js';
import { OWNER } from './support/repo.js';
import { World } from './support/world.js';

const raisedRows = (rows: readonly NeedsYouRow[]) => rows.filter((r) => r.kind === 'raised');

describe.skipIf(!hasDatabase)('(av, aw, ax) agent requests', () => {
  let w: World;
  beforeAll(ensureCliBuilt, 180_000);
  afterEach(async () => w?.close());
  afterAll(dropTemplates);

  it('(av) a build step raises with a failing script: checked, triaged, in needsYou, no run; accept starts one that reports agent-raised and merges only on approval', async () => {
    // The owner's merged lines (§11): `raise` in `ceilings.tools`, and an autoMerge block so the
    // report's only blocker is the item's origin.
    w = await World.create('av', {
      raiseTools: true,
      autoMerge: { paths: ['**'], maxLines: 200, require: ['ci'] },
    });
    const script = 'grep -q -- --json src/export.ts';
    const input = raiseInput('TypeError:src/export.ts#exportAll', { evidence: { kind: 'command', script } });
    const raiser = await raisingRun(w, input, { keep: true });
    expect(raiser.answers.map(answerOf)).toEqual(['ASF-2']);
    const key = 'ASF-2';
    // The launch carried the tool, and the build kit text the raise skill (V5-10).
    const build = w.sandbox.of('build-or-fix').at(-1);
    expect(build?.argv[(build?.argv.indexOf('--allowedTools') ?? 0) + 1]).toContain('mcp__factory__raise');
    expect(JSON.stringify(build?.harnessFiles)).toContain('core:raise');

    // Admitted with no requester; evidence unset, so intake does not triage it yet.
    const admitted = await w.store.getWorkItemByKey(key);
    expect(admitted).toMatchObject({ origin: 'agent', state: 'created', requesterId: null, requesterLogin: null });
    expect(admitted?.raise).toMatchObject({ evidence: null, occurrences: 1, private: false });
    const triagesBefore = w.sandbox.of('triage').length;
    await w.tick();
    expect(w.sandbox.of('triage')).toHaveLength(triagesBefore);
    const pending = await w.client.needsYou({});
    expect(raisedRows(pending.rows)).toEqual([]);
    expect(pending.raisedPending).toBe(1);

    // The service re-runs the script: a fresh sandbox at the protected head, empty env, stdin only.
    await w.svc.ctx.raises.checkEvidence();
    const checks = w.sandbox.of('evidence');
    expect(checks).toHaveLength(1);
    expect(checks[0]).toMatchObject({ argv: ['/bin/sh', '-e', '-s'], env: {}, stdin: script, harnessFiles: {} });
    expect(checks[0]?.worktree).toContain('src/export.ts');
    expect(checks[0]?.worktree).not.toContain('.env');
    expect((await w.item(key)).item).toMatchObject({ origin: 'agent', evidence: 'checked', occurrences: 1 });

    // Now intake triages it (no tool); it is a `raised` row, never a `brief` row; no run exists.
    await w.tick();
    const triaged = await w.item(key);
    expect(triaged.item.state).toBe('triaged');
    expect(triaged.run).toBeNull();
    const needs = await w.client.needsYou({});
    expect(raisedRows(needs.rows)).toEqual([
      expect.objectContaining({
        kind: 'raised',
        id: `raised:${key}`,
        key,
        app: w.app,
        evidence: 'checked',
        occurrences: 1,
      }),
    ]);
    expect(needs.rows.some((r) => r.id.startsWith(`brief:${key}:`))).toBe(false);
    // inv-38: no tick queues it.
    for (let i = 0; i < 3; i += 1) await w.tick();
    expect((await w.item(key)).run).toBeNull();

    // inv-41: the raised title, text, script and key are in no argv, log row or operator line.
    const rows = JSON.stringify(await w.events());
    const argv = JSON.stringify(w.sandbox.execs.map((e) => e.argv));
    for (const secret of [input.title, input.text, script, input.dedupeKey].map(String)) {
      expect(rows).not.toContain(secret);
      expect(argv).not.toContain(secret);
      expect(w.log.lines.join('\n')).not.toContain(secret);
    }

    // `factory accept` on the CLI starts the run; the accepter becomes the requester.
    await cacheUserToken(w);
    const s = await w.item(key);
    const acc = await factoryAtTerminal(w, ['accept', key], `${key}\n`);
    expect(acc.code, acc.stdout).toBe(0);
    expect(s.brief?.status).toBe('draft');
    expect(await w.store.getWorkItemByKey(key)).toMatchObject({ requesterId: OWNER.id, requesterLogin: OWNER.login });
    await w.tick();
    await w.ci(key, 'success');
    await w.ci(key, 'success', 'diff-coverage');
    await w.tick();
    const inReview = await w.item(key);
    expect(inReview.run).toMatchObject({
      waitKind: 'review',
      tier: 'approve-merge',
      wouldAutoMerge: false,
      autoMergeBlockers: ['agent-raised'],
    });
    const status = await factory(w, ['status', key]);
    expect(status.stdout).toContain('agent-raised');

    // Report only (inv-43): no merge call without the owner's approval; with it, one.
    for (let i = 0; i < 10; i += 1) await w.tick();
    expect(w.forge.merges).toEqual([]);
    await w.review(key, 'approved');
    await w.tick();
    expect((await w.item(key)).item.state).toBe('merged');
    expect(w.forge.merges).toHaveLength(1);
    expect(w.forge.mergeGuardTrips).toEqual([]);
  }, 180_000);

  it('(aw) caps, one per run, dedupe by occurrence, close blocks the key, day 91 admits it', async () => {
    w = await World.create('aw', { raiseTools: true });
    toNoonUtc(w);
    // A second call in one run: one-per-run. The first raise of the day is admitted.
    const r1 = await raisingRun(w, raiseInput('cap:k1'), { times: 2 });
    const [k1 = 'none', second] = r1.answers.map(answerOf);
    expect(k1).toMatch(/^ASF-\d+$/);
    expect(second).toBe('refused: one-per-run');
    const k2 = answerOf((await raisingRun(w, raiseInput('cap:k2'))).answers[0]);
    expect(k2).toMatch(/^ASF-\d+$/);
    // A third in a day: cap-per-day (2, Solo's default).
    expect(answerOf((await raisingRun(w, raiseInput('cap:k3'))).answers[0])).toBe('refused: cap-per-day');

    // Two days on: one more is admitted, then the fourth open item is refused by the open cap (3).
    w.clock.advance(2 * DAY_MS);
    const k3 = answerOf((await raisingRun(w, raiseInput('cap:k3'))).answers[0]);
    expect(k3).toMatch(/^ASF-\d+$/);
    expect(answerOf((await raisingRun(w, raiseInput('cap:k4'))).answers[0])).toBe('refused: cap-open');
    // A repeat key adds an occurrence (no cap used) and answers the open item's key.
    expect(answerOf((await raisingRun(w, raiseInput('cap:k1'))).answers[0])).toBe(k1);
    expect((await w.item(k1)).item.occurrences).toBe(2);

    const events = await w.events();
    expect(events.filter((e) => e.event === 'raise.cap_hit').map((e) => e.data)).toEqual([
      { cap: 'per-day' },
      { cap: 'open' },
    ]);
    const refused = events.filter((e) => e.event === 'raise.refused').map((e) => (e.data as { check: string }).check);
    expect(refused).toEqual(expect.arrayContaining(['one-per-run', 'cap-per-day', 'cap-open']));

    // `factory close --reason wrong` (a person's reason; `expired` is not one) blocks the key.
    expect(CLOSE_REASONS).toContain('expired');
    const bad = await factory(w, ['close', k2, '--reason', 'expired']);
    expect(bad.code).toBe(2);
    const closed = await factory(w, ['close', k2, '--reason', 'wrong']);
    expect(closed.code, closed.stderr).toBe(0);
    expect(await w.store.getWorkItemByKey(k2)).toMatchObject({ state: 'cancelled' });
    expect((await w.store.getWorkItemByKey(k2))?.raise?.closeReason).toBe('wrong');
    expect(answerOf((await raisingRun(w, raiseInput('cap:k2'))).answers[0])).toBe('refused: key-blocked');
    // A decided item cannot be closed again.
    expect((await factory(w, ['close', k2, '--reason', 'later'])).code).not.toBe(0);

    // Day 91: the block (90 days) is over; the key opens a new item.
    w.clock.advance(91 * DAY_MS);
    const again = answerOf((await raisingRun(w, raiseInput('cap:k2'))).answers[0]);
    expect(again).toMatch(/^ASF-\d+$/);
    expect(again).not.toBe(k2);
  }, 240_000);

  it('(ax) exit 0 evidence and none are both unverified: counted, never a row; day 15 expires them, a private one stays', async () => {
    w = await World.create('ax', { raiseTools: true });
    toNoonUtc(w);
    const zero = answerOf(
      (await raisingRun(w, raiseInput('ax:exit0', { evidence: { kind: 'command', script: 'exit 0' } }))).answers[0],
    );
    const none = answerOf((await raisingRun(w, raiseInput('ax:none'))).answers[0]);
    // A private raise has its own tally against the same caps.
    const priv = answerOf((await raisingRun(w, raiseInput('ax:private', { private: true }))).answers[0]);
    for (const k of [zero, none, priv]) expect(k).toMatch(/^ASF-\d+$/);
    await w.svc.ctx.raises.checkEvidence();
    await w.svc.ctx.raises.checkEvidence();
    expect((await w.item(zero)).item.evidence).toBe('unverified');
    expect((await w.item(none)).item.evidence).toBe('unverified');
    await w.tick();

    const needs = await w.client.needsYou({});
    expect(raisedRows(needs.rows)).toEqual([]);
    for (const k of [zero, none, priv]) expect(JSON.stringify(needs.rows)).not.toContain(`"${k}"`);
    expect(needs.raisedUnverified).toBe(2);
    expect(needs.raisedPrivate).toBe(1);
    const digest = await w.client.digest({});
    expect(digest.unverified).toBe(2);
    expect(digest.needsYou.filter((r) => r.kind === 'raised')).toEqual([]);
    expect(digest.raised?.[0]).toMatchObject({ raised: 3, private: 1, undecided: 3 });

    // Day 15: the daily tick closes the two public ones as `expired`; the private one stays.
    w.clock.advance(15 * DAY_MS);
    expect(await w.svc.ctx.raises.sweep()).toEqual({ expired: 2 });
    for (const k of [zero, none]) {
      const item = await w.store.getWorkItemByKey(k);
      expect(item?.state, k).toBe('cancelled');
      expect(item?.raise?.closeReason, k).toBe('expired');
    }
    expect((await w.store.getWorkItemByKey(priv))?.state).not.toBe('cancelled');
    expect(await w.svc.ctx.raises.sweep()).toEqual({ expired: 0 });
  }, 180_000);
});

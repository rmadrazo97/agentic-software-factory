// Scenarios (bk) and (bl), plan-v0.7 §9, 3.3, as decision 59 (Round 11) changed them: budgets are
// record-only. The month on a key route (usage mode, so the month is the proxy's priced records) is
// reported, never a stop. Prices are set so one model call costs $0.27 and the month is $1: three
// calls put it at 81%, four at 108%.
// (bk) At 81%: one 80% notice (and the day's), logged as `budget.warning`; background work (the
//      triage of an agent-raised item) still starts, and the owner's requests run and merge.
// (bl) At 100%: the 100% notice; Slack names the line; an accepted request still starts (nothing is
//      held: no `run.budget_queued`) and merges.
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { dropTemplates, hasDatabase } from './support/db.js';
import { answerOf, raiseInput, raisingRun } from './support/raise.js';
import { startSlackDoor } from './support/slack.js';
import { World } from './support/world.js';

/** 100 input tokens at $2700 per million: $0.27 a call (the output's 20 tokens add $0.00001). */
const PRICE = { input: 2700, output: 0.5, cacheRead: 0.3, cacheWrite: 3.75, maxCallUsd: 2 };
const MONTH = { route: 'anthropic-api' as const, usage: true, monthlyBudgetUsd: 1, price: PRICE };

async function notices(w: World): Promise<string[]> {
  return (await w.events()).filter((e) => e.event === 'budget.notice').map((e) => (e.data as { kind: string }).kind);
}

describe.skipIf(!hasDatabase)('(bk), (bl) the month', () => {
  let w: World;
  afterEach(async () => w?.close(), 30_000);
  afterAll(dropTemplates);

  it('(bk) at 81%: one notice; background work still starts; the owner’s requests run and merge', async () => {
    w = await World.create('bk', { ...MONTH, raiseTools: true });
    // An agent raises an item (its evidence re-run is pending), at $0 of the month.
    const evidence = { kind: 'command', script: 'grep -q exportAll src/export.ts' };
    const raised = await raisingRun(w, raiseInput('TypeError:src/export.ts#exportAll', { evidence }));
    expect(raised.answers.map(answerOf)).toEqual(['ASF-1']);

    // The owner's request spends $0.81 (three model calls), then merges.
    const { key } = await w.accepted('Add a --json flag to the export command');
    w.modelLoop({ max: 3 }, 0);
    await w.tick();
    w.script('edit');
    expect(w.modelApi?.messages()).toHaveLength(3);
    await w.mergeOnApproval(key);
    expect((await w.item(key)).item.state).toBe('merged');
    await w.sweep();
    // One 80% notice (and the day's notice: $0.81 is over 10% of the month in one day).
    expect((await notices(w)).sort()).toEqual(['day', 'p80']);
    expect((await w.client.config({})).budget).toMatchObject({ monthlyBudgetUsd: 1 });

    expect(w.log.lines.some((l) => l.includes('budget.warning') && l.includes('"p80"'))).toBe(true);

    // The agent-raised item's evidence checks out; its triage is background work, and at 80% it
    // still starts (decision 59: the month holds nothing).
    await w.svc.ctx.raises.checkEvidence();
    const triages = w.sandbox.of('triage').length;
    await w.tick();
    expect(w.sandbox.of('triage').length).toBeGreaterThan(triages);
    expect((await w.item('ASF-1')).item.state).not.toBe('created');
    expect(w.log.lines.some((l) => l.includes('intake.triage.deferred'))).toBe(false);

    // The owner's own request is triaged, accepted, runs and merges.
    const next = await w.accepted('Add a --yaml flag to the export command');
    await w.tick();
    await w.mergeOnApproval(next.key);
    expect((await w.item(next.key)).item.state).toBe('merged');
    await w.sweep();
    expect((await notices(w)).sort()).toEqual(['day', 'p80']);
  }, 180_000);

  it('(bl) at 100%: the notice names the line on Slack; an accepted request still starts and merges', async () => {
    w = await World.create('bl', MONTH);
    const d = await startSlackDoor(w);
    d.slack.take();
    await d.poll();
    // Both requests are triaged and accepted before any run starts.
    const [first, second] = await w.acceptedMany([
      'Add a --json flag to the export command',
      'Add a --yaml flag to the export command',
    ]);
    if (!first || !second) throw new Error('two runs expected');
    w.modelLoop({ max: 4 }, 0);
    await w.tick();
    w.script('edit');
    expect(w.modelApi?.messages()).toHaveLength(4);
    await w.sweep();
    expect(await notices(w)).toContain('p100');
    expect(w.log.lines.some((l) => l.includes('budget.warning') && l.includes('"p100"'))).toBe(true);

    // The second run is not held: it starts and runs (the month is reported, never a stop).
    await w.tick();
    const started = await w.store.getRun(second.runId);
    expect(started?.budgetQueuedAt ?? null).toBeNull();
    expect((await w.events()).some((e) => e.event === 'run.budget_queued')).toBe(false);
    expect((await w.item(second.key)).run).toMatchObject({ id: second.runId, state: 'waiting' });
    // Slack names the line (the 100% notice, from `config`) and says work goes on.
    const posts = (await d.poll()).join('\n');
    expect(posts).toContain('monthlyBudgetUsd');
    expect(posts).toContain('work goes on');
    await w.mergeOnApproval(second.key);
    expect((await w.item(second.key)).item.state).toBe('merged');
  }, 180_000);
});

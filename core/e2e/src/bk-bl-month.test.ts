// Scenarios (bk) and (bl), plan-v0.7 §9, 3.3, inv-60: the month on a key route (usage mode, so the
// month is the proxy's priced records). Prices are set so one model call costs $0.27 and the month is
// $1: three calls put it at 81%, four at 108%.
// (bk) At 81%: background work (the triage of an agent-raised item) does not start; the owner's
//      accepted request runs and merges; one 80% notice.
// (bl) At 100%: an accepted request does not start (held with reason budget); Slack names the line to
//      change. A merged higher cap resumes the held run, which then runs and merges.
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { dropTemplates, hasDatabase } from './support/db.js';
import { answerOf, raiseInput, raisingRun } from './support/raise.js';
import { modelsYaml, OWNER } from './support/repo.js';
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

  it('(bk) at 81%: background work does not start; the owner’s accepted request runs and merges; one notice', async () => {
    w = await World.create('bk', { ...MONTH, raiseTools: true });
    // An agent raises an item (its evidence re-run is pending), at $0 of the month.
    const evidence = { kind: 'command', script: 'grep -q exportAll src/export.ts' };
    const raised = await raisingRun(w, raiseInput('TypeError:src/export.ts#exportAll', { evidence }));
    expect(raised.answers.map(answerOf)).toEqual(['ASF-2']);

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

    // The agent-raised item's evidence checks out; its triage is background work: at 80% it does
    // not start (no harness call), and it is not triaged.
    await w.svc.ctx.raises.checkEvidence();
    const triages = w.sandbox.of('triage').length;
    await w.tick();
    expect(w.sandbox.of('triage')).toHaveLength(triages);
    // Review fix (V7-10b requests §5b): it waits, `created`, with no step and no failure; the
    // deferral names the month.
    expect((await w.item('ASF-2')).item).toMatchObject({ state: 'created', reason: null });
    expect(w.log.lines.some((l) => l.includes('intake.triage.deferred') && l.includes('"budget"'))).toBe(true);

    // The owner's own request is triaged (person-accepted, call 5), accepted, runs and merges.
    const next = await w.accepted('Add a --yaml flag to the export command');
    await w.tick();
    await w.mergeOnApproval(next.key);
    expect((await w.item(next.key)).item.state).toBe('merged');
    await w.sweep();
    expect((await notices(w)).sort()).toEqual(['day', 'p80']);
    // The agent-raised item still waits for the month.
    expect((await w.item('ASF-2')).item.state).toBe('created');
  }, 180_000);

  it('(bl) at 100%: an accepted request does not start; Slack names the line; a merged higher cap resumes it', async () => {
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

    // The second run is held for the month: queued with reason budget, no step, no sandbox.
    const creates = w.sandbox.creates.length;
    await w.tick();
    await w.tick();
    const held = await w.store.getRun(second.runId);
    expect(held).toMatchObject({ state: 'queued' });
    expect(held?.budgetQueuedAt ?? null).not.toBeNull();
    expect(w.sandbox.creates.slice(creates).filter((c) => c.runId === second.runId)).toEqual([]);
    expect((await w.events()).some((e) => e.event === 'run.budget_queued')).toBe(true);
    // Slack names the line to change (the 100% notice, from `config`).
    const posts = (await d.poll()).join('\n');
    expect(posts).toContain('monthlyBudgetUsd');

    // The owner merges a higher cap; the sweep takes the held run out of the queue; it runs and merges.
    await w.forge.pushAs(w.repo, 'main', {
      authorId: OWNER.id,
      message: 'raise the month',
      files: { '.factory/models.yaml': modelsYaml({ ...MONTH, monthlyBudgetUsd: 5 }) },
    });
    await w.client.config({ refresh: true });
    await w.sweep();
    expect((await w.store.getRun(second.runId))?.budgetQueuedAt ?? null).toBeNull();
    await w.tick();
    expect((await w.item(second.key)).run).toMatchObject({ id: second.runId, state: 'waiting' });
    await w.mergeOnApproval(second.key);
    expect((await w.item(second.key)).item.state).toBe('merged');
  }, 180_000);
});

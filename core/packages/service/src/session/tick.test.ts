import { REVIEW_SLOT_STATUS_CONTEXT } from '@asf/api';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { StepPaused } from '../context.js';
import { readSessionLane } from './lane.js';
import { APP, type Env, effectiveConfig, makeEnv, OTHER_ID, OWNER } from './testing/fixture.js';
import { HEAD_SETTLE_MS, newSessionMemory, type SessionMemory, sessionTick, stillSlotted } from './tick.js';

const MIN = 60_000;
const OPEN_RULES = { requiresPR: false, approvals: 0, codeOwnerReview: false, appCanBypass: false };

let env: Env;
let mem: SessionMemory;

async function tick(): Promise<void> {
  await sessionTick(env.ctx, mem);
}

/** Ticks once to see the heads, then moves past the 2-minute rule and ticks again. */
async function settleAndTick(): Promise<void> {
  await tick();
  env.clock.advance(HEAD_SETTLE_MS);
  await tick();
}

function slotWrites(sha?: string) {
  return env.forge.statusWrites.filter((w) => w.context === REVIEW_SLOT_STATUS_CONTEXT && (!sha || w.sha === sha));
}

function slotState(sha: string): string | undefined {
  return slotWrites(sha).at(-1)?.state;
}

function green(sha: string): void {
  env.forge.setCheck(env.repo, sha, 'ci/test', 'success');
}

beforeEach(async () => {
  env = await makeEnv();
  mem = newSessionMemory();
});
afterEach(async () => {
  await env.cleanup();
});

describe('inv-19: a session pull request beyond the lane number gets no review brief', () => {
  it('lane 2, three ready: two briefs and success; the third pending, no step, no comment; a merge frees its slot', async () => {
    const prs = [];
    for (const k of ['ASF-1', 'ASF-2', 'ASF-3']) {
      env.store.addItem(k);
      const p = await env.sessionPr(k);
      green(p.headSha);
      prs.push(p);
    }
    const [a, b, c] = prs as [(typeof prs)[0], (typeof prs)[0], (typeof prs)[0]];
    await settleAndTick(); // one review per tick
    await tick();
    await tick();
    expect(env.reviewer.calls.map((x) => x.pr.number)).toEqual([a.number, b.number]);
    expect(slotState(a.headSha)).toBe('success');
    expect(slotState(b.headSha)).toBe('success');
    expect(slotState(c.headSha)).toBe('pending');
    expect(env.forge.comments(env.repo, c.number)).toEqual([]);
    expect(env.store.steps.filter((s) => s.commitSha === c.headSha)).toEqual([]);
    expect(env.store.sessionReviews().map((r) => [r.data.prNumber, r.data.outcome, r.data.verdict])).toEqual([
      [a.number, 'posted', 'pass'],
      [b.number, 'posted', 'pass'],
    ]);

    env.forge.setBranchRules(env.repo, 'main', OPEN_RULES);
    await env.forge.merge(env.repo, a.number, a.headSha, 'merge');
    await tick();
    expect(slotState(c.headSha)).toBe('success');
    expect(env.reviewer.calls.map((x) => x.pr.number)).toEqual([a.number, b.number, c.number]);
    expect(env.forge.comments(env.repo, c.number)).toHaveLength(1);
  });

  it('closing a slotted pull request frees its slot', async () => {
    env.store.addItem('ASF-1');
    env.store.addItem('ASF-2');
    env.setConfig(effectiveConfig(env.repo, 1));
    const a = await env.sessionPr('ASF-1');
    const b = await env.sessionPr('ASF-2');
    let lane = await readSessionLane(env.ctx, APP);
    expect(lane.prs.map((p) => [p.pr.number, p.slot])).toEqual([
      [a.number, 'held'],
      [b.number, 'waiting'],
    ]);
    await env.forge.closePr(env.repo, a.number);
    lane = await readSessionLane(env.ctx, APP);
    expect(lane.prs.map((p) => [p.pr.number, p.slot])).toEqual([[b.number, 'held']]);
    expect([lane.max, lane.held, lane.waiting]).toEqual([1, 1, 0]);
  });

  it('setting a slotted pull request back to draft frees its slot; a draft never takes one', async () => {
    env.store.addItem('ASF-1');
    env.store.addItem('ASF-2');
    env.setConfig(effectiveConfig(env.repo, 1));
    const a = await env.sessionPr('ASF-1');
    const b = await env.sessionPr('ASF-2');
    green(b.headSha);
    env.forge.setDraft(env.repo, a.number, true);
    let lane = await readSessionLane(env.ctx, APP);
    expect(lane.prs.map((p) => [p.pr.number, p.slot])).toEqual([[b.number, 'held']]);
    await settleAndTick();
    expect(env.reviewer.calls.map((x) => x.pr.number)).toEqual([b.number]);
    expect(slotWrites(a.headSha)).toEqual([]);

    env.forge.setDraft(env.repo, a.number, false);
    lane = await readSessionLane(env.ctx, APP);
    expect(lane.prs.map((p) => [p.pr.number, p.slot])).toEqual([
      [a.number, 'held'],
      [b.number, 'waiting'],
    ]);
  });

  it('an owner pull request with no item holds a slot and gets no step', async () => {
    env.setConfig(effectiveConfig(env.repo, 1));
    const loose = await env.sessionPr('x', { branch: 'fix-typo' });
    env.store.addItem('ASF-2');
    const b = await env.sessionPr('ASF-2');
    green(loose.headSha);
    green(b.headSha);
    await settleAndTick();
    await tick();
    expect(env.reviewer.calls).toEqual([]);
    expect(slotState(loose.headSha)).toBe('success');
    expect(slotState(b.headSha)).toBe('pending');
  });

  it("a session/<key> pull request for an item that is not the owner's, or has no accepted brief, gets no step", async () => {
    env.store.addItem('ASF-1', { requesterId: OTHER_ID });
    env.store.addItem('ASF-2', { accepted: false });
    for (const k of ['ASF-1', 'ASF-2', 'ASF-3']) green((await env.sessionPr(k)).headSha);
    await settleAndTick();
    expect(env.reviewer.calls).toEqual([]);
  });

  it("another person's pull request is not in the lane and gets no status", async () => {
    env.store.addItem('ASF-1');
    const p = await env.sessionPr('ASF-1', { authorId: OTHER_ID });
    green(p.headSha);
    await settleAndTick();
    expect(env.reviewer.calls).toEqual([]);
    expect(slotWrites()).toEqual([]);
  });

  it('no attended lane: no slot, a pending "no lane number" status, no brief', async () => {
    env.setConfig(effectiveConfig(env.repo, null));
    env.store.addItem('ASF-1');
    const p = await env.sessionPr('ASF-1');
    green(p.headSha);
    await settleAndTick();
    expect(env.reviewer.calls).toEqual([]);
    expect(slotWrites(p.headSha).map((w) => [w.state, w.description])).toEqual([
      ['pending', 'waiting: no session lane number in .factory/factory.yaml'],
    ]);
  });
});

describe('inv-8 (extended): session review is bounded', () => {
  it('none before 2 minutes since the head was first seen', async () => {
    env.store.addItem('ASF-1');
    const p = await env.sessionPr('ASF-1');
    green(p.headSha);
    await tick();
    env.clock.advance(HEAD_SETTLE_MS - 1);
    await tick();
    expect(env.reviewer.calls).toEqual([]);
    env.clock.advance(1);
    await tick();
    expect(env.reviewer.calls).toHaveLength(1);
  });

  it('none while checks are pending; factory/* contexts are not checks', async () => {
    env.store.addItem('ASF-1');
    const p = await env.sessionPr('ASF-1');
    env.forge.setCheck(env.repo, p.headSha, 'ci/test', 'pending');
    await settleAndTick();
    await tick();
    expect(env.reviewer.calls).toEqual([]);
    // A pending `factory/*` status (ours) must not read as an unfinished check; red checks are finished.
    env.forge.setCheck(env.repo, p.headSha, 'factory/verify', 'pending');
    env.forge.setCheck(env.repo, p.headSha, 'ci/test', 'failure');
    await tick();
    expect(env.reviewer.calls).toHaveLength(1);
  });

  it('a head with no checks waits for the no-checks grace, then is reviewed', async () => {
    env.store.addItem('ASF-1');
    await env.sessionPr('ASF-1');
    await settleAndTick();
    expect(env.reviewer.calls).toEqual([]);
    env.clock.advance(10 * MIN);
    await tick();
    expect(env.reviewer.calls).toHaveLength(1);
  });

  it('two attempts per head, logged once as exhausted; a new push is a new head', async () => {
    const item = env.store.addItem('ASF-1');
    const p = await env.sessionPr('ASF-1');
    green(p.headSha);
    env.reviewer.next = [{ posted: false }, { posted: false }];
    await settleAndTick();
    await tick();
    await tick();
    await tick();
    expect(env.reviewer.calls).toHaveLength(2);
    expect(env.store.sessionReviews().map((r) => r.data.outcome)).toEqual(['failed', 'failed', 'attempts-exhausted']);
    expect(env.forge.comments(env.repo, p.number)).toEqual([]);

    const head2 = await env.forge.pushAs(env.repo, 'session/ASF-1', { authorId: OWNER.id, files: { 'b.txt': 'b\n' } });
    green(head2);
    await settleAndTick();
    expect(env.reviewer.calls.map((c) => c.pr.headSha)).toEqual([p.headSha, p.headSha, head2]);
    expect(env.store.sessionReviews().at(-1)?.data).toMatchObject({ headSha: head2, outcome: 'posted' });
    expect(env.store.sessionReviews().every((r) => r.workItemId === item.id && r.runId === null)).toBe(true);
  });

  it('a head with a posted brief gets no second one', async () => {
    env.store.addItem('ASF-1');
    const p = await env.sessionPr('ASF-1');
    green(p.headSha);
    await settleAndTick();
    await tick();
    await tick();
    expect(env.reviewer.calls).toHaveLength(1);
    expect(env.forge.comments(env.repo, p.number)).toHaveLength(1);
  });

  it('a step that throws after its row exists counts as a failed attempt', async () => {
    env.store.addItem('ASF-1');
    green((await env.sessionPr('ASF-1')).headSha);
    env.reviewer.next = [{ throws: new Error('boom') }];
    await settleAndTick();
    expect(env.store.sessionReviews().map((r) => r.data.outcome)).toEqual(['failed']);
    await tick();
    expect(env.store.sessionReviews().map((r) => r.data.outcome)).toEqual(['failed', 'posted']);
  });

  it('a pause that lands before the step leaves no attempt and no row', async () => {
    env.store.addItem('ASF-1');
    green((await env.sessionPr('ASF-1')).headSha);
    env.reviewer.next = [{ throws: new StepPaused(), noStep: true }];
    await settleAndTick();
    expect(env.store.sessionReviews()).toEqual([]);
    expect(env.store.steps).toEqual([]);
  });

  it('the daily run cap counts runs and session steps; at the cap session reviews wait', async () => {
    env.store.addItem('ASF-1');
    env.store.addItem('ASF-2');
    green((await env.sessionPr('ASF-1')).headSha);
    green((await env.sessionPr('ASF-2')).headSha);
    env.store.runsStartedToday = 9;
    await settleAndTick();
    expect(env.reviewer.calls).toHaveLength(1);
    await tick();
    expect(env.reviewer.calls).toHaveLength(1);
    expect(env.log.lines.some((l) => l.event === 'session.daily_cap')).toBe(true);
  });

  it('the CI credential check and the extra-usage confirmation gate the step like a run', async () => {
    env.store.addItem('ASF-1');
    green((await env.sessionPr('ASF-1')).headSha);
    env.gates.ci = { passed: false, treeSha: null, failures: [] };
    await settleAndTick();
    expect(env.reviewer.calls).toEqual([]);
    env.gates.ci = { passed: true, treeSha: 'd'.repeat(40), failures: [] };
    (env.ctx as { config: typeof env.ctx.config }).config = { ...env.ctx.config, extraUsageOffConfirmedAt: null };
    await tick();
    expect(env.reviewer.calls).toEqual([]);
  });
});

describe('slot statuses', () => {
  it('a status is not rewritten when unchanged; a changed slot is', async () => {
    env.store.addItem('ASF-1');
    env.store.addItem('ASF-2');
    env.setConfig(effectiveConfig(env.repo, 1));
    const a = await env.sessionPr('ASF-1', { draft: true });
    const b = await env.sessionPr('ASF-2');
    await tick();
    await tick();
    await tick();
    expect(slotWrites().map((w) => [w.sha, w.state])).toEqual([[b.headSha, 'success']]);

    env.forge.setDraft(env.repo, a.number, false);
    await tick();
    await tick();
    expect(slotWrites().map((w) => [w.sha, w.state])).toEqual([
      [b.headSha, 'success'],
      [a.headSha, 'success'],
      [b.headSha, 'pending'],
    ]);
    // A fresh process (memory lost) does not rewrite a status the forge already shows.
    mem = newSessionMemory();
    await tick();
    expect(slotWrites()).toHaveLength(3);
  });

  it('an unreadable lane changes no status and starts nothing', async () => {
    env.store.addItem('ASF-1');
    green((await env.sessionPr('ASF-1')).headSha);
    const forge = env.ctx.forge;
    forge.listOpenPRs = async () => {
      throw new Error('forge down');
    };
    await settleAndTick();
    expect(slotWrites()).toEqual([]);
    expect(env.reviewer.calls).toEqual([]);
    expect(env.log.lines.some((l) => l.event === 'session.lane_unreadable')).toBe(true);
  });

  it('no applied config: nothing', async () => {
    env.store.addItem('ASF-1');
    green((await env.sessionPr('ASF-1')).headSha);
    env.setConfig(null);
    await settleAndTick();
    expect(slotWrites()).toEqual([]);
    expect(env.reviewer.calls).toEqual([]);
  });
});

describe('pause', () => {
  it('nothing while paused: no status, no step; resume goes on', async () => {
    env.store.addItem('ASF-1');
    const p = await env.sessionPr('ASF-1');
    green(p.headSha);
    env.control.isPaused = true;
    await settleAndTick();
    await tick();
    expect(slotWrites()).toEqual([]);
    expect(env.reviewer.calls).toEqual([]);
    env.control.isPaused = false;
    await settleAndTick();
    expect(env.reviewer.calls).toHaveLength(1);
  });
});

describe('a slot lost during the review step (V2-9, V2-4 request 1)', () => {
  it('a lower-numbered draft made ready during the step takes the slot: nothing is posted, the attempt is logged failed', async () => {
    env.setConfig(effectiveConfig(env.repo, 1));
    // a: the lower number, a draft while b is reviewed; b: ready, holds the one slot.
    env.store.addItem('ASF-1');
    env.store.addItem('ASF-2');
    const a = await env.sessionPr('ASF-1');
    env.forge.setDraft(env.repo, a.number, true);
    const b = await env.sessionPr('ASF-2');
    green(a.headSha);
    green(b.headSha);
    env.reviewer.next.push({ during: async () => env.forge.setDraft(env.repo, a.number, false) });
    await settleAndTick();
    expect(env.reviewer.calls.map((x) => x.pr.number)).toEqual([b.number]);
    // The tick's own slot check was passed to the Reviewer and said no after the step.
    expect(env.reviewer.stillWanted).toEqual([false]);
    expect(env.forge.comments(env.repo, b.number)).toEqual([]);
    expect(env.store.sessionReviews().map((r) => [r.data.prNumber, r.data.outcome])).toEqual([[b.number, 'failed']]);

    // b now waits (no further step for it); a is reviewed once settled.
    await tick();
    expect(slotState(b.headSha)).toBe('pending');
    expect(slotState(a.headSha)).toBe('success');
    env.clock.advance(HEAD_SETTLE_MS);
    await tick();
    expect(env.reviewer.calls.map((x) => x.pr.number)).toEqual([b.number, a.number]);
    expect(env.reviewer.stillWanted).toEqual([false, true]);
    expect(env.forge.comments(env.repo, a.number)).toHaveLength(1);
    expect(env.forge.comments(env.repo, b.number)).toEqual([]);
  });
});

describe('stillSlotted (no brief for a head that moved or lost its slot during the step)', () => {
  it('is true only for a held pull request at the same head; false on a read failure', async () => {
    env.setConfig(effectiveConfig(env.repo, 1));
    const a = await env.sessionPr('ASF-1');
    const b = await env.sessionPr('ASF-2');
    expect(await stillSlotted(env.ctx, APP, a)).toBe(true);
    expect(await stillSlotted(env.ctx, APP, b)).toBe(false);
    expect(await stillSlotted(env.ctx, APP, { number: a.number, headSha: b.headSha })).toBe(false);
    env.forge.setDraft(env.repo, a.number, true);
    expect(await stillSlotted(env.ctx, APP, a)).toBe(false);
    env.setConfig(null);
    expect(await stillSlotted(env.ctx, APP, b)).toBe(false);
  });
});

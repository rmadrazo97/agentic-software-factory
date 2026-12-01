// Scenarios (u) and (y), plan-v0.2 §3.2 to §3.4, invariant 19: the session lane's number binds at
// the review step. Real `startService` (the session module wired after `run`), real Postgres,
// FakeForge, and the session review as a real run-less verify step in the ScriptedSandbox.
// (u) Lane number 2, three ready session pull requests: two get a review brief and
//     `factory/review-slot` success; the third has a pending status, no comment, no step row and
//     no `session-review` row. The first is merged; the third gets its brief. A slot lost during
//     the review step posts nothing for that head (§3.3).
// (y) Slack `needs-you` shows the waiting row; nothing is posted for it, nor for a slot change.
import { ownerMessage } from '@asf/slack/testing';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { ensureCliBuilt, factory } from './support/cli.js';
import { dropTemplates, hasDatabase } from './support/db.js';
import {
  expectVerifyOnly,
  killedItems,
  ownerMerges,
  sessionPr,
  sessionReviews,
  settleAndTick,
  slotState,
  verifyState,
} from './support/session.js';
import { startSlackDoor } from './support/slack.js';
import { World } from './support/world.js';

type NeedsYou = Awaited<ReturnType<World['client']['needsYou']>>;

type Row = NeedsYou['rows'][number];

function reviewRows(n: NeedsYou) {
  return n.rows.filter((r): r is Extract<Row, { kind: 'session-review' }> => r.kind === 'session-review');
}

function sessionRows(n: NeedsYou) {
  return n.rows.filter((r): r is Extract<Row, { kind: 'session-pr' }> => r.kind === 'session-pr');
}

describe.skipIf(!hasDatabase)('(u), (y) review slots of the session lane', () => {
  let w: World;
  beforeAll(ensureCliBuilt, 180_000);
  afterEach(async () => w?.close());
  afterAll(dropTemplates);

  it('(u) lane 2, three ready: two briefs, the third waits with no step, comment or reviewer row; a merge frees its slot', async () => {
    w = await World.create('u');
    const [a, b, c] = (await killedItems(w, 3)) as [
      { key: string; id: string },
      { key: string; id: string },
      { key: string; id: string },
    ];
    const prA = await sessionPr(w, a.key);
    const prB = await sessionPr(w, b.key);
    const prC = await sessionPr(w, c.key);

    await settleAndTick(w); // one review step per tick
    await w.tick();
    await w.tick();

    expect(await slotState(w, prA.headSha)).toBe('success');
    expect(await slotState(w, prB.headSha)).toBe('success');
    expect(await slotState(w, prC.headSha)).toBe('pending');
    expect(w.forge.statusDescription(w.repo, prC.headSha, 'factory/review-slot')).toMatch(
      /waiting for a review slot, 1 ahead/,
    );
    // Two review briefs on the reviewed heads, with factory/verify; nothing on the third.
    for (const pr of [prA, prB]) {
      const comments = w.forge.comments(w.repo, pr.number);
      expect(comments).toHaveLength(1);
      // The brief names the head it reviewed.
      expect(comments[0]).toContain(`Head \`${pr.headSha.slice(0, 12)}\``);
      expect(comments[0]).toContain('session pull request');
      expect(await verifyState(w, pr.headSha)).toBe('success');
    }
    expect(w.forge.comments(w.repo, prC.number)).toEqual([]);
    expect(await verifyState(w, prC.headSha)).toBeUndefined();
    expect(await w.store.listSessionVerifySteps(c.id, prC.headSha)).toEqual([]);
    expect(await sessionReviews(w)).toEqual([
      [prA.number, prA.headSha, 'posted'],
      [prB.number, prB.headSha, 'posted'],
    ]);
    // Each review was a real run-less verify step (verify tools only), fed through the MCP door.
    const verifies = w.sandbox.of('verify');
    expect(verifies).toHaveLength(2);
    expectVerifyOnly(w);
    expect(verifies.map((v) => v.input?.kind === 'verify' && v.input.headSha)).toEqual([prA.headSha, prB.headSha]);
    expect(verifies.every((v) => v.inputRefusal === undefined)).toBe(true);

    // needs-you, through the API and the real CLI: two reviewer rows, the third row waiting.
    const n = await w.client.needsYou({});
    expect(reviewRows(n).map((r) => r.prNumber)).toEqual([prA.number, prB.number]);
    const waiting = sessionRows(n).find((r) => r.prNumber === prC.number);
    expect(waiting?.states).toContain('waiting_slot');
    expect(waiting?.slot).toEqual({ ahead: 1, max: 2 });
    expect(n.sessionLane).toEqual([{ app: w.app, max: 2, held: 2, waiting: 1 }]);
    const cli = await factory(w, ['needs-you']);
    expect(cli.code).toBe(0);
    expect(cli.stdout).toContain('waiting for a review slot (1 ahead, lane of 2)');

    // The owner merges the first; the third takes the slot and gets its brief (its head was
    // seen long ago, so no new 2-minute wait).
    await ownerMerges(w, prA);
    await w.tick();
    expect(await slotState(w, prC.headSha)).toBe('success');
    expect(w.forge.comments(w.repo, prC.number)).toHaveLength(1);
    expect(await verifyState(w, prC.headSha)).toBe('success');
    expect((await sessionReviews(w)).at(-1)).toEqual([prC.number, prC.headSha, 'posted']);
    // The service merged nothing: the only merged pull request is the owner's.
    const states = await Promise.all([prA, prB, prC].map(async (p) => (await w.forge.getPR(w.repo, p.number)).state));
    expect(states).toEqual(['merged', 'open', 'open']);
    // No run was started for any of it.
    expect(await w.store.countRunsStartedSince(new Date(0))).toBe(0);
  }, 90_000);

  it('(u) a slot lost during the review step: nothing is posted for that head, the attempt is logged failed', async () => {
    w = await World.create('ulost');
    const [a, b, c] = (await killedItems(w, 3)) as [
      { key: string; id: string },
      { key: string; id: string },
      { key: string; id: string },
    ];
    // a: the lowest number, a draft for now; b and c hold the two slots (by number).
    const prA = await sessionPr(w, a.key, { draft: true });
    const prB = await sessionPr(w, b.key);
    const prC = await sessionPr(w, c.key);
    await settleAndTick(w); // b's review (one per tick)
    expect(w.forge.comments(w.repo, prB.number)).toHaveLength(1);
    // While c's review step runs, the owner makes a ready: by number a and b now hold the two
    // slots and c waits (§12 call 3).
    w.sandbox.duringNext('verify', () => w.forge.setDraft(w.repo, prA.number, false));
    await w.tick();
    expect(w.sandbox.of('verify')).toHaveLength(2);
    // c's step ran (one attempt spent), but c lost its slot during it: no brief, no factory/verify.
    expect(await w.store.listSessionVerifySteps(c.id, prC.headSha)).toHaveLength(1);
    expect(w.forge.comments(w.repo, prC.number)).toEqual([]);
    expect(await verifyState(w, prC.headSha)).toBeUndefined();
    expect((await sessionReviews(w)).at(-1)).toEqual([prC.number, prC.headSha, 'failed']);
    // The next tick shows it waiting, and a (now holding the slot) is due its own review.
    await w.tick();
    expect(await slotState(w, prC.headSha)).toBe('pending');
    expect(await slotState(w, prA.headSha)).toBe('success');
    const n = await w.client.needsYou({});
    expect(reviewRows(n).map((r) => r.prNumber)).not.toContain(prC.number);
  }, 90_000);

  it('(y) Slack needs-you shows the waiting row; nothing is posted for it or for a slot change', async () => {
    w = await World.create('y');
    const [a, b, c] = (await killedItems(w, 3)) as [
      { key: string; id: string },
      { key: string; id: string },
      { key: string; id: string },
    ];
    const prA = await sessionPr(w, a.key);
    await sessionPr(w, b.key);
    const prC = await sessionPr(w, c.key);
    await settleAndTick(w);
    await w.tick();
    expect(await slotState(w, prC.headSha)).toBe('pending');

    const d = await startSlackDoor(w);
    d.slack.take(); // the "connected" line; the first answer is the notifier's baseline

    await d.slack.deliver(ownerMessage('needs-you'));
    const reply = d.slack.take().join('\n');
    expect(reply).toContain('waiting for a review slot (1 ahead, lane of 2)');
    expect(reply).toContain(`#${prC.number}`);
    expect(await d.poll()).toEqual([]);

    // The owner sets the first back to draft: the third takes its slot and gets a review brief.
    // Neither the slot change nor the new `session-review` row is posted (pull, not push).
    w.forge.setDraft(w.repo, prA.number, true);
    await w.tick();
    expect(await slotState(w, prC.headSha)).toBe('success');
    expect(w.forge.comments(w.repo, prC.number)).toHaveLength(1);
    expect(await d.poll()).toEqual([]);

    // Asked for, the rows are there.
    await d.slack.deliver(ownerMessage('needs-you'));
    const after = d.slack.take().join('\n');
    expect(after).toContain(`Session review ${c.key}`);
    expect(after).not.toContain('waiting for a review slot');
  }, 90_000);
});

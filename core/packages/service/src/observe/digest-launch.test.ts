// V8-6: the digest's v0.8 fields and v0.7's month line (`digest-launch.ts`). inv-74, service side:
// at most eight rows per app, each with its count, strict shapes with no person key; numbers 4 and
// 7 absent under three reviewers. Number 6 reads each run's dollars from one source, so the month
// line and the block never count a dollar twice. One line per host session; the newest value note.
import { DigestViewSchema, type Run, type WorkItem } from '@asf/api';
import { afterEach, describe, expect, it } from 'vitest';
import type { ServiceContext } from '../context.js';
import { APP, APP_REPO, makeWorld, OWNER, type World } from '../value/testing/world.js';
import { weekBounds } from './digest-build.js';
import { budgetLine, launchDigest } from './digest-launch.js';

const WEEK = '2026-W48';
const { start, end } = weekBounds(WEEK);
const DAY = 86_400_000;
const inWeek = (d: number) => new Date(start.getTime() + d * DAY);
let w: World | null = null;
afterEach(async () => {
  await w?.cleanup();
  w = null;
});

/** A week with twelve merged changes (one reverted), one factory run merged, metered by usage. */
async function busyWeek(world: World): Promise<void> {
  world.people.set('p-owner', OWNER.id);
  world.activity.push({ person: 'p-owner', kind: 'merge', at: inWeek(1) });
  const shas: string[] = [];
  for (let i = 0; i < 12; i += 1)
    shas.push(await world.commitAt(APP_REPO, inWeek(0.5 + i * 0.4), `Change ${i} (#${10 + i})`));
  await world.commitAt(APP_REPO, inWeek(6), `Revert "Change 0"\n\nThis reverts commit ${shas[0]}.`);
  world.items.push({
    id: 'w1',
    key: 'GH-1',
    app: APP,
    state: 'merged',
    route: 'build',
    trackerId: '1',
  } as unknown as WorkItem);
  world.runs.push({
    id: 'r1',
    app: APP,
    workItemId: 'w1',
    prNumber: 21,
    headSha: 'a'.repeat(40),
    meterMode: 'usage',
    spendUsd: 3,
    reportedUsd: null,
  } as unknown as Run);
  world.row(
    { event: 'run.created', data: { trigger: 'request', briefId: 'b1' }, runId: 'r1', workItemId: 'w1' },
    inWeek(-30),
  );
  world.row(
    { event: 'run.created', data: { trigger: 'request', briefId: 'b1' }, runId: 'r1', workItemId: 'w1' },
    inWeek(0.2),
  );
  // The harness also reported dollars for the step: evidence only on a usage-metered run.
  world.row(
    {
      event: 'step.ended',
      data: {
        kind: 'build',
        state: 'ok',
        exitCode: 0,
        timedOut: false,
        turns: 3,
        reportedCostUsd: 5,
        permissionDenials: 0,
        errorCode: null,
        wallMs: 1000,
      },
      runId: 'r1',
      workItemId: 'w1',
    },
    inWeek(0.3),
  );
  world.row(
    {
      event: 'publish.done',
      data: { commit: 'b'.repeat(40), changedPaths: 1, prNumber: 21 },
      runId: 'r1',
      workItemId: 'w1',
    },
    inWeek(0.3),
  );
  world.row(
    {
      event: 'merge.decision',
      data: { tier: 'approve-merge', merged: true, check: 'merged', mergeSha: shas[3] as string },
      runId: 'r1',
      workItemId: 'w1',
    },
    inWeek(1.7),
  );
  world.forge.setReviewEvents(APP_REPO, 21, [{ userId: 1001, kind: 'review', at: inWeek(1) }]);
}

describe('heartbeats (inv-74)', () => {
  it('one block per app: rows with counts, at most eight, no person key; 4 and 7 absent under three reviewers', async () => {
    w = await makeWorld({ now: '2026-12-01T09:00:00Z' });
    // The PR exists on the fake forge only for review events: create it.
    await w.forge.pushAs(APP_REPO, 'factory/GH-1-r1', { authorId: 900001, files: { 'a.ts': '1\n' } });
    await w.forge.openPrAs(APP_REPO, { branch: 'factory/GH-1-r1', title: 'x', authorId: 900001 });
    await busyWeek(w);
    const out = await launchDigest(w.ctx, WEEK, start, end);
    const blocks = DigestViewSchema.shape.heartbeats.parse(out.heartbeats);
    expect(blocks).toHaveLength(1);
    const block = blocks?.[0];
    expect(block?.app).toBe(APP);
    expect(block?.rows.length).toBeLessThanOrEqual(8);
    expect(block?.rows.map((r) => r.n)).not.toContain(4);
    expect(block?.rows.map((r) => r.n)).not.toContain(7);
    for (const r of block?.rows ?? []) expect(Number.isInteger(r.count)).toBe(true);
    // Number 3: one of twelve changes reverted, from the forge mirror; the revert is a merged change too.
    expect(block?.rows.find((r) => r.n === 3)).toMatchObject({ count: 13, totals: { numerator: 1, denominator: 13 } });
    // Number 6: the run's metered dollars only, never the harness's figure beside them.
    expect(block?.rows.find((r) => r.n === 6)?.totals).toEqual({ numerator: 3, denominator: 1 });
    const text = JSON.stringify(out);
    expect(text).not.toContain(String(OWNER.id));
    expect(text).not.toContain(OWNER.login);
    expect(out.noOwner).toBeUndefined();
  });

  it('a mirror that cannot be read leaves the blocks out, never zeros', async () => {
    w = await makeWorld({ now: '2026-12-01T09:00:00Z' });
    w.forge.cleanup = async () => {};
    const ctx = {
      ...w.ctx,
      forge: { ...w.ctx.forge, mirror: () => Promise.reject(new Error('down')) },
    } as unknown as ServiceContext;
    const out = await launchDigest(ctx, WEEK, start, end);
    expect(out.heartbeats).toBeUndefined();
  });
});

describe('the lines below the block', () => {
  it('the no-owner line when the rule holds', async () => {
    w = await makeWorld({ now: '2026-12-01T09:00:00Z', codeowners: '' });
    expect((await launchDigest(w.ctx, WEEK, start, end)).noOwner).toEqual({ reason: 'nobody-named' });
  });

  it('the newest value note, and one line per host session', async () => {
    w = await makeWorld({ now: '2026-12-01T09:00:00Z' });
    for (const week of [12, 24]) {
      w.row(
        {
          event: 'value.note',
          data: {
            app: APP,
            week,
            path: `.factory/value/week-${week}.md`,
            prUrl: `https://github.com/acme/factory/pull/${week}`,
            governing: week === 12 ? 'cannot tell' : 'better',
            words: [],
          },
          runId: null,
          workItemId: null,
        },
        inWeek(week === 12 ? -60 : 2),
      );
    }
    const open = {
      kind: 'open',
      at: inWeek(1).toISOString(),
      account: 'operator-read',
      service: 'sshd',
      session: 4242,
    };
    w.row({ event: 'operator.access', data: open, runId: null, workItemId: null } as never, inWeek(1));
    w.row(
      {
        event: 'operator.access',
        data: { ...open, kind: 'close', at: new Date(inWeek(1).getTime() + 30 * 60_000).toISOString() },
        runId: null,
        workItemId: null,
      } as never,
      new Date(inWeek(1).getTime() + 30 * 60_000),
    );
    const out = await launchDigest(w.ctx, WEEK, start, end);
    expect(out.valueNote).toEqual({
      app: APP,
      week: 24,
      governing: 'better',
      prUrl: 'https://github.com/acme/factory/pull/24',
    });
    expect(out.operatorSessions).toHaveLength(1);
    expect(out.operatorSessions?.[0]).toMatchObject({ minutes: 30, unreadable: false });
  });
});

describe('v0.7’s month line', () => {
  it('the month from the budget’s own view, the queue now, the window’s expiries and notices', async () => {
    w = await makeWorld({ now: '2026-12-01T09:00:00Z' });
    const ctx = {
      ...w.ctx,
      budget: {
        view: () => ({
          route: 'anthropic-api',
          meterMode: 'usage',
          monthlyBudgetUsd: 400,
          monthSpentUsd: 123.45,
          monthCounted: true,
          providerLimitUsd: 500,
          tierUsd: null,
          checkedOn: null,
          prices: [],
        }),
      },
      store: { ...w.ctx.store, budgetQueued: async () => [{}, {}] },
    } as unknown as ServiceContext;
    w.row({ event: 'budget.notice', data: { kind: 'p80' }, runId: null, workItemId: null }, inWeek(2));
    w.row({ event: 'budget.notice', data: { kind: 'day' }, runId: null, workItemId: null }, inWeek(-3));
    w.row(
      {
        event: 'run.transition',
        data: { from: 'queued', to: 'cancelled', waitKind: null },
        runId: 'rq',
        workItemId: 'wq',
        reason: 'budget',
      },
      inWeek(3),
    );
    w.row(
      {
        event: 'run.transition',
        data: { from: 'queued', to: 'cancelled', waitKind: null },
        runId: 'rk',
        workItemId: 'wk',
        reason: 'killed',
      },
      inWeek(3),
    );
    const line = await budgetLine(ctx as never, start, end, w.clock.now());
    expect(DigestViewSchema.shape.budget.parse(line)).toEqual({
      monthlyBudgetUsd: 400,
      monthSpentUsd: 123.45,
      monthCounted: true,
      queued: 2,
      expired: 1,
      notices: ['p80'],
    });
  });

  it('null on seat (no view), as v0.7 prints it', async () => {
    w = await makeWorld({ now: '2026-12-01T09:00:00Z' });
    expect(await budgetLine(w.ctx as never, start, end, w.clock.now())).toBeNull();
  });
});

import type { ActionOutput, NeedsYouRow, OpenItemRow } from '@asf/api';
import { beforeEach, describe, expect, it } from 'vitest';
import { createNotifier, type Notifier } from './notifier.js';
import {
  briefRow,
  factoryStatus,
  itemStatus,
  memoryLogger,
  needsYou,
  openItem,
  PR_URL,
  runPrRow,
  sessionPrRow,
} from './testing/fixtures.js';
import { createStubApi, type StubApi } from './testing/stub-api.js';

let stub: StubApi;
let posts: string[];
let notifier: Notifier;
let rows: NeedsYouRow[];
let items: OpenItemRow[];
let needsOver: Partial<ActionOutput<'needsYou'>>;

beforeEach(() => {
  stub = createStubApi();
  posts = [];
  rows = [];
  items = [];
  needsOver = {};
  stub.on('needsYou', () => needsYou(rows, needsOver));
  stub.on('status', (i) =>
    i.key
      ? itemStatus({ item: { key: i.key, state: 'merged', prNumber: 12, prUrl: PR_URL } })
      : factoryStatus({ items }),
  );
  notifier = createNotifier({
    api: stub.client(),
    post: async (t) => {
      posts.push(t);
      return true;
    },
    logger: memoryLogger(),
  });
});

async function tick(): Promise<string[]> {
  await notifier.tick();
  return posts.splice(0, posts.length);
}

describe('baseline and de-duplication', () => {
  it('the first answer is the baseline: one connected line, no diff', async () => {
    rows = [briefRow(), runPrRow()];
    items = [openItem({ state: 'in_review' })];
    expect(await tick()).toEqual(['Factory door connected. I will post changes here. Type `help` for commands.']);
  });

  it('the same answer twice posts nothing', async () => {
    rows = [briefRow(), runPrRow(), sessionPrRow()];
    items = [openItem({ state: 'in_review', runState: 'waiting', waitKind: 'review' })];
    await tick();
    expect(await tick()).toEqual([]);
    expect(await tick()).toEqual([]);
  });

  it('a change is posted once, not again on the next poll', async () => {
    await tick();
    rows = [runPrRow()];
    expect(await tick()).toHaveLength(1);
    expect(await tick()).toEqual([]);
  });

  it('a field outside the compared ones (title, updatedAt) does not post', async () => {
    items = [openItem({ state: 'running', title: null })];
    await tick();
    items = [openItem({ state: 'running', title: 'Now titled', updatedAt: '2026-11-30T11:00:00.000Z' })];
    expect(await tick()).toEqual([]);
  });

  it('overlapping ticks run once', async () => {
    await Promise.all([notifier.tick(), notifier.tick()]);
    expect(stub.callsOf('needsYou')).toHaveLength(1);
  });
});

describe('changes', () => {
  beforeEach(async () => {
    items = [openItem({ key: 'ASF-1', state: 'created' })];
    await tick();
  });

  it('a new brief row posts the accept hand-over: counts and the CLI command, no brief text', async () => {
    rows = [briefRow({ questionCount: 1 })];
    items = [openItem({ key: 'ASF-1', state: 'triaged', title: 'Add a --json flag to the export command' })];
    const p = await tick();
    expect(p).toEqual([
      'ASF-1 → triaged',
      'ASF-1 brief ready · “Add a --json flag to the export command” · route direct · 2 acceptance criteria · 1 question\nRead the whole brief and accept it on the CLI: `factory accept ASF-1`',
    ]);
  });

  it('a brief on a route that needs v0.3 says so and offers no accept command', async () => {
    rows = [briefRow({ route: 'spec', acceptable: false })];
    const [p] = await tick();
    expect(p).toContain('needs v0.3');
    expect(p).not.toContain('factory accept');
  });

  it('state transitions post state, run state, tier and the PR link', async () => {
    items = [openItem({ state: 'queued' })];
    expect(await tick()).toEqual(['ASF-1 → queued']);
    items = [openItem({ state: 'running', runState: 'running' })];
    expect(await tick()).toEqual(['ASF-1 → running · run running']);
    items = [
      openItem({
        state: 'in_review',
        runState: 'waiting',
        waitKind: 'review',
        tier: 'full-review',
        prNumber: 12,
        prUrl: PR_URL,
      }),
    ];
    rows = [runPrRow()];
    expect(await tick()).toEqual([
      `ASF-1 → in_review · run waiting (review) · tier full-review · <${PR_URL}|PR #12>`,
      `Needs you: ASF-1 pull request · tier full-review · run waiting (review) · “Add a --json flag to the export command” · <${PR_URL}|PR #12>`,
    ]);
  });

  it('an item that leaves the open list gets its final state from status <key>', async () => {
    rows = [runPrRow()];
    await tick();
    items = [];
    rows = [];
    expect(await tick()).toEqual([`ASF-1 → merged · <${PR_URL}|PR #12>`, 'Cleared: ASF-1 PR #12 (tier full-review).']);
    expect(stub.callsOf('status').at(-1)?.body).toEqual({ key: 'ASF-1' });
  });

  it('a new item already past created is posted; a new created item is not (its requester has the key)', async () => {
    items = [openItem({ key: 'ASF-1' }), openItem({ key: 'ASF-2', state: 'created' })];
    expect(await tick()).toEqual([]);
    items = [openItem({ key: 'ASF-1' }), openItem({ key: 'ASF-2' }), openItem({ key: 'ASF-3', state: 'failed' })];
    expect(await tick()).toEqual(['ASF-3 → failed']);
  });

  it('session rows stay while the forge does not answer (missing, not cleared)', async () => {
    rows = [sessionPrRow()];
    const added = await tick();
    expect(added[0]).toContain('Session PR ASF-2 my-app');
    expect(added[0]).toContain('shares 1 file with other PRs');
    expect(added[0]).not.toContain('secret-path');
    rows = [];
    needsOver = { forgeUnavailable: true };
    expect(await tick()).toEqual([]);
    needsOver = {};
    expect(await tick()).toEqual(['Cleared: session PR #7 on my-app.']);
  });

  it('service outage: one line when it stops answering, one when it is back, then the diff', async () => {
    stub.down = true;
    expect(await tick()).toEqual(['The factory service stopped answering. I will post again when it is back.']);
    expect(await tick()).toEqual([]);
    stub.down = false;
    items = [openItem({ state: 'queued' })];
    expect(await tick()).toEqual(['The factory service is answering again.', 'ASF-1 → queued']);
  });
});

it('a service that is down at start: connected line says so; the first answer becomes the baseline', async () => {
  stub.down = true;
  expect(await tick()).toEqual(['Factory door connected, but the factory service is not answering yet.']);
  stub.down = false;
  rows = [runPrRow()];
  expect(await tick()).toEqual(['The factory service is answering again.']);
  expect(await tick()).toEqual([]);
});

it('start polls on an interval until stop', async () => {
  const n = createNotifier({ api: stub.client(), post: async () => true, logger: memoryLogger(), intervalMs: 5 });
  await n.start();
  await new Promise((r) => setTimeout(r, 40));
  n.stop();
  const count = stub.callsOf('needsYou').length;
  expect(count).toBeGreaterThan(1);
  await new Promise((r) => setTimeout(r, 30));
  expect(stub.callsOf('needsYou').length).toBeLessThanOrEqual(count + 1);
});

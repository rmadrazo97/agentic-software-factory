// Context pull request split (docs/context/context-pr-split.md, WP4), against FakeForge and a store of
// runs, items and log rows. Nothing writes `context.held` until WP5, so each case writes the row and
// pushes the branch itself. Criteria 9, 10, 11, 17, 18, 19, 20 and 24 of section 7.
import {
  type BriefUndo,
  contextRunBranch,
  type EffectiveConfig,
  type LogEntryInput,
  parseLogEntry,
  type Repo,
  type Run,
  type RunLogEntry,
  type WorkItem,
} from '@asf/api';
import type { BranchRules } from '@asf/seams';
import { FakeForge } from '@asf/seams/fakes';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { effectiveConfig } from '../review/testing/context.js';
import { readSplits } from './split-facts.js';
import { contextSplitPass, newSplitPassMemory, type SplitPassMemory } from './split-pass.js';

const REPO: Repo = { owner: 'acme', name: 'shop' };
const SILENT = { info: () => undefined, warn: () => undefined, error: () => undefined };
const NOW = new Date('2026-12-22T10:00:00Z');
const DAY = 24 * 60 * 60 * 1000;
const NO_REVIEW: BranchRules = {
  requiresPR: true,
  approvals: 0,
  codeOwnerReview: false,
  appCanBypass: false,
  requiredChecks: ['ci'],
  blocksForcePush: true,
  blocksDeletion: true,
};

// FakeForge runs real git: a case with several runs takes seconds.
vi.setConfig({ testTimeout: 30_000 });

let forge: FakeForge | null = null;
afterEach(async () => {
  await forge?.cleanup();
  forge = null;
});

function configured(on: boolean): EffectiveConfig {
  const c = effectiveConfig(REPO, 'a'.repeat(40));
  return {
    ...c,
    policy: {
      ...c.policy,
      apps: { 'my-app': { triggers: ['request'], reviews: 'optional' } },
      ...(on ? { context: { autoMerge: true } } : {}),
    },
  } as EffectiveConfig;
}

function memoryStore(clock: { now: Date }) {
  const runs = new Map<string, Run>();
  const items = new Map<string, WorkItem>();
  const log: RunLogEntry[] = [];
  const undos: { key: string; undo: BriefUndo }[] = [];
  return {
    runs,
    items,
    log,
    undos,
    store: {
      getRuns: async (ids: readonly string[]) => ids.flatMap((id) => (runs.has(id) ? [runs.get(id) as Run] : [])),
      getWorkItems: async (ids: readonly string[]) =>
        ids.flatMap((id) => (items.has(id) ? [items.get(id) as WorkItem] : [])),
      mergedUndos: async () => undos,
      appendLog: async (e: LogEntryInput) => {
        log.push({ ...(parseLogEntry(e) as LogEntryInput), id: log.length + 1, at: clock.now } as RunLogEntry);
        return log.length;
      },
      digestRows: async (i: { from: Date; to: Date; events?: readonly string[] }) =>
        log.filter((r) => r.at >= i.from && r.at < i.to && (i.events === undefined || i.events.includes(r.event))),
    },
  };
}

async function world(o: { on?: boolean } = {}) {
  const f = new FakeForge();
  forge = f;
  f.mergeGuard = false;
  await f.addRepo(REPO, { 'src/index.ts': 'export {};\n' });
  const main = (await f.defaultBranch(REPO)).name;
  f.setBranchRules(REPO, main, { ...NO_REVIEW });
  const clock = { now: NOW };
  const mem = memoryStore(clock);
  let config = configured(o.on ?? true);
  const logs: { event: string; fields?: Record<string, unknown> }[] = [];
  const ctx = {
    store: mem.store,
    forge: f,
    log: { ...SILENT, info: (event: string, fields?: Record<string, unknown>) => logs.push({ event, fields }) },
    clock: { now: () => clock.now },
  } as unknown as Parameters<typeof contextSplitPass>[0];
  const passMem: SplitPassMemory = newSplitPassMemory();
  let n = 0;

  /** A run with a code pull request and a held context branch; `merge` merges its code as a person. */
  async function heldRun(
    i: {
      merge?: 'person' | 'none' | 'closed';
      runState?: Run['state'];
      itemState?: WorkItem['state'];
      endedDaysAgo?: number;
      /** Hold the notes for another code head than the merged one (a later step's). */
      otherCodeHead?: boolean;
    } = {},
  ) {
    n += 1;
    const key = `ABC-${n}`;
    const runId = `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
    const itemId = `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
    const codeBranch = `factory/${key}`;
    const codeHead = await f.pushAs(REPO, codeBranch, {
      authorId: f.appId,
      files: { [`src/${key}.ts`]: 'export const x = 1;\n' },
    });
    const codePr = await f.openOrUpdatePR(REPO, { branch: codeBranch, title: key, body: '' });
    const branch = contextRunBranch(key, runId);
    const ctxHead = await f.pushAs(REPO, branch, {
      authorId: f.appId,
      files: { [`context/recent/2026-12-20-${key}.md`]: `# ${key}\n\n- learned: run the tests\n` },
    });
    const merge = i.merge ?? 'person';
    if (merge === 'person') await f.mergeByOwner(REPO, codePr.number, codeHead, key);
    if (merge === 'closed') await f.closePr(REPO, codePr.number);
    const done = merge === 'person';
    const run = {
      id: runId,
      workItemId: itemId,
      app: 'my-app',
      state: i.runState ?? (done ? 'done' : merge === 'closed' ? 'cancelled' : 'waiting'),
      branch: codeBranch,
      headSha: codeHead,
      prNumber: codePr.number,
    } as Run;
    const item = {
      id: itemId,
      key,
      app: 'my-app',
      state: i.itemState ?? (done ? 'merged' : merge === 'closed' ? 'cancelled' : 'in_review'),
      updatedAt: new Date(clock.now.getTime() - (i.endedDaysAgo ?? 0) * DAY),
    } as WorkItem;
    mem.runs.set(runId, run);
    mem.items.set(itemId, item);
    await mem.store.appendLog({
      workItemId: itemId,
      runId,
      stepId: null,
      reason: null,
      actor: 'service',
      event: 'context.held',
      data: { branch, headSha: ctxHead, codeHeadSha: i.otherCodeHead ? 'f'.repeat(40) : codeHead },
      decision: 'info',
    });
    return { key, runId, itemId, branch, ctxHead, codePr: codePr.number, codeHead, run, item };
  }

  const pass = async () => contextSplitPass(ctx, passMem, config, await readSplits(mem.store, clock.now));
  const rows = (event: string) => mem.log.filter((r) => r.event === event);
  const openContextPrs = async () =>
    (await f.listOpenPRs(REPO)).filter((p) => p.headRef.startsWith('factory/context-run/'));
  return {
    f,
    mem,
    clock,
    logs,
    heldRun,
    pass,
    rows,
    openContextPrs,
    setOn: (on: boolean) => {
      config = configured(on);
    },
  };
}

describe('context split pass: open after the code merged (3.3)', () => {
  it('opens one context pull request from the run branch, notes only, and stores a context.split row (10)', async () => {
    const w = await world();
    const r = await w.heldRun();
    await w.pass();
    const open = await w.openContextPrs();
    expect(open).toHaveLength(1);
    expect(open[0]?.headRef).toBe(r.branch);
    expect(open[0]?.files).toEqual([`context/recent/2026-12-20-${r.key}.md`]);
    const text = w.f.prText(REPO, open[0]?.number as number);
    expect(text.title).toBe(`Notes for ${r.key} (after #${r.codePr})`);
    expect(text.body).not.toContain('learned');
    expect(w.rows('context.split').map((x) => x.data)).toEqual([
      { branch: r.branch, headSha: r.ctxHead, pr: open[0]?.number, codePr: r.codePr, notes: 1 },
    ]);
    // A second pass opens nothing more and writes no second row.
    await w.pass();
    expect(await w.openContextPrs()).toHaveLength(1);
    expect(w.rows('context.split')).toHaveLength(1);
  });

  it('before the code merges, nothing opens (9)', async () => {
    const w = await world();
    await w.heldRun({ merge: 'none' });
    await w.pass();
    expect(await w.openContextPrs()).toHaveLength(0);
    expect(w.rows('context.split')).toHaveLength(0);
  });

  it('a failed run whose pull request a person merged still opens its context pull request (11)', async () => {
    const w = await world();
    await w.heldRun({ runState: 'failed', itemState: 'failed' });
    await w.pass();
    expect(await w.openContextPrs()).toHaveLength(1);
    expect(w.rows('context.split')).toHaveLength(1);
  });

  it('a code pull request closed unmerged opens none (17)', async () => {
    const w = await world();
    await w.heldRun({ merge: 'closed' });
    await w.pass();
    expect(await w.openContextPrs()).toHaveLength(0);
    expect(w.rows('context.split')).toHaveLength(0);
  });

  it('a branch head other than the held one opens none; seen on two passes, the notes are lost (3.2, 3.7)', async () => {
    const w = await world();
    const r = await w.heldRun();
    await w.f.pushAs(REPO, r.branch, { authorId: 99, files: { 'context/recent/x.md': 'pushed by someone\n' } });
    await w.pass();
    expect(await w.openContextPrs()).toHaveLength(0);
    expect(w.logs.some((l) => l.event === 'context.split_waiting' && l.fields?.why === 'head-moved')).toBe(true);
    // One sight may be a push in flight: no row yet. The second ends the split, so needs-you shows it.
    expect(w.rows('context.held_lost')).toHaveLength(0);
    await w.pass();
    expect(w.rows('context.held_lost').map((x) => x.data)).toEqual([{ reason: 'head-moved' }]);
    await w.pass();
    expect(w.rows('context.held_lost')).toHaveLength(1);
    expect(await w.openContextPrs()).toHaveLength(0);
  });

  it('a merged run that ended more than 30 days ago opens none and ends expired, once (3.7)', async () => {
    const w = await world();
    await w.heldRun({ endedDaysAgo: 31 });
    await w.pass();
    await w.pass();
    expect(await w.openContextPrs()).toHaveLength(0);
    expect(w.rows('context.split_ended').map((x) => x.data)).toEqual([{ reason: 'expired' }]);
  });

  it('a run not known merged that ended more than 30 days ago gets no row', async () => {
    const w = await world();
    await w.heldRun({ merge: 'closed', endedDaysAgo: 31 });
    await w.pass();
    expect(w.rows('context.split_ended')).toHaveLength(0);
  });

  it('hand merges: past the lookup cap, the least recently read go first, so none is starved (11)', async () => {
    const w = await world();
    for (let i = 0; i < 12; i++) await w.heldRun({ merge: 'none', runState: 'failed', itemState: 'failed' });
    await w.heldRun({ runState: 'failed', itemState: 'failed' });
    await w.pass();
    expect(w.rows('context.split')).toHaveLength(0);
    // One pass later the "not merged" answers have expired; the three not yet read go first.
    w.clock.now = new Date(w.clock.now.getTime() + 5 * 60 * 1000);
    await w.pass();
    expect(w.rows('context.split')).toHaveLength(1);
    expect(await w.openContextPrs()).toHaveLength(1);
  }, 120_000);

  it('an open that fails once succeeds on a later pass (10)', async () => {
    const w = await world();
    await w.heldRun();
    const real = w.f.openOrUpdatePR.bind(w.f);
    let calls = 0;
    w.f.openOrUpdatePR = async (repo, i) => {
      calls += 1;
      if (calls === 1) throw new Error('forge down');
      return real(repo, i);
    };
    await w.pass();
    expect(w.rows('context.split')).toHaveLength(0);
    await w.pass();
    expect(w.rows('context.split')).toHaveLength(1);
    expect(await w.openContextPrs()).toHaveLength(1);
  });

  it('with the setting turned off, a held branch still opens after the code merges (24)', async () => {
    const w = await world({ on: false });
    await w.heldRun();
    await w.pass();
    expect(await w.openContextPrs()).toHaveLength(1);
  });

  it('never merges: the factory makes no merge call', async () => {
    const w = await world();
    await w.heldRun();
    const before = w.f.merges.length;
    await w.pass();
    await w.pass();
    expect(w.f.merges.length).toBe(before);
  });
});

describe('context split pass: take-back, close and merge by a person (3.6)', () => {
  it('taken back before the open: none opens (18)', async () => {
    const w = await world();
    const r = await w.heldRun();
    w.mem.undos.push({ key: 'ABC-99', undo: { kind: 'take-back', key: r.key } as BriefUndo });
    await w.pass();
    expect(await w.openContextPrs()).toHaveLength(0);
  });

  it('taken back while open: the service closes it and writes taken-back (18)', async () => {
    const w = await world();
    const r = await w.heldRun();
    await w.pass();
    w.mem.undos.push({ key: 'ABC-99', undo: { kind: 'take-back', key: r.key } as BriefUndo });
    await w.pass();
    expect(await w.openContextPrs()).toHaveLength(0);
    expect(w.rows('context.split_ended').map((x) => x.data)).toEqual([{ reason: 'taken-back' }]);
  });

  it('taken back while open, with no closePR: it stays open and nothing is written (18)', async () => {
    const w = await world();
    const r = await w.heldRun();
    await w.pass();
    (w.f as { closePR?: unknown }).closePR = undefined;
    w.mem.undos.push({ key: 'ABC-99', undo: { kind: 'take-back', key: r.key } as BriefUndo });
    await w.pass();
    expect(await w.openContextPrs()).toHaveLength(1);
    expect(w.rows('context.split_ended')).toHaveLength(0);
    // A person closes it: the row says taken-back.
    const [open] = await w.openContextPrs();
    await w.f.closePr(REPO, open?.number as number);
    await w.pass();
    expect(w.rows('context.split_ended').map((x) => x.data)).toEqual([{ reason: 'taken-back' }]);
  });

  it('closed by a person: declined, and never reopened (19)', async () => {
    const w = await world();
    await w.heldRun();
    await w.pass();
    const [open] = await w.openContextPrs();
    await w.f.closePr(REPO, open?.number as number);
    await w.pass();
    await w.pass();
    expect(w.rows('context.split_ended').map((x) => x.data)).toEqual([{ reason: 'declined' }]);
    expect(await w.openContextPrs()).toHaveLength(0);
    expect(w.rows('context.split')).toHaveLength(1);
  });

  it('closed before its row was written (a crash): never reopened, declined', async () => {
    const w = await world();
    const r = await w.heldRun();
    const pr = await w.f.openOrUpdatePR(REPO, { branch: r.branch, title: 't', body: '' });
    await w.f.closePr(REPO, pr.number);
    await w.pass();
    expect(await w.openContextPrs()).toHaveLength(0);
    expect(w.rows('context.split_ended').map((x) => x.data)).toEqual([{ reason: 'declined' }]);
  });

  it('merged by a person: merged-by-person', async () => {
    const w = await world();
    await w.heldRun();
    await w.pass();
    const [open] = await w.openContextPrs();
    await w.f.mergeByOwner(REPO, open?.number as number, open?.headSha as string, 'notes');
    await w.pass();
    expect(w.rows('context.split_ended').map((x) => x.data)).toEqual([{ reason: 'merged-by-person' }]);
  });
});

describe("context split pass: only the App's own pull request on the notes branch counts", () => {
  const STRANGER = 4242;

  it("a stranger's closed pull request on the branch is not a decline: the App opens its own", async () => {
    const w = await world();
    const r = await w.heldRun();
    const theirs = await w.f.openPrAs(REPO, { branch: r.branch, title: 'mine now', authorId: STRANGER });
    await w.f.closePr(REPO, theirs.number);
    await w.pass();
    expect(w.rows('context.split_ended')).toHaveLength(0);
    const open = await w.openContextPrs();
    expect(open).toHaveLength(1);
    expect(open[0]?.authorId).toBe(w.f.appId);
    expect(w.rows('context.split').map((x) => (x.data as { pr: number }).pr)).toEqual([open[0]?.number]);
  });

  it("a stranger's merged pull request on the branch is not remembered", async () => {
    const w = await world();
    const r = await w.heldRun();
    const theirs = await w.f.openPrAs(REPO, { branch: r.branch, title: 'mine now', authorId: STRANGER });
    await w.f.mergeByOwner(REPO, theirs.number, r.ctxHead, 'theirs');
    await w.pass();
    expect(w.rows('context.split_ended')).toHaveLength(0);
  });

  it("a stranger's open pull request on the branch is never adopted: the notes wait, its text untouched", async () => {
    const w = await world();
    const r = await w.heldRun();
    const theirs = await w.f.openPrAs(REPO, { branch: r.branch, title: 'mine now', authorId: STRANGER, body: 'b' });
    await w.pass();
    await w.pass();
    expect(w.rows('context.split')).toHaveLength(0);
    expect(w.f.prText(REPO, theirs.number)).toEqual({ title: 'mine now', body: 'b' });
    expect(w.logs.some((l) => l.event === 'context.split_waiting' && l.fields?.why === 'foreign-pr')).toBe(true);
    // Closed by them: it says nothing, and the App opens its own.
    await w.f.closePr(REPO, theirs.number);
    await w.pass();
    expect(w.rows('context.split_ended')).toHaveLength(0);
    const open = await w.openContextPrs();
    expect(open.map((p) => p.authorId)).toEqual([w.f.appId]);
  });

  it('an open pull request onto another base is never adopted', async () => {
    const w = await world();
    const r = await w.heldRun();
    const theirs = await w.f.openPrAs(REPO, { branch: r.branch, title: 'x', authorId: w.f.appId });
    w.f.setPrBase(REPO, theirs.number, 'release');
    await w.pass();
    expect(w.rows('context.split')).toHaveLength(0);
    expect(w.logs.some((l) => l.event === 'context.split_waiting' && l.fields?.why === 'foreign-pr')).toBe(true);
  });
});

describe('context split pass: the cap of 3.7 (20)', () => {
  it('a fourth factory-mergeable one waits while three are open; one that waits for a person opens', async () => {
    const w = await world({ on: true });
    for (let i = 0; i < 4; i++) await w.heldRun();
    await w.pass();
    expect(await w.openContextPrs()).toHaveLength(3);
    expect(w.logs.filter((l) => l.event === 'context.split_waiting' && l.fields?.why === 'cap')).toHaveLength(1);
    // Notes held for a later code head than the merged one wait for a person: they do not count.
    await w.heldRun({ otherCodeHead: true });
    await w.pass();
    expect(await w.openContextPrs()).toHaveLength(4);
    // One of the three ends: the waiting fourth opens.
    const [first] = await w.openContextPrs();
    await w.f.closePr(REPO, first?.number as number);
    await w.pass();
    expect(await w.openContextPrs()).toHaveLength(4);
    expect(w.rows('context.split')).toHaveLength(5);
  }, 60_000);

  it('with the setting off none may be merged by the factory, so none counts (24)', async () => {
    const w = await world({ on: false });
    for (let i = 0; i < 4; i++) await w.heldRun();
    await w.pass();
    expect(await w.openContextPrs()).toHaveLength(4);
  }, 60_000);
});

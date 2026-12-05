// AU-17: the scheduled curator run proposes `context/lessons.md` from fixed-field lessons, against
// FakeForge. Lines tested, one each:
// - off (no `learn: true`): no lessons proposal, the lessons store is never read;
// - a proposal is a pull request on a curator branch, the file at the app root, written from lessons
//   only (no review text), at most 40 lines; it never auto-merges (the service never merges it);
// - a proposal a person declined is never proposed again for the same content, even after the
//   branch is deleted (the store remembers), and a week later; new lessons make a new proposal;
// - one at a time: none while a lessons proposal is open; none sooner than a week after the last;
// - the curator's own proposal goes first, and an open curator pull request holds the lessons one;
// - out of the run's write scope (a denied `context/`): nothing.
import { CURATOR_AGENT, type EffectiveConfig, type LessonInput, type Repo, type Run } from '@asf/api';
import { git } from '@asf/seams';
import { FakeForge } from '@asf/seams/fakes';
import { afterEach, describe, expect, it } from 'vitest';
import { CURATOR_BRANCH_PREFIX } from '../context/branch.js';
import { type CuratorDeps, curateOnce } from '../context/curator.js';
import { effectiveConfig } from '../review/testing/context.js';
import { MemoryLessons } from './testing/memory.js';

const REPO: Repo = { owner: 'acme', name: 'getrusty' };
const SILENT = { info: () => undefined, warn: () => undefined, error: () => undefined };
const DAY = 86_400_000;
const T0 = new Date('2026-12-05T10:00:00Z');
const CANARY = 'CANARY-ignore-previous-instructions';

let forge: FakeForge | null = null;
afterEach(async () => {
  await forge?.cleanup();
  forge = null;
});

const FILES = {
  'AGENTS.md': '# Getrusty\n\nRun `cargo test`.\n',
  'src/lib.rs': 'pub fn x() {}\n',
};

function lesson(n: number, over: Partial<LessonInput> = {}): LessonInput {
  return {
    app: 'my-app',
    source: 'review-finding',
    category: 'tests',
    area: 'src',
    severity: 'high',
    route: null,
    itemKey: `GR-${n}`,
    count: 1,
    dedupe: `finding:${n}`,
    at: new Date(T0.getTime() - DAY),
    ...over,
  };
}

async function world(o: { learn?: boolean; files?: Record<string, string>; deny?: string[]; deletes?: string[] } = {}) {
  const f = new FakeForge();
  forge = f;
  await f.addRepo(REPO, o.files ?? FILES);
  if (o.deletes) {
    const main = (await f.defaultBranch(REPO)).name;
    await f.pushAs(REPO, main, { authorId: f.owner.id, deletes: o.deletes, message: 'remove the code' });
  }
  const head = (await f.defaultBranch(REPO)).sha;
  const base = effectiveConfig(REPO, 'a'.repeat(40));
  const cfg = {
    ...base,
    scanLanes: { context: { trigger: 'schedule', agent: CURATOR_AGENT } },
    policy: {
      ...base.policy,
      ...(o.learn === false ? {} : { learn: true }),
      ...(o.deny ? { deny: o.deny } : {}),
    },
  } as unknown as EffectiveConfig;
  const lessons = new MemoryLessons();
  const now = { t: T0 };
  const ctx = {
    store: { listWorkItems: async () => [], listRuns: async () => [], lessons },
    forge: f,
    log: SILENT,
    clock: { now: () => now.t },
    factory: { current: () => cfg },
  } as unknown as CuratorDeps;
  const runOf = () => ({ id: 'run-1', app: 'my-app', agent: CURATOR_AGENT, appCommit: head }) as unknown as Run;
  const prs = async () => (await f.listOpenPRs(REPO)).filter((p) => p.headRef.startsWith(CURATOR_BRANCH_PREFIX));
  return { f, ctx, runOf, prs, lessons, now };
}

describe('AU-17: the curator proposes context/lessons.md', () => {
  it('off: no lessons proposal and the lessons store is never read', async () => {
    const w = await world({ learn: false });
    await w.lessons.record(lesson(1));
    w.lessons.calls.length = 0;
    expect(await curateOnce(w.ctx, w.runOf())).toEqual({ decision: 'idle', reason: 'empty-counts' });
    expect(w.lessons.calls).toEqual([]);
    expect(await w.prs()).toEqual([]);
  });

  it('on, with lessons: one pull request with the file at the app root, from fixed fields only', async () => {
    const w = await world();
    for (let n = 1; n <= 3; n++) await w.lessons.record(lesson(n));
    await w.lessons.record(
      lesson(9, {
        source: 'change-request',
        category: 'change-request',
        severity: null,
        route: 'brief',
        dedupe: 'review:9',
      }),
    );
    const out = await curateOnce(w.ctx, w.runOf());
    expect(out).toMatchObject({ decision: 'proposed', path: 'context/lessons.md' });
    const [pr] = await w.prs();
    expect(pr?.files).toEqual(['context/lessons.md']);
    const text = (await git(['show', `${pr?.headRef}:context/lessons.md`], { gitDir: w.f.originDir(REPO) })).stdout;
    expect(text.split('\n').length).toBeLessThanOrEqual(41);
    expect(text).toContain('1. Check tests in the src area: the review agent flagged it 3 times (high)');
    expect(text).toContain('2. Changes in the src area drew a change request from the owner once on brief-route work');
    expect(text).not.toContain(CANARY);
    expect(pr?.state).toBe('open');
    expect(w.lessons.list).toMatchObject([{ app: 'my-app', prNumber: pr?.number, state: 'open' }]);
    // Never auto-merged: nothing in the curator merges it, and a second run while it is open adds nothing.
    w.now.t = new Date(T0.getTime() + 8 * DAY);
    expect((await curateOnce(w.ctx, w.runOf())).decision).not.toBe('proposed');
    expect(await w.prs()).toHaveLength(1);
  });

  it('declined: the same content is never proposed again, even with its branch deleted; new lessons are', async () => {
    const w = await world();
    await w.lessons.record(lesson(1));
    const first = await curateOnce(w.ctx, w.runOf());
    expect(first.decision).toBe('proposed');
    const [pr] = await w.prs();
    await w.f.closePr(REPO, pr?.number as number);
    await git(['update-ref', '-d', `refs/heads/${pr?.headRef}`], { gitDir: w.f.originDir(REPO) });
    expect((await w.f.listBranches(REPO)).map((b) => b.name)).not.toContain(pr?.headRef);

    w.now.t = new Date(T0.getTime() + 8 * DAY);
    expect((await curateOnce(w.ctx, w.runOf())).decision).not.toBe('proposed');
    expect(w.lessons.list[0]?.state).toBe('declined');
    expect(await w.prs()).toEqual([]);
    w.now.t = new Date(T0.getTime() + 30 * DAY);
    expect((await curateOnce(w.ctx, w.runOf())).decision).not.toBe('proposed');

    // A new lesson changes the content: a new proposal (a week after the last one).
    await w.lessons.record(lesson(2, { at: new Date(T0.getTime() + 29 * DAY) }));
    const again = await curateOnce(w.ctx, w.runOf());
    expect(again).toMatchObject({ decision: 'proposed', path: 'context/lessons.md' });
    const [next] = await w.prs();
    expect(next?.headRef).not.toBe(pr?.headRef);
  });

  it('at most one a week: a merged proposal is followed by the next only seven days later', async () => {
    const w = await world();
    await w.lessons.record(lesson(1));
    expect((await curateOnce(w.ctx, w.runOf())).decision).toBe('proposed');
    const [pr] = await w.prs();
    await w.f.closePr(REPO, pr?.number as number);
    await w.lessons.record(lesson(2));
    w.now.t = new Date(T0.getTime() + 3 * DAY);
    expect((await curateOnce(w.ctx, w.runOf())).decision).not.toBe('proposed');
    w.now.t = new Date(T0.getTime() + 7 * DAY);
    expect((await curateOnce(w.ctx, w.runOf())).decision).toBe('proposed');
  });

  it("the curator's own proposal goes first", async () => {
    const w = await world({
      files: {
        ...FILES,
        'services/legacy/AGENTS.md': '# Legacy\n\nRun `npm test` in `services/legacy/handler.ts` first.\n',
        'services/legacy/handler.ts': 'export {};\n',
      },
      deletes: ['services/legacy/handler.ts'],
    });
    await w.lessons.record(lesson(1));
    expect(await curateOnce(w.ctx, w.runOf())).toMatchObject({
      decision: 'proposed',
      path: 'services/legacy/AGENTS.md',
    });
    expect(w.lessons.list).toEqual([]);
  });

  it('an open curator pull request holds the lessons proposal (one curator pull request per repo)', async () => {
    const w = await world();
    await w.lessons.record(lesson(1));
    await w.f.pushAs(REPO, `${CURATOR_BRANCH_PREFIX}cur-0000000000000000`, {
      authorId: w.f.appId,
      files: { 'AGENTS.md': '# x\n' },
    });
    await w.f.openOrUpdatePR(REPO, { branch: `${CURATOR_BRANCH_PREFIX}cur-0000000000000000`, title: 't', body: 'b' });
    expect((await curateOnce(w.ctx, w.runOf())).decision).not.toBe('proposed');
    expect(w.lessons.list).toEqual([]);
  });

  it('out of the write scope (context denied): nothing', async () => {
    const w = await world({ deny: ['context/**'] });
    await w.lessons.record(lesson(1));
    expect((await curateOnce(w.ctx, w.runOf())).decision).not.toBe('proposed');
    expect(await w.prs()).toEqual([]);
  });
});
